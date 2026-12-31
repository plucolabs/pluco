/**
 * Pure trader-safety logic shared by the LI.FI swap panel, the legacy
 * device wallet and portfolio valuation. Dependency-free so it is
 * unit-tested directly; every signing decision point routes through
 * these checks instead of re-deriving them inline.
 */

import { EVM_CHAIN_IDS, evmChainById } from "../chains.ts";

/**
 * LI.FI contracts, per chain. Every supported EVM chain carries its own
 * verified set from the live https://li.quest/v1/chains response (read
 * 2026-12-30): diamondAddress, permit2 and permit2Proxy. The allowlist is
 * per chain — a quote whose transaction destination is not that chain's
 * diamond, or whose approval spender is not one of that chain's three
 * contracts, is rejected outright. Arbitrary calldata to an unknown router
 * is never trusted, disclosed-and-signed, or approved. If LI.FI ever routes
 * through another contract, it must be added to lib/chains.ts explicitly
 * with the li.quest evidence, not waved through at runtime.
 */
export const LIFI_DIAMOND_BASE = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
export const LIFI_PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
export const LIFI_PERMIT2_PROXY_BASE = "0x8eEd5E28216C0Bc6F817df40Ae6CA11C2294CC1c";
export const LIFI_ROUTER_ALLOWLIST: ReadonlySet<string> = new Set([
  LIFI_DIAMOND_BASE.toLowerCase(),
]);
export const LIFI_SPENDER_ALLOWLIST: ReadonlySet<string> = new Set([
  LIFI_DIAMOND_BASE.toLowerCase(),
  LIFI_PERMIT2.toLowerCase(),
  LIFI_PERMIT2_PROXY_BASE.toLowerCase(),
]);

/** EVM chains with a verified per-chain LI.FI contract set in lib/chains.ts. */
export const LIFI_EVM_CHAIN_IDS: ReadonlySet<number> = new Set(EVM_CHAIN_IDS);

