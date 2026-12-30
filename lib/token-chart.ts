/**
 * GeckoTerminal OHLCV chart helpers.
 *
 * A pool's candles are denominated in its BASE token by default.
 * When the token being charted is the pool's QUOTE side (e.g. USDC
 * in the deep WETH/USDC pool), default candles plot WETH's ~$1,565
 * range on USDC's page — the bug verified live 2026-12-27. The fix
 * is to request `token=quote`, which makes GeckoTerminal return the
 * quote token's own USD candles (verified live: USDC closes ~$1.00,
 * meta.base = USDC). A literal 1/price inversion of the base USD
 * candles would give 1/1565 ≈ $0.00064 — the inverse ratio, not
 * USDC's USD price — so inversion must happen at the source, where
 * the quote token's USD feed is known.
 *
 * Every response is validated against the expected token address
 * via `meta.base.address`: if the source ignored the side request
 * and returned the counter-token's candles, the chart shows an
 * honest error instead of another token's price line.
 */

export type ChartSide = "base" | "quote";

export type OhlcvPoint = { t: number; close: number };

const ADDRESS = /^0x[a-fA-F0-9]{40}$/;

function validAddress(value: unknown): string | null {
  return typeof value === "string" && ADDRESS.test(value) ? value.toLowerCase() : null;
}

/**
 * Which side of its deepest pool a token sits on, from the pool's
 * base/quote addresses carried by the price feed. Null when the
 * feed did not report them (chart then requests base candles and
 * relies on response validation).
 */
export function chartSideFor(
  tokenAddress: string,
  pool: { pairBaseAddress?: string; pairQuoteAddress?: string } | undefined
): ChartSide | null {
  const token = validAddress(tokenAddress);
  if (!token || !pool) return null;
  if (validAddress(pool.pairBaseAddress) === token) return "base";
  if (validAddress(pool.pairQuoteAddress) === token) return "quote";
  return null;
}

/** GeckoTerminal OHLCV URL for a pool, denominated in `side`. */
export function ohlcvUrl(
  pairAddress: string,
  timeframe: { path: string; aggregate: number; limit: number },
  side: ChartSide
): string {
  return (
    `https://api.geckoterminal.com/api/v2/networks/base/pools/${pairAddress}` +
    `/ohlcv/${timeframe.path}?aggregate=${timeframe.aggregate}&limit=${timeframe.limit}` +
    `&currency=usd&token=${side}`
  );
}

/** Parse raw GeckoTerminal candles into time-sorted close points. */
export function parseOhlcv(json: unknown): OhlcvPoint[] {
  const list = (json as { data?: { attributes?: { ohlcv_list?: unknown } } })?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return [];
  return list
    .filter((row): row is number[] => Array.isArray(row) && typeof row[0] === "number" && typeof row[4] === "number" && row[4] > 0)
    .map((row) => ({ t: row[0], close: row[4] }))
    .sort((a, b) => a.t - b.t);
}

/**
 * Parse candles only when they are denominated in the expected
 * token. GeckoTerminal reports the denominated token as
 * `meta.base` (with `token=quote` the quote token becomes
 * meta.base — verified live 2026-12-27). A mismatch means the
 * candles belong to the counter-token: return no points and flag
 * the mismatch so the UI can say so honestly instead of plotting
 * e.g. ETH's range on USDC's page.
 */
export function parseOhlcvForToken(
  json: unknown,
  expectedAddress: string
): { points: OhlcvPoint[]; denominatedIn: string | null; mismatch: boolean } {
  const meta = (json as { meta?: { base?: { address?: unknown } } })?.meta;
  const denominatedIn = validAddress(meta?.base?.address);
  const expected = validAddress(expectedAddress);
  if (!denominatedIn || !expected || denominatedIn !== expected) {
    return { points: [], denominatedIn, mismatch: true };
  }
  return { points: parseOhlcv(json), denominatedIn, mismatch: false };
}

/** Candles change at most once a minute for these timeframes; cache
 *  per pair+side+timeframe so timeframe toggling does not refetch. */
export const OHLCV_CACHE_MS = 60_000;
const ohlcvCache = new Map<string, { at: number; points: OhlcvPoint[] }>();

export function ohlcvCacheKey(pairAddress: string, side: ChartSide, timeframeId: string): string {
  return pairAddress.toLowerCase() + ":" + side + ":" + timeframeId;
}

export function readOhlcvCache(key: string, now = Date.now()): OhlcvPoint[] | null {
  const hit = ohlcvCache.get(key);
  if (!hit) return null;
  if (now - hit.at >= OHLCV_CACHE_MS) {
    ohlcvCache.delete(key);
    return null;
  }
  return hit.points;
}

export function writeOhlcvCache(key: string, points: OhlcvPoint[], now = Date.now()): void {
  if (ohlcvCache.size >= 100) ohlcvCache.delete(ohlcvCache.keys().next().value as string);
  ohlcvCache.set(key, { at: now, points });
}
