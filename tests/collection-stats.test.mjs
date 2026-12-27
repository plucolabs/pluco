import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activityStatsByCollection,
  collectionKeyOf,
  distinctSellers,
  listedPercent,
  traitFacetsFor,
} from "../lib/market/collection-stats.ts";

function event(overrides = {}) {
  return {
    id: "0xabc:1",
    kind: "sale",
    itemId: "0xAAAA:1",
    collectionName: "Alpha",
    tokenId: 1,
    priceEth: 0.5,
    from: "0x1",
    to: "0x2",
    at: 1000,
    source: "chain",
    ...overrides,
  };
}

test("activity stats count only sales, per collection, with last sale", () => {
  const stats = activityStatsByCollection([
    event(),
    event({ id: "0xabc:2", itemId: "0xaaaa:2", priceEth: 1.5, at: 2000 }),
    event({ id: "0xabc:3", kind: "list", priceEth: 9, at: 3000 }),
    event({ id: "0xabc:4", itemId: "0xbbbb:1", priceEth: null, at: 500 }),
  ]);
  assert.deepEqual(stats.get("0xaaaa"), { sales: 2, volumeEth: 2, lastSaleEth: 1.5, lastSaleAt: 2000 });
  assert.deepEqual(stats.get("0xbbbb"), { sales: 1, volumeEth: 0, lastSaleEth: null, lastSaleAt: null });
  assert.equal(stats.size, 2);
  assert.equal(collectionKeyOf("0xAbC:42"), "0xabc");
});

test("listed percent needs a real supply and clamps at 100", () => {
  assert.equal(listedPercent(5, null), null);
  assert.equal(listedPercent(5, 0), null);
  assert.equal(listedPercent(1, 4), 25);
  assert.equal(listedPercent(10, 4), 100);
});

test("distinct sellers counts listed items only, case-insensitively", () => {
  const items = [
    { priceEth: 1, seller: "0xAAA" },
    { priceEth: 2, seller: "0xaaa" },
    { priceEth: null, seller: "0xbbb" },
    { priceEth: 3, seller: null },
  ];
  assert.equal(distinctSellers(items), 1);
});

test("trait facets group values with counts, most common first", () => {
  const facets = traitFacetsFor([
    { traits: [{ type: "Eyes", value: "Laser" }, { type: "Hat", value: "Cap" }] },
    { traits: [{ type: "Eyes", value: "Laser" }] },
    { traits: [{ type: "Eyes", value: "Calm" }] },
  ]);
  assert.deepEqual(facets, [
    { type: "Eyes", values: [{ value: "Laser", count: 2 }, { value: "Calm", count: 1 }] },
    { type: "Hat", values: [{ value: "Cap", count: 1 }] },
  ]);
  assert.deepEqual(traitFacetsFor([]), []);
});
