import React, { useState, useEffect } from "react";
import { Login } from "./components/Login";
import { Register } from "./components/pages/Register";
import { Layout } from "./components/Layout";
import { Dashboard } from "./components/pages/Dashboard";
import { Orders } from "./components/pages/Orders";
import Invoice from "./components/pages/Invoice";
import { Products } from "./components/pages/Products";
import { AddEditProduct } from "./components/pages/AddEditProduct";
import { ProductVariants } from "./components/pages/ProductVariants";
import { Inventory } from "./components/pages/Inventory";
import { Offers } from "./components/pages/Offers";
import { Analytics } from "./components/pages/Analytics";
import { Settlements } from "./components/pages/Settlements";
import { Reviews } from "./components/pages/Reviews";
import { Notifications } from "./components/pages/Notifications";
import StoreManagement from "./components/pages/StoreManagement";
import { Profile } from "./components/pages/Profile";
import { Settings } from "./components/pages/Settings";
import { supabase } from "../lib/supabase";
import Subscriptions from "./components/pages/subscriptions";
import SmartImport from "./components/pages/SmartImport";
import { FloatingSupport } from "./components/FloatingSupport";

// Legal & Info Page Imports
import { VendorTerms } from "./components/legal/VendorTerms";
import VendorPrivacyPolicy from "./components/legal/VendorPrivacyPolicy";
import { VendorRefundPolicy } from "./components/legal/VendorRefundPolicy";
import { VendorDisclaimer } from "./components/legal/VendorDisclaimer";
import { VendorLiability } from "./components/legal/VendorLiability";
import { VendorContact } from "./components/legal/VendorContact";
import { VendorAbout } from "./components/legal/VendorAbout";

type Page =
  | "login"
  | "register"
  | "dashboard"
  | "pos"
  | "orders"
  | "invoices"
  | "products"
  | "smart-import"
  | "add-product"
  | "product-variants"
  | "inventory"
  | "offers"
  | "analytics"
  | "settlements"
  | "subscriptions"
  | "reviews"
  | "notifications"
  | "store"
  | "profile"
  | "settings"
  | "terms"
  | "privacy"
  | "refund-policy"
  | "disclaimer"
  | "liability"
  | "contact"
  | "about"


interface VendorMetaState {
  store_name: string;
  shop_code: string;
}

