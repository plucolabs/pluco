import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bitcoinWalletFromUser,
  bitcoinWalletAddressFromUser,
  hasEmbeddedWalletOnUser,
  isEmbeddedWalletAlreadyExistsError,
  isEmbeddedWalletClient,
  primaryEmbeddedWallet,
  shouldAttachEmbeddedSession,
  shouldCreateEmbeddedWallet,
} from "../lib/wallet/account-wallet.ts";

const ADDR = "0x" + "a".repeat(40);
const ADDR2 = "0x" + "b".repeat(40);

test("the account's embedded wallet is picked among external and Solana wallets", () => {
  const wallets = [
    { address: ADDR2, walletClientType: "coinbase", chainType: "ethereum" },
    { address: ADDR, walletClientType: "privy", walletIndex: 1, chainType: "ethereum", imported: false },
    { address: ADDR2, walletClientType: "privy-v2", walletIndex: 0, chainType: "ethereum", imported: false },
    { address: ADDR, walletClientType: "privy", chainType: "ethereum", imported: true },
  ];
  assert.equal(primaryEmbeddedWallet(wallets)?.address, ADDR2);
  assert.equal(primaryEmbeddedWallet([{ address: ADDR, walletClientType: "privy", imported: true }])?.address, ADDR);
  assert.equal(primaryEmbeddedWallet([{ address: ADDR2, walletClientType: "metamask" }]), null);
  assert.equal(primaryEmbeddedWallet([{ address: ADDR, walletClientType: "privy", chainType: "solana" }]), null);
  assert.equal(primaryEmbeddedWallet([{ address: "not-an-address", walletClientType: "privy" }]), null);
  assert.equal(primaryEmbeddedWallet(null), null);
  assert.equal(primaryEmbeddedWallet([]), null);
  assert.equal(isEmbeddedWalletClient("privy"), true);
  assert.equal(isEmbeddedWalletClient("PRIVY-V2"), true);
  assert.equal(isEmbeddedWalletClient("coinbase"), false);
  assert.equal(isEmbeddedWalletClient(undefined), false);
});

test("a wallet already on the account is detected from linked accounts", () => {
  assert.equal(hasEmbeddedWalletOnUser([{ type: "wallet", address: ADDR, walletClientType: "privy", chainType: "ethereum" }]), true);
  assert.equal(hasEmbeddedWalletOnUser([{ type: "email", address: "a@b.c" }, { type: "wallet", address: ADDR, walletClientType: "privy" }]), true);
  assert.equal(hasEmbeddedWalletOnUser([{ type: "smart_wallet", address: ADDR }]), false);
  assert.equal(hasEmbeddedWalletOnUser([{ type: "wallet", address: ADDR, walletClientType: "privy", chainType: "solana" }]), false);
  assert.equal(hasEmbeddedWalletOnUser([{ type: "passkey" }]), false);
  assert.equal(hasEmbeddedWalletOnUser(null), false);
});

test("wallet creation is silent, idempotent and only for accounts with no wallet", () => {
  const base = {
    ready: true,
    authenticated: true,
    walletsReady: true,
    hasEmbeddedInWallets: false,
    hasEmbeddedOnUser: false,
    alreadyAttempted: false,
  };
  assert.equal(shouldCreateEmbeddedWallet(base), true);
  assert.equal(shouldCreateEmbeddedWallet({ ...base, hasEmbeddedInWallets: true }), false);
  assert.equal(shouldCreateEmbeddedWallet({ ...base, hasEmbeddedOnUser: true }), false);
  assert.equal(shouldCreateEmbeddedWallet({ ...base, alreadyAttempted: true }), false);
  assert.equal(shouldCreateEmbeddedWallet({ ...base, ready: false }), false);
  assert.equal(shouldCreateEmbeddedWallet({ ...base, authenticated: false }), false);
  assert.equal(shouldCreateEmbeddedWallet({ ...base, walletsReady: false }), false);
});

