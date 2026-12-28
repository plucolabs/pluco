import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buyPreflight,
  cheapestByPriceWei,
  excludeWashSales,
  isCheaperWei,
  isWashSale,
} from "../lib/market/display-core.ts";
import {
  duplicateNameKeys,
  isRegisteredCollection,
  rankCollections,
  searchPatternRoutes,
} from "../lib/search-core.ts";
import { classifyTxError } from "../lib/tx-errors.ts";

const A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const C = "0xcccccccccccccccccccccccccccccccccccccccc";

const collection = (overrides) => ({
  key: A, name: "Alpha", category: "Art", address: A, artist: B,
  floorEth: 0.1, listedCount: 3, itemCount: 10, ownerCount: null,
  source: "chain", description: "Registered on Base through the PLUCO registry.",
  volumeEth: 1, ...overrides,
});

test("wash sales are excluded only when seller and buyer are known and equal", () => {
  const sale = (from, to) => ({ kind: "sale", from, to });
  assert.equal(isWashSale(sale(A, A.toUpperCase().replace("0X", "0x"))), true);
  assert.equal(isWashSale(sale(A, B)), false);
  assert.equal(isWashSale(sale(A, null)), false);
  assert.equal(isWashSale({ kind: "list", from: A, to: A }), false);
  assert.deepEqual(
    excludeWashSales([sale(A, A), sale(A, B), { kind: "mint", from: null, to: A }]).length,
    2
  );
});

test("buy preflight is exact wei, with unknown gas labelled", () => {
  const price = 1_000_000_000_000_000_000n;
  assert.deepEqual(buyPreflight(price, price, 0n), {
    neededWei: price, shortfallWei: 0n, ok: true, gasKnown: true,
  });
  const short = buyPreflight(price - 5n, price, 10n);
  assert.equal(short.ok, false);
  assert.equal(short.shortfallWei, 15n);
  assert.equal(short.neededWei, price + 10n);
  const unknownGas = buyPreflight(price, price, null);
  assert.equal(unknownGas.gasKnown, false);
  assert.equal(unknownGas.neededWei, price);
});

test("cheapest listing compares wei, not float ETH", () => {
  // These two prices are the same float ETH but different wei.
  const rows = [
    { id: "a", priceWei: "1000000000000000001" },
    { id: "b", priceWei: "1000000000000000000" },
    { id: "c", priceWei: null },
  ];
  assert.equal(cheapestByPriceWei(rows).id, "b");
  assert.equal(isCheaperWei("999", "1000"), true);
  assert.equal(isCheaperWei("1000", "1000"), false);
  assert.equal(isCheaperWei("1000", null), true);
});

test("exact-name duplicates: registered outranks unregistered copy despite volume", () => {
  const registered = collection({ volumeEth: 1, listedCount: 2 });
  const copy = collection({
    key: C, address: C, artist: null, volumeEth: 999, listedCount: 50,
    description: "Unregistered contract with active listings.",
  });
  assert.equal(isRegisteredCollection(registered), true);
  assert.equal(isRegisteredCollection(copy), false);
  assert.deepEqual(rankCollections("Alpha", [copy, registered]).map((c) => c.key), [A, C]);
  assert.deepEqual([...duplicateNameKeys([registered, copy])].sort(), [A, C]);
  // Exact contract address wins outright.
  assert.equal(rankCollections(C, [registered, copy])[0].key, C);
});

test("address and item-id patterns route directly", () => {
  assert.deepEqual(searchPatternRoutes(A).map((r) => r.kind), ["collection", "profile"]);
  assert.equal(searchPatternRoutes(A)[0].href, "/collections/" + A + "/");
  const item = searchPatternRoutes(B + ":007");
  assert.equal(item[0].kind, "item");
  assert.equal(item[0].href, "/items/" + encodeURIComponent(B + ":7") + "/");
  assert.equal(searchPatternRoutes("alpha art"), null);
  assert.equal(searchPatternRoutes("0x123"), null);
});

test("chain-switch rejection classifies separately from signature rejection", () => {
  const tagged = Object.assign(new Error("User rejected the request"), { code: "CHAIN_SWITCH_REJECTED" });
  assert.equal(classifyTxError(tagged).kind, "chain-switch");
  assert.match(classifyTxError(tagged).message, /network switch to Base/i);
  assert.equal(
    classifyTxError(new Error("wallet_switchEthereumChain: user rejected")).kind,
    "chain-switch"
  );
  assert.equal(classifyTxError({ code: 4001 }).kind, "rejected");
});
