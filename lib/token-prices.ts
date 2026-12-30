"use client";

import { useEffect, useSyncExternalStore } from "react";
import { CURATED_TOKENS, NATIVE_ETH } from "./tokens.ts";
import { noteFeedEthUsd } from "./eth-price.ts";

/**
 * Live USD prices for the curated Base tokens.
 *
 * Primary source: DexScreener's public token endpoint, one batched
 * request for every curated ERC-20 (verified 2026-12-27: returns a
 * Base pair per token with priceUsd; a few stablecoin pairs omit the
 * 24h change). Native ETH is priced from the WETH pool — WETH is
 * redeemable 1:1 for ETH, so that is the real Base ETH price, not an
 * assumption. Gaps (missing price or 24h change) are filled from
 * CoinGecko's public markets endpoint, fetched at most once a minute
 * and only when a gap exists. Stablecoins show whatever the source
 * reports — never an assumed $1.0000.
 *
 * One shared store for every surface: single in-flight request,
 * 20-second poll while any consumer is mounted and the tab is
 * visible, exponential backoff on failure (20s → 40s → 80s → 120s
 * cap). On failure the last known prices stay, labelled with their
 * age by the UI via `updatedAt`/`stale` — never silently fresh,
 * never invented.
 */

export const PRICE_POLL_MS = 20_000;
export const PRICE_BACKOFF_CAP_MS = 120_000;
const COINGECKO_MIN_INTERVAL_MS = 60_000;
/** Full pair lists (deep-pool selection) refresh at most every five
 *  minutes; the 20s price poll reuses the cached lists between
 *  refreshes (deep pools move slowly; this cuts five requests a
 *  minute to one). */
export const PAIR_LIST_INTERVAL_MS = 300_000;
const FETCH_TIMEOUT_MS = 10_000;

export type TokenPrice = {
  /** USD price per whole token, from the source. */
  priceUsd: number;
  /** 24h change in percent, when a source reported it. */
  change24h: number | null;
  source: "dexscreener" | "coingecko";
  /** Selected Base pool stats, when DexScreener reported them. For
   *  priority tokens the pool is the deepest of the full pair list;
   *  for other curated tokens it is DexScreener's selected pair. */
  liquidityUsd?: number;
  volume24h?: number;
  marketCap?: number;
  fdv?: number;
  pairUrl?: string;
  pairAddress?: string;
  /** Pool token addresses (lowercase): which side this token is on
   *  decides chart denomination — quote-side tokens must request
   *  quote candles or the chart plots the counter-token. */
  pairBaseAddress?: string;
  pairQuoteAddress?: string;
  dexId?: string;
  txns24h?: { buys: number; sells: number };
};

export type TokenPricesState = {
  /** Keyed by lowercase token address (native ETH = zero address). */
  prices: Record<string, TokenPrice>;
  /** Epoch ms of the last successful primary fetch, 0 = never. */
  updatedAt: number;
  /** True when the latest poll failed; prices are last-known. */
  stale: boolean;
  loading: boolean;
  /**
   * Epoch ms when the full pair lists (priority tokens only) were
   * last fetched completely, 0 = never. Pool stats for non-priority
   * tokens come from DexScreener's own selected pair, NOT a verified
   * deepest pool — UI must label them "selected pool", not "deepest".
   */
  pairListsAt: number;
  /** True when the pair-list cache is older than its refresh interval. */
  pairListsStale: boolean;
};

const EMPTY: TokenPricesState = {
  prices: {}, updatedAt: 0, stale: false, loading: true,
  pairListsAt: 0, pairListsStale: true,
};

const ERC20_ADDRESSES = CURATED_TOKENS.filter((t) => t.address !== NATIVE_ETH).map((t) => t.address);
// DexScreener accepts at most 30 addresses per request; batch the
// expanded curated list into parallel chunk requests.
export const DEXSCREENER_ENDPOINTS: string[] = [];
for (let i = 0; i < ERC20_ADDRESSES.length; i += 30) {
  DEXSCREENER_ENDPOINTS.push(
    "https://api.dexscreener.com/tokens/v1/base/" + ERC20_ADDRESSES.slice(i, i + 30).join(",")
  );
}
export const DEXSCREENER_ENDPOINT = DEXSCREENER_ENDPOINTS[0];

