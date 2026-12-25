export type PlanSlug = "starter" | "growth" | "atelier";
export type BillingCycle = "monthly" | "yearly";

export interface PricingTier {
  slug: PlanSlug;
  name: string;
  tagline: string;
  monthlyPrice: number | null;
  yearlyPrice: number | null;
  priceLabel?: string;
  popular?: boolean;
  ctaLabel: string;
  limits: {
    branches: string;
    dresses: string;
    staff: string;
    subdomain: string;
    approvals: string;
    csvImport: string;
    bulkMath: string;
    vault: string;
    adminPriceToggle: string;
    coupons: string;
    auditLogs: string;
    customTheme: string;
    support: string;
  };
  features: string[];
}

export const PRICING_TIERS: PricingTier[] = [
  {
    slug: "starter",
    name: "Starter Boutique",
    tagline: "Single-store sarees & ethnic studios replacing paper tags.",
    monthlyPrice: 999,
    yearlyPrice: 799,
    ctaLabel: "Start Free Trial",
    limits: {
      branches: "1 Branch",
      dresses: "Up to 500",
      staff: "3 Staff Seats",
      subdomain: "Standard App URL",
      approvals: "Basic Approval",
      csvImport: "Up to 500 rows",
      bulkMath: "Add / Subtract",
      vault: "Shared Vault (500 MB)",
      adminPriceToggle: "—",
      coupons: "Up to 5 active",
      auditLogs: "30-day history",
      customTheme: "Preset palettes",
      support: "WhatsApp support",
    },
    features: [
      "1 Branch & up to 500 Active Dresses",
      "3 Staff Seats (Owner, Sales, Cash)",
      "QR Tag Pool & A4 / Thermal Sheet Print",
      "Split UPI + Cash Billing Counter",
      "Store Credit Wallet & Torn-QR Returns",
      "Daily EOD Cash Drawer Close",
    ],
  },
  {
    slug: "growth",
    name: "Growth Atelier",
    tagline: "Growing multi-branch boutiques needing strict price & staff control.",
    monthlyPrice: 2499,
    yearlyPrice: 1999,
    popular: true,
    ctaLabel: "Start Growth Trial",
    limits: {
      branches: "Up to 3 Branches",
      dresses: "Up to 3,000",
      staff: "15 Staff Seats",
      subdomain: "Standard + Branded QR",
      approvals: "Full Owner Queue",
      csvImport: "Bulk CSV + Mapper",
      bulkMath: "Full + − × ÷ + Rounding",
      vault: "Owner-Only Locks (5 GB)",
      adminPriceToggle: "Included per Admin",
      coupons: "Unlimited campaigns",
      auditLogs: "1-year full trail",
      customTheme: "Palette + Font + Density",
      support: "Priority WhatsApp",
    },
    features: [
      "Up to 3 Branches & 3,000 Active Dresses",
      "15 Staff Seats with Granular Branch Admins",
      "Bulk CSV Import + (+ − × ÷) MRP Math Bar",
      "Private Document Vault with Owner-Only Locks",
      "Owner Price Approval Queue & Approve Prices Toggle",
      "Coupon Engine (% Cap, Flat ₹, Min Order)",
      "Audit Logs, Staff Accountability & Custom Theme",
    ],
  },
  {
    slug: "atelier",
    name: "Heritage Enterprise",
    tagline: "Flagship bridal houses and multi-city silk chains.",
    monthlyPrice: null,
    yearlyPrice: null,
    priceLabel: "₹5,999+",
    ctaLabel: "Request Custom Quote",
    limits: {
      branches: "Unlimited Branches",
      dresses: "Unlimited",
      staff: "Unlimited",
      subdomain: "Dedicated Sub-Domain",
      approvals: "Multi-tier + Rules",
      csvImport: "Assisted Migration",
      bulkMath: "Full + − × ÷ + Rounding",
      vault: "Owner-Only + High Quota",
      adminPriceToggle: "Included per Admin",
      coupons: "Unlimited + Branch Rules",
      auditLogs: "Unlimited retention",
      customTheme: "Full White-Label",
      support: "Dedicated SLA",
    },
    features: [
      "Unlimited Branches, Dresses & Staff Seats",
      "Dedicated Sub-Domain (yourboutique.vastramqr.com)",
      "Priority WhatsApp Onboarding & CSV Migration",
      "Custom Receipt Branding & Thermal Templates",
      "Dedicated R2 Media Isolation & Health Probes",
      "Private Document Vault (Owner-Only & High Storage)",
      "Dedicated Account Manager & Support SLA",
    ],
  },
];

