export type DepartmentColorToken = "indigo" | "gold" | "emerald" | "coral" | "sand";

export const DEPARTMENT_COLOR_STYLES: Record<
  DepartmentColorToken,
  { label: string; badge: string; dot: string; border: string }
> = {
  indigo: {
    label: "Indigo",
    badge: "bg-[#1B2A4A]/10 text-[#1B2A4A]",
    dot: "bg-[#1B2A4A]",
    border: "border-[#1B2A4A]/20",
  },
  gold: {
    label: "Saffron Gold",
    badge: "bg-[#F6EAD2] text-[#8F6412]",
    dot: "bg-[#C8922A]",
    border: "border-[#C8922A]/35",
  },
  emerald: {
    label: "Silk Emerald",
    badge: "bg-[#E6F2EE] text-[#1F6E58]",
    dot: "bg-[#1F6E58]",
    border: "border-[#1F6E58]/30",
  },
  coral: {
    label: "Madder Coral",
    badge: "bg-[#FBEAE6] text-[#C84B31]",
    dot: "bg-[#C84B31]",
    border: "border-[#C84B31]/30",
  },
  sand: {
    label: "Warm Sand",
    badge: "bg-[#F3ECE1] text-[#5C554E]",
    dot: "bg-[#8C7B65]",
    border: "border-[#E4D7C5]",
  },
};

export const STARTER_DEPARTMENTS: Array<{
  name: string;
  description: string;
  color_token: DepartmentColorToken;
}> = [
  { name: "Sales Floor", description: "Saree draping, customer styling & QR intake", color_token: "gold" },
  { name: "Cash & Billing", description: "Counter checkout, returns, exchanges & EOD close", color_token: "emerald" },
  { name: "Store Administration", description: "Approvals, pricing, coupons & branch operations", color_token: "indigo" },
  { name: "Cleaning & Housekeeping", description: "Floor upkeep, display hygiene & opening prep", color_token: "sand" },
  { name: "Tailoring & Alterations", description: "Blouse stitching, falls, pico & bridal fittings", color_token: "coral" },
  { name: "Stock & Godown", description: "Unpacking, steaming, storage racks & inventory", color_token: "indigo" },
];

export const DEPARTMENT_QUICK_CHIPS = [
  "Sales Floor",
  "Cash & Billing",
  "Store Admin",
  "Cleaning & Housekeeping",
  "Tailoring & Alterations",
  "Stock & Godown",
  "Security",
];

export const ROSTER_ROLE_CHIPS = [
  "Cleaning Staff",
  "Tailor / Master",
  "Helper",
  "Security",
  "Delivery / Runner",
  "Other",
];

export function normalizeIndianPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 0) return null;
  const trimmed = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  return /^[6-9]\d{9}$/.test(trimmed) ? trimmed : null;
}
