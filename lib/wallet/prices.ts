/**
 * USD prices for the whole account wallet (every supported EVM chain
 * plus Bitcoin), from free public sources only:
 *
 * - CoinGecko simple/price for well-known assets by id (BTC, ETH and
 *   the other chain natives, major stablecoins and blue chips). One
 *   batched request; ids are only used where the mapping is unambiguous.
 * - DexScreener tokens/v1 per chain for everything else (curated tokens
 *   and user-imported custom tokens), batched 30 addresses at a time,
 *   deepest-liquidity pair where the token is the base side. A chain's
 *   native asset is priced through its wrapped-native contract when
 *   CoinGecko has no unambiguous id for it (wrapped native is redeemable
 *   1:1, so that is the real native price).
 *
 * Honesty rules: a price is only reported when a source returned one;
 * failures leave the asset unpriced (never $0, never an assumed $1 for
 * stablecoins). Results are cached for a minute; a failed refresh keeps
 * the last-known prices flagged `stale` with their original timestamp
 * so the UI can label their age instead of presenting them as fresh.
 */

import {
  BITCOIN_CHAIN_ID,
  BITCOIN_TOKEN_ADDRESS,
  chainTokens,
  evmChainById,
  isNativeAsset,
  type EvmChain,
} from "../chains.ts";

export type PortfolioPrice = {
  priceUsd: number;
  source: "coingecko" | "dexscreener";
};

export type PortfolioPrices = {
  /** Keyed by priceKey(chainId, address). */
  prices: Record<string, PortfolioPrice>;
  /** Epoch ms of the last successful fetch, 0 = never. */
  updatedAt: number;
  /** True when the latest refresh failed; prices are last-known. */
  stale: boolean;
  /** Chains/assets that could not be priced in the latest attempt. */
  failures: string[];
};

export function priceKey(chainId: number, address: string): string {
  return chainId + ":" + address.toLowerCase();
}

/**
 * CoinGecko ids keyed by uppercase symbol. Only unambiguous, long-lived
 * ids: a wrong id would price an asset as a different coin, which is
 * worse than leaving it unpriced. Wrapped/bridged BTC variants map to
 * bitcoin (they are BTC claims; DexScreener still wins when it reports
 * a materially different pool price — see merge order below).
 */
export const COINGECKO_ID_BY_SYMBOL: Record<string, string> = {
  BTC: "bitcoin",
  WBTC: "wrapped-bitcoin",
  CBBTC: "coinbase-wrapped-btc",
  BTCB: "bitcoin",
  "BTC.B": "bitcoin",
  ETH: "ethereum",
  WETH: "weth",
  POL: "polygon-ecosystem-token",
  WPOL: "polygon-ecosystem-token",
  BNB: "binancecoin",
  WBNB: "wbnb",
  AVAX: "avalanche-2",
  WAVAX: "wrapped-avax",
  MNT: "mantle",
  WMNT: "mantle",
  XDAI: "xdai",
  WXDAI: "xdai",
  CELO: "celo",
  BERA: "berachain-bera",
  WBERA: "berachain-bera",
  SEI: "sei-network",
  WSEI: "sei-network",
  FLR: "flare-networks",
  WFLR: "flare-networks",
  ARB: "arbitrum",
  OP: "optimism",
  LINK: "chainlink",
  UNI: "uniswap",
  AAVE: "aave",
  AERO: "aerodrome-finance",
  GNO: "gnosis",
  USDC: "usd-coin",
  "USDC.E": "usd-coin",
  USDT: "tether",
  USDT0: "tether",
  "USDT.E": "tether",
  DAI: "dai",
  SDAI: "savings-dai",
  FDUSD: "first-digital-usd",
};

/** DexScreener chain slugs for the supported EVM chains. */
export const DEXSCREENER_CHAIN_SLUGS: Record<number, string> = {
  8453: "base",
  1: "ethereum",
  42161: "arbitrum",
  10: "optimism",
  137: "polygon",
  56: "bsc",
  43114: "avalanche",
  59144: "linea",
  534352: "scroll",
  324: "zksync",
  5000: "mantle",
  100: "gnosis",
  42220: "celo",
  146: "sonic",
  80094: "berachain",
  130: "unichain",
  57073: "ink",
  480: "worldchain",
  999: "hyperevm",
  143: "monad",
  1329: "seiv2",
  14: "flare",
  747474: "katana",
};

export type PriceRequestAsset = {
  chainId: number;
  address: string;
  symbol: string;
  /** True only for curated chainId+address pairs. Symbol-keyed CoinGecko
   * pricing must never apply to imported/custom tokens: a worthless
   * token named USDC would inherit the real price. Custom tokens are
   * priced by exact contract address (DexScreener) or left unpriced. */
  symbolTrusted?: boolean;
};

function positive(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
}

/** Parse a CoinGecko simple/price payload: { id: { usd: number } }. */
export function parseCoinGeckoSimplePrices(json: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!json || typeof json !== "object") return out;
  for (const [id, row] of Object.entries(json as Record<string, unknown>)) {
    const price = positive((row as Record<string, unknown> | null)?.usd);
    if (price !== null) out[id] = price;
  }
  return out;
}

