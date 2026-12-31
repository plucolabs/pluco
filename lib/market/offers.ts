import type { Offer } from "./types";

/**
 * A browser-local offer. Until the V2 offer book is deployed there is no
 * onchain bid ledger, so offers made in the interface live in this browser,
 * tied to the wallet that made them.
 */
export type LocalOffer = {
  id: string;
  /** Empty string means a collection-wide offer. */
  itemId: string;
  collectionKey: string;
  collectionName: string;
  tokenId: number | null;
  priceEth: number;
  /** Exact offer amount in wei (decimal string); priceEth is display only. */
  priceWei: string;
  from: string;
  /** Unix seconds. */
  at: number;
  /** Unix seconds; null = no expiry recorded (legacy rows). */
  expiresAt: number | null;
};

/** Storage key. The v2 name leaves the old un-attributed list alone. */
export const OFFERS_STORAGE_KEY = "pluco.offers.v2";

export const MAX_LOCAL_OFFERS = 200;
export const MAX_OFFER_ETH = 1_000_000;

/** The tiny slice of Web Storage the offer book needs. */
export type OfferStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

const WEI_PER_ETH = 10n ** 18n;

function cleanEth(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value <= 0 || value > MAX_OFFER_ETH) return null;
  // Never round to 4dp: a small real offer must not collapse to 0.
  return value;
}

/** Exact wei for a stored row: prefer priceWei, else derive from priceEth. */
function cleanWei(value: unknown, priceEth: number): string | null {
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const wei = BigInt(value);
    if (wei > 0n && wei <= BigInt(MAX_OFFER_ETH) * WEI_PER_ETH) return wei.toString();
    return null;
  }
  // Legacy rows only had a float; convert via its decimal string so
  // 0.00001 ETH stays 10000000000000 wei instead of rounding to zero.
  const text = String(priceEth);
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const [whole, frac = ""] = text.split(".");
  const wei = BigInt(whole) * WEI_PER_ETH + BigInt((frac + "0".repeat(18)).slice(0, 18) || "0");
  return wei > 0n ? wei.toString() : null;
}

/** Parse a stored offer list, dropping every row that is not well formed. */
export function parseOffers(raw: string | null | undefined): LocalOffer[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const offers: LocalOffer[] = [];
  for (const row of parsed) {
    if (!row || typeof row !== "object") continue;
    const value = row as Record<string, unknown>;
    const priceEth = cleanEth(value.priceEth);
    const priceWei = priceEth === null ? null : cleanWei(value.priceWei, priceEth);
    if (
      typeof value.id !== "string" ||
      !value.id ||
      typeof value.itemId !== "string" ||
      typeof value.collectionKey !== "string" ||
      !value.collectionKey ||
      typeof value.collectionName !== "string" ||
      typeof value.from !== "string" ||
      !value.from ||
      priceEth === null ||
      priceWei === null
    ) {
      continue;
    }
    const tokenId =
      typeof value.tokenId === "number" && Number.isInteger(value.tokenId) && value.tokenId >= 0
        ? value.tokenId
        : null;
    const at = typeof value.at === "number" && Number.isFinite(value.at) ? value.at : 0;
    const expiresAt =
      typeof value.expiresAt === "number" && Number.isFinite(value.expiresAt) && value.expiresAt > 0
        ? Math.floor(value.expiresAt)
        : null;
    // Expired local offers are not live bids; drop them on read.
    if (expiresAt !== null && expiresAt <= Math.floor(Date.now() / 1000)) continue;
    offers.push({
      id: value.id,
      itemId: value.itemId,
      collectionKey: value.collectionKey,
      collectionName: value.collectionName,
      tokenId,
      priceEth,
      priceWei: priceWei as string,
      from: value.from,
      at,
      expiresAt,
    });
  }
  return offers.slice(-MAX_LOCAL_OFFERS);
}

export function loadOffers(storage: OfferStorage | null | undefined): LocalOffer[] {
  if (!storage) return [];
  try {
    return parseOffers(storage.getItem(OFFERS_STORAGE_KEY));
  } catch {
    return [];
  }
}

function saveOffers(storage: OfferStorage, offers: LocalOffer[]): void {
  try {
    storage.setItem(OFFERS_STORAGE_KEY, JSON.stringify(offers.slice(-MAX_LOCAL_OFFERS)));
  } catch {
    // Storage can be full or disabled; the caller still gets the new list.
  }
}

export type NewOffer = {
  itemId?: string;
  collectionKey: string;
  collectionName: string;
  tokenId?: number | null;
  priceEth: number;
  /** Exact wei; derived from priceEth when omitted. */
  priceWei?: string;
  from: string;
  at?: number;
  /** Unix seconds. Defaults to 7 days from `at`, matching the onchain book. */
  expiresAt?: number | null;
};

export const LOCAL_OFFER_TTL_SECONDS = 7 * 24 * 60 * 60;

/** An existing live offer by the same wallet on the same item/collection. */
export function duplicateOffer(
  offers: LocalOffer[],
  input: { itemId?: string; collectionKey: string; from: string }
): LocalOffer | null {
  const itemId = (input.itemId ?? "").trim();
  return (
    offers.find(
      (offer) =>
        offer.from.toLowerCase() === input.from.trim().toLowerCase() &&
        offer.itemId === itemId &&
        offer.collectionKey === input.collectionKey
    ) ?? null
  );
}

