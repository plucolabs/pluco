import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { formatUsdValue } from "../lib/market/format.ts";
import { saleBreakdown, unifiedSaleBreakdown, v1SaleBreakdown } from "../lib/market/sale-math.ts";
import {
  IPFS_GATEWAYS,
  imageUriCandidates,
  ipfsGatewayUrls,
  metadataFetchCandidates,
  metadataMutabilityWarning,
  parseTokenMetadata,
} from "../lib/market/uri.ts";
import { isEmptyCollectionMetadata, parseCollectionMetadata, validContractUri } from "../lib/collection-metadata.ts";
import { parsePublicTokenMetadata, resolvePublicTokenUrl } from "../lib/metadata-validation.ts";
import { isValidBaseRpcUrl } from "../lib/rpc.ts";

const CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

test("formatUsdValue is the unified en-US USD formatter", () => {
  assert.equal(formatUsdValue(1234.5), "$1,235");
  assert.equal(formatUsdValue(42.5), "$42.50");
  assert.equal(formatUsdValue(0), "$0.00");
  assert.equal(formatUsdValue(0.001), "<$0.01");
  assert.equal(formatUsdValue(-0.001), "-<$0.01");
  assert.equal(formatUsdValue(1234.5, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), "$1,234.50");
  assert.equal(formatUsdValue(1_234_567, { compact: true }), "$1.23M");
  for (const bad of [null, undefined, Number.NaN, Infinity]) {
    assert.equal(formatUsdValue(bad), null);
  }
});

test("unified sale math caps royalty at price - fee and never reverts", () => {
  // Royalty above price - fee: capped, seller 0, settles.
  const capped = unifiedSaleBreakdown(10_000n, 250, 9_900n);
  assert.equal(capped.feeWei, 250n);
  assert.equal(capped.royaltyWei, 9_750n);
  assert.equal(capped.sellerWei, 0n);
  assert.equal(capped.wouldRevert, false);

  // Royalty above gross, zero price, zero fee, exact boundaries.
  assert.equal(unifiedSaleBreakdown(100n, 250, 500n).royaltyWei, 98n);
  assert.deepEqual(
    (({ feeWei, royaltyWei, sellerWei, wouldRevert }) => ({ feeWei, royaltyWei, sellerWei, wouldRevert }))(
      unifiedSaleBreakdown(0n, 250, 500n)
    ),
    { feeWei: 0n, royaltyWei: 0n, sellerWei: 0n, wouldRevert: false }
  );
  assert.equal(unifiedSaleBreakdown(10_000n, 0, 10_000n).sellerWei, 0n);
  assert.equal(unifiedSaleBreakdown(10_000n, 10_000, 5_000n).sellerWei, 0n);
  // Fee above 100% is the only unified revert, reported honestly.
  assert.equal(unifiedSaleBreakdown(10_000n, 10_001, 0n).wouldRevert, true);
  assert.equal(unifiedSaleBreakdown(10_000n, 10_001, 0n).sellerWei, null);
  // Negative inputs clamp instead of producing negative proceeds.
  assert.equal(unifiedSaleBreakdown(10_000n, 250, -5n).royaltyWei, 0n);
});

test("V1 sale math stays legacy-only with its underflow revert", () => {
  const revert = v1SaleBreakdown(10_000n, 250, 9_900n);
  assert.equal(revert.version, "v1");
  assert.equal(revert.wouldRevert, true);
  assert.equal(revert.sellerWei, null);
  // Same inputs settle on unified — the version flag is the difference.
  assert.equal(saleBreakdown("unified", 10_000n, 250, 9_900n).wouldRevert, false);
  assert.equal(saleBreakdown("v1", 10_000n, 250, 9_750n).sellerWei, 0n);
});

