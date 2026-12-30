import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Live defects 2026-12-30: Originals cover, wallet $0, Polygon RPC,
// background circuitry visibility, centered view.

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("known zero balances are a known $0 total", async () => {
  const { portfolioTotal } = await import("../lib/wallet/prices.ts");
  const zero = portfolioTotal([
    { raw: 0n, decimals: 18, priceUsd: null },
    { raw: 0n, decimals: 6, priceUsd: 1 },
  ]);
  assert.equal(zero.knownUsd, 0);
  assert.equal(zero.knownCount, 2);
  assert.equal(zero.complete, true);
  assert.equal(zero.unpricedCount, 0);
  // Failed reads stay unknown and incomplete, but known zeros remain known.
  const mixed = portfolioTotal([
    { raw: 0n, decimals: 18, priceUsd: null },
    { raw: null, decimals: 18, priceUsd: null },
  ]);
  assert.equal(mixed.knownCount, 1);
  assert.equal(mixed.complete, false);
  assert.equal(mixed.unpricedCount, 1);
});

test("USD value formatter shows $0.00 for zero, dash only for unknown", async () => {
  const { formatUsdValue, formatTokenPrice } = await import("../lib/token-prices.ts");
  assert.equal(formatUsdValue(0), "$0.00");
  assert.equal(formatUsdValue(null), "—");
  assert.equal(formatTokenPrice(0), "—"); // unit price: 0 = no price
  const wallet = read("app/app/wallet/page.tsx");
  assert.match(wallet, /formatUsdValue\(knownTotalUsd\)/);
  assert.match(wallet, /nativeRow\?\.raw === 0n/);
});

test("slow/single-RPC chains have tested fallback endpoints", async () => {
  const { EVM_CHAINS } = await import("../lib/chains.ts");
  for (const chain of EVM_CHAINS) {
    assert.ok(chain.rpcUrls.length >= 2, chain.name + " needs a fallback RPC");
  }
  const polygon = EVM_CHAINS.find((c) => c.chainId === 137);
  assert.ok(polygon.rpcUrls.length >= 3);
  assert.ok(polygon.rpcUrls.includes("https://1rpc.io/matic"));
});

test("catalog cover falls back to collection then token metadata", () => {
  const catalog = read("lib/market/catalog.ts");
  assert.match(catalog, /readContractURI\(collection\.address\)/);
  assert.match(catalog, /readCollectionMetadata\(contractUri, collection\.metadataURI\)/);
  assert.match(catalog, /coverFallback/);
});

test("background circuitry is visibly present and view is centered", () => {
  const css = read("app/globals.css");
  assert.match(css, /\.circuitry-hero \{\n  opacity: \.85;/);
  assert.match(css, /\.circuitry-hero \{ opacity: \.62;/);
  assert.match(css, /main \{\n    display: block;\n    width: 100%;\n    margin-inline: auto;/);
  assert.match(css, /\.wrap \{ width: 100%; max-width: 1440px; margin-inline: auto;/);
  const home = read("components/marketing/market-home.tsx");
  assert.match(home, /mx-auto max-w-\[720px\] text-center/);
  const wallet = read("app/app/wallet/page.tsx");
  assert.match(wallet, /mx-auto w-full max-w-\[620px\]/);
});
