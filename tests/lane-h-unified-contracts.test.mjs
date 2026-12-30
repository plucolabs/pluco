import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Interface } from "ethers";
import {
  BASE_USDC_ADDRESS,
  COLLECTION_ABI,
  COLLECTION_ARTIFACT,
  LEGACY_MARKETPLACE_ABI,
  LEGACY_V1,
  UNIFIED_MARKETPLACE_ABI,
  ZERO_ADDRESS,
  classifyMarketplace,
  creditReadFragment,
  decodeListingTuple,
  decodeMarketplaceEvent,
  decodeOfferTuple,
  formatPaymentAmount,
  marketplaceKindFor,
  offersGate,
  parsePaymentAmount,
  paymentSaleBreakdown,
  paymentTokenInfo,
  probeMarketplaceKind,
  resolveContractsConfig,
  withdrawFragment,
} from "../lib/contracts.ts";
import { marketplaceVersionFor } from "../lib/market/sale-math.ts";

const UNIFIED = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SELLER = "0x1111111111111111111111111111111111111111";
const COLLECTION = "0x2222222222222222222222222222222222222222";
const BUYER = "0x3333333333333333333333333333333333333333";

test("config: live defaults are legacy V1, unified null, offers/USDC off", () => {
  const resolved = resolveContractsConfig({});
  assert.equal(resolved.marketplace, LEGACY_V1.marketplace);
  assert.equal(resolved.registry, LEGACY_V1.registry);
  assert.equal(resolved.originals, LEGACY_V1.originals);
  assert.equal(resolved.unifiedMarketplace, null);
  assert.equal(resolved.unifiedRegistry, null);
  assert.equal(resolved.unifiedFactory, null);
  assert.equal(resolved.offersEnabled, false);
  assert.equal(resolved.usdcEnabled, false);
  assert.deepEqual(resolved.marketplaces, [{ address: LEGACY_V1.marketplace, kind: "legacy-v1" }]);
  // Shipped public/config.json matches: V1 live, unified fields null.
  const file = JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8"));
  assert.equal(file.marketplace, LEGACY_V1.marketplace);
  assert.equal(file.registry, LEGACY_V1.registry);
  assert.equal(file.unifiedMarketplace, null);
  assert.equal(file.marketplaceOffersEnabled, false);
  const fromFile = resolveContractsConfig(file);
  assert.equal(fromFile.unifiedMarketplace, null);
  assert.equal(fromFile.offersEnabled, false);
});

test("config switching: unified address + flag enables offers/USDC, V1 retained", () => {
  const resolved = resolveContractsConfig({
    marketplace: LEGACY_V1.marketplace,
    unifiedMarketplace: UNIFIED,
    marketplaceOffersEnabled: true,
  });
  assert.equal(resolved.marketplace, UNIFIED);
  assert.equal(resolved.legacyMarketplace, LEGACY_V1.marketplace);
  assert.equal(resolved.offersEnabled, true);
  assert.equal(resolved.usdcEnabled, true);
  assert.deepEqual(resolved.marketplaces, [
    { address: UNIFIED, kind: "unified" },
    { address: LEGACY_V1.marketplace, kind: "legacy-v1" },
  ]);
  // Address alone (flag off): USDC listings readable, offers stay gated.
  const flagOff = resolveContractsConfig({ unifiedMarketplace: UNIFIED });
  assert.equal(flagOff.usdcEnabled, true);
  assert.equal(flagOff.offersEnabled, false);
  // Flag alone (no unified deployed): never a fake enabled state.
  const flagOnly = resolveContractsConfig({ marketplaceOffersEnabled: true });
  assert.equal(flagOnly.offersEnabled, false);
  assert.equal(flagOnly.usdcEnabled, false);
  assert.equal(offersGate({ marketplaceOffersEnabled: true }).enabled, false);
  assert.equal(offersGate({ unifiedMarketplace: UNIFIED, marketplaceOffersEnabled: true }).enabled, true);
  // Zero/garbage unified addresses are ignored, not honoured.
  assert.equal(resolveContractsConfig({ unifiedMarketplace: ZERO_ADDRESS }).unifiedMarketplace, null);
  assert.equal(resolveContractsConfig({ unifiedMarketplace: "0x1234" }).unifiedMarketplace, null);
});

