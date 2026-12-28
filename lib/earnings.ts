/**
 * Sale-proceeds split for creator-facing estimates. Mirrors the deployed
 * marketplace math (lib/market/sale-math.ts) in ETH floats for display:
 * marketplace fee and EIP-2981 royalty come out of the sale price; the
 * seller keeps the rest. Inputs are validated so the UI never shows a
 * negative or invented split.
 */

export type SaleSplit = {
  priceEth: number;
  feeEth: number;
  royaltyEth: number;
  sellerEth: number;
};

export function saleSplit(
  priceEth: number,
  royaltyPercent: number,
  feePercent: number
): SaleSplit | null {
  if (!Number.isFinite(priceEth) || priceEth <= 0) return null;
  if (!Number.isFinite(royaltyPercent) || royaltyPercent < 0 || royaltyPercent > 20) return null;
  if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent > 5) return null;
  const feeEth = (priceEth * feePercent) / 100;
  const royaltyEth = (priceEth * royaltyPercent) / 100;
  const sellerEth = priceEth - feeEth - royaltyEth;
  if (sellerEth < 0) return null;
  return { priceEth, feeEth, royaltyEth, sellerEth };
}

/** Totals across N identical sales; null when the single-sale split is invalid. */
export function saleSplitTotals(
  priceEth: number,
  royaltyPercent: number,
  feePercent: number,
  sales: number
): SaleSplit | null {
  if (!Number.isInteger(sales) || sales < 1 || sales > 100_000) return null;
  const one = saleSplit(priceEth, royaltyPercent, feePercent);
  if (!one) return null;
  return {
    priceEth: one.priceEth * sales,
    feeEth: one.feeEth * sales,
    royaltyEth: one.royaltyEth * sales,
    sellerEth: one.sellerEth * sales,
  };
}
