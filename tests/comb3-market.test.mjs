import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  activityStatsByCollection,
  distinctSellers,
  isListedItem,
} from "../lib/market/collection-stats.ts";
import { aggregateLifetime } from "../lib/market/indexer-core.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("1 readListings/resolveTradable use typed multicall; RPC failure is partial, not inactive", () => {
  const onchain = read("lib/onchain.ts");
  assert.match(onchain, /const \[tokenRows, registryRows\] = await Promise\.all\(\[\s+multicallTyped\(/);
  assert.match(onchain, /const counts = await multicallTyped\(/);
  assert.match(onchain, /const rows = await multicallTyped\(ids\.map/);
  assert.match(onchain, /const pointers = await multicallTyped\(/);
  assert.doesNotMatch(onchain, /await multicall\(/);
  // RPC-failed listing rows counted, scan labelled partial.
  assert.match(onchain, /if \(rows\[i\]\.status === "rpc-error"\) \{ rpcFailures \+= 1; return; \}/);
  assert.match(onchain, /Listing scan is partial: " \+ rpcFailures/);
  assert.match(onchain, /partial: rpcFailures > 0 \|\| scanBoundHit/);
  // Owner/approval RPC failure withholds + counts, never "inactive".
  assert.match(onchain, /outcomes\.slice\(1\)\.some\(\(outcome\) => outcome\.status === "rpc-error"\)/);
  // Zero registry row is definitively unregistered, RPC is unknown.
  assert.match(onchain, /raw\.collection\.toLowerCase\(\) !== ZERO_ADDRESS/);
  const catalog = read("lib/market/catalog.ts");
  assert.match(catalog, /listingsPartial: listingsResult\.partial \?\? false/);
});

test("2 offer-panel generation guard + keyed by collection:token:account", () => {
  const panel = read("components/market/offer-panel.tsx");
  assert.match(panel, /const refreshGeneration = useRef\(0\)/);
  assert.match(panel, /const generation = \+\+refreshGeneration\.current/);
  assert.ok((panel.match(/if \(!isCurrent\(\)\) return;/g) ?? []).length >= 5);
  assert.match(panel, /if \(isCurrent\(\)\) setLoading\(false\)/);
  const detail = read("components/market/item-detail.tsx");
  assert.match(detail, /<OfferPanel key=\{item\.collectionKey \+ ":" \+ item\.tokenId \+ ":" \+ \(account\?\.toLowerCase\(\) \?\? ""\)\}/);
});

test("3 mint receipt verifies historical Transfer-from-zero, no current owner, forget path", async () => {
  const { Interface } = await import("ethers");
  const { verifyMintReceipt } = await import("../lib/mint-receipt.ts");
  const artifact = JSON.parse(read("public/contracts/VectolithOriginals.json"));
  const iface = new Interface(artifact.abi);
  const contract = "0x1111111111111111111111111111111111111111";
  const recipient = "0x2222222222222222222222222222222222222222";
  const uri = "https://storage.example/piece.json";
  const mintLog = iface.encodeEventLog(iface.getEvent("ArtMinted"), [recipient, 0n, uri]);
  const transferLog = iface.encodeEventLog(iface.getEvent("Transfer"), [
    "0x0000000000000000000000000000000000000000", recipient, 0n,
  ]);
  // Provider that would report a different current owner (token moved):
  // verification must not consult it at all.
  const provider = { async request() { throw new Error("current state must not be read"); } };
  assert.equal(await verifyMintReceipt({
    receipt: { status: "0x1", logs: [
      { address: contract, topics: transferLog.topics, data: transferLog.data },
      { address: contract, topics: mintLog.topics, data: mintLog.data },
    ] },
    contractInterface: iface, contract, recipient, metadataUri: uri, provider,
  }), "0");
  // Generic contract without ArtMinted: single Transfer-from-zero proves it.
  assert.equal(await verifyMintReceipt({
    receipt: { status: "0x1", logs: [
      { address: contract, topics: transferLog.topics, data: transferLog.data },
    ] },
    contractInterface: iface, contract, recipient, metadataUri: uri, provider,
  }), "0");
  const source = read("lib/mint-receipt.ts");
  assert.doesNotMatch(source, /encodeFunctionData\("(ownerOf|tokenURI)"/);
  const mint = read("app/mint/page.tsx");
  assert.match(mint, /Forget this pending record/);
  assert.match(mint, /Confirm forget/);
  assert.match(mint, /removePendingMint\(record\); setForgetPendingKey\(""\)/);
});

test("4 0-based collections: probe/include token 0, merge listed regardless, owned+mint include 0", () => {
  const chain = read("lib/market/collection-chain.ts");
  assert.match(chain, /zeroOwner = String\(await token\.ownerOf\(0\)\)/);
  assert.match(chain, /const zeroRow = await readUri\(0\)/);
  assert.match(chain, /Listed tokens belong in the grid regardless of scan bounds/);
  assert.match(chain, /if \(!foundIds\.has\(item\.tokenId\)\) found\.push\(item\)/);
  assert.doesNotMatch(chain, /item\.tokenId > bounded/);
  const owned = read("lib/market/owned.ts");
  assert.match(owned, /Math\.min\(minted, MAX_TOKENS_PER_COLLECTION\) \+ 1/);
  const mint = read("app/mint/page.tsx");
  assert.match(mint, /for \(let start = 0; start <= cap; start \+= 25\)/);
});

test("5 owned scan retains token on tokenURI failure and labels partial", () => {
  const owned = read("lib/market/owned.ts");
  assert.match(owned, /const tokenRows = await multicallTyped\(/);
  assert.match(owned, /if \(uriRow\.status !== "ok"\) \{\s+partial = true;\s+return \{ tokenId, uri: "" \};/);
  assert.match(owned, /if \(ownerRow\?\.status === "rpc-error"\) \{ partial = true; return null; \}/);
});

test("6 studio RPC vs revert classification (contractURI/isActive/getCode/import)", () => {
  const studio = read("components/creator/creator-studio.tsx");
  assert.match(studio, /currentProbe\.status === "rpc-error"[\s\S]{0,300}whether it is already set is unknown/);
  assert.match(studio, /currentProbe\.status === "absent"[\s\S]{0,200}has no contractURI\(\)/);
  assert.match(studio, /activeProbe\.status === "rpc-error"[\s\S]{0,300}unknown, not delisted/);
  assert.match(studio, /Whether contract code exists at that address could not be read/);
  assert.doesNotMatch(studio, /getCode\(target\)\.catch\(\(\) => "0x"\)/);
  assert.doesNotMatch(studio, /isActive\(target\)\.catch\(\(\) => false\)/);
  assert.match(studio, /erc721Probe\.status === "rpc-error"/);
  assert.match(studio, /ownerProbe\.status === "rpc-error"/);
  assert.match(studio, /classifyProbeFailure\(error\) === "absent"[\s\S]{0,160}does not accept contractURI \(the call reverted\)/);
});

test("7 mint partial duplicate scan blocks without explicit acknowledgement", () => {
  const mint = read("app/mint/page.tsx");
  assert.match(mint, /const \[partialDupAck, setPartialDupAck\] = useState\(""\)/);
  assert.ok((mint.match(/dup\.partial && partialDupBlocked\(/g) ?? []).length >= 2);
  assert.match(mint, /Minting is blocked until you tick the partial-scan acknowledgement/);
  assert.match(mint, /checked=\{partialDupAck === dupCheck\.key\}/);
  assert.match(mint, /dupCheck\.state === "partial" && partialDupAck !== dupCheck\.key/);
});

test("8 sweep revalidated signature invalidates on selection change", () => {
  const sweep = read("components/market/sweep-tray.tsx");
  assert.match(sweep, /revalidatedState\?\.signature === signature \? revalidatedState : null/);
  assert.match(sweep, /const forSignature = signature;/);
  assert.match(sweep, /setRevalidated\(\{ signature: forSignature, at: Date\.now\(\), rows \}\)/);
});

test("9 breakdown keyed by price/token, stale cleared (item-detail, listing-manager)", () => {
  const detail = read("components/market/item-detail.tsx");
  assert.match(detail, /const breakdownKey = itemId && priceWeiForBreakdown/);
  assert.match(detail, /itemId \+ ":" \+ priceWeiForBreakdown \+ ":" \+ \(item\?\.paymentToken/);
  assert.match(detail, /const currentBreakdown = breakdown && breakdownKey && breakdown\.key === breakdownKey \? breakdown : null/);
  assert.doesNotMatch(detail, /breakdown\.forId/);
  const manager = read("components/market/listing-manager.tsx");
  assert.match(manager, /const breakdownKeyFor = useCallback\(\(collection: string, tokenId: bigint, nextPrice: bigint, token: string\)/);
  assert.match(manager, /breakdown\.priceWei === enteredPriceWei/);
  assert.match(manager, /\{currentBreakdown \? \(/);
  assert.doesNotMatch(manager, /key: nextPrice\.toString\(\)/);
});

test("10 profile-fields picker generation guard", () => {
  const fields = read("components/creator/collection-profile-fields.tsx");
  assert.match(fields, /const pickGeneration = useRef\(0\)/);
  assert.match(fields, /const generation = \+\+pickGeneration\.current/);
  assert.ok((fields.match(/if \(!isCurrent\(\)\) return;/g) ?? []).length >= 3);
  assert.match(fields, /onClick=\{\(\) => \{ pickGeneration\.current \+= 1;/);
});

test("11 USDC listed/seller counts", () => {
  const items = [
    { listingId: 1, priceEth: 1, priceAmount: "100", seller: "0xAAA" },
    { listingId: 2, priceEth: null, priceAmount: "5000000", seller: "0xBBB" },
    { listingId: null, priceEth: null, priceAmount: null, seller: "0xCCC" },
    { listingId: 3, priceEth: null, priceAmount: "7000000", seller: "0xbbb" },
  ];
  assert.equal(items.filter(isListedItem).length, 3);
  assert.equal(distinctSellers(items), 2);
  const explore = read("components/market/explore-view.tsx");
  assert.match(explore, /item\.listingId !== null \|\| item\.priceEth !== null \|\| item\.priceAmount/);
  const collections = read("components/market/collections-view.tsx");
  assert.match(collections, /i\.listingId !== null \|\| i\.priceEth !== null \|\| i\.priceAmount/);
});

function sale(overrides = {}) {
  return {
    id: "x", kind: "sale", itemId: "0xAAAA:1", collectionName: "Alpha",
    tokenId: 1, priceEth: 0.5, priceAmount: "500000000000000000",
    paymentToken: "0x0000000000000000000000000000000000000000",
    paymentSymbol: "ETH", from: "0x1", to: "0x2", at: 1000, source: "chain",
    ...overrides,
  };
}

test("12 last sale per currency, newest in any currency", () => {
  const usdc = {
    priceEth: null, priceAmount: "25000000",
    paymentToken: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    paymentSymbol: "USDC",
  };
  // Newer USDC sale after an ETH sale: lastSaleEth stays the ETH one,
  // newest-any is the USDC sale with its own amount/token/time.
  let stats = activityStatsByCollection([
    sale(),
    sale({ id: "y", at: 2000, ...usdc }),
    sale({ id: "z", at: 500, priceEth: 9 }),
  ]).get("0xaaaa");
  assert.equal(stats.lastSaleEth, 0.5);
  assert.equal(stats.lastSaleUsdc, "25000000");
  assert.equal(stats.lastSaleUsdcAt, 2000);
  assert.equal(stats.lastSaleAmount, "25000000");
  assert.equal(stats.lastSaleSymbol, "USDC");
  assert.equal(stats.lastSaleAt, 2000);
  assert.equal(stats.volumeEth, 9.5);
  // Newer ETH after USDC: newest-any flips back to ETH, USDC retained.
  stats = activityStatsByCollection([
    sale({ id: "y", at: 2000, ...usdc }),
    sale({ id: "w", at: 3000, priceEth: 2, priceAmount: "2000000000000000000" }),
  ]).get("0xaaaa");
  assert.equal(stats.lastSaleEth, 2);
  assert.equal(stats.lastSaleUsdc, "25000000");
  assert.equal(stats.lastSaleSymbol, "ETH");
  assert.equal(stats.lastSaleAt, 3000);
  // Lifetime aggregate (newest-first input) tracks the same split.
  const lifetime = aggregateLifetime([
    sale({ id: "y", at: 2000, ...usdc }),
    sale(),
  ]);
  const row = lifetime.byCollection.get("0xaaaa");
  assert.equal(row.lastSaleEth, 0.5);
  assert.equal(row.lastSaleUsdc, "25000000");
  assert.equal(row.lastSaleSymbol, "USDC");
  const detail = read("components/market/collection-detail.tsx");
  assert.match(detail, /saleStats\.lastSaleAmount/);
  assert.match(detail, /formatPaymentAmount\(BigInt\(saleStats\.lastSaleAmount\), saleStats\.lastSalePaymentToken\)/);
});
