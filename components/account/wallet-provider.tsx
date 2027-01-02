"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  accountList,
  announcedWallet,
  BASE_CHAIN_ID,
  connectInjected,
  readChainId,
  subscribeInjected,
  switchToBase as switchProviderToBase,
  switchToChain as switchProviderToChain,
  type InjectedProvider,
  type WalletOption,
} from "@/lib/injected-wallet";
import { loadChainConfig } from "@/lib/chain-config";
import { evmChainById, isSupportedEvmChainId } from "@/lib/chains";
import type { AccountWalletSummary, LinkAccountKind, LinkedAccountSummary, PrivyControls, PrivyLoginMethod, PrivySession } from "@/components/account/privy-bridge";
import type { WalletAppId } from "@/lib/wallet-apps";
import { WalletConnectModal } from "@/components/account/walletconnect-modal";
import { privyLoginIntentActive, serializePrivyLoginIntent, shouldAttachEmbeddedSession } from "@/lib/wallet/account-wallet";
import { setActiveWalletContext } from "@/lib/wallet-session";

// Privy loads only when a public App ID is configured; it renders no UI itself
// here (the login modal is Privy's), so children stay outside and never remount.
const PrivyBridge = dynamic(() => import("@/components/account/privy-bridge"), { ssr: false });

export type EmailWalletStatus = "loading" | "setup" | "ready" | "error";
export type RecoveryKind = "evm" | "bitcoin";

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
  /** True when the active wallet is the automatically created email/Google embedded wallet. */
  isEmbeddedWallet: boolean;
  /** The account's ONE Bitcoin wallet address (Privy embedded accounts), or null. */
  bitcoinAddress: string | null;
  /** Compressed public key of the account's Bitcoin wallet (hex), or null when unavailable. */
  bitcoinPublicKey: string | null;
  /** True when the sign-in project cannot create or use the Bitcoin wallet (extended chains not enabled). */
  bitcoinUnavailable: boolean;
  /** Sign a 32-byte hash with the account's Bitcoin wallet (Privy raw sign for bitcoin-segwit). */
  signBitcoinHash: (hash: string) => Promise<string>;
  connect: (id?: string) => Promise<void>;
  /** Start loading the Privy sign-in SDK ahead of a tap (hover/focus/panel open). */
  preloadPrivy: () => void;
  disconnect: () => void;
  switchToBase: () => Promise<void>;
  /** Switch to any supported EVM chain (Base, Ethereum, Arbitrum, Optimism, Polygon, BNB, Avalanche). */
  switchChain: (chainId: number) => Promise<void>;
  /** Open the provider's guarded recovery export (phrase/private key) for the embedded wallet. */
  exportRecovery: (kind?: RecoveryKind) => Promise<void>;
  /**
   * Linked sign-in methods/wallets on the account. Only populated while
   * the embedded (email/Google/passkey) wallet is the active session:
   * an external wallet connection never exposes the Privy account.
   */
  linkedAccounts: LinkedAccountSummary[];
  /** Last link/unlink failure (embedded session only), or null. */
  linkError: string | null;
  linkStatus: string | null;
  /** Tap-to-open MetaMask action while mobile linking (user gesture opens the app). */
  linkAction: { label: string; href: string } | null;
  /** Link another sign-in method to the account (embedded session only). */
  linkAccount: (kind: LinkAccountKind) => void;
  /** Unlink one linked account (embedded session only). */
  unlinkAccount: (row: LinkedAccountSummary) => Promise<void>;
  /** Every wallet on the account (embedded session only). */
  accountWallets: AccountWalletSummary[];
  /** Create a new additional embedded wallet, make it active. */
  createAdditionalWallet: () => Promise<string>;
  /** Switch active EVM wallet to another wallet on the account. */
  setActiveWallet: (address: string) => Promise<void>;
};

type SelectedWallet = WalletOption & { disconnectSdk?: () => Promise<void> };