/**
 * tokens/v1 returns ONE pair per token, chosen by DexScreener — and it
 * is often a shallow pool (verified 2026-12-27: USDC came back as a
 * $62K alien-base USDC/USDbC pool, WETH was missing from the batch
 * entirely). For the tokens whose pool stats anchor the site, also
 * fetch the full pair list so selection can pick the real deep pool.
 */
export const PRIORITY_PAIR_ADDRESSES = [
  "0x4200000000000000000000000000000000000006", // WETH
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", // USDC
  "0xfde4c96c8593536e31f229ea8f37b2ada2699bb2", // USDT
  "0x50c5725949a6f0c72e6c4a641f24049a917db0cb", // DAI
  "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf", // cbBTC
];
export const DEXSCREENER_PAIR_ENDPOINTS = PRIORITY_PAIR_ADDRESSES.map(
  (address) => "https://api.dexscreener.com/token-pairs/v1/base/" + address
);

/** Counterparts that mark a canonical deep pool. */
const CANONICAL_COUNTERPARTS = new Set([
  NATIVE_ETH,
  "0x4200000000000000000000000000000000000006", // WETH
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", // USDC
  "0xfde4c96c8593536e31f229ea8f37b2ada2699bb2", // USDT
  "0x50c5725949a6f0c72e6c4a641f24049a917db0cb", // DAI
]);

/** Sanity bounds for stablecoins: a pool pricing USDC at $2 is broken
 *  or manipulated, whatever its reported liquidity says. */
const STABLE_PRICE_BOUNDS: Record<string, [number, number]> = {
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": [0.85, 1.15], // USDC
  "0xfde4c96c8593536e31f229ea8f37b2ada2699bb2": [0.85, 1.15], // USDT
  "0x50c5725949a6f0c72e6c4a641f24049a917db0cb": [0.85, 1.15], // DAI
  "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca": [0.85, 1.15], // USDbC
  "0x820c137fa70c8691f0e44dc420a5e53c168921dc": [0.85, 1.15], // USDS
  "0x6bb7a212910682dcfdbd5bcbb3e28fb4e8da10ee": [0.85, 1.15], // GHO
  "0x5d3a1ff2b6bab83b63cd9ad0787074081a52ef34": [0.85, 1.15], // USDe
  "0x368181499736d0c0cc614dbb145e2ec1ac86b8c6": [0.85, 1.15], // LUSD
  "0x03569cc076654f82679c4ba2124d64774781b01d": [0.85, 1.15], // BOLD
  "0x60a3e35cc302bfa44cb288bc5a4f316fdb1adb42": [0.85, 1.45], // EURC
  "0x211cc4dd073734da055fbf44a2b4667d5e5fe5d2": [0.9, 1.8], // sUSDe (yield-bearing)
};

/** CoinGecko ids for gap-filling, keyed by lowercase address. USDbC has
 *  no CoinGecko market (verified 2026-12-27) and is intentionally absent. */
export const COINGECKO_ID_BY_ADDRESS: Record<string, string> = {
  [NATIVE_ETH]: "ethereum",
  "0x4200000000000000000000000000000000000006": "weth",
  "0x2ae3f1ec7f1f5012cfeab0185bfc7aa3cf0dec22": "coinbase-wrapped-staked-eth",
  "0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452": "wrapped-steth",
  "0x04c0599ae5a44757c0af6f9ec3b93da8976c150a": "wrapped-eeth",
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": "usd-coin",
  "0xfde4c96c8593536e31f229ea8f37b2ada2699bb2": "tether",
  "0x50c5725949a6f0c72e6c4a641f24049a917db0cb": "dai",
  "0x60a3e35cc302bfa44cb288bc5a4f316fdb1adb42": "euro-coin",
  "0x820c137fa70c8691f0e44dc420a5e53c168921dc": "usds",
  "0x6bb7a212910682dcfdbd5bcbb3e28fb4e8da10ee": "gho",
  "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf": "coinbase-wrapped-btc",
  "0x940181a94a35a4569e4529a3cdfb74e38fd98631": "aerodrome-finance",
};
export const COINGECKO_ENDPOINT =
  "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&price_change_percentage=24h&ids=" +
  Object.values(COINGECKO_ID_BY_ADDRESS).join(",");

