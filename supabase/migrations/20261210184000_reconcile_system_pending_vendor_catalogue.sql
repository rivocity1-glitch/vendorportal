-- Automatically reconcile provisional system-managed catalogue SKUs when a verified
-- catalogue product is inserted or promoted. Only unique, full-identity matches
-- are linked; ambiguous rows remain system_pending and are never guessed.
CREATE OR REPLACE FUNCTION public.reconcile_system_pending_vendor_catalogue_on_catalogue_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_pending record;
  v_candidate_count integer;
  v_candidate_id uuid;
  v_variant_count integer;
  v_variant_id uuid;
  v_family_id uuid;
  v_has_vendor_conflict boolean;
  v_updated integer;
BEGIN
  -- Avoid recursive work when this function archives a reconciled provisional row.
  IF pg_trigger_depth() > 1 THEN
    RETURN NEW;
  END IF;

  IF NEW.status <> 'active'
     OR NEW.data_review_status = 'system_pending' THEN
    RETURN NEW;
  END IF;

  FOR v_pending IN
    SELECT up.*
    FROM public.universal_products up
    WHERE up.status = 'active'
      AND up.data_review_status = 'system_pending'
    ORDER BY up.created_at, up.id
    FOR UPDATE SKIP LOCKED
  LOOP
    -- Require the same manufacturer, normalized pack, unit, variant and packaging.
    -- A name must be an extremely close normalized match or an exact stored alias.
    SELECT count(*)::integer,
           (array_agg(candidate.id ORDER BY candidate.name_score DESC, candidate.id))[1]
      INTO v_candidate_count, v_candidate_id
    FROM (
      SELECT c.id,
             public.similarity(
               public.rivocity_normalize_product_name(c.name),
               public.rivocity_normalize_product_name(v_pending.name)
             ) AS name_score
      FROM public.universal_products c
      WHERE c.id <> v_pending.id
        AND c.status = 'active'
        AND c.data_review_status IS DISTINCT FROM 'system_pending'
        AND lower(trim(coalesce(c.brand, ''))) = lower(trim(coalesce(v_pending.brand, '')))
        AND public.rivocity_normalize_pack(coalesce(c.weight, c.pack_size, '')) =
            public.rivocity_normalize_pack(coalesce(v_pending.weight, v_pending.pack_size, ''))
        AND public.rivocity_normalize_uom(c.unit) =
            public.rivocity_normalize_uom(v_pending.unit)
        AND public.rivocity_normalize_product_name(c.product_variant) =
            public.rivocity_normalize_product_name(v_pending.product_variant)
        AND public.rivocity_normalize_product_name(c.packaging_type) =
            public.rivocity_normalize_product_name(v_pending.packaging_type)
        AND (
          public.similarity(
            public.rivocity_normalize_product_name(c.name),
            public.rivocity_normalize_product_name(v_pending.name)
          ) >= 0.90
          OR EXISTS (
            SELECT 1
            FROM public.universal_product_aliases a
            WHERE a.universal_product_id = c.id
              AND a.normalized_alias = public.rivocity_normalize_product_name(v_pending.name)
              AND a.brand_normalized = lower(trim(coalesce(v_pending.brand, '')))
              AND a.pack_normalized = public.rivocity_normalize_pack(coalesce(v_pending.weight, v_pending.pack_size, ''))
              AND a.unit_normalized = public.rivocity_normalize_uom(v_pending.unit)
              AND a.variant_normalized = public.rivocity_normalize_product_name(v_pending.product_variant)
              AND a.packaging_normalized = public.rivocity_normalize_product_name(v_pending.packaging_type)
          )
        )
    ) candidate;

    -- Do not guess when multiple canonical products satisfy the same identity.
    IF v_candidate_count <> 1 OR v_candidate_id IS NULL THEN
      CONTINUE;
    END IF;

    -- The target must have exactly one active source variant with the same identity.
    SELECT count(*)::integer,
           (array_agg(uv.id ORDER BY uv.is_default DESC, uv.display_order, uv.id))[1],
           (array_agg(uv.universal_product_id ORDER BY uv.is_default DESC, uv.display_order, uv.id))[1]
      INTO v_variant_count, v_variant_id, v_family_id
    FROM public.universal_product_variants uv
    WHERE uv.source_universal_product_id = v_candidate_id
      AND uv.status = 'active'
      AND public.rivocity_normalize_pack(uv.pack_size) =
          public.rivocity_normalize_pack(coalesce(v_pending.weight, v_pending.pack_size, ''))
      AND public.rivocity_normalize_uom(uv.unit) =
          public.rivocity_normalize_uom(v_pending.unit)
      AND public.rivocity_normalize_product_name(uv.product_variant) =
          public.rivocity_normalize_product_name(v_pending.product_variant)
      AND public.rivocity_normalize_product_name(uv.packaging_type) =
          public.rivocity_normalize_product_name(v_pending.packaging_type);

    IF v_variant_count <> 1 OR v_variant_id IS NULL OR v_family_id IS NULL THEN
      CONTINUE;
    END IF;

    -- Avoid violating the one-listing-per-vendor-per-variant constraint.
    SELECT EXISTS (
      SELECT 1
      FROM public.products pending_listing
      JOIN public.products existing_listing
        ON existing_listing.vendor_id = pending_listing.vendor_id
       AND existing_listing.universal_product_variant_id = v_variant_id
       AND existing_listing.id <> pending_listing.id
      WHERE pending_listing.universal_product_id = v_pending.id
    ) INTO v_has_vendor_conflict;

    IF v_has_vendor_conflict THEN
      CONTINUE;
    END IF;

    UPDATE public.products
    SET universal_product_id = v_candidate_id,
        universal_product_family_id = v_family_id,
        universal_product_variant_id = v_variant_id
    WHERE universal_product_id = v_pending.id;

    GET DIAGNOSTICS v_updated = ROW_COUNT;

    IF v_updated > 0 THEN
      UPDATE public.universal_products
      SET status = 'inactive',
          data_review_status = 'merged',
          data_review_note = left(
            concat_ws(
              E'\n',
              nullif(data_review_note, ''),
              'Automatically reconciled to verified catalogue product ' || v_candidate_id::text
            ),
            4000
          ),
          updated_at = now()
      WHERE id = v_pending.id;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS reconcile_system_pending_catalogue_after_verified_change
  ON public.universal_products;

CREATE TRIGGER reconcile_system_pending_catalogue_after_verified_change
AFTER INSERT OR UPDATE OF status, data_review_status
ON public.universal_products
FOR EACH ROW
WHEN (NEW.status = 'active' AND NEW.data_review_status IS DISTINCT FROM 'system_pending')
EXECUTE FUNCTION public.reconcile_system_pending_vendor_catalogue_on_catalogue_change();

-- This function is trigger-only; it is not an application RPC.
REVOKE ALL ON FUNCTION public.reconcile_system_pending_vendor_catalogue_on_catalogue_change()
  FROM PUBLIC, anon, authenticated;
