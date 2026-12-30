"use client";

/**
 * Privy email embedded wallet bridge (OpenSea-style): "Continue with email"
 * sends a one-time code, Privy auto-creates a self-custodial embedded EVM
 * wallet for users without one, and the same wallet syncs across devices.
 *
 * The account wallet is created automatically as part of sign-up/sign-in
 * and re-attached automatically on every later login (same address, never a
 * new one). If automatic creation has not happened yet for a signed-in
 * account with no wallet, it is created silently once; an account that
 * already has a wallet never gets a second one.
 *
 * This wallet IS the PLUCO account: the same account collects and creates.
 *
 * This module is dynamically imported only when a public Privy App ID is
 * configured (NEXT_PUBLIC_PRIVY_APP_ID or privyAppId in public/config.json),
 * keeping the SDK out of the initial bundle. No Privy app secret ever belongs
 * in client code or the repo.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  PrivyProvider,
  useExportWallet,
  useLinkAccount,
  useLogin,
  usePrivy,
  useWallets,
  type PrivyProviderProps,
} from "@privy-io/react-auth";
import { BASE_CHAIN_ID, readChainId, type InjectedProvider } from "@/lib/injected-wallet";
import { adaptProvider } from "@/lib/wallet-apps";
import {
  hasEmbeddedWalletOnUser,
  isEmbeddedWalletAlreadyExistsError,
  primaryEmbeddedWallet,
  shouldCreateEmbeddedWallet,
} from "@/lib/wallet/account-wallet";

export type PrivyLoginMethod = "email" | "google" | "passkey";

export type PrivyControls = {
  ready: boolean;
  authenticated: boolean;
  login: (method?: PrivyLoginMethod) => void;
  logout: () => Promise<void>;
  /** Post-login passkey enrolment (Privy linkPasskey); existing sign-ins only. */
  linkPasskey?: () => void;
  hasPasskey?: boolean;
  /**
   * Open Privy's secure export window (recovery phrase / private key) for
   * the account's embedded wallet. The phrase/key stays inside Privy's
   * isolated window and is never exposed to PLUCO.
   */
  exportWallet: (address?: string) => Promise<void>;
};

export type PrivySession = {
  address: string;
  chainId: number;
  provider: InjectedProvider;
};

export type PrivyBridgeProps = {
  appId: string;
  onControls: (controls: PrivyControls | null) => void;
  onSession: (session: PrivySession | null) => void;
  onLoginError: (message: string, kind?: "login" | "wallet") => void;
  children: React.ReactNode;
};

const baseChain = {
  id: BASE_CHAIN_ID,
  name: "Base",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: [process.env.NEXT_PUBLIC_BASE_RPC_URL || "https://mainnet.base.org"] },
  },
  blockExplorers: {
    default: { name: "BaseScan", url: "https://basescan.org" },
  },
};

