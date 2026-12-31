import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  awaitBroadcastReceipt,
  capGasLimit,
  classifyTxError,
  guardBroadcast,
  isDefiniteReceiptFailure,
  outcomeUnknownError,
} from "../lib/tx-errors.ts";
import { awaitReceipt } from "../lib/wallet/assets.ts";
import {
  MAX_BITCOIN_FEE_SATS,
  bitcoinAddressScript,
  p2wpkhScript,
  planBitcoinSend,
  signBitcoinSendPlan,
} from "../lib/wallet/bitcoin.ts";
import {
  BitcoinBroadcastError,
  bitcoinBroadcastOutcomeForStatus,
  broadcastBitcoinTransaction,
  isDefiniteBitcoinBroadcastRejection,
} from "../lib/wallet/bitcoin-actions.ts";
import {
  MAX_UTXO_LOCKS,
  isDefiniteSigningRejection,
  parseUtxoLocks,
  tryLockUtxos,
  unlockUtxos,
  loadUtxoLocks,
} from "../lib/wallet/bitcoin-utxo-locks.ts";
import { summarizeLinkedAccounts } from "../lib/wallet/linked-accounts.ts";
import {
  classifyBitcoinWalletCreationError,
  privyLoginIntentActive,
  serializePrivyLoginIntent,
  PRIVY_LOGIN_INTENT_TTL_MS,
} from "../lib/wallet/account-wallet.ts";
import { walletConnectNamespaces } from "../lib/wallet-apps.ts";
import { parseCustomTokens } from "../lib/wallet/custom-tokens.ts";
import { loadChainConfig } from "../lib/chain-config.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const HASH = "0x" + "ab".repeat(32);
const ADDR = "0x" + "a".repeat(40);
const ADDR2 = "0x" + "b".repeat(40);

// --- 2. Post-broadcast outcome-unknown -------------------------------------

test("guardBroadcast: user rejection rethrows, other send errors lock unknown", async () => {
  await assert.rejects(
    guardBroadcast(async () => { throw Object.assign(new Error("denied"), { code: 4001 }); }, "Swap", "Base"),
    (error) => error.code === 4001,
  );
  await assert.rejects(
    guardBroadcast(async () => { throw new Error("failed to fetch"); }, "Swap", "Base"),
    (error) => error.code === "OUTCOME_UNKNOWN" && error.txHash === null,
  );
});

test("awaitBroadcastReceipt: only status 0 / cancelled replacement unlocks as failed", async () => {
  const ok = { hash: HASH, wait: async () => ({ status: 1 }) };
  assert.equal(await awaitBroadcastReceipt(ok, "Swap"), ok);
  await assert.rejects(
    awaitBroadcastReceipt({ hash: HASH, wait: async () => ({ status: 0 }) }, "Swap"),
    (error) => error.code === "RECEIPT_FAILED" && isDefiniteReceiptFailure(error),
  );
  // A replacement with no repriced/cancelled reason + status 1 is a
  // different transaction settling: outcome unknown, signing locks.
  const replaced = Object.assign(new Error("replaced"), {
    code: "TRANSACTION_REPLACED",
    reason: "replaced",
    cancelled: true,
    receipt: { status: 1, hash: HASH },
  });
  await assert.rejects(
    awaitBroadcastReceipt({ hash: HASH, wait: async () => { throw replaced; } }, "Swap"),
    (error) => error.code === "OUTCOME_UNKNOWN" && !isDefiniteReceiptFailure(error),
  );
  // Network error, timeout, missing receipt, null status: all unknown.
  for (const wait of [
    async () => { throw new Error("failed to fetch"); },
    async () => { throw new Error("timeout"); },
    async () => null,
    async () => ({ status: null }),
  ]) {
    await assert.rejects(
      awaitBroadcastReceipt({ hash: HASH, wait }, "Swap"),
      (error) => error.code === "OUTCOME_UNKNOWN" && error.txHash === HASH,
    );
  }
  // assets.awaitReceipt shares the same rules.
  await assert.rejects(
    awaitReceipt({ hash: HASH, wait: async () => { throw new Error("network down"); } }, "Token transfer"),
    (error) => error.code === "OUTCOME_UNKNOWN",
  );
});