export const PROBLEMS = [
  {
    title: "Unauthorized Discounts & Price Guesswork",
    oldWay: "Sales staff verbally change prices on the floor without sign-off, leaking margin on busy weekends.",
    withVarnam: "Salespersons enter and update selling prices openly (always visible on scan), while every fresh upload or edit routes to Pending Approval until the Owner or authorized Admin approves it.",
  },
  {
    title: "Torn or Missing Price Tags During Returns",
    oldWay: "Customers return festive sarees with ripped tags, forcing staff to flip through old paper bill books.",
    withVarnam: "Built-in Torn-QR Return flow looks up original bills by phone or invoice and issues instant Store Credit.",
  },
  {
    title: "Messy Split Payments & Double-Billed Receipts",
    oldWay: "Half UPI, half cash gets scribbled on margins—and slow counter Wi-Fi creates accidental duplicate bills.",
    withVarnam: "Native Split UPI + Cash checkout with UUID idempotency keys guarantees zero double-billing.",
  },
  {
    title: "End-of-Day Cash Drawer Mismatches",
    oldWay: "Nightly cash counting takes 45 minutes and still leaves unexplained ₹500–₹2,000 gaps across shifts.",
    withVarnam: "Automated EOD Cash Drawer Close computes exact expected cash per branch (sales minus cash refunds).",
  },
  {
    title: "Hours Spent Recalculating Excel Price Lists",
    oldWay: "Editing MRP across 300 festival sarees row-by-row in Excel leads to typos, wrong rounding, and costly counter errors.",
    withVarnam: "Use the built-in (+ − × ÷) Bulk MRP Math Bar on CSV uploads or selected table rows with live Before → After preview and rounding presets before finalizing.",
  },
  {
    title: "Stolen Margins & Cost-Price Leaks",
    oldWay: "Coded price stickers are cracked in days, exposing wholesale saree purchase prices to the whole floor.",
    withVarnam: "Selling price (MRP) stays clear for customers and salespersons, while cost/purchase price is strictly stripped server-side for non-owner roles.",
  },
];

export interface RoleDetail {
  id: "salesperson" | "cash_manager" | "branch_admin" | "owner";
  label: string;
  route: string;
  accent: string;
  summary: string;
  capabilities: string[];
  guardrail: string;
}