function positive(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
}
function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function validPoolAddress(value: unknown): string | undefined {
  return typeof value === "string" && /^0x[a-fA-F0-9]{40}$/.test(value)
    ? value.toLowerCase()
    : undefined;
}

/**
 * Parse a DexScreener payload (tokens/v1 batches and/or token-pairs/v1
 * lists, flattened) into prices keyed by lowercase address.
 *
 * Pool selection is liquidity-first: a deep pool where the token is
 * the QUOTE side (e.g. WETH/USDC, $72M) beats a shallow direct pool
 * (USDC/USDbC on alien-base, $62K) — the old direct-always-wins rule
 * is exactly how USDC stats ended up coming from that shallow pool.
 * Canonical counterparts (WETH/USDC/USDT/DAI) get a score bonus,
 * direct pairs a small tiebreak bonus, and stablecoin candidates
 * outside sanity bounds are rejected outright. Market cap/FDV are
 * only carried for direct pairs (they describe the base token), and
 * an FDV below market cap is dropped as inconsistent. Native ETH
 * mirrors the WETH pool price/change.
 */
export function parseDexScreenerPrices(json: unknown): Record<string, TokenPrice> {
  const out: Record<string, TokenPrice> = {};
  if (!Array.isArray(json)) return out;
  const wanted = new Set(ERC20_ADDRESSES.map((a) => a.toLowerCase()));
  type Candidate = { price: number; change: number | null; liquidity: number; score: number;
    volume24h?: number; marketCap?: number; fdv?: number; pairUrl?: string;
    pairAddress?: string; pairBaseAddress?: string; pairQuoteAddress?: string;
    dexId?: string; txns24h?: { buys: number; sells: number } };
  const best = new Map<string, Candidate>();
  const consider = (address: unknown, counterpart: unknown, direct: boolean,
                    price: number, pair: Record<string, unknown>) => {
    if (typeof address !== "string") return;
    const key = address.toLowerCase();
    if (!wanted.has(key)) return;
    const bounds = STABLE_PRICE_BOUNDS[key];
    if (bounds && (price < bounds[0] || price > bounds[1])) return;
    const liquidity = positive((pair.liquidity as Record<string, unknown> | undefined)?.usd) ?? 0;
    const canonical = typeof counterpart === "string" &&
      CANONICAL_COUNTERPARTS.has(counterpart.toLowerCase());
    const score = liquidity * (canonical ? 1.5 : 1) * (direct ? 1.1 : 1);
    const existing = best.get(key);
    if (existing && existing.score >= score) return;
    const marketCap = direct ? positive(pair.marketCap) ?? undefined : undefined;
    let fdv = direct ? positive(pair.fdv) ?? undefined : undefined;
    if (fdv !== undefined && marketCap !== undefined && fdv < marketCap) fdv = undefined;
    const h24 = (pair.txns as Record<string, unknown> | undefined)?.h24 as
      Record<string, unknown> | undefined;
    best.set(key, {
      price,
      change: direct
        ? finiteOrNull((pair.priceChange as Record<string, unknown> | undefined)?.h24)
        : null,
      liquidity, score,
      volume24h: positive((pair.volume as Record<string, unknown> | undefined)?.h24) ?? undefined,
      marketCap, fdv,
      pairUrl: typeof pair.url === "string" && pair.url.startsWith("https://dexscreener.com/") ? pair.url : undefined,
      pairAddress: typeof pair.pairAddress === "string" && /^0x[a-fA-F0-9]{40}$/.test(pair.pairAddress) ? pair.pairAddress : undefined,
      pairBaseAddress: validPoolAddress((pair.baseToken as Record<string, unknown> | undefined)?.address),
      pairQuoteAddress: validPoolAddress((pair.quoteToken as Record<string, unknown> | undefined)?.address),
      dexId: typeof pair.dexId === "string" ? pair.dexId : undefined,
      txns24h: h24 && typeof h24.buys === "number" && typeof h24.sells === "number"
        ? { buys: h24.buys, sells: h24.sells } : undefined,
    });
  };
  for (const raw of json) {
    if (!raw || typeof raw !== "object") continue;
    const pair = raw as Record<string, unknown>;
    if (pair.chainId !== "base") continue;
    const base = (pair.baseToken as Record<string, unknown> | undefined)?.address;
    const quote = (pair.quoteToken as Record<string, unknown> | undefined)?.address;
    const priceUsd = positive(pair.priceUsd);
    if (priceUsd === null) continue;
    consider(base, quote, true, priceUsd, pair);
    const priceNative = positive(pair.priceNative);
    if (priceNative !== null) consider(quote, base, false, priceUsd / priceNative, pair);
  }
  for (const [address, candidate] of best) {
    out[address] = { priceUsd: candidate.price, change24h: candidate.change, source: "dexscreener",
      liquidityUsd: candidate.liquidity || undefined, volume24h: candidate.volume24h,
      marketCap: candidate.marketCap, fdv: candidate.fdv, pairUrl: candidate.pairUrl,
      pairAddress: candidate.pairAddress, pairBaseAddress: candidate.pairBaseAddress,
      pairQuoteAddress: candidate.pairQuoteAddress,
      dexId: candidate.dexId, txns24h: candidate.txns24h };
  }
  const weth = out["0x4200000000000000000000000000000000000006"];
  if (weth) out[NATIVE_ETH] = { ...weth };
  return out;
}