test("classifyTxError: hash-carrying errors are outcome-unknown, definite receipt is revert", () => {
  const unknown = classifyTxError(outcomeUnknownError("Swap", HASH, "Arbitrum"));
  assert.equal(unknown.kind, "receipt-timeout");
  assert.equal(unknown.txHash, HASH);
  const networkWithHash = classifyTxError(Object.assign(new Error("failed to fetch"), { txHash: HASH }));
  assert.equal(networkWithHash.kind, "receipt-timeout");
  const definite = classifyTxError(Object.assign(new Error("reverted"), {
    code: "CALL_EXCEPTION",
    receipt: { status: 0, hash: HASH },
  }));
  assert.equal(definite.kind, "revert");
  assert.equal(definite.txHash, HASH);
  // No hash: unchanged classification.
  assert.equal(classifyTxError({ code: 4001 }).kind, "rejected");
});

// --- 6. capGasLimit floor ---------------------------------------------------

test("capGasLimit floors at the estimate and caps at estimate + 50%", () => {
  assert.deepEqual(capGasLimit(100_000n, 200_000n), { gasLimit: 200_000n, capped: true });
  assert.deepEqual(capGasLimit(200_000n, 200_000n), { gasLimit: 200_000n, capped: false });
  assert.deepEqual(capGasLimit(250_000n, 200_000n), { gasLimit: 250_000n, capped: false });
  assert.deepEqual(capGasLimit(1_000_000n, 200_000n), { gasLimit: 300_000n, capped: true });
  assert.deepEqual(capGasLimit(null, 200_000n), { gasLimit: 300_000n, capped: false });
});

// --- 4. BTC direct-send fee cap, both branches ------------------------------

test("planBitcoinSend enforces the fee cap on the with-change branch", () => {
  const recipient = bitcoinAddressScript("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq");
  const change = bitcoinAddressScript("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
  const utxos = [{ txid: "c".repeat(64), vout: 0, value: 5_000_000n, confirmed: true }];
  // 2000 sat/vB * ~141 vB = ~282k sats fee, change still huge.
  assert.throws(
    () => planBitcoinSend({ utxos, recipientScript: recipient, changeScript: change, amountSats: 100_000n, feeRate: 2000 }),
    /safety cap/,
  );
  const plan = planBitcoinSend({ utxos, recipientScript: recipient, changeScript: change, amountSats: 100_000n, feeRate: 10 });
  assert.ok(plan.feeSats <= MAX_BITCOIN_FEE_SATS);
});

test("signBitcoinSendPlan re-checks the fee cap before signing", async () => {
  const pubkey = "025476c2e83188368da1ff3e292e7acafcdb3566bb0ad253f62fc70f07aeee6357";
  const recipient = bitcoinAddressScript("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq");
  const plan = planBitcoinSend({
    utxos: [{ txid: "d".repeat(64), vout: 1, value: 500_000n, confirmed: true }],
    recipientScript: recipient,
    changeScript: p2wpkhScript(pubkey),
    amountSats: 100_000n,
    feeRate: 5,
  });
  let signCalls = 0;
  await assert.rejects(
    signBitcoinSendPlan({ ...plan, feeSats: MAX_BITCOIN_FEE_SATS + 1n }, pubkey, async () => {
      signCalls += 1;
      return "0x" + "11".repeat(64);
    }),
    /unreasonably high/,
  );
  assert.equal(signCalls, 0);
});

// --- 3 + 12. UTXO locks -----------------------------------------------------

test("parseUtxoLocks cap keeps the newest locks", () => {
  const now = 1_800_000_000_000;
  const locks = Array.from({ length: MAX_UTXO_LOCKS + 50 }, (_, i) => ({
    outpoint: i.toString(16).padStart(64, "0") + ":0",
    spentBy: "f".repeat(64),
    lockedAt: now - (MAX_UTXO_LOCKS + 50 - i) * 1000,
  }));
  const parsed = parseUtxoLocks(locks, now);
  assert.equal(parsed.length, MAX_UTXO_LOCKS);
  // Oldest 50 dropped, newest kept, newest first.
  assert.equal(parsed[0].lockedAt, now - 1000);
  assert.ok(parsed.every((lock) => lock.lockedAt > now - (MAX_UTXO_LOCKS + 1) * 1000));
  // Duplicate outpoint: newest wins.
  const dup = parseUtxoLocks([
    { outpoint: "a".repeat(64) + ":0", spentBy: "b".repeat(64), lockedAt: now - 5000 },
    { outpoint: "a".repeat(64) + ":0", spentBy: "c".repeat(64), lockedAt: now - 1000 },
  ], now);
  assert.equal(dup.length, 1);
  assert.equal(dup[0].spentBy, "c".repeat(64));
});

test("tryLockUtxos re-checks, locks optimistically, unlock only own locks", () => {
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, value),
      removeItem: (key) => store.delete(key),
    },
  };
  try {
    const address = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
    const inputs = [{ txid: "a".repeat(64), vout: 0 }];
    const mine = "1".repeat(64);
    const theirs = "2".repeat(64);
    assert.deepEqual(tryLockUtxos(address, inputs, mine), { locked: true, conflict: null });
    // Same tx re-locking is not a conflict; a different tx is.
    assert.equal(tryLockUtxos(address, inputs, mine).locked, true);
    const conflict = tryLockUtxos(address, inputs, theirs);
    assert.equal(conflict.locked, false);
    assert.equal(conflict.conflict.spentBy, mine);
    // Unlocking as the other tx must not clear my lock.
    unlockUtxos(address, inputs, theirs);
    assert.equal(loadUtxoLocks(address).length, 1);
    unlockUtxos(address, inputs, mine);
    assert.equal(loadUtxoLocks(address).length, 0);
  } finally {
    delete globalThis.window;
  }
});