function lower(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function chainLifiSets(chainId: number | null | undefined): { routers: Set<string>; spenders: Set<string> } | null {
  if (typeof chainId !== "number" || !LIFI_EVM_CHAIN_IDS.has(chainId)) return null;
  const chain = evmChainById(chainId);
  if (!chain) return null;
  const diamond = lower(chain.lifi.diamond);
  const permit2 = lower(chain.lifi.permit2);
  const proxy = lower(chain.lifi.permit2Proxy);
  return {
    routers: new Set([diamond]),
    spenders: new Set([diamond, permit2, proxy]),
  };
}

/** True only for Base's verified LI.FI diamond — the legacy Base swap destination. */
export function isAllowlistedLifiRouter(address: string | null | undefined): boolean {
  return LIFI_ROUTER_ALLOWLIST.has(lower(address));
}

/** True only for Base's diamond / Permit2 / Permit2Proxy — the legacy spenders. */
export function isAllowlistedLifiSpender(address: string | null | undefined): boolean {
  return LIFI_SPENDER_ALLOWLIST.has(lower(address));
}

/** Chain-aware router allowlist: the router must be that chain's verified LI.FI diamond. */
export function isAllowlistedLifiRouterOnChain(chainId: number | null | undefined, address: string | null | undefined): boolean {
  const sets = chainLifiSets(chainId);
  return sets !== null && sets.routers.has(lower(address));
}

/** Chain-aware spender allowlist: one of that chain's verified diamond / Permit2 / Permit2Proxy. */
export function isAllowlistedLifiSpenderOnChain(chainId: number | null | undefined, address: string | null | undefined): boolean {
  const sets = chainLifiSets(chainId);
  return sets !== null && sets.spenders.has(lower(address));
}

/**
 * A LI.FI quote action is bound to the signer only when BOTH
 * action.fromAddress and action.toAddress are present and exactly the
 * expected addresses (case-insensitive). For an EVM-source swap both
 * must be the connected account — the output must land back in the same
 * wallet, never a third party the quote chose. For a Bitcoin-source
 * quote, from is the BTC address and to is the EVM account. A missing
 * address is a mismatch, not a pass.
 */
export function lifiActionAddressesBound(
  action: { fromAddress?: string | null; toAddress?: string | null } | null | undefined,
  expectedFromAddress: string | null | undefined,
  expectedToAddress: string | null | undefined,
): boolean {
  if (!action || !expectedFromAddress || !expectedToAddress) return false;
  return (
    lower(action.fromAddress) === lower(expectedFromAddress) &&
    lower(action.toAddress) === lower(expectedToAddress)
  );
}

/**
 * A token is verified only when a source explicitly said so. Missing,
 * unknown or any other status is unverified and needs acknowledgement;
 * "not flagged" is never treated as verified.
 */
export function isExplicitlyVerified(status: string | null | undefined): boolean {
  return status === "verified";
}

export type QuoteSnapshot = {
  account: string | null;
  fromAddress: string;
  toAddress: string;
  /** Raw input amount, decimal string of smallest units. */
  rawAmount: string;
  slippageBps: number;
  /** Unverified-token acknowledgement captured when the quote was taken. */
  acknowledgeUnverified: boolean;
  /** Chain the input token lives on (EVM chain id or the Bitcoin LI.FI id). */
  fromChainId?: number;
  /** Chain the output token lands on. */
  toChainId?: number;
  /** LI.FI integrator-fee gate state the quote was priced/disclosed with. */
  lifiFeeEnabled?: boolean;
};

/** Exact snapshot equality (addresses/account case-insensitive, chains when present). */
export function quoteSnapshotMatches(a: QuoteSnapshot, b: QuoteSnapshot): boolean {
  return (
    lower(a.account) === lower(b.account) &&
    lower(a.fromAddress) === lower(b.fromAddress) &&
    lower(a.toAddress) === lower(b.toAddress) &&
    a.rawAmount === b.rawAmount &&
    a.slippageBps === b.slippageBps &&
    a.acknowledgeUnverified === b.acknowledgeUnverified &&
    (a.fromChainId === undefined || b.fromChainId === undefined || a.fromChainId === b.fromChainId) &&
    (a.toChainId === undefined || b.toChainId === undefined || a.toChainId === b.toChainId) &&
    // Fee gate: when either side recorded it, both must agree — a quote
    // priced/disclosed with the PLUCO fee on must never sign as fee-off
    // (or vice versa) after a config reload flips the gate.
    (a.lifiFeeEnabled === undefined && b.lifiFeeEnabled === undefined
      ? true
      : a.lifiFeeEnabled === b.lifiFeeEnabled)
  );
}

export type QuoteTerms = {
  router: string;
  spender: string | null;
  toAmount: bigint;
  toAmountMin: bigint;
};

/**
 * A silently refreshed quote is materially worse when the router or
 * spender changed, or the expected/minimum output dropped at all.
 * Such a quote must never replace the reviewed one without a fresh
 * review flag.
 */
export function materiallyWorseQuote(previous: QuoteTerms, next: QuoteTerms): boolean {
  return (
    lower(previous.router) !== lower(next.router) ||
    lower(previous.spender) !== lower(next.spender) ||
    next.toAmount < previous.toAmount ||
    next.toAmountMin < previous.toAmountMin
  );
}

export type ImpactGate = {
  /** Loss versus reference value, percent. Null when no reference. */
  impactPct: number | null;
  level: "ok" | "warn" | "confirm" | "no-reference";
};

export const PRICE_IMPACT_CONFIRM_PCT = 5;
export const PRICE_IMPACT_WARN_PCT = 3;

/**
 * Price-impact / deviation gate versus a reference valuation of the
 * input and output. Above 5% loss requires a separate confirmation;
 * with no usable reference the caller must warn (illiquid/discovered
 * tokens) and require that same separate confirmation.
 *
 * When outMinUsd (the reference value of estimate.toAmountMin, the
 * worst case the signer actually guarantees) is supplied, the gate is
 * evaluated on that minimum, not the expected output: a quote whose
 * expected output looks fine but whose minimum is a >5% loss still
 * requires the separate confirmation.
 */
export function priceImpactGate(
  inUsd: number | null | undefined,
  outUsd: number | null | undefined,
  outMinUsd?: number | null | undefined
): ImpactGate {
  const effectiveOutUsd =
    outMinUsd === undefined ? outUsd : outMinUsd;
  if (
    inUsd === null || inUsd === undefined || effectiveOutUsd === null || effectiveOutUsd === undefined ||
    !Number.isFinite(inUsd) || !Number.isFinite(effectiveOutUsd) || inUsd <= 0 || effectiveOutUsd < 0
  ) {
    return { impactPct: null, level: "no-reference" };
  }
  const impactPct = (1 - effectiveOutUsd / inUsd) * 100;
  if (impactPct > PRICE_IMPACT_CONFIRM_PCT) return { impactPct, level: "confirm" };
  if (impactPct > PRICE_IMPACT_WARN_PCT) return { impactPct, level: "warn" };
  return { impactPct, level: "ok" };
}

/** Round-trip deviation (legacy swap): value back versus value in. */
export function deviationGate(amountIn: bigint, valueBack: bigint | null): ImpactGate {
  if (amountIn <= 0n || valueBack === null || valueBack < 0n) {
    return { impactPct: null, level: "no-reference" };
  }
  const lossBps = ((amountIn - valueBack) * 10_000n) / amountIn;
  const impactPct = Number(lossBps) / 100;
  if (impactPct > PRICE_IMPACT_CONFIRM_PCT) return { impactPct, level: "confirm" };
  if (impactPct > PRICE_IMPACT_WARN_PCT) return { impactPct, level: "warn" };
  return { impactPct, level: "ok" };
}

export type RankableToken = { symbol: string; name: string; address: string };

/**
 * Picker ranking: exact contract address first, then exact symbol,
 * symbol prefix, exact name, then substring matches. A scam token
 * reusing a symbol can never outrank the exact symbol/address match.
 */
export function rankTokenMatches<T extends RankableToken>(tokens: T[], query: string): T[] {
  const term = query.trim().toLowerCase();
  if (!term) return [...tokens];
  const score = (token: T): number | null => {
    const symbol = token.symbol.toLowerCase();
    const name = token.name.toLowerCase();
    const address = token.address.toLowerCase();
    if (address === term) return 0;
    if (symbol === term) return 1;
    if (symbol.startsWith(term)) return 2;
    if (name === term) return 3;
    if (name.startsWith(term)) return 4;
    if (symbol.includes(term)) return 5;
    if (name.includes(term)) return 6;
    if (address.includes(term)) return 7;
    return null;
  };
  return tokens
    .map((token, index) => ({ token, index, rank: score(token) }))
    .filter((row): row is { token: T; index: number; rank: number } => row.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((row) => row.token);
}

export function sanitizeTokenText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .trim();
}

export const MAX_TOKEN_NAME_LENGTH = 64;
export const MAX_TOKEN_SYMBOL_LENGTH = 24;

export function truncateDecimal(value: string, precision = 6): string {
  const trimmed = value.trim().replace(/,/g, "");
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) return value;
  const [, sign, whole, fraction = ""] = match;
  const cut = fraction.slice(0, Math.max(0, precision)).replace(/0+$/, "");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return sign + grouped + (cut ? "." + cut : "");
}

