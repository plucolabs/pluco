/**
 * Mobile wallet-linking helpers.
 *
 * Privy's link-wallet modal sits on "Waiting for MetaMask" on iOS
 * Safari: its WalletConnect handoff never opens the MetaMask app, so
 * no approval popup ever appears. On mobile browsers with no injected
 * wallet we therefore link headlessly instead: pair over
 * WalletConnect ourselves, send the pairing URI straight to MetaMask
 * via its universal link (which pops the app open to approve), then
 * sign Privy's SIWE message in MetaMask and link with
 * `useLinkWithSiwe`. Desktop / injected wallets keep the Privy modal.
 */

/** How long to wait for a wallet link before telling the user how to escape. */
export const LINK_WALLET_TIMEOUT_MS = 90_000;

export const LINK_WALLET_TIMEOUT_MESSAGE =
  "MetaMask did not respond. Close that prompt, make sure the MetaMask app is installed and unlocked, then tap Link a wallet again — or use “Open in MetaMask app” below to link inside MetaMask. Nothing was linked or changed.";

export const LINK_WALLET_OPENING_MESSAGE =
  "Preparing your MetaMask link… one moment.";

export const LINK_WALLET_APPROVE_MESSAGE =
  "Tap “Approve in MetaMask” below — MetaMask opens to approve the connection, then come back to this tab to sign and finish linking.";

export const LINK_WALLET_SIGN_MESSAGE =
  "Connected. Tap “Sign in MetaMask” below to sign the link request there, then come back to this tab.";

export const LINK_WALLET_SUCCESS_MESSAGE =
  "Wallet linked to this account. It now appears under Your wallets.";

/**
 * MetaMask dapp deep link for a page URL: opens the page in the
 * MetaMask mobile browser (installing MetaMask first if needed).
 * Returns null for non-http(s) input so callers never render a
 * broken or unsafe link.
 */
export function metamaskDappDeepLink(pageUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(pageUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return "https://metamask.app.link/dapp/" + url.host + url.pathname + url.search;
}

/**
 * MetaMask WalletConnect deep link: opens the MetaMask app directly
 * on the pairing approval popup for a `wc:` URI. This is the popup
 * Privy's modal fails to trigger on iOS Safari. Returns null for
 * anything that is not a WalletConnect pairing URI.
 */
export function metamaskWalletConnectDeepLink(uri: string): string | null {
  if (typeof uri !== "string" || !uri.startsWith("wc:")) return null;
  return "https://metamask.app.link/wc?uri=" + encodeURIComponent(uri);
}

/** Universal link that simply opens the MetaMask app (pending request). */
export const METAMASK_APP_LINK = "https://metamask.app.link/";

/**
 * True when linking must use the headless WalletConnect + MetaMask
 * deep-link route: a phone/tablet browser with no injected wallet.
 * Inside the MetaMask app browser (injected) or on desktop, Privy's
 * modal reaches the wallet directly and stays the route.
 */
export function shouldUseMetaMaskDeepLinkLink(input: {
  userAgent: string;
  hasInjectedWallet: boolean;
}): boolean {
  if (input.hasInjectedWallet) return false;
  return /iPhone|iPad|iPod|Android/i.test(input.userAgent || "");
}

/** UTF-8 hex encoding for `personal_sign` message params. */
export function personalSignMessageHex(message: string): string {
  const bytes = new TextEncoder().encode(message);
  let hex = "0x";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}
