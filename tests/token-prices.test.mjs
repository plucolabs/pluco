import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatChange24h,
  formatTokenPrice,
  hasPriceGaps,
  mergePrices,
  parseCoinGeckoPrices,
  parseDexScreenerPrices,
  pollDelayMs,
  priceAgeLabel,
  usdValue,
} from "../lib/token-prices.ts";

const WETH = "0x4200000000000000000000000000000000000006";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const ZERO = "0x0000000000000000000000000000000000000000";

test("DexScreener payload: deepest direct pair wins, ETH mirrors WETH", () => {
  const prices = parseDexScreenerPrices([
    { chainId: "base", baseToken: { address: WETH }, quoteToken: { address: USDC },
      priceUsd: "1500.00", priceNative: "1", priceChange: { h24: -1.5 },
      liquidity: { usd: 1000 }, volume: { h24: 500 }, url: "https://dexscreener.com/base/abc" },
    { chainId: "base", baseToken: { address: WETH }, quoteToken: { address: USDC },
      priceUsd: "1575.51", priceNative: "1", priceChange: { h24: -0.05 },
      liquidity: { usd: 7_244_503 } },
    { chainId: "ethereum", baseToken: { address: WETH }, priceUsd: "9999", liquidity: { usd: 9e9 } },
    { chainId: "base", baseToken: { address: USDC }, quoteToken: { address: WETH },
      priceUsd: "1.00011", priceNative: "0.000635", liquidity: { usd: 62_150 } },
    { chainId: "base", baseToken: { address: "0x000000000000000000000000000000000000dEaD" },
      priceUsd: "5", liquidity: { usd: 10 } },
    null, "junk", { chainId: "base", baseToken: { address: USDC }, priceUsd: "0" },
  ]);
  assert.equal(prices[WETH].priceUsd, 1575.51);
  assert.equal(prices[WETH].change24h, -0.05);
  assert.equal(prices[ZERO].priceUsd, 1575.51);
  assert.equal(prices[USDC].priceUsd, 1.00011);
  assert.equal(prices[USDC].change24h, null);
  assert.equal(Object.keys(prices).length, 3);
});

test("DexScreener quote-side match inverts only without a direct pair", () => {
  const prices = parseDexScreenerPrices([
    { chainId: "base", baseToken: { address: WETH }, quoteToken: { address: USDC },
      priceUsd: "1600", priceNative: "1600", liquidity: { usd: 100 } },
  ]);
  assert.equal(prices[USDC].priceUsd, 1);
  assert.equal(prices[USDC].change24h, null);
});

test("CoinGecko markets payload parses by id, rejects junk rows", () => {
  const prices = parseCoinGeckoPrices([
    { id: "ethereum", current_price: 1575.71, price_change_percentage_24h: -0.02 },
    { id: "usd-coin", current_price: 0.999691, price_change_percentage_24h: 0.00469 },
    { id: "not-a-token", current_price: 5 },
    { id: "tether", current_price: 0 },
    null,
  ]);
  assert.equal(prices[ZERO].priceUsd, 1575.71);
  assert.equal(prices[USDC].change24h, 0.00469);
  assert.equal(Object.keys(prices).length, 2);
  assert.deepEqual(parseCoinGeckoPrices({ status: { error_code: 429 } }), {});
  assert.deepEqual(parseDexScreenerPrices(null), {});
});

test("merge: primary price wins, fallback fills change and missing tokens", () => {
  const merged = mergePrices(
    { [USDC]: { priceUsd: 1.00011, change24h: null, source: "dexscreener" } },
    {
      [USDC]: { priceUsd: 0.999691, change24h: 0.00469, source: "coingecko" },
      [WETH]: { priceUsd: 1575.72, change24h: -0.02, source: "coingecko" },
    }
  );
  assert.equal(merged[USDC].priceUsd, 1.00011);
  assert.equal(merged[USDC].change24h, 0.00469);
  assert.equal(merged[WETH].source, "coingecko");
});

test("gaps, backoff, age and formatting stay honest", () => {
  assert.equal(hasPriceGaps({}), true);
  assert.equal(pollDelayMs(0), 20_000);
  assert.equal(pollDelayMs(1), 40_000);
  assert.equal(pollDelayMs(2), 80_000);
  assert.equal(pollDelayMs(9), 120_000);
  assert.equal(priceAgeLabel(0, 100_000), null);
  assert.equal(priceAgeLabel(96_000, 100_000), "4s ago");
  assert.equal(priceAgeLabel(0 + 1, 121_000), "2m ago");
  assert.equal(formatTokenPrice(1575.51), "$1,575.51");
  assert.equal(formatTokenPrice(1.00011), "$1.0001");
  assert.equal(formatTokenPrice(0.4032), "$0.4032");
  assert.equal(formatTokenPrice(null), "—");
  assert.equal(formatTokenPrice(0), "—");
  assert.equal(formatChange24h(0.00469), "+0.00%");
  assert.equal(formatChange24h(-0.95), "-0.95%");
  assert.equal(formatChange24h(null), "—");
  assert.equal(usdValue(2, { priceUsd: 1500, change24h: null, source: "dexscreener" }), 3000);
  assert.equal(usdValue(2, undefined), null);
  assert.equal(usdValue(null, { priceUsd: 1, change24h: null, source: "dexscreener" }), null);
});

const CBBTC = "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf";
const USDBC = "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca";