/**
 * Record an offer, replacing an earlier offer by the same wallet on the same
 * item or collection. Returns the full list, or null when the input is invalid.
 */
export function addOffer(storage: OfferStorage | null | undefined, input: NewOffer): LocalOffer[] | null {
  const priceEth = cleanEth(input.priceEth);
  const from = input.from.trim();
  if (priceEth === null || !from || !input.collectionKey) return null;
  const priceWei = cleanWei(input.priceWei, priceEth);
  if (priceWei === null) return null;
  const itemId = (input.itemId ?? "").trim();
  const at = Number.isFinite(input.at) ? Math.floor(input.at as number) : Math.floor(Date.now() / 1000);
  const offers = loadOffers(storage);
  const prior = offers.find(
    (offer) =>
      offer.from.toLowerCase() === from.toLowerCase() && offer.itemId === itemId && offer.collectionKey === input.collectionKey
  );
  const next = offers.filter(
    (offer) =>
      !(offer.from.toLowerCase() === from.toLowerCase() && offer.itemId === itemId && offer.collectionKey === input.collectionKey)
  );
  next.push({
    id: "local-" + itemId + "-" + from.toLowerCase() + "-" + at,
    itemId,
    collectionKey: input.collectionKey,
    collectionName: input.collectionName,
    tokenId: itemId && typeof input.tokenId === "number" ? input.tokenId : null,
    priceEth,
    priceWei,
    from: prior ? prior.from : from,
    at,
    expiresAt:
      input.expiresAt === null
        ? null
        : typeof input.expiresAt === "number" && Number.isFinite(input.expiresAt)
          ? Math.floor(input.expiresAt)
          : Math.floor(Date.now() / 1000) + LOCAL_OFFER_TTL_SECONDS,
  });
  const trimmed = next.slice(-MAX_LOCAL_OFFERS);
  if (storage) saveOffers(storage, trimmed);
  return trimmed;
}

/** Offers that count towards an item: its own bids plus collection-wide bids. */
export function offersForItem(offers: LocalOffer[], itemId: string, collectionKey: string): LocalOffer[] {
  return offers.filter(
    (offer) => offer.itemId === itemId || (offer.itemId === "" && offer.collectionKey === collectionKey)
  );
}

export function bestOffer(offers: LocalOffer[]): LocalOffer | null {
  if (!offers.length) return null;
  return offers.reduce((best, offer) =>
    BigInt(offer.priceWei) > BigInt(best.priceWei) ? offer : best
  );
}

export function offersBy(offers: LocalOffer[], from: string): LocalOffer[] {
  const address = from.toLowerCase();
  return offers.filter((offer) => offer.from.toLowerCase() === address);
}

/** Present a local offer in the same shape as the catalog's offers. */
export function asMarketOffer(offer: LocalOffer): Offer {
  return {
    id: offer.id,
    itemId: offer.itemId,
    collectionKey: offer.collectionKey,
    collectionName: offer.collectionName,
    tokenId: offer.tokenId,
    priceEth: offer.priceEth,
    from: offer.from,
    at: offer.at,
    expiresAt: offer.expiresAt,
    source: "local",
  };
}

/**
 * Best offer per payment currency. ETH and USDC offers cannot be ranked
 * against each other without a price feed, so they are never collapsed
 * into one "best" by sorting USDC (priceEth null) below every ETH bid.
 * Unknown-token offers are reported separately, never priced as ETH.
 */
export function bestOffersByCurrency<
  T extends Pick<Offer, "priceEth" | "amount" | "paymentSymbol">,
>(offers: readonly T[]): { eth: T | null; usdc: T | null; other: T | null } {
  let eth: T | null = null;
  let usdc: T | null = null;
  let other: T | null = null;
  for (const offer of offers) {
    if (offer.priceEth !== null && Number.isFinite(offer.priceEth)) {
      if (!eth || (offer.priceEth as number) > (eth.priceEth as number)) eth = offer;
    } else if (offer.amount && /^\d+$/.test(offer.amount)) {
      if (offer.paymentSymbol === "USDC") {
        if (!usdc || BigInt(offer.amount) > BigInt(usdc.amount as string)) usdc = offer;
      } else if (!other || BigInt(offer.amount) > BigInt(other.amount as string)) {
        other = offer;
      }
    }
  }
  return { eth, usdc, other };
}

/** Display order: ETH bids best-first, then USDC best-first, then other
 *  tokens. Currencies are grouped, never ranked against each other. */
export function sortOffersForDisplay<
  T extends Pick<Offer, "priceEth" | "amount" | "paymentSymbol">,
>(offers: readonly T[]): T[] {
  const rank = (offer: T) =>
    offer.priceEth !== null && Number.isFinite(offer.priceEth) ? 0
    : offer.paymentSymbol === "USDC" ? 1 : 2;
  return [...offers].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    if (rank(a) === 0) return (b.priceEth as number) - (a.priceEth as number);
    const aAmount = a.amount && /^\d+$/.test(a.amount) ? BigInt(a.amount) : 0n;
    const bAmount = b.amount && /^\d+$/.test(b.amount) ? BigInt(b.amount) : 0n;
    return bAmount > aAmount ? 1 : bAmount < aAmount ? -1 : 0;
  });
}
