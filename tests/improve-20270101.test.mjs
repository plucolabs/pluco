import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const word = (hex) => hex.padStart(64, "0");

test("LI.FI calldata: real ABI facet call passes, malformed/forbidden rejected", async () => {
  const { validateLifiCalldata, isValidLifiCalldata, MAX_LIFI_CALLDATA_BYTES } =
    await import("../lib/wallet/lifi-calldata.ts");
  // swapTokensSingle-style selector + two ABI words.
  const good = "0x4630a0d8" + word("1") + word("2");
  assert.equal(isValidLifiCalldata(good), true);
  assert.equal(validateLifiCalldata(good).selector, "0x4630a0d8");

  for (const bad of [
    undefined, null, 42, "", "0x", "4630a0d8" + word("1"), // not 0x hex
    "0x4630a0d", // odd-length
    "0x46", // shorter than selector
    "0x00000000" + word("1"), // zero selector
    "0x4630a0d8" + "ab".repeat(10), // not word-aligned
    "0x4630a0d8" + "00".repeat(MAX_LIFI_CALLDATA_BYTES), // oversized
  ]) {
    assert.equal(isValidLifiCalldata(bad), false, String(bad).slice(0, 40));
  }
  // Approval/transfer/permit selectors aimed at the diamond are not routes.
  for (const selector of ["095ea7b3", "a9059cbb", "23b872dd", "a22cb465", "d505accf", "87517c45"]) {
    const verdict = validateLifiCalldata("0x" + selector + word("1") + word("2"));
    assert.equal(verdict.ok, false, selector);
    assert.match(verdict.reason, /not a swap route/);
  }
});

test("LI.FI calldata guard is wired at quote time and again before signing", () => {
  const component = read("components/market/multi-chain-token-market.tsx");
  assert.match(component, /isValidLifiCalldata\(result\.transactionRequest\.data\)/);
  assert.match(component, /validateLifiCalldata\(quote\.transactionRequest\.data\)/);
  assert.doesNotMatch(component, /\/\^0x\[0-9a-fA-F\]\+\$\/\.test\(result\.transactionRequest\.data/);
  // 0.5% integrator fee wiring untouched.
  assert.match(component, /applyLifiFeeParams\(params, lifiFeeEnabled === true\)/);
});

test("launch uploads artwork once: republish reuses published image URLs", () => {
  const storage = read("lib/artwork-storage.ts");
  assert.match(storage, /uploadCollectionProfileDetailed/);
  assert.match(storage, /coverImage: profile\.image \?\? null/);
  const fields = read("components/creator/collection-profile-fields.tsx");
  assert.match(fields, /publishCollectionProfileDetailed/);
  const launch = read("app/launch/page.tsx");
  assert.match(launch, /publishCollectionProfileDetailed\(name\.trim\(\), profile\)/);
  // Post-deploy republish strips files and passes the published URLs back.
  assert.match(launch, /logoFile: null, bannerFile: null, coverImage: publishedImages\.coverImage/);
  assert.doesNotMatch(launch, /publishCollectionProfile\(/);
});

test("collection and item pages server-render real body copy", () => {
  const collection = read("app/collections/[address]/page.tsx");
  assert.match(collection, /aria-label="About this collection"/);
  assert.match(collection, /About \{title\}/);
  assert.match(collection, /basescan\.org\/address\//);
  const item = read("app/items/[id]/page.tsx");
  assert.match(item, /aria-label="About this artwork"/);
  assert.match(item, /About \{title\}/);
  assert.match(item, /truncateMetadataText\(item\.collectionName, 80\)/);
});

test("collection/item loading states are dimension-matched skeletons (CLS)", () => {
  const collection = read("components/market/collection-detail.tsx");
  assert.match(collection, /h-\[180px\] animate-pulse border-b border-line bg-surface-2 sm:h-\[228px\]/);
  assert.match(collection, /aria-busy="true"/);
  const item = read("components/market/item-detail.tsx");
  assert.match(item, /aspect-square animate-pulse rounded-3xl/);
  const itemPage = read("app/items/[id]/page.tsx");
  assert.match(itemPage, /aspect-square animate-pulse rounded-3xl/);
  assert.doesNotMatch(itemPage, /Loading item…<\/p>\}>/);
});
