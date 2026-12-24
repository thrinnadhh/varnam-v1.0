export interface CashInHandInput {
  openingFloat: number;
  cashCollected: number;
  cashIn: number;
  cashRefunds: number;
  cashOut: number;
  ownerDrops: number;
}

export interface CashInHandResult {
  openingFloat: number;
  cashCollected: number;
  cashIn: number;
  cashRefunds: number;
  cashOut: number;
  ownerDrops: number;
  totalInflows: number;
  totalOutflows: number;
  expectedCashInHand: number;
}

function round2(n: number): number {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

export function computeCashInHand(input: CashInHandInput): CashInHandResult {
  const openingFloat = round2(input.openingFloat);
  const cashCollected = round2(input.cashCollected);
  const cashIn = round2(input.cashIn);
  const cashRefunds = round2(input.cashRefunds);
  const cashOut = round2(input.cashOut);
  const ownerDrops = round2(input.ownerDrops);

  const totalInflows = round2(openingFloat + cashCollected + cashIn);
  const totalOutflows = round2(cashRefunds + cashOut + ownerDrops);
  const expectedCashInHand = round2(totalInflows - totalOutflows);

  return {
    openingFloat,
    cashCollected,
    cashIn,
    cashRefunds,
    cashOut,
    ownerDrops,
    totalInflows,
    totalOutflows,
    expectedCashInHand,
  };
}
