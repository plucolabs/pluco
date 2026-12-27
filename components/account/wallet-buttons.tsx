"use client";

import { useState } from "react";
import { ArrowRight, Loader2, Wallet } from "lucide-react";
import { CoinbaseIcon, WalletConnectIcon } from "@/components/ui/brand-icons";
import { useWallet } from "@/components/account/wallet-provider";

export function WalletButtons({ className = "" }: { className?: string }) {
  const { options, connect, connecting, error } = useWallet();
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
    "focus-ring flex h-12 items-center gap-3 border border-line-strong px-4 text-left text-[13px] font-medium text-paper transition hover:border-paper/40 hover:bg-paper/[.06] disabled:opacity-60";

  return <div className={"grid gap-2 " + className}>
    {options.map((wallet) => <button
      key={wallet.id}
      type="button"
      aria-label={"Connect " + wallet.name}
      onClick={() => void choose(wallet.id)}
      disabled={connecting}
      className={buttonClass}
    >
      {connecting && clicked === wallet.id ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : wallet.icon ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={wallet.icon} alt="" aria-hidden="true" width={20} height={20} className="rounded" />
      ) : wallet.rdns.includes("coinbase") ? <CoinbaseIcon size={20} /> : <Wallet size={15} aria-hidden="true" />}
      <span className="flex-1">{wallet.name}</span>
      <ArrowRight size={14} className="text-faint" aria-hidden="true" />
    </button>)}
    <button
      type="button"
      aria-label="Connect with WalletConnect, email or social"
      onClick={() => void choose("hosted")}
      disabled={connecting}
      className={buttonClass}
    >
      {connecting && clicked === "hosted" ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <WalletConnectIcon size={20} />}
      <span className="flex-1">WalletConnect, email or social</span>
      <ArrowRight size={14} className="text-faint" aria-hidden="true" />
    </button>
    {error ? <p role="alert" className="text-[12px] leading-5 text-gold">{error}</p> : null}
  </div>;
}
