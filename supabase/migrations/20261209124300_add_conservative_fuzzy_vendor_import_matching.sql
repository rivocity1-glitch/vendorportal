-- Conservative fuzzy matching for vendor imports.
-- Fuzzy candidates are only considered after exact name and registered-alias matching fail.
-- Brand, pack size, unit (when supplied), variant, and packaging type remain identity gates.
create extension if not exists pg_trgm with schema extensions;

create or replace function public.resolve_vendor_import_master(
  p_name text,
  p_brand text,
  p_pack_size text,
  p_unit text,
  p_variant text,
  p_barcode text,
  p_packaging_type text
)
returns table(universal_product_id uuid, match_method text)
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_name_key text := public.rivocity_normalize_product_name(p_name);
  v_brand_key text := lower(trim(coalesce(p_brand, '')));
  v_pack_key text := public.rivocity_normalize_pack(p_pack_size);
  v_unit_key text := public.rivocity_normalize_uom(p_unit);
  v_variant_key text := public.rivocity_normalize_product_name(p_variant);
  v_packaging_key text := public.rivocity_normalize_product_name(p_packaging_type);
  v_barcode text := nullif(regexp_replace(trim(coalesce(p_barcode, '')), '[[:space:]]+', '', 'g'), '');
  v_match_id uuid;
  v_match_count integer;
  v_method text;
  v_top_score real;
  v_second_score real;
begin
  if auth.uid() is null or not exists (
    select 1 from public.vendors v where v.auth_user_id = auth.uid()
  ) then
    raise exception 'Authenticated user is not linked to a vendor';
  end if;

  if v_name_key = '' and v_barcode is null then return; end if;

  if v_barcode is not null then
    with barcode_candidates as (
      select up.id from public.universal_products up
      where regexp_replace(coalesce(up.barcode, ''), '[[:space:]]+', '', 'g') = v_barcode
        and (v_brand_key = '' or lower(trim(coalesce(up.brand, ''))) = v_brand_key)
        and (v_pack_key = '' or public.rivocity_normalize_pack(coalesce(up.weight, up.pack_size, '')) = v_pack_key)
        and (v_unit_key = '' or public.rivocity_normalize_uom(up.unit) = v_unit_key)
        and (v_variant_key = '' or public.rivocity_normalize_product_name(up.product_variant) = v_variant_key)
        and (v_packaging_key = '' or public.rivocity_normalize_product_name(up.packaging_type) = v_packaging_key)
    )
    select count(distinct id), min(id::text)::uuid into v_match_count, v_match_id
    from barcode_candidates;
    if v_match_count = 1 then return query select v_match_id, 'barcode'::text; end if;
    return;
  end if;

  if v_brand_key = '' or v_pack_key = '' then return; end if;

  with exact_candidates as (
    select up.id, 'normalized_name'::text as method
    from public.universal_products up
    where v_name_key <> ''
      and public.rivocity_normalize_product_name(up.name) = v_name_key
      and lower(trim(coalesce(up.brand, ''))) = v_brand_key
      and public.rivocity_normalize_pack(coalesce(up.weight, up.pack_size, '')) = v_pack_key
      and (v_unit_key = '' or public.rivocity_normalize_uom(up.unit) = v_unit_key)
      and public.rivocity_normalize_product_name(up.product_variant) = v_variant_key
      and public.rivocity_normalize_product_name(up.packaging_type) = v_packaging_key
    union
    select a.universal_product_id, 'known_alias'::text as method
    from public.universal_product_aliases a
    where v_name_key <> ''
      and a.normalized_alias = v_name_key
      and a.brand_normalized = v_brand_key
      and a.pack_normalized = v_pack_key
      and (v_unit_key = '' or a.unit_normalized = v_unit_key)
      and a.variant_normalized = v_variant_key
      and coalesce(a.packaging_normalized, '') = v_packaging_key
  )
  select count(distinct id), min(id::text)::uuid, min(method)
  into v_match_count, v_match_id, v_method
  from exact_candidates;

  if v_match_count = 1 then return query select v_match_id, v_method; return;
  elsif v_match_count > 1 then return;
  end if;

  with scored_candidates as (
    select up.id,
      greatest(
        extensions.similarity(v_name_key, public.rivocity_normalize_product_name(up.name)),
        extensions.word_similarity(v_name_key, public.rivocity_normalize_product_name(up.name)),
        extensions.word_similarity(public.rivocity_normalize_product_name(up.name), v_name_key)
      )::real as score
    from public.universal_products up
    where v_name_key <> ''
      and lower(trim(coalesce(up.brand, ''))) = v_brand_key
      and public.rivocity_normalize_pack(coalesce(up.weight, up.pack_size, '')) = v_pack_key
      and (v_unit_key = '' or public.rivocity_normalize_uom(up.unit) = v_unit_key)
      and public.rivocity_normalize_product_name(up.product_variant) = v_variant_key
      and public.rivocity_normalize_product_name(up.packaging_type) = v_packaging_key
  )
  select id, score into v_match_id, v_top_score
  from scored_candidates order by score desc, id limit 1;

  if v_match_id is null or coalesce(v_top_score, 0) < 0.72 then return; end if;

  select score into v_second_score
  from (
    select
      greatest(
        extensions.similarity(v_name_key, public.rivocity_normalize_product_name(up.name)),
        extensions.word_similarity(v_name_key, public.rivocity_normalize_product_name(up.name)),
        extensions.word_similarity(public.rivocity_normalize_product_name(up.name), v_name_key)
      )::real as score
    from public.universal_products up
    where lower(trim(coalesce(up.brand, ''))) = v_brand_key
      and public.rivocity_normalize_pack(coalesce(up.weight, up.pack_size, '')) = v_pack_key
      and (v_unit_key = '' or public.rivocity_normalize_uom(up.unit) = v_unit_key)
      and public.rivocity_normalize_product_name(up.product_variant) = v_variant_key
      and public.rivocity_normalize_product_name(up.packaging_type) = v_packaging_key
      and up.id <> v_match_id
    order by score desc limit 1
  ) second_candidate;

  if v_second_score is not null and (v_top_score - v_second_score) < 0.08 then return; end if;
  return query select v_match_id, 'fuzzy_verified'::text;
end;
$function$;