test("an already-exists race is treated as success, other failures are not", () => {
  assert.equal(isEmbeddedWalletAlreadyExistsError(new Error("User already has an embedded wallet")), true);
  assert.equal(isEmbeddedWalletAlreadyExistsError(new Error("Embedded wallet already exists")), true);
  assert.equal(isEmbeddedWalletAlreadyExistsError({ code: "embedded_wallet_already_exists" }), true);
  assert.equal(isEmbeddedWalletAlreadyExistsError(new Error("Network request failed")), false);
  assert.equal(isEmbeddedWalletAlreadyExistsError(new Error("User exited the flow")), false);
  assert.equal(isEmbeddedWalletAlreadyExistsError(null), false);
});

test("login automatically re-attaches the existing embedded wallet", () => {
  const base = {
    embeddedAddress: ADDR,
    selected: null,
    storedRdns: null,
    loginRequested: false,
    suppressed: false,
  };
  // Signing in through Privy attaches the wallet.
  assert.equal(shouldAttachEmbeddedSession({ ...base, loginRequested: true }), true);
  // Returning visit: an authenticated Privy session restores it without
  // needing a remembered wallet marker.
  assert.equal(shouldAttachEmbeddedSession(base), true);
  assert.equal(shouldAttachEmbeddedSession({ ...base, storedRdns: "privy" }), true);
  // The user chose another wallet app: it is not hijacked.
  assert.equal(shouldAttachEmbeddedSession({ ...base, storedRdns: "coinbase" }), false);
  assert.equal(shouldAttachEmbeddedSession({ ...base, selected: { rdns: "metamask", address: ADDR2 } }), false);
  // Unless they explicitly sign in with the email wallet.
  assert.equal(shouldAttachEmbeddedSession({ ...base, selected: { rdns: "metamask", address: ADDR2 }, loginRequested: true }), true);
  // Same embedded wallet already attached: nothing to change.
  assert.equal(shouldAttachEmbeddedSession({ ...base, selected: { rdns: "privy", address: ADDR } }), false);
  // A different embedded address replaces the stale one.
  assert.equal(shouldAttachEmbeddedSession({ ...base, selected: { rdns: "privy", address: ADDR2 } }), true);
  // Explicit disconnect suppresses until sign-out completes.
  assert.equal(shouldAttachEmbeddedSession({ ...base, loginRequested: true, suppressed: true }), false);
  assert.equal(shouldAttachEmbeddedSession({ ...base, embeddedAddress: "junk" }), false);
  assert.equal(shouldAttachEmbeddedSession({ ...base, embeddedAddress: null }), false);
});

test("the Bitcoin wallet is read with its public key for signing", () => {
  const pubkey = "02" + "a".repeat(64);
  const camel = [{ type: "wallet", address: "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh", chainType: "bitcoin-segwit", walletClientType: "privy", publicKey: pubkey }];
  assert.deepEqual(bitcoinWalletFromUser(camel), { address: "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh", publicKey: pubkey });
  const snake = [{ type: "wallet", address: "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh", chain_type: "bitcoin-segwit", public_key: pubkey.toUpperCase() }];
  assert.equal(bitcoinWalletFromUser(snake)?.publicKey, pubkey.toUpperCase());
  assert.equal(bitcoinWalletAddressFromUser(snake), "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh");
  assert.deepEqual(
    bitcoinWalletFromUser([{ type: "wallet", address: "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh", chainType: "bitcoin-segwit" }]),
    { address: "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh", publicKey: null },
  );
  assert.equal(
    bitcoinWalletFromUser([{ type: "wallet", address: "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh", chainType: "bitcoin-segwit", publicKey: "04" + "b".repeat(128) }])?.publicKey,
    null,
  );
  assert.equal(bitcoinWalletFromUser([{ type: "wallet", address: "0x" + "a".repeat(40), chainType: "ethereum", walletClientType: "privy" }]), null);
  assert.equal(bitcoinWalletFromUser(null), null);
});
