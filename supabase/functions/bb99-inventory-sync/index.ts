import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function clean(value: unknown): string | null {
  const result = String(value ?? "").trim();
  return result.length ? result : null;
}

function numeric(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function extractPack(value: unknown): string | null {
  const match = String(value ?? "").match(/\b(\d+(?:\.\d+)?)\s*(kg|g|gm|mg|ml|l|ltr|pcs?|pack)\b/i);
  return match ? match[0].replace(/\s+/g, "") : null;
}

async function fingerprint(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function mapWithConcurrency<T>(
  items: T[],
  concurrency: number,
  handler: (item: T, index: number) => Promise<void>,
) {
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      await handler(items[index], index);
    }
  });
  await Promise.all(workers);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);

  try {
    const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\\s+/i, "").trim();
    if (!bearer) return json({ error: "Authentication required" }, 401);

    // Scheduled server-to-server runs use the project's service-role JWT.
    // Supabase verifies this JWT at the gateway; never expose it to vendor clients.
    const isServiceRole = bearer === serviceKey;
    let userId: string | null = null;
    let vendor: { id: string; status: string } | null = null;
    let adminUser: { id: string } | null = null;

    if (!isServiceRole) {
      const authClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: `Bearer ${bearer}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: auth, error: authError } = await authClient.auth.getUser(bearer);
      if (authError || !auth.user) return json({ error: "Invalid or expired session" }, 401);
      userId = auth.user.id;

      const { data: vendorRow } = await admin.from("vendors")
        .select("id,status")
        .eq("auth_user_id", userId)
        .maybeSingle();
      vendor = vendorRow;

      const { data: adminRow } = await admin.from("admin_users")
        .select("id")
        .eq("auth_user_id", userId)
        .eq("is_active", true)
        .maybeSingle();
      adminUser = adminRow;

      if (!vendor && !adminUser) return json({ error: "Vendor or active admin account required" }, 403);
    } else {
      adminUser = { id: "service-role-scheduler" };
    }

    const body = await req.json().catch(() => ({}));
    const dryRun = body?.dry_run === true;
    const requestedVendorId = adminUser && body?.vendor_id ? String(body.vendor_id) : null;
    const targetVendorId = vendor?.id || requestedVendorId;
    if (!targetVendorId) return json({ error: "No target vendor integration was selected" }, 400);

    const { data: integration, error: integrationError } = await admin
      .from("vendor_inventory_integrations")
      .select("*")
      .eq("vendor_id", targetVendorId)
      .eq("provider", "bb99")
      .maybeSingle();

    if (integrationError) throw integrationError;
    if (!integration) return json({ error: "BB99 integration is not configured for this vendor" }, 404);
    if (vendor && integration.vendor_id !== vendor.id) return json({ error: "You cannot sync another vendor's inventory" }, 403);
    if (!dryRun && !integration.is_enabled) {
      return json({ error: "Integration is disabled. Enable it after adding the BB99 credentials and completing a feed test." }, 409);
    }

    const apiKey = Deno.env.get("BB99_API_KEY");
    const partnerToken = Deno.env.get("BB99_PARTNER_TOKEN");
    if (!apiKey || !partnerToken) {
      return json({
        error: "BB99 credentials are not configured in Supabase Edge Function secrets.",
        required_secrets: ["BB99_API_KEY", "BB99_PARTNER_TOKEN"],
      }, 503);
    }

    const response = await fetch(integration.endpoint_url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": apiKey,
        "x-bb99-partner": partnerToken,
      },
      body: JSON.stringify({ p_action: "feed", p: {} }),
      signal: AbortSignal.timeout(45000),
    });

    const raw = await response.text();
    if (!response.ok) {
      throw new Error(`BB99 feed returned HTTP ${response.status}: ${raw.slice(0, 500)}`);
    }

    let feed: any;
    try { feed = JSON.parse(raw); } catch { throw new Error("BB99 feed did not return valid JSON"); }

    const products = Array.isArray(feed?.products) ? feed.products : [];
    const declaredCount = numeric(feed?.count, -1);
    if (feed?.full_snapshot !== true || declaredCount !== products.length || products.length === 0) {
      throw new Error(`Feed validation failed: full_snapshot=${String(feed?.full_snapshot)}, declared_count=${declaredCount}, received=${products.length}. No inventory changes were made.`);
    }

    const externalIds = products.map((item: any) => clean(item.product_id) || clean(item.sku)).filter(Boolean) as string[];
    if (new Set(externalIds).size !== externalIds.length) {
      throw new Error("Feed contains duplicate product_id/SKU values. No inventory changes were made.");
    }

    if (dryRun) {
      return json({
        success: true,
        dry_run: true,
        provider: "bb99",
        api_version: feed.api_version ?? null,
        as_of: feed.as_of ?? null,
        full_snapshot: true,
        count: products.length,
        sample: products.slice(0, 5).map((item: any) => ({
          product_id: item.product_id ?? null,
          sku: item.sku ?? null,
          name: item.name ?? null,
          brand: item.brand ?? null,
          selling_price: item.selling_price ?? null,
          mrp: item.mrp ?? null,
          quantity: item.quantity ?? null,
          is_available: item.is_available ?? null,
        })),
        note: "Feed validated. No catalogue, vendor listing, or stock rows were changed.",
      });
    }

    const { data: categoryRows, error: categoryError } = await admin.from("product_categories")
      .select("id,name")
      .eq("status", "active")
      .not("parent_id", "is", null);
    if (categoryError) throw categoryError;
    const categoryKey = (value: unknown) => String(value ?? "").normalize("NFKD")
      .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const categoryIds = new Map<string, string>(
      (categoryRows || []).map((row: any) => [categoryKey(row.name), row.id])
    );

    const counts = {
      imported: 0,
      created_vendor_listings: 0,
      updated_vendor_listings: 0,
      created_catalogue_products: 0,
      review_required: 0,
      failed: 0,
      deactivated_missing: 0,
    };
    const queueRows: any[] = [];
    const errors: Array<{ sku: string | null; name: string | null; reason: string }> = [];

    await mapWithConcurrency(products, 5, async (item: any, index: number) => {
      const name = clean(item.name);
      const externalId = clean(item.product_id) || clean(item.sku);
      const sku = clean(item.sku) || externalId;
      if (!name || !externalId) {
        counts.failed++;
        errors.push({ sku, name, reason: "Missing product name or stable external product ID" });
        return;
      }

      if (Array.isArray(item.variants) && item.variants.length > 0) {
        const reason = "Nested BB99 variants require a dedicated variant mapping; this product was held for review.";
        counts.review_required++;
        errors.push({ sku, name, reason });
        queueRows.push({
          source_fingerprint: await fingerprint(`${targetVendorId}:bb99:${externalId}`),
          source_file: "bb99_api_v81",
          source_row_number: index + 1,
          product_name: name,
          brand: clean(item.brand),
          source_company: integration.external_shop_name,
          source_sku: sku,
          reason,
          payload: { ...item, source_system: "bb99", source_product_id: externalId },
          review_status: "pending",
        });
        return;
      }

      const rawBarcode = clean(item.barcode);
      const gtin = rawBarcode && /^\d{8,14}$/.test(rawBarcode) ? rawBarcode : null;
      const pack = extractPack(item.variant_label) || extractPack(name);
      const available = item.is_available !== false;
      const quantity = available ? Math.max(0, Math.floor(numeric(item.quantity, 0))) : 0;
      const sellingPrice = Math.max(0, numeric(item.selling_price, 0));
      const payload = {
        name,
        sourceName: name,
        brand: clean(item.brand),
        description: clean(item.description),
        barcode: gtin,
        sku,
        unit: clean(item.unit),
        packSize: pack,
        weight: pack,
        productVariant: clean(item.variant_label),
        packagingType: null,
        sellingPrice,
        mrp: Math.max(0, numeric(item.mrp, 0)),
        stock: quantity,
        categoryId: (() => {
          const rawCategory = clean(item.category);
          const categoryName = rawCategory ? rawCategory.split(/[>\\/|]/).filter(Boolean).pop()?.trim() : null;
          return categoryName ? categoryIds.get(categoryKey(categoryName)) || null : null;
        })(),
        createCatalogueProduct: true,
        sourceSystem: "bb99",
        sourceProductId: externalId,
        sourceSku: sku,
        sourceCategory: clean(item.category),
        sourceImageUrl: clean(item.image_url) || (Array.isArray(item.images) ? clean(item.images[0]) : null),
        sourceApiVersion: feed.api_version ?? null,
      };

      try {
        const { data, error } = await admin.rpc("import_vendor_product_from_integration", {
          p_vendor_id: targetVendorId,
          p_product: payload,
        });
        if (error) throw error;
        const result = Array.isArray(data) ? data[0] : data;
        counts.imported++;
        if (result?.created_vendor_listing) counts.created_vendor_listings++;
        else counts.updated_vendor_listings++;
        if (result?.created_catalogue_product) counts.created_catalogue_products++;
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Import failed";
        counts.review_required++;
        errors.push({ sku, name, reason });
        queueRows.push({
          source_fingerprint: await fingerprint(`${targetVendorId}:bb99:${externalId}`),
          source_file: "bb99_api_v81",
          source_row_number: index + 1,
          product_name: name,
          brand: clean(item.brand),
          source_company: integration.external_shop_name,
          source_sku: sku,
          reason,
          payload: { ...item, source_system: "bb99", source_product_id: externalId },
          review_status: "pending",
        });
      }
    });

    if (queueRows.length) {
      const { error } = await admin.from("catalogue_import_review_queue")
        .upsert(queueRows, { onConflict: "source_fingerprint", ignoreDuplicates: true });
      if (error) throw new Error(`Review queue write failed: ${error.message}`);
    }

    // Only a validated full snapshot may deactivate products removed from BB99.
    const { data: existingRows, error: existingError } = await admin.from("products")
      .select("id,invoice_raw")
      .eq("vendor_id", targetVendorId)
      .not("invoice_raw", "is", null);
    if (existingError) throw existingError;

    const currentIds = new Set(externalIds);
    const missingIds = (existingRows || [])
      .filter((row: any) => row.invoice_raw?.sourceSystem === "bb99" &&
        row.invoice_raw?.sourceProductId &&
        !currentIds.has(String(row.invoice_raw.sourceProductId)))
      .map((row: any) => row.id);

    for (let i = 0; i < missingIds.length; i += 100) {
      const batch = missingIds.slice(i, i + 100);
      const { error } = await admin.from("products")
        .update({ stock: 0, status: "inactive", updated_at: new Date().toISOString() })
        .in("id", batch)
        .eq("vendor_id", targetVendorId);
      if (error) throw error;
      counts.deactivated_missing += batch.length;
    }

    const status = counts.failed === 0 && counts.review_required === 0 ? "success" : "partial";
    const { error: updateError } = await admin.from("vendor_inventory_integrations")
      .update({
        last_sync_at: new Date().toISOString(),
        last_sync_status: status,
        last_sync_message: `Imported ${counts.imported}; review ${counts.review_required}; deactivated ${counts.deactivated_missing}.`,
        last_feed_count: products.length,
        last_imported_count: counts.imported,
        last_review_count: counts.review_required,
        last_deactivated_count: counts.deactivated_missing,
        updated_at: new Date().toISOString(),
      })
      .eq("id", integration.id);
    if (updateError) throw updateError;

    return json({
      success: counts.failed === 0,
      provider: "bb99",
      api_version: feed.api_version ?? null,
      as_of: feed.as_of ?? null,
      full_snapshot: true,
      feed_count: products.length,
      counts,
      errors: errors.slice(0, 50),
      note: "Unmatched or invalid product identities are held in catalogue_import_review_queue and are not published as vendor listings.",
    });
  } catch (error) {
    console.error("bb99-inventory-sync", error);
    return json({ error: error instanceof Error ? error.message : "BB99 inventory sync failed" }, 500);
  }
});
