-- Prevent vendor imports from failing when an alias is already owned by another
-- master product. The legacy global lower(trim(alias)) unique index is broader
-- than the composite identity key, so alias collisions must be skipped rather
-- than aborting the product/listing transaction.
CREATE OR REPLACE FUNCTION public.capture_safe_vendor_product_alias()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_master public.universal_products%ROWTYPE;
  v_listing_pack text;
  v_master_pack text;
  v_listing_variant text;
BEGIN
  IF NEW.universal_product_id IS NULL OR nullif(trim(NEW.name), '') IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_master
  FROM public.universal_products
  WHERE id = NEW.universal_product_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  v_listing_pack := regexp_replace(lower(trim(coalesce(NEW.weight, ''))), '[[:space:]]+', '', 'g');
  v_master_pack := regexp_replace(lower(trim(coalesce(v_master.weight, v_master.pack_size, ''))), '[[:space:]]+', '', 'g');
  v_listing_variant := public.rivocity_normalize_product_name(v_master.product_variant);

  -- Only learn aliases when the vendor listing is the same product identity.
  IF public.rivocity_normalize_product_name(NEW.name) <> public.rivocity_normalize_product_name(v_master.name)
    OR lower(trim(coalesce(NEW.brand, ''))) <> lower(trim(coalesce(v_master.brand, '')))
    OR v_listing_pack <> v_master_pack
    OR lower(trim(coalesce(NEW.unit, ''))) <> lower(trim(coalesce(v_master.unit, ''))) THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.universal_product_aliases (
    universal_product_id, alias_name, normalized_alias, brand_normalized,
    pack_normalized, unit_normalized, variant_normalized, source
  ) VALUES (
    v_master.id, trim(NEW.name), public.rivocity_normalize_product_name(NEW.name),
    lower(trim(coalesce(v_master.brand, ''))), v_master_pack,
    lower(trim(coalesce(v_master.unit, ''))), v_listing_variant, 'vendor_import'
  )
  -- Intentionally omit a conflict target: both the composite identity key
  -- and the legacy global alias unique index must be treated as non-fatal.
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;
