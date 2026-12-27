import React, { useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, Lock, Zap } from "lucide-react";
import { supabase } from "../../lib/supabase";

interface ResetPasswordProps {
  onComplete: () => void;
  onRequestNewLink: () => void;
}

type RecoveryState = "checking" | "ready" | "invalid" | "success";

export function ResetPassword({ onComplete, onRequestNewLink }: ResetPasswordProps) {
  const [state, setState] = useState<RecoveryState>("checking");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === "PASSWORD_RECOVERY" && session) {
        setState("ready");
      }
    });

    const resolveSession = async () => {
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));

        const urlError = searchParams.get("error") || hashParams.get("error");
        if (urlError) {
          if (mounted) {
            setError(
              searchParams.get("error_description") ||
                hashParams.get("error_description") ||
                "This password reset link is invalid or has expired. Please request a new link."
            );
            setState("invalid");
          }
          return;
        }

        const code = searchParams.get("code");
        if (code) {
          const { data, error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
          window.history.replaceState({}, "", window.location.pathname);
          if (exchangeError || !data.session) {
            if (mounted) setState("invalid");
            return;
          }
          if (mounted) setState("ready");
          return;
        }

        const accessToken = hashParams.get("access_token");
        const refreshToken = hashParams.get("refresh_token");
        const hashType = hashParams.get("type");
        if (accessToken && refreshToken && hashType === "recovery") {
          const { data, error: sessionError } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          window.history.replaceState({}, "", window.location.pathname);
          if (sessionError || !data.session) {
            if (mounted) setState("invalid");
            return;
          }
          if (mounted) setState("ready");
          return;
        }

        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!mounted) return;
        setState((prev) => (prev === "ready" || session ? "ready" : "invalid"));
      } catch {
        if (mounted) setState("invalid");
      }
    };

    void resolveSession();

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (loading) return;

    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }

    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        if (/same password/i.test(updateError.message)) {
          throw new Error("Please choose a new password different from your previous password.");
        }
        if (/session|jwt|expired|not authenticated/i.test(updateError.message)) {
          setState("invalid");
          throw new Error("This password reset link is invalid or has expired. Please request a new link.");
        }
        throw updateError;
      }

      setPassword("");
      setConfirmPassword("");
      localStorage.removeItem("rivo_vendor_session");
      await supabase.auth.signOut({ scope: "local" });
      setState("success");
    } catch (err: any) {
      setError(err?.message || "Unable to update your password. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4 text-[#0F172A]">
      <div className="w-full max-w-[440px] space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-xl bg-[#2ECC71] mx-auto flex items-center justify-center text-white shadow-lg shadow-[#2ECC71]/20">
            <Zap className="w-6 h-6 fill-current" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Reset Password</h1>
          <p className="text-sm text-slate-500">Create a new password for your RivoCity account.</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-6 sm:p-8 shadow-sm">
          {state === "checking" ? (
            <div className="py-10 flex flex-col items-center gap-3">
              <span className="w-6 h-6 border-2 border-slate-200 border-t-[#2ECC71] rounded-full animate-spin" />
              <p className="text-xs text-slate-500">Verifying recovery link…</p>
            </div>
          ) : state === "success" ? (
            <div className="space-y-5 text-center">
              <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 mx-auto flex items-center justify-center">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-900">Password Updated</h2>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  Your password has been updated successfully. You can now sign in with your new password.
                </p>
              </div>
              <button
                type="button"
                onClick={onComplete}
                className="w-full h-10 rounded-lg bg-[#2ECC71] hover:bg-[#27AE60] text-white font-medium text-sm transition cursor-pointer"
              >
                Back to Sign In
              </button>
            </div>
          ) : state === "invalid" ? (
            <div className="space-y-5 text-center">
              <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 mx-auto flex items-center justify-center">
                <AlertCircle className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-900">Link Invalid or Expired</h2>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  {error || "This password reset link is invalid or has expired. Please request a new link."}
                </p>
              </div>
              <button
                type="button"
                onClick={onRequestNewLink}
                className="w-full h-10 rounded-lg bg-[#2ECC71] hover:bg-[#27AE60] text-white font-medium text-sm transition cursor-pointer"
              >
                Request New Reset Link
              </button>
              <button
                type="button"
                onClick={onComplete}
                className="w-full flex items-center justify-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div role="alert" className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg p-3 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div>
                <label htmlFor="vendor-new-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  New Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    id="vendor-new-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    disabled={loading}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full h-10 pl-9 pr-9 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:border-[#2ECC71] focus:ring-2 focus:ring-[#2ECC71]/10 transition disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="vendor-confirm-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    id="vendor-confirm-password"
                    type={showConfirm ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    disabled={loading}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirm your new password"
                    className="w-full h-10 pl-9 pr-9 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:border-[#2ECC71] focus:ring-2 focus:ring-[#2ECC71]/10 transition disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm((prev) => !prev)}
                    aria-label={showConfirm ? "Hide password" : "Show password"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                Use at least 6 characters. After saving, sign in with your Shop Code or email and your new password.
              </p>

              <button
                type="submit"
                disabled={loading}
                className="w-full h-10 rounded-lg bg-[#2ECC71] hover:bg-[#27AE60] text-white font-medium text-sm transition disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
              >
                {loading && <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />}
                Update Password
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
