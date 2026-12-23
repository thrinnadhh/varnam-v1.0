export type PriceMathOperator = "+" | "-" | "*" | "/";
export type PriceRoundingMode = "nearest_1" | "ceil_10" | "ceil_50" | "exact_2";

export interface BulkPriceSpec {
  operator: PriceMathOperator;
  operand: number;
  rounding: PriceRoundingMode;
}

export interface BulkPriceResult {
  ok: boolean;
  value: number | null;
  error?: string;
}

export function validateBulkPriceSpec(spec: BulkPriceSpec): string | null {
  if (!Number.isFinite(spec.operand)) {
    return "Operand must be a valid finite number.";
  }
  if (spec.operator === "/") {
    if (spec.operand === 0) return "Division by zero is not allowed.";
    if (spec.operand < 0) return "Divisor must be greater than 0.";
  }
  if (spec.operator === "*" && spec.operand <= 0) {
    return "Multiplier must be greater than 0.";
  }
  if ((spec.operator === "+" || spec.operator === "-") && spec.operand < 0) {
    return "Operand cannot be negative.";
  }
  return null;
}

export function roundPrice(raw: number, mode: PriceRoundingMode): number {
  switch (mode) {
    case "nearest_1":
      return Math.round(raw);
    case "ceil_10":
      return Math.ceil(raw / 10) * 10;
    case "ceil_50":
      return Math.ceil(raw / 50) * 50;
    case "exact_2":
      return Math.round(raw * 100) / 100;
  }
}

export function applyBulkPriceMath(currentPrice: number, spec: BulkPriceSpec): BulkPriceResult {
  const specErr = validateBulkPriceSpec(spec);
  if (specErr) return { ok: false, value: null, error: specErr };
  if (!Number.isFinite(currentPrice) || currentPrice < 0) {
    return { ok: false, value: null, error: "Invalid current price." };
  }

  let raw = currentPrice;
  switch (spec.operator) {
    case "+":
      raw = currentPrice + spec.operand;
      break;
    case "-":
      raw = currentPrice - spec.operand;
      break;
    case "*":
      raw = currentPrice * spec.operand;
      break;
    case "/":
      raw = currentPrice / spec.operand;
      break;
  }

  if (!Number.isFinite(raw)) {
    return { ok: false, value: null, error: "Resulting price is not finite." };
  }

  const rounded = roundPrice(raw, spec.rounding);
  if (!Number.isFinite(rounded) || rounded <= 0) {
    return { ok: false, value: null, error: "Resulting price must be greater than ₹0." };
  }

  return { ok: true, value: rounded };
}
