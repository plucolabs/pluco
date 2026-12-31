import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  classifyProbeFailure,
  collectionProbeVerdict,
  probeCall,
  scanStatus,
} from "../lib/market/probe-core.ts";
import {
  approvalNeeded,
  ensureNftApproval,
  ensureTokenApproval,
  estimateGasWei,
  nftApprovalSatisfied,
  readNftApproval,
  requireGasBalance,
  staticCallOrThrow,
} from "../lib/market/trade-preflight.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

// --- 1. Collection probe: RPC failure vs absent ---

test("probe failure classification: revert/decode is absent, transport is rpc-error", () => {
  assert.equal(classifyProbeFailure({ code: "CALL_EXCEPTION", message: "execution reverted" }), "absent");
  assert.equal(classifyProbeFailure({ code: "BAD_DATA", message: "could not decode result data" }), "absent");
  assert.equal(classifyProbeFailure(new Error("execution reverted: not minted")), "absent");
  assert.equal(classifyProbeFailure({ code: "SERVER_ERROR", message: "rate limit" }), "rpc-error");
  assert.equal(classifyProbeFailure(new Error("failed to fetch")), "rpc-error");
  assert.equal(classifyProbeFailure(new Error("timeout")), "rpc-error");
  // Unknown failures are never absent.
  assert.equal(classifyProbeFailure(new Error("something odd")), "rpc-error");
  assert.equal(classifyProbeFailure(null), "rpc-error");
});

test("probeCall returns typed ok/absent/rpc-error results", async () => {
  assert.deepEqual(await probeCall(async () => 7), { status: "ok", value: 7 });
  const absent = await probeCall(async () => { throw { code: "CALL_EXCEPTION", message: "reverted" }; });
  assert.equal(absent.status, "absent");
  const rpc = await probeCall(async () => { throw new Error("network unreachable"); });
  assert.equal(rpc.status, "rpc-error");
});

test("collection verdict: RPC-failed probe is unknown, answered non-collection is absent", () => {
  const base = { registered: false, probeRpcFailed: false, isErc721: null, name: null, minted: null };
  assert.equal(collectionProbeVerdict({ ...base, probeRpcFailed: true }), "unknown");
  assert.equal(collectionProbeVerdict(base), "absent");
  assert.equal(collectionProbeVerdict({ ...base, isErc721: false, name: "Nope", minted: 3n }), "absent");
  assert.equal(collectionProbeVerdict({ ...base, isErc721: true }), "found");
  assert.equal(collectionProbeVerdict({ ...base, name: "Real", minted: 0n }), "found");
  // Registry row proves existence even when the token probe RPC-fails.
  assert.equal(collectionProbeVerdict({ ...base, registered: true, probeRpcFailed: true }), "found");
  // Name+supply proof survives an RPC-failed supportsInterface leg.
  assert.equal(collectionProbeVerdict({ ...base, probeRpcFailed: true, name: "Real", minted: 2n }), "found");
});

test("scan status distinguishes all-RPC-failure from empty and partial", () => {
  assert.equal(scanStatus({ attempted: 0, resolved: 0, rpcFailures: 0 }), "empty");
  assert.equal(scanStatus({ attempted: 5, resolved: 0, rpcFailures: 5 }), "rpc-error");
  assert.equal(scanStatus({ attempted: 5, resolved: 3, rpcFailures: 2 }), "partial");
  assert.equal(scanStatus({ attempted: 5, resolved: 5, rpcFailures: 0, capped: true }), "partial");
  assert.equal(scanStatus({ attempted: 5, resolved: 5, rpcFailures: 0 }), "complete");
  // Reverted (absent) tokens alone are partial, not rpc-error.
  assert.equal(scanStatus({ attempted: 5, resolved: 3, rpcFailures: 0 }), "partial");
});

test("collection-chain/catalog/onchain wire the typed probe outcomes", () => {
  const onchain = read("lib/onchain.ts");
  assert.match(onchain, /multicallTyped/);
  assert.match(onchain, /collectionProbeVerdict/);
  assert.match(onchain, /status: "rpc-error"/);
  assert.match(onchain, /probeError/);
  const chain = read("lib/market/collection-chain.ts");
  assert.match(chain, /readCollectionOffersTyped/);
  assert.match(chain, /"unknown-supply"/);
  assert.match(chain, /status: "disabled"/);
  const catalog = read("lib/market/catalog.ts");
  assert.match(catalog, /loadItemProbe/);
  assert.match(catalog, /supplyError/);
  assert.match(catalog, /multicallTyped/);
  const detail = read("components/market/collection-detail.tsx");
  assert.match(detail, /readCollectionOffersTyped/);
  assert.match(detail, /data\.probeError/);
});

