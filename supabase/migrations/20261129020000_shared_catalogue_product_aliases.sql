-- Conservative Smart Import aliases for the shared master catalogue.
-- Name token order may differ, but brand, pack size, unit and variant must match exactly.
-- Ambiguous matches return NULL and remain new/review candidates.

CREATE OR REPLACE FUNCTION public.rivocity_normalize_product_name(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT coalesce(string_agg(token, ' ' ORDER BY token), '')
  FROM (
    SELECT DISTINCT token
    FROM regexp_split_to_table(
      regexp_replace(lower(trim(coalesce(p_value, ''))), '[^[:alnum:]]+', ' ', 'g'),
      '[[:space:]]+'
    ) AS token
    WHERE token <> ''
  ) normalized;
$$;

CREATE TABLE IF NOT EXISTS public.universal_product_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  universal_product_id uuid NOT NULL REFERENCES public.universal_products(id) ON DELETE CASCADE,
  alias_name text NOT NULL,
  normalized_alias text NOT NULL,
  brand_normalized text NOT NULL DEFAULT '',
  pack_normalized text NOT NULL DEFAULT '',
  unit_normalized text NOT NULL DEFAULT '',
  variant_normalized text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT 'vendor_import',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT universal_product_aliases_identity_unique UNIQUE (
    universal_product_id, normalized_alias, brand_normalized,
    pack_normalized, unit_normalized, variant_normalized
  )
);

-- Older deployments already have a required `alias` column. Keep it in sync
-- with `alias_name` so this migration works on both old and fresh databases.
ALTER TABLE public.universal_product_aliases
  ADD COLUMN IF NOT EXISTS alias text;

CREATE OR REPLACE FUNCTION public.sync_universal_product_alias_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $
BEGIN
  NEW.alias_name := coalesce(nullif(trim(NEW.alias_name), ''), nullif(trim(NEW.alias), ''));
  NEW.alias := coalesce(nullif(trim(NEW.alias_name), ''), nullif(trim(NEW.alias), ''));
  NEW.normalized_alias := public.rivocity_normalize_product_name(NEW.alias_name);
  RETURN NEW;
END;
$;

DROP TRIGGER IF EXISTS sync_universal_product_alias_columns_trigger
ON public.universal_product_aliases;

CREATE TRIGGER sync_universal_product_alias_columns_trigger
BEFORE INSERT OR UPDATE ON public.universal_product_aliases
FOR EACH ROW EXECUTE FUNCTION public.sync_universal_product_alias_columns();

UPDATE public.universal_product_aliases
SET alias_name = coalesce(nullif(trim(alias_name), ''), alias),
    alias = coalesce(nullif(trim(alias_name), ''), alias),
    normalized_alias = public.rivocity_normalize_product_name(coalesce(nullif(trim(alias_name), ''), alias))
WHERE alias_name IS NULL OR trim(alias_name) = ''
   OR alias IS NULL OR trim(alias) = ''
   OR normalized_alias IS NULL OR trim(normalized_alias) = '';

-- Existing installations may have an older uniqueness definition. Remove duplicate
-- identity rows before ensuring the composite key required by ON CONFLICT exists.
DELETE FROM public.universal_product_aliases older
USING public.universal_product_aliases newer
WHERE older.id > newer.id
  AND older.universal_product_id = newer.universal_product_id
  AND older.normalized_alias = newer.normalized_alias
  AND older.brand_normalized = newer.brand_normalized
  AND older.pack_normalized = newer.pack_normalized
  AND older.unit_normalized = newer.unit_normalized
  AND older.variant_normalized = newer.variant_normalized;

CREATE UNIQUE INDEX IF NOT EXISTS universal_product_aliases_identity_unique
ON public.universal_product_aliases (
  universal_product_id, normalized_alias, brand_normalized,
  pack_normalized, unit_normalized, variant_normalized
);

CREATE INDEX IF NOT EXISTS universal_product_aliases_match_idx
ON public.universal_product_aliases (
  normalized_alias, brand_normalized, pack_normalized,
  unit_normalized, variant_normalized
);

ALTER TABLE public.universal_product_aliases ENABLE ROW LEVEL SECURITY;
-- Vendors must not query the shared alias table directly. The SECURITY DEFINER
-- resolver below returns only a unique master ID and match method.
DROP POLICY IF EXISTS "Authenticated users can read product aliases" ON public.universal_product_aliases;
REVOKE ALL ON TABLE public.universal_product_aliases FROM anon, authenticated;