/** Parse a CoinGecko coins/markets payload into prices keyed by address. */
export function parseCoinGeckoPrices(json: unknown): Record<string, TokenPrice> {
  const out: Record<string, TokenPrice> = {};
  if (!Array.isArray(json)) return out;
  const addressById = new Map(
    Object.entries(COINGECKO_ID_BY_ADDRESS).map(([address, id]) => [id, address])
  );
  for (const raw of json) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const address = typeof row.id === "string" ? addressById.get(row.id) : undefined;
    const price = positive(row.current_price);
    if (!address || price === null) continue;
    out[address] = {
      priceUsd: price,
      change24h: finiteOrNull(row.price_change_percentage_24h),
      source: "coingecko",
    };
  }
  return out;
}

/**
 * Merge gap-fill prices into primary prices: primary wins for price,
 * a missing 24h change is filled from the fallback, and tokens the
 * primary missed entirely take the fallback row whole. One exception:
 * when the primary price deviates from CoinGecko by more than 20%
 * (wrong/shallow pool — cbBTC swung $49K vs $87K this way), the
 * fallback price wins and the pool stats are dropped rather than
 * shown next to a price they don't describe.
 */
export const PRICE_DEVIATION_LIMIT = 0.2;
export function mergePrices(
  primary: Record<string, TokenPrice>,
  fallback: Record<string, TokenPrice>
): Record<string, TokenPrice> {
  const out: Record<string, TokenPrice> = { ...primary };
  for (const [address, fill] of Object.entries(fallback)) {
    const existing = out[address];
    if (!existing) out[address] = fill;
    else if (Math.abs(existing.priceUsd - fill.priceUsd) / fill.priceUsd > PRICE_DEVIATION_LIMIT) {
      out[address] = fill;
    } else if (existing.change24h === null && fill.change24h !== null) {
      out[address] = { ...existing, change24h: fill.change24h };
    }
  }
  return out;
}

/** True when any curated token lacks a price or a 24h change. */
export function hasPriceGaps(prices: Record<string, TokenPrice>): boolean {
  return CURATED_TOKENS.some((token) => {
    if (!COINGECKO_ID_BY_ADDRESS[token.address.toLowerCase()]) return false;
    const row = prices[token.address.toLowerCase()];
    return !row || row.change24h === null;
  });
}

