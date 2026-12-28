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
