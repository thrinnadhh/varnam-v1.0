import type {
  BillingMode,
  DressItemStatus,
  InvoiceStatus,
  PaymentMethod,
  QrTagEventType,
  QrTagStatus,
  StaffRole,
} from "@/types/database";

export type VisualStatusKey =
  | "available"
  | "pending_unclip"
  | "sold_freed"
  | "deactivated"
  | "moved"
  | "picked"
  | "reserved"
  | "active"
  | "low_stock"
  | "completed";

export interface StatusStyle {
  label: string;
  badgeClass: string;
  dotClass: string;
  borderClass: string;
  edgeStroke: string;
  edgeDash?: string;
  edgeAnimated?: boolean;
}

export const STATUS_TOKENS: Record<VisualStatusKey, StatusStyle> = {
  available: {
    label: "Available",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
    dotClass: "bg-emerald-500",
    borderClass: "border-emerald-500",
    edgeStroke: "#10b981",
  },
  pending_unclip: {
    label: "Unclip Needed",
    badgeClass: "bg-amber-50 text-amber-900 border-amber-300",
    dotClass: "bg-amber-500",
    borderClass: "border-amber-500",
    edgeStroke: "#d97706",
    edgeDash: "6 4",
    edgeAnimated: true,
  },
  sold_freed: {
    label: "Tag Freed",
    badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
    dotClass: "bg-slate-400",
    borderClass: "border-slate-300",
    edgeStroke: "#94a3b8",
    edgeDash: "5 5",
  },
  deactivated: {
    label: "Deactivated",
    badgeClass: "bg-rose-50 text-rose-800 border-rose-200",
    dotClass: "bg-rose-500",
    borderClass: "border-rose-400",
    edgeStroke: "#e11d48",
    edgeDash: "2 4",
  },
  moved: {
    label: "Moved Group",
    badgeClass: "bg-sky-50 text-sky-800 border-sky-200",
    dotClass: "bg-sky-500",
    borderClass: "border-sky-300",
    edgeStroke: "#0284c7",
    edgeDash: "4 4",
  },
  picked: {
    label: "Picked",
    badgeClass: "bg-indigo-600 text-white border-indigo-600",
    dotClass: "bg-indigo-600",
    borderClass: "border-indigo-600 ring-2 ring-indigo-500/30",
    edgeStroke: "#4f46e5",
  },
  reserved: {
    label: "Reserved",
    badgeClass: "bg-violet-50 text-violet-800 border-violet-200",
    dotClass: "bg-violet-500",
    borderClass: "border-violet-400",
    edgeStroke: "#7c3aed",
  },
  active: {
    label: "Active",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
    dotClass: "bg-emerald-500",
    borderClass: "border-emerald-300",
    edgeStroke: "#10b981",
  },
  low_stock: {
    label: "Low Stock",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
    dotClass: "bg-amber-500",
    borderClass: "border-amber-300",
    edgeStroke: "#d97706",
  },
  completed: {
    label: "Completed",
    badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
    dotClass: "bg-slate-400",
    borderClass: "border-slate-300",
    edgeStroke: "#94a3b8",
  },
};

export function formatTagStatusLabel(status: QrTagStatus, pendingUnclip = false): string {
  if (pendingUnclip) return "Unclip Needed";
  switch (status) {
    case "available":
      return "Available";
    case "assigned":
      return "Assigned";
    case "lost":
      return "Lost";
    case "damaged":
      return "Damaged";
    case "retired":
      return "Retired";
    default:
      return "Unknown";
  }
}

export function formatItemStatusLabel(status: DressItemStatus, hasTag = false): string {
  switch (status) {
    case "available":
      return "Available";
    case "reserved":
      return "Reserved";
    case "sold":
      return hasTag ? "Sold · Unclip Needed" : "Sold · Tag Freed";
    case "damaged":
      return "Damaged";
    default:
      return "Unknown";
  }
}

export function formatInvoiceStatusLabel(status: InvoiceStatus): string {
  switch (status) {
    case "completed":
      return "Completed";
    case "partially_returned":
      return "Partially Returned";
    case "returned":
      return "Returned";
    case "voided":
      return "Voided";
    default:
      return "Unknown";
  }
}

export function formatEventTypeLabel(eventType: QrTagEventType | string): string {
  switch (eventType) {
    case "batch_created":
      return "Batch Created";
    case "assigned":
      return "Paired to Dress";
    case "replaced":
      return "Tag Replaced";
    case "unclipped_freed":
      return "Tag Freed";
    case "marked_lost":
      return "Marked Lost";
    case "marked_damaged":
      return "Marked Damaged";
    case "marked_retired":
      return "Marked Retired";
    case "sold":
      return "Sold at Counter";
    case "returned":
      return "Returned to Stock";
    case "moved_group":
      return "Moved Group";
    default:
      return "Updated";
  }
}

export function formatPaymentMethodLabel(method: PaymentMethod): string {
  switch (method) {
    case "cash":
      return "Cash";
    case "upi":
      return "UPI";
    case "card":
      return "Card";
    case "store_credit":
      return "Store Credit";
    default:
      return method;
  }
}

export function formatBillingModeLabel(mode: BillingMode): string {
  return mode === "tax_invoice" ? "GST Tax Invoice" : "Simple Receipt";
}

export function formatRoleLabel(role: StaffRole | "public" | "handover_locked" | "cashier"): string {
  switch (role) {
    case "owner":
      return "Owner";
    case "admin":
      return "Admin";
    case "billing_manager":
    case "cashier":
      return "Billing Manager";
    case "salesperson":
      return "Salesperson";
    case "handover_locked":
      return "Customer Handover";
    case "public":
      return "Public Visitor";
  }
}
