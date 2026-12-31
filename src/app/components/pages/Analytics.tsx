import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, BarChart3, Boxes, RefreshCw, ShoppingBasket, TrendingUp } from "lucide-react";
import { supabase } from "../../../lib/supabase";

type ProductRow = {
  id: string;
  name: string;
  stock: number | null;
  low_stock_threshold: number | null;
  price: number | null;
  mrp: number | null;
  status: string | null;
};

type OrderItemRow = {
  order_id: string;
  product_id: string;
  quantity: number | null;
  products?: { name?: string | null; vendor_id?: string | null } | null;
};

function Metric({ title, value, detail, icon: Icon }: {
  title: string; value: string | number; detail: string; icon: React.ElementType;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{title}</p>
          <p className="mt-1 text-2xl font-bold text-foreground">{value}</p>
          <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
        </div>
        <div className="rounded-xl bg-muted p-3"><Icon className="h-5 w-5 text-foreground" /></div>
      </div>
    </div>
  );
}

export function Analytics() {
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [orderItems, setOrderItems] = useState<OrderItemRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!authData.user) throw new Error("Please sign in again to view store analytics.");

      const { data: vendor, error: vendorError } = await supabase
        .from("vendors")
        .select("id")
        .eq("auth_user_id", authData.user.id)
        .maybeSingle();
      if (vendorError) throw vendorError;
      if (!vendor?.id) throw new Error("Vendor profile not found for this account.");

      const [productsResult, itemsResult] = await Promise.all([
        supabase
          .from("products")
          .select("id,name,stock,low_stock_threshold,price,mrp,status")
          .eq("vendor_id", vendor.id)
          .eq("status", "active")
          .order("name", { ascending: true }),
        supabase
          .from("order_items")
          .select("order_id,product_id,quantity,products!inner(name,vendor_id),orders!inner(order_status)")
          .eq("products.vendor_id", vendor.id)
          .eq("orders.order_status", "delivered")
      ]);
      if (productsResult.error) throw productsResult.error;
      if (itemsResult.error) throw itemsResult.error;
      setProducts((productsResult.data || []) as ProductRow[]);
      setOrderItems((itemsResult.data || []) as unknown as OrderItemRow[]);
    } catch (e: any) {
      setError(e?.message || "Unable to load product intelligence right now.");
      setProducts([]);
      setOrderItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const insights = useMemo(() => {
    const sales = new Map<string, { name: string; units: number }>();
    const baskets = new Map<string, Set<string>>();
    const pairCounts = new Map<string, { first: string; second: string; count: number }>();

    orderItems.forEach((item) => {
      const productName = item.products?.name || products.find(p => p.id === item.product_id)?.name || "Product";
      const previous = sales.get(item.product_id) || { name: productName, units: 0 };
      previous.units += Number(item.quantity || 0);
      sales.set(item.product_id, previous);

      const basket = baskets.get(item.order_id) || new Set<string>();
      basket.add(item.product_id);
      baskets.set(item.order_id, basket);
    });

    baskets.forEach((ids) => {
      const orderedIds = Array.from(ids).sort();
      for (let i = 0; i < orderedIds.length; i++) {
        for (let j = i + 1; j < orderedIds.length; j++) {
          const firstId = orderedIds[i];
          const secondId = orderedIds[j];
          const key = firstId + "::" + secondId;
          const firstName = sales.get(firstId)?.name || products.find(p => p.id === firstId)?.name || "Product";
          const secondName = sales.get(secondId)?.name || products.find(p => p.id === secondId)?.name || "Product";
          const current = pairCounts.get(key) || { first: firstName, second: secondName, count: 0 };
          current.count += 1;
          pairCounts.set(key, current);
        }
      }
    });

    const lowStock = products
      .map(p => ({ ...p, threshold: Number(p.low_stock_threshold ?? 10), currentStock: Number(p.stock ?? 0) }))
      .filter(p => p.currentStock <= p.threshold)
      .sort((a, b) => a.currentStock - b.currentStock);

    const topProducts = Array.from(sales.values()).sort((a, b) => b.units - a.units).slice(0, 8);
    const bundles = Array.from(pairCounts.values()).filter(p => p.count >= 2).sort((a, b) => b.count - a.count).slice(0, 6);

    return {
      lowStock,
      topProducts,
      bundles,
      deliveredUnits: Array.from(sales.values()).reduce((sum, item) => sum + item.units, 0),
      productsTracked: products.length,
    };
  }, [products, orderItems]);

  if (loading) {
    return <div className="p-6 text-sm text-muted-foreground">Preparing your store intelligence…</div>;
  }

  return (
    <div className="space-y-6 p-4 lg:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-foreground">Product Intelligence</h1>
          <p className="mt-1 text-sm text-muted-foreground">Recommendations based on your active catalogue and completed Rivo orders.</p>
        </div>
        <button onClick={() => void load()} className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted">
          <RefreshCw className="h-3.5 w-3.5" /> Refresh data
        </button>
      </div>

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Metric title="Active products tracked" value={insights.productsTracked} detail="Your current store catalogue" icon={Boxes} />
        <Metric title="Delivered units analysed" value={insights.deliveredUnits} detail="Units from completed orders" icon={ShoppingBasket} />
        <Metric title="Restock alerts" value={insights.lowStock.length} detail="At or below your stock threshold" icon={AlertTriangle} />
      </div>

      <section className="rounded-xl border border-border bg-card p-4">
        <div className="mb-3 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          <h2 className="font-semibold text-foreground">Restock recommendations</h2>
        </div>
        {insights.lowStock.length === 0 ? (
          <p className="text-sm text-muted-foreground">No active products are currently at or below their low-stock threshold.</p>
        ) : (
          <div className="divide-y divide-border">
            {insights.lowStock.slice(0, 12).map(product => (
              <div key={product.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0"><p className="truncate text-sm font-semibold text-foreground">{product.name}</p><p className="text-xs text-muted-foreground">Alert threshold: {product.threshold}</p></div>
                <span className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-bold ${product.currentStock <= 0 ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"}`}>{product.currentStock} left</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-border bg-card p-4">
          <div className="mb-3 flex items-center gap-2"><TrendingUp className="h-4 w-4 text-emerald-600" /><h2 className="font-semibold text-foreground">Best-selling products</h2></div>
          {insights.topProducts.length === 0 ? <p className="text-sm text-muted-foreground">No delivered product sales are available yet.</p> : (
            <div className="space-y-3">{insights.topProducts.map((product, index) => <div key={product.name} className="flex items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-xs font-bold">{index + 1}</span><span className="truncate text-sm font-medium text-foreground">{product.name}</span></div><span className="shrink-0 text-sm font-bold text-foreground">{product.units} units</span></div>)}</div>
          )}
        </section>

        <section className="rounded-xl border border-border bg-card p-4">
          <div className="mb-3 flex items-center gap-2"><BarChart3 className="h-4 w-4 text-blue-600" /><h2 className="font-semibold text-foreground">Frequently bought together</h2></div>
          {insights.bundles.length === 0 ? (
            <p className="text-sm text-muted-foreground">Not enough repeated delivered-order combinations yet. Bundles appear after a pair is purchased together at least twice.</p>
          ) : (
            <div className="space-y-3">{insights.bundles.map((pair, index) => <div key={pair.first + pair.second} className="rounded-lg border border-border p-3"><p className="text-sm font-semibold text-foreground">{pair.first} + {pair.second}</p><p className="mt-1 text-xs text-muted-foreground">Bought together in {pair.count} delivered orders · Bundle idea #{index + 1}</p></div>)}</div>
          )}
        </section>
      </div>
      <p className="text-xs text-muted-foreground">Insights use only this vendor’s catalogue and delivered Rivo orders. Restock alerts use each product’s low-stock threshold, defaulting to ten when no threshold is set. Bundle ideas require at least two completed orders containing the same pair.</p>
    </div>
  );
}
