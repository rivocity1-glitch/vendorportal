import React, { useState, useEffect } from "react";
import { Eye, EyeOff, Zap, ShieldAlert, ArrowLeft, CheckCircle2 } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { VendorTerms } from "./legal/VendorTerms";

interface LoginProps {
  onLogin: () => void;
  onNavigateToRegister: () => void;
  initialForgotMode?: boolean;
}

export function Login({ onLogin, onNavigateToRegister, initialForgotMode = false }: LoginProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [shopCode, setShopCode] = useState("");
  const [password, setPassword] = useState("");
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotCooldown, setForgotCooldown] = useState(0);
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [forgotMode, setForgotMode] = useState(initialForgotMode);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [showTermsModal, setShowTermsModal] = useState(false);

  useEffect(() => {
    if (forgotCooldown <= 0) return;
    const timer = window.setTimeout(() => setForgotCooldown((prev) => prev - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [forgotCooldown]);

  useEffect(() => {
    const savedShopCode = localStorage.getItem("rivo_remembered_shop_code");
    if (savedShopCode) {
      setShopCode(savedShopCode);
      setRememberMe(true);
    }
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccessMsg("");

    const cleanInput = shopCode.trim();
    if (!cleanInput || !password) {
      setError("Please enter both your Shop Code/Email and password.");
      return;
    }

    setLoading(true);
    try {
      // Clear previous local storage session
      localStorage.removeItem("rivo_vendor_session");
      await supabase.auth.signOut({ scope: "local" });

      let authUser: { id: string; email?: string } | null = null;

      if (cleanInput.includes("@")) {
        // Email login uses Supabase Auth directly.
        const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
          email: cleanInput.toLowerCase(),
          password,
        });
        if (authError) throw authError;
        authUser = authData.user;
      } else {
        // Shop-code lookup is performed server-side because vendors RLS correctly
        // prevents unauthenticated clients from querying the vendors table.
        const { data: loginData, error: loginError } = await supabase.functions.invoke(
          "vendor-shop-code-login",
          { body: { shop_code: cleanInput, password } }
        );
        if (loginError) {
          const response = (loginError as any).context;
          let responseBody: any = null;
          try {
            if (response && typeof response.clone === "function") {
              responseBody = await response.clone().json();
            }
          } catch {
            // Keep a safe, user-facing authentication message below.
          }
          const status = response?.status;
          const serverMessage = String(responseBody?.error || "");
          if (status === 401 || /invalid shop code or password|invalid login credentials/i.test(serverMessage)) {
            throw new Error("Wrong password or Shop Code. Please check and try again.");
          }
          throw new Error("Unable to sign in right now. Please try again.");
        }
        if (!loginData?.session?.access_token || !loginData?.session?.refresh_token) {
          throw new Error(loginData?.error || "Invalid shop code or password.");
        }

        const { data: sessionData, error: sessionError } = await supabase.auth.setSession({
          access_token: loginData.session.access_token,
          refresh_token: loginData.session.refresh_token,
        });
        if (sessionError) throw sessionError;
        authUser = sessionData.user;
      }

      if (!authUser) throw new Error("Authentication failed. Please try again.");

      // Check Vendor account status
      const { data: vendorMeta, error: vendorError } = await supabase
        .from("vendors")
        .select("status")
        .eq("auth_user_id", authUser.id)
        .maybeSingle();

      if (vendorError || !vendorMeta) {
        await supabase.auth.signOut({ scope: "local" });
        throw new Error("Vendor account record not found. Please contact support.");
      }

      const formattedStatus = vendorMeta.status.toLowerCase();

      if (formattedStatus === "pending") {
        await supabase.auth.signOut({ scope: "local" });
        setError("Your account application is currently pending approval.");
        return;
      }

      if (formattedStatus === "suspended") {
        await supabase.auth.signOut({ scope: "local" });
        setError("Your vendor account has been suspended.");
        return;
      }

      if (formattedStatus !== "approved") {
        await supabase.auth.signOut({ scope: "local" });
        setError("Access denied. Please contact vendor support.");
        return;
      }

      // Save remember preferences
      if (rememberMe) {
        localStorage.setItem("rivo_remembered_shop_code", cleanInput);
      } else {
        localStorage.removeItem("rivo_remembered_shop_code");
      }

      localStorage.setItem(
        "rivo_vendor_session",
        JSON.stringify({
          uid: authUser.id,
          email: authUser.email,
          persistent: rememberMe,
        })
      );

      onLogin();
    } catch (err: any) {
      if (err.message?.toLowerCase().includes("invalid login credentials")) {
        setError("Wrong password or email. Please check and try again.");
      } else {
        setError(err.message || "An unexpected error occurred during sign in.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleForgot = async (e?: React.FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    setError("");
    setSuccessMsg("");

    if (loading || forgotCooldown > 0) return;

    const emailInput = forgotEmail.trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput)) {
      setError("Please enter a valid registered email address. If you normally sign in with a Shop Code, enter the email linked to your store.");
      return;
    }

    setLoading(true);
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(emailInput, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (resetError && /rate limit|too many/i.test(resetError.message)) {
        throw new Error("Too many requests. Please wait a minute before trying again.");
      }
      if (resetError && /failed to fetch|network/i.test(resetError.message)) {
        throw new Error("Network error. Please check your connection and try again.");
      }

      // Generic non-enumerating confirmation message.
      setSuccessMsg("If an account exists for these details, you'll receive a password reset email.");
      setForgotCooldown(60);
    } catch (err: any) {
      setError(err.message || "Failed to send password reset email.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4 text-[#0F172A]">
      <div className="w-full max-w-[440px] space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-xl bg-[#2ECC71] mx-auto flex items-center justify-center text-white shadow-lg shadow-[#2ECC71]/20">
            <Zap className="w-6 h-6 fill-current" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Vendor Portal</h1>
          <p className="text-sm text-slate-500">Sign in to access your dashboard</p>
        </div>

        {/* Form Card */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-6 sm:p-8 shadow-sm">
          {error && (
            <div className="mb-4 text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg p-3 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="mb-4 text-xs text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg p-3 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {forgotMode ? (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Forgot Password</h2>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Enter your registered email address. We'll send you a secure link to reset your password.
                  (If you usually log in with a Shop Code, enter the email linked to your store.)
                </p>
              </div>

              <form onSubmit={handleForgot} className="space-y-4">
                <div>
                  <label htmlFor="vendor-forgot-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Registered Email Address
                  </label>
                  <input
                    id="vendor-forgot-email"
                    name="forgotEmail"
                    type="email"
                    autoComplete="email"
                    required
                    disabled={loading}
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="owner@store.com"
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:border-[#2ECC71] focus:ring-2 focus:ring-[#2ECC71]/10 transition disabled:opacity-50"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading || forgotCooldown > 0}
                  className="w-full h-10 rounded-lg bg-[#2ECC71] hover:bg-[#27AE60] text-white font-medium text-sm transition disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
                >
                  {loading && <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />}
                  {forgotCooldown > 0 ? `Resend in ${forgotCooldown}s` : "Send Reset Link"}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setForgotMode(false);
                    setError("");
                    setSuccessMsg("");
                  }}
                  className="w-full flex items-center justify-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 transition pt-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
                </button>
              </form>
            </div>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Shop Code / Email
                </label>
                <input
                  type="text"
                  value={shopCode}
                  onChange={(e) => setShopCode(e.target.value)}
                  disabled={loading}
                  placeholder="e.g. RIVO-1024 or owner@store.com"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:border-[#2ECC71] focus:ring-2 focus:ring-[#2ECC71]/10 transition disabled:opacity-50"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-700">Password</label>
                  <button
                    type="button"
                    onClick={() => {
                      setForgotMode(true);
                      setError("");
                      setSuccessMsg("");
                    }}
                    className="text-xs font-medium text-[#2ECC71] hover:underline cursor-pointer"
                  >
                    Forgot?
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={loading}
                    placeholder="Enter password"
                    className="w-full h-10 px-3 pr-9 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:border-[#2ECC71] focus:ring-2 focus:ring-[#2ECC71]/10 transition disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 accent-[#2ECC71] cursor-pointer"
                  />
                  <span className="text-xs text-slate-600">Remember me</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full h-10 rounded-lg bg-[#2ECC71] hover:bg-[#27AE60] text-white font-medium text-sm transition shadow-sm active:scale-[0.99] disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
              >
                {loading && <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />}
                Sign In
              </button>

              <div className="text-center pt-2">
                <p className="text-xs text-slate-500">
                  By signing in you agree to our{" "}
                  <button
                    type="button"
                    onClick={() => setShowTermsModal(true)}
                    className="text-[#2ECC71] font-medium hover:underline cursor-pointer"
                  >
                    Terms & Privacy Policy
                  </button>.
                </p>
              </div>
            </form>
          )}
        </div>

        {/* Footer Navigation */}
        <div className="text-center">
          <p className="text-xs text-slate-500">
            Don't have a vendor account?{" "}
            <button
              type="button"
              onClick={onNavigateToRegister}
              className="text-[#2ECC71] font-semibold hover:underline cursor-pointer"
            >
              Register your store
            </button>
          </p>
        </div>
      </div>

      {showTermsModal && (
        <VendorTerms onBack={() => setShowTermsModal(false)} />
      )}
    </div>
  );
}