test("config switching: legacy cutover shape still resolves unified", () => {
  const resolved = resolveContractsConfig({
    marketplace: UNIFIED,
    legacyMarketplace: LEGACY_V1.marketplace,
    marketplaceOffersEnabled: true,
  });
  assert.equal(resolved.unifiedMarketplace, UNIFIED);
  assert.equal(resolved.legacyMarketplace, LEGACY_V1.marketplace);
  assert.equal(resolved.offersEnabled, true);
  assert.equal(marketplaceKindFor(UNIFIED, { unifiedMarketplace: UNIFIED }), "unified");
  assert.equal(marketplaceKindFor(LEGACY_V1.marketplace, { unifiedMarketplace: UNIFIED }), "legacy-v1");
  assert.equal(
    marketplaceVersionFor(UNIFIED, { marketplace: UNIFIED, unifiedMarketplace: UNIFIED }),
    "unified"
  );
  assert.equal(
    marketplaceVersionFor(LEGACY_V1.marketplace, {
      marketplace: UNIFIED,
      legacyMarketplace: LEGACY_V1.marketplace,
      unifiedMarketplace: UNIFIED,
    }),
    "v1"
  );
});

test("tuple decoding: legacy 5-field and unified 6-field listings", () => {
  const legacy = decodeListingTuple([SELLER, COLLECTION, 7n, 10n ** 18n, true]);
  assert.equal(legacy.kind, "legacy-v1");
  assert.equal(legacy.paymentToken, ZERO_ADDRESS);
  assert.equal(legacy.price, 10n ** 18n);
  const unified = decodeListingTuple([SELLER, COLLECTION, 7n, 25_000_000n, BASE_USDC_ADDRESS, true]);
  assert.equal(unified.kind, "unified");
  assert.equal(unified.paymentToken, BASE_USDC_ADDRESS);
  assert.equal(unified.price, 25_000_000n);
  assert.equal(decodeListingTuple([SELLER, COLLECTION, 7n]), null);
  assert.equal(decodeListingTuple([SELLER, COLLECTION, 7n, 1n, "yes"]), null);
  assert.equal(decodeListingTuple(null), null);
});

test("tuple decoding: unified 7-field offers and pre-unified 6-field", () => {
  const unified = decodeOfferTuple([BUYER, COLLECTION, 3n, 5_000_000n, BASE_USDC_ADDRESS, 2_000_000_000n, true]);
  assert.equal(unified.kind, "unified");
  assert.equal(unified.amount, 5_000_000n);
  assert.equal(unified.expiresAt, 2_000_000_000n);
  const draft = decodeOfferTuple([BUYER, COLLECTION, 3n, 10n ** 17n, 2_000_000_000n, false]);
  assert.equal(draft.kind, "legacy-v1");
  assert.equal(draft.paymentToken, ZERO_ADDRESS);
  assert.equal(draft.active, false);
  assert.equal(decodeOfferTuple([BUYER, COLLECTION]), null);
});

