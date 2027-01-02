import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chooseActiveWallet, summarizeAccountWallets } from "../lib/wallet/account-wallets.ts";

const A = "0x" + "a".repeat(40);
const B = "0x" + "b".repeat(40);
const C = "0x" + "c".repeat(40);
const BTC = "bc1qrc2pv33v6ap4tvfdhly63lz3h2j0qlnsefrrwp";

const linked = [
  { type: "email", address: "x@example.com" },
  { type: "wallet", address: A, chainType: "ethereum", walletClientType: "privy" },
  { type: "wallet", address: B, chainType: "ethereum", walletClientType: "privy-v2" },
  { type: "wallet", address: C, chainType: "ethereum", walletClientType: "metamask" },
  { type: "wallet", address: BTC, chainType: "bitcoin-segwit", walletClientType: "privy" },
  { type: "wallet", address: C, chainType: "ethereum", walletClientType: "metamask" },
];

test("account wallets list embedded, external and bitcoin with safe rules", () => {
  const rows = summarizeAccountWallets(linked, B);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.kind), ["embedded", "embedded", "external", "bitcoin"]);
  assert.equal(rows[0].label, "Account wallet");
  assert.equal(rows[1].label, "Additional wallet");
  assert.equal(rows[1].active, true);
  assert.equal(rows[2].label, "MetaMask");
  assert.equal(rows[2].canRemove, true);
  assert.equal(rows[0].canRemove, false);
  assert.equal(rows[3].canSwitch, false);
  assert.equal(rows[3].canRemove, false);
});

test("unknown client fails closed as embedded, never removable", () => {
  const rows = summarizeAccountWallets(
    [{ type: "wallet", address: A, chainType: "ethereum" }], null);
  assert.equal(rows[0].kind, "embedded");
  assert.equal(rows[0].canRemove, false);
  assert.deepEqual(summarizeAccountWallets(null, null), []);
});

test("active wallet choice honours saved preference, else primary", () => {
  const wallets = [
    { address: A, chainType: "ethereum" },
    { address: C, chainType: "ethereum" },
    { address: BTC, chainType: "bitcoin-segwit" },
  ];
  assert.equal(chooseActiveWallet(wallets, C, wallets[0]).address, C);
  assert.equal(chooseActiveWallet(wallets, BTC, wallets[0]).address, A);
  assert.equal(chooseActiveWallet(wallets, null, wallets[0]).address, A);
  assert.equal(chooseActiveWallet([], C, null), null);
});

test("manager UI and bridge wire create, link/import, switch, remove", () => {
  const bridge = readFileSync(new URL("../components/account/privy-bridge.tsx", import.meta.url), "utf8");
  const settings = readFileSync(new URL("../components/account/account-settings.tsx", import.meta.url), "utf8");
  assert.match(bridge, /createWallet\(\{ createAdditional: true \}\)/);
  assert.match(bridge, /pluco\.active-wallet:/);
  assert.match(settings, /Your wallets/);
  assert.match(settings, /Create new wallet/);
  assert.match(settings, /Link \/ import existing wallet/);
  assert.match(settings, /Use this wallet/);
  assert.match(settings, /never paste a seed phrase or private key into PLUCO/);
  assert.doesNotMatch(settings, /seed phrase.*<input|private key.*<input/i);
});

test("mosaic avatar fills the circle, account chip exists where needed", () => {
  const avatar = readFileSync(new URL("../components/account/wallet-avatar.tsx", import.meta.url), "utf8");
  const navbar = readFileSync(new URL("../components/layout/navbar.tsx", import.meta.url), "utf8");
  assert.match(avatar, /absolute inset-0 grid/);
  assert.doesNotMatch(avatar, /0\.72/);
  assert.match(avatar, /export function AccountChip/);
  assert.match(navbar, /AccountChip address=\{address\}/);
});

