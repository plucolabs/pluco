import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("custom tokens never inherit symbol-keyed CoinGecko prices", () => {
  const prices = read("lib/wallet/prices.ts");
  assert.match(prices, /symbolTrusted\?: boolean/);
  assert.match(prices, /assets\.filter\(\(a\) => a\.symbolTrusted\)/);
  assert.match(prices, /if \(!asset\.symbolTrusted\) continue;/);
  // Extra (custom) assets are pushed without symbolTrusted.
  assert.match(prices, /for \(const asset of extra\) push\(asset\);/);
});

test("swap quoting waits for fee config (no fee-free quote disclosed as fee-included)", () => {
  const swap = read("components/market/multi-chain-token-market.tsx");
  assert.match(swap, /useState<boolean \| null>\(null\)/);
  assert.match(swap, /if \(lifiFeeEnabled === null\)/);
  assert.match(swap, /applyLifiFeeParams\(params, lifiFeeEnabled === true\)/);
});

test("flip carries quoted output across assets (never a stale amount)", () => {
  const swap = read("components/market/multi-chain-token-market.tsx");
  assert.match(swap, /const carried = quote \? formatUnits\(BigInt\(quote\.estimate\.toAmount\)/);
  assert.match(swap, /setFrom\(to\); setTo\(from\); setAmount\(sanitizeAmountInput\(carried, to\.decimals\)\)/);
});

test("explore does not render empty state under results", () => {
  const explore = read("app/app/explore/page.tsx");
  assert.match(explore, /\{rows\.length \? null : loading \? \(/);
});

test("wallet total dedupes custom tokens already curated", () => {
  const wallet = read("app/app/wallet/page.tsx");
  assert.match(wallet, /if \(curatedKeys\.has\(key\)\) continue;/);
  assert.match(wallet, /unknown, not zero/);
});

test("launch mint fee fixed 2.5% to PLUCO treasury", () => {
  const launch = read("app/launch/page.tsx");
  assert.match(launch, /PLUCO mint fee is fixed at 2\.5%/);
  assert.match(launch, /value="250"\s+readOnly/);
});

test("supabase client never parses session from URL", () => {
  assert.match(read("lib/supabase.ts"), /detectSessionInUrl: false/);
});

test("vendor installer pins hashes and rejects traversal", () => {
  const vendor = read("scripts/install-vendor-packages.mjs");
  assert.match(vendor, /sha256: "[0-9a-f]{64}"/);
  assert.match(vendor, /entry escapes target/);
  assert.match(vendor, /integrity mismatch/);
});

test("csp report sink allowlists directives and caps map", () => {
  const route = read("app/api/csp-report/route.ts");
  assert.match(route, /DIRECTIVES\.has\(token\)/);
  assert.match(route, /while \(logWindows\.size > 64\)/);
});