export default function App() {
  const hasSavedToken =
    !!localStorage.getItem("rivo_vendor_session");

  const getInitialPage = (): Page => {
    const params = new URLSearchParams(window.location.search);
    const view = params.get("view");

    if (!hasSavedToken && view === "register") {
      return "register";
    }

    return hasSavedToken ? "dashboard" : "login";
  };

  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(hasSavedToken);
  const [isValidating, setIsValidating] = useState<boolean>(true);
  const [currentPage, setCurrentPage] = useState<Page>(getInitialPage());
  const [pageParams, setPageParams] = useState<any>(null);
  const [isDark, setIsDark] = useState(false);
  const [activeVendor, setActiveVendor] = useState<VendorMetaState | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  }, [isDark]);

  const checkActiveSession = async () => {
    try {
      const { data: { user }, error } = await supabase.auth.getUser();

      if (error || !user) {
        throw new Error("Invalid or expired authorization signature.");
      }

      const { data: profile, error: profileError } = await supabase
        .from("vendors")
        .select("id, status, shop_name, shop_code")
        .eq("auth_user_id", user.id)
        .maybeSingle();

      if (profileError || !profile) {
        throw new Error("Operational business profile matrix layout records not discovered.");
      }

      const cleanStatus = String(profile.status || "").toLowerCase();

      if (cleanStatus === "approved") {
        // Canonical store identity: vendor_profiles.store_name is the display name
        // shown by Store Management and Profile; keep vendors.shop_name synchronized.
        const { data: extendedProfile, error: extendedProfileError } = await supabase
          .from("vendor_profiles")
          .select("store_name")
          .eq("vendor_id", profile.id)
          .maybeSingle();

        if (extendedProfileError) {
          console.warn("Could not fetch canonical store name:", extendedProfileError);
        }

        const canonicalStoreName =
          extendedProfile?.store_name?.trim() || profile.shop_name || "Unnamed Storefront";

        if (profile.shop_name !== canonicalStoreName) {
          const { error: syncError } = await supabase
            .from("vendors")
            .update({ shop_name: canonicalStoreName, updated_at: new Date().toISOString() })
            .eq("id", profile.id);
          if (syncError) console.warn("Could not synchronize vendor display name:", syncError);
        }

        setActiveVendor({
          store_name: canonicalStoreName,
          shop_code: profile.shop_code || "SHOP-UNKNOWN",
        });
        setIsLoggedIn(true);
      } else {
        localStorage.removeItem("rivo_vendor_session");
        await supabase.auth.signOut();
        setIsLoggedIn(false);
        setActiveVendor(null);
        setCurrentPage("login");
      }
    } catch (err) {
      localStorage.removeItem("rivo_vendor_session");
      setIsLoggedIn(false);
      setActiveVendor(null);

      const params = new URLSearchParams(window.location.search);
      if (params.get("view") === "register") {
        setCurrentPage("register");
      } else {
        setCurrentPage("login");
      }
    } finally {
      setIsValidating(false);
    }
  };

  useEffect(() => {
    checkActiveSession();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event) => {
        if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
          // Defer Supabase calls until after the auth callback releases its internal lock.
          window.setTimeout(() => { void checkActiveSession(); }, 0);
        } else if (event === "SIGNED_OUT") {
          setIsLoggedIn(false);
          setActiveVendor(null);
          setCurrentPage("login");
        }
      }
    );

    return () => subscription.unsubscribe();
  }, []);

  const handleLoginSuccess = () => {
    checkActiveSession();
    setIsLoggedIn(true);
    setCurrentPage("dashboard");

    if (window.location.search) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  };

  const handleLogout = async () => {
    localStorage.removeItem("rivo_vendor_session");
    await supabase.auth.signOut();
    setIsLoggedIn(false);
    setActiveVendor(null);
    setCurrentPage("login");
    window.history.replaceState({}, "", window.location.pathname);
  };

  const handleNavigate = (page: string, params?: any) => {
    setCurrentPage(page as Page);
    setPageParams(params || null);

    if (page !== "register") {
      window.history.replaceState({}, "", window.location.pathname);
    }
  };

  if (isValidating) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center dark:bg-zinc-950">
        <div className="text-xs font-bold tracking-widest text-slate-400 dark:text-zinc-500 animate-pulse uppercase">
          Verifying security keys...
        </div>
      </div>
    );
  }

  if (!isLoggedIn) {
    if (currentPage === "register") {
      return (
        <Register
          onNavigateToLogin={() => {
            setCurrentPage("login");
            window.history.replaceState({}, "", window.location.pathname);
          }}
        />
      );
    }

    return (
      <Login
        onLogin={handleLoginSuccess}
        onNavigateToRegister={() => {
          setCurrentPage("register");
          const url = `${window.location.pathname}?view=register`;
          window.history.replaceState({}, "", url);
        }}
      />
    );
  }

  const renderPage = () => {
    switch (currentPage) {
      case "dashboard":
        return <Dashboard onNavigate={handleNavigate} />;
      case "pos":
        return (
          <div className="flex min-h-[60vh] items-center justify-center p-6">
            <div className="w-full max-w-lg rounded-2xl border border-emerald-200 bg-card p-8 text-center shadow-sm dark:border-emerald-900">
              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-2xl dark:bg-emerald-950">🛠️</div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-600">Coming Soon</p>
              <h2 className="mt-2 text-2xl font-bold text-foreground">POS Billing</h2>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">We’re working on POS billing for your store. It will be available here once checkout, payments and inventory updates are ready.</p>
            </div>
          </div>
        );
      case "orders":
        return <Orders />;
      case "invoices":
        return <Invoice />;
      case "products":
        return <Products onNavigate={handleNavigate} />;
      case "smart-import":
        return <SmartImport onNavigate={handleNavigate} />;
      case "add-product":
        return (
          <AddEditProduct
            onNavigate={handleNavigate}
            product={pageParams?.product}
            navigationProducts={pageParams?.navigationProducts}
            productIndex={pageParams?.productIndex}
          />
        );
      case "product-variants":
        return <ProductVariants onNavigate={handleNavigate} initialProduct={pageParams?.product} />;
      case "inventory":
        return <Inventory />;
      case "offers":
        return <Offers />;
      case "analytics":
        return <Analytics />;
      case "settlements":
        return <Settlements />;
      case "subscriptions":
        return <Subscriptions />;
      case "reviews":
        return <Reviews />;
      case "notifications":
        return <Notifications />;
      case "store":
        return <StoreManagement />;
      case "profile":
        return <Profile />;
      case "settings":
        return (
          <Settings
            isDark={isDark}
            onToggleTheme={() => setIsDark(!isDark)}
            onNavigate={handleNavigate}
          />
        );
      case "terms":
        return (
          <VendorTerms
            onBack={() => handleNavigate("settings")}
            onContactSupport={() => handleNavigate("contact")}
          />
        );
      case "privacy":
        return (
          <VendorPrivacyPolicy
            onBack={() => handleNavigate("settings")}
            onContactSupport={() => handleNavigate("contact")}
          />
        );
      case "refund-policy":
        return (
          <VendorRefundPolicy
            onBack={() => handleNavigate("settings")}
            onContactSupport={() => handleNavigate("contact")}
          />
        );
      case "disclaimer":
        return (
          <VendorDisclaimer
            onBack={() => handleNavigate("settings")}
            onContactSupport={() => handleNavigate("contact")}
          />
        );
      case "liability":
        return (
          <VendorLiability
            onBack={() => handleNavigate("settings")}
            onContactSupport={() => handleNavigate("contact")}
          />
        );
      case "contact":
        return <VendorContact onBack={() => handleNavigate("settings")} />;
      case "about":
        return <VendorAbout onBack={() => handleNavigate("settings")} />;
      default:
        return <Dashboard onNavigate={handleNavigate} />;
    }
  };

  return (
    <Layout
      currentPage={currentPage as any}
      onNavigate={handleNavigate}
      onLogout={handleLogout}
      isDark={isDark}
      onToggleTheme={() => setIsDark(!isDark)}
      vendorMeta={activeVendor}
    >
      {renderPage()}
      <FloatingSupport onNavigate={handleNavigate} />
    </Layout>
  );
}
