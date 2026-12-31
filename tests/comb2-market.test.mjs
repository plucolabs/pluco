import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  buildArtworkMetadata,
  buildCollectionProfile,
  imageDimensionIssue,
  imageDimensionsFromHeader,
  MAX_IMAGE_DIMENSION,
  validateArtworkFile,
} from "../lib/artwork.ts";
import { bestOffersByCurrency, sortOffersForDisplay } from "../lib/market/offers.ts";
import { classifyCollection, launchFingerprint } from "../components/creator/batch-c-core.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("sweep: onchain priceWei is null (never \"\") and the tray validates wei", () => {
  const onchain = read("lib/onchain.ts");
  assert.match(onchain, /priceWei: string \| null/);
  assert.match(onchain, /priceWei: eth \? row\.price\.toString\(\) : null/);
  assert.doesNotMatch(onchain, /priceWei: eth \? row\.price\.toString\(\) : ""/);
  const sweep = read("components/market/sweep-tray.tsx");
  assert.match(sweep, /function validWei/);
  assert.match(sweep, /validWei\(row && !row\.error \? row\.priceWei : item\.priceWei\)/);
  assert.doesNotMatch(sweep, /BigInt\(effectiveWei\(item\) as string\)\) \+ " ETH"\}/);
  // USDC revalidation is shown as USDC, not "no longer listed".
  assert.match(sweep, /formatPaymentAmount\(BigInt\(row\.priceAmount\), row\.paymentToken\)/);
});

test("owned merge carries payment fields and drops garbage wei", () => {
  const owned = read("lib/market/owned.ts");
  assert.match(owned, /priceAmount: listing\.priceAmount \?\? null/);
  assert.match(owned, /paymentToken: listing\.paymentToken \?\? null/);
  assert.match(owned, /paymentSymbol: listing\.paymentSymbol \?\? null/);
  assert.match(owned, /listing\.priceWei && \/\^\\d\+\$\/\.test\(listing\.priceWei\) \? listing\.priceWei : null/);
});

test("best offer is per-currency and per-token, never USDC-as-ETH", () => {
  const offers = [
    { id: "eth-small", priceEth: 0.1, amount: "100000000000000000", paymentSymbol: "ETH", tokenId: 1 },
    { id: "usdc-big", priceEth: null, amount: "500000000", paymentSymbol: "USDC", tokenId: 2 },
    { id: "eth-big", priceEth: 0.5, amount: "500000000000000000", paymentSymbol: "ETH", tokenId: 3 },
    { id: "usdc-small", priceEth: null, amount: "1000000", paymentSymbol: "USDC", tokenId: 4 },
    { id: "unknown", priceEth: null, amount: "999", paymentSymbol: null, tokenId: 5 },
  ];
  const best = bestOffersByCurrency(offers);
  assert.equal(best.eth.id, "eth-big");
  assert.equal(best.usdc.id, "usdc-big");
  assert.equal(best.other.id, "unknown");
  assert.deepEqual(
    sortOffersForDisplay(offers).map((o) => o.id),
    ["eth-big", "eth-small", "usdc-big", "usdc-small", "unknown"]
  );
  const detail = read("components/market/collection-detail.tsx");
  assert.match(detail, /bestOffersByCurrency\(offers\)/);
  assert.match(detail, /"on #" \+ bestOfferRow\.tokenId/);
  assert.match(detail, /formatPaymentAmount\(BigInt\(bestOfferRow\.amount\), bestOfferRow\.paymentToken\)/);
  const profile = read("components/market/profile-view.tsx");
  assert.match(profile, /offer\.priceEth !== null \? formatEth\(offer\.priceEth\) \+ " ETH" : offer\.amount \? formatPaymentAmount/);
});

test("collection offer truncation is a partial flag, never complete", () => {
  const chain = read("lib/market/collection-chain.ts");
  assert.match(chain, /truncated: boolean/);
  assert.match(chain, /const tokensTruncated = tokenIds\.length > scanned\.length/);
  assert.match(chain, /if \(total > BigInt\(OFFER_SCAN_CAP\)\) truncatedTokens \+= 1/);
  assert.match(chain, /status: failures \|\| truncated \? "partial" : "complete"/);
  assert.match(chain, /only the newest " \+ OFFER_SCAN_CAP \+ " per item were read/);
});