// --- 2. Mint reads use the explicit Base provider ---

test("mint page reads via Base provider; wallet only signs/asserts", () => {
  const mint = read("app/mint/page.tsx");
  assert.match(mint, /function baseCall/);
  assert.match(mint, /getBaseProvider\(\)\.call/);
  assert.match(mint, /baseRpcAdapter/);
  // No wallet-provider eth_call / receipt reads remain.
  assert.doesNotMatch(mint, /provider\.request\(\{ method: "eth_call"/);
  assert.doesNotMatch(mint, /provider\.request\(\{ method: "eth_getTransactionReceipt"/);
  // Snapshot no longer gated on wallet connection / chain.
  assert.doesNotMatch(mint, /if \(!provider \|\| !contract \|\| !onBase/);
  assert.match(mint, /const readContext = useMemo\(\(\) => \(\{ contract, account \}\)/);
  // Probe classification feeds classifyCollection's null=unknown contract.
  assert.match(mint, /probeCall/);
  assert.match(mint, /status === "absent" \? false : null/);
  // Fresh price/fee reads and simulation are Base reads.
  assert.match(mint, /baseCall\(contract, encodeRead\(contractInterface, "mintPrice"\)\)/);
  assert.match(mint, /staticCallOrThrow\("Mint"/);
  assert.match(mint, /staticCallOrThrow\("Creator mint"/);
});

// --- 3. Trade preflights ---

test("approval/balance decision helpers", () => {
  assert.equal(approvalNeeded(5n, 10n), true);
  assert.equal(approvalNeeded(10n, 10n), false);
  assert.equal(nftApprovalSatisfied("0xABC", false, "0xabc"), true);
  assert.equal(nftApprovalSatisfied("0xdef", true, "0xabc"), true);
  assert.equal(nftApprovalSatisfied("0xdef", false, "0xabc"), false);
  assert.equal(nftApprovalSatisfied(null, null, "0xabc"), false);
  assert.throws(() => requireGasBalance(0n, null, () => "0", "buy"), /Insufficient ETH for Base gas/);
  assert.throws(() => requireGasBalance(5n, 10n, (wei) => String(wei), "buy"), /estimated gas is about 10/);
  requireGasBalance(10n, 10n, () => "x", "buy");
  requireGasBalance(1n, null, () => "x", "buy"); // unknown estimate: only zero enforced
});

test("staticCallOrThrow names the step and says nothing was sent", async () => {
  assert.equal(await staticCallOrThrow("Buy", async () => "ok"), "ok");
  await assert.rejects(
    staticCallOrThrow("Purchase", async () => { throw { code: "CALL_EXCEPTION", reason: "listing inactive" }; }),
    /Purchase simulation failed before signing, so nothing was sent\..*listing inactive/
  );
});

test("estimateGasWei multiplies units by fee, null when unknown", async () => {
  assert.equal(await estimateGasWei(async () => 100n, async () => ({ maxFeePerGas: 3n, gasPrice: 2n })), 300n);
  assert.equal(await estimateGasWei(async () => { throw new Error("no"); }, async () => ({ maxFeePerGas: 3n, gasPrice: null })), null);
});

function fakeToken({ balance = 100n, allowance = 0n, approveResult = true, allowanceAfter = null } = {}) {
  const calls = [];
  let currentAllowance = allowance;
  const approve = async (spender, amount) => {
    calls.push(["approve", spender, amount]);
    currentAllowance = allowanceAfter ?? amount;
    return { hash: "0xapprove" };
  };
  approve.staticCall = async (spender, amount) => {
    calls.push(["approve.staticCall", spender, amount]);
    return approveResult;
  };
  return {
    calls,
    balanceOf: async () => balance,
    allowance: async () => currentAllowance,
    approve,
  };
}
const tokenDeps = {
  account: "0xbuyer",
  spender: "0xmarket",
  amount: 40n,
  amountText: "40 USDC",
  formatAmount: (v) => v.toString() + " USDC",
  purpose: "purchase",
  waitReceipt: async () => ({ status: 1 }),
};

test("ensureTokenApproval: sufficient allowance skips approval", async () => {
  const token = fakeToken({ allowance: 50n });
  const result = await ensureTokenApproval({ token, ...tokenDeps });
  assert.deepEqual(result, { approvedNow: false, allowance: 50n });
  assert.equal(token.calls.length, 0);
});

test("ensureTokenApproval: insufficient balance fails before approval", async () => {
  const token = fakeToken({ balance: 10n });
  await assert.rejects(
    ensureTokenApproval({ token, ...tokenDeps }),
    /Insufficient balance: this purchase needs 40 USDC and your wallet holds 10 USDC/
  );
  assert.equal(token.calls.length, 0);
});

test("ensureTokenApproval: simulates, approves exact amount, re-reads allowance", async () => {
  const token = fakeToken();
  const submitted = [];
  const result = await ensureTokenApproval({
    token, ...tokenDeps, onSubmitted: (hash) => submitted.push(hash),
  });
  assert.equal(result.approvedNow, true);
  assert.equal(result.allowance, 40n);
  assert.deepEqual(token.calls, [
    ["approve.staticCall", "0xmarket", 40n],
    ["approve", "0xmarket", 40n],
  ]);
  assert.deepEqual(submitted, ["0xapprove"]);
});

test("ensureTokenApproval: false-returning approve and short re-read both stop the trade", async () => {
  await assert.rejects(
    ensureTokenApproval({ token: fakeToken({ approveResult: false }), ...tokenDeps }),
    /simulation returned false/
  );
  await assert.rejects(
    ensureTokenApproval({ token: fakeToken({ allowanceAfter: 5n }), ...tokenDeps }),
    /re-read allowance \(5 USDC\) is below/
  );
});

function fakeNft({ approvedTo = "0x0000000000000000000000000000000000000000", approvedAll = false, failReads = false } = {}) {
  const calls = [];
  let current = approvedTo;
  const approve = async (to, tokenId) => {
    calls.push(["approve", to, tokenId]);
    current = to;
    return { hash: "0xnftapprove" };
  };
  approve.staticCall = async (to, tokenId) => { calls.push(["approve.staticCall", to, tokenId]); };
  return {
    calls,
    ownerOf: async () => "0xowner",
    getApproved: async () => { if (failReads) throw new Error("network"); return current; },
    isApprovedForAll: async () => { if (failReads) throw new Error("network"); return approvedAll; },
    approve,
  };
}
const nftDeps = {
  tokenId: 3n,
  owner: "0xowner",
  operator: "0xmarket",
  purpose: "listing",
  waitReceipt: async () => ({ status: 1 }),
};

test("ensureNftApproval: already approved skips; missing approves and re-reads", async () => {
  const already = fakeNft({ approvedTo: "0xmarket" });
  assert.deepEqual(await ensureNftApproval({ nft: already, ...nftDeps }), { approvedNow: false });
  assert.equal(already.calls.length, 0);

  const missing = fakeNft();
  assert.deepEqual(await ensureNftApproval({ nft: missing, ...nftDeps }), { approvedNow: true });
  assert.deepEqual(missing.calls, [
    ["approve.staticCall", "0xmarket", 3n],
    ["approve", "0xmarket", 3n],
  ]);
});

test("readNftApproval: failed reads are unknown, never assumed either way", async () => {
  await assert.rejects(
    readNftApproval({ nft: fakeNft({ failReads: true }), tokenId: 3n, owner: "0xowner", operator: "0xmarket" }),
    /could not be fully read from Base.*unknown/
  );
  assert.equal(
    await readNftApproval({ nft: fakeNft({ approvedAll: true }), tokenId: 3n, owner: "0xowner", operator: "0xmarket" }),
    true
  );
});

test("buy/sell/offer flows wire preflights and keep gated config", () => {
  const item = read("components/market/item-detail.tsx");
  assert.match(item, /ensureTokenApproval/);
  assert.match(item, /readNftApproval/);
  assert.match(item, /staticCallOrThrow\("Purchase"/);
  assert.match(item, /requireGasBalance\(balanceWei - priceWei/);
  // NFT approval preflight precedes token approval.
  assert.ok(item.indexOf("await readNftApproval") < item.indexOf("await ensureTokenApproval"));

  const live = read("components/marketing/live-listings.tsx");
  assert.match(live, /ensureTokenApproval/);
  assert.match(live, /readNftApproval/);
  assert.match(live, /staticCallOrThrow\(label/);

  const sell = read("app/sell/page.tsx");
  assert.match(sell, /ensureNftApproval/);
  assert.match(sell, /staticCallOrThrow\("Listing"/);
  // USDC gate is checked before NFT approval is requested.
  assert.ok(sell.indexOf("!config.usdcEnabled") < sell.indexOf("await ensureNftApproval"));

  const offers = read("components/market/offer-panel.tsx");
  assert.match(offers, /ensureTokenApproval/);
  assert.match(offers, /ensureNftApproval/);
  assert.match(offers, /staticCallOrThrow\("Make offer"/);
  assert.match(offers, /staticCallOrThrow\("Accept offer"/);
  // Gated config preserved: offers require flag AND unified marketplace.
  assert.match(offers, /!config\.marketplaceOffersEnabled \|\| !config\.unifiedMarketplace/);
  assert.doesNotMatch(offers, /unifiedMarketplace \?\? config\.marketplace, \[\.\.\.ABI\], read\)/);
});
