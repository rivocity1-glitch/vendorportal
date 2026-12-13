-- Keep the existing Fashion-specific variant workflow working in the hierarchical taxonomy.
INSERT INTO public.product_categories
  (name, slug, parent_id, status, display_order, requires_drug_license, is_visible_in_storefront)
SELECT 'Fashion', 'fashion',
       parent.id, 'active', 1, false, true
FROM public.product_categories parent
WHERE parent.slug = 'fashion-footwear'
ON CONFLICT (slug) DO UPDATE
SET name = EXCLUDED.name,
    parent_id = EXCLUDED.parent_id,
    status = 'active',
    updated_at = now();
