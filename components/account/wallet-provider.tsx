"use client";

import dynamic from "next/dynamic";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  accountList,
  announcedWallet,
  BASE_CHAIN_ID,
  connectInjected,
  readChainId,
  subscribeInjected,
  switchToBase as switchProviderToBase,
  type InjectedProvider,
  type WalletOption,
} from "@/lib/injected-wallet";
import { loadChainConfig } from "@/lib/chain-config";
import type { PrivyControls, PrivyLoginMethod, PrivySession } from "@/components/account/privy-bridge";
import type { WalletAppId } from "@/lib/wallet-apps";
import { WalletConnectModal } from "@/components/account/walletconnect-modal";

// Privy loads only when a public App ID is configured; it renders no UI itself
// here (the login modal is Privy's), so children stay outside and never remount.
const PrivyBridge = dynamic(() => import("@/components/account/privy-bridge"), { ssr: false });

export type EmailWalletStatus = "loading" | "setup" | "ready";

type WalletState = {
  account: string | null;
  provider: InjectedProvider | null;
  chainId: number | null;
  connecting: boolean;
  error: string | null;
  onBase: boolean;
  options: WalletOption[];
  activeName: string | null;
  emailWallet: EmailWalletStatus;
  connect: (id?: string) => Promise<void>;
  disconnect: () => void;
  switchToBase: () => Promise<void>;
  switchChain: (chainId: number) => Promise<void>;
};

type SelectedWallet = WalletOption & { disconnectSdk?: () => Promise<void> };

const WalletContext = createContext<WalletState | null>(null);
const STORAGE_KEY = "pluco.injected-wallet";
const SDK_IDS: WalletAppId[] = ["coinbase", "metamask", "walletconnect"];

function storedWallet(): string | null {
  try { return window.localStorage.getItem(STORAGE_KEY); } catch { return null; }
}

function storeWallet(rdns: string | null) {
  try {
    if (rdns) window.localStorage.setItem(STORAGE_KEY, rdns);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // A wallet can still be connected when browser storage is unavailable.
  }
}

function clearLegacySession() {
  try {
    window.localStorage.removeItem("vectolith.wallet");
    window.localStorage.removeItem("vectolith.wallet.name");
  } catch {
    // The local session can still be cleared in memory.
  }
}

