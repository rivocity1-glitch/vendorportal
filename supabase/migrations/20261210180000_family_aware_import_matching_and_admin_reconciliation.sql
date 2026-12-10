-- Family-aware deterministic matching for Smart Import.
-- Exact family/variant evidence is checked before the legacy product-name resolver.
-- Only unique matches are auto-linked; ambiguous or incomplete identities remain in review.

CREATE OR REPLACE FUNCTION public.resolve_vendor_import_family_variant(
  p_name text,
  p_brand text,
  p_pack_size text,
  p_unit text,
  p_variant text,
  p_barcode text,
  p_packaging_type text
)
RETURNS TABLE(universal_product_id uuid, match_method text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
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
  v_count integer := 0;
  v_top_score real := 0;
  v_second_score real := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT (
    EXISTS (SELECT 1 FROM public.vendors v WHERE v.auth_user_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = auth.uid() AND a.is_active = true)
  ) THEN
    RAISE EXCEPTION 'Authenticated vendor or active admin account required';
  END IF;

  IF v_barcode IS NOT NULL THEN
    SELECT count(DISTINCT uv.source_universal_product_id),
           min(uv.source_universal_product_id::text)::uuid
      INTO v_count, v_match_id
    FROM public.universal_product_variants uv
    JOIN public.universal_product_families f ON f.id = uv.universal_product_id
    WHERE uv.status = 'active'
      AND f.status = 'active'
      AND uv.source_universal_product_id IS NOT NULL
      AND regexp_replace(coalesce(uv.barcode, ''), '[[:space:]]+', '', 'g') = v_barcode
      AND (v_brand_key = '' OR lower(trim(coalesce(f.brand, ''))) = v_brand_key)
      AND (v_pack_key = '' OR public.rivocity_normalize_pack(uv.pack_size) = v_pack_key)
      AND (v_unit_key = '' OR public.rivocity_normalize_uom(uv.unit) = v_unit_key)
      AND (v_variant_key = '' OR public.rivocity_normalize_product_name(uv.product_variant) = v_variant_key)
      AND (v_packaging_key = '' OR public.rivocity_normalize_product_name(uv.packaging_type) = v_packaging_key);

    IF v_count = 1 THEN
      RETURN QUERY SELECT v_match_id, 'family_variant_barcode'::text;
    END IF;
    RETURN;
  END IF;

  -- Without a barcode, require exact brand and normalized pack identity.
  IF v_name_key = '' OR v_brand_key = '' OR v_pack_key = '' THEN
    RETURN;
  END IF;

  WITH candidates AS (
    SELECT
      uv.source_universal_product_id AS id,
      greatest(
        public.similarity(public.rivocity_normalize_product_name(f.name), v_name_key),
        public.word_similarity(public.rivocity_normalize_product_name(f.name), v_name_key),
        public.word_similarity(v_name_key, public.rivocity_normalize_product_name(f.name))
      )::real AS score
    FROM public.universal_product_variants uv
    JOIN public.universal_product_families f ON f.id = uv.universal_product_id
    WHERE uv.status = 'active'
      AND f.status = 'active'
      AND uv.source_universal_product_id IS NOT NULL
      AND lower(trim(coalesce(f.brand, ''))) = v_brand_key
      AND public.rivocity_normalize_pack(uv.pack_size) = v_pack_key
      AND (v_unit_key = '' OR public.rivocity_normalize_uom(uv.unit) = v_unit_key)
      -- If the supplier provided a separate variant/packaging value, it must match.
      AND (v_variant_key = '' OR public.rivocity_normalize_product_name(uv.product_variant) = v_variant_key)
      AND (v_packaging_key = '' OR public.rivocity_normalize_product_name(uv.packaging_type) = v_packaging_key)
      -- If the CSV omitted those columns, the values must still be visible in its product name.
      AND (
        nullif(public.rivocity_normalize_product_name(uv.product_variant), '') IS NULL
        OR position(public.rivocity_normalize_product_name(uv.product_variant) in v_name_key) > 0
      )
      AND (
        nullif(public.rivocity_normalize_product_name(uv.packaging_type), '') IS NULL
        OR position(public.rivocity_normalize_product_name(uv.packaging_type) in v_name_key) > 0
      )
      AND (
        public.similarity(public.rivocity_normalize_product_name(f.name), v_name_key) >= 0.55
        OR public.word_similarity(public.rivocity_normalize_product_name(f.name), v_name_key) >= 0.78
        OR public.word_similarity(v_name_key, public.rivocity_normalize_product_name(f.name)) >= 0.78
      )
  ),
  grouped AS (
    SELECT id, max(score) AS score
    FROM candidates
    GROUP BY id
  )
  SELECT count(*),
         (array_agg(id ORDER BY score DESC, id))[1],
         max(score)
    INTO v_count, v_match_id, v_top_score
  FROM grouped;

  IF v_count = 0 OR v_match_id IS NULL THEN
    RETURN;
  END IF;

  SELECT max(score) INTO v_second_score
  FROM (
    SELECT id, max(score) AS score
    FROM (
      SELECT
        uv.source_universal_product_id AS id,
        greatest(
          public.similarity(public.rivocity_normalize_product_name(f.name), v_name_key),
          public.word_similarity(public.rivocity_normalize_product_name(f.name), v_name_key),
          public.word_similarity(v_name_key, public.rivocity_normalize_product_name(f.name))
        )::real AS score
      FROM public.universal_product_variants uv
      JOIN public.universal_product_families f ON f.id = uv.universal_product_id
      WHERE uv.status = 'active'
        AND f.status = 'active'
        AND uv.source_universal_product_id IS NOT NULL
        AND lower(trim(coalesce(f.brand, ''))) = v_brand_key
        AND public.rivocity_normalize_pack(uv.pack_size) = v_pack_key
        AND (v_unit_key = '' OR public.rivocity_normalize_uom(uv.unit) = v_unit_key)
        AND (v_variant_key = '' OR public.rivocity_normalize_product_name(uv.product_variant) = v_variant_key)
        AND (v_packaging_key = '' OR public.rivocity_normalize_product_name(uv.packaging_type) = v_packaging_key)
        AND (
          nullif(public.rivocity_normalize_product_name(uv.product_variant), '') IS NULL
          OR position(public.rivocity_normalize_product_name(uv.product_variant) in v_name_key) > 0
        )
        AND (
          nullif(public.rivocity_normalize_product_name(uv.packaging_type), '') IS NULL
          OR position(public.rivocity_normalize_product_name(uv.packaging_type) in v_name_key) > 0
        )
        AND (
          public.similarity(public.rivocity_normalize_product_name(f.name), v_name_key) >= 0.55
          OR public.word_similarity(public.rivocity_normalize_product_name(f.name), v_name_key) >= 0.78
          OR public.word_similarity(v_name_key, public.rivocity_normalize_product_name(f.name)) >= 0.78
        )
    ) raw_candidates
    GROUP BY id
  ) ranked
  WHERE id <> v_match_id;

  -- If multiple candidates remain, only auto-link when the best candidate is
  -- clearly stronger. Otherwise let the admin review the ambiguity.
  IF v_count = 1 OR (v_second_score IS NOT NULL AND v_top_score - v_second_score >= 0.10) THEN
    RETURN QUERY SELECT v_match_id, 'family_variant_verified'::text;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.resolve_vendor_import_family_variant(text,text,text,text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_vendor_import_family_variant(text,text,text,text,text,text,text) TO authenticated;

-- Preserve the previous resolver as a fallback for normalized names, aliases,
-- barcode-only legacy products and verified fuzzy matches.
ALTER FUNCTION public.resolve_vendor_import_master(text,text,text,text,text,text,text)
  RENAME TO resolve_vendor_import_master_legacy_20261210;

CREATE OR REPLACE FUNCTION public.resolve_vendor_import_master(
  p_name text, p_brand text, p_pack_size text, p_unit text,
  p_variant text, p_barcode text, p_packaging_type text
)
RETURNS TABLE(universal_product_id uuid, match_method text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_match_id uuid;
  v_method text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.vendors v WHERE v.auth_user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;

  SELECT r.universal_product_id, r.match_method
    INTO v_match_id, v_method
  FROM public.resolve_vendor_import_family_variant(
    p_name, p_brand, p_pack_size, p_unit, p_variant, p_barcode, p_packaging_type
  ) r
  LIMIT 1;

  IF v_match_id IS NOT NULL THEN
    RETURN QUERY SELECT v_match_id, v_method;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT r.universal_product_id, r.match_method
  FROM public.resolve_vendor_import_master_legacy_20261210(
    p_name, p_brand, p_pack_size, p_unit, p_variant, p_barcode, p_packaging_type
  ) r;
END;
$function$;

REVOKE ALL ON FUNCTION public.resolve_vendor_import_master(text,text,text,text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_vendor_import_master(text,text,text,text,text,text,text) TO authenticated;

-- Reconcile existing requests only when the family/variant matcher produces a
-- unique deterministic master SKU. Everything else remains in the review queue.
CREATE OR REPLACE FUNCTION public.admin_auto_link_family_variant_requests()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_request record;
  v_match record;
  v_decision jsonb;
  v_linked integer := 0;
  v_left integer := 0;
  v_product_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.admin_users a
    WHERE a.auth_user_id = auth.uid() AND a.is_active = true
  ) THEN
    RAISE EXCEPTION 'Active admin access required';
  END IF;

  FOR v_request IN
    SELECT *
    FROM public.vendor_catalogue_match_requests
    WHERE status = 'pending'
    ORDER BY created_at ASC
  LOOP
    SELECT r.universal_product_id, r.match_method
      INTO v_match
    FROM public.resolve_vendor_import_family_variant(
      v_request.vendor_product_name,
      v_request.brand,
      v_request.pack_size,
      v_request.unit,
      v_request.product_variant,
      v_request.barcode,
      v_request.packaging_type
    ) r
    LIMIT 1;

    IF v_match.universal_product_id IS NULL THEN
      v_left := v_left + 1;
      CONTINUE;
    END IF;

    v_decision := public.admin_decide_vendor_catalogue_match_request(
      v_request.id,
      'approve',
      v_match.universal_product_id,
      'Automatically linked by a unique family/variant match (' || coalesce(v_match.match_method, 'verified') || ').'
    );

    v_product_id := nullif(v_decision->>'product_id', '')::uuid;
    IF v_product_id IS NOT NULL THEN
      UPDATE public.products p
      SET
        universal_product_family_id = selected_variant.universal_product_id,
        universal_product_variant_id = selected_variant.id,
        updated_at = now()
      FROM LATERAL (
        SELECT uv.id, uv.universal_product_id
        FROM public.universal_product_variants uv
        WHERE uv.source_universal_product_id = v_match.universal_product_id
          AND uv.status = 'active'
        ORDER BY uv.created_at DESC
        LIMIT 1
      ) selected_variant
      WHERE p.id = v_product_id;
    END IF;

    v_linked := v_linked + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'auto_linked', v_linked,
    'left_for_review', v_left
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_auto_link_family_variant_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_auto_link_family_variant_requests() TO authenticated;
