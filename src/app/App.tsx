import React, { useState, useEffect } from "react";
import { Login } from "./components/Login";
import { ResetPassword } from "./components/ResetPassword";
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
import { HelpCenter } from "./components/pages/HelpCenter";
import { supabase } from "../lib/supabase";
import Subscriptions from "./components/pages/subscriptions";
import SmartImport from "./components/pages/SmartImport";
import { FloatingSupport } from "./components/FloatingSupport";
import { PushNotificationButton } from "./components/PushNotificationButton";
import { registerWebPushForCurrentUser, unregisterWebPushForCurrentUser } from "../lib/webPushNotifications";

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
  | "reset-password"
  | "dashboard"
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
  | "help"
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

  const isRecoveryRoute = () =>
    window.location.pathname === "/reset-password" ||
    window.location.hash.includes("type=recovery");

  const getInitialPage = (): Page => {
    if (isRecoveryRoute()) {
      return "reset-password";
    }
    const params = new URLSearchParams(window.location.search);
    const view = params.get("view");

    if (!hasSavedToken && view === "register") {
      return "register";
    }

    return hasSavedToken ? "dashboard" : "login";
  };

  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(hasSavedToken);
  const [isValidating, setIsValidating] = useState<boolean>(() => !isRecoveryRoute());
  const [currentPage, setCurrentPage] = useState<Page>(getInitialPage());
  const [startLoginInForgotMode, setStartLoginInForgotMode] = useState(false);
  const [pageParams, setPageParams] = useState<any>(null);
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem("rivo_vendor_theme") === "dark";
    } catch {
      return false;
    }
  });
  const [activeVendor, setActiveVendor] = useState<VendorMetaState | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }

    try {
      localStorage.setItem("rivo_vendor_theme", isDark ? "dark" : "light");
    } catch (error) {
      console.warn("Could not persist vendor theme preference:", error);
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
        await supabase.auth.signOut({ scope: "local" });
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
    if (isRecoveryRoute()) {
      setCurrentPage("reset-password");
      setIsValidating(false);
    } else {
      checkActiveSession();
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event) => {
        if (event === "PASSWORD_RECOVERY") {
          setCurrentPage("reset-password");
          setIsValidating(false);
          return;
        }
        if (isRecoveryRoute()) {
          return;
        }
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

    const handleOpenHelpEvent = (event: Event) => {
      const customEvent = event as CustomEvent<{ category?: string }>;
      setCurrentPage("help");
      setPageParams(customEvent.detail?.category ? { category: customEvent.detail.category } : null);
      window.history.replaceState({}, "", window.location.pathname);
    };

    window.addEventListener("rivo-open-help-center", handleOpenHelpEvent);
    return () => {
      subscription.unsubscribe();
      window.removeEventListener("rivo-open-help-center", handleOpenHelpEvent);
    };
  }, []);

  useEffect(() => {
    if (!isLoggedIn || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    void registerWebPushForCurrentUser("vendor").catch((error) => {
      console.warn("Vendor Web Push token registration failed:", error);
    });
  }, [isLoggedIn]);

  const handleLoginSuccess = () => {
    checkActiveSession();
    setIsLoggedIn(true);
    setCurrentPage("dashboard");

    if (window.location.search) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  };

  const handleLogout = async () => {
    try {
      await unregisterWebPushForCurrentUser("vendor");
    } catch (error) {
      console.warn("Vendor push-token cleanup failed:", error);
    }
    localStorage.removeItem("rivo_vendor_session");
    await supabase.auth.signOut({ scope: "local" });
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

  if (currentPage === "reset-password") {
    return (
      <ResetPassword
        onComplete={() => {
          setStartLoginInForgotMode(false);
          setIsLoggedIn(false);
          setCurrentPage("login");
          window.history.replaceState({}, "", "/");
        }}
        onRequestNewLink={() => {
          setStartLoginInForgotMode(true);
          setIsLoggedIn(false);
          setCurrentPage("login");
          window.history.replaceState({}, "", "/");
        }}
      />
    );
  }

  if (!isLoggedIn) {
    if (currentPage === "register") {
      return (
        <Register
          onNavigateToLogin={() => {
            setStartLoginInForgotMode(false);
            setCurrentPage("login");
            window.history.replaceState({}, "", window.location.pathname);
          }}
        />
      );
    }

    return (
      <Login
        initialForgotMode={startLoginInForgotMode}
        onLogin={handleLoginSuccess}
        onNavigateToRegister={() => {
          setStartLoginInForgotMode(false);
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
        return <Notifications onNavigate={handleNavigate} />;
      case "store":
        return <StoreManagement />;
      case "profile":
        return <Profile />;
      case "settings":
        return (
          <Settings
            isDark={isDark}
            onToggleTheme={() => setIsDark(current => !current)}
            onNavigate={handleNavigate}
          />
        );
      case "help":
        return <HelpCenter initialCategory={pageParams?.category ?? null} />;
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
      onToggleTheme={() => setIsDark(current => !current)}
      vendorMeta={activeVendor}
    >
      {renderPage()}
      <PushNotificationButton appId="vendor" className="fixed bottom-20 right-4 z-[120]" />
      <FloatingSupport onNavigate={handleNavigate} />
    </Layout>
  );
}
