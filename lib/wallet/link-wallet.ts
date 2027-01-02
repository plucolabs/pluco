/**
 * Mobile wallet-linking helpers.
 *
 * Privy's link-wallet modal reaches MetaMask over WalletConnect. That
 * only works when the Privy config carries a WalletConnect Cloud
 * project id and external wallets are enabled; without them the modal
 * sits on "Waiting for MetaMask" forever and its install link drops
 * the user on metamask.com. The fallback below opens this site inside
 * the MetaMask app browser, where the injected wallet can link
 * directly.
 */

/** How long to wait for a wallet link before telling the user how to escape. */
export const LINK_WALLET_TIMEOUT_MS = 90_000;

export const LINK_WALLET_TIMEOUT_MESSAGE =
  "MetaMask did not respond. Close that prompt, make sure the MetaMask app is installed and unlocked, then tap Link a wallet again — or use “Open in MetaMask app” below to link inside MetaMask. Nothing was linked or changed.";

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
