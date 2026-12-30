import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

// Curated token list is parsed from source so this test needs no TS loader.
const source = readFileSync(new URL("../lib/tokens.ts", import.meta.url), "utf8");
const entries = [...source.matchAll(/symbol: "([^"]+)", name: "([^"]+)", address: (?:"(0x[0-9a-fA-F]{40})"|NATIVE_ETH), decimals: (\d+), icon: "([^"]+)"/g)]
  .map((m) => ({ symbol: m[1], name: m[2], address: m[3] ?? "0x0000000000000000000000000000000000000000", decimals: Number(m[4]), icon: m[5] }));

test("curated tokens: unique verified-format addresses and sane decimals", () => {
  assert.ok(entries.length >= 50, "expected at least 50 curated tokens");
  assert.equal(new Set(entries.map((t) => t.symbol.toLowerCase())).size, entries.length, "symbols/slugs must be unique");
  assert.equal(new Set(entries.map((t) => t.address.toLowerCase())).size, entries.length);
  for (const token of entries) {
    assert.match(token.address, /^0x[0-9a-fA-F]{40}$/);
    assert.ok(token.decimals >= 0 && token.decimals <= 36);
  }
  for (const symbol of ["ETH", "WETH", "USDC", "USDT", "DAI", "USDbC", "EURC"]) {
    assert.ok(entries.some((t) => t.symbol === symbol), symbol + " missing");
  }
});

test("every curated token has a real official icon image on disk", () => {
  for (const token of entries) {
    const path = new URL("../public" + token.icon, import.meta.url);
    assert.ok(existsSync(path), token.symbol + " icon missing: " + token.icon);
    const bytes = readFileSync(path);
    const isPng = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isWebp = bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP";
    assert.ok(isPng || isWebp, token.symbol + " icon is not a real PNG/WebP image");
    // Lossless WebP: a simple flat logo (WELL) is legitimately ~320 bytes.
    assert.ok(bytes.length > 200, token.symbol + " icon suspiciously small");
  }
});