test("creator studio: royalty confirm bound, unknown locks, classify RPC null", () => {
  const studio = read("components/creator/creator-studio.tsx");
  // Confirm key binds collection + current receiver + new receiver;
  // an unreadable current receiver also requires confirmation, and a
  // failed fresh read blocks instead of bypassing.
  assert.match(studio, /royaltyReceiverConfirmedFor !== royaltyConfirmKey\(row\)/);
  assert.match(studio, /!row\.royaltyReceiver \|\|/);
  assert.match(studio, /if \(!freshRoyalty\) \{/);
  assert.match(studio, /freshReceiver\.toLowerCase\(\) !== \(row\.royaltyReceiver \?\? ""\)\.toLowerCase\(\)/);
  // saveProfile/import honour and persist the unknown-outcome lock.
  assert.match(studio, /async function saveProfile[\s\S]{0,200}unknownLockNotice\(\)/);
  assert.match(studio, /async function importCollection[\s\S]{0,200}unknownLockNotice\(\)/);
  assert.ok((studio.match(/lockUnknownOutcome\(/g) ?? []).length >= 8);
  assert.match(studio, /Registration submitted \(.*unconfirmed, so its outcome is unknown/);
  assert.match(studio, /Registry update submitted \(.*unconfirmed, so its outcome is unknown/);
  // Classify probes keep RPC failure as null/unknown, absent as false.
  assert.match(studio, /probeCall\(\(\) => collection\.saleOpen\(\)\)/);
  assert.match(studio, /saleOpen: present\(saleProbe\)/);
  assert.doesNotMatch(studio, /sale === null \? false : true/);
  const unknown = classifyCollection({
    saleOpen: null, mintPrice: null, totalMinted: null, totalSupply: true,
    maxSupplyConst: true, proceedsBalance: null, feeBps: null,
  });
  assert.equal(unknown.kind, "unknown");
  const pluco = classifyCollection({
    saleOpen: false, mintPrice: false, totalMinted: false, totalSupply: true,
    maxSupplyConst: true, proceedsBalance: false, feeBps: false,
  });
  assert.equal(pluco.kind, "pluco-collection");
});

test("sell page: floor parseEther cannot crash, existing USDC price formatted as USDC", () => {
  const sell = read("app/sell/page.tsx");
  assert.doesNotMatch(sell, /parseEther\(String\(floorEth\)\)/);
  assert.match(sell, /Number\.isFinite\(floorEth\)/);
  assert.match(sell, /floorEth\.toFixed\(18\)/);
  assert.match(sell, /existingPaymentToken: string \| null/);
  assert.match(sell, /formatPaymentAmount\(currentPreview\.existingPriceWei, currentPreview\.existingPaymentToken\)/);
  // The crash input itself: exponent-notation floors.
  assert.equal(String(1e-7), "1e-7");
  assert.equal((1e-7).toFixed(18).replace(/0+$/, "").replace(/\.$/, ""), "0.0000001");
});

test("artwork profileUrl is public-https only and Discord is allowlisted", () => {
  assert.throws(() => buildCollectionProfile({ name: "A", website: "https://127.0.0.1/admin" }), /public https/);
  assert.throws(() => buildCollectionProfile({ name: "A", website: "https://localhost:3000" }), /public https/);
  assert.throws(() => buildCollectionProfile({ name: "A", website: "https://user:pass@example.com" }), /public https/);
  assert.throws(() => buildCollectionProfile({ name: "A", coverImage: "https://10.0.0.5/art.png" }), /public https/);
  assert.throws(() => buildCollectionProfile({ name: "A", discord: "https://discord.gg.evil.example/invite" }), /discord\.gg/);
  assert.throws(() => buildCollectionProfile({ name: "A", discord: "https://example.com/discord" }), /discord\.gg/);
  const ok = buildCollectionProfile({ name: "A", discord: "https://discord.gg/abc", website: "https://example.com" });
  assert.equal(ok.discord, "https://discord.gg/abc");
  assert.throws(() => buildArtworkMetadata("T", "", "https://192.168.1.1/art.png"), /URL is invalid/);
  assert.throws(
    () => buildArtworkMetadata("T", "", "https://example.com/art.png", [], "https://localhost/x"),
    /public https/
  );
});

test("launch fingerprint is semantically normalized", () => {
  const base = {
    name: "My Collection", symbol: "art", supply: "100", price: "0.005",
    perWallet: "3", feeBps: "250", treasury: "0xABC", royaltyReceiver: "0xDEF",
    category: "Digital Art",
  };
  assert.equal(launchFingerprint(base), launchFingerprint({
    ...base, name: "  my   collection ", symbol: "ART", supply: "0100",
    price: ".0050", perWallet: "03", feeBps: "0250", treasury: "0xabc",
  }));
  assert.equal(
    launchFingerprint({ ...base, price: "1" }),
    launchFingerprint({ ...base, price: "1.000" })
  );
  assert.notEqual(launchFingerprint(base), launchFingerprint({ ...base, price: "0.006" }));
  assert.notEqual(launchFingerprint(base), launchFingerprint({ ...base, supply: "101" }));
  const launch = read("app/launch/page.tsx");
  assert.match(launch, /currentFingerprint === launchFingerprint\(\{/);
});

test("artwork uploader invalidates on externalUrl/account change", () => {
  const uploader = read("components/ui/artwork-uploader.tsx");
  assert.match(uploader, /uploaded\.externalUrl !== externalUrl \|\| uploaded\.account !== accountNow/);
  assert.match(uploader, /externalUrl,\n\s+account: account\.toLowerCase\(\),/);
});

function pngHeader(width, height) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0, 0, 0, 13], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

test("image dimension cap rejects decompression bombs from the header", () => {
  assert.deepEqual(imageDimensionsFromHeader(pngHeader(1000, 1000), "image/png"), { width: 1000, height: 1000 });
  assert.equal(imageDimensionIssue(1000, 1000), null);
  assert.match(imageDimensionIssue(MAX_IMAGE_DIMENSION + 1, 10), /over the/);
  assert.match(imageDimensionIssue(9000, 9000), /megapixel/);
  assert.match(validateArtworkFile({ type: "image/png", size: 2048 }, pngHeader(100000, 100000)), /over the/);
  assert.equal(validateArtworkFile({ type: "image/png", size: 2048 }, pngHeader(1000, 1000)), null);

  const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x1f, 0x40, 0x1f]);
  assert.deepEqual(imageDimensionsFromHeader(gif, "image/gif"), { width: 8000, height: 8000 });

  // JPEG: SOI, APP0, SOF0 with height 20000 width 10.
  const jpeg = new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, 0x4e, 0x20, 0x00, 0x0a,
  ]);
  assert.deepEqual(imageDimensionsFromHeader(jpeg, "image/jpeg"), { width: 10, height: 20000 });
  assert.match(validateArtworkFile({ type: "image/jpeg", size: 2048 }, jpeg), /over the/);

  // WebP VP8X canvas 20000x10 (stored minus one, 24-bit LE).
  const webp = new Uint8Array(30);
  webp.set([... "RIFF"].map((c) => c.charCodeAt(0)), 0);
  webp.set([... "WEBP"].map((c) => c.charCodeAt(0)), 8);
  webp.set([... "VP8X"].map((c) => c.charCodeAt(0)), 12);
  const put24 = (at, value) => { webp[at] = value & 0xff; webp[at + 1] = (value >> 8) & 0xff; webp[at + 2] = (value >> 16) & 0xff; };
  put24(24, 19999);
  put24(27, 9);
  assert.deepEqual(imageDimensionsFromHeader(webp, "image/webp"), { width: 20000, height: 10 });
  assert.match(validateArtworkFile({ type: "image/webp", size: 2048 }, webp), /over the/);

  const fields = read("components/creator/collection-profile-fields.tsx");
  assert.match(fields, /imageDimensionIssue\(bitmap\.width, bitmap\.height\)/);
});
