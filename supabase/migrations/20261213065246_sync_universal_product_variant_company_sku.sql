CREATE OR REPLACE FUNCTION public.sync_universal_product_family_variant()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_family_id uuid;
  v_variant_id uuid;
  v_variant_name text;
  v_company_sku text;
BEGIN
  IF nullif(trim(NEW.name), '') IS NULL THEN
    RETURN NEW;
  END IF;

  v_company_sku := coalesce(
    nullif(trim(NEW.source_sku), ''),
    nullif(trim(NEW.source_catalogue_id), '')
  );

  INSERT INTO public.universal_product_families (
    name, brand, manufacturer, category_id, description, image_url, status
  )
  VALUES (
    trim(NEW.name),
    nullif(trim(NEW.brand), ''),
    NEW.manufacturer,
    NEW.category_id,
    NEW.description,
    coalesce(NEW.image_url, NEW.candidate_image_url),
    CASE WHEN NEW.status = 'active' THEN 'active' ELSE 'inactive' END
  )
  ON CONFLICT (lower(trim(name)), lower(trim(coalesce(brand, ''))))
  DO UPDATE SET
    manufacturer = coalesce(public.universal_product_families.manufacturer, EXCLUDED.manufacturer),
    category_id = coalesce(public.universal_product_families.category_id, EXCLUDED.category_id),
    description = coalesce(public.universal_product_families.description, EXCLUDED.description),
    image_url = coalesce(public.universal_product_families.image_url, EXCLUDED.image_url),
    updated_at = now()
  RETURNING id INTO v_family_id;

  INSERT INTO public.universal_product_family_members (
    source_universal_product_id, family_id
  )
  VALUES (NEW.id, v_family_id)
  ON CONFLICT (source_universal_product_id)
  DO UPDATE SET family_id = EXCLUDED.family_id;

  v_variant_name := coalesce(
    nullif(trim(NEW.pack_size), ''),
    nullif(trim(NEW.weight), ''),
    nullif(trim(NEW.product_variant), ''),
    trim(NEW.name)
  );

  INSERT INTO public.universal_product_variants (
    universal_product_id, name, pack_size, unit, weight,
    product_variant, packaging_type, sku, barcode, mrp,
    image_url, status, is_default, source_universal_product_id
  )
  VALUES (
    v_family_id,
    v_variant_name,
    nullif(trim(NEW.pack_size), ''),
    nullif(trim(NEW.unit), ''),
    CASE
      WHEN coalesce(NEW.weight, '') ~ '^[0-9]+([.][0-9]+)?$'
      THEN NEW.weight::numeric
      ELSE NULL
    END,
    nullif(trim(NEW.product_variant), ''),
    nullif(trim(NEW.packaging_type), ''),
    v_company_sku,
    nullif(trim(NEW.barcode), ''),
    NEW.mrp,
    coalesce(NEW.image_url, NEW.candidate_image_url),
    CASE WHEN NEW.status = 'active' THEN 'active' ELSE 'inactive' END,
    NOT EXISTS (
      SELECT 1
      FROM public.universal_product_variants
      WHERE universal_product_id = v_family_id
        AND is_default
    ),
    NEW.id
  )
  ON CONFLICT (
    universal_product_id,
    (lower(trim(coalesce(pack_size, '')))),
    (lower(trim(coalesce(unit, '')))),
    (lower(trim(coalesce(product_variant, '')))),
    (lower(trim(coalesce(packaging_type, ''))))
  )
  DO UPDATE SET
    source_universal_product_id = EXCLUDED.source_universal_product_id,
    sku = coalesce(EXCLUDED.sku, public.universal_product_variants.sku),
    barcode = coalesce(EXCLUDED.barcode, public.universal_product_variants.barcode),
    image_url = coalesce(public.universal_product_variants.image_url, EXCLUDED.image_url),
    mrp = coalesce(public.universal_product_variants.mrp, EXCLUDED.mrp),
    status = EXCLUDED.status,
    updated_at = now()
  RETURNING id INTO v_variant_id;

  UPDATE public.products
  SET universal_product_family_id = v_family_id,
      universal_product_variant_id = v_variant_id,
      updated_at = now()
  WHERE universal_product_id = NEW.id
    AND (
      universal_product_variant_id IS NULL
      OR universal_product_variant_id = v_variant_id
    );

  RETURN NEW;
END;
$function$;
