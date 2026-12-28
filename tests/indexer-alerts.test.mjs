import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aggregateLifetime,
  coveragePercent,
  emptyIndex,
  isComplete,
  mergeEvents,
  nextChunk,
  parseIndexCache,
  priceHistoryFor,
} from "../lib/market/indexer-core.ts";
import { deriveAlerts, parseSeen, unseenAlerts } from "../lib/alerts-core.ts";

function event(overrides = {}) {
  return {
    id: "0xabc:1",
    kind: "sale",
    itemId: "0xaaaa:1",
    collectionName: "Alpha",
    tokenId: 1,
    priceEth: 1,
    feeEth: 0.025,
    royaltyEth: 0.075,
    from: "0xseller",
    to: "0xbuyer",
    at: 1000,
    source: "chain",
    ...overrides,
  };
}

test("nextChunk starts at head, refreshes upward, then backfills to deployment", () => {
  assert.deepEqual(nextChunk(emptyIndex(), 1000, 100), { fromBlock: 901, toBlock: 1000 });
  const cache = { scannedFrom: 901, scannedTo: 1000, deploymentBlock: 0 };
  assert.deepEqual(nextChunk(cache, 1050, 100), { fromBlock: 1001, toBlock: 1050 });
  assert.deepEqual(nextChunk({ ...cache, scannedTo: 1050 }, 1050, 100), { fromBlock: 801, toBlock: 900 });
  assert.equal(nextChunk({ scannedFrom: 0, scannedTo: 1050, deploymentBlock: 0 }, 1050, 100), null);
});

test("mergeEvents dedupes by id and sorts newest first", () => {
  const merged = mergeEvents(
    [event({ id: "a", at: 10 }), event({ id: "b", at: 20 })],
    [event({ id: "b", at: 20, priceEth: 2 }), event({ id: "c", at: 30 })]
  );
  assert.deepEqual(merged.map((e) => e.id), ["c", "b", "a"]);
  assert.equal(merged[1].priceEth, 2);
});

test("aggregateLifetime sums sales/fees/royalties and per-collection volume", () => {
  const stats = aggregateLifetime([
    event({ id: "a", priceEth: 2, feeEth: 0.05, royaltyEth: 0.15, at: 2000 }),
    event({ id: "b", priceEth: 1, feeEth: 0.025, royaltyEth: 0.075, at: 1000 }),
    event({ id: "c", kind: "list", priceEth: 5, feeEth: null, royaltyEth: null }),
    event({ id: "d", itemId: "0xbbbb:2", priceEth: 0.5, feeEth: 0.0125, royaltyEth: 0 }),
  ]);
  assert.equal(stats.sales, 3);
  assert.equal(stats.volumeEth, 3.5);
  assert.ok(Math.abs(stats.feesEth - 0.0875) < 1e-12);
  assert.equal(stats.byCollection.get("0xaaaa").sales, 2);
  assert.equal(stats.byCollection.get("0xaaaa").volumeEth, 3);
  assert.equal(stats.byCollection.get("0xaaaa").lastSaleEth, 2);
});

test("parseIndexCache rejects garbage and coverage math is honest", () => {
  assert.deepEqual(parseIndexCache("not json"), emptyIndex());
  assert.deepEqual(parseIndexCache(null), emptyIndex());
  const cache = { ...emptyIndex(), scannedFrom: 501, scannedTo: 1000, deploymentBlock: 0, updatedAt: Date.now() };
  assert.equal(isComplete(cache), false);
  assert.ok(Math.abs(coveragePercent(cache) - (500 / 1001) * 100) < 0.01);
  assert.equal(isComplete({ ...cache, scannedFrom: 0 }), true);
  assert.equal(coveragePercent(emptyIndex()), null);
});

test("priceHistoryFor keeps list/update/sale points oldest first for one item", () => {
  const points = priceHistoryFor(
    [
      event({ id: "a", kind: "sale", priceEth: 2, at: 300 }),
      event({ id: "b", kind: "list", priceEth: 1, at: 100 }),
      event({ id: "c", kind: "offer", priceEth: 9, at: 200 }),
      event({ id: "d", itemId: "0xbbbb:1", kind: "sale", priceEth: 7, at: 50 }),
    ],
    "0xaaaa:1"
  );
  assert.deepEqual(points.map((p) => [p.t, p.p, p.kind]), [[100, 1, "list"], [300, 2, "sale"]]);
});

test("deriveAlerts covers watched items and own-account events only", () => {
  const alerts = deriveAlerts(
    [
      event({ id: "a", kind: "sale" }),
      event({ id: "b", kind: "offer", itemId: "0xbbbb:2", from: "0xME", to: null }),
      event({ id: "c", kind: "sale", itemId: "0xcccc:3", from: "0xother", to: "0xsomeone" }),
      event({ id: "d", kind: "mint" }),
    ],
    ["0xAAAA:1"],
    "0xme"
  );
  assert.deepEqual(alerts.map((a) => a.id), ["a", "b"]);
  assert.equal(alerts[0].reason, "watched");
  assert.equal(alerts[1].reason, "yours");
  assert.match(alerts[0].text, /Alpha #1 sold for 1 ETH/);
});

test("seen-state parsing and unseen filtering", () => {
  assert.deepEqual(parseSeen('["a", 1, "b"]'), ["a", "b"]);
  assert.deepEqual(parseSeen("junk"), []);
  const alerts = deriveAlerts([event({ id: "a" }), event({ id: "b" })], ["0xaaaa:1"], null);
  assert.deepEqual(unseenAlerts(alerts, ["a"]).map((a) => a.id), ["b"]);
});
