-- Keep vendor product images and the shared master catalogue in sync.
-- Images are stored once as URL references in universal_product_images.
-- Existing vendor image files/URLs are not copied or deleted.

CREATE OR REPLACE FUNCTION public.sync_vendor_product_shared_images()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_vendor_auth_user_id uuid;
  v_images jsonb;
  v_url text;
  v_master_image_url text;
  v_primary_url text;
  v_has_primary boolean;
  v_image_count integer;
  v_source text;
BEGIN
  IF NEW.universal_product_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT v.auth_user_id
    INTO v_vendor_auth_user_id
  FROM public.vendors v
  WHERE v.id = NEW.vendor_id;

  IF v_vendor_auth_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT nullif(trim(up.image_url), '')
    INTO v_master_image_url
  FROM public.universal_products up
  WHERE up.id = NEW.universal_product_id;

  -- If this listing has no image, inherit the existing shared primary image.
  -- The UPDATE re-enters this trigger once with the now-populated image_url;
  -- the duplicate check below makes that second pass safe.
  IF nullif(trim(NEW.image_url), '') IS NULL THEN
    SELECT ui.image_url
      INTO v_url
    FROM public.universal_product_images ui
    WHERE ui.universal_product_id = NEW.universal_product_id
    ORDER BY ui.is_primary DESC, ui.created_at ASC
    LIMIT 1;

    v_url := coalesce(v_url, v_master_image_url);

    IF v_url IS NOT NULL THEN
      UPDATE public.products
      SET image_url = v_url
      WHERE id = NEW.id
        AND nullif(trim(image_url), '') IS NULL;
    END IF;

    RETURN NEW;
  END IF;

  -- products.image_url supports either a plain URL or a JSON array of URLs.
  BEGIN
    v_images := NEW.image_url::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_images := NULL;
  END;

  IF v_images IS NULL OR jsonb_typeof(v_images) <> 'array' THEN
    v_images := jsonb_build_array(NEW.image_url);
  END IF;

  FOR v_url IN
    SELECT trim(value)
    FROM jsonb_array_elements_text(v_images) AS image_values(value)
  LOOP
    IF v_url !~* '^https?://' THEN
      CONTINUE;
    END IF;

    PERFORM pg_advisory_xact_lock(
      hashtextextended(NEW.universal_product_id::text || '|' || v_url, 0)
    );

    IF EXISTS (
      SELECT 1
      FROM public.universal_product_images ui
      WHERE ui.universal_product_id = NEW.universal_product_id
        AND ui.image_url = v_url
    ) THEN
      CONTINUE;
    END IF;

    SELECT count(*), coalesce(bool_or(ui.is_primary), false)
      INTO v_image_count, v_has_primary
    FROM public.universal_product_images ui
    WHERE ui.universal_product_id = NEW.universal_product_id;

    -- Keep a practical per-product gallery limit consistent with the vendor UI.
    IF v_image_count >= 5 THEN
      CONTINUE;
    END IF;

    v_source := CASE
      WHEN v_master_image_url IS NOT NULL AND v_master_image_url = v_url THEN 'admin'
      ELSE 'vendor'
    END;

    INSERT INTO public.universal_product_images (
      universal_product_id,
      image_url,
      is_primary,
      source,
      created_by
    ) VALUES (
      NEW.universal_product_id,
      v_url,
      NOT v_has_primary,
      v_source,
      CASE WHEN v_source = 'vendor' THEN v_vendor_auth_user_id ELSE NULL END
    );

    -- The first shared image becomes the master compatibility image.
    UPDATE public.universal_products
    SET image_url = v_url,
        updated_at = now()
    WHERE id = NEW.universal_product_id
      AND nullif(trim(image_url), '') IS NULL;

    v_master_image_url := coalesce(v_master_image_url, v_url);
  END LOOP;

  -- Keep the canonical master URL aligned with the gallery's primary image
  -- when older catalogue rows have gallery records but no image_url.
  SELECT ui.image_url
    INTO v_primary_url
  FROM public.universal_product_images ui
  WHERE ui.universal_product_id = NEW.universal_product_id
  ORDER BY ui.is_primary DESC, ui.created_at ASC
  LIMIT 1;

  IF v_primary_url IS NOT NULL THEN
    UPDATE public.universal_products
    SET image_url = v_primary_url,
        updated_at = now()
    WHERE id = NEW.universal_product_id
      AND nullif(trim(image_url), '') IS NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS products_sync_shared_catalogue_images ON public.products;
