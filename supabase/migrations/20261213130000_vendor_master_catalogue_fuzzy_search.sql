-- Search the shared master catalogue by canonical name and vendor aliases.
-- pg_trgm supports typo-tolerant matching without loading the entire catalogue.
create extension if not exists pg_trgm;

create index if not exists universal_product_aliases_normalized_trgm_idx
  on public.universal_product_aliases using gin (normalized_alias gin_trgm_ops);
create index if not exists universal_products_name_trgm_idx
  on public.universal_products using gin (name gin_trgm_ops);

create or replace function public.search_vendor_master_catalogue(p_query text, p_limit integer default 12)
returns table (
  id uuid,
  name text,
  brand text,
  manufacturer text,
  barcode text,
  weight text,
  unit text,
  pack_size text,
  product_variant text,
  packaging_type text,
  image_url text,
  category_id uuid,
  description text,
  matched_alias text,
  match_score real
)
language sql
stable
security invoker
set search_path = public
as $$
  with q as (
    select public.rivocity_normalize_product_name(trim(coalesce(p_query,''))) as qnorm
  ),
  candidates as (
    select up.id, up.name, up.brand, up.manufacturer, up.barcode, up.weight, up.unit,
           up.pack_size, up.product_variant, up.packaging_type, up.image_url,
           up.category_id, up.description,
           null::text as matched_alias,
           greatest(
             similarity(public.rivocity_normalize_product_name(coalesce(up.name,'')), q.qnorm),
             case when public.rivocity_normalize_product_name(coalesce(up.name,'')) like q.qnorm || '%' then 0.95 else 0 end,
             case when public.rivocity_normalize_product_name(coalesce(up.name,'')) like '%' || q.qnorm || '%' then 0.88 else 0 end
           )::real as score
    from public.universal_products up cross join q
    where coalesce(up.status,'active') = 'active'
      and (
        public.rivocity_normalize_product_name(coalesce(up.name,'')) % q.qnorm
        or public.rivocity_normalize_product_name(coalesce(up.name,'')) like '%' || q.qnorm || '%'
        or public.rivocity_normalize_product_name(coalesce(up.brand,'')) like '%' || q.qnorm || '%'
        or coalesce(up.barcode,'') = trim(coalesce(p_query,''))
      )
    union all
    select up.id, up.name, up.brand, up.manufacturer, up.barcode, up.weight, up.unit,
           up.pack_size, up.product_variant, up.packaging_type, up.image_url,
           up.category_id, up.description,
           a.alias as matched_alias,
           greatest(similarity(a.normalized_alias, q.qnorm),
             case when a.normalized_alias like q.qnorm || '%' then 0.95 else 0 end,
             case when a.normalized_alias like '%' || q.qnorm || '%' then 0.88 else 0 end)::real as score
    from public.universal_product_aliases a
    join public.universal_products up on up.id = a.universal_product_id
    cross join q
    where coalesce(up.status,'active') = 'active'
      and (a.normalized_alias % q.qnorm or a.normalized_alias like '%' || q.qnorm || '%')
  )
  select distinct on (c.id)
    c.id, c.name, c.brand, c.manufacturer, c.barcode, c.weight, c.unit,
    c.pack_size, c.product_variant, c.packaging_type, c.image_url,
    c.category_id, c.description, c.matched_alias, c.score
  from candidates c
  cross join q
  where length(q.qnorm) >= 2
  order by c.id, c.score desc
  limit greatest(1, least(coalesce(p_limit,12), 25));
$$;

revoke all on function public.search_vendor_master_catalogue(text, integer) from public;
grant execute on function public.search_vendor_master_catalogue(text, integer) to authenticated;
