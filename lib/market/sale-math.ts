/**
 * Sale-proceeds math for the deployed V1 VectolithMarketplace.
 *
 * V1 caps the EIP-2981 royalty at the gross price (not at price - fee) and
 * then computes seller = price - royalty - fee with checked arithmetic.
 * When royalty > price - fee that subtraction underflows and buy() reverts,
 * so such a listing can never settle. The UI must show that honestly
 * instead of capping royalty at price - fee and inventing a 0 seller net.
 */

export type V1SaleBreakdown = {
  feeWei: bigint;
  /** Royalty after V1's gross-price cap: min(royaltyInfo amount, price). */
  royaltyWei: bigint;
  /** price - fee - royalty; null when that would underflow (buy reverts). */
  sellerWei: bigint | null;
  /** True when royalty > price - fee, i.e. a V1 buy would revert. */
  wouldRevert: boolean;
};

export function v1SaleBreakdown(
  priceWei: bigint,
  feeBps: bigint | number,
  royaltyWeiRaw: bigint
): V1SaleBreakdown {
  const feeWei = (priceWei * BigInt(feeBps)) / 10000n;
  const royaltyWei = royaltyWeiRaw > priceWei ? priceWei : royaltyWeiRaw < 0n ? 0n : royaltyWeiRaw;
  const wouldRevert = royaltyWei > priceWei - feeWei;
  return {
    feeWei,
    royaltyWei,
    sellerWei: wouldRevert ? null : priceWei - feeWei - royaltyWei,
    wouldRevert,
  };
}
