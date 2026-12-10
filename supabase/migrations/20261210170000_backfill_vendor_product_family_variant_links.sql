-- Backfill existing vendor listings into the family/variant model.
-- This only fills rows where both new linkage columns are empty and a
-- canonical universal-product family member plus active variant exists.

UPDATE public.products AS p
SET
  universal_product_family_id = member.family_id,
  universal_product_variant_id = variant.id,
  updated_at = now()
FROM public.universal_product_family_members AS member
JOIN LATERAL (
  SELECT uv.id
  FROM public.universal_product_variants AS uv
  WHERE uv.source_universal_product_id = member.source_universal_product_id
    AND uv.universal_product_id = member.family_id
    AND uv.status = 'active'
  ORDER BY uv.created_at DESC
  LIMIT 1
) AS variant ON true
WHERE p.universal_product_id = member.source_universal_product_id
  AND p.universal_product_family_id IS NULL
  AND p.universal_product_variant_id IS NULL;