/** Next poll delay after `failures` consecutive failures. */
export function pollDelayMs(failures: number): number {
  if (failures <= 0) return PRICE_POLL_MS;
  return Math.min(PRICE_POLL_MS * 2 ** failures, PRICE_BACKOFF_CAP_MS);
}

/** Retry-After header (delta-seconds or HTTP date) as ms, capped. */
export function parseRetryAfterMs(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) && seconds >= 0
    ? seconds * 1000
    : Date.parse(value) - now;
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.min(ms, PRICE_BACKOFF_CAP_MS);
}

/** "3s ago" / "2m ago" age label, or null when never updated. */
export function priceAgeLabel(updatedAt: number, now: number): string | null {
  if (!updatedAt) return null;
  const seconds = Math.max(0, Math.round((now - updatedAt) / 1000));
  if (seconds < 60) return seconds + "s ago";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.round(minutes / 60);
  return hours < 24 ? hours + "h ago" : Math.round(hours / 24) + "d ago";
}

/** Live price formatting: stables keep 4-6dp so real depeg drift shows. */
export function formatTokenPrice(priceUsd: number | null | undefined): string {
  if (priceUsd === null || priceUsd === undefined || !Number.isFinite(priceUsd) || priceUsd <= 0) return "—";
  if (priceUsd < 0.000001) return "$" + priceUsd.toPrecision(2);
  const digits = priceUsd >= 100 ? 2 : priceUsd >= 10 ? 3 : priceUsd >= 0.1 ? 4 : 6;
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD",
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(priceUsd);
}

/**
 * USD *value* of a holding: a known zero balance is $0.00, never a dash
 * (formatTokenPrice is for unit prices, where 0 means no price).
 */
export function formatUsdValue(valueUsd: number | null | undefined): string {
  if (valueUsd === null || valueUsd === undefined || !Number.isFinite(valueUsd) || valueUsd < 0) return "—";
  if (valueUsd === 0) return "$0.00";
  return formatTokenPrice(valueUsd);
}

export function formatChange24h(change: number | null | undefined): string {
  if (change === null || change === undefined || !Number.isFinite(change)) return "—";
  return (change > 0 ? "+" : "") + change.toFixed(2) + "%";
}

/** USD value of a token amount at a live price, or null when unknown. */
export function usdValue(amount: number | null | undefined, price: TokenPrice | undefined): number | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount) || amount < 0 || !price) return null;
  const value = amount * price.priceUsd;
  return Number.isFinite(value) ? value : null;
}

let state: TokenPricesState = EMPTY;
let failures = 0;
let inFlight: Promise<void> | null = null;
let timer: number | null = null;
let consumers = 0;
let lastCoinGeckoAt = 0;
let pairListsCache: unknown[] = [];
let pairListsAt = 0;
let pairFailures = 0;
let pairNextAllowedAt = 0;
let retryAfterMs = 0;
const listeners = new Set<() => void>();

function setState(next: TokenPricesState) {
  state = next;
  for (const listener of listeners) listener();
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    const error = new Error(url.split("/")[2] + " responded " + response.status) as Error & { retryAfterMs?: number | null };
    error.retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
    throw error;
  }
  return response.json();
}