/** Reject if Privy's wallet plumbing hangs, so the UI can offer a retry. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer = 0;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timer = window.setTimeout(
        () => reject(new Error("Your email wallet took too long to load. Tap Continue again to retry.")),
        ms,
      );
    }),
  ]).finally(() => window.clearTimeout(timer));
}

function PrivySync({ onControls, onSession, onLoginError }: Omit<PrivyBridgeProps, "appId" | "children">) {
  const { ready, authenticated, logout, createWallet, user } = usePrivy();
  const { linkPasskey } = useLinkAccount();
  const { exportWallet } = useExportWallet();
  const hasPasskey = Boolean(user?.linkedAccounts?.some((row) => row.type === "passkey"));
  const [passkeyDismissed, setPasskeyDismissed] = useState(false);
  useEffect(() => {
    try {
      const dismissed = Boolean(user?.id && window.localStorage.getItem("pluco:passkey-prompt:" + user.id));
      queueMicrotask(() => setPasskeyDismissed(dismissed));
    } catch { /* prompt simply shows */ }
  }, [user?.id]);
  const { wallets, ready: walletsReady } = useWallets();
  const { login } = useLogin({
    onError: (error) => {
      const code = typeof error === "string" ? error : "";
      onLoginError(code.includes("exited") || code.includes("cancel")
        ? "Wallet connection cancelled."
        : "Sign-in did not complete. Try again.", "login");
    },
  });
  const reported = useRef<string | null>(null);
  const autoCreateAttempted = useRef(false);
  const loadAttempt = useRef<{ key: string; at: number; nonce: number } | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  // One wallet per account: the primary embedded wallet is the account's
  // wallet on every login, never a fresh address.
  const embedded = primaryEmbeddedWallet(wallets);
  // The account already owns an embedded wallet (even if `wallets` has not
  // listed it yet): never create another one in that case.
  const hasLinkedEmbedded = hasEmbeddedWalletOnUser(user?.linkedAccounts);

  // Authenticated but no embedded wallet: createOnLogin may have failed
  // (or the account predates it). After a grace period for the automatic
  // creation, try createWallet once — silently, with no setup screen. A
  // later Continue tap retries it.
  const attemptCreateWallet = useCallback(async () => {
    try {
      await withTimeout(createWallet(), 60000);
      // useWallets updates with the new wallet and the session effect
      // below reports it; nothing else to do here.
    } catch (error) {
      // Automatic creation and this call raced: the wallet already exists,
      // so this is success. The wallets list reports the existing wallet.
      if (isEmbeddedWalletAlreadyExistsError(error)) return;
      // autoCreateAttempted stays set: no automatic retry loop. A manual
      // Continue tap calls attemptCreateWallet again directly.
      onLoginError(
        "You are signed in, but your email wallet could not be created. Tap Continue to try again, or connect a wallet app below.",
        "wallet",
      );
    }
  }, [createWallet, onLoginError]);

  useEffect(() => {
    if (!ready || !authenticated || embedded) {
      if (!authenticated || embedded) autoCreateAttempted.current = false;
      return;
    }
    if (!shouldCreateEmbeddedWallet({
      ready,
      authenticated,
      walletsReady,
      hasEmbeddedInWallets: Boolean(embedded),
      hasEmbeddedOnUser: hasLinkedEmbedded,
      alreadyAttempted: autoCreateAttempted.current,
    })) return;
    const timer = window.setTimeout(() => {
      if (autoCreateAttempted.current) return;
      autoCreateAttempted.current = true;
      void attemptCreateWallet();
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [ready, authenticated, walletsReady, embedded, hasLinkedEmbedded, attemptCreateWallet]);

  // The account owns a wallet but this device has not loaded it: surface it
  // so the user can retry instead of waiting silently.
  useEffect(() => {
    if (!ready || !authenticated || embedded || !hasLinkedEmbedded || !walletsReady) return;
    const timer = window.setTimeout(() => {
      onLoginError(
        "You are signed in, and your wallet is on this account, but it could not be loaded on this device yet. Tap Continue to try again.",
        "wallet",
      );
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [ready, authenticated, embedded, hasLinkedEmbedded, walletsReady, onLoginError]);

  useEffect(() => {
    onControls({
      ready,
      authenticated,
      login: (method = "email") => {
        if (authenticated && !embedded) {
          // Already signed in: a fresh login modal cannot help; retry
          // creating (or loading) the embedded wallet instead.
          if (hasLinkedEmbedded) {
            loadAttempt.current = null;
            setRetryNonce((nonce) => nonce + 1);
          } else {
            void attemptCreateWallet();
          }
          return;
        }
        if (authenticated && embedded) {
          // Signed in with a wallet whose session load failed earlier:
          // re-run the load instead of reopening the login modal.
          loadAttempt.current = null;
          setRetryNonce((nonce) => nonce + 1);
          return;
        }
        login({ loginMethods: [method] });
      },
      logout,
      linkPasskey: () => linkPasskey(),
      hasPasskey,
      exportWallet: async (address?: string) => {
        if (!authenticated || !embedded) {
          throw new Error("Your email wallet is not ready to export yet.");
        }
        await exportWallet({ address: address || embedded.address });
      },
    });
  }, [ready, authenticated, embedded, hasLinkedEmbedded, login, logout, onControls, attemptCreateWallet, linkPasskey, hasPasskey, exportWallet]);

  useEffect(() => () => onControls(null), [onControls]);

  useEffect(() => {
    if (!ready) return;
    if (!authenticated || !embedded) {
      if (reported.current !== null) {
        reported.current = null;
        onSession(null);
      }
      return;
    }
    const key = embedded.address + ":" + embedded.chainId;
    if (reported.current === key) return;
    // A failed load must not retry in a tight loop just because the
    // wallets array identity changed; explicit Continue taps bump the
    // nonce and bypass this cooldown.
    const last = loadAttempt.current;
    if (last && last.key === key && last.nonce === retryNonce && Date.now() - last.at < 15000) return;
    loadAttempt.current = { key, at: Date.now(), nonce: retryNonce };
    let live = true;
    void (async () => {
      try {
        if (embedded.chainId !== "eip155:" + BASE_CHAIN_ID) {
          await withTimeout(embedded.switchChain(BASE_CHAIN_ID), 60000);
        }
        const raw = await withTimeout(embedded.getEthereumProvider(), 60000);
        const provider = adaptProvider(raw as Parameters<typeof adaptProvider>[0]);
        const chainId = await readChainId(provider);
        if (!live) return;
        reported.current = key;
        onSession({ address: embedded.address, chainId, provider });
      } catch (error) {
        // Allow a later retry to report this wallet again. The failure is
        // always surfaced to the provider, never swallowed here.
        reported.current = null;
        if (live) {
          onLoginError(error instanceof Error ? error.message : "Could not load your email wallet.", "wallet");
        }
      }
    })();
    return () => { live = false; };
  }, [ready, authenticated, embedded, onSession, onLoginError, retryNonce]);

  if (!ready || !authenticated || hasPasskey || passkeyDismissed) return null;
  return (
    <div role="status" className="fixed bottom-3 left-3 z-[96] max-w-[340px] border border-line-strong bg-ink/95 p-4 text-[12px] leading-5 text-body shadow-2xl backdrop-blur-xl">
      <p className="font-medium text-paper">Add a passkey to this account?</p>
      <p className="mt-1 text-faint">
        Optional: next time you can sign in with a passkey instead of an
        email code. Same account, same wallet.
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => linkPasskey()}
          className="focus-ring inline-flex min-h-11 items-center rounded-full bg-paper px-4 text-[12px] font-semibold text-ink">
          Add passkey
        </button>
        <button type="button" onClick={() => {
            setPasskeyDismissed(true);
            try { if (user?.id) window.localStorage.setItem("pluco:passkey-prompt:" + user.id, "1"); } catch { /* session-only dismiss */ }
          }}
          className="focus-ring inline-flex min-h-11 items-center rounded-full border border-line px-4 text-[12px] text-mute">
          Not now
        </button>
      </div>
    </div>
  );
}

export default function PrivyBridge({ appId, onControls, onSession, onLoginError, children }: PrivyBridgeProps) {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
  const config: PrivyProviderProps["config"] = {
    // Apple needs own Apple OAuth credentials in the Privy dashboard; add "apple" once configured.
    loginMethods: ["email", "google", "passkey"],
    appearance: {
      theme: "dark",
      accentColor: "#ffffff",
      logo: window.location.origin + basePath + "/brand/pluco-wordmark-white.png",
      landingHeader: "Log in or sign up",
      loginMessage: "Your wallet is created automatically and syncs across devices.",
    },
    embeddedWallets: {
      // Creates the wallet on first sign-in for accounts that have none;
      // an account that already has one keeps the same wallet on every login.
      ethereum: { createOnLogin: "users-without-wallets" },
      solana: { createOnLogin: "off" },
    },
    // External wallets connect through pluco's direct SDK buttons, not Privy.
    externalWallets: { disableAllExternalWallets: true },
    defaultChain: baseChain,
    supportedChains: [baseChain],
  };
  return (
    <PrivyProvider appId={appId} config={config}>
      <PrivySync onControls={onControls} onSession={onSession} onLoginError={onLoginError} />
      {children}
    </PrivyProvider>
  );
}
