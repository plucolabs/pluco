import assert from "node:assert/strict";
import { test } from "node:test";
import { ETH_USD_CACHE_MS, ETH_USD_ENDPOINT, formatUsd, parseEthUsdResponse } from "../lib/eth-price.ts";
import { WATCHLIST_EVENT, WATCHLIST_STORAGE_KEY, isWatched, parseWatchlist, toggleWatch } from "../lib/watchlist.ts";

test("CoinGecko payloads parse only with a finite positive USD rate", () => {
  assert.equal(parseEthUsdResponse({ ethereum: { usd: 3123.45 } }), 3123.45);
  assert.equal(parseEthUsdResponse({ ethereum: { usd: 1 } }), 1);
  for (const payload of [
    null,
    undefined,
    "3123",
    3123,
    [],
    {},
    { ethereum: null },
    { ethereum: {} },
    { ethereum: { usd: "3123.45" } },
    { ethereum: { usd: 0 } },
    { ethereum: { usd: -10 } },
    { ethereum: { usd: Number.NaN } },
    { ethereum: { usd: Infinity } },
    { bitcoin: { usd: 90000 } },
  ]) {
    assert.equal(parseEthUsdResponse(payload), null, JSON.stringify(payload));
  }
});

test("the rate source is CoinGecko simple/price, cached for a minute", () => {
  assert.equal(
    ETH_USD_ENDPOINT,
    "https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd"
  );
  assert.equal(ETH_USD_CACHE_MS, 60_000);
});

test("USD formatting scales decimals with magnitude and groups thousands", () => {
  assert.equal(formatUsd(1, 3000), "$3,000");
  assert.equal(formatUsd(2.5, 2000), "$5,000");
  assert.equal(formatUsd(0.5, 3000), "$1,500");
  assert.equal(formatUsd(0.05, 3000), "$150.00");
  assert.equal(formatUsd(0.001, 3000), "$3.00");
  assert.equal(formatUsd(0.333, 3000), "$999.00");
  assert.equal(formatUsd(0.0001, 3000), "$0.30");
  assert.equal(formatUsd(0, 3000), "$0.00");
  assert.equal(formatUsd(0.000001, 3000), "<$0.01");
  assert.equal(formatUsd(123.456, 3000), "$370,368");
});

test("USD formatting is null, never invented, when inputs are unusable", () => {
  assert.equal(formatUsd(null, 3000), null);
  assert.equal(formatUsd(undefined, 3000), null);
  assert.equal(formatUsd(1, null), null);
  assert.equal(formatUsd(1, undefined), null);
  assert.equal(formatUsd(1, 0), null);
  assert.equal(formatUsd(1, -3000), null);
  assert.equal(formatUsd(-1, 3000), null);
  assert.equal(formatUsd(Number.NaN, 3000), null);
  assert.equal(formatUsd(1, Number.NaN), null);
  assert.equal(formatUsd(Infinity, 3000), null);
  assert.equal(formatUsd(1, Infinity), null);
});

test("watchlist storage keys stay stable", () => {
  assert.equal(WATCHLIST_STORAGE_KEY, "pluco:watchlist:v1");
  assert.equal(WATCHLIST_EVENT, "pluco:watchlist");
});

test("stored watchlists parse to clean deduped id lists", () => {
  assert.deepEqual(parseWatchlist(null), []);
  assert.deepEqual(parseWatchlist(undefined), []);
  assert.deepEqual(parseWatchlist(""), []);
  assert.deepEqual(parseWatchlist("not json"), []);
  assert.deepEqual(parseWatchlist("{}"), []);
  assert.deepEqual(parseWatchlist('"a:1"'), []);
  assert.deepEqual(parseWatchlist('["a:1","b:2"]'), ["a:1", "b:2"]);
  assert.deepEqual(parseWatchlist('["a:1","a:1"," b:2 ","",42,null,{"id":"c:3"}]'), ["a:1", "b:2"]);
  assert.deepEqual(parseWatchlist(["a:1", "a:1", 7, "b:2"]), ["a:1", "b:2"]);
  assert.deepEqual(parseWatchlist(42), []);
});

test("toggling adds, removes and never mutates the input list", () => {
  const list = ["a:1"];
  assert.deepEqual(toggleWatch(list, "b:2"), ["a:1", "b:2"]);
  assert.deepEqual(toggleWatch(list, "a:1"), []);
  assert.deepEqual(toggleWatch(list, " a:1 "), []);
  assert.deepEqual(toggleWatch(list, ""), ["a:1"]);
  assert.deepEqual(toggleWatch([], "a:1"), ["a:1"]);
  assert.deepEqual(list, ["a:1"]);
});

test("isWatched matches exact ids only", () => {
  assert.equal(isWatched(["a:1", "b:2"], "a:1"), true);
  assert.equal(isWatched(["a:1", "b:2"], " b:2 "), true);
  assert.equal(isWatched(["a:1"], "a:10"), false);
  assert.equal(isWatched([], "a:1"), false);
  assert.equal(isWatched(["a:1"], ""), false);
});