/**
 * Parse a DexScreener tokens/v1 payload for one chain slug into prices
 * keyed by lowercase token address. Only pairs where the token is the
 * base side count (priceUsd describes the base token); the deepest
 * reported liquidity wins. Pairs from other chains are ignored.
 */
export function parseDexScreenerChainPrices(json: unknown, slug: string): Record<string, number> {
  const best = new Map<string, { price: number; liquidity: number }>();
  if (!Array.isArray(json)) return {};
  for (const raw of json) {
    if (!raw || typeof raw !== "object") continue;
    const pair = raw as Record<string, unknown>;
    if (pair.chainId !== slug) continue;
    const base = (pair.baseToken as Record<string, unknown> | undefined)?.address;
    if (typeof base !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(base)) continue;
    const price = positive(pair.priceUsd);
    if (price === null) continue;
    const liquidity = positive((pair.liquidity as Record<string, unknown> | undefined)?.usd) ?? 0;
    const key = base.toLowerCase();
    const existing = best.get(key);
    if (!existing || liquidity > existing.liquidity) best.set(key, { price, liquidity });
  }
  const out: Record<string, number> = {};
  for (const [address, row] of best) out[address] = row.price;
  return out;
}

/**
 * Which onchain address DexScreener should be asked about for an asset:
 * the asset itself, or the wrapped native when the asset is a chain's
 * native gas token (the zero address has no pools).
 */
export function dexScreenerAddressFor(chainId: number, address: string): string | null {
  if (chainId === BITCOIN_CHAIN_ID) return null;
  if (!isNativeAsset(chainId, address)) return address;
  const chain: EvmChain | null = evmChainById(chainId);
  // Celo's native CELO is itself an ERC-20 with pools.
  if (chain && chain.nativeTokenAddress.toLowerCase() !== "0x0000000000000000000000000000000000000000") {
    return chain.nativeTokenAddress;
  }
  return chain?.wrappedNative ?? null;
}

const CACHE_TTL_MS = 60_000;
const FETCH_TIMEOUT_MS = 10_000;
let cache: PortfolioPrices | null = null;
let cacheKey = "";
let inFlight: Promise<PortfolioPrices> | null = null;

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error("Price source responded " + response.status + ".");
  return response.json();
}

/** Every curated asset on every chain plus Bitcoin: the default price universe. */
export function curatedPriceAssets(extra: PriceRequestAsset[] = []): PriceRequestAsset[] {
  const seen = new Set<string>();
  const assets: PriceRequestAsset[] = [];
  const push = (asset: PriceRequestAsset) => {
    const key = priceKey(asset.chainId, asset.address);
    if (seen.has(key)) return;
    seen.add(key);
    assets.push(asset);
  };
  push({ chainId: BITCOIN_CHAIN_ID, address: BITCOIN_TOKEN_ADDRESS, symbol: "BTC", symbolTrusted: true });
  for (const chainId of Object.keys(DEXSCREENER_CHAIN_SLUGS).map(Number)) {
    for (const token of chainTokens(chainId)) {
      push({ chainId, address: token.address, symbol: token.symbol, symbolTrusted: true });
    }
  }
  for (const asset of extra) push(asset);
  return assets;
}

/**
 * Fetch USD prices for the given assets (default: every curated asset
 * plus Bitcoin). CoinGecko and DexScreener run in parallel; either one
 * failing still publishes the other's prices and names the failure.
 * Cached for 60s per asset set; `force` bypasses the cache (Refresh).
 */
