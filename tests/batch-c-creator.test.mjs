import assert from "node:assert/strict";
import { test } from "node:test";
import {
  validatedNextPath, nextFromSearch, launchFingerprint, priceOutlier,
  expiryCountdown, offerPageOffsets, parseUnknownLocks,
  classifyCollection, uriAlreadyMinted,
} from "../components/creator/batch-c-core.ts";

test("validated next keeps same-site paths, rejects off-site tricks", () => {
  assert.equal(validatedNextPath("/launch/"), "/launch/");
  assert.equal(validatedNextPath("/mint?collection=0xabc"), "/mint?collection=0xabc");
  assert.equal(validatedNextPath("https://evil.example/launch"), "/");
  assert.equal(validatedNextPath("//evil.example"), "/");
  assert.equal(validatedNextPath("/\\evil.example"), "/");
  assert.equal(validatedNextPath("/%2fevil.example"), "/");
  assert.equal(validatedNextPath("/connect/?next=/launch"), "/");
  assert.equal(validatedNextPath(null, "/studio"), "/studio");
  assert.equal(nextFromSearch("?next=%2Fsell%2F", "/"), "/sell/");
  assert.equal(nextFromSearch("?next=https%3A%2F%2Fevil.example", "/launch"), "/launch");
});

test("launch fingerprint is normalization-stable and change-sensitive", () => {
  const base = { name: " Art ", symbol: "art", supply: "100", price: "0.005", perWallet: "3", feeBps: "250", treasury: "0xABC", royaltyReceiver: "0xDEF", category: "Digital Art" };
  assert.equal(launchFingerprint(base), launchFingerprint({ ...base, name: "art", symbol: "ART", treasury: "0xabc" }));
  assert.notEqual(launchFingerprint(base), launchFingerprint({ ...base, price: "0.006" }));
});

test("price outlier vs floor", () => {
  assert.equal(priceOutlier(11n, 1n), "high");
  assert.equal(priceOutlier(1n, 11n), "low");
  assert.equal(priceOutlier(5n, 1n), null);
  assert.equal(priceOutlier(5n, null), null);
  assert.equal(priceOutlier(0n, 1n), null);
});

test("expiry countdown", () => {
  const now = 1_700_000_000_000;
  assert.equal(expiryCountdown(BigInt(1_700_000_000 - 5), now), "expired");
  assert.equal(expiryCountdown(BigInt(1_700_000_000 + 3600), now), "in 1h 0m");
  assert.equal(expiryCountdown(BigInt(1_700_000_000 + 2 * 86400 + 3600), now), "in 2d 1h");
});

test("offer pagination pages beyond newest 50, bounded", () => {
  assert.deepEqual(offerPageOffsets(0n), { offsets: [], truncated: false });
  assert.deepEqual(offerPageOffsets(120n, 50, 20).offsets, [0n, 50n, 100n]);
  const big = offerPageOffsets(5000n, 50, 20);
  assert.equal(big.offsets.length, 20);
  assert.equal(big.truncated, true);
});

test("unknown lock parsing rejects junk", () => {
  const hash = "0x" + "a".repeat(64);
  assert.equal(parseUnknownLocks(JSON.stringify([{ hash, action: "make", scope: "offers:x:1", createdAt: 1 }])).length, 1);
  assert.equal(parseUnknownLocks(JSON.stringify([{ hash: "nope", action: "make", scope: "s", createdAt: 1 }])).length, 0);
  assert.equal(parseUnknownLocks("junk").length, 0);
  assert.equal(parseUnknownLocks(null).length, 0);
});

test("collection classification: V1, V2, PLUCOCollection, unknown", () => {
  const v1 = classifyCollection({ saleOpen: true, mintPrice: true, totalMinted: true, totalSupply: false, maxSupplyConst: false, proceedsBalance: false, feeBps: true });
  assert.equal(v1.kind, "originals"); assert.equal(v1.withdraw, "address"); assert.equal(v1.paidMint, true);
  const v2 = classifyCollection({ saleOpen: true, mintPrice: true, totalMinted: true, totalSupply: false, maxSupplyConst: false, proceedsBalance: true, feeBps: true });
  assert.equal(v2.kind, "originals-v2"); assert.equal(v2.withdraw, "proceeds");
  const pluco = classifyCollection({ saleOpen: false, mintPrice: false, totalMinted: false, totalSupply: true, maxSupplyConst: true, proceedsBalance: false, feeBps: false });
  assert.equal(pluco.kind, "pluco-collection");
  assert.equal(pluco.paidMint, false); assert.equal(pluco.ownerOnlyMint, true);
  assert.equal(pluco.saleToggle, false); assert.equal(pluco.royaltyEditable, false); assert.equal(pluco.withdraw, "none");
  const unknown = classifyCollection({ saleOpen: null, mintPrice: null, totalMinted: null, totalSupply: null, maxSupplyConst: null, proceedsBalance: null, feeBps: null });
  assert.equal(unknown.kind, "unknown"); assert.equal(unknown.withdraw, "unknown");
});

test("exact tokenURI duplicate detection", () => {
  assert.equal(uriAlreadyMinted(" ipfs://a ", ["ipfs://a"]), true);
  assert.equal(uriAlreadyMinted("ipfs://b", ["ipfs://a"]), false);
  assert.equal(uriAlreadyMinted("", [""]), false);
});