async function poll(): Promise<void> {
  try {
    // Batches and (when due) pair lists run in parallel, not in series.
    // Pair lists refresh at most every five minutes; a pair-list failure backs
    // off (honouring Retry-After) and the cached lists keep serving
    // deep-pool selection meanwhile.
    const pairDue = Date.now() - pairListsAt >= PAIR_LIST_INTERVAL_MS && Date.now() >= pairNextAllowedAt;
    const [batches, pairResults] = await Promise.all([
      Promise.all(DEXSCREENER_ENDPOINTS.map((url) => fetchJson(url))),
      pairDue
        ? Promise.allSettled(DEXSCREENER_PAIR_ENDPOINTS.map((url) => fetchJson(url)))
        : Promise.resolve(null),
    ]);
    if (pairResults) {
      const fulfilled = pairResults.filter(
        (r): r is PromiseFulfilledResult<unknown> => r.status === "fulfilled" && Array.isArray(r.value)
      );
      // Only a complete pair-list fetch replaces the cache and its
      // timestamp; a partial fetch keeps the old lists and their
      // honest age instead of silently dropping tokens' pools.
      if (fulfilled.length === pairResults.length && fulfilled.length > 0) {
        pairListsCache = fulfilled.flatMap((r) => r.value as unknown[]);
        pairListsAt = Date.now();
      }
      if (fulfilled.length < pairResults.length) {
        pairFailures += 1;
        const retryAfter = Math.max(0, ...pairResults.map((r) =>
          r.status === "rejected" ? ((r.reason as { retryAfterMs?: number | null })?.retryAfterMs ?? 0) : 0));
        pairNextAllowedAt = Date.now() + Math.max(retryAfter, pollDelayMs(pairFailures));
      } else {
        pairFailures = 0;
        pairNextAllowedAt = 0;
      }
    }
    const primary = parseDexScreenerPrices([
      ...batches.flatMap((b) => (Array.isArray(b) ? b : [])),
      ...pairListsCache,
    ]);
    if (!Object.keys(primary).length) throw new Error("DexScreener returned no curated prices");
    let prices = primary;
    if (hasPriceGaps(prices) && Date.now() - lastCoinGeckoAt >= COINGECKO_MIN_INTERVAL_MS) {
      lastCoinGeckoAt = Date.now();
      try {
        prices = mergePrices(prices, parseCoinGeckoPrices(await fetchJson(COINGECKO_ENDPOINT)));
      } catch {
        // Gap-fill is best-effort; primary prices still publish.
      }
    }
    failures = 0;
    retryAfterMs = 0;
    // Share the WETH-derived ETH/USD rate with useEthUsd consumers so
    // pages mounting this feed do not also poll CoinGecko for ETH/USD.
    noteFeedEthUsd(
      prices[NATIVE_ETH]?.priceUsd ??
      prices["0x4200000000000000000000000000000000000006"]?.priceUsd ??
      null
    );
    setState({
      prices, updatedAt: Date.now(), stale: false, loading: false,
      pairListsAt,
      pairListsStale: pairListsAt === 0 || Date.now() - pairListsAt >= PAIR_LIST_INTERVAL_MS,
    });
  } catch (error) {
    failures += 1;
    retryAfterMs = (error as { retryAfterMs?: number | null })?.retryAfterMs ?? 0;
    // Keep last-known prices, marked stale with their original age.
    setState({
      ...state, stale: state.updatedAt > 0, loading: false,
      pairListsStale: state.pairListsAt === 0 || Date.now() - state.pairListsAt >= PAIR_LIST_INTERVAL_MS,
    });
  } finally {
    inFlight = null;
    schedule();
  }
}

function schedule() {
  if (typeof window === "undefined" || consumers === 0 || timer !== null) return;
  timer = window.setTimeout(() => {
    timer = null;
    if (consumers === 0) return;
    if (document.visibilityState === "hidden") {
      schedule();
      return;
    }
    if (!inFlight) inFlight = poll();
  }, Math.max(pollDelayMs(failures), retryAfterMs));
}

function ensurePolling() {
  if (typeof window === "undefined") return;
  if (!inFlight && state.updatedAt === 0) inFlight = poll();
  else schedule();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Shared live prices for every curated token. Polls every 20s while
 * mounted and visible; all consumers share one request stream.
 */
export function useTokenPrices(): TokenPricesState {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => EMPTY);
  useEffect(() => {
    consumers += 1;
    ensurePolling();
    const onVisible = () => {
      if (document.visibilityState === "visible" && !inFlight &&
          Date.now() - state.updatedAt >= PRICE_POLL_MS) {
        if (timer !== null) { window.clearTimeout(timer); timer = null; }
        inFlight = poll();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      consumers -= 1;
      document.removeEventListener("visibilitychange", onVisible);
      if (consumers === 0 && timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };
  }, []);
  return snapshot;
}

/** Convenience: one token's live price by address (any case). */
export function priceFor(state: TokenPricesState, address: string): TokenPrice | undefined {
  return state.prices[address.toLowerCase()];
}