/** Known burn sinks: sending here destroys the asset. */
export const BURN_ADDRESSES: ReadonlySet<string> = new Set([
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dead",
  "0xdead000000000000000042069420694206942069",
]);

export type RecipientWarning = "burn" | "known-contract" | "self" | null;

export function recipientWarning(
  recipient: string,
  options: { self?: string | null; knownContracts?: Iterable<string> } = {}
): RecipientWarning {
  const target = lower(recipient);
  if (!target) return null;
  if (BURN_ADDRESSES.has(target)) return "burn";
  if (options.self && lower(options.self) === target) return "self";
  if (options.knownContracts) {
    for (const known of options.knownContracts) {
      if (lower(known) === target) return "known-contract";
    }
  }
  return null;
}

/** Tether on Base: approve() reverts when changing a non-zero allowance. */
export const USDT_BASE = "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2";

/** Tether-family tokens that require resetting a non-zero allowance to zero first, keyed by chain + address. */
const ZERO_FIRST_TOKENS: ReadonlySet<string> = new Set([
  (8453 + ":" + USDT_BASE).toLowerCase(),
  (1 + ":" + "0xdAC17F958D2ee523a2206206994597C13D831ec7").toLowerCase(),
  (42161 + ":" + "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9").toLowerCase(),
  (10 + ":" + "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58").toLowerCase(),
  (137 + ":" + "0xc2132D05D31c914a87C6611C10748AEb04B58e8F").toLowerCase(),
  (56 + ":" + "0x55d398326f99059fF775485246999027B3197955").toLowerCase(),
  (43114 + ":" + "0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7").toLowerCase(),
]);

export function approvalNeedsZeroFirst(
  tokenAddress: string,
  currentAllowance: bigint,
  required: bigint,
  chainId: number = 8453
): boolean {
  if (currentAllowance <= 0n || currentAllowance >= required) return false;
  const key = (String(chainId) + ":" + lower(tokenAddress)).toLowerCase();
  return ZERO_FIRST_TOKENS.has(key);
}

export function dedupeCapAddresses(addresses: string[], cap = 50): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const address of addresses) {
    if (typeof address !== "string" || !/^0x[a-fA-F0-9]{40}$/.test(address.trim())) continue;
    const key = address.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(address.trim());
    if (out.length >= cap) break;
  }
  return out;
}

export const MAX_SAVED_TOKENS = 50;

export function chainlinkRoundFresh(
  round: { roundId: bigint; answer: bigint; startedAt: bigint; updatedAt: bigint; answeredInRound: bigint },
  nowSeconds: number,
  maxAgeSeconds = 3_600
): boolean {
  if (round.answer <= 0n) return false;
  if (round.answeredInRound < round.roundId) return false;
  const updatedAt = Number(round.updatedAt);
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return false;
  if (updatedAt > nowSeconds + 60) return false;
  return nowSeconds - updatedAt <= maxAgeSeconds;
}

export function pairCacheStale(fetchedAtMs: number, nowMs: number, intervalMs: number): boolean {
  return !Number.isFinite(fetchedAtMs) || fetchedAtMs <= 0 || nowMs - fetchedAtMs >= intervalMs;
}
