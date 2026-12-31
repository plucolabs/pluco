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
  assert.match(css, /filter: brightness\(1\.5\) contrast\(1\.05\);/); assert.doesNotMatch(css, /brightness\(4\)/); assert.match(css, /\.circuitry-veil \{/);
  assert.match(css, /\.circuitry-hero \{\n  opacity: \.9;/);
  assert.match(css, /\.circuitry-hero \{ opacity: \.85;/); assert.match(read("components/marketing/market-home.tsx"), /circuitry-veil/);
  assert.match(css, /main \{\n    display: block;\n    width: 100%;\n    margin-inline: auto;/);
  assert.match(css, /\.wrap \{ width: 100%; max-width: 1440px; margin-inline: auto;/);
  const home = read("components/marketing/market-home.tsx");
  assert.match(home, /mx-auto max-w-\[720px\] text-center/);
  const wallet = read("app/app/wallet/page.tsx");
  assert.match(wallet, /mx-auto w-full max-w-\[620px\]/);
});

test("failing chains use official RPC primaries, wallet reads are pooled", async () => {
  const { EVM_CHAINS } = await import("../lib/chains.ts");
  const primary = (id) => EVM_CHAINS.find((c) => c.chainId === id).rpcUrls[0];
  assert.equal(primary(59144), "https://rpc.linea.build");
  assert.equal(primary(324), "https://mainnet.era.zksync.io");
  assert.equal(primary(57073), "https://rpc-gel.inkonchain.com");
  assert.equal(primary(1329), "https://evm-rpc.sei-apis.com");
  assert.equal(primary(14), "https://flare-api.flare.network/ext/C/rpc");
  assert.equal(primary(747474), "https://rpc.katana.network");
  assert.equal(primary(137), "https://polygon-bor-rpc.publicnode.com");
  const wallet = read("app/app/wallet/page.tsx");
  assert.match(wallet, /mapWithConcurrency\(EVM_CHAINS, 4,/);
  const rpc = read("lib/rpc.ts");
  assert.match(rpc, /RPC_TIMEOUT_MS = 15_000/);
  const multi = read("lib/wallet/multichain.ts");
  assert.match(multi, /native balance could not be read/);
  assert.match(multi, /token balances could not be read/);
});

test("mapWithConcurrency bounds parallelism and preserves order", async () => {
  const { mapWithConcurrency } = await import("../lib/wallet/multichain.ts");
  let active = 0;
  let peak = 0;
  const out = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7, 8], 3, async (n) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return n * 2;
  });
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12, 14, 16]);
  assert.ok(peak <= 3, "peak " + peak);
});

test("every curated chain/token address has a valid checksum", async () => {
  const { EVM_CHAINS, CHAIN_TOKENS } = await import("../lib/chains.ts");
  const { getAddress } = await import("ethers");
  for (const chain of EVM_CHAINS) {
    for (const address of [chain.wrappedNative, chain.multicallAddress]) {
      if (address) assert.equal(getAddress(address), address, chain.name);
    }
  }
  for (const tokens of Object.values(CHAIN_TOKENS)) {
    for (const token of tokens) {
      if (token.address.startsWith("0x")) assert.equal(getAddress(token.address), token.address, token.symbol);
    }
  }
});
