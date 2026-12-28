import assert from "node:assert/strict";
import test from "node:test";
import {
  LIFI_DIAMOND_BASE,
  LIFI_PERMIT2,
  LIFI_PERMIT2_PROXY_BASE,
  USDT_BASE,
  approvalNeedsZeroFirst,
  chainlinkRoundFresh,
  dedupeCapAddresses,
  deviationGate,
  isAllowlistedLifiRouter,
  isAllowlistedLifiSpender,
  isExplicitlyVerified,
  materiallyWorseQuote,
  pairCacheStale,
  priceImpactGate,
  quoteSnapshotMatches,
  rankTokenMatches,
  recipientWarning,
  sanitizeTokenText,
  truncateDecimal,
} from "../lib/wallet/trader-safety.ts";

test("LI.FI hard allowlist: only diamond routes, only diamond/Permit2 spend", () => {
  assert.equal(isAllowlistedLifiRouter(LIFI_DIAMOND_BASE), true);
  assert.equal(isAllowlistedLifiRouter(LIFI_DIAMOND_BASE.toLowerCase()), true);
  // Permit2 contracts may spend but are never the swap destination.
  assert.equal(isAllowlistedLifiRouter(LIFI_PERMIT2), false);
  assert.equal(isAllowlistedLifiRouter(LIFI_PERMIT2_PROXY_BASE), false);
  assert.equal(isAllowlistedLifiRouter("0x1111111111111111111111111111111111111111"), false);
  assert.equal(isAllowlistedLifiRouter(null), false);
  assert.equal(isAllowlistedLifiSpender(LIFI_DIAMOND_BASE), true);
  assert.equal(isAllowlistedLifiSpender(LIFI_PERMIT2), true);
  assert.equal(isAllowlistedLifiSpender(LIFI_PERMIT2_PROXY_BASE), true);
  assert.equal(isAllowlistedLifiSpender("0x2222222222222222222222222222222222222222"), false);
  assert.equal(isAllowlistedLifiSpender(undefined), false);
});

test("anything not explicitly verified is unverified", () => {
  assert.equal(isExplicitlyVerified("verified"), true);
  for (const status of ["unverified", "flagged", "", undefined, null, "Verified"]) {
    assert.equal(isExplicitlyVerified(status), false);
  }
});

test("quote snapshot binding is exact", () => {
  const snapshot = {
    account: "0xAbC0000000000000000000000000000000000001",
    fromAddress: "0x0000000000000000000000000000000000000000",
    toAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    rawAmount: "100000000000000000",
    slippageBps: 50,
    acknowledgeUnverified: false,
  };
  assert.equal(quoteSnapshotMatches(snapshot, { ...snapshot, account: snapshot.account.toLowerCase() }), true);
  assert.equal(quoteSnapshotMatches(snapshot, { ...snapshot, account: null }), false);
  assert.equal(quoteSnapshotMatches(snapshot, { ...snapshot, rawAmount: "100000000000000001" }), false);
  assert.equal(quoteSnapshotMatches(snapshot, { ...snapshot, slippageBps: 100 }), false);
  assert.equal(quoteSnapshotMatches(snapshot, { ...snapshot, acknowledgeUnverified: true }), false);
  assert.equal(quoteSnapshotMatches(snapshot, { ...snapshot, toAddress: USDT_BASE }), false);
});

test("materially worse silent re-quote detection", () => {
  const previous = { router: LIFI_DIAMOND_BASE, spender: LIFI_PERMIT2, toAmount: 1000n, toAmountMin: 995n };
  assert.equal(materiallyWorseQuote(previous, { ...previous }), false);
  assert.equal(materiallyWorseQuote(previous, { ...previous, toAmount: 1001n, toAmountMin: 996n }), false);
  assert.equal(materiallyWorseQuote(previous, { ...previous, toAmountMin: 994n }), true);
  assert.equal(materiallyWorseQuote(previous, { ...previous, toAmount: 999n }), true);
  assert.equal(materiallyWorseQuote(previous, { ...previous, spender: LIFI_DIAMOND_BASE }), true);
  assert.equal(materiallyWorseQuote(previous, { ...previous, router: USDT_BASE }), true);
});

test("price impact / deviation gates", () => {
  assert.equal(priceImpactGate(100, 99).level, "ok");
  assert.equal(priceImpactGate(100, 96).level, "warn");
  assert.equal(priceImpactGate(100, 94).level, "confirm");
  assert.equal(priceImpactGate(100, null).level, "no-reference");
  assert.equal(priceImpactGate(null, 94).impactPct, null);
  assert.equal(priceImpactGate(0, 0).level, "no-reference");
  assert.equal(deviationGate(1000n, 990n).level, "ok");
  assert.equal(deviationGate(1000n, 940n).level, "confirm");
  assert.equal(deviationGate(1000n, null).level, "no-reference");
});

