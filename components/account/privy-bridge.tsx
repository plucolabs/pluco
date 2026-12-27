"use client";

/**
 * Privy email embedded wallet bridge (OpenSea-style): "Continue with email"
 * sends a one-time code, Privy auto-creates a self-custodial embedded EVM
 * wallet for users without one, and the same wallet syncs across devices.
 *
 * This module is dynamically imported only when a public Privy App ID is
 * configured (NEXT_PUBLIC_PRIVY_APP_ID or privyAppId in public/config.json),
 * keeping the SDK out of the initial bundle. No Privy app secret ever belongs
 * in client code or the repo.
 */

import { useEffect, useRef } from "react";
import {
  PrivyProvider,
  useLogin,
  usePrivy,
  useWallets,
  type PrivyProviderProps,
} from "@privy-io/react-auth";
import { BASE_CHAIN_ID, readChainId, type InjectedProvider } from "@/lib/injected-wallet";
import { adaptProvider } from "@/lib/wallet-apps";

export type PrivyLoginMethod = "email" | "google" | "apple" | "passkey";

export type PrivyControls = {
  ready: boolean;
  authenticated: boolean;
  login: (method?: PrivyLoginMethod) => void;
  logout: () => Promise<void>;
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
  onLoginError: (message: string) => void;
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
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      window.setTimeout(
        () => reject(new Error("Your email wallet took too long to load. Tap Continue again to retry.")),
        ms,
      );
    }),
  ]);
}

function PrivySync({ onControls, onSession, onLoginError }: Omit<PrivyBridgeProps, "appId" | "children">) {
  const { ready, authenticated, logout } = usePrivy();
  const { wallets } = useWallets();
  const { login } = useLogin({
    onError: (error) => {
      const code = typeof error === "string" ? error : "";
      onLoginError(code.includes("exited") || code.includes("cancel")
        ? "Wallet connection cancelled."
        : "Sign-in did not complete. Try again.");
    },
  });
  const reported = useRef<string | null>(null);

  useEffect(() => {
    onControls({
      ready,
      authenticated,
      login: (method = "email") => login({ loginMethods: [method] }),
      logout,
    });
  }, [ready, authenticated, login, logout, onControls]);

  useEffect(() => () => onControls(null), [onControls]);

  const embedded = wallets.find(
    (wallet) => wallet.walletClientType === "privy" || wallet.walletClientType === "privy-v2",
  );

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
    let live = true;
    void (async () => {
      try {
        if (embedded.chainId !== "eip155:" + BASE_CHAIN_ID) {
          await withTimeout(embedded.switchChain(BASE_CHAIN_ID), 20000);
        }
        const raw = await withTimeout(embedded.getEthereumProvider(), 20000);
        const provider = adaptProvider(raw as Parameters<typeof adaptProvider>[0]);
        const chainId = await readChainId(provider);
        if (!live) return;
        reported.current = key;
        onSession({ address: embedded.address, chainId, provider });
      } catch (error) {
        // Allow a later retry to report this wallet again.
        reported.current = null;
        if (live) {
          onLoginError(error instanceof Error ? error.message : "Could not load your email wallet.");
        }
      }
    })();
    return () => { live = false; };
  }, [ready, authenticated, embedded, onSession, onLoginError]);

  return null;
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
