-- Normalize brand and pack tokens in the same way as product names before
-- comparing supplier wording to a family. E.g. "50-50" and "60 g" normalize
-- differently across the brand/pack and product-name normalizers.
CREATE OR REPLACE FUNCTION public.resolve_vendor_import_family_variant(
  p_name text, p_brand text, p_pack_size text, p_unit text,
  p_variant text, p_barcode text, p_packaging_type text
)
RETURNS TABLE(universal_product_id uuid, match_method text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $function$
DECLARE
  v_name_key text := public.rivocity_normalize_product_name(p_name);
  v_brand_key text := lower(trim(coalesce(p_brand, '')));
  v_brand_tokens text := public.rivocity_normalize_product_name(p_brand);
  v_pack_key text := public.rivocity_normalize_pack(p_pack_size);
  v_pack_tokens text := public.rivocity_normalize_product_name(p_pack_size);
  v_unit_key text := public.rivocity_normalize_uom(p_unit);
  v_variant_key text := public.rivocity_normalize_product_name(p_variant);
  v_packaging_key text := public.rivocity_normalize_product_name(p_packaging_type);
  v_barcode text := nullif(regexp_replace(trim(coalesce(p_barcode, '')), '[[:space:]]+', '', 'g'), '');
  v_match_id uuid;
  v_count integer := 0;
  v_top_score real := 0;
  v_second_score real := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT (
    EXISTS (SELECT 1 FROM public.vendors v WHERE v.auth_user_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = auth.uid() AND a.is_active = true)
  ) THEN RAISE EXCEPTION 'Authenticated vendor or active admin account required'; END IF;

  IF v_barcode IS NOT NULL THEN
    SELECT count(DISTINCT uv.source_universal_product_id), min(uv.source_universal_product_id::text)::uuid
      INTO v_count, v_match_id
    FROM public.universal_product_variants uv
    JOIN public.universal_product_families f ON f.id = uv.universal_product_id
    WHERE uv.status = 'active' AND f.status = 'active'
      AND uv.source_universal_product_id IS NOT NULL
      AND regexp_replace(coalesce(uv.barcode, ''), '[[:space:]]+', '', 'g') = v_barcode
      AND (v_brand_key = '' OR lower(trim(coalesce(f.brand, ''))) = v_brand_key)
      AND (v_pack_key = '' OR public.rivocity_normalize_pack(uv.pack_size) = v_pack_key)
      AND (v_unit_key = '' OR public.rivocity_normalize_uom(uv.unit) = v_unit_key)
      AND (v_variant_key = '' OR public.rivocity_normalize_product_name(uv.product_variant) = v_variant_key)
      AND (v_packaging_key = '' OR public.rivocity_normalize_product_name(uv.packaging_type) = v_packaging_key);
    IF v_count = 1 THEN RETURN QUERY SELECT v_match_id, 'family_variant_barcode'::text; END IF;
    RETURN;
  END IF;

  IF v_name_key = '' OR v_brand_key = '' OR v_pack_key = '' THEN RETURN; END IF;

  WITH candidates AS (
    SELECT uv.source_universal_product_id AS id,
      greatest(public.similarity(fc.family_core, ic.input_core),
        public.word_similarity(fc.family_core, ic.input_core),
        public.word_similarity(ic.input_core, fc.family_core))::real AS score
    FROM public.universal_product_variants uv
    JOIN public.universal_product_families f ON f.id = uv.universal_product_id
    CROSS JOIN LATERAL (
      SELECT coalesce(string_agg(token, ' ' ORDER BY ord), '') AS family_core
      FROM unnest(string_to_array(public.rivocity_normalize_product_name(f.name), ' ')) WITH ORDINALITY AS t(token, ord)
      WHERE token <> ALL(string_to_array(v_brand_tokens, ' '))
        AND token <> ALL(string_to_array(v_pack_tokens, ' '))
    ) fc
    CROSS JOIN LATERAL (
      SELECT coalesce(string_agg(token, ' ' ORDER BY ord), '') AS input_core
      FROM unnest(string_to_array(v_name_key, ' ')) WITH ORDINALITY AS t(token, ord)
      WHERE token <> ALL(string_to_array(v_brand_tokens, ' '))
        AND token <> ALL(string_to_array(v_pack_tokens, ' '))
    ) ic
    WHERE uv.status = 'active' AND f.status = 'active'
      AND uv.source_universal_product_id IS NOT NULL
      AND lower(trim(coalesce(f.brand, ''))) = v_brand_key
      AND public.rivocity_normalize_pack(uv.pack_size) = v_pack_key
      AND (v_unit_key = '' OR public.rivocity_normalize_uom(uv.unit) = v_unit_key)
      AND (v_variant_key = '' OR public.rivocity_normalize_product_name(uv.product_variant) = v_variant_key)
      AND (v_packaging_key = '' OR public.rivocity_normalize_product_name(uv.packaging_type) = v_packaging_key)
      AND (nullif(public.rivocity_normalize_product_name(uv.product_variant), '') IS NULL OR position(public.rivocity_normalize_product_name(uv.product_variant) in v_name_key) > 0)
      AND (nullif(public.rivocity_normalize_product_name(uv.packaging_type), '') IS NULL OR position(public.rivocity_normalize_product_name(uv.packaging_type) in v_name_key) > 0)
      AND fc.family_core <> '' AND ic.input_core <> ''
      AND (public.similarity(fc.family_core, ic.input_core) >= 0.55
        OR public.word_similarity(fc.family_core, ic.input_core) >= 0.78
        OR public.word_similarity(ic.input_core, fc.family_core) >= 0.78)
  ), grouped AS (SELECT id, max(score) AS score FROM candidates GROUP BY id)
  SELECT count(*), (array_agg(id ORDER BY score DESC, id))[1], max(score)
    INTO v_count, v_match_id, v_top_score FROM grouped;

  IF v_count = 0 OR v_match_id IS NULL THEN RETURN; END IF;

  WITH candidates AS (
    SELECT uv.source_universal_product_id AS id,
      greatest(public.similarity(fc.family_core, ic.input_core),
        public.word_similarity(fc.family_core, ic.input_core),
        public.word_similarity(ic.input_core, fc.family_core))::real AS score
    FROM public.universal_product_variants uv
    JOIN public.universal_product_families f ON f.id = uv.universal_product_id
    CROSS JOIN LATERAL (
      SELECT coalesce(string_agg(token, ' ' ORDER BY ord), '') AS family_core
      FROM unnest(string_to_array(public.rivocity_normalize_product_name(f.name), ' ')) WITH ORDINALITY AS t(token, ord)
      WHERE token <> ALL(string_to_array(v_brand_tokens, ' '))
        AND token <> ALL(string_to_array(v_pack_tokens, ' '))
    ) fc
    CROSS JOIN LATERAL (
      SELECT coalesce(string_agg(token, ' ' ORDER BY ord), '') AS input_core
      FROM unnest(string_to_array(v_name_key, ' ')) WITH ORDINALITY AS t(token, ord)
      WHERE token <> ALL(string_to_array(v_brand_tokens, ' '))
        AND token <> ALL(string_to_array(v_pack_tokens, ' '))
    ) ic
    WHERE uv.status = 'active' AND f.status = 'active'
      AND uv.source_universal_product_id IS NOT NULL
      AND lower(trim(coalesce(f.brand, ''))) = v_brand_key
      AND public.rivocity_normalize_pack(uv.pack_size) = v_pack_key
      AND (v_unit_key = '' OR public.rivocity_normalize_uom(uv.unit) = v_unit_key)
      AND (v_variant_key = '' OR public.rivocity_normalize_product_name(uv.product_variant) = v_variant_key)
      AND (v_packaging_key = '' OR public.rivocity_normalize_product_name(uv.packaging_type) = v_packaging_key)
      AND (nullif(public.rivocity_normalize_product_name(uv.product_variant), '') IS NULL OR position(public.rivocity_normalize_product_name(uv.product_variant) in v_name_key) > 0)
      AND (nullif(public.rivocity_normalize_product_name(uv.packaging_type), '') IS NULL OR position(public.rivocity_normalize_product_name(uv.packaging_type) in v_name_key) > 0)
      AND fc.family_core <> '' AND ic.input_core <> ''
      AND (public.similarity(fc.family_core, ic.input_core) >= 0.55
        OR public.word_similarity(fc.family_core, ic.input_core) >= 0.78
        OR public.word_similarity(ic.input_core, fc.family_core) >= 0.78)
  ), grouped AS (SELECT id, max(score) AS score FROM candidates GROUP BY id)
  SELECT max(score) INTO v_second_score FROM grouped WHERE id <> v_match_id;

  IF v_count = 1 OR (v_second_score IS NOT NULL AND v_top_score - v_second_score >= 0.10) THEN
    RETURN QUERY SELECT v_match_id, 'family_variant_verified'::text;
  END IF;
END;
$function$;
