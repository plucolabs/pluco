/**
 * Bridges the single PLUCO account — the wallet — to the Supabase session
 * that artwork and collection-profile uploads are stored under.
 *
 * Wallet sign-in (Privy email/Google/passkey with its embedded wallet, or a
 * connected wallet app) already is the PLUCO account: the studio, launch,
 * mint and sell surfaces all read the wallet address. Uploads need a
 * Supabase Storage credential, and that credential is a Sign-In with
 * Ethereum (EIP-4361) session for the SAME wallet: Supabase verifies one
 * signature from the wallet and issues a normal session for the wallet's
 * account (a `web3` identity keyed by the wallet address). No password, no
 * email, and no second account: the same wallet account collects and
 * creates.
 *
 * Everything heavy (supabase-js, ethers) is loaded on demand, so this module
 * stays out of the initial bundle.
 */

import {
  buildSiweMessage,
  isValidWalletAddress,
  normalizeWalletAddress,
  nonceFromBytes,
  parseWalletLink,
  serializeWalletLink,
  walletIdentityAddress,
  walletLinkMatches,
  type WalletAccountLink,
} from "@/lib/account-identity";
import { BASE_CHAIN_ID, type InjectedProvider } from "@/lib/injected-wallet";

const LINK_KEY = "pluco.wallet-account-link";

/** The wallet currently connected in the app, registered by WalletProvider. */
let activeWallet: { account: string | null; provider: InjectedProvider | null } = {
  account: null,
  provider: null,
};

/** Called by WalletProvider whenever the connected wallet changes. */
export function setActiveWalletContext(next: { account: string | null; provider: InjectedProvider | null }): void {
  activeWallet = { account: next.account ?? null, provider: next.provider ?? null };
}

/** The connected wallet (account + EIP-1193 provider), if any. */
export function activeWalletContext(): { account: string | null; provider: InjectedProvider | null } {
  return activeWallet;
}

const SIGN_IN_STATEMENT =
  "Sign in to PLUCO. One account for collecting and creating. This does not send a transaction or cost gas.";

function readLink(): WalletAccountLink | null {
  try {
    return parseWalletLink(window.localStorage.getItem(LINK_KEY));
  } catch {
    return null;
  }
}

function writeLink(link: WalletAccountLink) {
  try {
    window.localStorage.setItem(LINK_KEY, serializeWalletLink(link));
  } catch {
    // Storage blocked: the Supabase session itself still carries the login.
  }
}

function clearLink() {
  try {
    window.localStorage.removeItem(LINK_KEY);
  } catch {
    // nothing to clear
  }
}

function walletSessionError(error: unknown): Error {
  const record = (error ?? {}) as { code?: unknown; message?: unknown; status?: unknown };
  const code = String(record.code ?? "").toLowerCase();
  const message = String(record.message ?? (error instanceof Error ? error.message : "") ?? "");
  const lower = message.toLowerCase();
  if (/web3_provider_disabled/.test(code) || /web3_provider_disabled/.test(lower)) {
    return new Error(
      "Wallet sign-in for uploads is not switched on for the PLUCO account server yet, so this upload could not be linked to your account. Nothing was uploaded."
    );
  }
  if (/uri which is not allowed|signed for another app/.test(lower)) {
    return new Error(
      "Wallet sign-in was rejected because this site address is not on the PLUCO account server's allowlist yet. Nothing was uploaded — this needs an operator fix, not another signature."
    );
  }
  if (/load failed|failed to fetch|network|fetch is aborted|aborted/.test(lower)) {
    return new Error(
      "Wallet sign-in could not reach the PLUCO account server. Check your connection and try the upload again — nothing was uploaded."
    );
  }
  if (/captcha/.test(code) || /captcha/.test(lower)) {
    return new Error("Wallet sign-in needs a verification check that could not run here. Open PLUCO in a normal browser tab and try again — nothing was uploaded.");
  }
  if (/rate.?limit|too many/.test(code) || /rate.?limit|too many/.test(lower) || record.status === 429) {
    return new Error("Too many wallet sign-in attempts right now. Wait a minute, then try the upload again — nothing was uploaded.");
  }
  if (/signature/.test(lower) || /jwt|token|expired/.test(lower)) {
    return new Error("Wallet sign-in was not accepted (" + (message || "signature check failed") + "). Nothing was uploaded — try again.");
  }
  return new Error("Wallet sign-in could not be completed: " + (message || "the account service did not answer") + ". Nothing was uploaded.");
}

function signatureCancelled(error: unknown): boolean {
  const record = (error ?? {}) as { code?: unknown; message?: unknown };
  if (record.code === 4001) return true;
  const message = error instanceof Error ? error.message : String(record.message ?? "");
  return /reject|denied|cancel/i.test(message);
}

export type WalletSupabaseSession = {
  supabase: import("@supabase/supabase-js").SupabaseClient;
  userId: string;
};

/**
 * Return the Supabase session for this wallet, signing in with the wallet
 * (one free EIP-4361 signature) when there is none yet or the stored session
 * belongs to another wallet. The returned user id is the upload folder the
 * storage rules bind to this wallet's account.
 */