test("picker ranking: exact address and symbol first", () => {
  const scam = { symbol: "USDC", name: "USD Coin (scam)", address: "0x1111111111111111111111111111111111111111" };
  const real = { symbol: "USDC", name: "USD Coin", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" };
  const other = { symbol: "USDbC", name: "USD Base Coin", address: "0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA" };
  // Exact address beats everything, wherever it sat in the list.
  assert.equal(rankTokenMatches([scam, other, real], real.address)[0], real);
  // Exact symbol beats prefix matches; list order breaks exact ties
  // (curated tokens are listed before discovered copycats).
  const ranked = rankTokenMatches([real, scam, other], "usdc");
  assert.equal(ranked[0], real);
  assert.equal(ranked[1], scam);
  assert.deepEqual(rankTokenMatches([real], "nope"), []);
});

test("token text sanitising strips controls and caps length", () => {
  assert.equal(sanitizeTokenText("USD\u0000 Coin\u202e", 64), "USD Coin");
  assert.equal(sanitizeTokenText("  A   B  ", 64), "A B");
  assert.equal(sanitizeTokenText("x".repeat(100), 24).length, 24);
  assert.equal(sanitizeTokenText(undefined, 24), "");
  assert.equal(sanitizeTokenText("\u0001\u0002", 24), "");
});

test("balance display truncates, never rounds up", () => {
  assert.equal(truncateDecimal("1.9999999", 6), "1.999999");
  assert.equal(truncateDecimal("0.0000009", 6), "0");
  assert.equal(truncateDecimal("1234567.891", 2), "1,234,567.89");
  assert.equal(truncateDecimal("10.5000", 6), "10.5");
  assert.equal(truncateDecimal("—", 6), "—");
});

test("recipient warnings: burn, known contract, self", () => {
  assert.equal(recipientWarning("0x0000000000000000000000000000000000000000"), "burn");
  assert.equal(recipientWarning("0x000000000000000000000000000000000000dEaD"), "burn");
  assert.equal(
    recipientWarning(LIFI_DIAMOND_BASE, { knownContracts: [LIFI_DIAMOND_BASE] }),
    "known-contract"
  );
  assert.equal(recipientWarning(USDT_BASE, { self: USDT_BASE.toLowerCase() }), "self");
  assert.equal(recipientWarning(USDT_BASE), null);
});

test("USDT approval needs zero-first only when changing non-zero allowance", () => {
  assert.equal(approvalNeedsZeroFirst(USDT_BASE, 5n, 10n), true);
  assert.equal(approvalNeedsZeroFirst(USDT_BASE, 0n, 10n), false);
  assert.equal(approvalNeedsZeroFirst(USDT_BASE, 10n, 10n), false);
  assert.equal(approvalNeedsZeroFirst(LIFI_DIAMOND_BASE, 5n, 10n), false);
});

test("saved tokens dedupe case-insensitively and cap", () => {
  const a = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
  assert.deepEqual(dedupeCapAddresses([a, a.toLowerCase(), "junk", USDT_BASE], 50), [a, USDT_BASE]);
  assert.equal(dedupeCapAddresses([a, USDT_BASE], 1).length, 1);
});

test("chainlink freshness: stale, incomplete and future rounds rejected", () => {
  const now = 1_800_000_000;
  const round = {
    roundId: 10n, answer: 300_000_000_000n,
    startedAt: BigInt(now - 60), updatedAt: BigInt(now - 60), answeredInRound: 10n,
  };
  assert.equal(chainlinkRoundFresh(round, now), true);
  assert.equal(chainlinkRoundFresh({ ...round, updatedAt: BigInt(now - 7_200) }, now), false);
  assert.equal(chainlinkRoundFresh({ ...round, answeredInRound: 9n }, now), false);
  assert.equal(chainlinkRoundFresh({ ...round, answer: 0n }, now), false);
  assert.equal(chainlinkRoundFresh({ ...round, updatedAt: BigInt(now + 3_600) }, now), false);
});

test("pair cache staleness", () => {
  assert.equal(pairCacheStale(0, 100_000, 60_000), true);
  assert.equal(pairCacheStale(50_000, 100_000, 60_000), false);
  assert.equal(pairCacheStale(40_000, 100_000, 60_000), true);
});

test("wallet history is keyed by address", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  };
  try {
    const { loadHistory, recordValue } = await import("../lib/wallet/history.ts");
    const alice = "0x1111111111111111111111111111111111111111";
    const bob = "0x2222222222222222222222222222222222222222";
    recordValue(100, alice, 1_000_000);
    assert.equal(loadHistory(alice).length, 1);
    assert.deepEqual(loadHistory(bob), []);
    assert.deepEqual(loadHistory("not-an-address"), []);
    assert.equal([...store.keys()].every((key) => key.includes(alice)), true);
  } finally {
    delete globalThis.localStorage;
  }
});