test("isDefiniteSigningRejection only for explicit user rejection", () => {
  assert.equal(isDefiniteSigningRejection(Object.assign(new Error("no"), { code: 4001 })), true);
  assert.equal(isDefiniteSigningRejection(new Error("User rejected the request")), true);
  assert.equal(isDefiniteSigningRejection(new Error("failed to fetch")), false);
  assert.equal(isDefiniteSigningRejection(new Error("timeout")), false);
});

// --- 7. BTC broadcast status ------------------------------------------------

test("bitcoin broadcast: 4xx rejected, 429/5xx unknown, status carried", async () => {
  assert.equal(bitcoinBroadcastOutcomeForStatus(400), "rejected");
  assert.equal(bitcoinBroadcastOutcomeForStatus(404), "rejected");
  assert.equal(bitcoinBroadcastOutcomeForStatus(429), "unknown");
  assert.equal(bitcoinBroadcastOutcomeForStatus(500), "unknown");
  assert.equal(bitcoinBroadcastOutcomeForStatus(503), "unknown");

  const originalFetch = globalThis.fetch;
  try {
    for (const [status, outcome] of [[400, "rejected"], [429, "unknown"], [500, "unknown"]]) {
      globalThis.fetch = async () => ({ ok: false, status, text: async () => "node says no" });
      await assert.rejects(
        broadcastBitcoinTransaction("ab".repeat(100)),
        (error) => error instanceof BitcoinBroadcastError &&
          error.status === status && error.outcome === outcome &&
          isDefiniteBitcoinBroadcastRejection(error) === (outcome === "rejected"),
      );
    }
    globalThis.fetch = async () => { throw new Error("socket reset"); };
    await assert.rejects(
      broadcastBitcoinTransaction("ab".repeat(100)),
      (error) => error instanceof BitcoinBroadcastError && error.status === null && error.outcome === "unknown",
    );
    globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => "e".repeat(64) });
    assert.equal(await broadcastBitcoinTransaction("ab".repeat(100)), "e".repeat(64));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// --- 5. Unlink counting -----------------------------------------------------

test("unlink counts only email/google/passkey as remaining sign-in methods", () => {
  const embedded = { type: "wallet", address: ADDR, chainType: "ethereum", walletClientType: "privy" };
  const linkedWallet = { type: "wallet", address: ADDR2, chainType: "ethereum", walletClientType: "metamask" };
  // Email + linked wallet: email is still the last sign-in method.
  const emailWallet = summarizeLinkedAccounts([
    { type: "email", address: "user@example.com" }, embedded, linkedWallet,
  ]);
  assert.equal(emailWallet.find((row) => row.kind === "email").canUnlink, false);
  assert.equal(emailWallet.find((row) => row.kind === "wallet" && !row.embedded).canUnlink, true);
  // Passkey + linked wallet: same.
  const passkeyWallet = summarizeLinkedAccounts([
    { type: "passkey", credentialId: "cred-1" }, embedded, linkedWallet,
  ]);
  assert.equal(passkeyWallet.find((row) => row.kind === "passkey").canUnlink, false);
  // Email + Google: either may go.
  const two = summarizeLinkedAccounts([
    { type: "email", address: "user@example.com" },
    { type: "google_oauth", subject: "sub-1", email: "user@gmail.com" },
    embedded,
  ]);
  assert.ok(two.filter((row) => row.kind !== "wallet").every((row) => row.canUnlink));
});

test("account settings requires unlink confirmation", () => {
  const source = read("components/account/account-settings.tsx");
  assert.match(source, /Confirm unlink/);
  assert.match(source, /setConfirmId\(row\.kind/);
});

// --- 9. WalletConnect methods ----------------------------------------------

test("WalletConnect session drops eth_sign/eth_signTransaction/eth_signTypedData v1", () => {
  const wc = walletConnectNamespaces();
  for (const methods of [wc.namespaces.eip155.methods, wc.optionalNamespaces.eip155.methods]) {
    assert.ok(!methods.includes("eth_sign"));
    assert.ok(!methods.includes("eth_signTransaction"));
    assert.ok(!methods.includes("eth_signTypedData"));
    assert.ok(methods.includes("eth_signTypedData_v4"));
    assert.ok(methods.includes("eth_sendTransaction"));
    assert.ok(methods.includes("personal_sign"));
  }
});

// --- 10. Supabase signOut scope --------------------------------------------

test("wallet-session signOut is local-scope only", () => {
  const source = read("lib/wallet-session.ts");
  assert.ok(!/auth\.signOut\(\)/.test(source));
  assert.equal(source.match(/auth\.signOut\(\{ scope: "local" \}\)/g).length, 3);
});

// --- 11 + 13. BTC creation classes + login intent ---------------------------

test("bitcoin wallet creation failures: config vs transient vs already-exists", () => {
  assert.equal(classifyBitcoinWalletCreationError(new Error("extended chains not enabled for this app")), "config");
  assert.equal(classifyBitcoinWalletCreationError(new Error("Bitcoin wallet creation is disabled")), "config");
  assert.equal(classifyBitcoinWalletCreationError(new Error("failed to fetch")), "transient");
  assert.equal(classifyBitcoinWalletCreationError(new Error("request timed out")), "transient");
  assert.equal(classifyBitcoinWalletCreationError(new Error("something odd")), "transient");
  assert.equal(classifyBitcoinWalletCreationError(new Error("wallet already exists")), "already-exists");
});

test("privy login intent expires after 30 minutes; legacy flag is expired", () => {
  const now = 1_800_000_000_000;
  assert.equal(privyLoginIntentActive(serializePrivyLoginIntent(now), now), true);
  assert.equal(privyLoginIntentActive(serializePrivyLoginIntent(now - PRIVY_LOGIN_INTENT_TTL_MS), now), true);
  assert.equal(privyLoginIntentActive(serializePrivyLoginIntent(now - PRIVY_LOGIN_INTENT_TTL_MS - 1), now), false);
  assert.equal(privyLoginIntentActive("1", now), false);
  assert.equal(privyLoginIntentActive(null, now), false);
  assert.equal(privyLoginIntentActive(serializePrivyLoginIntent(now + 10 * 60_000), now), false);
});

// --- 14. Discovered-token sanitizing ---------------------------------------

test("stored custom token symbol/name are sanitized on read", () => {
  const parsed = parseCustomTokens([{
    chainId: 8453,
    address: ADDR,
    symbol: "US\u202eDC\u0000",
    name: "USD\u200b Coin\u0007",
    decimals: 6,
  }]);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].symbol, "USDC");
  assert.equal(parsed[0].name, "USD Coin");
});

