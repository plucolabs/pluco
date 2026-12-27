"use client";

import { useState } from "react";
import { ArrowRight, Fingerprint, Loader2, Mail, Wallet } from "lucide-react";
import { CoinbaseIcon, GoogleIcon, WalletConnectIcon } from "@/components/ui/brand-icons";
import { useWallet } from "@/components/account/wallet-provider";

export function WalletButtons({ className = "" }: { className?: string }) {
  const { options, connect, connecting, error, emailWallet } = useWallet();
  const [clicked, setClicked] = useState<string | null>(null);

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
          {connecting && clicked === id ? <Loader2 size={15} className="animate-spin" /> : icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{label}</span>
          {sub ? <span className="block truncate text-[11px] font-normal text-faint">{sub}</span> : null}
        </span>
        <ArrowRight size={14} className="shrink-0 text-faint" aria-hidden="true" />
      </button>
    );
  }

  // Coinbase and MetaMask have direct SDK buttons below; don't duplicate them
  // when their extensions also announce via EIP-6963.
  const injected = options.filter(
    (wallet) => !/coinbase|metamask/i.test(wallet.rdns) && !/coinbase|metamask/i.test(wallet.name),
  );

  const privySub = (readySub: string) =>
    emailWallet === "loading"
      ? "Loading sign-in…"
      : emailWallet === "setup"
        ? "Email wallet setup pending"
        : readySub;

  return <div className={"grid min-w-0 gap-2 " + className}>
    {row(
      "privy",
      <Mail size={18} aria-hidden="true" />,
      "Continue with email",
      privySub("One-time code · wallet created for you, synced across devices"),
      emailWallet !== "ready",
    )}
    {row(
      "privy:google",
      <GoogleIcon size={18} />,
      "Continue with Google",
      privySub("Wallet created for you, synced across devices"),
      emailWallet !== "ready",
    )}
    {row(
      "privy:passkey",
      <Fingerprint size={18} aria-hidden="true" />,
      "Continue with passkey",
      privySub("Use a passkey you already created"),
      emailWallet !== "ready",
    )}
    <div className="flex items-center gap-3 px-1 py-1" aria-hidden="true">
      <span className="h-px min-w-0 flex-1 bg-line" />
      <span className="shrink-0 text-[10px] font-medium uppercase tracking-[.18em] text-faint">
        Or connect a wallet app
      </span>
      <span className="h-px min-w-0 flex-1 bg-line" />
    </div>
    {injected.map((wallet) => row(
      wallet.id,
      wallet.icon ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={wallet.icon} alt="" aria-hidden="true" width={20} height={20} className="rounded" />
      ) : <Wallet size={15} aria-hidden="true" />,
      wallet.name,
    ))}
    {row("coinbase", <CoinbaseIcon size={20} />, "Coinbase Wallet", "Coinbase Wallet app or extension")}
    {row(
      "metamask",
      <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center border border-line-strong text-[11px] font-bold">M</span>,
      "MetaMask",
      "MetaMask app or extension",
    )}
    {row(
      "walletconnect",
      <WalletConnectIcon size={20} />,
      "WalletConnect",
      "Bitget, Trust, Rainbow and other wallet apps",
    )}
    {error ? <p role="alert" className="min-w-0 text-[12px] leading-5 text-gold">{error}</p> : null}
  </div>;
}
