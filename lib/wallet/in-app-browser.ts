/**
 * In-app wallet browsers (MetaMask app etc.) block Google OAuth and
 * passkeys: Google refuses embedded webviews and WebAuthn is not
 * available there. Detect them so the UI offers what actually works
 * inside — email sign-in and connecting the wallet directly — and
 * points Google/passkey users back to Safari/Chrome.
 */

export type InAppBrowser = "metamask" | "other-wallet" | null;

export function detectInAppBrowser(
  userAgent: string | null | undefined,
  ethereum: { isMetaMask?: unknown } | null | undefined,
): InAppBrowser {
  const ua = (userAgent ?? "").toLowerCase();
  if (ua.includes("metamask")) return "metamask";
  // MetaMask's in-app browser injects its provider on a mobile UA
  // with no desktop extension markers; a mobile UA + isMetaMask is
  // the app browser, not Safari with an extension (iOS has none).
  const mobile = /iphone|ipad|android/.test(ua);
  if (mobile && ethereum?.isMetaMask === true) return "metamask";
  if (/trustwallet|coinbasewallet|rainbow|phantom|bitget|okx|tokenpocket|imtoken/.test(ua)) {
    return "other-wallet";
  }
  return null;
}

export const IN_APP_GOOGLE_MESSAGE =
  "Google and passkey sign-in do not work inside the MetaMask app browser. " +
  "Here, connect your MetaMask wallet directly or continue with email. " +
  "For Google or a passkey, open pluco.vectolith.workers.dev in Safari instead.";

export function googlePasskeyBlockedInApp(inApp: InAppBrowser): boolean {
  return inApp !== null;
}
