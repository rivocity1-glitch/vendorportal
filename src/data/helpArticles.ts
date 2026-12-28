export type HelpCategoryId =
  | "registration"
  | "profile_location"
  | "catalogue"
  | "inventory"
  | "orders"
  | "finance"
  | "invoices_gst"
  | "pos"
  | "availability_delivery"
  | "verification"
  | "login_technical";

export type HelpPageContext =
  | "orders"
  | "inventory"
  | "settlements"
  | "invoices"
  | "products"
  | "pos"
  | "profile"
  | "store"
  | "subscriptions"
  | "verification"
  | "notifications"
  | "dashboard";

export interface HelpCategory {
  id: HelpCategoryId;
  label: string;
  description: string;
}

export interface HelpArticle {
  id: string;
  category: HelpCategoryId;
  title: string;
  summary: string;
  steps: string[];
  commonErrors?: { issue: string; fix: string }[];
  popular?: boolean;
  contexts: HelpPageContext[];
}

export const HELP_CATEGORIES: HelpCategory[] = [
  { id: "registration", label: "Registration & Account Setup", description: "Creating your store account and getting approved." },
  { id: "profile_location", label: "Store Profile & Location", description: "Updating shop details, banners, address, and map pin." },
  { id: "catalogue", label: "Product Catalogue", description: "Adding products, pricing, variants, and images." },
  { id: "inventory", label: "Inventory & Stock", description: "Updating stock counts and handling stock-sync errors." },
  { id: "orders", label: "Orders & Fulfillment", description: "Accepting, preparing, packing, and handing over orders." },
  { id: "finance", label: "Finance & Settlements", description: "Understanding payouts, commission deductions, and cycles." },
  { id: "invoices_gst", label: "Invoices & GST", description: "Accessing order tax invoices and GST breakdowns." },
  { id: "pos", label: "POS Integrations", description: "Connecting store billing systems and resolving sync errors." },
  { id: "availability_delivery", label: "Store Availability & Delivery", description: "Open/Busy/Closed status, hours, and delivery radius." },
  { id: "verification", label: "GSTIN, FSSAI & Verification", description: "Submitting business documents on the main RivoCity website." },
  { id: "login_technical", label: "Login & Technical Problems", description: "Password reset, browser push alerts, and session issues." },
];