CREATE TRIGGER products_sync_shared_catalogue_images
AFTER INSERT OR UPDATE OF universal_product_id, image_url
ON public.products
FOR EACH ROW
EXECUTE FUNCTION public.sync_vendor_product_shared_images();

REVOKE ALL ON FUNCTION public.sync_vendor_product_shared_images() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_vendor_product_shared_images() TO authenticated;

-- Bring existing canonical Admin images into the gallery when they are missing.
INSERT INTO public.universal_product_images (
  universal_product_id, image_url, is_primary, source, created_by
)
SELECT
  up.id,
  trim(up.image_url),
  NOT EXISTS (
    SELECT 1 FROM public.universal_product_images existing
    WHERE existing.universal_product_id = up.id
      AND existing.is_primary = true
  ),
  'admin',
  NULL
FROM public.universal_products up
WHERE nullif(trim(up.image_url), '') ~* '^https?://'
  AND NOT EXISTS (
    SELECT 1 FROM public.universal_product_images existing
    WHERE existing.universal_product_id = up.id
      AND existing.image_url = trim(up.image_url)
  );

-- Backfill every existing vendor listing image (plain URL or JSON URL array)
-- into the shared gallery for that listing's already-linked master product.
WITH expanded_images AS (
  SELECT
    p.universal_product_id,
    p.id AS vendor_product_id,
    p.created_at,
    v.auth_user_id,
    trim(image_value.value) AS image_url
  FROM public.products p
  JOIN public.vendors v ON v.id = p.vendor_id
  CROSS JOIN LATERAL jsonb_array_elements_text(
    CASE
      WHEN left(trim(p.image_url), 1) = '[' THEN p.image_url::jsonb
      ELSE jsonb_build_array(p.image_url)
    END
  ) AS image_value(value)
  WHERE p.universal_product_id IS NOT NULL
    AND nullif(trim(p.image_url), '') IS NOT NULL
),
ranked_images AS (
  SELECT
    expanded_images.*,
    row_number() OVER (
      PARTITION BY universal_product_id
      ORDER BY created_at NULLS LAST, vendor_product_id, image_url
    ) AS image_rank
  FROM expanded_images
  WHERE image_url ~* '^https?://'
)
INSERT INTO public.universal_product_images (
  universal_product_id, image_url, is_primary, source, created_by
)
SELECT
  ranked_images.universal_product_id,
  ranked_images.image_url,
  ranked_images.image_rank = 1 AND NOT EXISTS (
    SELECT 1
    FROM public.universal_product_images existing
    WHERE existing.universal_product_id = ranked_images.universal_product_id
      AND existing.is_primary = true
  ),
  'vendor',
  ranked_images.auth_user_id
FROM ranked_images
WHERE NOT EXISTS (
  SELECT 1
  FROM public.universal_product_images existing
  WHERE existing.universal_product_id = ranked_images.universal_product_id
    AND existing.image_url = ranked_images.image_url
)
ON CONFLICT DO NOTHING;

-- Populate the canonical image field from the shared primary image when empty.
UPDATE public.universal_products up
SET image_url = (
      SELECT ui.image_url
      FROM public.universal_product_images ui
      WHERE ui.universal_product_id = up.id
      ORDER BY ui.is_primary DESC, ui.created_at ASC
      LIMIT 1
    ),
    updated_at = now()
WHERE nullif(trim(up.image_url), '') IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.universal_product_images ui
    WHERE ui.universal_product_id = up.id
  );

-- Existing vendor listings without their own image inherit the shared primary.
UPDATE public.products p
SET image_url = coalesce(
  (
    SELECT ui.image_url
    FROM public.universal_product_images ui
    WHERE ui.universal_product_id = p.universal_product_id
    ORDER BY ui.is_primary DESC, ui.created_at ASC
    LIMIT 1
  ),
  up.image_url
)
FROM public.universal_products up
WHERE p.universal_product_id = up.id
  AND nullif(trim(p.image_url), '') IS NULL
  AND (
    EXISTS (
      SELECT 1 FROM public.universal_product_images ui
      WHERE ui.universal_product_id = p.universal_product_id
    )
    OR nullif(trim(up.image_url), '') IS NOT NULL
  );