test("IPFS gateway candidates cover JSON and images, placeholders excluded", () => {
  const urls = ipfsGatewayUrls(`ipfs://${CID}/meta.json`);
  assert.equal(urls.length, IPFS_GATEWAYS.length);
  assert.ok(urls.every((u) => u.endsWith(`${CID}/meta.json`)));
  assert.deepEqual(ipfsGatewayUrls("ipfs://pluco/originals.json"), []);
  assert.deepEqual(metadataFetchCandidates(`ipfs://ipfs/${CID}`), ipfsGatewayUrls(`ipfs://${CID}`));
  // A gateway URL falls back to the other gateways for the same CID.
  const fromGateway = metadataFetchCandidates(`${IPFS_GATEWAYS[0]}${CID}/meta.json`);
  assert.equal(fromGateway.length, IPFS_GATEWAYS.length);
  assert.equal(fromGateway[0], `${IPFS_GATEWAYS[0]}${CID}/meta.json`);
  assert.deepEqual(metadataFetchCandidates("https://example.com/meta.json"), ["https://example.com/meta.json"]);
  assert.deepEqual(metadataFetchCandidates("http://example.com/meta.json"), []);
  assert.deepEqual(metadataFetchCandidates("https://127.0.0.1/meta.json"), []);
  assert.equal(imageUriCandidates(`ipfs://${CID}/art.png`).length, IPFS_GATEWAYS.length);
  assert.deepEqual(imageUriCandidates("javascript:alert(1)"), []);
});

test("mutable metadata hosts warn; content-addressed metadata does not", () => {
  assert.match(metadataMutabilityWarning("https://example.com/meta.json"), /example\.com/);
  assert.equal(metadataMutabilityWarning(`ipfs://${CID}/meta.json`), null);
  assert.equal(metadataMutabilityWarning("data:application/json,{}"), null);
  assert.equal(metadataMutabilityWarning("http://example.com/meta.json"), null);
  assert.equal(metadataMutabilityWarning(null), null);
});

test("token metadata parsing caps creator strings and traits", () => {
  const meta = parseTokenMetadata({
    name: "  " + "x".repeat(300),
    image: "http://example.com/art.png",
    attributes: [
      { trait_type: "Color", value: "Blue" },
      { trait_type: "Nested", value: { evil: true } },
      { trait_type: "", value: "dropped" },
      "junk",
    ],
  });
  assert.equal(meta.name.length, 200);
  assert.equal(meta.image, null);
  assert.deepEqual(meta.traits, [{ type: "Color", value: "Blue" }]);
  assert.deepEqual(parseTokenMetadata(null), { name: null, image: null, traits: [] });
  assert.deepEqual(parseTokenMetadata([1, 2]), { name: null, image: null, traits: [] });
});

test("contractURI validation rejects truncation and junk, accepts real URIs", () => {
  assert.equal(validContractUri(""), null);
  assert.equal(validContractUri(null), null);
  assert.equal(validContractUri("https://example.com/" + "a".repeat(2048)), null);
  assert.equal(validContractUri("http://example.com/meta.json"), null);
  assert.equal(validContractUri("ipfs://pluco/collection.json"), null);
  assert.equal(validContractUri(" https://example.com/meta.json "), "https://example.com/meta.json");
  assert.equal(validContractUri(`ipfs://${CID}/collection.json`), `ipfs://${CID}/collection.json`);
  assert.equal(isEmptyCollectionMetadata(parseCollectionMetadata(null)), true);
  assert.equal(isEmptyCollectionMetadata(parseCollectionMetadata({ name: "Sovereigns only" })), false);
});

