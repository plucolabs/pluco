import assert from "node:assert/strict";
import { test } from "node:test";
import { filterSortPortfolio, parseBalance, parsePortfolioPrefs } from "../lib/portfolio-core.ts";
import { rankCollections, rankTokens } from "../lib/search-core.ts";
import { deriveAlerts } from "../lib/alerts-core.ts";
import { collectionAddressFromWatchId, collectionWatchId, isCollectionWatchId } from "../lib/watchlist.ts";

test("portfolio held-only hides zeros, keeps unknown reads, sorts by USD value", () => {
  const rows = [
    { symbol: "USDC", name: "USD Coin", balance: 50, usd: 50 },
    { symbol: "DEGEN", name: "Degen", balance: 0, usd: 0 },
    { symbol: "AERO", name: "Aerodrome", balance: null, usd: null },
    { symbol: "ETH", name: "Ether", balance: 0.1, usd: 157 },
  ];
  assert.deepEqual(
    filterSortPortfolio(rows, { heldOnly: true, sort: "value" }).map((r) => r.symbol),
    ["ETH", "USDC", "AERO"]
  );
  assert.deepEqual(
    filterSortPortfolio(rows, { heldOnly: false, sort: "name" }).map((r) => r.symbol),
    ["AERO", "DEGEN", "ETH", "USDC"]
  );
  assert.equal(parseBalance("1,234.5"), 1234.5);
  assert.equal(parseBalance("—"), null);
  assert.deepEqual(parsePortfolioPrefs('{"heldOnly":false,"sort":"name"}'), { heldOnly: false, sort: "name" });
  assert.deepEqual(parsePortfolioPrefs("junk"), { heldOnly: true, sort: "value" });
});

test("search ranks exact token symbol first and collections by match then volume", () => {
  const tokens = [
    { symbol: "WETH", name: "Wrapped Ether", address: "0x4200", decimals: 18, icon: "/tokens/eth.png", kind: "wrapped" },
    { symbol: "ETH", name: "Ether", address: "0x0000", decimals: 18, icon: "/tokens/eth.png", kind: "native" },
    { symbol: "VIRTUAL", name: "Virtuals Protocol", address: "0x0b3e", decimals: 18, icon: "/tokens/virtual.png", kind: "major" },
  ];
  assert.equal(rankTokens("eth", tokens)[0].symbol, "ETH");
  assert.equal(rankTokens("virt", tokens)[0].symbol, "VIRTUAL");
  assert.deepEqual(rankTokens("zzz", tokens), []);

  const collections = [
    { key: "0xa", name: "Alpha Art", category: "Art", address: "0xa", artist: null, floorEth: 0.5, listedCount: 3, itemCount: 10, ownerCount: null, source: "chain", description: "", volumeEth: 2 },
    { key: "0xb", name: "Alpha Prime", category: "Art", address: "0xb", artist: null, floorEth: 0.2, listedCount: 9, itemCount: 10, ownerCount: null, source: "chain", description: "", volumeEth: 20 },
    { key: "0xc", name: "Beta", category: "Art", address: null, artist: null, floorEth: null, listedCount: 0, itemCount: null, ownerCount: null, source: "chain", description: "", volumeEth: null },
  ];
  assert.deepEqual(rankCollections("alpha", collections).map((c) => c.name), ["Alpha Prime", "Alpha Art"]);
});

test("collection watch ids round-trip and floor drops alert", () => {
  const address = "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const id = collectionWatchId(address);
  assert.equal(id, "collection:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  assert.equal(isCollectionWatchId(id), true);
  assert.equal(collectionAddressFromWatchId(id), "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  assert.equal(collectionAddressFromWatchId("0xaaaa:1"), null);

  const event = (overrides) => ({
    id: "e", kind: "list", itemId: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:1",
    collectionName: "Alpha", tokenId: 1, priceEth: 1, from: "0xseller", to: null,
    at: 1000, source: "chain", ...overrides,
  });
  const alerts = deriveAlerts(
    [
      event({ id: "new-floor", tokenId: 2, priceEth: 0.8, at: 2000 }),
      event({ id: "first", tokenId: 1, priceEth: 1, at: 1000 }),
      event({ id: "sale", kind: "sale", tokenId: 3, priceEth: 0.9, at: 3000 }),
      event({ id: "other", itemId: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb:1", priceEth: 0.1, at: 4000 }),
    ],
    [id],
    null
  );
  assert.deepEqual(alerts.map((a) => a.id), ["new-floor", "first", "sale"]);
  assert.equal(alerts[0].floorDrop, true);
  assert.equal(alerts[0].reason, "collection");
  assert.match(alerts[0].text, /floor dropped/);
  assert.equal(alerts[1].floorDrop, false);
});
