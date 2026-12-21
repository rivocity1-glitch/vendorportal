import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  CloudDownload,
  Database,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { supabase } from "../../../lib/supabase";

type Integration = {
  id: string;
  vendor_id: string;
  provider: string;
  external_shop_name: string;
  endpoint_url: string;
  sync_interval_seconds: number;
  is_enabled: boolean;
  last_sync_at: string | null;
  last_sync_status: string | null;
  last_sync_message: string | null;
  last_feed_count: number;
  last_imported_count: number;
  last_review_count: number;
  last_deactivated_count: number;
};

type FeedTest = {
  feed_count: number;
  api_version: number | null;
  as_of: string | null;
  sample: Array<{
    product_id: string | null;
    sku: string | null;
    name: string | null;
    brand: string | null;
    selling_price: number | null;
    mrp: number | null;
    quantity: number | null;
    is_available: boolean | null;
  }>;
};

export function InventoryIntegrations() {
  const [integration, setIntegration] = useState<Integration | null>(null);
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [feedTest, setFeedTest] = useState<FeedTest | null>(null);
  const [syncResult, setSyncResult] = useState<any>(null);

  const loadIntegration = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || !auth.user) throw new Error("Sign in again to view inventory integrations.");

      const { data: vendor, error: vendorError } = await supabase
        .from("vendors")
        .select("id")
        .eq("auth_user_id", auth.user.id)
        .maybeSingle();
      if (vendorError) throw vendorError;
      if (!vendor) throw new Error("This account is not linked to a vendor profile.");

      const { data, error: integrationError } = await supabase
        .from("vendor_inventory_integrations")
        .select("*")
        .eq("vendor_id", vendor.id)
        .eq("provider", "bb99")
        .maybeSingle();
      if (integrationError) throw integrationError;
      setIntegration(data as Integration | null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load inventory integration.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadIntegration();
  }, [loadIntegration]);

  const invokeSync = async (dryRun: boolean) => {
    setError("");
    setNotice("");
    setFeedTest(null);
    setSyncResult(null);
    if (dryRun) setTesting(true);
    else setSyncing(true);

    try {
      const { data, error: invokeError } = await supabase.functions.invoke("bb99-inventory-sync", {
        body: dryRun ? { dry_run: true } : {},
      });
      if (invokeError) {
        const context = (invokeError as any).context;
        let detail = invokeError.message || "Inventory sync request failed.";
        if (context && typeof context.json === "function") {
          try {
            const payload = await context.json();
            detail = payload?.error || detail;
          } catch {
            // Keep the SDK error message.
          }
        }
        throw new Error(detail);
      }
      if (!data?.success) throw new Error(data?.error || "BB99 did not confirm the requested operation.");

      if (dryRun) {
        setFeedTest(data as FeedTest);
        setNotice("Feed test passed. No products or stock records were changed.");
      } else {
        setSyncResult(data);
        setNotice("BB99 inventory sync completed. Review the results below.");
        await loadIntegration();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "BB99 operation failed.");
    } finally {
      setTesting(false);
      setSyncing(false);
    }
  };

  const lastSyncLabel = integration?.last_sync_at
    ? new Date(integration.last_sync_at).toLocaleString("en-IN")
    : "Not synced yet";

  if (loading) {
    return <div className="flex min-h-64 items-center justify-center text-sm text-muted-foreground">Loading inventory integrations…</div>;
  }

  return (
    <div className="space-y-6 p-4 lg:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-600">External inventory</p>
          <h1 className="mt-1 text-2xl font-bold text-foreground">Inventory Integrations</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Connect an existing POS or inventory system and keep its products, prices and stock aligned with RivoCity.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadIntegration()}
          disabled={loading}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm font-semibold hover:bg-muted disabled:opacity-50"
        >
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </div>
      )}
      {notice && (
        <div role="status" className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> {notice}
        </div>
      )}

      {!integration ? (
        <div className="rounded-2xl border border-border bg-card p-6 text-center">
          <Database className="mx-auto h-9 w-9 text-muted-foreground" />
          <h2 className="mt-3 text-lg font-bold text-foreground">No integration assigned</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            No external POS connection is assigned to this vendor account yet. Contact RivoCity support to configure one.
          </p>
        </div>
      ) : (
        <>
          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600">
                  <Database className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-foreground">{integration.external_shop_name}</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">Provider: BB99 · API v81</p>
                </div>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${integration.is_enabled ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"}`}>
                {integration.is_enabled ? "Sync enabled" : "Connection configured · Sync disabled"}
              </span>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
              <div className="rounded-xl bg-muted/50 p-3">
                <p className="text-xs text-muted-foreground">Last feed size</p>
                <p className="mt-1 text-xl font-bold text-foreground">{integration.last_feed_count || "—"}</p>
              </div>
              <div className="rounded-xl bg-muted/50 p-3">
                <p className="text-xs text-muted-foreground">Imported listings</p>
                <p className="mt-1 text-xl font-bold text-foreground">{integration.last_imported_count || "—"}</p>
              </div>
              <div className="rounded-xl bg-muted/50 p-3">
                <p className="text-xs text-muted-foreground">Needs review</p>
                <p className="mt-1 text-xl font-bold text-foreground">{integration.last_review_count || "—"}</p>
              </div>
              <div className="rounded-xl bg-muted/50 p-3">
                <p className="text-xs text-muted-foreground">Last sync status</p>
                <p className="mt-1 text-sm font-bold capitalize text-foreground">{integration.last_sync_status || "Pending"}</p>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5"><Clock3 className="h-3.5 w-3.5" /> Last sync: {lastSyncLabel}</span>
              <span>Target sync interval: {Math.round(integration.sync_interval_seconds / 60)} minutes · Scheduler not activated</span>
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void invokeSync(true)}
                disabled={testing || syncing}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-semibold hover:bg-muted disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${testing ? "animate-spin" : ""}`} />
                {testing ? "Testing feed…" : "Test connection"}
              </button>
              <button
                type="button"
                onClick={() => void invokeSync(false)}
                disabled={!integration.is_enabled || testing || syncing}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                title={!integration.is_enabled ? "RivoCity admin must enable the integration after the feed test." : "Import the latest BB99 stock snapshot"}
              >
                <CloudDownload className={`h-4 w-4 ${syncing ? "animate-pulse" : ""}`} />
                {syncing ? "Syncing inventory…" : "Sync inventory now"}
              </button>
            </div>
          </section>

          {feedTest && (
            <section className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-emerald-600" />
                <h3 className="font-bold text-foreground">Feed validation passed</h3>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {feedTest.feed_count} products received · API version {feedTest.api_version ?? "unknown"} · Snapshot time {feedTest.as_of || "not supplied"}.
              </p>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-xs">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr><th className="py-2 pr-3">Product</th><th className="py-2 pr-3">SKU</th><th className="py-2 pr-3">Selling price</th><th className="py-2 pr-3">MRP</th><th className="py-2">Stock</th></tr>
                  </thead>
                  <tbody>
                    {(feedTest.sample || []).map((item, index) => (
                      <tr key={item.product_id || item.sku || index} className="border-b border-border/60">
                        <td className="py-2 pr-3 font-medium text-foreground">{item.name || "Unnamed product"}</td>
                        <td className="py-2 pr-3 text-muted-foreground">{item.sku || "—"}</td>
                        <td className="py-2 pr-3 text-foreground">₹{Number(item.selling_price || 0).toFixed(2)}</td>
                        <td className="py-2 pr-3 text-muted-foreground">₹{Number(item.mrp || 0).toFixed(2)}</td>
                        <td className="py-2 text-foreground">{item.is_available === false ? 0 : Number(item.quantity || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {syncResult && (
            <section className="rounded-2xl border border-border bg-card p-5">
              <h3 className="font-bold text-foreground">Latest sync results</h3>
              <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
                {[
                  ["Imported", syncResult.counts?.imported ?? 0],
                  ["New listings", syncResult.counts?.created_vendor_listings ?? 0],
                  ["Catalogue products", syncResult.counts?.created_catalogue_products ?? 0],
                  ["Review required", syncResult.counts?.review_required ?? 0],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-xl bg-muted/50 p-3">
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className="mt-1 text-xl font-bold text-foreground">{value}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            Products with incomplete or ambiguous identity are held for catalogue review. Only successfully matched or safely classified products become vendor listings. A validated full snapshot is required before removed products can be marked unavailable.
          </div>
        </>
      )}
    </div>
  );
}
