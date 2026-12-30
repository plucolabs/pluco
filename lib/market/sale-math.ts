/**
 * Sale-proceeds math, aware of which marketplace settles the sale.
 *
 * Unified marketplace (PLUCOMarketplace / PLUCOUSDCMarketplace): the fee
 * is reserved first and the EIP-2981 royalty is capped at price - fee,
 * so seller = price - fee - royalty can never underflow. There is no
 * would-revert case; a huge royalty simply takes everything after fee.
 *
 * Legacy V1 (VectolithMarketplace): royalty is capped at the gross price
 * and seller = price - royalty - fee uses checked arithmetic, so when
 * royalty > price - fee the subtraction underflows and buy() reverts.
 * Such a listing can never settle and the UI must say so.
 *
 * Callers must pass the version of the marketplace the listing/offer
 * actually settles on (listingMarketplace / chain config), not assume
 * V1. v1SaleBreakdown is kept for genuine V1 surfaces only.
 */

export type MarketplaceVersion = "v1" | "unified";

export type SaleBreakdown = {
  version: MarketplaceVersion;
  feeWei: bigint;
  /** Royalty after the version's cap (unified: price - fee; V1: price). */
  royaltyWei: bigint;
  /** price - fee - royalty; null only when a V1 buy would underflow. */
  sellerWei: bigint | null;
  /** True only for V1 when royalty > price - fee (buy reverts). */
  wouldRevert: boolean;
};

export type MarketplaceConfigLike = {
  marketplace?: string | null;
  legacyMarketplace?: string | null;
  unifiedMarketplace?: string | null;
  marketplaceOffersEnabled?: boolean;
};

/**
 * Which sale math a marketplace address settles with, from chain config.
 * The legacy address (when distinct from the current one) is always V1.
 * The current marketplace is unified only once the cutover is configured:
 * offers enabled (only the unified contract has them) or a distinct legacy
 * predecessor retained for old listings. Before cutover the deployed
 * current marketplace is V1, so its listings keep V1 math. A missing
 * address means "the current marketplace" (new listings/offers); an
 * address matching neither configured marketplace is unknown and stays
 * conservative V1, whose would-revert warning can only over-warn.
 */
export function marketplaceVersionFor(
  address: string | null | undefined,
  config: MarketplaceConfigLike
): MarketplaceVersion {
  const norm = (value?: string | null) => value?.trim().toLowerCase() || null;
  const current = norm(config.marketplace);
  const legacy = norm(config.legacyMarketplace);
  const unified = norm(config.unifiedMarketplace);
  const target = norm(address) ?? current;
  if (target && unified && target === unified) return "unified";
  if (target && legacy && target === legacy && target !== current) return "v1";
  if (target && current && target === current) {
    const cutover = config.marketplaceOffersEnabled === true || Boolean(legacy && legacy !== current);
    return cutover ? "unified" : "v1";
  }
  return "v1";
}

/** Backwards-compatible alias for V1 callers. */
export type V1SaleBreakdown = SaleBreakdown;

function clampNonNegative(value: bigint): bigint {
  return value < 0n ? 0n : value;
}

export function saleBreakdown(
  version: MarketplaceVersion,
  priceWei: bigint,
  feeBps: bigint | number,
  royaltyWeiRaw: bigint
): SaleBreakdown {
  const price = clampNonNegative(priceWei);
  const fee = clampNonNegative(BigInt(feeBps));
  const feeWei = (price * fee) / 10000n;
  const royaltyRaw = clampNonNegative(royaltyWeiRaw);

  if (version === "unified") {
    // Fee above 100% cannot settle on either contract; report the revert
    // honestly instead of inventing negative proceeds.
    if (feeWei > price) {
      return { version, feeWei, royaltyWei: 0n, sellerWei: null, wouldRevert: true };
    }
    const royaltyAvailable = price - feeWei;
    const royaltyWei = royaltyRaw > royaltyAvailable ? royaltyAvailable : royaltyRaw;
    return {
      version,
      feeWei,
      royaltyWei,
      sellerWei: royaltyAvailable - royaltyWei,
      wouldRevert: false,
    };
  }

  const royaltyWei = royaltyRaw > price ? price : royaltyRaw;
  const wouldRevert = royaltyWei > price - feeWei;
  return {
    version,
    feeWei,
    royaltyWei,
    sellerWei: wouldRevert ? null : price - feeWei - royaltyWei,
    wouldRevert,
  };
}

/** Unified-marketplace breakdown: royalty capped at price - fee. */
export function unifiedSaleBreakdown(
  priceWei: bigint,
  feeBps: bigint | number,
  royaltyWeiRaw: bigint
): SaleBreakdown {
  return saleBreakdown("unified", priceWei, feeBps, royaltyWeiRaw);
}

/** Legacy V1 breakdown only; unified listings must not use this. */
export function v1SaleBreakdown(
  priceWei: bigint,
  feeBps: bigint | number,
  royaltyWeiRaw: bigint
): V1SaleBreakdown {
  return saleBreakdown("v1", priceWei, feeBps, royaltyWeiRaw);
}