test("event decoding: both Listed/Sold shapes carry paymentToken", () => {
  const legacyIface = new Interface([...LEGACY_MARKETPLACE_ABI]);
  const unifiedIface = new Interface([...UNIFIED_MARKETPLACE_ABI]);
  const encode = (iface, name, values) => {
    const fragment = iface.getEvent(name);
    const encoded = iface.encodeEventLog(fragment, values);
    return { topics: encoded.topics, data: encoded.data };
  };
  const legacyListed = decodeMarketplaceEvent(
    encode(legacyIface, "Listed", [1n, COLLECTION, 7n, SELLER, 10n ** 18n])
  );
  assert.equal(legacyListed.kind, "legacy-v1");
  assert.equal(legacyListed.paymentToken, ZERO_ADDRESS);
  assert.equal(legacyListed.price, 10n ** 18n);
  const unifiedListed = decodeMarketplaceEvent(
    encode(unifiedIface, "Listed", [2n, COLLECTION, 7n, SELLER, 25_000_000n, BASE_USDC_ADDRESS])
  );
  assert.equal(unifiedListed.kind, "unified");
  assert.equal(unifiedListed.paymentToken, BASE_USDC_ADDRESS);
  const unifiedSold = decodeMarketplaceEvent(
    encode(unifiedIface, "Sold", [2n, BUYER, 25_000_000n, 1_250_000n, 625_000n, BASE_USDC_ADDRESS])
  );
  assert.equal(unifiedSold.royalty, 1_250_000n);
  assert.equal(unifiedSold.fee, 625_000n);
  const offerMade = decodeMarketplaceEvent(
    encode(unifiedIface, "OfferMade", [9n, COLLECTION, 7n, BUYER, 5_000_000n, 2_000_000_000n, BASE_USDC_ADDRESS])
  );
  assert.equal(offerMade.offerId, 9n);
  assert.equal(offerMade.paymentToken, BASE_USDC_ADDRESS);
  assert.equal(decodeMarketplaceEvent({ topics: ["0x" + "00".repeat(32)], data: "0x" }), null);
});

test("sale math exact per payment token: ETH wei and USDC micro-units", () => {
  // 1 ETH, 250bps fee, 5% royalty.
  const eth = paymentSaleBreakdown("unified", ZERO_ADDRESS, 10n ** 18n, 250, 5n * 10n ** 16n);
  assert.equal(eth.feeWei, 25n * 10n ** 15n);
  assert.equal(eth.royaltyWei, 5n * 10n ** 16n);
  assert.equal(eth.sellerWei, 925n * 10n ** 15n);
  assert.equal(eth.formatted.price, "1 ETH");
  assert.equal(eth.formatted.seller, "0.925 ETH");
  // 100 USDC, 250bps fee, royalty above price-fee caps at price-fee.
  const usdc = paymentSaleBreakdown("unified", BASE_USDC_ADDRESS, 100_000_000n, 250, 200_000_000n);
  assert.equal(usdc.feeWei, 2_500_000n);
  assert.equal(usdc.royaltyWei, 97_500_000n);
  assert.equal(usdc.sellerWei, 0n);
  assert.equal(usdc.wouldRevert, false);
  assert.equal(usdc.formatted.fee, "2.5 USDC");
  // V1 keeps would-revert semantics in ETH.
  const v1 = paymentSaleBreakdown("legacy-v1", ZERO_ADDRESS, 10n ** 18n, 250, 99n * 10n ** 16n);
  assert.equal(v1.wouldRevert, true);
  assert.equal(v1.sellerWei, null);
  // Fee cap boundary: 500bps on 10 USDC.
  const capped = paymentSaleBreakdown("unified", BASE_USDC_ADDRESS, 10_000_000n, 500, 0n);
  assert.equal(capped.feeWei, 500_000n);
  assert.equal(capped.sellerWei, 9_500_000n);
});

test("payment token formatting/parsing is exact and honest", () => {
  assert.equal(paymentTokenInfo(ZERO_ADDRESS).symbol, "ETH");
  assert.equal(paymentTokenInfo(BASE_USDC_ADDRESS).decimals, 6);
  assert.equal(paymentTokenInfo(SELLER).symbol, null);
  assert.equal(formatPaymentAmount(1_500_000n, BASE_USDC_ADDRESS), "1.5 USDC");
  assert.equal(formatPaymentAmount(1n, BASE_USDC_ADDRESS), "0.000001 USDC");
  assert.equal(parsePaymentAmount("1.5", BASE_USDC_ADDRESS), 1_500_000n);
  assert.equal(parsePaymentAmount("0.000001", BASE_USDC_ADDRESS), 1n);
  assert.throws(() => parsePaymentAmount("0.0000001", BASE_USDC_ADDRESS));
  assert.throws(() => parsePaymentAmount("1", SELLER));
});