export const ROLES: RoleDetail[] = [
  {
    id: "salesperson",
    label: "Salesperson",
    route: "/intake • /sales • /scan",
    accent: "text-saffron-gold",
    summary: "Add fresh garments, update selling prices, and adjust MRPs in bulk—while cost prices stay strictly hidden.",
    capabilities: [
      "Add fresh garments or bulk CSVs with selling prices and edit prices on existing rows",
      "Use the (+ − × ÷) Bulk MRP Math Bar on entire CSV uploads or multi-selected rows with live Before → After preview",
      "View selling prices on QR scans and customer-locked views (with Pending Approval badges on new/updated prices)",
      "Bind pre-printed QR tags in one tap and update rack/shelf locations (Bridal Section, Rack A1, Godown)",
    ],
    guardrail: "Cost/purchase price is strictly hidden server-side, and every upload or price edit requires Owner or authorized Admin approval before billing.",
  },
  {
    id: "cash_manager",
    label: "Cash Manager",
    route: "/billing • /scan",
    accent: "text-silk-emerald",
    summary: "Fast, error-proof counter checkout built for busy bridal weekends and flaky Wi-Fi.",
    capabilities: [
      "Scan QR for approved items (unapproved items are automatically blocked at billing)",
      "Validate coupons & capture Split UPI + Cash payments with UUID idempotency protection",
      "Store Credit Wallet & Ledger: issue credit on torn-QR returns and redeem in a 1-Step Exchange",
      "Branch-scoped EOD Cash Drawer Close and formula-safe CSV Cashflow Export",
    ],
    guardrail: "Zero Vault access, cannot edit published prices, cannot view cost margins, and cannot close another branch's drawer.",
  },
  {
    id: "branch_admin",
    label: "Branch Admin",
    route: "/admin",
    accent: "text-indigo",
    summary: "Branch-isolated manager with shared Vault access and owner-controlled permission toggles.",
    capabilities: [
      "Runs day-to-day floor operations for their assigned branch plus shared Document Vault folders",
      "Approve Prices (can_approve_prices): Owner can turn price-approval power ON or OFF per Admin with instant effect",
      "Update/Void Bills (can_update_bills): granular control over invoice edits and voids",
      "Manage Table Permissions (can_update_permissions): control salesperson product-table editing",
    ],
    guardrail: "Owner-Only Vault folders remain strictly invisible and blocked server-side. Cannot touch Owner-Only discount caps or staff PINs.",
  },
  {
    id: "owner",
    label: "Shop Owner",
    route: "/admin",
    accent: "text-madder-coral",
    summary: "Full multi-branch command center for approvals, private Vault documents, guardrails, and customization.",
    capabilities: [
      "Full Price Approval Queue + 1-click Approve Prices toggle switch for any Branch Admin",
      "Private Boutique Vault with nested folders, GST/vendor file uploads, and Owner-Only lock switches",
      "Billing guardrails, instant password-reset lockout, and complete staff audit trails",
      "Live Theme Palette, Typography & UI Density + QR Studio & QR Pool batch printing",
    ],
    guardrail: "Every approval, bulk price adjustment, Vault action, and password reset is logged to the tenant audit trail.",
  },
];

export const FAQS = [
  {
    q: "Do I need a barcode printer or special POS machine?",
    a: "No. Varnam runs on any Android phone, iPad, MacBook, or Windows counter PC. You can print QR sticker batches on regular A4 or thermal sticker sheets and scan tags using your phone camera or any standard USB scanner.",
  },
  {
    q: "Can I import my existing saree or kurti inventory from Excel?",
    a: "Yes. Export your sheet to CSV and use Varnam's built-in CSV mapper and validator. You can inspect pricing, categories, and quantities before importing—and before printing a single QR tag.",
  },
  {
    q: "Can salespersons add prices, and do customers see prices when scanning?",
    a: "Yes. Salespersons can enter and update selling prices (MRP) and even bulk-adjust prices with the (+ − × ÷) MRP Math Bar. Customers and salespersons always see the selling price on QR scans and product cards—cost/purchase price is never shown to them. Every fresh upload or price edit by a salesperson routes to Pending Approval until approved by the Owner or an Owner-authorized Admin before checkout.",
  },
  {
    q: "Where can I store GST certificates, supplier invoices, and important shop files?",
    a: "Inside the built-in Owner & Admin Document Vault (/admin/vault). Organize nested folders for GST filings, vendor bills, lease agreements, and festival price CSVs. Mark sensitive folders as Owner-Only so Branch Admins cannot see or open them. Files are stored privately on Cloudflare R2 and served only via 60-second signed downloads.",
  },
  {
    q: "Will my salespersons or cashiers see my purchase/cost prices?",
    a: "Never. Cost prices and margin fields are stripped on the server for non-owner roles before the response ever reaches the browser—while approved selling prices stay clearly visible for smooth floor service.",
  },
  {
    q: "What happens if a customer brings a garment back with a torn QR tag?",
    a: "Your Cash Manager looks up the original bill by customer phone number or invoice ID, marks the old tag as damaged, returns the garment to stock with a 'needs new QR' flag, and issues Store Credit to the customer's wallet in one flow.",
  },
  {
    q: "Can I restrict my branch manager from editing bills or giving big discounts?",
    a: "Yes. Each Branch Admin has independent owner-controlled switches for voiding/editing bills, approving prices, and managing product table access—plus a hard Owner PIN guardrail for discounts above your configured cap.",
  },
  {
    q: "How does billing and trial activation work?",
    a: "Submit the 60-second form on /start or message us on WhatsApp to book a guided demo and activate your trial. Monthly or annual plans are billed via UPI or card with zero lock-in.",
  },
];