test("discovered token list sanitizes symbol/name in the market component", () => {
  const source = read("components/market/multi-chain-token-market.tsx");
  assert.match(source, /sanitizeTokenText\(token\.symbol, MAX_TOKEN_SYMBOL_LENGTH\)/);
  assert.match(source, /sanitizeTokenText\(token\.name, MAX_TOKEN_NAME_LENGTH\)/);
});

// --- 1. Privy bridge Base forcing ------------------------------------------

test("privy bridge forces Base only on first report per address", () => {
  const source = read("components/account/privy-bridge.tsx");
  assert.match(source, /baseForcedFor\.current !== addressKey/);
  assert.match(source, /reported\.current === addressKey/);
  assert.ok(!/embedded\.address \+ ":" \+ embedded\.chainId;\n    if \(reported/.test(source));
});

// --- 8. config.json failure retry ------------------------------------------

test("config.json failure is not cached forever; retry refetches", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => {
      calls += 1;
      if (calls === 1) return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ privyAppId: "test-app-id" }) };
    };
    const fallback = await loadChainConfig();
    assert.notEqual(fallback.privyAppId, "test-app-id");
    assert.equal(calls, 1);
    // Normal call inside the failure cooldown reuses the fallback.
    await loadChainConfig();
    assert.equal(calls, 1);
    // Sign-in intent/connect retry forces a refetch and recovers.
    const recovered = await loadChainConfig({ retry: true });
    assert.equal(recovered.privyAppId, "test-app-id");
    assert.equal(calls, 2);
    // Success is cached.
    await loadChainConfig({ retry: true });
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