function connectError(error: unknown, fallback: string): string {
  const code = (error as { code?: number } | null)?.code;
  if (code === 4001) return "Wallet connection cancelled.";
  const message = error instanceof Error ? error.message : "";
  if (/reject|denied|cancel/i.test(message)) return "Wallet connection cancelled.";
  return message || fallback;
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [options, setOptions] = useState<WalletOption[]>([]);
  const [selected, setSelected] = useState<SelectedWallet | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wcUri, setWcUri] = useState<string | null>(null);
  const wcAbort = useRef<(() => void) | null>(null);
  const [privyAppId, setPrivyAppId] = useState<string | null>(
    process.env.NEXT_PUBLIC_PRIVY_APP_ID || null,
  );
  const generation = useRef(0);
  const restoreAttempts = useRef(new Set<InjectedProvider>());
  const walletConnectProjectId = useRef("");
  const [privyReady, setPrivyReady] = useState(false);
  const privyControls = useRef<PrivyControls | null>(null);
  const privyTimeout = useRef<number | null>(null);
  const privySession = useRef<PrivySession | null>(null);
  const pendingPrivy = useRef(false);
  const intentionalDisconnect = useRef(false);
  const selectedRef = useRef<SelectedWallet | null>(null);
  useEffect(() => { selectedRef.current = selected; }, [selected]);
  useEffect(() => () => {
    if (privyTimeout.current !== null) window.clearTimeout(privyTimeout.current);
  }, []);

  // Public config: WalletConnect project id + Privy App ID (both public).
  useEffect(() => {
    let live = true;
    void loadChainConfig().then((config) => {
      if (!live) return;
      walletConnectProjectId.current = config.walletConnectProjectId;
      setPrivyAppId(config.privyAppId || "");
    }).catch(() => {
      if (live) setPrivyAppId((current) => current ?? "");
    });
    return () => { live = false; };
  }, []);

  const clearPrivyTimeout = useCallback(() => {
    if (privyTimeout.current !== null) {
      window.clearTimeout(privyTimeout.current);
      privyTimeout.current = null;
    }
  }, []);

  const selectSession = useCallback((wallet: SelectedWallet, address: string, chain: number) => {
    clearPrivyTimeout();
    pendingPrivy.current = false;
    setSelected(wallet);
    setAccount(address);
    setChainId(chain);
    storeWallet(wallet.rdns);
    clearLegacySession();
    setConnecting(false);
    setError(null);
  }, [clearPrivyTimeout]);

  // Restore a direct SDK session (Coinbase / MetaMask / WalletConnect) without prompting.
  useEffect(() => {
    const saved = storedWallet();
    if (saved === "hosted") {
      // The old aggregator session cannot be restored; the user reconnects once.
      storeWallet(null);
      clearLegacySession();
      return;
    }
    if (!saved || !SDK_IDS.includes(saved as WalletAppId)) return;
    const currentGeneration = generation.current;
    let live = true;
    void (async () => {
      try {
        const config = await loadChainConfig();
        const { connectWalletApp } = await import("@/lib/wallet-apps");
        const session = await connectWalletApp(saved as WalletAppId, config.walletConnectProjectId, true);
        if (!live || !session || generation.current !== currentGeneration || selectedRef.current) return;
        selectSession(
          { id: session.id, name: session.name, rdns: session.rdns, provider: session.provider, disconnectSdk: session.disconnect },
          session.address,
          session.chainId,
        );
      } catch {
        // A stale SDK session simply stays disconnected; connecting again is one tap.
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Injected EIP-6963 wallet discovery.
  useEffect(() => {
    const activeGeneration = generation;
    function announce(event: Event) {
      const wallet = announcedWallet((event as CustomEvent<unknown>).detail);
      if (!wallet) return;
      setOptions((current) => {
        if (current.some((item) => item.id === wallet.id || (item.id !== "legacy" && item.provider === wallet.provider))) return current;
        return [...current.filter((item) => item.id !== "legacy" || item.provider !== wallet.provider), wallet];
      });
    }
    window.addEventListener("eip6963:announceProvider", announce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    const timer = window.setTimeout(() => {
      const legacy = (window as Window & { ethereum?: InjectedProvider }).ethereum;
      if (!legacy || typeof legacy.request !== "function") return;
      setOptions((current) => current.some((item) => item.provider === legacy)
        ? current
        : [...current, { id: "legacy", name: "Browser wallet", rdns: "legacy", provider: legacy }]);
    }, 150);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("eip6963:announceProvider", announce);
      activeGeneration.current++;
    };
  }, []);

  // Restore an injected wallet session without prompting.
  useEffect(() => {
    if (selected) return;
    const saved = storedWallet();
    let matches = options.filter((item) => item.rdns === saved);
    if (saved === "legacy" && !matches.length) {
      const legacy = (window as Window & { ethereum?: InjectedProvider }).ethereum;
      matches = options.filter((item) => item.provider === legacy);
    }
    if (!saved || matches.length !== 1 || restoreAttempts.current.has(matches[0].provider)) return;
    const wallet = matches[0];
    restoreAttempts.current.add(wallet.provider);
    const currentGeneration = generation.current;
    void (async () => {
      try {
        const session = await connectInjected(wallet.provider, true);
        if (!session) return;
        if (generation.current !== currentGeneration) return;
        selectSession(wallet, session.account, session.chainId);
      } catch (error) {
        if (generation.current === currentGeneration) {
          setError(error instanceof Error ? error.message : "Could not restore the wallet connection.");
        }
      }
    })();
  }, [options, selected, selectSession]);

  const disconnect = useCallback(() => {
    generation.current++;
    intentionalDisconnect.current = true;
    pendingPrivy.current = false;
    clearPrivyTimeout();
    storeWallet(null);
    clearLegacySession();
    const current = selectedRef.current;
    if (current?.rdns === "privy") {
      void privyControls.current?.logout().catch((error: unknown) =>
        setError(error instanceof Error ? error.message : "Could not sign out of the email wallet."));
    } else if (current?.disconnectSdk) {
      void current.disconnectSdk().catch((error: unknown) =>
        setError(error instanceof Error ? error.message : "Could not disconnect the wallet."));
    }
    setSelected(null);
    setAccount(null);
    setChainId(null);
    setConnecting(false);
    setError(null);
  }, [clearPrivyTimeout]);

  // Provider events for the selected wallet, whichever SDK supplied it.
  useEffect(() => {
    if (!selected) return;
    const wallet = selected.provider;
    function accountsChanged(value: unknown) {
      try {
        const accounts = accountList(value);
        if (!accounts.length) disconnect();
        else setAccount(accounts[0]);
      } catch {
        disconnect();
        setError("The wallet returned an invalid account list. Reconnect to continue.");
      }
    }
    function chainChanged(value: unknown) {
      if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) {
        setChainId(null);
        setError("The wallet returned an invalid network.");
        return;
      }
      setChainId(Number(BigInt(value)));
    }
    function providerDisconnected() {
      if (intentionalDisconnect.current) return;
      disconnect();
      setError("The wallet disconnected. Reconnect to continue.");
    }
    intentionalDisconnect.current = false;
    return subscribeInjected(wallet, { accounts: accountsChanged, chain: chainChanged, disconnect: providerDisconnected });
  }, [selected, disconnect]);

  const onPrivyControls = useCallback((controls: PrivyControls | null) => {
    privyControls.current = controls;
    setPrivyReady(Boolean(controls?.ready));
  }, []);

  const onPrivySession = useCallback((session: PrivySession | null) => {
    privySession.current = session;
    if (!session) {
      if (selectedRef.current?.rdns === "privy") {
        setSelected(null);
        setAccount(null);
        setChainId(null);
        storeWallet(null);
      }
      return;
    }
    if (pendingPrivy.current || storedWallet() === "privy") {
      pendingPrivy.current = false;
      selectSession(
        { id: "privy", name: "Email wallet", rdns: "privy", provider: session.provider },
        session.address,
        session.chainId,
      );
    }
  }, [selectSession]);

  const onPrivyLoginError = useCallback((message: string) => {
    if (!pendingPrivy.current) return;
    pendingPrivy.current = false;
    clearPrivyTimeout();
    setConnecting(false);
    setError(message);
  }, [clearPrivyTimeout]);

  const connect = useCallback(async (id?: string) => {
    const target = id ?? (privyAppId ? "privy" : "walletconnect");

    if (target === "privy" || target.startsWith("privy:")) {
      const method = (target.split(":")[1] || "email") as PrivyLoginMethod;
      if (!privyAppId) {
        setError("Email wallet is not set up yet. Connect a wallet app below.");
        return;
      }
      const session = privySession.current;
      if (session) {
        generation.current++;
        selectSession(
          { id: "privy", name: "Email wallet", rdns: "privy", provider: session.provider },
          session.address,
          session.chainId,
        );
        return;
      }
      if (!privyControls.current?.ready) {
        setError("Email wallet is still loading. Try again in a moment.");
        return;
      }
      pendingPrivy.current = true;
      setConnecting(true);
      setError(null);
      clearPrivyTimeout();
      // A login that produces no wallet within 20s must not leave the UI
      // stuck on "Connecting…": clear the pending state so the user can
      // retry. If they did finish signing in after this fires, tapping
      // Continue again picks up the existing Privy session above.
      privyTimeout.current = window.setTimeout(() => {
        privyTimeout.current = null;
        if (!pendingPrivy.current) return;
        pendingPrivy.current = false;
        setConnecting(false);
        setError(
          "Sign-in is taking too long and no wallet arrived. If you finished signing in, tap Continue again; otherwise retry or connect a wallet app below.",
        );
      }, 20000);
      privyControls.current.login(method);
      return;
    }

    if (SDK_IDS.includes(target as WalletAppId)) {
      const currentGeneration = ++generation.current;
      setConnecting(true);
      setError(null);
      try {
        const config = await loadChainConfig();
        walletConnectProjectId.current = config.walletConnectProjectId;
        const { connectWalletApp } = await import("@/lib/wallet-apps");
        const session = await connectWalletApp(
          target as WalletAppId,
          config.walletConnectProjectId,
          false,
          (uri, abort) => { wcAbort.current = abort; setWcUri(uri); },
        );
        if (!session) throw new Error("The wallet did not provide an account.");
        if (generation.current !== currentGeneration) return;
        selectSession(
          { id: session.id, name: session.name, rdns: session.rdns, provider: session.provider, disconnectSdk: session.disconnect },
          session.address,
          session.chainId,
        );
      } catch (error) {
        if (generation.current === currentGeneration) {
          setError(connectError(error, "Could not connect the wallet."));
        }
      } finally {
        setWcUri(null);
        wcAbort.current = null;
        if (generation.current === currentGeneration) setConnecting(false);
      }
      return;
    }

    const wallet = options.find((item) => item.id === target);
    if (!wallet) {
      setError("Choose a wallet from the connect menu.");
      return;
    }
    const currentGeneration = ++generation.current;
    setConnecting(true);
    setError(null);
    try {
      const session = await connectInjected(wallet.provider);
      if (!session) throw new Error("The wallet did not provide an account.");
      if (generation.current !== currentGeneration) return;
      selectSession(wallet, session.account, session.chainId);
    } catch (error) {
      if (generation.current === currentGeneration) {
        setError(connectError(error, "Could not connect the wallet."));
      }
    } finally {
      if (generation.current === currentGeneration) setConnecting(false);
    }
  }, [options, privyAppId, selectSession, clearPrivyTimeout]);

  const switchChain = useCallback(async (target: number) => {
    if (target !== BASE_CHAIN_ID) throw new Error("Only Base mainnet is supported.");
    if (!selected) throw new Error("Connect a wallet first.");
    const currentGeneration = generation.current;
    try {
      await switchProviderToBase(selected.provider);
      const currentChain = await readChainId(selected.provider);
      if (generation.current !== currentGeneration) throw new Error("Wallet connection changed. Reconnect before transacting.");
      if (currentChain !== BASE_CHAIN_ID) throw new Error("The wallet is not on Base. No transaction was sent.");
      setChainId(currentChain);
      setError(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not switch to Base.");
      throw error;
    }
  }, [selected]);

  const switchToBase = useCallback(() => switchChain(BASE_CHAIN_ID), [switchChain]);
  // "ready" only once Privy itself reports ready; before that the buttons
  // honestly say sign-in is still loading instead of failing on tap.
  const emailWallet: EmailWalletStatus =
    privyAppId === null ? "loading" : !privyAppId ? "setup" : privyReady ? "ready" : "loading";
  const value = useMemo<WalletState>(() => ({
    account,
    provider: selected?.provider ?? null,
    chainId,
    connecting,
    error,
    onBase: chainId === BASE_CHAIN_ID,
    options,
    activeName: selected?.name ?? null,
    emailWallet,
    connect,
    disconnect,
    switchToBase,
    switchChain,
  }), [account, selected, chainId, connecting, error, options, emailWallet, connect, disconnect, switchToBase, switchChain]);

  return (
    <WalletContext.Provider value={value}>
      {privyAppId ? (
        <PrivyBridge
          appId={privyAppId}
          onControls={onPrivyControls}
          onSession={onPrivySession}
          onLoginError={onPrivyLoginError}
        >
          {null}
        </PrivyBridge>
      ) : null}
      {children}
      {wcUri ? (
        <WalletConnectModal
          uri={wcUri}
          onCancel={() => { wcAbort.current?.(); setWcUri(null); }}
        />
      ) : null}
    </WalletContext.Provider>
  );
}

export function useWallet() {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside WalletProvider");
  return ctx;
}

export function shortAddress(address: string | null) {
  return address ? address.slice(0, 6) + "…" + address.slice(-4) : "";
}
