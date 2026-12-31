import assert from "node:assert/strict";
import { test } from "node:test";
import { v1SaleBreakdown } from "../lib/market/sale-math.ts";
import { safeMetadataHref } from "../lib/market/uri.ts";
import { addOffer, bestOffer, duplicateOffer, loadOffers, parseOffers } from "../lib/market/offers.ts";
import { isNonZeroAddress } from "../lib/chain-config.ts";

test("V1 sale math caps royalty at gross and flags the underflow revert", () => {
  // price 1 ETH, fee 2.5%, royalty 7.5%: settles.
  const ok = v1SaleBreakdown(10n ** 18n, 250, 75_000_000_000_000_000n);
  assert.equal(ok.feeWei, 25_000_000_000_000_000n);
  assert.equal(ok.royaltyWei, 75_000_000_000_000_000n);
  assert.equal(ok.sellerWei, 900_000_000_000_000_000n);
  assert.equal(ok.wouldRevert, false);

  // Royalty above gross is capped at gross, then seller underflows by fee.
  const capped = v1SaleBreakdown(100n, 250, 500n);
  assert.equal(capped.royaltyWei, 100n);
  assert.equal(capped.wouldRevert, true);
  assert.equal(capped.sellerWei, null);

  // Royalty between price-fee and price: buy would revert on V1.
  const revert = v1SaleBreakdown(10_000n, 250, 9_900n);
  assert.equal(revert.feeWei, 250n);
  assert.equal(revert.wouldRevert, true);
  assert.equal(revert.sellerWei, null);

  // Exactly price-fee settles with seller 0.
  const edge = v1SaleBreakdown(10_000n, 250, 9_750n);
  assert.equal(edge.wouldRevert, false);
  assert.equal(edge.sellerWei, 0n);
});

test("metadata hrefs allow only https and ipfs", () => {
  assert.equal(safeMetadataHref("https://example.com/meta.json"), "https://example.com/meta.json");
  assert.match(safeMetadataHref("ipfs://bafyaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/meta.json"), /^https:\/\//);
  for (const bad of ["http://example.com/x", "javascript:alert(1)", "data:text/html,hi", "", "  "]) {
    assert.equal(safeMetadataHref(bad), "");
  }
});

test("local offers keep exact wei, expiry and duplicate detection", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  // 0.00001 ETH must not round to zero at 4dp.
  addOffer(storage, { collectionKey: "a", collectionName: "A", itemId: "a:1", tokenId: 1, priceEth: 0.00001, from: "0xA", at: 2_000_000_000 });
  const saved = loadOffers(storage);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].priceWei, "10000000000000");
  assert.ok(saved[0].expiresAt > Math.floor(Date.now() / 1000));
  assert.equal(duplicateOffer(saved, { itemId: "a:1", collectionKey: "a", from: "0xa" })?.id, saved[0].id);
  assert.equal(duplicateOffer(saved, { itemId: "a:2", collectionKey: "a", from: "0xa" }), null);
  assert.equal(bestOffer(saved).priceWei, "10000000000000");

  // Expired rows are dropped on read; legacy rows without wei derive it.
  const rows = parseOffers(JSON.stringify([
    { id: "expired", itemId: "a:1", collectionKey: "a", collectionName: "A", tokenId: 1, priceEth: 1, priceWei: "1000000000000000000", from: "0xa", at: 1, expiresAt: 2 },
    { id: "legacy", itemId: "a:1", collectionKey: "a", collectionName: "A", tokenId: 1, priceEth: 0.00001, from: "0xb", at: 1 },
  ]));
  assert.deepEqual(rows.map((r) => r.id), ["legacy"]);
  assert.equal(rows[0].priceWei, "10000000000000");
  assert.equal(rows[0].expiresAt, null);
});

test("zero address is never a valid contract config value", () => {
  assert.equal(isNonZeroAddress("0x0000000000000000000000000000000000000000"), false);
  assert.equal(isNonZeroAddress("0x0bbdc74bd7144a32f29196753fd7727995df8e3c"), true);
  assert.equal(isNonZeroAddress("nope"), false);
  assert.equal(isNonZeroAddress(undefined), false);
});