const WalletContext = createContext<WalletState | null>(null);
const STORAGE_KEY = "pluco.injected-wallet";
// A Privy login the user started but has not finished (email codes can take
// minutes). Persisted so a login completing after any UI timeout — or even
// a page reload mid-flow — is still auto-selected when the wallet arrives.
const PRIVY_INTENT_KEY = "pluco.privy-intent";
const SDK_IDS: WalletAppId[] = ["coinbase", "metamask", "walletconnect"];
// Routes where signing in / transacting is the point of the visit: the
// Privy SDK (the largest chunk on the site) loads on entry there, but
// browse-only visitors never download it. Everywhere else it loads on
// stored session/intent or explicit sign-in intent (preloadPrivy).
const PRIVY_WRITE_ROUTES = [
  "/connect", "/launch", "/mint", "/sell", "/studio", "/wallet",
  "/app", "/trade", "/claims",
];
function isPrivyWriteRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return PRIVY_WRITE_ROUTES.some((route) => pathname === route || pathname.startsWith(route + "/"));
}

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

function privyIntent(): boolean {
  // Timestamped intent with a 30-minute expiry: a stale flag from an
  // abandoned login must not auto-attach the embedded wallet forever.
  try {
    const value = window.localStorage.getItem(PRIVY_INTENT_KEY);
    if (privyLoginIntentActive(value, Date.now())) return true;
    if (value !== null) window.localStorage.removeItem(PRIVY_INTENT_KEY);
    return false;
  } catch { return false; }
}

function setPrivyIntent(on: boolean) {
  try {
    if (on) window.localStorage.setItem(PRIVY_INTENT_KEY, serializePrivyLoginIntent(Date.now()));
    else window.localStorage.removeItem(PRIVY_INTENT_KEY);
  } catch {
    // In-memory pending state still covers this page session.
  }
}

/**
 * Generous ceiling so a hung SDK/injected approval cannot leave the UI on
 * "Connecting…" forever. The underlying wallet prompt may still complete
 * afterwards; its result is discarded here and tapping connect again picks
 * up the now-authorized account.
 */