test("credits fragments: tokenCredits/withdraw(token) unified only", () => {
  assert.equal(creditReadFragment("legacy-v1", ZERO_ADDRESS), "credits");
  assert.equal(creditReadFragment("unified", BASE_USDC_ADDRESS), "tokenCredits");
  assert.equal(creditReadFragment("legacy-v1", BASE_USDC_ADDRESS), null);
  assert.equal(withdrawFragment("unified", ZERO_ADDRESS), "withdraw()");
  assert.equal(withdrawFragment("unified", BASE_USDC_ADDRESS), "withdraw(address)");
  assert.equal(withdrawFragment("legacy-v1", BASE_USDC_ADDRESS), null);
});

test("classification probes: unified, legacy, and honest unknown", async () => {
  const unified = { listingCount: true, credits: true, tokenCredits: true, allowedPaymentTokens: true, creditsOf: true, offerCount: true };
  assert.equal(classifyMarketplace(unified), "unified");
  const legacy = { listingCount: true, credits: true, tokenCredits: false, allowedPaymentTokens: false, creditsOf: false, offerCount: false };
  assert.equal(classifyMarketplace(legacy), "legacy-v1");
  // Unknown (network) probes never classify.
  assert.equal(classifyMarketplace({ ...legacy, tokenCredits: null }), "unknown");
  assert.equal(classifyMarketplace({ ...unified, listingCount: null }), "unknown");
  assert.equal(
    classifyMarketplace({ listingCount: false, credits: false, tokenCredits: false, allowedPaymentTokens: false, creditsOf: false, offerCount: false }),
    "unknown"
  );
  const probed = await probeMarketplaceKind(async (fragment) =>
    ["listingCount", "credits"].includes(fragment) ? true : false
  );
  assert.equal(probed, "legacy-v1");
  const probedUnified = await probeMarketplaceKind(async () => true);
  assert.equal(probedUnified, "unified");
});

test("collection artifact hash pin syncs with shipped artifact", () => {
  const bytes = readFileSync(new URL("../public" + COLLECTION_ARTIFACT.path, import.meta.url));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), COLLECTION_ARTIFACT.sha256);
  // No unified collection artifact in-repo yet — path stays null, not invented.
  assert.equal(COLLECTION_ARTIFACT.unifiedCollectionArtifactPath, null);
  const artifact = JSON.parse(bytes.toString("utf8"));
  const names = new Set(artifact.abi.filter((row) => row.type === "function").map((row) => row.name));
  for (const fragment of COLLECTION_ABI) {
    const name = fragment.match(/function (\w+)/)[1];
    // contractURI/totalSupply are unified-collection reads; the legacy
    // artifact is not required to carry them.
    if (name === "contractURI" || name === "totalSupply") continue;
    assert.ok(names.has(name) || name === "MAX_SUPPLY", "artifact missing " + name);
  }
});

test("unified ABI fragments match pluco-core signatures", () => {
  const iface = new Interface([...UNIFIED_MARKETPLACE_ABI]);
  for (const sig of [
    "listings(uint256)", "offers(uint256)", "tokenCredits(address,address)",
    "creditsOf(address,address)", "allowedPaymentTokens(address)",
    "list(address,uint256,uint256,address)", "makeOffer(address,uint256,uint256,address,uint64)",
    "withdraw(address)", "withdraw()", "buy(uint256)", "acceptOffer(uint256)",
  ]) {
    assert.ok(iface.getFunction(sig), sig);
  }
  const legacyIface = new Interface([...LEGACY_MARKETPLACE_ABI]);
  assert.ok(legacyIface.getFunction("buy(uint256)"));
  assert.equal(legacyIface.getFunction("tokenCredits(address,address)"), null);
});