test("metadata validation routes through uri.ts rules", () => {
  assert.throws(() => resolvePublicTokenUrl("https://127.0.0.1/meta.json"));
  assert.throws(() => resolvePublicTokenUrl("https://user:pass@example.com/meta.json"));
  assert.throws(() => resolvePublicTokenUrl("ipfs://pluco/originals.json"));
  assert.throws(() => resolvePublicTokenUrl("http://example.com/meta.json"));
  assert.match(resolvePublicTokenUrl(`ipfs://${CID}/meta.json`), /^https:\/\//);
  assert.throws(() =>
    parsePublicTokenMetadata({ name: "x", image: "https://169.254.169.254/latest/meta-data" })
  );
});

test("RPC overrides must be public https", () => {
  assert.equal(isValidBaseRpcUrl("https://mainnet.base.org"), true);
  assert.equal(isValidBaseRpcUrl("http://mainnet.base.org"), false);
  assert.equal(isValidBaseRpcUrl("https://localhost:8545"), false);
  assert.equal(isValidBaseRpcUrl("https://10.0.0.1:8545"), false);
  assert.equal(isValidBaseRpcUrl(undefined), false);
});

test("footer, headers, env docs and deploy defaults stay consistent", () => {
  const footer = readFileSync(new URL("../components/layout/footer.tsx", import.meta.url), "utf8");
  for (const href of ["/marketplace", "/trade", "/verification"]) {
    assert.ok(footer.includes(`href: "${href}"`), href);
  }
  const headers = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
  assert.match(headers, /\/contracts\/\*\n(?:.*\n)*?\s+Cache-Control: no-store/);
  const env = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  assert.match(env, /NEXT_PUBLIC_TRADING_ENABLED !== "false"/);
  assert.doesNotMatch(env, /Only the exact value "true" enables/);
  const deploy = readFileSync(new URL("../contracts/deploy.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(deploy, /MINT_PRICE \|\| "25"/);
  assert.match(deploy, /there is no default/);
});

test("marketplaceVersionFor follows listing address and cutover config", async () => {
  const { marketplaceVersionFor } = await import("../lib/market/sale-math.ts");
  const current = "0x1111111111111111111111111111111111111111";
  const legacy = "0x2222222222222222222222222222222222222222";
  // Pre-cutover: the deployed current marketplace is V1.
  assert.equal(marketplaceVersionFor(current, { marketplace: current }), "v1");
  assert.equal(marketplaceVersionFor(null, { marketplace: current }), "v1");
  // Offers enabled only exists on unified.
  assert.equal(
    marketplaceVersionFor(current, { marketplace: current, marketplaceOffersEnabled: true }),
    "unified"
  );
  // Cutover with a distinct legacy predecessor: current unified, legacy V1.
  const cutover = { marketplace: current, legacyMarketplace: legacy };
  assert.equal(marketplaceVersionFor(current, cutover), "unified");
  assert.equal(marketplaceVersionFor(legacy.toUpperCase().replace("0X", "0x"), cutover), "v1");
  assert.equal(marketplaceVersionFor(null, cutover), "unified");
  // Unknown address / no config stays conservative V1.
  assert.equal(marketplaceVersionFor(legacy, { marketplace: current }), "v1");
  assert.equal(marketplaceVersionFor(null, {}), "v1");
});

test("image candidates expand stored gateway URLs across gateways", () => {
  const fromGateway = imageUriCandidates(`${IPFS_GATEWAYS[0]}${CID}/art.png`);
  assert.equal(fromGateway.length, IPFS_GATEWAYS.length);
  assert.equal(fromGateway[0], `${IPFS_GATEWAYS[0]}${CID}/art.png`);
  assert.deepEqual(imageUriCandidates("https://example.com/art.png"), ["https://example.com/art.png"]);
  assert.deepEqual(imageUriCandidates("http://example.com/art.png"), []);
});

test("shared aggregates exclude wash sales without caller filtering", async () => {
  const { activityStatsByCollection, protocolEarnings } = await import(
    "../lib/market/collection-stats.ts"
  );
  const { aggregateLifetime } = await import("../lib/market/indexer-core.ts");
  const sale = (from, to, priceEth, extra = {}) => ({
    id: `${from}-${to}-${priceEth}`,
    kind: "sale",
    itemId: "0xAAAA:1",
    collectionName: "Alpha",
    tokenId: 1,
    priceEth,
    feeEth: 0.01,
    royaltyEth: 0.02,
    from,
    to,
    at: 1000,
    source: "chain",
    ...extra,
  });
  const events = [sale("0x1", "0x2", 1), sale("0x3", "0x3", 10), sale("0x4", "0X4", 5)];
  assert.deepEqual(activityStatsByCollection(events).get("0xaaaa"), {
    sales: 1,
    volumeEth: 1,
    lastSaleEth: 1,
    lastSaleAt: 1000,
  });
  assert.deepEqual(protocolEarnings(events), {
    sales: 1,
    volumeEth: 1,
    feesEth: 0.01,
    royaltiesEth: 0.02,
  });
  const lifetime = aggregateLifetime(events);
  assert.equal(lifetime.sales, 1);
  assert.equal(lifetime.volumeEth, 1);
  assert.deepEqual(lifetime.byCollection.get("0xaaaa"), {
    sales: 1,
    volumeEth: 1,
    lastSaleEth: 1,
  });
});
