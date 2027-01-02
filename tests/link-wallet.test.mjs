import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const bridge = readFileSync(new URL("../components/account/privy-bridge.tsx", import.meta.url), "utf8");
const settings = readFileSync(new URL("../components/account/account-settings.tsx", import.meta.url), "utf8");

// lib/wallet/link-wallet.ts is TypeScript; mirror its pure logic here
// the same way other suites mirror lib helpers, and pin the source.
const helper = readFileSync(new URL("../lib/wallet/link-wallet.ts", import.meta.url), "utf8");

function metamaskDappDeepLink(pageUrl) {
  let url;
  try { url = new URL(pageUrl); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return "https://metamask.app.link/dapp/" + url.host + url.pathname + url.search;
}

test("MetaMask deep link opens the page in the MetaMask app, not metamask.com", () => {
  assert.equal(
    metamaskDappDeepLink("https://pluco.vectolith.workers.dev/app/settings/?tab=account"),
    "https://metamask.app.link/dapp/pluco.vectolith.workers.dev/app/settings/?tab=account",
  );
  assert.equal(metamaskDappDeepLink("javascript:alert(1)"), null);
  assert.equal(metamaskDappDeepLink("not a url"), null);
  assert.match(helper, /metamask\.app\.link\/dapp\//);
});

test("Privy link-wallet modal has WalletConnect enabled with a project id", () => {
  assert.doesNotMatch(bridge, /disableAllExternalWallets/);
  assert.match(bridge, /walletConnectCloudProjectId/);
  assert.match(bridge, /externalWallets: \{ walletConnect: \{ enabled: true \} \}/);
  assert.match(bridge, /walletList: \["metamask", "coinbase_wallet", "wallet_connect", "detected_wallets"\]/);
  // Sign-in itself stays email/Google/passkey only.
  assert.match(bridge, /loginMethods: \["email", "google", "passkey"\]/);
});

test("wallet linking times out with an escape message instead of trapping", () => {
  assert.match(helper, /LINK_WALLET_TIMEOUT_MS = 90_000/);
  assert.match(helper, /MetaMask did not respond\. Close that prompt/);
  assert.match(bridge, /LINK_WALLET_TIMEOUT_MESSAGE/);
  assert.match(bridge, /clearLinkWalletTimer/);
});

test("settings offers the MetaMask app fallback beside Link a wallet", () => {
  assert.match(settings, /Open in MetaMask app/);
  assert.match(settings, /metamaskDappDeepLink\(window\.location\.href\)/);
  assert.doesNotMatch(settings, /set-state-in-effect/);
  assert.match(settings, /keep it installed and unlocked/);
});
