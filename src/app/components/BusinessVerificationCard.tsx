import React, { useEffect, useState } from "react";
import { ShieldCheck, ExternalLink, ReceiptText, Info } from "lucide-react";
import { supabase } from "../../lib/supabase";
import {
  COMPLIANCE_STATUS_BADGE,
  COMPLIANCE_STATUS_LABELS,
  buildCentralVerificationSsoUrl,
  inferCategoryRequirements,
  isValidGstinFormat,
  type ComplianceStatus,
  type ComplianceSummaryRow,
} from "../../lib/complianceConfig";
import { ContextualHelpButton } from "./ContextualHelpButton";

interface BusinessVerificationCardProps {
  vendorId: string;
  categories: string[];
  gstNumber?: string | null;
  fssaiLicense?: string | null;
  drugLicense?: string | null;
  drugLicenseExpiry?: string | null;
}

interface GstTaxSummary {
  invoiceCount: number;
  taxableTotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  gstTotal: number;
}

const formatInr = (value: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(value || 0);

export function BusinessVerificationCard({
  vendorId,
  categories,
  gstNumber,
  fssaiLicense,
  drugLicense,
  drugLicenseExpiry,
}: BusinessVerificationCardProps) {
  const [docs, setDocs] = useState<ComplianceSummaryRow[]>([]);
  const [hasCentralTable, setHasCentralTable] = useState<boolean>(true);
  const [taxSummary, setTaxSummary] = useState<GstTaxSummary | null>(null);
  const [openingVerification, setOpeningVerification] = useState<boolean>(false);
  const requirements = inferCategoryRequirements(categories);

  const handleOpenVerification = async () => {
    setOpeningVerification(true);
    try {
      const { url } = await buildCentralVerificationSsoUrl(() =>
        supabase.functions.invoke("create-vendor-sso-handoff", {
          body: { destination: "/vendor/verification" },
        }),
      );
      window.open(url, "_blank", "noopener,noreferrer");
    } finally {
      setOpeningVerification(false);
    }
  };

  useEffect(() => {
    let active = true;

    async function load() {
      // 1. Read central compliance statuses (gracefully falls back to vendor_profiles if migration not yet applied)
      const { data: docRows, error: docError } = await supabase
        .from("vendor_compliance_documents")
        .select("document_type, document_number, status, expiry_date, rejection_reason")
        .eq("vendor_id", vendorId);

      if (!active) return;

      if (docError) {
        setHasCentralTable(false);
        setDocs([]);
      } else {
        setHasCentralTable(true);
        setDocs((docRows || []) as ComplianceSummaryRow[]);
      }

      // 2. Reuse existing public.invoices records for a simple read-only GST summary
      const { data: invRows } = await supabase
        .from("invoices")
        .select("taxable_amount, cgst_amount, sgst_amount, igst_amount, gst_amount")
        .eq("vendor_id", vendorId)
        .limit(500);

      if (!active) return;
      if (invRows) {
        const totals = invRows.reduce<GstTaxSummary>(
          (acc, row) => ({
            invoiceCount: acc.invoiceCount + 1,
            taxableTotal: acc.taxableTotal + Number(row.taxable_amount || 0),
            cgstTotal: acc.cgstTotal + Number(row.cgst_amount || 0),
            sgstTotal: acc.sgstTotal + Number(row.sgst_amount || 0),
            igstTotal: acc.igstTotal + Number(row.igst_amount || 0),
            gstTotal: acc.gstTotal + Number(row.gst_amount || 0),
          }),
          { invoiceCount: 0, taxableTotal: 0, cgstTotal: 0, sgstTotal: 0, igstTotal: 0, gstTotal: 0 },
        );
        setTaxSummary(totals);
      }
    }

    if (vendorId) void load();
    return () => {
      active = false;
    };
  }, [vendorId]);

  const byType = (type: string) => docs.find(d => d.document_type === type);

  const gstDoc = byType("gstin");
  const gstStatus: ComplianceStatus = gstDoc?.status
    ? gstDoc.status
    : gstNumber?.trim()
      ? isValidGstinFormat(gstNumber)
        ? "submitted"
        : "action_required"
      : "not_submitted";

  const fssaiDoc = byType("fssai");
  const fssaiStatus: ComplianceStatus = fssaiDoc?.status
    ? fssaiDoc.status
    : fssaiLicense?.trim()
      ? "submitted"
      : requirements.fssaiRequired
        ? "not_submitted"
        : "not_required";

  const drugDoc =
    byType("drug_license_20") ||
    byType("drug_license_21") ||
    byType("drug_license_20c") ||
    byType("drug_license_21c");
  const drugExpired =
    Boolean(drugLicenseExpiry) && new Date(drugLicenseExpiry as string).getTime() < Date.now();
  const drugStatus: ComplianceStatus = drugDoc?.status
    ? drugDoc.status
    : drugExpired
      ? "expired"
      : drugLicense?.trim()
        ? "submitted"
        : requirements.drugLicenseRequired
          ? "not_submitted"
          : "not_required";

  const otherDoc = byType("business_registration") || byType("pan") || byType("other");
  const otherStatus: ComplianceStatus = otherDoc?.status || "not_submitted";

  const items: { label: string; detail: string; status: ComplianceStatus }[] = [
    {
      label: "GSTIN",
      detail: gstNumber?.trim()
        ? isValidGstinFormat(gstNumber)
          ? gstNumber.trim().toUpperCase()
          : "Check 15-character format"
        : "Not registered or not submitted",
      status: gstStatus,
    },
    {
      label: "FSSAI License",
      detail: fssaiLicense?.trim()
        ? fssaiLicense.trim()
        : requirements.fssaiRequired
          ? "Required for food & grocery categories"
          : "Not required for your category",
      status: fssaiStatus,
    },
    {
      label: "Drug License",
      detail: drugLicense?.trim()
        ? `${drugLicense.trim()}${drugLicenseExpiry ? ` (exp ${drugLicenseExpiry})` : ""}`
        : requirements.drugLicenseRequired
          ? "Required for pharmacy / medical stores"
          : "Not required for your category",
      status: drugStatus,
    },
    {
      label: "Other Business Docs",
      detail: otherDoc?.document_number?.trim() || "PAN / shop registration",
      status: otherStatus,
    },
  ];

  return (
    <div className="bg-white dark:bg-slate-950 rounded-2xl border border-slate-200 dark:border-slate-900 p-6 space-y-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-900/60 pb-3">
        <h3 className="font-bold text-sm uppercase tracking-wider text-slate-800 dark:text-slate-200 flex items-center gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#2ECC71]" />
          Business Verification
        </h3>
        <div className="flex items-center gap-2">
          <ContextualHelpButton context="verification" />
          <button
            type="button"
            disabled={openingVerification}
            onClick={() => void handleOpenVerification()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D0D0D] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-neutral-800 disabled:opacity-60 dark:bg-[#2ECC71] dark:text-[#0D0D0D]"
          >
            {openingVerification ? "Opening..." : "Manage Verification"}
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-400">
        Upload and verify GSTIN, FSSAI, drug licenses, and applicable business documents securely on the main RivoCity website using your same RivoCity account. Uploading a file never marks it verified automatically.
      </p>

      {!hasCentralTable && (
        <p className="flex items-start gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-300">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Showing status inferred from your existing store profile. Full document tracking activates once the compliance migration is applied.
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {items.map(item => (
          <div
            key={item.label}
            className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-800 dark:text-slate-100">{item.label}</p>
              <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                {item.detail}
              </p>
            </div>
            <span
              className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${COMPLIANCE_STATUS_BADGE[item.status]}`}
            >
              {COMPLIANCE_STATUS_LABELS[item.status]}
            </span>
          </div>
        ))}
      </div>

      {taxSummary && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-900/50">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
              <ReceiptText className="h-3.5 w-3.5 text-[#2ECC71]" />
              Sales GST Summary (from {taxSummary.invoiceCount} stored invoices)
            </p>
            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              Vendor product GST only
            </span>
          </div>
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <p className="text-slate-500">Taxable Value</p>
              <p className="font-bold text-slate-900 dark:text-white">{formatInr(taxSummary.taxableTotal)}</p>
            </div>
            <div>
              <p className="text-slate-500">CGST + SGST</p>
              <p className="font-bold text-slate-900 dark:text-white">
                {formatInr(taxSummary.cgstTotal + taxSummary.sgstTotal)}
              </p>
            </div>
            <div>
              <p className="text-slate-500">IGST</p>
              <p className="font-bold text-slate-900 dark:text-white">{formatInr(taxSummary.igstTotal)}</p>
            </div>
            <div>
              <p className="text-slate-500">Total GST</p>
              <p className="font-bold text-[#16864A] dark:text-[#2ECC71]">{formatInr(taxSummary.gstTotal)}</p>
            </div>
          </div>
          <p className="mt-2 text-[11px] text-slate-500">
            RivoCity platform commission and subscription fees are tracked separately. Detailed GST reports and CA-ready exports are available on the main website.
          </p>
        </div>
      )}
    </div>
  );
}
