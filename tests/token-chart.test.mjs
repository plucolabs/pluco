import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chartSideFor,
  ohlcvUrl,
  parseOhlcv,
  parseOhlcvForToken,
} from "../lib/token-chart.ts";
import { parseDexScreenerPrices } from "../lib/token-prices.ts";

const WETH = "0x4200000000000000000000000000000000000006";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const POOL = "0x6c561b446416e1a00e8e93e221854d6ea4171372";

// Real GeckoTerminal shapes captured live 2026-12-27 from the deep
// WETH/USDC pool: default (token=base) candles are WETH-denominated
// (~$1,565); token=quote candles are USDC-denominated (~$1.00) and
// meta.base flips to USDC.
const baseCandles = {
  data: { attributes: { ohlcv_list: [
    [1798419600, 1575.72, 1580.67, 1561.98, 1563.53, 2686153.79],
    [1798416000, 1578.28, 1579.44, 1572.38, 1575.72, 176880.53],
  ] } },
  meta: {
    base: { symbol: "WETH", address: WETH },
    quote: { symbol: "USDC", address: USDC },
  },
};
const quoteCandles = {
  data: { attributes: { ohlcv_list: [
    [1798419600, 0.99710455, 1.00431257, 0.99501143, 0.99554648, 2686153.79],
    [1798416000, 1.00533619, 1.01207372, 0.99499404, 0.99710455, 176880.53],
  ] } },
  meta: {
    base: { symbol: "USDC", address: USDC },
    quote: { symbol: "WETH", address: WETH },
  },
};

test("chart side: quote-side token requests quote candles", () => {
  const pool = { pairBaseAddress: WETH, pairQuoteAddress: USDC };
  assert.equal(chartSideFor(USDC, pool), "quote");
  assert.equal(chartSideFor(WETH, pool), "base");
  // Case-insensitive on both sides.
  assert.equal(chartSideFor(USDC.toUpperCase().replace("0X", "0x"),
    { pairBaseAddress: WETH.toUpperCase().replace("0X", "0x"), pairQuoteAddress: USDC }), "quote");
  // Unknown pool shape: no side claim, validation decides.
  assert.equal(chartSideFor(USDC, undefined), null);
  assert.equal(chartSideFor(USDC, {}), null);
  assert.equal(chartSideFor("0x000000000000000000000000000000000000dEaD", pool), null);
  assert.equal(chartSideFor("junk", pool), null);
});

test("ohlcv url carries the denomination side", () => {
  const tf = { path: "hour", aggregate: 1, limit: 24 };
  assert.match(ohlcvUrl(POOL, tf, "quote"), /token=quote/);
  assert.match(ohlcvUrl(POOL, tf, "base"), /token=base/);
  assert.match(ohlcvUrl(POOL, tf, "quote"), new RegExp(POOL));
});

test("quote-side candles parse in the token's own USD range", () => {
  const parsed = parseOhlcvForToken(quoteCandles, USDC);
  assert.equal(parsed.mismatch, false);
  assert.equal(parsed.denominatedIn, USDC);
  assert.equal(parsed.points.length, 2);
  // Sorted ascending, closes ~$1 — not ETH's ~$1,565 range and not
  // the 1/1565 ≈ $0.00064 a literal inversion would produce.
  assert.ok(parsed.points[0].t < parsed.points[1].t);
  for (const point of parsed.points) {
    assert.ok(point.close > 0.9 && point.close < 1.1, `close ${point.close}`);
  }
});

test("counter-token candles are rejected, never plotted", () => {
  // The live bug: WETH-denominated candles served to USDC's page.
  const parsed = parseOhlcvForToken(baseCandles, USDC);
  assert.equal(parsed.mismatch, true);
  assert.deepEqual(parsed.points, []);
  assert.equal(parsed.denominatedIn, WETH);
  // Same payload is correct for WETH itself.
  const weth = parseOhlcvForToken(baseCandles, WETH);
  assert.equal(weth.mismatch, false);
  assert.equal(weth.points[1].close, 1563.53);
  // Missing meta cannot prove denomination: reject.
  assert.equal(parseOhlcvForToken({ data: baseCandles.data }, USDC).mismatch, true);
  assert.equal(parseOhlcvForToken(null, USDC).mismatch, true);
  assert.equal(parseOhlcvForToken(quoteCandles, "junk").mismatch, true);
});

test("parseOhlcv keeps only valid positive closes, sorted", () => {
  assert.deepEqual(parseOhlcv(null), []);
  assert.deepEqual(parseOhlcv({ data: { attributes: { ohlcv_list: "nope" } } }), []);
  const points = parseOhlcv({ data: { attributes: { ohlcv_list: [
    [200, 1, 1, 1, 2, 10],
    [100, 1, 1, 1, 1.5, 10],
    [300, 1, 1, 1, 0, 10],
    ["junk"],
    null,
  ] } } });
  assert.deepEqual(points, [{ t: 100, close: 1.5 }, { t: 200, close: 2 }]);
});

test("price feed carries pool base/quote so chart side is known", () => {
  const prices = parseDexScreenerPrices([
    { chainId: "base", dexId: "uniswap",
      baseToken: { address: WETH }, quoteToken: { address: USDC },
      priceUsd: "1566.96", priceNative: "1567.10",
      liquidity: { usd: 72_018_130 },
      pairAddress: "0x6c561B446416E1A00E8E93E221854d6eA4171372" },
  ]);
  assert.equal(prices[USDC].pairBaseAddress, WETH);
  assert.equal(prices[USDC].pairQuoteAddress, USDC);
  assert.equal(chartSideFor(USDC, prices[USDC]), "quote");
  assert.equal(chartSideFor(WETH, prices[WETH]), "base");
  // Native ETH mirrors WETH's pool shape, so its chart is base-side.
  const ZERO = "0x0000000000000000000000000000000000000000";
  assert.equal(chartSideFor(WETH, prices[ZERO]), "base");
});