import { passkeyErrorMessage } from "../lib/wallet/passkey-flow.ts";
test("passkey signup creates, login uses existing, fallback clear", () => {
  const bridge = readFileSync(new URL("../components/account/privy-bridge.tsx", import.meta.url), "utf8");
  const buttons = readFileSync(new URL("../components/account/wallet-buttons.tsx", import.meta.url), "utf8");
  assert.match(bridge, /useSignupWithPasskey/);
  assert.match(bridge, /useLoginWithPasskey/);
  assert.match(buttons, /privy:passkey-signup/);
  assert.match(buttons, /Sign up with a passkey/);
  assert.match(buttons, /Log in with passkey/);
  assert.match(passkeyErrorMessage(new Error("timed out"), "login"), /email or Google/);
  assert.match(passkeyErrorMessage(new Error("NotAllowedError"), "signup"), /nothing was created/);
  assert.match(passkeyErrorMessage(new Error("already exists"), "signup"), /Log in with passkey/);
});

import { detectInAppBrowser, googlePasskeyBlockedInApp } from "../lib/wallet/in-app-browser.ts";
test("MetaMask in-app browser blocks Google/passkey, Safari does not", () => {
  assert.equal(detectInAppBrowser("Mozilla/5.0 (iPhone) MetaMaskMobile", null), "metamask");
  assert.equal(detectInAppBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)", { isMetaMask: true }), "metamask");
  assert.equal(detectInAppBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1", null), null);
  assert.equal(detectInAppBrowser("Mozilla/5.0 (Macintosh) Chrome/120", { isMetaMask: true }), null);
  assert.equal(googlePasskeyBlockedInApp("metamask"), true);
  assert.equal(googlePasskeyBlockedInApp(null), false);
  const buttons = readFileSync(new URL("../components/account/wallet-buttons.tsx", import.meta.url), "utf8");
  assert.match(buttons, /IN_APP_GOOGLE_MESSAGE/);
  assert.match(buttons, /!blocked && row\(\s*"privy:google"/);
});

test("connect account card full width, confirm buttons wrap, no overflow", () => {
  const page = readFileSync(new URL("../app/connect/page.tsx", import.meta.url), "utf8");
  const settings = readFileSync(new URL("../components/account/account-settings.tsx", import.meta.url), "utf8");
  assert.match(page, /minmax\(0,1\.15fr\)/);
  assert.match(page, /w-full min-w-0 scroll-mt-24 overflow-hidden/);
  assert.doesNotMatch(settings, /flex shrink-0 flex-wrap/);
});

import { humanTxError, profileSaveIssue } from "../lib/creator-profile-save.ts";
test("studio save profile never hands ethers null, errors human", () => {
  const good = { collectionAddress: A, registryAddress: B, uri: "https://example.com/p.json" };
  assert.equal(profileSaveIssue(good), null);
  assert.match(profileSaveIssue({ ...good, uri: null }), /nothing to save|nothing was sent/);
  assert.match(profileSaveIssue({ ...good, registryAddress: null }), /registry/);
  assert.match(profileSaveIssue({ ...good, collectionAddress: null }), /collection/);
  assert.match(
    humanTxError(new Error('invalid BytesLike value (argument="value", value=null, code=INVALID_ARGUMENT, version=6.18.0)'), "x"),
    /missing or invalid, so nothing was sent/);
  const studio = readFileSync(new URL("../components/creator/creator-studio.tsx", import.meta.url), "utf8");
  assert.match(studio, /profileSaveIssue\(\{ collectionAddress: row\.address/);
  assert.match(studio, /publishCollectionProfile\(row\.name, profileForm, collectionPageUrl\(row\.address\), \{ account, provider \}\)/);
});

import { explainRpcError } from "../lib/rpc-errors.ts";
test("RPC -32011 never dumps raw payload, short human error", () => {
  const raw = new Error('could not coalesce error (error={ "code": -32011, "message": "request limit reached" }, payload={ "method": "eth_getLogs", "params": [] }, code=UNKNOWN_ERROR, version=6.18.0)');
  const msg = explainRpcError(raw);
  assert.match(msg, /rate-limited/);
  assert.doesNotMatch(msg, /-32011|eth_getLogs|payload|jsonrpc/);
  assert.doesNotMatch(explainRpcError(new Error('{"jsonrpc":"2.0","error":{"code":-32000}}')), /jsonrpc/);
  const own = readFileSync(new URL("../components/market/ownership-history.tsx", import.meta.url), "utf8");
  assert.match(own, /explainRpcError\(cause\)/);
  assert.match(own, /ownershipCache/);
  assert.match(own, /Retry/);
});
