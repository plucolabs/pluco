/**
 * Pure logic shared by the Batch C creator/account journeys.
 * No React, no chain calls: every function here is unit-tested directly.
 */

/** Validate a same-site return path. Anything else falls back. */
export function validatedNextPath(raw: string | null | undefined, fallback = "/"): string {
  if (!raw || typeof raw !== "string") return fallback;
  const value = raw.trim();
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  if (value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) return fallback;
  // Encoded separators must not smuggle an off-site or protocol-relative URL.
  const lower = value.toLowerCase();
  if (lower.includes("%2f") || lower.includes("%5c") || lower.includes("%00")) return fallback;
  if (value.length > 512) return fallback;
  try {
    const url = new URL(value, "https://pluco.invalid");
    if (url.origin !== "https://pluco.invalid") return fallback;
    // Never bounce back into the sign-in surface itself (loop).
    if (url.pathname === "/connect" || url.pathname === "/connect/") return fallback;
    return url.pathname + url.search;
  } catch {
    return fallback;
  }
}

export function nextFromSearch(search: string, fallback = "/"): string {
  try {
    return validatedNextPath(new URLSearchParams(search).get("next"), fallback);
  } catch {
    return fallback;
  }
}

/** Normalized fingerprint of a launch form; identical form = identical print. */
export function launchFingerprint(fields: {
  name: string; symbol: string; supply: string; price: string; perWallet: string;
  feeBps: string; treasury: string; royaltyReceiver: string; category: string;
}): string {
  return [
    fields.name.trim().toLowerCase(),
    fields.symbol.trim().toUpperCase(),
    fields.supply.trim(),
    fields.price.trim(),
    fields.perWallet.trim(),
    fields.feeBps.trim(),
    fields.treasury.trim().toLowerCase(),
    fields.royaltyReceiver.trim().toLowerCase(),
    fields.category.trim().toLowerCase(),
  ].join("|");
}

/** Outlier vs floor: >10x above or <1/10 below (floor must be positive). */
export function priceOutlier(
  priceWei: bigint | null,
  floorWei: bigint | null,
): "high" | "low" | null {
  if (priceWei === null || floorWei === null || priceWei <= 0n || floorWei <= 0n) return null;
  if (priceWei > floorWei * 10n) return "high";
  if (priceWei * 10n < floorWei) return "low";
  return null;
}

/** Human countdown to an expiry (unix seconds), from nowMs. */
export function expiryCountdown(expiresAtSec: bigint, nowMs: number): string {
  const diffSec = Number(expiresAtSec) - Math.floor(nowMs / 1000);
  if (!Number.isFinite(diffSec)) return "";
  if (diffSec <= 0) return "expired";
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) return `in ${days}d ${hours}h`;
  if (hours > 0) return `in ${hours}h ${mins}m`;
  if (mins > 0) return `in ${mins}m`;
  return "in under a minute";
}

/**
 * Offer-book pagination plan: page through ALL ids (newest pages first is
 * not required; completeness is), bounded so a huge book cannot hang the UI.
 * Returns offsets to read; `truncated` when the cap stops short of total.
 */
export function offerPageOffsets(total: bigint, pageSize = 50, maxPages = 20): { offsets: bigint[]; truncated: boolean } {
  if (total <= 0n) return { offsets: [], truncated: false };
  const size = BigInt(pageSize);
  const offsets: bigint[] = [];
  for (let offset = 0n; offset < total && offsets.length < maxPages; offset += size) {
    offsets.push(offset);
  }
  return { offsets, truncated: BigInt(offsets.length) * size < total };
}

export type UnknownLock = { hash: string; action: string; scope: string; createdAt: number };

export const UNKNOWN_LOCK_KEY = "pluco:unknown-outcome:v1";

export function parseUnknownLocks(raw: string | null): UnknownLock[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((row): row is UnknownLock => {
      if (!row || typeof row !== "object") return false;
      const r = row as Record<string, unknown>;
      return (
        typeof r.hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(r.hash) &&
        typeof r.action === "string" && r.action.length > 0 && r.action.length <= 80 &&
        typeof r.scope === "string" && r.scope.length <= 200 &&
        typeof r.createdAt === "number" && Number.isFinite(r.createdAt) && r.createdAt > 0
      );
    });
  } catch {
    return [];
  }
}

export function loadUnknownLocks(scope: string): UnknownLock[] {
  try {
    return parseUnknownLocks(window.localStorage.getItem(UNKNOWN_LOCK_KEY))
      .filter((row) => row.scope === scope);
  } catch {
    return [];
  }
}

