import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fetchPublicJson,
  parsePublicHttpsUrl,
  resolveUri,
  safeImageUri,
  safeMetadataHref,
} from "../lib/market/uri.ts";
import { parseCollectionMetadata } from "../lib/collection-metadata.ts";
import { canonicalCollectionAddress, canonicalItemId, safeDecodeSegment, truncateMetadataText } from "../lib/seo.ts";
import {
  coveragePercent,
  emptyIndex,
  indexStorageKey,
  isComplete,
  lifetimeFreshness,
  marketplaceCacheKey,
  mergeEventsWithDropped,
  parseIndexCache,
  MAX_INDEXED_EVENTS,
} from "../lib/market/indexer-core.ts";
import {
  decryptWallet,
  encryptWallet,
  storedKdfIterations,
  LEGACY_PBKDF2_ITERATIONS,
  MIN_PASSPHRASE_LENGTH,
  PBKDF2_ITERATIONS,
} from "../lib/wallet/embedded-wallet.ts";

test("public https parsing rejects http, credentials, localhost and private/reserved literals", () => {
  assert.ok(parsePublicHttpsUrl("https://example.com/meta.json"));
  assert.ok(parsePublicHttpsUrl("https://8.8.8.8/meta.json"));
  for (const bad of [
    "http://example.com/meta.json",
    "https://user:pass@example.com/meta.json",
    "https://localhost/meta.json",
    "https://foo.localhost/meta.json",
    "https://printer.local/meta.json",
    "https://intranet/meta.json",
    "https://127.0.0.1/meta.json",
    "https://10.1.2.3/meta.json",
    "https://172.16.0.1/meta.json",
    "https://192.168.1.1/meta.json",
    "https://169.254.169.254/latest/meta-data",
    "https://100.64.0.1/meta.json",
    "https://[::1]/meta.json",
    "https://[fe80::1]/meta.json",
    "https://[fd00::1]/meta.json",
    "https://[::ffff:127.0.0.1]/meta.json",
    "https://[::ffff:7f00:1]/meta.json",
    "https://0.0.0.0/meta.json",
    "https://224.0.0.1/meta.json",
    "not a url",
    "",
    null,
    undefined,
  ]) {
    assert.equal(parsePublicHttpsUrl(bad), null, String(bad));
  }
  assert.equal(resolveUri("https://192.168.0.1/x.json"), "");
  assert.equal(safeImageUri("https://127.0.0.1/a.png"), "");
  assert.equal(safeMetadataHref("https://localhost/x"), "");
  assert.equal(safeImageUri("https://cdn.example.com/a.png"), "https://cdn.example.com/a.png");
});

function stubResponse(body, { url = "https://example.com/meta.json", type = "application/json", status = 200 } = {}) {
  const res = new Response(body, { status, headers: { "content-type": type } });
  Object.defineProperty(res, "url", { value: url });
  return res;
}

test("fetchPublicJson rechecks redirect target, content-type and byte cap", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => stubResponse(JSON.stringify({ name: "ok" }));
    assert.deepEqual(await fetchPublicJson("https://example.com/meta.json"), { name: "ok" });

    // Redirect landing on a private host is rejected even though the
    // original URL was public.
    globalThis.fetch = async () => stubResponse(JSON.stringify({ name: "evil" }), { url: "https://127.0.0.1/meta.json" });
    assert.equal(await fetchPublicJson("https://example.com/meta.json"), null);

    globalThis.fetch = async () => stubResponse("<html></html>", { type: "text/html" });
    assert.equal(await fetchPublicJson("https://example.com/meta.json"), null);

    globalThis.fetch = async () => stubResponse(JSON.stringify({ name: "x".repeat(5000) }));
    assert.equal(await fetchPublicJson("https://example.com/meta.json", { maxBytes: 1024 }), null);

    // Private starting URL never reaches fetch at all.
    let called = false;
    globalThis.fetch = async () => { called = true; return stubResponse("{}"); };
    assert.equal(await fetchPublicJson("https://10.0.0.1/meta.json"), null);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = original;
  }
});

test("collection metadata caps text and drops unsafe URLs", () => {
  const meta = parseCollectionMetadata({
    name: "n".repeat(500),
    description: "d".repeat(5000),
    image: "http://example.com/a.png",
    banner_image: "https://127.0.0.1/b.png",
    external_link: "https://example.com",
    twitter: "https://evil.example/phish",
    discord: "https://discord.gg/abc",
  });
  assert.equal(meta.name.length, 200);
  assert.equal(meta.description.length, 2000);
  assert.equal(meta.coverImage, null);
  assert.equal(meta.bannerImage, null);
  assert.equal(meta.website, "https://example.com/");
  assert.equal(meta.twitter, null);
  assert.equal(meta.discord, "https://discord.gg/abc");
});