test("pool selection: deep quote-side WETH/USDC beats shallow alien direct pool", () => {
  const prices = parseDexScreenerPrices([
    // The real shallow pair DexScreener returned for USDC, 2026-12-27.
    { chainId: "base", dexId: "alien-base",
      baseToken: { address: USDC }, quoteToken: { address: USDBC },
      priceUsd: "1.00011", priceNative: "1.0001",
      liquidity: { usd: 62_150 }, volume: { h24: 622 },
      marketCap: 69_351_350_491, fdv: 4_201_722_257,
      pairAddress: "0x0E635F8EeED4F7279d56692D552F034ECE136019" },
    // The real deep canonical pool: USDC is the quote side here.
    { chainId: "base", dexId: "uniswap",
      baseToken: { address: WETH }, quoteToken: { address: USDC },
      priceUsd: "1566.96", priceNative: "1567.10",
      priceChange: { h24: -0.8 },
      liquidity: { usd: 72_018_130 }, volume: { h24: 90_000_000 },
      marketCap: 445_826_540, fdv: 445_826_540,
      pairAddress: "0x1111111111111111111111111111111111111111" },
  ]);
  // USDC stats come from the deep pool, price inverted from it.
  assert.ok(Math.abs(prices[USDC].priceUsd - 1566.96 / 1567.10) < 1e-9);
  assert.equal(prices[USDC].liquidityUsd, 72_018_130);
  assert.equal(prices[USDC].dexId, "uniswap");
  // Market cap/FDV describe WETH in that pair — never carried to USDC.
  assert.equal(prices[USDC].marketCap, undefined);
  assert.equal(prices[USDC].fdv, undefined);
  assert.equal(prices[WETH].priceUsd, 1566.96);
  assert.equal(prices[ZERO].priceUsd, 1566.96);
});

test("pool selection: cbBTC deep canonical pool beats shallow alien pool; fdv<mcap dropped", () => {
  const prices = parseDexScreenerPrices([
    { chainId: "base", dexId: "alien-base",
      baseToken: { address: CBBTC }, quoteToken: { address: USDC },
      priceUsd: "86976", priceNative: "86976", liquidity: { usd: 32_353 },
      marketCap: 2_409_256_028, fdv: 2_409_256_028 },
    { chainId: "base", dexId: "uniswap",
      baseToken: { address: CBBTC }, quoteToken: { address: WETH },
      priceUsd: "48915.53", priceNative: "31.2134", liquidity: { usd: 26_656_699 },
      marketCap: 2_414_976_311, fdv: 100 },
  ]);
  assert.equal(prices[CBBTC].priceUsd, 48915.53);
  assert.equal(prices[CBBTC].liquidityUsd, 26_656_699);
  assert.equal(prices[CBBTC].marketCap, 2_414_976_311);
  assert.equal(prices[CBBTC].fdv, undefined); // inconsistent with mcap
});

test("pool selection: stablecoin sanity bounds reject broken pools", () => {
  const prices = parseDexScreenerPrices([
    { chainId: "base", dexId: "alien-base",
      baseToken: { address: USDC }, quoteToken: { address: WETH },
      priceUsd: "2.50", priceNative: "0.0016", liquidity: { usd: 5_000_000 } },
    { chainId: "base", dexId: "aerodrome",
      baseToken: { address: USDC }, quoteToken: { address: USDBC },
      priceUsd: "1.0002", priceNative: "1.0002", liquidity: { usd: 50_546 } },
  ]);
  assert.equal(prices[USDC].priceUsd, 1.0002);
  assert.equal(prices[USDC].liquidityUsd, 50_546);
});

test("merge: >20% deviation from CoinGecko replaces price and drops pool stats", () => {
  const merged = mergePrices(
    { [CBBTC]: { priceUsd: 86976, change24h: -0.7, source: "dexscreener",
        liquidityUsd: 32_353, marketCap: 9_000_000_000 } },
    { [CBBTC]: { priceUsd: 48876, change24h: -0.71, source: "coingecko" } }
  );
  assert.equal(merged[CBBTC].priceUsd, 48876);
  assert.equal(merged[CBBTC].source, "coingecko");
  assert.equal(merged[CBBTC].liquidityUsd, undefined);
  // Small deviation keeps the primary pool price.
  const kept = mergePrices(
    { [USDC]: { priceUsd: 1.00011, change24h: null, source: "dexscreener", liquidityUsd: 72_018_130 } },
    { [USDC]: { priceUsd: 0.999735, change24h: 0.01, source: "coingecko" } }
  );
  assert.equal(kept[USDC].priceUsd, 1.00011);
  assert.equal(kept[USDC].liquidityUsd, 72_018_130);
  assert.equal(kept[USDC].change24h, 0.01);
});

test("Retry-After parsing honours seconds, dates and the cap", async () => {
  const { parseRetryAfterMs, PAIR_LIST_INTERVAL_MS } = await import("../lib/token-prices.ts");
  assert.equal(PAIR_LIST_INTERVAL_MS, 300_000);
  assert.equal(parseRetryAfterMs("30"), 30_000);
  assert.equal(parseRetryAfterMs("9999"), 120_000);
  assert.equal(parseRetryAfterMs(null), null);
  assert.equal(parseRetryAfterMs("junk"), null);
  const now = Date.parse("2026-12-27T00:00:00Z");
  assert.equal(parseRetryAfterMs("Sun, 27 Dec 2026 00:00:45 GMT", now), 45_000);
});