export async function fetchPortfolioPrices(
  extra: PriceRequestAsset[] = [],
  force = false,
): Promise<PortfolioPrices> {
  const assets = curatedPriceAssets(extra);
  const key = assets.map((asset) => priceKey(asset.chainId, asset.address)).sort().join("|");
  if (!force && cache && cacheKey === key && Date.now() - cache.updatedAt < CACHE_TTL_MS) {
    return cache;
  }
  if (inFlight && cacheKey === key) return inFlight;
  cacheKey = key;
  inFlight = (async (): Promise<PortfolioPrices> => {
    const failures: string[] = [];
    const prices: Record<string, PortfolioPrice> = {};

    const ids = [...new Set(
      assets.filter((a) => a.symbolTrusted).map((asset) => COINGECKO_ID_BY_SYMBOL[asset.symbol.toUpperCase()]).filter(Boolean),
    )];
    const dexByChain = new Map<number, Map<string, string[]>>();
    for (const asset of assets) {
      const dexAddress = dexScreenerAddressFor(asset.chainId, asset.address);
      if (!dexAddress || !DEXSCREENER_CHAIN_SLUGS[asset.chainId]) continue;
      const byAddress = dexByChain.get(asset.chainId) ?? new Map<string, string[]>();
      const keys = byAddress.get(dexAddress.toLowerCase()) ?? [];
      keys.push(priceKey(asset.chainId, asset.address));
      byAddress.set(dexAddress.toLowerCase(), keys);
      dexByChain.set(asset.chainId, byAddress);
    }

    const coinGeckoTask = (async () => {
      if (!ids.length) return;
      try {
        const json = await fetchJson(
          "https://api.coingecko.com/api/v3/simple/price?vs_currencies=usd&ids=" + ids.join(","),
        );
        const byId = parseCoinGeckoSimplePrices(json);
        for (const asset of assets) {
          if (!asset.symbolTrusted) continue;
          const id = COINGECKO_ID_BY_SYMBOL[asset.symbol.toUpperCase()];
          const price = id ? byId[id] : undefined;
          if (price) prices[priceKey(asset.chainId, asset.address)] = { priceUsd: price, source: "coingecko" };
        }
      } catch {
        failures.push("CoinGecko prices could not be read");
      }
    })();

    const dexTasks = [...dexByChain.entries()].map(async ([chainId, byAddress]) => {
      const slug = DEXSCREENER_CHAIN_SLUGS[chainId];
      const addresses = [...byAddress.keys()];
      const chunks: string[][] = [];
      for (let i = 0; i < addresses.length; i += 30) chunks.push(addresses.slice(i, i + 30));
      try {
        const payloads = await Promise.all(
          chunks.map((chunk) => fetchJson("https://api.dexscreener.com/tokens/v1/" + slug + "/" + chunk.join(","))),
        );
        for (const payload of payloads) {
          const byToken = parseDexScreenerChainPrices(payload, slug);
          for (const [address, price] of Object.entries(byToken)) {
            for (const assetKey of byAddress.get(address) ?? []) {
              // DexScreener is the onchain pool price for this exact
              // contract; it wins over a symbol-level CoinGecko id
              // (which cannot distinguish bridged variants).
              prices[assetKey] = { priceUsd: price, source: "dexscreener" };
            }
          }
        }
      } catch {
        failures.push((evmChainById(chainId)?.name ?? slug) + " pool prices could not be read");
      }
    });

    await Promise.all([coinGeckoTask, ...dexTasks]);

    if (!Object.keys(prices).length) {
      // Total failure: keep last-known prices, flagged stale, never invent.
      if (cache && Object.keys(cache.prices).length) {
        const stale = { ...cache, stale: true, failures };
        cache = stale;
        return stale;
      }
      const empty: PortfolioPrices = { prices: {}, updatedAt: 0, stale: false, failures };
      cache = empty;
      return empty;
    }
    const next: PortfolioPrices = { prices, updatedAt: Date.now(), stale: false, failures };
    cache = next;
    return next;
  })().finally(() => { inFlight = null; });
  return inFlight;
}

export type PortfolioTotalRow = {
  /** Raw smallest-unit balance; null = unread/failed, 0 = known empty. */
  raw: bigint | null;
  decimals: number;
  priceUsd: number | null;
  /** True while the balance or price is still loading. */
  loading?: boolean;
};

export type PortfolioTotal = {
  /** Sum of priced holdings only. */
  knownUsd: number;
  hasPriced: boolean;
  /** Held (or possibly held) assets without a price or a readable balance. */
  unpricedCount: number;
  /** True only when every row is read, settled and priced-or-empty. */
  complete: boolean;
  /** Rows read and settled (priced or known-empty). Zero balances count:
      a wallet of known zeros has a known $0 total, never a dash. */
  knownCount: number;
};

/**
 * Honest portfolio total: failed/loading/unread balances and unpriced
 * holdings make the total incomplete instead of silently counting as
 * zero. NFT value is never included here; callers label that.
 */
export function portfolioTotal(rows: PortfolioTotalRow[]): PortfolioTotal {
  let knownUsd = 0;
  let hasPriced = false;
  let unpricedCount = 0;
  let complete = true;
  let knownCount = 0;
  for (const row of rows) {
    if (row.loading || row.raw === null) {
      complete = false;
      unpricedCount += 1;
      continue;
    }
    if (row.raw <= 0n) { knownCount += 1; continue; }
    if (row.priceUsd === null || !Number.isFinite(row.priceUsd) || row.priceUsd <= 0) {
      complete = false;
      unpricedCount += 1;
      continue;
    }
    const units = Number(row.raw) / 10 ** row.decimals;
    if (!Number.isFinite(units)) {
      complete = false;
      unpricedCount += 1;
      continue;
    }
    knownUsd += units * row.priceUsd;
    hasPriced = true;
    knownCount += 1;
  }
  return { knownUsd, hasPriced, unpricedCount, complete, knownCount };
}

/** "12s ago" / "3m ago" label for a price timestamp, or null when never. */
export function priceUpdatedLabel(updatedAt: number, now = Date.now()): string | null {
  if (!updatedAt) return null;
  const seconds = Math.max(0, Math.round((now - updatedAt) / 1000));
  if (seconds < 60) return seconds + "s ago";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes + "m ago";
  return Math.round(minutes / 60) + "h ago";
}
