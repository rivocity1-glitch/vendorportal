import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const authClient = createClient(supabaseUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const db = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function fetchAllPages<T>(buildQuery: () => any, pageSize = 1000): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    const page = (data || []) as T[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

function norm(value: unknown): string {
  return String(value ?? "").normalize("NFKD").toLowerCase()
    .replace(/zero\s*calorie|zero\s*calories|no\s*sugar/g, "zero sugar")
    .replace(/\bcoke\b/g, "coca cola")
    .replace(/(\d+(?:\.\d+)?)\s*(millilit(?:er|re)s?|ml)\b/g, "$1ml")
    .replace(/(\d+(?:\.\d+)?)\s*(lit(?:er|re)s?|ltr|l)\b/g, (_, n) => String(Number(n) * 1000) + "ml")
    .replace(/(\d+(?:\.\d+)?)\s*(kilograms?|kgs?|kg)\b/g, (_, n) => String(Number(n) * 1000) + "g")
    .replace(/(\d+(?:\.\d+)?)\s*(grams?|gms?|gm|g)\b/g, "$1g")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

function packNorm(value: unknown): string {
  const match = norm(value).replace(/ /g, "").match(/^([0-9]+(?:\.[0-9]+)?)(ml|l|ltr|g|gm|kg)$/);
  if (!match) return norm(value);
  let amount = Number(match[1]);
  let unit = match[2];
  if (unit === "l" || unit === "ltr") { amount *= 1000; unit = "ml"; }
  if (unit === "kg") { amount *= 1000; unit = "g"; }
  if (unit === "gm") unit = "g";
  return String(amount) + unit;
}

function image(value: unknown): string | null {
  return typeof value === "string" && /^https?:\/\//i.test(value.trim()) ? value.trim() : null;
}

function extractPack(value: string): string {
  const match = value.match(/\b(\d+(?:\.\d+)?)\s*(ml|millilit(?:er|re)s?|l|ltr|lit(?:er|re)s?|g|gm|grams?|kg)\b/i);
  return match ? match[1] + " " + match[2] : "";
}

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < values.length; i += size) result.push(values.slice(i, i + size));
  return result;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "Authentication required" }, 401);

    const { data: auth, error: authError } = await authClient.auth.getUser(token);
    if (authError || !auth.user) return json({ error: "Invalid or expired session" }, 401);

    const { data: vendor, error: vendorError } = await db.from("vendors")
      .select("id,status").eq("auth_user_id", auth.user.id).maybeSingle();
    if (vendorError || !vendor || String(vendor.status || "").toLowerCase() !== "approved") {
      return json({ error: "An approved vendor account is required." }, 403);
    }

    const body = await req.json();
    const name = String(body?.name ?? "").trim();
    const brand = String(body?.brand ?? "").trim();
    const enteredPack = String(body?.pack_size ?? body?.weight ?? "").trim() || extractPack(name);
    const unit = String(body?.unit ?? "").trim();
    const productVariant = String(body?.product_variant ?? body?.productVariant ?? "").trim();
    const packagingType = String(body?.packaging_type ?? body?.packagingType ?? "").trim();
    const barcode = String(body?.barcode ?? "").replace(/\s+/g, "");
    if (name.length < 3) return json({ status: "unmatched", candidates: [], reason: "Enter at least 3 characters." });

    // Read every active master SKU in stable pages. A 5,000-row cap silently
    // hid catalogue entries once the master catalogue grew beyond that size.
    const masterRows = await fetchAllPages<any>(() => db.from("universal_products")
      .select("id,name,brand,barcode,weight,pack_size,unit,product_variant,packaging_type,image_url,status")
      .eq("status", "active").order("id"));

    const aliasRows: any[] = [];
    const masterIds = masterRows.map((row: any) => row.id);
    for (const idBatch of chunks(masterIds, 400)) {
      const batchAliases = await fetchAllPages<any>(() => db.from("universal_product_aliases")
        .select("id,universal_product_id,alias,alias_name,normalized_alias,brand_normalized,pack_normalized,unit_normalized,variant_normalized,packaging_normalized")
        .in("universal_product_id", idBatch).order("id"));
      aliasRows.push(...batchAliases);
    }

    const aliasesByProduct = new Map<string, any[]>();
    for (const alias of aliasRows) {
      const list = aliasesByProduct.get(alias.universal_product_id) || [];
      list.push(alias);
      aliasesByProduct.set(alias.universal_product_id, list);
    }

    const queryNorm = norm(name);
    const queryTokens = queryNorm.split(" ").filter((token) => token.length > 1);
    const pack = enteredPack ? packNorm(enteredPack) : "";
    const queryBrand = norm(brand);
    const queryUnit = norm(unit);
    const queryVariant = norm(productVariant);
    const queryPackaging = norm(packagingType);

    const candidates = masterRows.map((master: any) => {
      const masterPack = master.pack_size || master.weight || "";
      const masterBrand = norm(master.brand);
      const masterUnit = norm(master.unit);
      const masterVariant = norm(master.product_variant);
      const masterPackaging = norm(master.packaging_type);
      const aliasList = aliasesByProduct.get(master.id) || [];

      const brandCompatible = !queryBrand || masterBrand === queryBrand;
      const packCompatible = !pack || packNorm(masterPack) === pack;
      const unitCompatible = !queryUnit || !masterUnit || masterUnit === queryUnit;
      const variantCompatible = !queryVariant || !masterVariant || masterVariant === queryVariant;
      const packagingCompatible = !queryPackaging || !masterPackaging || masterPackaging === queryPackaging;
      if (!brandCompatible || !packCompatible || !unitCompatible || !variantCompatible || !packagingCompatible) return null;

      const exactAlias = aliasList.some((alias: any) =>
        norm(alias.normalized_alias || alias.alias_name || alias.alias) === queryNorm &&
        (!queryBrand || norm(alias.brand_normalized) === queryBrand) &&
        (!pack || packNorm(alias.pack_normalized) === pack) &&
        (!queryUnit || norm(alias.unit_normalized) === queryUnit) &&
        norm(alias.variant_normalized) === masterVariant &&
        norm(alias.packaging_normalized) === masterPackaging
      );

      const nameMatch = norm(master.name) === queryNorm;
      const barcodeMatch = !!barcode && !!master.barcode &&
        barcode === String(master.barcode).replace(/\s+/g, "");

      const completeIdentityMatch =
        !!queryBrand &&
        !!pack &&
        masterBrand === queryBrand &&
        packNorm(masterPack) === pack &&
        masterUnit === queryUnit &&
        masterVariant === queryVariant &&
        masterPackaging === queryPackaging;

      const barcodeExact = barcodeMatch &&
        (!queryBrand || masterBrand === queryBrand) &&
        (!pack || packNorm(masterPack) === pack) &&
        (!queryUnit || masterUnit === queryUnit) &&
        masterVariant === queryVariant &&
        masterPackaging === queryPackaging;

      const exact = barcodeExact || ((nameMatch || exactAlias) && completeIdentityMatch);

      const searchable = norm([
        master.name,
        master.brand,
        master.product_variant,
        master.packaging_type,
        masterPack,
        ...aliasList.map((alias: any) => alias.alias_name || alias.alias),
      ].join(" "));
      const searchableTokens = new Set(searchable.split(" "));
      const hits = queryTokens.filter((token) => searchableTokens.has(token)).length;
      const score = hits +
        (nameMatch ? 4 : 0) +
        (exactAlias ? 5 : 0) +
        (brandCompatible && queryBrand ? 2 : 0) +
        (packCompatible && pack ? 2 : 0) +
        (unitCompatible && queryUnit ? 1 : 0) +
        (barcodeMatch ? 10 : 0);

      return {
        id: master.id,
        name: master.name,
        brand: master.brand,
        pack_size: masterPack,
        unit: master.unit,
        product_variant: master.product_variant,
        packaging_type: master.packaging_type,
        image_url: image(master.image_url),
        exact,
        score,
        barcode_match: barcodeMatch,
      };
    }).filter((candidate: any) => candidate && candidate.score >= 3)
      .sort((a: any, b: any) => Number(b.exact) - Number(a.exact) || b.score - a.score)
      .slice(0, 10);

    const exactCandidates = candidates.filter((candidate: any) => candidate.exact);
    if (exactCandidates.length > 1) {
      return json({ status: "review", candidates, reason: "Multiple catalogue SKUs match. Select the correct variant." });
    }

    const candidateIds = candidates.map((candidate: any) => candidate.id);
    const { data: familyMembers, error: familyError } = candidateIds.length
      ? await db.from("universal_product_family_members")
        .select("source_universal_product_id,family_id")
        .in("source_universal_product_id", candidateIds)
      : { data: [], error: null };
    if (familyError) throw familyError;

    const familyBySource = new Map((familyMembers || []).map((row: any) => [row.source_universal_product_id, row.family_id]));
    const familyIds = [...new Set((familyMembers || []).map((row: any) => row.family_id))];
    const { data: variantRows, error: variantError } = candidateIds.length
      ? await db.from("universal_product_variants")
        .select("id,universal_product_id,source_universal_product_id,name,pack_size,unit,product_variant,packaging_type,image_url,status")
        .in("source_universal_product_id", candidateIds).eq("status", "active")
      : { data: [], error: null };
    if (variantError) throw variantError;

    const variantsBySource = new Map((variantRows || []).map((variant: any) => [variant.source_universal_product_id, variant]));
    const { data: families, error: familiesError } = familyIds.length
      ? await db.from("universal_product_families").select("id,name,brand,image_url").in("id", familyIds)
      : { data: [], error: null };
    if (familiesError) throw familiesError;

    const familyById = new Map((families || []).map((family: any) => [family.id, family]));
    const enriched = candidates.map((candidate: any) => {
      const familyId = familyBySource.get(candidate.id);
      const variant: any = variantsBySource.get(candidate.id);
      const family: any = familyById.get(familyId);
      return {
        ...candidate,
        family_id: familyId || null,
        family_name: family?.name || candidate.name,
        universal_variant_id: variant?.id || null,
        image_url: image(variant?.image_url) || candidate.image_url || image(family?.image_url),
        pack_size: variant?.pack_size || candidate.pack_size,
        unit: variant?.unit || candidate.unit,
        product_variant: variant?.product_variant ?? candidate.product_variant,
        packaging_type: variant?.packaging_type ?? candidate.packaging_type,
      };
    });

    const exact = enriched.filter((candidate: any) => candidate.exact);
    if (exact.length === 1) return json({ status: "exact", match: exact[0], candidates: enriched });
    return json({
      status: enriched.length ? "review" : "unmatched",
      candidates: enriched,
      reason: enriched.length
        ? "Similar products found. Confirm the exact pack, variant and packaging before linking."
        : "No matching master product found. A new product can be added to the shared catalogue when its brand and pack size are supplied.",
    });
  } catch (error) {
    console.error("match-vendor-master-product failed", error);
    return json({ error: error instanceof Error ? error.message : "Product matching failed" }, 500);
  }
});
