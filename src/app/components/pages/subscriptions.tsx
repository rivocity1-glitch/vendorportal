import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { supabase } from "../../../lib/supabase";
import { ContextualHelpButton } from "../ContextualHelpButton";
import { 
  CreditCard, 
  Percent, 
  BarChart3,
  Check, 
  X, 
  AlertCircle, 
  Loader2,
  CheckCircle2
} from 'lucide-react';

// ==========================================
// DATA TYPE DEFINITIONS
// ==========================================
const isTrialSubscription = (subscription: Subscription | null | undefined) =>
  Boolean(subscription?.is_trial || subscription?.subscription_type === 'trial');

interface Subscription {
  id: string;
  vendor_id: string;
  plan_name: 'free' | 'basic' | 'growth' | 'pro';
  commission_percent: number;
  start_date: string;
  end_date: string | null;
  status: 'active' | 'inactive' | 'suspended';
  created_at: string;
  updated_at: string;
  plan_code: string | null;
  is_trial: boolean;
  subscription_type: 'trial' | 'free' | 'paid';
  trial_decision: 'pending' | 'free' | 'basic';
  monthly_settlement_request_limit: number | null;
  max_profile_banners: number | null;
}

interface PaymentRequest {
  id: string;
  vendor_id: string;
  plan_name: string;
  amount: number;
  utr_number: string;
  payment_screenshot_url: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  approved_at: string | null;
  remarks: string | null;
}

interface PlatformConfig {
  subscription_upi_id: string;
  subscription_qr_url: string;
  account_holder_name: string;
  bank_name: string;
  account_number: string;
  ifsc_code: string;
}

interface CardConfig {
  name: string;
  priceLabel: string;
  description: string;
  pros: string[];
  cons?: string[];
  tagline: string;
  isComingSoon?: boolean;
}

interface DbPlanConfig {
  plan_name: string;
  display_name: string | null;
  monthly_price: number | null;
  commission_percent: number | null;
  monthly_settlement_request_limit: number | null;
  max_profile_banners: number | null;
  is_active: boolean | null;
}

