"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ArrowRight, Fingerprint, Loader2, Mail, Wallet } from "lucide-react";
import { CoinbaseIcon, GoogleIcon, MetaMaskIcon, WalletConnectIcon } from "@/components/ui/brand-icons";
import { useWallet } from "@/components/account/wallet-provider";
import { detectInAppBrowser, googlePasskeyBlockedInApp, IN_APP_GOOGLE_MESSAGE } from "@/lib/wallet/in-app-browser";

export function WalletButtons({
  className = "",
  intent = "login",
}: {
  className?: string;
  /** Which header button opened this list; Privy login itself is unified. */
  intent?: "login" | "signup";
}) {
  const { options, connect, connecting, error, emailWallet, preloadPrivy } = useWallet();
  // This list only renders on sign-in surfaces / an opened sign-in
  // panel, so mounting it is intent: load the Privy SDK now instead
  // of idle-preloading it for every browse-only visitor.
  useEffect(() => { preloadPrivy(); }, [preloadPrivy]);
  const [clicked, setClicked] = useState<string | null>(null);
  // useSyncExternalStore, not a window-reading useState initializer:
  // the server renders null, and a different first client render is a
  // hydration mismatch that can break the whole sign-in panel.
  const inApp = useSyncExternalStore(
    () => () => {},
    () => detectInAppBrowser(
      window.navigator.userAgent,
      (window as Window & { ethereum?: { isMetaMask?: unknown } }).ethereum,
    ),
    () => null,
  );
  const blocked = googlePasskeyBlockedInApp(inApp);

  async function choose(id: string) {
    setClicked(id);
    try {
      await connect(id);
    } catch {
      // The provider surfaces the failure in its error state, rendered below.
    } finally {
      setClicked(null);
    }
  }

  const buttonClass =
    "focus-ring flex min-h-12 w-full min-w-0 items-center gap-3 border border-line-strong px-4 py-2 text-left text-[13px] font-medium text-paper transition hover:border-paper/40 hover:bg-paper/[.06] disabled:opacity-60";

  function row(id: string, icon: React.ReactNode, label: string, sub?: string, disabled = false) {
    return (
      <button
        key={id}
        type="button"
        aria-label={"Connect " + label}
        onClick={() => void choose(id)}
        disabled={connecting || disabled}
        className={buttonClass}
      >
        <span className="grid w-5 shrink-0 place-items-center" aria-hidden="true">
          {connecting && clicked === id ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{label}</span>
          {sub ? <span className="block break-words text-[11px] font-normal leading-4 text-faint">{sub}</span> : null}
        </span>
        <ArrowRight size={14} className="shrink-0 text-faint" aria-hidden="true" />
      </button>
    );
  }

  // Coinbase and MetaMask have direct SDK buttons below; don't duplicate them
  // when their extensions also announce via EIP-6963. Dedupe by rdns too:
  // some extensions announce twice under different uuids.
  const seenRdns = new Set<string>();
  const injected = options.filter((wallet) => {
    if (/coinbase|metamask/i.test(wallet.rdns) || /coinbase|metamask/i.test(wallet.name)) return false;
    const rdns = wallet.rdns.toLowerCase();
    if (seenRdns.has(rdns)) return false;
    seenRdns.add(rdns);
    return true;
  });

  const privySub = (readySub: string) =>
    emailWallet === "loading"
      ? "Loading sign-in…"
      : emailWallet === "setup"
        ? "Email wallet setup pending"
        : emailWallet === "error"
          ? "Sign-in didn't load — tap to retry"
          : readySub;
  // In the error state the rows stay tappable: tapping reloads sign-in.
  const privyDisabled = emailWallet === "loading" || emailWallet === "setup";

  return <div className={"grid min-w-0 gap-2 " + className}>
    {row(
      "privy",
      <Mail size={18} aria-hidden="true" />,
      "Wallet sign-in with email",
      privySub(intent === "signup" ? "New wallet sign-in · one-time code · wallet created for you" : "One-time code · wallet created for you"),
      privyDisabled,
    )}
    {blocked ? (
      <p role="note" className="border border-line px-4 py-3 text-[11px] leading-5 text-faint">
        {IN_APP_GOOGLE_MESSAGE}
      </p>
    ) : null}
    {!blocked && row(
      "privy:google",
      <GoogleIcon size={18} />,
      "Wallet sign-in with Google",
      privySub(intent === "signup" ? "New wallet sign-in · wallet created for you, synced across devices" : "Wallet created for you, synced across devices"),
      privyDisabled,
    )}
    {!blocked && (intent === "signup" ? row(
      "privy:passkey-signup",
      <Fingerprint size={18} aria-hidden="true" />,
      "Sign up with a passkey",
      privySub("Creates your passkey and wallet · no password to remember"),
      privyDisabled,
    ) : row(
      "privy:passkey",
      <Fingerprint size={18} aria-hidden="true" />,
      "Log in with passkey",
      privySub("Uses the passkey already on this account · email/Google above if none yet"),
      privyDisabled,
    ))}
    <div className="flex items-center gap-3 px-1 py-1" aria-hidden="true">
      <span className="h-px min-w-0 flex-1 bg-line" />
      <span className="shrink-0 text-[10px] font-medium uppercase tracking-[.18em] text-faint">
        Or connect a wallet app
      </span>
      <span className="h-px min-w-0 flex-1 bg-line" />
    </div>
    {row("coinbase", <CoinbaseIcon size={18} />, "Coinbase Wallet", "Coinbase Wallet app or extension · all supported EVM chains requested")}
    {row(
      "metamask",
      <MetaMaskIcon size={18} />,
      "MetaMask",
      "MetaMask app or extension · all supported EVM chains requested",
    )}
    {row(
      "walletconnect",
      <WalletConnectIcon size={18} />,
      "WalletConnect",
      "Bitget, Trust, Rainbow and other wallet apps · Base required, other supported chains optional",
    )}
    {injected.length ? (
      <div className="flex items-center gap-3 px-1 py-1" aria-hidden="true">
        <span className="h-px min-w-0 flex-1 bg-line" />
        <span className="shrink-0 text-[10px] font-medium uppercase tracking-[.18em] text-faint">
          Browser extensions
        </span>
        <span className="h-px min-w-0 flex-1 bg-line" />
      </div>
    ) : null}
    {injected.map((wallet) => row(
      wallet.id,
      wallet.icon ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={wallet.icon} alt="" aria-hidden="true" width={20} height={20} className="rounded" />
      ) : <Wallet size={15} aria-hidden="true" />,
      wallet.name,
    ))}
    {error ? <p role="alert" className="min-w-0 break-words text-[12px] leading-5 text-gold">{error}</p> : null}
  </div>;
}
