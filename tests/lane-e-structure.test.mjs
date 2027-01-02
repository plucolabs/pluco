import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  catalogCountDisplay,
  checklistSummary,
  collectionIndexable,
  collectionRegistryState,
  lifetimeLabelling,
  profileOffers,
  scanCountLabel,
  splitFavorites,
  supportedEvmChainsLabel,
} from "../lib/market/structure-core.ts";
import { parseCollectionMetadata } from "../lib/collection-metadata.ts";
import { buildCollectionProfile } from "../lib/artwork.ts";
import { EVM_CHAINS } from "../lib/chains.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

test("only registered+active collections are indexable; direct pages still exist", () => {
  assert.equal(collectionIndexable("registered-active"), true);
  assert.equal(collectionIndexable("registered-inactive"), false);
  assert.equal(collectionIndexable("unregistered"), false);
  assert.equal(collectionIndexable("unknown"), false);
  assert.equal(collectionRegistryState({ registered: true, active: true }), "registered-active");
  assert.equal(collectionRegistryState({ registered: true, active: false }), "registered-inactive");
  assert.equal(collectionRegistryState({ registered: false, active: null }), "unregistered");
  assert.equal(collectionRegistryState({ registered: null, active: null }), "unknown");
  const page = read("app/collections/[address]/page.tsx");
  assert.match(page, /robots: \{ index: false, follow: true \}/);
  assert.match(page, /collectionIndexable/);
});

test("unregistered user collections get a first-class page from the contract", () => {
  const onchain = read("lib/onchain.ts");
  assert.match(onchain, /registered: boolean \| null/);
  assert.match(onchain, /collectionProbeVerdict/);
  assert.match(onchain, /probe\("supportsInterface", \["0x80ac58cd"\]\)/);
  const detail = read("components/market/collection-detail.tsx");
  assert.match(detail, /Not registered on PLUCO yet/);
  assert.match(detail, /Register this collection/);
  assert.match(detail, /Manage in Creator Studio/);
  assert.doesNotMatch(detail, /This collection isn.t registered/);
});

test("capped-scan counts are labelled as lower bounds", () => {
  assert.equal(scanCountLabel(220, true), "220+");
  assert.equal(scanCountLabel(220, false), "220");
  assert.equal(scanCountLabel(0, true), "0+");
  assert.equal(scanCountLabel(Number.NaN, false), "0");
});

test("catalog failure renders unknown, never zero-as-fact", () => {
  assert.equal(
    catalogCountDisplay({ loading: false, sourceFailed: true, hasUsableData: false, count: 0 }),
    "—"
  );
  assert.equal(
    catalogCountDisplay({ loading: false, sourceFailed: false, hasUsableData: false, count: 0 }),
    "0"
  );
  assert.equal(
    catalogCountDisplay({ loading: true, sourceFailed: false, hasUsableData: false, count: 0 }),
    "—"
  );
  assert.equal(
    catalogCountDisplay({
      loading: false, sourceFailed: true, hasUsableData: true, count: 12, scanBoundHit: true,
    }),
    "12+"
  );
  const explore = read("components/market/explore-view.tsx");
  assert.match(explore, /catalogCountDisplay/);
  const profile = read("components/market/profile-view.tsx");
  assert.match(profile, /listingsError/);
  assert.match(profile, /registryError/);
});

test("favorited splits items from collections", () => {
  const { itemIds, collectionAddresses } = splitFavorites([
    "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:3",
    "collection:0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
    "",
    "collection:not-an-address",
  ]);
  assert.deepEqual(itemIds, [
    "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:3",
    "collection:not-an-address",
  ]);
  assert.deepEqual(collectionAddresses, ["0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"]);
  const profile = read("components/market/profile-view.tsx");
  assert.match(profile, /"favorited", "Favorited"/);
  assert.match(profile, /"offers", "Offers"/);
  // 320px: the tab strip scrolls instead of overflowing the page.
  assert.match(profile, /overflow-x-auto/);
  assert.match(profile, /shrink-0 items-center gap-1\.5 whitespace-nowrap/);
});

test("profile offers split made vs received without double-counting", () => {
  const me = "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const other = "0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
  const offers = [
    { id: "1", itemId: "0xcccc:1", collectionKey: "0xcccc", from: me },
    { id: "2", itemId: "0xcccc:2", collectionKey: "0xcccc", from: other },
    { id: "3", itemId: "", collectionKey: "0xdddd", from: other },
    { id: "4", itemId: "", collectionKey: "0xeeee", from: other },
    { id: "5", itemId: "0xcccc:9", collectionKey: "0xcccc", from: other },
  ];
  const { made, received } = profileOffers(offers, me, ["0xCCCC:2"], ["0xDDDD"]);
  assert.deepEqual(made.map((o) => o.id), ["1"]);
  assert.deepEqual(received.map((o) => o.id), ["2", "3"]);
});

