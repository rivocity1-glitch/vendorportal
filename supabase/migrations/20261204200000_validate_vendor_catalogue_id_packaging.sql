-- Validate an explicit shared-catalogue ID from a Rivo CSV export.
-- Packaging, pack size and variant are part of product identity.
CREATE OR REPLACE FUNCTION public.resolve_vendor_import_catalogue_id(
  p_catalog_product_id uuid,
  p_brand text,
  p_pack_size text,
  p_unit text,
  p_variant text,
  p_packaging_type text
)
RETURNS TABLE(universal_product_id uuid, match_method text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.vendors v WHERE v.auth_user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;

  -- An explicit ID is accepted only when the CSV also carries enough
  -- identity data to prove the exact physical SKU.
  IF p_catalog_product_id IS NULL
     OR nullif(trim(coalesce(p_brand, '')), '') IS NULL
     OR nullif(trim(coalesce(p_pack_size, '')), '') IS NULL
     OR nullif(trim(coalesce(p_packaging_type, '')), '') IS NULL THEN
    RETURN;
  END IF;

  SELECT up.id
    INTO v_match_id
  FROM public.universal_products up
  WHERE up.id = p_catalog_product_id
    AND lower(trim(coalesce(up.brand, ''))) = lower(trim(p_brand))
    AND public.rivocity_normalize_pack(coalesce(up.weight, up.pack_size, ''))
        = public.rivocity_normalize_pack(p_pack_size)
    AND public.rivocity_normalize_uom(coalesce(up.unit, ''))
        = public.rivocity_normalize_uom(coalesce(p_unit, ''))
    AND public.rivocity_normalize_product_name(coalesce(up.product_variant, ''))
        = public.rivocity_normalize_product_name(coalesce(p_variant, ''))
    AND public.rivocity_normalize_product_name(coalesce(up.packaging_type, ''))
        = public.rivocity_normalize_product_name(p_packaging_type)
  LIMIT 1;

  IF v_match_id IS NOT NULL THEN
    RETURN QUERY SELECT v_match_id, 'catalogue_id'::text;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_vendor_import_catalogue_id(uuid, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_vendor_import_catalogue_id(uuid, text, text, text, text, text) TO authenticated;
