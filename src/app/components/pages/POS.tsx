import React, { useEffect, useMemo, useState } from "react";
import { Barcode, Search, Plus, Minus, Trash2, ShoppingCart, ReceiptText, RefreshCw, AlertCircle, CreditCard, Banknote, Smartphone, Package, PauseCircle } from "lucide-react";
import { supabase } from "../../../lib/supabase";
import { ContextualHelpButton } from "../ContextualHelpButton";

type Product = {
  id: string; name: string; sku?: string | null; barcode?: string | null;
  selling_rate?: number | null; price?: number | null; mrp?: number | null;
  stock?: number | null; image_url?: string | null; brand?: string | null;
};
type CartLine = { product: Product; quantity: number };
type ParkedBill = { id: string; lines: CartLine[]; createdAt: string };

const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);
const getRate = (p: Product) => Number(p.selling_rate ?? p.price ?? 0);

export function POS() {
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [parked, setParked] = useState<ParkedBill[]>([]);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [discount, setDiscount] = useState("0");
  const [notice, setNotice] = useState("");

  const loadProducts = async () => {
    setLoading(true); setLoadError("");
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || !auth.user) throw new Error("Your session has expired. Sign in again.");
      const { data: vendor, error: vendorError } = await supabase.from("vendors").select("id").eq("auth_user_id", auth.user.id).single();
      if (vendorError || !vendor) throw new Error("Could not identify this store.");
      setVendorId(vendor.id);
      const { data, error } = await supabase.from("products")
        .select("id,name,sku,barcode,selling_rate,price,mrp,stock,image_url,brand")
        .eq("vendor_id", vendor.id)
        .order("name", { ascending: true })
        .limit(500);
      if (error) throw error;
      setProducts((data || []) as Product[]);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load products.");
    } finally { setLoading(false); }
  };

  useEffect(() => { void loadProducts(); }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter(p => [p.name, p.sku, p.barcode, p.brand].some(v => String(v || "").toLowerCase().includes(q)));
  }, [products, query]);

  const subtotal = cart.reduce((sum, line) => sum + getRate(line.product) * line.quantity, 0);
  const discountValue = Math.min(subtotal, Math.max(0, Number(discount) || 0));
  const total = Math.max(0, subtotal - discountValue);

  const addProduct = (product: Product) => {
    if (Number(product.stock ?? 0) <= 0) { setNotice("This item has no available stock."); return; }
    setNotice("");
    setCart(current => {
      const existing = current.find(line => line.product.id === product.id);
      if (existing) {
        if (existing.quantity >= Number(product.stock ?? 0)) { setNotice("Quantity cannot exceed the displayed stock."); return current; }
        return current.map(line => line.product.id === product.id ? { ...line, quantity: line.quantity + 1 } : line);
      }
      return [...current, { product, quantity: 1 }];
    });
  };
  const changeQuantity = (id: string, delta: number) => setCart(current => current.map(line => line.product.id !== id ? line : { ...line, quantity: Math.max(1, Math.min(Number(line.product.stock ?? 0), line.quantity + delta)) }));
  const removeLine = (id: string) => setCart(current => current.filter(line => line.product.id !== id));

  const parkBill = () => {
    if (!cart.length) return;
    setParked(current => [{ id: crypto.randomUUID(), lines: cart, createdAt: new Date().toISOString() }, ...current]);
    setCart([]); setDiscount("0"); setNotice("Bill parked in this browser session. It has not been saved as a sale.");
  };
  const resumeBill = (bill: ParkedBill) => {
    if (cart.length && !window.confirm("Replace the current cart with this parked bill?")) return;
    setCart(bill.lines); setParked(current => current.filter(item => item.id !== bill.id)); setNotice("");
  };

  return <div className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-emerald-600">Retail counter</p><h1 className="mt-1 text-2xl font-bold text-foreground">POS Billing</h1><p className="mt-1 text-sm text-muted-foreground">Build a walk-in bill using your RivoCity product catalogue.</p></div>
      <div className="flex items-center gap-2"><ContextualHelpButton context="pos" /><button onClick={() => void loadProducts()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}/> Refresh products</button></div>
    </div>
    <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"><strong>Coming Soon</strong><span className="ml-2">POS checkout is under development. You can explore products and prepare draft bills, but payments and live stock updates are not available yet.</span></div>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <div className="rounded-xl border border-border bg-card p-4"><p className="text-xs text-muted-foreground">Catalogue loaded</p><p className="mt-1 text-2xl font-bold">{products.length}</p></div>
      <div className="rounded-xl border border-border bg-card p-4"><p className="text-xs text-muted-foreground">Items in bill</p><p className="mt-1 text-2xl font-bold">{cart.reduce((n,l)=>n+l.quantity,0)}</p></div>
      <div className="rounded-xl border border-border bg-card p-4"><p className="text-xs text-muted-foreground">Parked bills</p><p className="mt-1 text-2xl font-bold">{parked.length}</p></div>
      <div className="rounded-xl border border-border bg-card p-4"><p className="text-xs text-muted-foreground">Bill total</p><p className="mt-1 text-2xl font-bold text-emerald-600">{money(total)}</p></div>
    </div>
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(360px,0.85fr)]">
      <section className="min-w-0 rounded-xl border border-border bg-card">
        <div className="border-b border-border p-4">
          <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search product, SKU or scan/type barcode…" className="h-11 w-full rounded-lg border border-border bg-background pl-10 pr-3 text-sm outline-none focus:border-emerald-500"/><Barcode className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"/></div>
          <p className="mt-2 text-xs text-muted-foreground">Barcode scanners that type into the focused search field are supported. Dedicated scanner/keyboard handling can be added after hardware testing.</p>
        </div>
        {loadError && <div className="m-4 flex gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700"><AlertCircle className="h-4 w-4 shrink-0"/>{loadError}</div>}
        {loading ? <div className="p-10 text-center text-sm text-muted-foreground">Loading store products…</div> : <div className="grid max-h-[650px] grid-cols-1 gap-2 overflow-y-auto p-3 sm:grid-cols-2 2xl:grid-cols-3">
          {filtered.map(product=><button key={product.id} onClick={()=>addProduct(product)} disabled={Number(product.stock??0)<=0} className="flex min-w-0 items-center gap-3 rounded-xl border border-border p-3 text-left transition hover:border-emerald-400 hover:bg-emerald-50/40 disabled:cursor-not-allowed disabled:opacity-50">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">{product.image_url?<img src={product.image_url} alt="" className="h-full w-full object-cover"/>:<Package className="h-5 w-5 text-muted-foreground"/>}</div>
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{product.name}</p><p className="truncate text-[11px] text-muted-foreground">{product.sku || product.barcode || product.brand || "No SKU"}</p><div className="mt-1 flex items-center justify-between gap-2"><span className="text-sm font-bold">{money(getRate(product))}</span><span className="text-[11px] text-muted-foreground">Stock: {product.stock ?? 0}</span></div></div><Plus className="h-4 w-4 shrink-0 text-emerald-600"/>
          </button>)}
          {!filtered.length && <div className="col-span-full py-12 text-center text-sm text-muted-foreground">No matching products found.</div>}
        </div>}
      </section>
      <section className="h-fit rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border p-4"><div><h2 className="font-bold">Current bill</h2><p className="text-xs text-muted-foreground">Walk-in customer · No customer selected</p></div><button onClick={()=>{setCart([]);setDiscount("0");setNotice("");}} disabled={!cart.length} className="text-xs font-semibold text-red-600 disabled:opacity-40">Clear bill</button></div>
        <div className="max-h-[360px] divide-y divide-border overflow-y-auto">
          {cart.map(line=><div key={line.product.id} className="flex items-center gap-2 p-3"><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{line.product.name}</p><p className="text-xs text-muted-foreground">{money(getRate(line.product))} each</p></div><div className="flex items-center gap-1"><button onClick={()=>changeQuantity(line.product.id,-1)} className="rounded border border-border p-1" aria-label="Decrease quantity"><Minus className="h-3 w-3"/></button><span className="w-6 text-center text-sm font-semibold">{line.quantity}</span><button onClick={()=>changeQuantity(line.product.id,1)} disabled={line.quantity>=Number(line.product.stock??0)} className="rounded border border-border p-1 disabled:opacity-30" aria-label="Increase quantity"><Plus className="h-3 w-3"/></button></div><p className="w-20 text-right text-sm font-semibold">{money(getRate(line.product)*line.quantity)}</p><button onClick={()=>removeLine(line.product.id)} className="p-1 text-muted-foreground hover:text-red-600" aria-label="Remove item"><Trash2 className="h-4 w-4"/></button></div>)}
          {!cart.length && <div className="px-4 py-12 text-center"><ShoppingCart className="mx-auto h-8 w-8 text-muted-foreground/50"/><p className="mt-2 text-sm font-medium">Your bill is empty</p><p className="text-xs text-muted-foreground">Select products to start billing.</p></div>}
        </div>
        <div className="space-y-3 border-t border-border p-4">
          <div className="flex items-center justify-between text-sm"><span className="text-muted-foreground">Subtotal</span><span>{money(subtotal)}</span></div>
          <label className="flex items-center justify-between gap-3 text-sm"><span className="text-muted-foreground">Bill discount (₹)</span><input type="number" min="0" max={subtotal} value={discount} onChange={e=>setDiscount(e.target.value)} className="h-9 w-28 rounded-md border border-border bg-background px-2 text-right"/></label>
          <div className="flex items-center justify-between border-t border-dashed border-border pt-3"><span className="font-bold">Total</span><span className="text-xl font-bold text-emerald-600">{money(total)}</span></div>
          <div><p className="mb-2 text-xs font-semibold text-muted-foreground">Payment method</p><div className="grid grid-cols-3 gap-2">{[{id:"cash",label:"Cash",icon:Banknote},{id:"upi",label:"UPI",icon:Smartphone},{id:"card",label:"Card",icon:CreditCard}].map(m=><button key={m.id} onClick={()=>setPaymentMethod(m.id)} className={`flex items-center justify-center gap-1 rounded-lg border p-2 text-xs font-semibold ${paymentMethod===m.id?"border-emerald-500 bg-emerald-50 text-emerald-700":"border-border"}`}><m.icon className="h-3.5 w-3.5"/>{m.label}</button>)}</div></div>
          <button onClick={parkBill} disabled={!cart.length} className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-border text-sm font-semibold hover:bg-muted disabled:opacity-40"><PauseCircle className="h-4 w-4"/> Hold / park bill</button>
          <div className="rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-900"><strong>Checkout is not enabled yet.</strong> This branch currently builds and parks draft bills only. We must implement a database-backed POS sale transaction and inventory ledger before accepting payment or reducing live stock.</div>
        </div>
      </section>
    </div>
    {parked.length>0&&<section className="rounded-xl border border-border bg-card p-4"><h2 className="mb-3 flex items-center gap-2 font-bold"><ReceiptText className="h-4 w-4"/> Held bills</h2><div className="grid gap-2 md:grid-cols-2">{parked.map(bill=><div key={bill.id} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"><div><p className="text-sm font-semibold">{bill.lines.length} product lines · {money(bill.lines.reduce((s,l)=>s+getRate(l.product)*l.quantity,0))}</p><p className="text-xs text-muted-foreground">{new Date(bill.createdAt).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"})} · Browser session only</p></div><button onClick={()=>resumeBill(bill)} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white">Resume</button></div>)}</div></section>}
    {notice&&<p role="status" className="text-xs text-muted-foreground">{notice}</p>}
  </div>;
}
