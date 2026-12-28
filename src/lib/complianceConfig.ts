export type ComplianceDocumentType =
  | "gstin"
  | "fssai"
  | "drug_license_20"
  | "drug_license_20c"
  | "drug_license_21"
  | "drug_license_21c"
  | "business_registration"
  | "pan"
  | "medical_certificate"
  | "other";

export type ComplianceStatus =
  | "not_required"
  | "not_submitted"
  | "submitted"
  | "under_review"
  | "verified"
  | "rejected"
  | "expired"
  | "action_required";

export interface ComplianceSummaryRow {
  document_type: ComplianceDocumentType;
  document_number?: string | null;
  status: ComplianceStatus;
  expiry_date?: string | null;
  rejection_reason?: string | null;
}

export const MAIN_WEBSITE_URL = (
  (import.meta.env.VITE_MAIN_WEBSITE_URL as string | undefined)?.trim() ||
  "https://rivocity.com"
).replace(/\/+$/, "");

/**
 * Safe redirect URL to the Central Verification Centre on the main RivoCity website.
 * Intentionally passes NO tokens, NO GSTIN, and NO private vendor data in query parameters.
 */
export function getCentralVerificationUrl(returnPath = "/"): string {
  const url = new URL(`${MAIN_WEBSITE_URL}/vendor/verification`);
  // Non-sensitive fixed origin hint only; server-side auth always verifies vendor identity.
  if (returnPath.startsWith("/") && !returnPath.startsWith("//")) {
    url.searchParams.set("from", "vendor-portal");
  }
  return url.toString();
}

/**
 * Initiates a short-lived (2 min), single-use SSO handoff via Edge Function
 * (`create-vendor-sso-handoff`). Code travels only in the URL hash fragment so
 * it is never sent in HTTP Referer headers or server query logs.
 * Gracefully falls back to the clean unauthenticated URL if the function is not deployed yet.
 */
export async function buildCentralVerificationSsoUrl(
  invokeCreateHandoff: () => Promise<{ data?: { code?: string; destination?: string } | null; error?: unknown }>,
): Promise<{ url: string; usedSso: boolean }> {
  const fallbackUrl = getCentralVerificationUrl("/profile");
  try {
    const { data, error } = await invokeCreateHandoff();
    if (error || !data?.code || !/^[0-9a-f]{64}$/.test(data.code)) {
      return { url: fallbackUrl, usedSso: false };
    }
    const safeDestination = data.destination === "/vendor/verification" ? data.destination : "/vendor/verification";
    const url = new URL(`${MAIN_WEBSITE_URL}${safeDestination}`);
    url.hash = `handoff=${data.code}`;
    return { url: url.toString(), usedSso: true };
  } catch {
    return { url: fallbackUrl, usedSso: false };
  }
}

export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function isValidGstinFormat(value: string): boolean {
  return GSTIN_REGEX.test(value.trim().toUpperCase());
}

export const COMPLIANCE_STATUS_LABELS: Record<ComplianceStatus, string> = {
  not_required: "Not required",
  not_submitted: "Not submitted",
  submitted: "Submitted",
  under_review: "Under review",
  verified: "Verified",
  rejected: "Rejected",
  expired: "Expired",
  action_required: "Action required",
};

export const COMPLIANCE_STATUS_BADGE: Record<ComplianceStatus, string> = {
  not_required: "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800",
  not_submitted: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-900",
  submitted: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/30 dark:text-blue-400 dark:border-blue-900",
  under_review: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/30 dark:text-indigo-400 dark:border-indigo-900",
  verified: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-900",
  rejected: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/30 dark:text-rose-400 dark:border-rose-900",
  expired: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/30 dark:text-rose-400 dark:border-rose-900",
  action_required: "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/30 dark:text-orange-400 dark:border-orange-900",
};

export function inferCategoryRequirements(categories: string[]) {
  const joined = categories.join(" ").toLowerCase();
  const isFood = /grocery|food|dairy|bakery|beverage|meat|seafood|fruit|vegetable|restaurant|sweet|cafe/.test(joined);
  const isPharmacy = /pharmacy|medical|chemist|drug|medicine/.test(joined);
  return {
    fssaiRequired: isFood,
    drugLicenseRequired: isPharmacy,
  };
}