-- Resolve only when the full identity matches and exactly one master product qualifies.
CREATE OR REPLACE FUNCTION public.resolve_vendor_import_master(
  p_name text,
  p_brand text DEFAULT NULL,
  p_pack_size text DEFAULT NULL,
  p_unit text DEFAULT NULL,
  p_variant text DEFAULT NULL
)
RETURNS TABLE(universal_product_id uuid, match_method text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name_key text := public.rivocity_normalize_product_name(p_name);
  v_brand_key text := lower(trim(coalesce(p_brand, '')));
  v_pack_key text := regexp_replace(lower(trim(coalesce(p_pack_size, ''))), '[[:space:]]+', '', 'g');
  v_unit_key text := lower(trim(coalesce(p_unit, '')));
  v_variant_key text := public.rivocity_normalize_product_name(p_variant);
  v_match_id uuid;
  v_match_count integer;
  v_method text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.vendors v WHERE v.auth_user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;

  IF v_name_key = '' THEN RETURN; END IF;

  WITH candidates AS (
    SELECT up.id,
      CASE WHEN public.rivocity_normalize_product_name(up.name) = v_name_key
        THEN 'normalized_name' ELSE 'known_alias' END AS method
    FROM public.universal_products up
    WHERE public.rivocity_normalize_product_name(up.name) = v_name_key
      AND lower(trim(coalesce(up.brand, ''))) = v_brand_key
      AND regexp_replace(lower(trim(coalesce(up.weight, up.pack_size, ''))), '[[:space:]]+', '', 'g') = v_pack_key
      AND lower(trim(coalesce(up.unit, ''))) = v_unit_key
      AND public.rivocity_normalize_product_name(up.product_variant) = v_variant_key

    UNION

    SELECT a.universal_product_id, 'known_alias' AS method
    FROM public.universal_product_aliases a
    WHERE a.normalized_alias = v_name_key
      AND a.brand_normalized = v_brand_key
      AND a.pack_normalized = v_pack_key
      AND a.unit_normalized = v_unit_key
      AND a.variant_normalized = v_variant_key
  )
  SELECT count(DISTINCT id), min(id::text)::uuid, min(method)
  INTO v_match_count, v_match_id, v_method
  FROM candidates;

  IF v_match_count = 1 THEN
    RETURN QUERY SELECT v_match_id, v_method;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_vendor_import_master(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_vendor_import_master(text,text,text,text,text) TO authenticated;

-- Learn a vendor's reordered/normalized name only when it is demonstrably the
-- same token set as the canonical master name and all identity fields agree.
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

  IF NOT FOUND THEN RETURN NEW; END IF;

  v_listing_pack := regexp_replace(lower(trim(coalesce(NEW.weight, ''))), '[[:space:]]+', '', 'g');
  v_master_pack := regexp_replace(lower(trim(coalesce(v_master.weight, v_master.pack_size, ''))), '[[:space:]]+', '', 'g');
  v_listing_variant := public.rivocity_normalize_product_name(v_master.product_variant);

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
  ON CONFLICT (
    universal_product_id, normalized_alias, brand_normalized,
    pack_normalized, unit_normalized, variant_normalized
  ) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS capture_safe_vendor_product_alias ON public.products;
CREATE TRIGGER capture_safe_vendor_product_alias
AFTER INSERT OR UPDATE OF universal_product_id, name, brand, weight, unit
ON public.products
FOR EACH ROW EXECUTE FUNCTION public.capture_safe_vendor_product_alias();

-- Seed canonical names as aliases for existing master products.
INSERT INTO public.universal_product_aliases (
  universal_product_id, alias_name, normalized_alias, brand_normalized,
  pack_normalized, unit_normalized, variant_normalized, source
)
SELECT up.id, up.name, public.rivocity_normalize_product_name(up.name),
  lower(trim(coalesce(up.brand, ''))),
  regexp_replace(lower(trim(coalesce(up.weight, up.pack_size, ''))), '[[:space:]]+', '', 'g'),
  lower(trim(coalesce(up.unit, ''))),
  public.rivocity_normalize_product_name(up.product_variant),
  'canonical'
FROM public.universal_products up
WHERE nullif(trim(up.name), '') IS NOT NULL
ON CONFLICT (
  universal_product_id, normalized_alias, brand_normalized,
  pack_normalized, unit_normalized, variant_normalized
) DO NOTHING;