export async function ensureWalletSupabaseSession(
  provider: InjectedProvider | null | undefined,
  address: string | null | undefined,
): Promise<WalletSupabaseSession> {
  const resolvedProvider = provider ?? activeWallet.provider;
  const resolvedAddress = address ?? activeWallet.account;
  const wallet = normalizeWalletAddress(resolvedAddress);
  if (!wallet) throw new Error("Connect your wallet first — your wallet is your PLUCO account.");
  if (!resolvedProvider) throw new Error("Connect your wallet first — your wallet is your PLUCO account.");
  provider = resolvedProvider;
  address = resolvedAddress;

  const { supabaseBrowser } = await import("@/lib/supabase");
  const supabase = supabaseBrowser();

  const { data: existing, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) {
    throw new Error("Could not check your PLUCO wallet session: " + sessionError.message + " Nothing was uploaded.");
  }
  const link = readLink();
  // Reuse only when BOTH the local link and the session's own web3
  // identity name this wallet. The local link alone is browser storage
  // (editable, and possibly stale after an account switch), so it must
  // never be the only evidence that a stored session is this wallet's.
  const existingWallet = existing.session
    ? walletIdentityAddress(
        existing.session.user.identities as unknown as
          | { id?: string | null; provider?: string | null; identity_data?: Record<string, unknown> | null }[]
          | undefined,
      )
    : null;
  if (
    existing.session &&
    existingWallet === wallet &&
    walletLinkMatches(link, wallet, existing.session.user.id)
  ) {
    return { supabase, userId: existing.session.user.id };
  }
  if (existing.session) {
    // A session for a different wallet (or one this browser did not link):
    // never upload under another account's id — end it and sign in again.
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    clearLink();
  }

  const { BrowserProvider, getAddress } = await import("ethers");
  let checksummed: string;
  try {
    checksummed = getAddress(address as string);
  } catch {
    throw new Error("That wallet address is not valid. Reconnect your wallet and try again.");
  }
  let signer;
  try {
    signer = await new BrowserProvider(provider as never).getSigner();
  } catch {
    throw new Error("Your wallet could not be reached to sign in. Reconnect it and try again — nothing was uploaded.");
  }
  const signerAddress = (await signer.getAddress()).toLowerCase();
  if (signerAddress !== wallet) {
    throw new Error("Your wallet account changed. Reconnect the wallet shown on the page and try again — nothing was uploaded.");
  }

  const nonceBytes = new Uint8Array(16);
  crypto.getRandomValues(nonceBytes);
  const now = Date.now();
  const message = buildSiweMessage({
    domain: window.location.host,
    address: checksummed,
    statement: SIGN_IN_STATEMENT,
    uri: window.location.origin,
    chainId: BASE_CHAIN_ID,
    nonce: nonceFromBytes(nonceBytes),
    issuedAt: new Date(now).toISOString(),
    expirationTime: new Date(now + 10 * 60_000).toISOString(),
  });

  let signature: string;
  try {
    signature = await signer.signMessage(message);
  } catch (error) {
    if (signatureCancelled(error)) {
      throw new Error("Sign-in signature cancelled in your wallet. Nothing was uploaded.");
    }
    throw new Error("Your wallet did not sign the PLUCO sign-in message. Nothing was uploaded — try again.");
  }

  // The message/signature form is wallet-agnostic (works for the Privy
  // embedded wallet and any connected wallet app).
  const credentials = { chain: "ethereum", message, signature } as unknown as Parameters<
    typeof supabase.auth.signInWithWeb3
  >[0];
  const { data, error } = await supabase.auth.signInWithWeb3(credentials);
  if (error) throw walletSessionError(error);
  const user = data.user;
  if (!user) throw new Error("Wallet sign-in did not return a PLUCO account. Nothing was uploaded.");

  const sessionWallet = walletIdentityAddress(
    user.identities as unknown as
      | { id?: string | null; provider?: string | null; identity_data?: Record<string, unknown> | null }[]
      | undefined,
  );
  if (sessionWallet !== wallet) {
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    clearLink();
    throw new Error("The wallet sign-in session did not match this wallet. Nothing was uploaded.");
  }
  writeLink({ address: wallet, userId: user.id });
  return { supabase, userId: user.id };
}

/** End the Supabase wallet session on this browser only (scope local:
 * disconnecting here must not revoke the wallet's sessions on other
 * devices). Called when the wallet disconnects.
 *
 * `expectedAddress` binds the sign-out to the wallet that disconnected:
 * this runs async (dynamic import), and a different wallet may have
 * signed in meanwhile — its session/link must never be cleared by the
 * previous wallet's disconnect. When the stored link or the session's
 * own web3 identity names a different wallet, this is a no-op. When
 * neither can prove the session is the expected wallet's, it is also
 * left alone (fail closed for the other account). */
export async function signOutWalletSupabaseSession(expectedAddress?: string | null): Promise<void> {
  const expected = expectedAddress ? normalizeWalletAddress(expectedAddress) : null;
  if (expectedAddress && !expected) return;
  const link = expected ? readLink() : null;
  if (expected && link && link.address !== expected) return;
  try {
    const { supabaseBrowser } = await import("@/lib/supabase");
    const supabase = supabaseBrowser();
    const { data } = expected ? await supabase.auth.getSession() : { data: { session: null } };
    if (expected && data.session) {
      const sessionWallet = walletIdentityAddress(
        data.session.user.identities as unknown as
          | { id?: string | null; provider?: string | null; identity_data?: Record<string, unknown> | null }[]
          | undefined,
      );
      if (sessionWallet !== expected && !(sessionWallet === null && link?.address === expected)) return;
      if (link && !walletLinkMatches(link, expected, data.session.user.id)) return;
    } else if (expected && !link) {
      return;
    }
    clearLink();
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Network unavailable: keep the link so a later disconnect can retry
    // the guarded sign-out instead of orphaning the session silently.
  }
}

export { isValidWalletAddress };