test("lifetime labelling is consistent and zero-event complete is measured", () => {
  assert.deepEqual(
    lifetimeLabelling({ complete: true, completeThroughScannedTo: true, current: true }),
    { heading: "Lifetime totals", statSuffix: "", zeroIsMeasured: true }
  );
  const through = lifetimeLabelling({
    complete: false, completeThroughScannedTo: true, current: false,
  });
  assert.match(through.heading, /through last update/);
  assert.equal(through.zeroIsMeasured, true);
  const building = lifetimeLabelling({
    complete: false, completeThroughScannedTo: false, current: false,
  });
  assert.match(building.heading, /building/);
  assert.equal(building.zeroIsMeasured, false);
  const earnings = read("components/marketing/protocol-earnings.tsx");
  assert.match(earnings, /lifetimeLabelling/);
  assert.match(earnings, /zeroIsMeasured/);
});

test("creator checklist separates personal from per-collection milestones", () => {
  const summary = checklistSummary([
    { scope: "personal", label: "a", done: true },
    { scope: "collection", label: "b", done: true },
    { scope: "collection", label: "c", done: null },
    { scope: "collection", label: "d", done: false },
  ]);
  assert.equal(summary.personalDone, 1);
  assert.equal(summary.collectionDone, 1);
  assert.equal(summary.collectionTotal, 3);
  assert.equal(summary.allDone, false);
  const studio = read("components/creator/creator-studio.tsx");
  assert.match(studio, /scope: "personal"/);
  assert.match(studio, /other collections have their own milestones/);
});

test("social links are host-allowlisted at parse and at publish", () => {
  const meta = parseCollectionMetadata({
    instagram: "https://instagram.com.evil.example/artist",
    telegram: "https://t.me.evil.example/artist",
    discord: "https://discord.gg/abc",
  });
  assert.equal(meta.instagram, null);
  assert.equal(meta.telegram, null);
  assert.equal(meta.discord, "https://discord.gg/abc");
  const handles = parseCollectionMetadata({ instagram: "@artist.name", telegram: "@artist_channel" });
  assert.equal(handles.instagram, "https://www.instagram.com/artist.name/");
  assert.equal(handles.telegram, "https://t.me/artist_channel");
  const profile = buildCollectionProfile({
    name: "X", instagram: "@artist", telegram: "https://t.me/artist_channel",
  });
  assert.equal(profile.instagram, "https://www.instagram.com/artist/");
  assert.equal(profile.telegram, "https://t.me/artist_channel");
  assert.throws(
    () => buildCollectionProfile({ name: "X", instagram: "https://evil.example/artist" }),
    /Instagram/
  );
});

test("supported-chain wording names PLUCO's actual scope", () => {
  assert.equal(supportedEvmChainsLabel(EVM_CHAINS.length), `the ${EVM_CHAINS.length} EVM chains PLUCO supports`);
  assert.ok(EVM_CHAINS.length >= 20);
  for (const path of ["app/trade/page.tsx", "app/connect/page.tsx", "app/docs/page.tsx"]) {
    assert.doesNotMatch(read(path), /every supported/, path);
  }
  const trade = read("app/trade/page.tsx");
  assert.match(trade, /Multi-chain token market/);
  assert.doesNotMatch(trade, /Trade Base tokens/);
  const connect = read("app/connect/page.tsx");
  assert.doesNotMatch(connect, /Browsing and buying need no sign-in/);
  assert.match(connect, /id="account-settings"/);
});

test("error states do not also render empty states (offers/activity)", () => {
  const detail = read("components/market/collection-detail.tsx");
  assert.match(detail, /activityError && !events\?\.length/);
  assert.match(detail, /offersError && !offers\.length/);
  const profile = read("components/market/profile-view.tsx");
  assert.match(profile, /activityError && !events\.length/);
  const item = read("components/market/item-detail.tsx");
  assert.match(item, /activityError && !events\.length/);
});

test("collection cards show cover art when the catalog read one", () => {
  const card = read("components/market/collection-card.tsx");
  assert.match(card, /coverImage/);
  assert.match(card, /GatewayImg/);
  const catalog = read("lib/market/catalog.ts");
  assert.match(catalog, /coverImage: items\.find/);
});

test("marketplace fee is read live and disclosed on the collection page", () => {
  const detail = read("components/market/collection-detail.tsx");
  assert.match(detail, /readMarketFee/);
  assert.match(detail, /Marketplace fee/);
  assert.match(detail, /exact rate in sale details and Terms/);
});
