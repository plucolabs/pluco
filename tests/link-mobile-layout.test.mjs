import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { maxSpendableAmount } from "../lib/market/trade-interface.ts";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("mobile MetaMask link is a tap anchor, not a JS universal-link redirect", () => {
  const bridge = read("components/account/privy-bridge.tsx");
  // iOS Safari does not open apps for JS-triggered universal links.
  assert.doesNotMatch(bridge, /window\.location\.href = deepLink/);
  assert.doesNotMatch(bridge, /window\.location\.href = METAMASK_APP_LINK/);
  assert.match(bridge, /setLinkAction\(\{ label: "Approve in MetaMask", href: deepLink \}\)/);
  assert.match(bridge, /setLinkAction\(\{ label: "Sign in MetaMask", href: METAMASK_APP_LINK \}\)/);
  // Immediate feedback, in-flight guard, hard timeout: never a dead button.
  assert.match(bridge, /linkInFlight\.current = true;\s+setLinkStatus\(LINK_WALLET_OPENING_MESSAGE\)/);
  assert.match(bridge, /withTimeout\(connectWalletConnect\(/);
  assert.match(bridge, /LINK_WALLET_TIMEOUT_MS, LINK_WALLET_TIMEOUT_MESSAGE/);
});

test("link status and MetaMask action render directly under the link button", () => {
  const settings = read("components/account/account-settings.tsx");
  const buttonAt = settings.indexOf("Link / import existing wallet");
  const statusAt = settings.indexOf("{linkStatus ?", buttonAt);
  const actionAt = settings.indexOf("{linkAction ?", buttonAt);
  const linkedListAt = settings.indexOf("{linkedAccounts.length ?", buttonAt);
  assert.ok(buttonAt > -1 && statusAt > buttonAt && actionAt > statusAt);
  assert.ok(linkedListAt > actionAt, "status/action must not be below the linked-accounts list");
  assert.match(settings, /href=\{linkAction\.href\}/);
  assert.match(settings, /disabled=\{Boolean\(linkStatus/);
});

test("mobile view cannot overflow sideways or iOS-zoom on input focus", () => {
  const css = read("app/globals.css");
  assert.match(css, /html \{[^}]*overflow-x: clip/);
  assert.match(css, /body \{[^}]*overflow-x: clip/);
  assert.match(css, /img, video, canvas, svg \{ max-width: 100%; \}/);
  assert.match(css, /@media \(max-width: 640px\) \{\s+input, select, textarea \{ font-size: 16px !important; \}/);
});

test("sign-in buttons do not read window during first render (hydration)", () => {
  const buttons = read("components/account/wallet-buttons.tsx");
  assert.doesNotMatch(buttons, /useState\(\(\) =>\s+typeof window/);
  assert.match(buttons, /useSyncExternalStore\(/);
});

test("trade Max reserves gas/fee from the same balance", () => {
  assert.equal(maxSpendableAmount(1_000_000n, 250_000n, 6), "0.75");
  assert.equal(maxSpendableAmount(100n, 100n, 6), "0");
  assert.equal(maxSpendableAmount(100n, 0n, 2), "1");
  const trade = read("components/market/multi-chain-token-market.tsx");
  assert.match(trade, /fillPercent/);
  assert.match(trade, /500_000n \* gasPrice/);
});

test("avatar photo upload is capped and SVG is rejected", () => {
  const mosaic = read("lib/wallet/mosaic.ts");
  assert.match(mosaic, /image\/svg\+xml/);
  assert.match(mosaic, /15 \* 1024 \* 1024/);
  assert.match(mosaic, /bitmap\.close\(\)/);
});