test("SEO canonicalization: lowercase, strip leading zeros, reject junk safely", () => {
  const addr = "0xAbC0000000000000000000000000000000000001";
  assert.equal(canonicalCollectionAddress(addr), addr.toLowerCase());
  assert.equal(canonicalCollectionAddress("0x0000000000000000000000000000000000000000"), null);
  assert.equal(canonicalCollectionAddress("not-an-address"), null);
  assert.equal(canonicalCollectionAddress("%E0%A4%A"), null); // malformed escape, no throw
  assert.equal(canonicalItemId(addr + ":00042"), addr.toLowerCase() + ":42");
  assert.equal(canonicalItemId(addr + ":0"), addr.toLowerCase() + ":0");
  assert.equal(canonicalItemId(addr + ":-1"), null);
  assert.equal(canonicalItemId(addr + ":" + (2n ** 256n).toString()), null);
  assert.equal(safeDecodeSegment("%E0%A4%A"), "%E0%A4%A");
  assert.equal(truncateMetadataText("x".repeat(100), 10).length, 10);
});

test("indexer completeness downgrades on dropped/decode/stale, cache is marketplace-keyed", () => {
  const now = Date.now();
  const complete = {
    ...emptyIndex(),
    scannedFrom: 0,
    scannedTo: 1000,
    deploymentBlock: 0,
    updatedAt: now,
    marketplaceKey: marketplaceCacheKey(["0xBBB", "0xaaa"]),
  };
  assert.equal(isComplete(complete, { now }), true);
  assert.equal(isComplete({ ...complete, droppedEvents: 1 }, { now }), false);
  assert.equal(isComplete({ ...complete, decodeFailures: 2 }, { now }), false);
  assert.equal(isComplete({ ...complete, updatedAt: now - 60 * 60_000 }, { now }), false);
  assert.equal(isComplete(complete, { now, latestBlock: 1001 }), false);
  assert.ok(coveragePercent({ ...complete, droppedEvents: 1 }) < 100);
  assert.equal(lifetimeFreshness(complete, 1010, now).behindBlocks, 10);
  assert.equal(lifetimeFreshness({ ...complete, droppedEvents: 3 }, 1000, now).completeThroughScannedTo, false);

  // Keyed cache: same set in any order/case matches, a different set does not.
  const raw = JSON.stringify(complete);
  assert.equal(parseIndexCache(raw, marketplaceCacheKey(["0xAAA", "0xbbb"])).scannedTo, 1000);
  assert.deepEqual(parseIndexCache(raw, marketplaceCacheKey(["0xccc"])), emptyIndex());
  assert.equal(indexStorageKey(["0xBBB", "0xaaa"]), indexStorageKey(["0xaaa", "0xbbb"]));
  assert.notEqual(indexStorageKey(["0xaaa"]), indexStorageKey(["0xbbb"]));

  const many = Array.from({ length: MAX_INDEXED_EVENTS + 5 }, (_, i) => ({
    id: "e" + i, kind: "sale", itemId: "0xaaaa:1", collectionName: "A", tokenId: 1,
    priceEth: 1, feeEth: 0, royaltyEth: 0, from: "0x1", to: "0x2", at: i, source: "chain",
  }));
  const merged = mergeEventsWithDropped([], many);
  assert.equal(merged.events.length, MAX_INDEXED_EVENTS);
  assert.equal(merged.droppedEvents, 5);
});

const TEST_MNEMONIC = "test test test test test test test test test test test junk";

async function legacyStoredWallet(passphrase) {
  // Reproduce the pre-upgrade record: PBKDF2 210k, no version fields.
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: LEGACY_PBKDF2_ITERATIONS, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(TEST_MNEMONIC));
  const b64 = (bytes) => Buffer.from(bytes).toString("base64");
  return {
    address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    salt: b64(salt),
    iv: b64(iv),
    ciphertext: b64(new Uint8Array(ciphertext)),
  };
}

test("legacy wallet still unlocks; new wallets use 600k and a longer passphrase", async () => {
  assert.equal(PBKDF2_ITERATIONS, 600_000);
  assert.ok(MIN_PASSPHRASE_LENGTH >= 12);
  const legacy = await legacyStoredWallet("short8ch");
  assert.equal(storedKdfIterations(legacy), LEGACY_PBKDF2_ITERATIONS);
  assert.equal(await decryptWallet(legacy, "short8ch"), TEST_MNEMONIC);
  await assert.rejects(() => decryptWallet(legacy, "wrong-passphrase"));

  const fresh = await encryptWallet(TEST_MNEMONIC, "a-long-enough-passphrase");
  assert.equal(fresh.version, 2);
  assert.equal(fresh.kdfIterations, 600_000);
  assert.equal(await decryptWallet(fresh, "a-long-enough-passphrase"), TEST_MNEMONIC);
  await assert.rejects(() => encryptWallet(TEST_MNEMONIC, "short8ch"), /at least 12/);
  // Tampered iteration counts are bounded, never honoured as-is.
  assert.equal(storedKdfIterations({ kdfIterations: 1 }), LEGACY_PBKDF2_ITERATIONS);
  assert.equal(storedKdfIterations({ kdfIterations: 99_000_000 }), LEGACY_PBKDF2_ITERATIONS);
});
