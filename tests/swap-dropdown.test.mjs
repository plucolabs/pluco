import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Swap perfection 2026-12-30: token/chain dropdowns instead of listing
// all, BTC flip both ways, picker render cap, rate row.
const src = readFileSync(new URL("../components/market/multi-chain-token-market.tsx", import.meta.url), "utf8");

test("chain selectors are dropdowns, not chip lists", () => {
  assert.match(src, /id="swap-from-chain"/);
  assert.match(src, /id="swap-to-chain"/);
  assert.match(src, /id="picker-chain"/);
  assert.doesNotMatch(src, /aria-label="Pay with chain">\s*\{PAY_CHAIN_IDS\.map/);
});

test("no all-assets grid listing; browse via dropdown picker", () => {
  assert.doesNotMatch(src, /Show all .* assets/);
  assert.doesNotMatch(src, /curatedUi/);
  assert.match(src, /Browse tokens/);
  assert.match(src, /slice\(0, 100\)/);
});

test("flip works both ways including Bitcoin", () => {
  assert.doesNotMatch(src, /to\.chainId !== BITCOIN_CHAIN_ID\) \{ setFrom\(to\)/);
  assert.match(src, /if \(to\) \{ const carried = quote/);
  assert.match(src, /setFrom\(to\); setTo\(from\)/);
});

test("quote details show rate and PLUCO fee disclosure", () => {
  assert.match(src, />Rate</);
  assert.match(src, /feeDisclosureRows\(quote\.estimate\.feeCosts, lifiFeeEnabled === true\)/);
  assert.match(src, /applyLifiFeeParams\(params, lifiFeeEnabled === true\)/);
});