export default function Subscriptions() {
  // Core Sync States
  const [loading, setLoading] = useState<boolean>(true);
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [history, setHistory] = useState<PaymentRequest[]>([]);
  const [config, setConfig] = useState<PlatformConfig | null>(null);
  const [totalSales, setTotalSales] = useState<number>(0);
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  
  // Master Configuration memory space store
  const [masterPlans, setMasterPlans] = useState<DbPlanConfig[]>([]);

  // Modal & Form States
  const [payModal, setPayModal] = useState<{ open: boolean; planName: string; price: number }>({ open: false, planName: '', price: 0 });
  const [showReminder, setShowReminder] = useState<boolean>(false);
  const [utrNumber, setUtrNumber] = useState<string>('');
  const [paymentError, setPaymentError] = useState<string>('');
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // Day Counter Calculation
  const [currentTime, setCurrentTime] = useState<number>(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCurrentTime(Date.now());
    }, 60 * 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, []);

  const daysRemaining = useMemo(() => {
    if (!subscription?.end_date) return 0;

    const end = new Date(subscription.end_date).getTime();
    const diff = end - currentTime;

    const days = Math.ceil(
      diff / (1000 * 60 * 60 * 24)
    );

    return days > 0 ? days : 0;
  }, [subscription, currentTime]);

  const triggerToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  // DATA PIPELINE SYNC ENGINE
  const syncData = useCallback(async (targetVendorId: string) => {
    if (!targetVendorId) return;
    try {
      console.log("[Realtime Sync Engine] Executing complete data pull for vendor:", targetVendorId);
      const [platformSettingsResponse, legacySettingsResponse] = await Promise.all([
        supabase
          .from('platform_settings')
          .select('setting_value, subscription_upi_id, subscription_qr_url')
          .eq('setting_key', 'platform_config')
          .maybeSingle(),
        supabase
          .from('platform_settings')
          .select('subscription_upi_id, subscription_qr_url')
          .eq('setting_key', 'subscription_config')
          .maybeSingle()
      ]);

      if (platformSettingsResponse.error) throw platformSettingsResponse.error;
      if (legacySettingsResponse.error) throw legacySettingsResponse.error;

      const platformValue = (platformSettingsResponse.data?.setting_value || {}) as {
        paymentDetails?: {
          accountHolderName?: string;
          bankName?: string;
          accountNumber?: string;
          ifscCode?: string;
          upiId?: string;
          qrUrl?: string;
        };
      };
      const paymentDetails = platformValue.paymentDetails || {};
      const legacySettings = legacySettingsResponse.data;

      const parsedConfig: PlatformConfig = {
        subscription_upi_id:
          paymentDetails.upiId ||
          platformSettingsResponse.data?.subscription_upi_id ||
          legacySettings?.subscription_upi_id ||
          '',
        subscription_qr_url:
          paymentDetails.qrUrl ||
          platformSettingsResponse.data?.subscription_qr_url ||
          legacySettings?.subscription_qr_url ||
          '',
        account_holder_name: paymentDetails.accountHolderName || '',
        bank_name: paymentDetails.bankName || '',
        account_number: paymentDetails.accountNumber || '',
        ifsc_code: paymentDetails.ifscCode || ''
      };

      // Query master layout parameters setup from subscription_plans instead of user mapping histories table
      const { data: plansData } = await supabase
        .from('subscription_plans')
        .select('*')
        .eq('is_active', true);

      const activePlans = (plansData || []) as DbPlanConfig[];
      setMasterPlans(activePlans);

      const [subResponse, historyResponse, salesResponse] = await Promise.all([
        supabase.from('subscriptions').select('id, vendor_id, plan_name, commission_percent, start_date, end_date, status, created_at, updated_at, plan_code, is_trial, subscription_type, trial_decision, monthly_settlement_request_limit, max_profile_banners').eq('vendor_id', targetVendorId).eq('status', 'active').maybeSingle(),
        supabase.from('subscription_payment_requests').select('*').eq('vendor_id', targetVendorId).order('created_at', { ascending: false }),
        supabase.from('orders').select('total_amount').eq('vendor_id', targetVendorId).eq('order_status', 'delivered')
      ]);

      const subData = subResponse.data as Subscription | null;
      const historyData = (historyResponse.data || []) as PaymentRequest[];
      const totalSalesCalculated = (salesResponse.data || []).reduce((sum, order) => sum + (order.total_amount || 0), 0);

      setSubscription(subData);
      setHistory(historyData);
      setTotalSales(totalSalesCalculated);
      setConfig(parsedConfig);

      if (subData?.end_date && new Date(subData.end_date).getTime() <= Date.now()) {
        // The database function applies an approved renewal, or falls back to
        // the 5% Free plan when the current trial/paid term has expired.
        const { error: finalizeError } = await supabase.rpc('finalize_expired_vendor_trial');
        if (finalizeError) throw finalizeError;

        const { data: updatedSub, error: updatedSubError } = await supabase
          .from('subscriptions')
          .select('id, vendor_id, plan_name, commission_percent, start_date, end_date, status, created_at, updated_at, plan_code, is_trial, subscription_type, trial_decision, monthly_settlement_request_limit, max_profile_banners')
          .eq('vendor_id', targetVendorId)
          .eq('status', 'active')
          .maybeSingle();
        if (updatedSubError) throw updatedSubError;
        setSubscription(updatedSub as Subscription | null);
      }
    } catch (err) {
      console.error('Data layer synchronization fault:', err);
    }
  }, []);

  // Initialization Hook
  useEffect(() => {
    async function initialize() {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;

        const { data: vendor } = await supabase
          .from('vendors')
          .select('id')
          .eq('auth_user_id', session.user.id)
          .maybeSingle();

        if (vendor?.id) {
          setVendorId(vendor.id);
          await syncData(vendor.id);
        }
      } catch (err) {
        console.error('Initialization error:', err);
      } finally {
        setLoading(false);
      }
    }
    initialize();
  }, [syncData]);

  // FIXED REALTIME SYSTEM LAYER
  useEffect(() => {
    if (!vendorId) return;

    console.log("[Realtime Channel] Initializing engine channel listener pipeline for vendor:", vendorId);

    const channel = supabase
      .channel(`realtime_vendor_sub_channel_${vendorId}`)
      .on(
        'postgres_changes', 
        { event: '*', schema: 'public', table: 'subscriptions' }, 
        (payload) => {
          console.log("[Realtime Engine] Raw broadcast event captured from subscriptions:", payload);
          const oldRow = payload.old as Partial<Subscription> | null;
          const newRow = payload.new as Partial<Subscription> | null;
          
          if ((newRow && newRow.vendor_id === vendorId) || (oldRow && oldRow.vendor_id === vendorId)) {
            console.log("[Realtime Match] Event confirmed for current vendor workspace. Executing syncData().");
            syncData(vendorId);
          }
        }
      )
      .on(
        'postgres_changes', 
        { event: '*', schema: 'public', table: 'subscription_payment_requests' }, 
        (payload) => {
          console.log("[Realtime Engine] Raw broadcast event captured from requests log:", payload);
          const oldRow = payload.old as Partial<PaymentRequest> | null;
          const newRow = payload.new as Partial<PaymentRequest> | null;
          
          if ((newRow && newRow.vendor_id === vendorId) || (oldRow && oldRow.vendor_id === vendorId)) {
            console.log("[Realtime Match] Event confirmed for transaction requests log. Executing syncData().");
            syncData(vendorId);
          }
        }
      );

    channel.subscribe((status, error) => {
      console.log(`[Realtime Gateway Pipeline Status Report]: ${status}`);
      if (error) console.error("[Realtime Subscription Fault]:", error);
    });

    return () => {
      console.log("[Realtime Channel] Unmounting component view. Cleaning up active channel pipeline stream.");
      supabase.removeChannel(channel);
    };
  }, [vendorId, syncData]);

  // ==========================================================
  // SUBSCRIPTION EXPIRY REMINDER
  // ==========================================================
  // Shows a popup starting 5 days before an expiring trial/paid
  // subscription and allows it to appear again every 2 hours.
  //
  // Free subscriptions have no expiry and do not show this
  // reminder.
  // ==========================================================
  useEffect(() => {
    if (!subscription?.end_date) {
      setShowReminder(false);
      return;
    }

    if (
      subscription.status !== 'active' ||
      subscription.plan_name === 'free'
    ) {
      setShowReminder(false);
      return;
    }

    const subscriptionEndDate =
      new Date(subscription.end_date).getTime();

    if (!Number.isFinite(subscriptionEndDate)) {
      setShowReminder(false);
      return;
    }

    const vendorReminderKey =
      `subscription_expiry_popup_${vendorId || subscription.vendor_id}_${subscription.id}_${subscription.end_date}`;

    const TWO_HOURS = 2 * 60 * 60 * 1000;
    const FIVE_DAYS = 5 * 24 * 60 * 60 * 1000;

    const checkExpiryReminder = () => {
      const now = Date.now();
      const remaining = subscriptionEndDate - now;

      if (remaining <= 0 || remaining > FIVE_DAYS) {
        setShowReminder(false);
        return;
      }

      const lastShown = localStorage.getItem(vendorReminderKey);
      const lastShownTime = lastShown ? Number(lastShown) : 0;

      const canShow =
        !lastShown ||
        !Number.isFinite(lastShownTime) ||
        now - lastShownTime >= TWO_HOURS;

      if (canShow) {
        setShowReminder(true);
        localStorage.setItem(vendorReminderKey, String(now));
      }
    };

    checkExpiryReminder();

    const reminderInterval = window.setInterval(
      checkExpiryReminder,
      60 * 1000
    );

    return () => {
      window.clearInterval(reminderInterval);
    };
  }, [subscription, vendorId]);

  const handleSelectPlan = async (planName: string, price: number) => {
    const expiryTime = subscription?.end_date ? new Date(subscription.end_date).getTime() : 0;
    const remainingMs = expiryTime - Date.now();
    const isCurrentTermActive = Boolean(subscription && expiryTime > Date.now());
    const isRenewalWindow = isCurrentTermActive && remainingMs <= 5 * 24 * 60 * 60 * 1000;
    if (isCurrentTermActive && (!isRenewalWindow || planName !== 'basic')) {
      triggerToast(isRenewalWindow ? 'Only Basic renewal is available during the final 5 days of your current term.' : 'Your current plan is locked until it expires. Renewal opens during the final 5 days.', 'error');
      return;
    }
    if (planName === 'free') {
      setActionLoading(true);
      try {
        if (subscription) {
          if (isTrialSubscription(subscription)) {
            await supabase
              .from('subscriptions')
              .update({ trial_decision: 'free', updated_at: new Date().toISOString() })
              .eq('id', subscription.id);
            triggerToast('Request submitted. You will switch to the Free plan automatically when your trial ends.');
          } else {
            await supabase
              .from('subscription_payment_requests')
              .insert([{
                vendor_id: vendorId,
                plan_name: 'free',
                amount: 0,
                utr_number: 'DOWNGRADE_REQUEST',
                status: 'pending',
                created_at: new Date().toISOString()
              }]);
            triggerToast('Request submitted. Downgrade is pending admin approval.');
          }
          if (vendorId) await syncData(vendorId);
        }
      } catch (err) {
        console.error(err);
        triggerToast('Failed to submit plan request.', 'error');
      } finally {
        setActionLoading(false);
      }
      return;
    }

    setPaymentError('');
    setUtrNumber('');
    setPayModal({ open: true, planName, price });
  };

  const handlePaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vendorId || !subscription || !utrNumber.trim()) return;

    setActionLoading(true);
    setPaymentError('');
    try {
      const targetPlanLower = payModal.planName.trim().toLowerCase();

      // The payment request only records the vendor's requested plan and UTR.
      // Master plan configuration is validated and applied by Admin when the
      // payment is reviewed. Do not block request submission when the plan
      // catalogue query is empty or temporarily unavailable.
      const { error: reqError } = await supabase
        .from('subscription_payment_requests')
        .insert([{
          vendor_id: vendorId,
          plan_name: targetPlanLower,
          amount: payModal.price,
          utr_number: utrNumber.trim(),
          status: 'pending',
          created_at: new Date().toISOString()
        }]);

      if (reqError) throw reqError;

      // Keep the current plan unchanged until an admin verifies the payment request.
      // The admin approval workflow is responsible for applying the requested plan.


      setPayModal({ open: false, planName: '', price: 0 });
      triggerToast('Request submitted successfully. Waiting for admin verification.');
      await syncData(vendorId);
    } catch (err: any) {
      setPaymentError(err.message || 'Error executing request sequence.');
      triggerToast('Failed to submit verification request.', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const catalog: CardConfig[] = useMemo(() => {
    const freePlanSpec = masterPlans.find(p => String(p.plan_name).toLowerCase() === 'free');
    const basicPlanSpec = masterPlans.find(p => String(p.plan_name).toLowerCase() === 'basic');
    const growthPlanSpec = masterPlans.find(p => String(p.plan_name).toLowerCase() === 'growth');
    const proPlanSpec = masterPlans.find(p => String(p.plan_name).toLowerCase() === 'pro');

    const freeRequests = freePlanSpec?.monthly_settlement_request_limit ?? -1;
    const freeCommission = freePlanSpec?.commission_percent ?? 5;
    const freePrice = freePlanSpec?.monthly_price ?? 0;

    const basicRequests = basicPlanSpec?.monthly_settlement_request_limit ?? -1;
    const basicCommission = basicPlanSpec?.commission_percent ?? 0;
    const basicPrice = basicPlanSpec?.monthly_price ?? 499;
    const freeRequestsLabel = freeRequests < 0 ? 'Unlimited' : String(freeRequests);
    const basicRequestsLabel = basicRequests < 0 ? 'Unlimited' : String(basicRequests);

    const growthPrice = growthPlanSpec?.monthly_price ?? 999;
    const proPrice = proPlanSpec?.monthly_price ?? 1999;

    return [
      {
        name: 'free',
        priceLabel: `₹${freePrice}`,
        description: 'Start selling locally with no monthly subscription costs.',
        pros: [
          'Unlimited Products',
          'Unlimited Orders',
          'Weekly Settlements',
          `${freeRequestsLabel} Settlement Requests per Month`,
          'Standard Support'
        ],
        cons: [
          `${freeCommission}% commission on every completed order`
        ],
        tagline: 'Ideal for businesses getting started.'
      },
      {
        name: 'basic',
        priceLabel: `₹${basicPrice}`,
        description: 'Remove order commissions in exchange for a simple monthly flat rate.',
        pros: [
          `${basicCommission}% Commission on completed orders`,
          'Unlimited Products',
          'Unlimited Orders',
          'Weekly Settlements',
          `${basicRequestsLabel} Settlement Requests per Month`,
          'Priority Support'
        ],
        tagline: 'Best for businesses that want zero commission.'
      },
      {
        name: 'growth',
        priceLabel: `₹${growthPrice}`,
        description: 'Unlock advanced multi-outlet sales routing and metrics dashboard tools.',
        pros: ['Everything in Basic', 'Advanced Analytics metrics dashboards', '24/7 Phone support lines'],
        tagline: 'Scale up operational capabilities.',
        isComingSoon: true
      },
      {
        name: 'pro',
        priceLabel: `₹${proPrice}`,
        description: 'Complete multi-vendor workspace system configurations for networks.',
        pros: ['Everything in Growth', 'Custom dedicated system APIs', 'Dedicated account strategist'],
        tagline: 'Unrestricted storefront scaling frameworks.',
        isComingSoon: true
      }
    ];
  }, [masterPlans]);

  const heroData = useMemo(() => {
    if (!subscription) return { name: 'No Active Strategy', details: '—', comm: '—', exp: '—' };
    
    if (isTrialSubscription(subscription)) {
      return {
        name: 'Basic Trial',
        details: 'FREE',
        comm: '0% Commission',
        exp: `${daysRemaining} Days Remaining`
      };
    }
    if (subscription.plan_name === 'free') {
      const freePlanSpec = masterPlans.find(p => String(p.plan_name).toLowerCase() === 'free');
      const freeCommission = freePlanSpec?.commission_percent ?? 5;
      const freePrice = freePlanSpec?.monthly_price ?? 0;
      return {
        name: 'Free Plan',
        details: `₹${freePrice} / Month`,
        comm: `${freeCommission}% Commission`,
        exp: 'Lifetime Validity'
      };
    }
    
    const currentPlanSpec = masterPlans.find(p => String(p.plan_name).toLowerCase() === String(subscription.plan_name).toLowerCase());
    const currentCommission = currentPlanSpec?.commission_percent ?? 0;
    const currentPrice = currentPlanSpec?.monthly_price ?? 499;
    const currentDisplayName = currentPlanSpec?.display_name || 'Basic Premium';

    return {
      name: currentDisplayName,
      details: `₹${currentPrice} / Month`,
      comm: `${currentCommission}% Commission`,
      exp: subscription.end_date ? `Next Renewal: ${new Date(subscription.end_date).toLocaleDateString('en-IN', { dateStyle: 'medium' })}` : 'Active'
    };
  }, [subscription, daysRemaining, masterPlans]);

  if (loading) {
    return (
      <div className="flex h-96 w-full items-center justify-center bg-white dark:bg-slate-900">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6 max-w-7xl mx-auto bg-gray-50/50 dark:bg-slate-950 min-h-screen antialiased text-slate-800 dark:text-slate-200 relative">
      
      {/* GLOBAL TOAST FEEDBACK */}
      {toast && (
        <div className={`fixed top-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-lg border text-white font-medium animate-in fade-in slide-in-from-top-4 duration-200 ${
          toast.type === 'success' ? 'bg-slate-900 border-emerald-500/30' : 'bg-rose-600 border-transparent'
        }`}>
          {toast.type === 'success' ? <CheckCircle2 size={16} className="text-emerald-500" /> : <AlertCircle size={16} className="text-white" />}
          <span className="text-xs tracking-wide">{toast.message}</span>
        </div>
      )}

      {/* HEADER SECTION */}
      {subscription?.end_date && new Date(subscription.end_date).getTime() > currentTime && new Date(subscription.end_date).getTime() - currentTime > 5 * 24 * 60 * 60 * 1000 && (<div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600 dark:text-slate-300">Your current subscription is active. Plan changes are locked until the final 5 days of the term; you can submit a Basic renewal request during that window.</div>)}
      <div className="pb-3 border-b border-gray-200 dark:border-slate-700 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Subscriptions</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Manage your dynamic platform subscription architecture</p>
        </div>
        <ContextualHelpButton context="subscriptions" />
      </div>

      {/* RIVO PAYMENT INSTRUCTIONS - SHOWN DIRECTLY ON SUBSCRIPTIONS PAGE */}
      <section className="bg-white dark:bg-slate-900 border border-emerald-100 rounded-xl p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">Rivo Subscription Payment Details</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Use these official details when paying for a subscription upgrade.</p>
          </div>
          <span className="text-[10px] font-semibold uppercase tracking-wide rounded-full px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-100">
            {config?.subscription_upi_id || config?.account_number ? "Payment details available" : "Awaiting admin configuration"}
          </span>
        </div>
        <div className="mt-4 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_220px] gap-5 items-start">
          <div className="space-y-2 text-xs">
            {config?.account_holder_name && <div className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2"><span className="text-slate-500 dark:text-slate-400">Account Holder</span><span className="font-semibold text-slate-800 dark:text-slate-200">{config.account_holder_name}</span></div>}
            {config?.bank_name && <div className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2"><span className="text-slate-500 dark:text-slate-400">Bank</span><span className="font-semibold text-slate-800 dark:text-slate-200">{config.bank_name}</span></div>}
            {config?.account_number && <div className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2"><span className="text-slate-500 dark:text-slate-400">Account Number</span><span className="font-mono font-semibold text-slate-800 dark:text-slate-200 select-all">{config.account_number}</span></div>}
            {config?.ifsc_code && <div className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2"><span className="text-slate-500 dark:text-slate-400">IFSC</span><span className="font-mono font-semibold text-slate-800 dark:text-slate-200 select-all">{config.ifsc_code}</span></div>}
            {config?.subscription_upi_id && <div className="flex flex-wrap justify-between gap-2 pt-1"><span className="text-slate-500 dark:text-slate-400">UPI ID</span><span className="font-mono font-semibold text-slate-800 dark:text-slate-200 select-all">{config.subscription_upi_id}</span></div>}
            {!config?.subscription_upi_id && !config?.account_holder_name && !config?.bank_name && !config?.account_number && !config?.ifsc_code && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-lg p-3">Rivo payment details have not been configured yet. Please contact the Rivo administrator.</p>
            )}
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-col items-center min-h-[180px] justify-center">
            {config?.subscription_qr_url ? (
              <img src={config.subscription_qr_url} alt="Rivo subscription payment QR" className="w-full max-w-[180px] max-h-[180px] object-contain bg-white rounded" onError={(event) => { console.error("Rivo payment QR failed to load:", config.subscription_qr_url); event.currentTarget.style.display = "none"; }} />
            ) : (
              <div className="text-center text-xs text-slate-500 dark:text-slate-400 py-5">
                <AlertCircle size={20} className="mx-auto mb-2 text-amber-500" />
                <p className="font-semibold">Payment QR not uploaded</p>
                <p className="text-[10px] mt-1">The UPI or bank details remain available above.</p>
              </div>
            )}
            {config?.subscription_qr_url && <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-2">Scan to pay Rivo</p>}
          </div>
        </div>
      </section>

      {/* DYNAMIC HERO PLACEMENT */}
      {subscription && (
        <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl p-6 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <span className="inline-flex items-center text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full uppercase tracking-wider">
                Current Plan Profile
              </span>
              <h2 className="text-xl font-extrabold text-slate-900 dark:text-slate-100 tracking-tight mt-2.5">
                {heroData.name} &middot; <span className="text-neutral-500 font-medium">{heroData.details}</span>
              </h2>
              <p className="text-xs text-slate-400 font-medium mt-1">{heroData.comm}</p>
            </div>
            <div className="bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-4 py-2.5 rounded-lg text-left sm:text-right min-w-[140px]">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">Subscription Status</span>
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block mt-0.5">{heroData.exp}</span>
            </div>
          </div>
        </div>
      )}

      {/* STATS OVERVIEW SECTION */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl p-5 flex items-center justify-between shadow-3xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Active Identity</p>
            <p className="text-base font-bold text-slate-900 dark:text-slate-100 mt-1 uppercase">
              {isTrialSubscription(subscription) ? 'Basic Trial' : subscription?.plan_name || 'None'}
            </p>
          </div>
          <div className="p-2 rounded-md bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-slate-400"><CreditCard size={16} /></div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl p-5 flex items-center justify-between shadow-3xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Commission Rate</p>
            <p className="text-base font-bold text-slate-900 dark:text-slate-100 mt-1">{subscription?.commission_percent ?? 0}%</p>
          </div>
          <div className="p-2 rounded-md bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-slate-400"><Percent size={16} /></div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl p-5 flex items-center justify-between shadow-3xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Storefront Sales</p>
            <p className="text-base font-bold text-slate-900 dark:text-slate-100 mt-1">₹{totalSales.toLocaleString('en-IN')}</p>
          </div>
          <div className="p-2 rounded-md bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-slate-400"><BarChart3 size={16} /></div>
        </div>
      </div>

      {/* CARDS SUBSCRIPTION TIER GRID */}
      <div className="space-y-4">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">Available Subscription Plans</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 items-stretch">
          
          {/* TEMPORARY FREE TRIAL CARD PANEL */}
          {isTrialSubscription(subscription) && (
            <div className="bg-white dark:bg-slate-900 border-2 border-emerald-600 rounded-2xl p-6 flex flex-col justify-between shadow-xs relative">
              <div>
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-slate-900 dark:text-slate-100 text-lg">Free Trial</h4>
                  <span className="text-[9px] font-bold bg-emerald-50 border border-emerald-200 text-emerald-700 px-2 py-0.5 rounded uppercase tracking-wider">
                    CURRENT PLAN
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-1.5 font-normal">Introductory evaluate-mode operational strategy window parameters.</p>
                <div className="mt-4 border-b border-gray-100 dark:border-slate-700 pb-4">
                  <span className="text-3xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">FREE</span>
                  <span className="text-xs font-medium text-slate-400 ml-0.5">/60 days</span>
                </div>
                <div className="mt-4 space-y-2.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                  <p className="text-[10px] font-bold tracking-wider text-emerald-600 uppercase">PROS</p>
                  <div className="flex items-center gap-2"><Check size={14} className="text-emerald-500 shrink-0" /> <span>0% Platform Commission</span></div>
                  <div className="flex items-center gap-2"><Check size={14} className="text-emerald-500 shrink-0" /> <span>Full Catalog Upload Matrix</span></div>
                </div>
              </div>
              <div className="mt-8">
                <div className="w-full text-center py-2 bg-gray-50 dark:bg-slate-800 text-slate-400 font-mono text-xs font-bold border border-gray-200 dark:border-slate-700 rounded-lg select-none">
                  {daysRemaining} Days Left
                </div>
              </div>
            </div>
          )}

          {/* SYSTEM CATALOG ENGINES */}
          {catalog.map((plan) => {
            const isActivePlan = subscription?.plan_name === plan.name && !isTrialSubscription(subscription);
            const remainingForPlan = subscription?.end_date
              ? Math.ceil((new Date(subscription.end_date).getTime() - currentTime) / (1000 * 60 * 60 * 24))
              : 0;
            const renewalWindowOpen = Boolean(subscription?.end_date) && remainingForPlan > 0 && remainingForPlan <= 5;
            
            if (plan.isComingSoon) {
              return (
                <div key={plan.name} className="bg-white dark:bg-slate-900 border border-gray-200/60 rounded-2xl p-6 flex flex-col justify-between opacity-50 select-none pointer-events-none shadow-3xs">
                  <div>
                    <div className="flex justify-between items-start">
                      <h4 className="font-bold text-slate-400 text-lg">{plan.name}</h4>
                      <span className="text-[9px] font-bold text-slate-300 border border-gray-100 dark:border-slate-700 bg-gray-50 dark:bg-slate-800 px-2 py-0.5 rounded uppercase">Coming Soon</span>
                    </div>
                    <p className="text-xs text-slate-300 mt-1.5 font-light">{plan.description}</p>
                  </div>
                  <div className="mt-6">
                    <button type="button" disabled className="w-full py-2 text-xs font-bold uppercase tracking-wider bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-slate-300 rounded-lg cursor-not-allowed">
                      Locked
                    </button>
                  </div>
                </div>
              );
            }

            let buttonText = 'Upgrade Plan';
            let disabled = isActivePlan;

            if (isActivePlan && !renewalWindowOpen) {
              buttonText = 'Current Plan';
            } else if (isActivePlan && renewalWindowOpen && plan.name === 'basic') {
              buttonText = 'Renew Basic — ₹499';
              disabled = actionLoading;
            } else if (plan.name === 'free') {
              buttonText = isTrialSubscription(subscription)
                ? (subscription?.trial_decision === 'free' ? 'Selected Free Plan' : 'Stay on Free after Trial') 
                : 'Downgrade to Free';
              disabled = (isTrialSubscription(subscription) && subscription?.trial_decision === 'free') || actionLoading;
            } else if (isTrialSubscription(subscription) && plan.name === 'basic') {
              buttonText = renewalWindowOpen ? 'Continue with Basic' : 'Available in Final 5 Days';
              disabled = !renewalWindowOpen || actionLoading;
            } else if (subscription?.end_date && remainingForPlan > 5) {
              buttonText = 'Available in Final 5 Days';
              disabled = true;
            }
            const currentEnd = subscription?.end_date ? new Date(subscription.end_date).getTime() : 0;
            const activeTerm = Boolean(subscription && currentEnd > currentTime);
            const renewalWindow = activeTerm && currentEnd - currentTime <= 5 * 24 * 60 * 60 * 1000;
            const termLocked = activeTerm && (!renewalWindow || plan.name !== 'basic');
            if (activeTerm && renewalWindow && plan.name === 'basic') {
              buttonText = 'Renew Basic Plan';
              disabled = false;
            } else if (termLocked) {
              buttonText = renewalWindow ? 'Renewal: Basic Only' : 'Available Near Expiry';
              disabled = true;
            }

            const masterSpec = masterPlans.find(p => String(p.plan_name).toLowerCase() === plan.name);
            const priceVal = masterSpec?.monthly_price ?? (plan.name === 'basic' ? 499 : 0);

            return (
              <div key={plan.name} className={`bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-2xl p-6 flex flex-col justify-between hover:border-gray-300 transition-all shadow-3xs ${isActivePlan ? 'ring-2 ring-emerald-600/5 border-emerald-600' : ''}`}>
                <div>
                  <h4 className="font-bold text-slate-900 dark:text-slate-100 text-lg capitalize">{plan.name}</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-normal leading-relaxed">{plan.description}</p>
                  
                  <div className="mt-4 border-b border-gray-100 dark:border-slate-700 pb-4 flex items-baseline text-slate-900 dark:text-slate-100">
                    <span className="text-3xl font-bold tracking-tight">{plan.priceLabel}</span>
                    <span className="text-xs font-medium text-slate-400 ml-0.5">/mo</span>
                  </div>

                  <div className="mt-5 space-y-2">
                    <p className="text-[9px] font-bold tracking-wider text-emerald-600 uppercase">PROS</p>
                    {plan.pros.map((pro, idx) => (
                      <div key={idx} className="flex items-start gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 leading-normal">
                        <Check size={14} className="text-emerald-500 shrink-0" /> 
                        <span>{pro}</span>
                      </div>
                    ))}
                  </div>

                  {plan.cons && plan.cons.length > 0 && (
                    <div className="mt-4 space-y-2">
                      <p className="text-[9px] font-bold tracking-wider text-rose-600 uppercase">CONS</p>
                      {plan.cons.map((con, idx) => (
                        <div key={idx} className="flex items-start gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 leading-normal">
                          <X size={14} className="text-rose-500 shrink-0 mt-0.5" /> 
                          <span>{con}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-8 space-y-4">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleSelectPlan(plan.name, priceVal)}
                    className={`w-full py-2 text-xs font-bold uppercase tracking-wider rounded-lg border transition-all cursor-pointer ${
                      isActivePlan 
                        ? 'bg-gray-50 dark:bg-slate-800 text-slate-400 border-gray-200 dark:border-slate-700 cursor-not-allowed'
                        : plan.name === 'basic'
                          ? 'bg-emerald-600 text-white border-transparent hover:bg-emerald-700 shadow-3xs'
                          : 'bg-white dark:bg-slate-900 border-gray-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-gray-50'
                    }`}
                  >
                    {buttonText}
                  </button>

                  <p className="text-center text-[11px] italic text-slate-400 select-none block">
                    {plan.tagline}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* TRANSACTION REQUESTS LOG TABLE */}
      <div className="space-y-3 pt-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">Transaction Requests Log</h3>
        <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl overflow-hidden shadow-3xs">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gray-50 dark:bg-slate-800 border-b border-gray-200 dark:border-slate-700 text-[10px] font-bold uppercase text-slate-400 tracking-wider">
                <th className="p-3.5 pl-4">Date</th>
                <th className="p-3.5">Plan Requested</th>
                <th className="p-3.5">Amount</th>
                <th className="p-3.5">UTR Reference</th>
                <th className="p-3.5">Remarks</th>
                <th className="p-3.5 text-right pr-4">Status</th>
              </tr>
            </thead>
            <tbody className="text-xs font-medium text-slate-700 dark:text-slate-300 divide-y divide-gray-100">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-400 font-normal italic">
                    No historical verification logs matched this workspace profile.
                  </td>
                </tr>
              ) : (
                history.map((req) => (
                  <tr key={req.id} className="hover:bg-gray-50/40 transition-colors">
                    <td className="p-3.5 pl-4 text-slate-400 font-normal">
                      {new Date(req.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                    </td>
                    <td className="p-3.5 uppercase font-bold text-slate-900 dark:text-slate-100">{req.plan_name}</td>
                    <td className="p-3.5 text-slate-600 dark:text-slate-300">₹{req.amount}</td>
                    <td className="p-3.5 font-mono text-slate-500 dark:text-slate-400 text-[11px] tracking-tight">{req.utr_number}</td>
                    <td className="p-3.5 text-slate-400 font-normal max-w-xs truncate">{req.remarks || '—'}</td>
                    <td className="p-3.5 text-right pr-4">
                      <span className={`inline-block px-2 py-0.5 text-[9px] font-bold rounded border uppercase tracking-wider ${
                        req.status === 'approved' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                        req.status === 'rejected' ? 'bg-rose-50 text-rose-700 border-rose-200' :
                        'bg-amber-50 text-amber-700 border-amber-200'
                      }`}>
                        {req.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* TWO-COLUMN SPLIT PAYMENT SCREEN MODAL */}
      {payModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-2xl max-w-4xl w-full shadow-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12 animate-in fade-in zoom-in-95 duration-150">
            
            {/* LEFT COLUMN: DEDICATED EXTENDED QR CONTAINER */}
            <div className="md:col-span-6 bg-gray-50 dark:bg-slate-800 border-r border-gray-200 dark:border-slate-700 p-8 flex flex-col justify-center items-center text-center space-y-4">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Official Gateway QR</span>
              
              {config?.subscription_qr_url ? (
                <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 p-5 rounded-xl shadow-xs max-w-[280px] md:max-w-[320px] w-full transition-all">
                  <img 
                    src={config.subscription_qr_url} 
                    alt="Payment Gateway QR Target Asset" 
                    className="w-full h-auto object-contain select-none rounded"
                  />
                </div>
              ) : (
                <div className="w-64 h-64 bg-gray-100 dark:bg-slate-800 border border-dashed border-gray-200 dark:border-slate-700 rounded-xl flex items-center justify-center text-xs text-slate-400 animate-pulse">
                  Loading asset...
                </div>
              )}
              
              <p className="text-xs font-medium text-slate-400 max-w-[240px] leading-normal">
                Open any UPI supported payment system to complete transmission scan.
              </p>
            </div>

            {/* RIGHT COLUMN: ACTIONS & FORM CONTROLS */}
            <div className="md:col-span-6 p-6 flex flex-col justify-between space-y-5 bg-white dark:bg-slate-900">
              <div className="flex items-start justify-between pb-2 border-b border-gray-100 dark:border-slate-700">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider">Requesting {payModal.planName} Upgrade</h3>
                  <p className="text-xs font-semibold text-emerald-600 mt-0.5">Amount Due: ₹{payModal.price}</p>
                </div>
                <button 
                  onClick={() => setPayModal({ open: false, planName: '', price: 0 })} 
                  className="text-slate-400 hover:text-slate-600 cursor-pointer p-0.5 rounded hover:bg-gray-50"
                >
                  <X size={16} />
                </button>
              </div>

              <form onSubmit={handlePaymentSubmit} className="space-y-4 flex-1 flex flex-col justify-between">
                <div className="space-y-4">
                  <div className="bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg p-3 text-[11px] text-slate-500 dark:text-slate-400 space-y-1.5 leading-relaxed">
                    <p className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide text-[9px]">Instructions:</p>
                    <ol className="list-decimal list-inside space-y-0.5 font-medium">
                      <li>Scan the matching gateway QR display container on the left panel</li>
                      <li>Transfer exactly the specified amount: <span className="font-bold text-slate-900 dark:text-slate-100">₹{payModal.price}</span></li>
                      <li>Provide the generated 12-digit transaction matching UTR sequence</li>
                    </ol>
                  </div>

                  {config?.subscription_upi_id && (
                    <div className="space-y-1">
                      <label className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">UPI Destination Address</label>
                      <div className="bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg p-2 font-mono text-xs text-slate-600 dark:text-slate-300 select-all break-all text-center">
                        {config.subscription_upi_id}
                      </div>
                    </div>
                  )}

                  <div className="space-y-1">
                    <label className="text-[9px] font-bold text-slate-455 uppercase tracking-wider block">Transaction UTR / Reference Key</label>
                    <input
                      type="text"
                      required
                      placeholder="Input 12-digit transaction sequence text"
                      value={utrNumber}
                      onChange={(e) => setUtrNumber(e.target.value)}
                      className="w-full h-10 px-3 border border-gray-200 dark:border-slate-700 rounded-lg text-xs bg-gray-50 dark:bg-slate-800 focus:outline-none focus:bg-white focus:border-emerald-600 transition-all font-mono text-center"
                    />
                  </div>
                  
                  {paymentError && <p className="text-[11px] font-medium text-rose-600">{paymentError}</p>}
                </div>

                <div className="flex items-center gap-2 pt-3 border-t border-gray-100 dark:border-slate-700 text-xs font-bold uppercase tracking-wider mt-4">
                  <button 
                    type="button" 
                    onClick={() => setPayModal({ open: false, planName: '', price: 0 })} 
                    className="flex-1 h-10 border border-gray-200 dark:border-slate-700 rounded-lg text-slate-400 hover:bg-gray-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit" 
                    disabled={actionLoading} 
                    className="flex-1 h-10 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg shadow-3xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {actionLoading && <Loader2 size={12} className="animate-spin" />} Submit Request
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ==========================================================
          SUBSCRIPTION EXPIRY REMINDER
      =========================================================== */}
      {showReminder && subscription?.end_date && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-2xl max-w-md w-full shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="px-6 pt-6 pb-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                    <AlertCircle size={20} className="text-amber-600" />
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                      Subscription Ending Soon
                    </h3>
                    <p className="text-[10px] text-slate-400 font-medium mt-0.5 uppercase tracking-wider">
                      RivoCity Vendor Portal
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowReminder(false)}
                  className="text-slate-400 hover:text-slate-700 p-1 rounded-lg hover:bg-slate-50 transition-colors"
                  aria-label="Close reminder"
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            <div className="px-6 pb-5">
              <div className="bg-amber-50 border border-amber-100 rounded-xl p-4">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200 leading-relaxed">
                  Your subscription ends soon. Submit your ₹499 Basic renewal during this final five-day window to keep the paid plan after the current term ends. If no renewal is approved by expiry, your account automatically moves to the Free plan with 5% commission.
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
                  Your current subscription expires in{' '}
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    {daysRemaining} {daysRemaining === 1 ? 'day' : 'days'}
                  </span>.
                </p>
                <p className="text-[11px] text-slate-400 mt-2">
                  Renew your subscription before the expiry date to continue without interruption.
                </p>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-gray-100 dark:border-slate-700 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowReminder(false)}
                className="flex-1 h-10 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 hover:bg-gray-50 text-slate-600 dark:text-slate-300 text-xs font-bold uppercase tracking-wider rounded-lg transition-colors"
              >
                Remind Me Later
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowReminder(false);
                  const basicPlan = catalog.find(
                    (plan) => plan.name === 'basic'
                  );
                  if (basicPlan) {
                    const masterSpec = masterPlans.find(
                      (plan) =>
                        String(plan.plan_name).toLowerCase() === 'basic'
                    );
                    const price = masterSpec?.monthly_price ?? 499;
                    handleSelectPlan('basic', price);
                  }
                }}
                className="flex-1 h-10 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold uppercase tracking-wider rounded-lg shadow-sm transition-colors"
              >
                Renew Subscription
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}