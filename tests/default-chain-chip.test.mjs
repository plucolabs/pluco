import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("wallet/trade EVM default chain is Ethereum", () => {
  assert.match(read("lib/chains.ts"), /DEFAULT_EVM_CHAIN_ID = 1/);
  assert.match(read("lib/wallet/network-picker.ts"), /Ethereum first/);
  assert.match(read("app/app/wallet/page.tsx"), /useState<number>\(1\)/);
  assert.doesNotMatch(read("app/app/wallet/page.tsx"), /setReceiveChain\(8453\)/);
  assert.match(read("components/account/wallet-hub.tsx"), /useState<number>\(1\)/);
  const trade = read("components/market/multi-chain-token-market.tsx");
  assert.match(trade, /DEFAULT_CHAIN = 1/);
  assert.match(trade, /useState<Token>\(nativeDefaultToken\)/);
  assert.match(trade, /useState<number>\(DEFAULT_CHAIN\)/);
  assert.match(read("components/account/wallet-send.tsx"), /asset\.chainId === 1/);
});

test("network selector is one collapsed chip, not all networks visible", () => {
  const ui = read("components/account/network-picker.tsx");
  assert.match(ui, /useState\(false\)/);
  assert.match(ui, /aria-expanded=\{open\}/);
  assert.match(ui, /\{open \? \(/);
  assert.doesNotMatch(ui, /flex flex-wrap/);
});