function withConnectTimeout<T>(promise: Promise<T>, ms = 180000): Promise<T> {
  let timer = 0;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timer = window.setTimeout(
        () => reject(new Error("The wallet took too long to respond. If you approved in the wallet, tap connect again; otherwise retry.")),
        ms,
      );
    }),
  ]).finally(() => window.clearTimeout(timer));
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
  // Privy SDK renders only on sign-in intent, write-route entry, or a
  // stored/intended Privy session (loads at once so restore is never
  // delayed) — never idle-preloaded for browse-only visitors. Log in
  // queues until the bridge is ready; the failure timeout below still
  // fails honestly if the SDK never reports ready.
  const [privyWanted, setPrivyWanted] = useState(false);
  const pathname = usePathname();
  // Sign-in intent/connect retries a failed config.json load (a failure
  // is never cached forever): the Privy app id / WalletConnect project
  // id may only exist in config.json.
  const refreshChainConfig = useCallback(async () => {
    const config = await loadChainConfig({ retry: true });
    walletConnectProjectId.current = config.walletConnectProjectId;
    setPrivyAppId(config.privyAppId || "");
    return config;
  }, []);
  const preloadPrivy = useCallback(() => {
    setPrivyWanted(true);
    void refreshChainConfig().catch(() => undefined);
  }, [refreshChainConfig]);
  const [bitcoinAddress, setBitcoinAddress] = useState<string | null>(null);
  const [bitcoinPublicKey, setBitcoinPublicKey] = useState<string | null>(null);
  const [bitcoinUnavailable, setBitcoinUnavailable] = useState(false);
  const [linkedAccounts, setLinkedAccounts] = useState<LinkedAccountSummary[]>([]);
  const [accountWallets, setAccountWallets] = useState<AccountWalletSummary[]>([]);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkStatus, setLinkStatus] = useState<string | null>(null);
  const [linkAction, setLinkAction] = useState<{ label: string; href: string } | null>(null);
  useEffect(() => {
    if (privyWanted) return;
    if (storedWallet() === "privy" || privyIntent() || isPrivyWriteRoute(pathname)) {
      queueMicrotask(() => setPrivyWanted(true));
    }
  }, [privyWanted, pathname]);
  const [privyFailed, setPrivyFailed] = useState(false);
  const [privyBridgeKey, setPrivyBridgeKey] = useState(0);
  const queuedPrivyMethod = useRef<PrivyLoginMethod | null>(null);
  const privyControls = useRef<PrivyControls | null>(null);
  const privyTimeout = useRef<number | null>(null);
  const privySession = useRef<PrivySession | null>(null);
  const pendingPrivy = useRef(false);
  // In-memory twin of the persisted intent (storage may be blocked):
  // start timestamp, same 30-minute expiry; survives the UI timeout so
  // a late login still auto-selects.
  const privyIntentRef = useRef<number | null>(null);
  const privyIntentActive = useCallback(() => {
    if (privyIntentRef.current !== null &&
        privyLoginIntentActive(serializePrivyLoginIntent(privyIntentRef.current), Date.now())) {
      return true;
    }
    privyIntentRef.current = null;
    return privyIntent();
  }, []);
  // Set by an explicit "Disconnect wallet" on the email wallet: suppresses
  // re-attaching until Privy confirms the sign-out completed. A later login
  // brings the same wallet back automatically.
  const privySuppressed = useRef(false);
  // In-flight Privy logout, if any: reconnect is blocked until it
  // settles, so a fast re-tap cannot resurrect the session being
  // signed out (privySession is cleared synchronously on disconnect).
  const privyLogoutRef = useRef<Promise<void> | null>(null);
  const intentionalDisconnect = useRef(false);
  const selectedRef = useRef<SelectedWallet | null>(null);
  const accountRef = useRef<string | null>(null);
  useEffect(() => { selectedRef.current = selected; }, [selected]);
  useEffect(() => { accountRef.current = account; }, [account]);
  // Publish the connected wallet (account + provider) for upload helpers that
  // are plain functions rather than components (collection profile publish).
  useEffect(() => {
    setActiveWalletContext({ account, provider: selected?.provider ?? null });
  }, [account, selected]);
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

  // If the Privy SDK never reports ready (blocked script, bad App ID,
  // network), the email/Google/passkey rows must not sit on "Loading
  // sign-in…" forever: fail honestly and let a tap remount the bridge.
  useEffect(() => {
    if (!privyAppId || !privyWanted || privyReady) return;
    const timer = window.setTimeout(() => {
      setPrivyFailed(true);
      if (queuedPrivyMethod.current) {
        queuedPrivyMethod.current = null;
        pendingPrivy.current = false;
        setConnecting(false);
        setError("Sign-in did not load. Tap Continue to retry, or connect a wallet app below.");
      }
    }, 20000);
    return () => window.clearTimeout(timer);
  }, [privyAppId, privyWanted, privyReady, privyBridgeKey]);

  // Same for the public config itself: if it never resolves, stop claiming
  // sign-in is loading and fall back to the setup-pending state.
  useEffect(() => {
    if (privyAppId !== null) return;
    const timer = window.setTimeout(
      () => setPrivyAppId((current) => current ?? ""),
      15000,
    );
    return () => window.clearTimeout(timer);
  }, [privyAppId]);

  const clearPrivyTimeout = useCallback(() => {
    if (privyTimeout.current !== null) {
      window.clearTimeout(privyTimeout.current);
      privyTimeout.current = null;
    }
  }, []);

  /**
   * Bitcoin + linked-account state belongs to the embedded Privy
   * session ONLY. It is exposed while that session is the active
   * wallet and cleared the moment an external wallet is selected or
   * the wallet disconnects; selecting the embedded wallet again
   * re-derives it from the live Privy controls. An external wallet
   * must never see (or spend) the account's Bitcoin wallet.
   */
  const syncPrivyGatedState = useCallback((activeRdns: string | null) => {
    const controls = privyControls.current;
    if (activeRdns === "privy" && controls) {
      setBitcoinAddress(controls.bitcoinAddress ?? null);
      setBitcoinPublicKey(controls.bitcoinPublicKey ?? null);
      setBitcoinUnavailable(Boolean(controls.bitcoinUnavailable));
      const nextLinked = controls.linkedAccounts ?? [];
      setLinkedAccounts((current) =>
        JSON.stringify(current) === JSON.stringify(nextLinked) ? current : nextLinked);
      setLinkError(controls.linkError ?? null);
      setLinkStatus(controls.linkStatus ?? null);
      setLinkAction(controls.linkAction ?? null);
      const nextWallets = controls.accountWallets ?? [];
      setAccountWallets((current) =>
        JSON.stringify(current) === JSON.stringify(nextWallets) ? current : nextWallets);
    } else {
      setBitcoinAddress(null);
      setBitcoinPublicKey(null);
      setBitcoinUnavailable(false);
      setLinkedAccounts((current) => (current.length ? [] : current));
      setAccountWallets((current) => (current.length ? [] : current));
      setLinkError(null);
      setLinkStatus(null);
      setLinkAction(null);
    }
  }, []);

  const selectSession = useCallback((wallet: SelectedWallet, address: string, chain: number | null) => {
    clearPrivyTimeout();
    pendingPrivy.current = false;
    if (wallet.rdns === "privy") {
      privyIntentRef.current = null;
      setPrivyIntent(false);
      privySuppressed.current = false;
    }
    setSelected(wallet);
    setAccount(address);
    setChainId(chain);
    syncPrivyGatedState(wallet.rdns);
    storeWallet(wallet.rdns);
    clearLegacySession();
    setConnecting(false);
    setError(null);
  }, [clearPrivyTimeout, syncPrivyGatedState]);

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
        const session = await withConnectTimeout(
          connectWalletApp(saved as WalletAppId, config.walletConnectProjectId, true),
          30000,
        );
        if (!live || generation.current !== currentGeneration || selectedRef.current) return;
        if (!session) {
          // Stale marker with no live session behind it: clear it so the
          // next load does not retry a dead restore.
          if (storedWallet() === saved) storeWallet(null);
          return;
        }
        selectSession(
          { id: session.id, name: session.name, rdns: session.rdns, provider: session.provider, disconnectSdk: session.disconnect },
          session.address,
          session.chainId,
        );
      } catch {
        // Restore failed (stale WalletConnect session, revoked SDK login…):
        // clear the marker instead of retrying it on every load. Connecting
        // again is one tap and re-pairs from scratch.
        if (live && generation.current === currentGeneration && !selectedRef.current && storedWallet() === saved) {
          storeWallet(null);
        }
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
        if (current.some((item) =>
          item.id === wallet.id ||
          item.rdns.toLowerCase() === wallet.rdns.toLowerCase() ||
          (item.id !== "legacy" && item.provider === wallet.provider))) return current;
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
        const session = await withConnectTimeout(connectInjected(wallet.provider, true), 30000);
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
    queuedPrivyMethod.current = null;
    privyIntentRef.current = null;
    setPrivyIntent(false);
    clearPrivyTimeout();
    storeWallet(null);
    clearLegacySession();
    const current = selectedRef.current;
    if (current?.rdns === "privy") {
      // Atomic sign-out: clear the cached session synchronously (a
      // reconnect tap must never reuse it), suppress re-attach, and
      // gate reconnect on the logout settling.
      privySuppressed.current = true;
      privySession.current = null;
      const logout = (privyControls.current?.logout() ?? Promise.resolve())
        .catch((error: unknown) =>
          setError(error instanceof Error ? error.message : "Could not sign out of the email wallet."));
      privyLogoutRef.current = logout;
      void logout.finally(() => {
        if (privyLogoutRef.current === logout) privyLogoutRef.current = null;
      });
    } else if (current?.disconnectSdk) {
      void current.disconnectSdk().catch((error: unknown) =>
        setError(error instanceof Error ? error.message : "Could not disconnect the wallet."));
    }
    setSelected(null);
    setAccount(null);
    setChainId(null);
    setBitcoinAddress(null);
    setBitcoinPublicKey(null);
    setBitcoinUnavailable(false);
    setLinkedAccounts([]);
    setAccountWallets([]);
    setLinkError(null);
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
    // Gated: Privy reporting its Bitcoin/linked state must not surface
    // it while an external wallet (or no wallet) is the active session.
    syncPrivyGatedState(selectedRef.current?.rdns ?? null);
    if (controls?.ready) {
      setPrivyFailed(false);
      const queued = queuedPrivyMethod.current;
      if (queued) {
        queuedPrivyMethod.current = null;
        setError(null);
        controls.login(queued);
      }
    }
  }, [syncPrivyGatedState]);

  const onPrivySession = useCallback((session: PrivySession | null) => {
    if (session && privyLogoutRef.current) {
      // Stale pre-logout session report while sign-out is in flight:
      // never store or re-attach it.
      privySession.current = null;
      return;
    }
    privySession.current = session;
    if (!session) {
      // Privy confirmed the sign-out: a later login can attach the
      // wallet again (once any in-flight logout has also settled).
      if (!privyLogoutRef.current) privySuppressed.current = false;
      if (selectedRef.current?.rdns === "privy") {
        setSelected(null);
        setAccount(null);
        setChainId(null);
        syncPrivyGatedState(null);
        storeWallet(null);
      }
      return;
    }
    const loginRequested = pendingPrivy.current || privyIntentActive();
    const current = selectedRef.current;
    const selectedIsEmbedded = Boolean(current && current.rdns === "privy");
    const attach = shouldAttachEmbeddedSession({
      embeddedAddress: session.address,
      selected: current ? { rdns: current.rdns, address: accountRef.current } : null,
      storedRdns: storedWallet(),
      loginRequested,
      suppressed: privySuppressed.current,
    });
    pendingPrivy.current = false;
    // Attaching on login or restoring an authenticated session brings the
    // account's existing wallet back; an already-attached email wallet is
    // refreshed in place (same address, latest provider/network).
    if (attach || selectedIsEmbedded) {
      selectSession(
        { id: "privy", name: "Email wallet", rdns: "privy", provider: session.provider },
        session.address,
        session.chainId,
      );
    }
  }, [selectSession, syncPrivyGatedState, privyIntentActive]);

  const onPrivyLoginError = useCallback((message: string, kind: "login" | "wallet" = "login") => {
    // Never swallow a bridge failure just because the UI timeout already
    // fired: if a login was intended, or nothing else is connected, the
    // user must see why no wallet arrived.
    const relevant =
      pendingPrivy.current || privyIntentActive() || storedWallet() === "privy";
    if (!relevant) return;
    pendingPrivy.current = false;
    queuedPrivyMethod.current = null;
    // A wallet-creation/load failure keeps the intent so the wallet is
    // auto-selected if creation later succeeds; a login failure ends it.
    if (kind === "login") {
      privyIntentRef.current = null;
      setPrivyIntent(false);
    }
    clearPrivyTimeout();
    setConnecting(false);
    setError(message);
  }, [clearPrivyTimeout, privyIntentActive]);

  const connect = useCallback(async (id?: string) => {
    const target = id ?? (privyAppId ? "privy" : "walletconnect");

    if (target === "privy" || target.startsWith("privy:")) {
      const rawMethod = target.split(":")[1] || "email";
      const method: PrivyLoginMethod =
        rawMethod === "google" || rawMethod === "passkey" || rawMethod === "passkey-signup"
          ? rawMethod
          : "email";
      if (privyLogoutRef.current) {
        // Block reconnect until the previous sign-out settles; the
        // cached session was already cleared, so this then proceeds
        // as a fresh login, never a resurrection.
        setConnecting(true);
        setError(null);
        await privyLogoutRef.current.catch(() => undefined);
        setConnecting(false);
      }
      if (!privyAppId) {
        // The app id may live only in config.json and its first load may
        // have failed transiently: retry on this connect intent before
        // declaring email wallet unconfigured.
        const config = await refreshChainConfig().catch(() => null);
        if (!config?.privyAppId) {
          setError("Email wallet is not set up yet. Connect a wallet app below.");
          return;
        }
      }
      const session = privySession.current;
      if (session) {
        generation.current++;
        privySuppressed.current = false;
        selectSession(
          { id: "privy", name: "Email wallet", rdns: "privy", provider: session.provider },
          session.address,
          session.chainId,
        );
        return;
      }
      // Record intent before anything async: whenever this login completes
      // — after the UI timeout, after a reload — it is auto-selected.
      setPrivyWanted(true);
      privyIntentRef.current = Date.now();
      setPrivyIntent(true);
      privySuppressed.current = false;
      pendingPrivy.current = true;
      setConnecting(true);
      setError(null);
      clearPrivyTimeout();
      // Email one-time codes take minutes (find the mail, type the code),
      // so this is only a generous ceiling against a silently hung modal,
      // not a deadline for the user. When it fires the intent stays: a
      // login finishing afterwards still connects automatically.
      privyTimeout.current = window.setTimeout(() => {
        privyTimeout.current = null;
        if (!pendingPrivy.current) return;
        pendingPrivy.current = false;
        setConnecting(false);
        setError(
          "Sign-in is taking a while. If you finish signing in, your wallet will connect automatically; otherwise tap Continue to retry or connect a wallet app below.",
        );
      }, 300000);
      if (!privyControls.current?.ready) {
        // SDK not ready (or it failed to load): queue the login for when it
        // is, remounting the bridge if it already timed out once.
        queuedPrivyMethod.current = method;
        if (privyFailed) {
          setPrivyFailed(false);
          setPrivyBridgeKey((key) => key + 1);
          setError("Reloading sign-in… it will open as soon as it is ready.");
        }
        return;
      }
      privyControls.current.login(method);
      return;
    }

    if (SDK_IDS.includes(target as WalletAppId)) {
      const currentGeneration = ++generation.current;
      setConnecting(true);
      setError(null);
      try {
        const config = await loadChainConfig({ retry: true });
        walletConnectProjectId.current = config.walletConnectProjectId;
        if (config.privyAppId) setPrivyAppId(config.privyAppId);
        const { connectWalletApp } = await import("@/lib/wallet-apps");
        const session = await withConnectTimeout(connectWalletApp(
          target as WalletAppId,
          config.walletConnectProjectId,
          false,
          (uri, abort) => { wcAbort.current = abort; setWcUri(uri); },
        )).catch((error: unknown) => {
          // On timeout, tear down a dangling WalletConnect pairing too.
          wcAbort.current?.();
          throw error;
        });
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
      const session = await withConnectTimeout(connectInjected(wallet.provider));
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
  }, [options, privyAppId, privyFailed, selectSession, clearPrivyTimeout, refreshChainConfig]);

  const switchChain = useCallback(async (target: number) => {
    if (!isSupportedEvmChainId(target)) throw new Error("That chain is not supported.");
    const chain = evmChainById(target);
    if (!chain) throw new Error("That chain is not supported.");
    if (!selected) throw new Error("Connect a wallet first.");
    const currentGeneration = generation.current;
    try {
      await switchProviderToChain(selected.provider, chain);
      const currentChain = await readChainId(selected.provider);
      if (generation.current !== currentGeneration) throw new Error("Wallet connection changed. Reconnect before transacting.");
      if (currentChain !== target) throw new Error("The wallet is not on " + chain.name + ". No transaction was sent.");
      setChainId(currentChain);
      setError(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not switch to " + chain.name + ".");
      throw error;
    }
  }, [selected]);

  const switchToBase = useCallback(async () => {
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
  // Stable identity so the modal's focus trap does not re-fire on renders.
  const cancelWalletConnect = useCallback(() => {
    wcAbort.current?.();
    setWcUri(null);
  }, []);

  // Recovery export (phrase / private key) for the automatically created
  // email wallet and its Bitcoin wallet. The provider assembles it in its
  // own isolated window; PLUCO never receives, displays in its DOM, or
  // stores the phrase/key.
  const exportRecovery = useCallback(async (kind: RecoveryKind = "evm") => {
    const current = selectedRef.current;
    if (!current || current.rdns !== "privy") {
      throw new Error("Recovery export is only available for your email wallet.");
    }
    const controls = privyControls.current;
    if (!controls) {
      throw new Error("Recovery export is not available right now. Reload the page and try again.");
    }
    if (kind === "bitcoin") {
      if (!controls.exportBitcoin) {
        throw new Error("Bitcoin recovery export is not available right now. Reload the page and try again.");
      }
      if (!controls.bitcoinAddress) throw new Error("The wallet's Bitcoin address is not ready yet.");
      await controls.exportBitcoin(controls.bitcoinAddress);
      return;
    }
    if (!controls.exportWallet) {
      throw new Error("Recovery export is not available right now. Reload the page and try again.");
    }
    if (!accountRef.current) throw new Error("Connect your email wallet first.");
    await controls.exportWallet(accountRef.current);
  }, []);

  // Sign a BIP143 sighash with the account's bitcoin-segwit wallet through
  // Privy's raw-hash signer. Only the active email wallet may use it: an
  // external wallet account has no Bitcoin wallet in this session.
  const signBitcoinHash = useCallback(async (hash: string) => {
    const current = selectedRef.current;
    if (!current || current.rdns !== "privy") {
      throw new Error("Bitcoin signing is only available for the email EVM Wallet.");
    }
    const controls = privyControls.current;
    if (!controls) {
      throw new Error("Bitcoin signing is not available right now. Reload the page and try again.");
    }
    if (!controls.bitcoinAddress) throw new Error("The wallet's Bitcoin address is not ready yet.");
    return controls.signBitcoinHash(hash);
  }, []);

  // "ready" only once Privy itself reports ready; before that the buttons
  // honestly say sign-in is still loading instead of failing on tap.
  const emailWallet: EmailWalletStatus =
    privyAppId === null ? "loading"
      : !privyAppId ? "setup"
        : privyReady ? "ready"
          : privyFailed ? "error"
            : "loading";
  const linkAccount = useCallback((kind: LinkAccountKind) => {
    const current = selectedRef.current;
    if (!current || current.rdns !== "privy") {
      setLinkError("Linking sign-in methods is available in your email, Google or passkey account wallet — connect that wallet first.");
      return;
    }
    const controls = privyControls.current;
    if (!controls) {
      setLinkError("Account settings are not available right now. Reload the page and try again.");
      return;
    }
    controls.linkAccount(kind);
  }, []);

  const unlinkAccount = useCallback(async (row: LinkedAccountSummary) => {
    const current = selectedRef.current;
    if (!current || current.rdns !== "privy") {
      throw new Error("Unlinking sign-in methods is available in your email, Google or passkey account wallet — connect that wallet first.");
    }
    const controls = privyControls.current;
    if (!controls) throw new Error("Account settings are not available right now. Reload the page and try again.");
    await controls.unlinkAccount(row);
  }, []);

  const createAdditionalWallet = useCallback(async () => {
    if (selectedRef.current?.rdns !== "privy" || !privyControls.current) {
      throw new Error("Adding a wallet is available in your email, Google or passkey account — connect that first.");
    }
    return privyControls.current.createAdditionalWallet();
  }, []);
  const setActiveWallet = useCallback(async (address: string) => {
    if (selectedRef.current?.rdns !== "privy" || !privyControls.current) {
      throw new Error("Switching account wallets is available in your email, Google or passkey account — connect that first.");
    }
    await privyControls.current.setActiveWallet(address);
  }, []);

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
    isEmbeddedWallet: selected?.rdns === "privy",
    bitcoinAddress: selected?.rdns === "privy" ? bitcoinAddress : null,
    bitcoinPublicKey: selected?.rdns === "privy" ? bitcoinPublicKey : null,
    bitcoinUnavailable: selected?.rdns === "privy" ? bitcoinUnavailable : false,
    signBitcoinHash,
    connect,
    preloadPrivy,
    disconnect,
    switchToBase,
    switchChain,
    exportRecovery,
    linkedAccounts: selected?.rdns === "privy" ? linkedAccounts : [],
    linkError: selected?.rdns === "privy" ? linkError : null,
    linkStatus: selected?.rdns === "privy" ? linkStatus : null,
    linkAction: selected?.rdns === "privy" ? linkAction : null,
    linkAccount,
    unlinkAccount,
    accountWallets: selected?.rdns === "privy" ? accountWallets : [],
    createAdditionalWallet,
    setActiveWallet,
  }), [account, selected, chainId, connecting, error, options, emailWallet, bitcoinAddress, bitcoinPublicKey, bitcoinUnavailable, signBitcoinHash, connect, preloadPrivy, disconnect, switchToBase, switchChain, exportRecovery, linkedAccounts, linkError, linkStatus, linkAction, linkAccount, unlinkAccount, accountWallets, createAdditionalWallet, setActiveWallet]);

  return (
    <WalletContext.Provider value={value}>
      {privyAppId && privyWanted ? (
        <PrivyBridge
          key={privyBridgeKey}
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
          onCancel={cancelWalletConnect}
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

/** Truncate an address for display: 0x1234…abcd. */
export function shortAddress(address: string | null) {
  return address ? address.slice(0, 6) + "…" + address.slice(-4) : "";
}
