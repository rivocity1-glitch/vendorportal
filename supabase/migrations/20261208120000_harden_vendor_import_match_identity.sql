-- Harden the live vendor import resolver without requiring the optional unit field.
-- The live universal catalogue commonly stores unit as NULL; normalized pack size
-- already distinguishes mass from volume. Explicit units are still compared exactly.
-- Also disable legacy entry points for the removed request queue and family wrapper.
CREATE OR REPLACE FUNCTION public.resolve_vendor_import_master(
  p_name text, p_brand text, p_pack_size text, p_unit text,
  p_variant text, p_barcode text, p_packaging_type text
)
RETURNS TABLE(universal_product_id uuid, match_method text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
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
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.vendors v WHERE v.auth_user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;

  IF v_name_key = '' AND v_barcode IS NULL THEN RETURN; END IF;

  -- A supplied barcode is authoritative; validate populated identity fields,
  -- require one unique candidate, and never fall back to a name match.
  IF v_barcode IS NOT NULL THEN
    WITH barcode_candidates AS (
      SELECT up.id
      FROM public.universal_products up
      WHERE regexp_replace(coalesce(up.barcode, ''), '[[:space:]]+', '', 'g') = v_barcode
        AND (v_brand_key = '' OR lower(trim(coalesce(up.brand, ''))) = v_brand_key)
        AND (v_pack_key = '' OR public.rivocity_normalize_pack(coalesce(up.weight, up.pack_size, '')) = v_pack_key)
        AND (v_unit_key = '' OR public.rivocity_normalize_uom(up.unit) = v_unit_key)
        AND (v_variant_key = '' OR public.rivocity_normalize_product_name(up.product_variant) = v_variant_key)
        AND (v_packaging_key = '' OR public.rivocity_normalize_product_name(up.packaging_type) = v_packaging_key)
    )
    SELECT count(DISTINCT id), min(id::text)::uuid
    INTO v_match_count, v_match_id
    FROM barcode_candidates;

    IF v_match_count = 1 THEN
      RETURN QUERY SELECT v_match_id, 'barcode'::text;
    END IF;
    RETURN;
  END IF;

  -- No barcode: brand and pack evidence are mandatory. Unit is optional because
  -- many canonical products store unit as NULL; if supplied, it must agree.
  IF v_brand_key = '' OR v_pack_key = '' THEN
    RETURN;
  END IF;

  WITH candidates AS (
    SELECT up.id, 'normalized_name'::text AS method
    FROM public.universal_products up
    WHERE v_name_key <> ''
      AND public.rivocity_normalize_product_name(up.name) = v_name_key
      AND lower(trim(coalesce(up.brand, ''))) = v_brand_key
      AND public.rivocity_normalize_pack(coalesce(up.weight, up.pack_size, '')) = v_pack_key
      AND (v_unit_key = '' OR public.rivocity_normalize_uom(up.unit) = v_unit_key)
      AND public.rivocity_normalize_product_name(up.product_variant) = v_variant_key
      AND public.rivocity_normalize_product_name(up.packaging_type) = v_packaging_key

    UNION

    SELECT a.universal_product_id, 'known_alias'::text AS method
    FROM public.universal_product_aliases a
    WHERE v_name_key <> ''
      AND a.normalized_alias = v_name_key
      AND a.brand_normalized = v_brand_key
      AND a.pack_normalized = v_pack_key
      AND (v_unit_key = '' OR a.unit_normalized = v_unit_key)
      AND a.variant_normalized = v_variant_key
      AND coalesce(a.packaging_normalized, '') = v_packaging_key
  )
  SELECT count(DISTINCT id), min(id::text)::uuid, min(method)
  INTO v_match_count, v_match_id, v_method
  FROM candidates;

  IF v_match_count = 1 THEN
    RETURN QUERY SELECT v_match_id, v_method;
  END IF;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.submit_vendor_catalogue_match_requests(jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.import_vendor_product_with_family(jsonb)
  FROM PUBLIC, anon, authenticated;