export const HELP_ARTICLES: HelpArticle[] = [
  {
    id: "reg-onboarding",
    category: "registration",
    title: "How vendor registration and approval work",
    summary: "Complete your shop profile, pin your exact store location, and wait for RivoCity admin activation.",
    popular: true,
    contexts: ["dashboard", "profile"],
    steps: [
      "Open the Vendor Portal registration page and enter your shop name, owner name, email, and 10-digit Indian mobile number.",
      "Choose your store business category. Pharmacy / Medical stores must provide Drug Licence details during signup.",
      "Click the map location button to pin your exact physical storefront and verify the auto-filled address.",
      "Review and accept the Vendor Terms & Privacy Policy, then submit your application.",
      "Save your generated Shop Code (RIVO-XXXX). Once RivoCity approves your store, you can sign in using email or Shop Code.",
    ],
    commonErrors: [
      { issue: "Please pin the exact physical store location", fix: "Open the map popup, place the pin on your shop entrance, and click Confirm before submitting." },
      { issue: "Account pending approval", fix: "Your application is in review. You will be able to sign in once RivoCity activates your store." },
    ],
  },
  {
    id: "profile-address-pin",
    category: "profile_location",
    title: "How to update your store address and map pin together",
    summary: "Keep your registered address and delivery coordinates synchronized in vendor_profiles.",
    popular: true,
    contexts: ["profile", "store"],
    steps: [
      "Go to Account Profile (or Store Management) and scroll to the Store Address & Location section.",
      "Click Update Map Location to open the map picker and place the pin accurately on your shop entrance.",
      "Confirm the selection so the address fields and latitude/longitude update together.",
      "If you manually fix a house number or landmark after pinning, review the warning banner and either re-pin or click Confirm Current Pin Matches.",
      "Click Save Address & Location, then refresh the page to verify the saved details persist.",
    ],
    commonErrors: [
      { issue: "Address edited after pinning warning", fix: "Manual edits can leave old coordinates out of sync. Re-pin if the street/locality changed, or confirm the pin still matches your entrance." },
      { issue: "Browser blocked GPS detection", fix: "Allow location permission in browser site settings, or drag the map pin manually." },
    ],
  },
  {
    id: "profile-branding",
    category: "profile_location",
    title: "Updating store name, logo, and banners",
    summary: "Keep your storefront display identity accurate across Customer and Vendor apps.",
    contexts: ["profile", "store"],
    steps: [
      "Open Account Profile to edit your store name, owner name, tagline, phone, or email.",
      "Upload a square logo (under 2 MB) for your store avatar.",
      "Upload up to 3 storefront banners (JPG, PNG, or WEBP under 5 MB each).",
      "Click Save to sync your display name across RivoCity.",
    ],
  },
  {
    id: "catalogue-add-product",
    category: "catalogue",
    title: "Adding and editing products in your catalogue",
    summary: "List items accurately with MRP, selling price, pack size, category, and stock.",
    popular: true,
    contexts: ["products"],
    steps: [
      "Navigate to Products and click Add Product (or use Smart Import for bulk lists).",
      "Enter the product name, brand, pack size, leaf category, MRP, selling price, and available stock.",
      "Add clear product images (JPG/PNG/WEBP under 5 MB) where available.",
      "Ensure the listing status is Active so customers can discover and order the item.",
    ],
    commonErrors: [
      { issue: "Product missing from customer app", fix: "Confirm the product status is active, stock is greater than 0, and your store is approved." },
    ],
  },
  {
    id: "inventory-update-stock",
    category: "inventory",
    title: "How to update stock and resolve stock-sync errors",
    summary: "Adjust inventory quantities quickly and troubleshoot mismatched stock alerts.",
    popular: true,
    contexts: ["inventory"],
    steps: [
      "Open Inventory and search by product name, SKU, or brand.",
      "Adjust the available quantity and save your changes immediately.",
      "If an order is accepted, stock is checked against the current available count before confirmation.",
      "Use Store Management or Smart Import carefully when applying bulk stock updates.",
    ],
    commonErrors: [
      { issue: "Insufficient stock when accepting an order", fix: "Update the product's current stock quantity in Inventory first, then return to Orders to accept." },
      { issue: "External POS stock not updating", fix: "Confirm your POS API credentials are active, no firewall is blocking the endpoint, and the product SKU/barcode matches." },
    ],
  },
  {
    id: "orders-workflow",
    category: "orders",
    title: "How to accept, prepare, pack, and complete an order",
    summary: "Follow the standard order lifecycle so customers, pickers, and riders stay notified.",
    popular: true,
    contexts: ["orders", "dashboard"],
    steps: [
      "Open Orders and review items, quantities, and payment mode (COD / online) on Pending orders.",
      "Click Accept to confirm the order — the customer receives an Order Accepted notification and Lane pickers see picking tasks.",
      "Click Mark Preparing while gathering and checking items.",
      "Click Mark Packed when the order is sealed and ready for pickup. Only once packed and assigned to a rider does the rider receive a pickup alert.",
      "When the assigned rider collects the parcel, the status moves to Picked Up, then Out for Delivery, and finally Delivered.",
    ],
    commonErrors: [
      { issue: "Rejecting or cancelling an order", fix: "Only reject when items are genuinely unavailable. Rejected/cancelled orders notify both the customer and vendor immediately." },
      { issue: "Rider did not receive pickup alert", fix: "Ensure the order status is Packed / Ready for Pickup AND a rider is assigned to the order." },
    ],
  },
  {
    id: "finance-settlements",
    category: "finance",
    title: "How settlements work and understanding deductions",
    summary: "Review delivered order totals, commission deductions, and payout status.",
    popular: true,
    contexts: ["settlements", "subscriptions"],
    steps: [
      "Open Settlements to view your delivered orders, net payable balance, and completed payout records.",
      "Your commission rate is governed by your active RivoCity subscription plan.",
      "Each payout record displays the amount, settlement status, payment method, and paid date.",
      "Only delivered orders are eligible for settlement calculations.",
    ],
  },
  {
    id: "invoices-gst-info",
    category: "invoices_gst",
    title: "Understanding invoices and basic GST summaries",
    summary: "Access existing order tax invoices and view CGST, SGST, and IGST breakdowns.",
    contexts: ["invoices", "settlements"],
    steps: [
      "Open Invoices to search and download invoices generated for delivered orders.",
      "Each invoice reuses RivoCity's stored taxable amount, CGST, SGST, IGST, and total amount.",
      "Vendor product GST is kept separate from RivoCity platform commission and subscription fees.",
      "For detailed GSTIN verification, sales exports, and compliance workflows, click Manage Verification to open the main RivoCity website.",
    ],
  },
  {
    id: "pos-integration",
    category: "pos",
    title: "Configuring POS integrations and troubleshooting connections",
    summary: "Understand current POS integration options and fix common connection problems.",
    contexts: ["pos", "inventory"],
    steps: [
      "Confirm whether your POS provider exposes an HTTPS inventory endpoint before connecting.",
      "Verify product barcodes / SKUs match your RivoCity catalogue listings.",
      "If sync fails, check endpoint reachability, authentication headers, and rate limits.",
      "Raise a Help Center ticket under POS Integrations if you need RivoCity to review an endpoint.",
    ],
    commonErrors: [
      { issue: "POS feature unavailable / coming soon", fix: "Full retail billing inside Vendor Portal is rolling out gradually. Contact support if your store requires an automated inventory bridge." },
    ],
  },
  {
    id: "store-availability",
    category: "availability_delivery",
    title: "Managing Open / Busy / Closed status and delivery radius",
    summary: "Control when customers can place orders and how far your store delivers.",
    contexts: ["store", "dashboard"],
    steps: [
      "Use the store status selector in the top-left sidebar to switch between Open, Busy, and Closed.",
      "Open Store Management to update business hours, preparation time, minimum order value, and delivery radius.",
      "Changing status from the sidebar saves a manual override immediately so customers see live availability.",
    ],
  },
  {
    id: "verification-central",
    category: "verification",
    title: "Completing GSTIN, FSSAI, Drug License & business verification",
    summary: "Manage detailed compliance documents securely on the main RivoCity website.",
    popular: true,
    contexts: ["verification", "profile"],
    steps: [
      "Check the compact Business Verification card in your Account Profile for each document's status.",
      "Click Manage Verification to open the Central Verification Centre on the main RivoCity website using your same RivoCity account.",
      "Only upload documents required for your business category (for example, FSSAI for food/grocery or Drug Licences for pharmacies).",
      "Documents uploaded for review show Submitted / Under Review — they are only marked Verified after authorized provider or admin review.",
      "If a document is rejected or expired, open the rejection reason on the main website, upload the corrected file, and resubmit.",
    ],
    commonErrors: [
      { issue: "GSTIN format rejected", fix: "A valid Indian GSTIN is exactly 15 uppercase alphanumeric characters (e.g., 27AABCU9603R1ZM)." },
      { issue: "Medical certificate question", fix: "Medical certificates are only requested for applicable healthcare/clinical categories and are stored privately with restricted access." },
    ],
  },
  {
    id: "login-push-issues",
    category: "login_technical",
    title: "Password reset, browser notifications, and login troubleshooting",
    summary: "Fix password sign-in problems and enable reliable browser push alerts.",
    popular: true,
    contexts: ["notifications", "dashboard", "profile"],
    steps: [
      "Use Forgot Password on the login screen with your registered email (even if you normally sign in with Shop Code).",
      "To receive push alerts for new orders, click Enable Push Notifications in Chrome/Edge and grant browser notification permission.",
      "If notifications stop arriving, check OS Do Not Disturb settings and click Enable again to refresh your browser device registration.",
      "On Vendor Lite, the header bell icon also shows in-app unread alerts and plays a chime when new orders arrive while the tab is open.",
    ],
    commonErrors: [
      { issue: "Registration failed - push service not available", fix: "Embedded app browsers and some private/incognito windows do not support Web Push. Open Vendor Portal in standard Chrome or Edge over HTTPS." },
      { issue: "Cannot sign in with Shop Code", fix: "Verify the RIVO-XXXX format and your password, or reset using your registered email." },
    ],
  },
];

export const CONTEXT_LABELS: Record<HelpPageContext, string> = {
  orders: "Orders Help",
  inventory: "Inventory Help",
  settlements: "Settlements & Finance Help",
  invoices: "Invoices & GST Help",
  products: "Products Help",
  pos: "POS Integration Help",
  profile: "Profile & Location Help",
  store: "Store Management Help",
  subscriptions: "Subscriptions & Commission Help",
  verification: "Verification Help",
  notifications: "Notifications & Alerts Help",
  dashboard: "Getting Started Help",
};

export function getArticlesForContext(context: HelpPageContext): HelpArticle[] {
  return HELP_ARTICLES.filter(article => article.contexts.includes(context));
}
