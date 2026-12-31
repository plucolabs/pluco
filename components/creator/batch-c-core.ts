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
    // Dot-segment normalization can manufacture a protocol-relative
    // path from a same-site-looking input: "/..//evil.com" parses to
    // pathname "//evil.com", which a browser would follow off-site.
    // The NORMALIZED path must still start with exactly one slash.
    if (!url.pathname.startsWith("/") || url.pathname.startsWith("//")) return fallback;
    if (url.pathname.includes("\\")) return fallback;
    // Never bounce back into the sign-in surface itself (loop).
    if (url.pathname === "/connect" || url.pathname === "/connect/") return fallback;
    const result = url.pathname + url.search;
    // Re-parse the exact string we hand back: it must resolve to the
    // same origin and the same pathname (no second normalization hop).
    const reparsed = new URL(result, "https://pluco.invalid");
    if (reparsed.origin !== "https://pluco.invalid" || reparsed.pathname !== url.pathname) return fallback;
    return result;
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

/** Integer text normalized ("0100" = "100"); non-integers pass through trimmed. */
function normalizedInt(value: string): string {
  const text = value.trim();
  return /^\d+$/.test(text) ? BigInt(text).toString() : text;
}

/** Decimal text normalized ("0.0050" = ".005" = "0.005", "1." = "1"). */
function normalizedDecimal(value: string): string {
  const text = value.trim();
  const match = /^(\d*)(?:\.(\d*))?$/.exec(text);
  if (!match || (!match[1] && !match[2])) return text;
  const whole = (match[1] || "0").replace(/^0+(?=\d)/, "");
  const frac = (match[2] ?? "").replace(/0+$/, "");
  return frac ? whole + "." + frac : whole;
}

/**
 * Normalized fingerprint of a launch form; identical form = identical
 * print. Normalization is semantic, not just trim/case: reformatting a
 * number ("0100", "0.0050") or collapsing name whitespace must not
 * evade the duplicate-launch guard for the same collection.
 */
export function launchFingerprint(fields: {
  name: string; symbol: string; supply: string; price: string; perWallet: string;
  feeBps: string; treasury: string; royaltyReceiver: string; category: string;
}): string {
  return [
    fields.name.trim().replace(/\s+/g, " ").toLowerCase(),
    fields.symbol.trim().toUpperCase(),
    normalizedInt(fields.supply),
    normalizedDecimal(fields.price),
    normalizedInt(fields.perWallet),
    normalizedInt(fields.feeBps),
    fields.treasury.trim().toLowerCase(),
    fields.royaltyReceiver.trim().toLowerCase(),
    fields.category.trim().replace(/\s+/g, " ").toLowerCase(),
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

export function storeUnknownLock(lock: Omit<UnknownLock, "createdAt"> & { createdAt?: number }): void {
  const row: UnknownLock = { ...lock, createdAt: lock.createdAt ?? Date.now() };
  try {
    const all = parseUnknownLocks(window.localStorage.getItem(UNKNOWN_LOCK_KEY))
      .filter((existing) => !(existing.scope === lock.scope && existing.action === lock.action));
    all.push(row);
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

/** SHA-256 hex of bytes via WebCrypto (browser + Node + Workers). */
export async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", view as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * True only when the fetched artifact bytes hash to the pinned
 * SHA-256. A mismatch (or a malformed pin) must refuse the artifact:
 * the ABI/bytecode about to be signed against is not the shipped one.
 */
export async function verifySha256Pin(
  bytes: ArrayBuffer | Uint8Array,
  pin: string
): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(pin)) return false;
  try {
    return (await sha256Hex(bytes)) === pin;
  } catch {
    return false;
  }
}

/**
 * Why a paid mint must be blocked for its fee split, or null. feeBps is
 * a bigint end-to-end: a uint96 fee above 10000 (>100%) must never be
 * rounded through Number into a plausible-looking percent or a
 * negative "remaining" disclosure, and a positive fee to the zero
 * treasury burns that share of every mint.
 */
export function mintFeeBlockReason(
  feeBps: bigint | null,
  treasury: string | null
): string | null {
  if (feeBps === null) return null; // no fee interface: nothing to split
  if (feeBps < 0n || feeBps > 10_000n) {
    return "This collection reports a mint fee of " + feeBps.toString() +
      " bps, which is over 100% (10000 bps). The fee split cannot be shown honestly, so minting is blocked — nothing was sent.";
  }
  if (feeBps > 0n && (!treasury || /^0x0{40}$/i.test(treasury))) {
    return "This collection charges a mint fee of " + feeBps.toString() +
      " bps but its treasury is the zero address, so that share of every mint would be burned. Minting is blocked — nothing was sent.";
  }
  return null;
}

/**
 * Why a buy/accept must be blocked for its payment token, or null.
 * Only ETH (zero address) and Base USDC are known payment tokens; any
 * other token's symbol/decimals are unknown (symbol null), so its raw
 * amount cannot be presented as a price the user can verify. Showing
 * "1234567 (token 0xabc…)" and letting them sign anyway is not honest
 * consent — block and say so.
 */
export function unknownPaymentTokenReason(
  symbol: string | null | undefined,
  paymentToken?: string | null
): string | null {
  if (symbol) return null;
  return "This listing/offer is priced in an unknown payment token" +
    (paymentToken ? " (" + paymentToken + ")" : "") +
    ", not ETH or Base USDC. PLUCO cannot verify its symbol or decimals, so the exact price cannot be shown honestly. Blocked — nothing was sent.";
}

export type SaleMathLike = {
  feeWei: bigint;
  royaltyWei: bigint;
  sellerWei: bigint | null;
  wouldRevert: boolean;
};

/** Exact fee/royalty/net equality for post-approval re-reads. */
export function saleMathMatches(a: SaleMathLike, b: SaleMathLike): boolean {
  return a.feeWei === b.feeWei && a.royaltyWei === b.royaltyWei &&
    a.sellerWei === b.sellerWei && a.wouldRevert === b.wouldRevert;
}

/**
 * Why a reprice must be blocked from its FRESH fee/royalty math, or
 * null. Unknown math (null: fee or royalty read failed) blocks just
 * like a would-revert sale — a stale preview is not a check.
 */
export function repriceBlockReason(math: SaleMathLike | null): string | null {
  if (math === null) {
    return "The marketplace fee / creator royalty at the new price could not be re-read from Base, so whether a sale would settle is unknown. Reprice blocked — retry in a moment; nothing was sent.";
  }
  if (math.wouldRevert || math.sellerWei === null) {
    return "At this price a sale would revert: the creator royalty exceeds the price minus the marketplace fee. Raise the price or lower the royalty — nothing was sent.";
  }
  return null;
}