export function storeUnknownLock(lock: UnknownLock): void {
  try {
    const all = parseUnknownLocks(window.localStorage.getItem(UNKNOWN_LOCK_KEY))
      .filter((row) => !(row.scope === lock.scope && row.action === lock.action));
    all.push(lock);
    window.localStorage.setItem(UNKNOWN_LOCK_KEY, JSON.stringify(all.slice(-20)));
  } catch { /* in-page lock still guards this session */ }
}

export function clearUnknownLock(scope: string, action?: string): void {
  try {
    const all = parseUnknownLocks(window.localStorage.getItem(UNKNOWN_LOCK_KEY))
      .filter((row) => !(row.scope === scope && (action === undefined || row.action === action)));
    if (all.length) window.localStorage.setItem(UNKNOWN_LOCK_KEY, JSON.stringify(all));
    else window.localStorage.removeItem(UNKNOWN_LOCK_KEY);
  } catch { /* ignore */ }
}

export type CollectionProbes = {
  /** null = read failed (unknown), never treat as absent. */
  saleOpen: boolean | null;
  mintPrice: boolean | null;
  totalMinted: boolean | null;
  totalSupply: boolean | null;
  maxSupplyConst: boolean | null;
  proceedsBalance: boolean | null;
  feeBps: boolean | null;
};

export type CollectionKind = "originals" | "originals-v2" | "pluco-collection" | "unknown";

export type CollectionCapabilities = {
  kind: CollectionKind;
  /** Public paid mint(string) with saleOpen gating. */
  paidMint: boolean;
  /** ownerMint(address,string) creator reserve. */
  ownerReserve: boolean;
  /** PLUCOCollection owner-only mint(string). */
  ownerOnlyMint: boolean;
  saleToggle: boolean;
  royaltyEditable: boolean;
  /** How primary proceeds leave the contract. */
  withdraw: "address" | "proceeds" | "none" | "unknown";
  label: string;
};

/**
 * Classify a collection from read-only probes. PLUCOCollection has no
 * saleOpen/mintPrice/totalMinted (owner-only mint, fixed royalty, no
 * withdraw); VectolithOriginalsV2 adds proceedsBalance + credits and
 * withdraw()/withdrawProceeds(address); V1 Originals withdraws via
 * withdraw(address). Unknown probes stay "unknown" — controls must be
 * labelled unverified, not assumed compatible.
 */
export function classifyCollection(p: CollectionProbes): CollectionCapabilities {
  const known = (v: boolean | null) => v !== null;
  if (p.saleOpen === true && p.mintPrice === true && p.totalMinted === true) {
    if (p.proceedsBalance === true) {
      return { kind: "originals-v2", paidMint: true, ownerReserve: true, ownerOnlyMint: false, saleToggle: true, royaltyEditable: true, withdraw: "proceeds", label: "VectolithOriginalsV2 (proceeds + credits withdraw)" };
    }
    if (p.proceedsBalance === false) {
      return { kind: "originals", paidMint: true, ownerReserve: true, ownerOnlyMint: false, saleToggle: true, royaltyEditable: true, withdraw: "address", label: "VectolithOriginals (withdraw to address)" };
    }
    return { kind: "unknown", paidMint: true, ownerReserve: true, ownerOnlyMint: false, saleToggle: true, royaltyEditable: true, withdraw: "unknown", label: "Originals-style collection (withdraw variant unverified)" };
  }
  if (p.saleOpen === false && p.mintPrice === false && p.totalMinted === false &&
      (p.totalSupply === true || p.maxSupplyConst === true)) {
    return { kind: "pluco-collection", paidMint: false, ownerReserve: false, ownerOnlyMint: true, saleToggle: false, royaltyEditable: false, withdraw: "none", label: "PLUCOCollection (owner-only mint, fixed royalty, no proceeds withdraw)" };
  }
  void known;
  return { kind: "unknown", paidMint: false, ownerReserve: false, ownerOnlyMint: false, saleToggle: false, royaltyEditable: false, withdraw: "unknown", label: "Collection interface unverified" };
}

/** Exact tokenURI already present in a scanned URI list (trimmed compare). */
export function uriAlreadyMinted(uri: string, existing: Iterable<string>): boolean {
  const target = uri.trim();
  if (!target) return false;
  for (const row of existing) if (row.trim() === target) return true;
  return false;
}

export const PROCEEDS_CREDIT_NOTE =
  "When this sells, your net proceeds are not sent straight to your wallet: the marketplace credits them to your wallet address on the marketplace contract, and you withdraw them with the Withdraw button (Studio → Marketplace proceeds, or the item page). The creator royalty is likewise credited to the royalty receiver address, which withdraws it the same way — check that address can withdraw.";
