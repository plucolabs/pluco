"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Wallet, ChevronDown, LogOut, ExternalLink, AlertTriangle, CircleUserRound, Info, Plus } from "lucide-react";
import { useWallet, shortAddress } from "@/components/account/wallet-provider";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { WalletAvatar } from "@/components/account/wallet-avatar";
import { loadWallet } from "@/lib/wallet/embedded-wallet";
import { supabaseBrowser } from "@/lib/supabase";
import { cn } from "@/lib/cn";

export function WalletButton({ className = "" }: { className?: string }) {
  const {
    account,
    connecting,
    onBase,
    switchToBase,
    disconnect,
    activeName,
    error,
    connect,
  } = useWallet();
  const [open, setOpen] = useState(false);
  const [embedded, setEmbedded] = useState<string | null>(null);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    queueMicrotask(() => setEmbedded(loadWallet()?.address ?? null));
  }, [open]);

  useEffect(() => {
    const supabase = supabaseBrowser();
    let live = true;
    void supabase.auth.getSession()
      .then(({ data }) => { if (live) setAccountEmail(data.session?.user.email ?? null); })
      .catch(() => { if (live) setAccountEmail(null); });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (live) setAccountEmail(session?.user.email ?? null);
    });
    return () => {
      live = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  async function signOut() {
    setSignOutError(null);
    try {
      const { error: signOutFailure } = await supabaseBrowser().auth.signOut();
      if (signOutFailure) {
        setSignOutError(signOutFailure.message);
        return;
      }
      setAccountEmail(null);
      setOpen(false);
    } catch {
      setSignOutError("Could not sign out. Check your connection and try again.");
    }
  }

  const accountSection = accountEmail ? (
    <div className="mt-1 border-t border-line pt-1">
      <p className="truncate px-3 pb-1 pt-2 text-[11px] text-mute" title={accountEmail}>{accountEmail}</p>
      {signOutError ? <p role="alert" className="px-3 pb-1 text-[11px] leading-5 text-gold">{signOutError}</p> : null}
      <button
        type="button"
        onClick={() => void signOut()}
        className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-[12px] text-body hover:bg-paper/[.06]"
      >
        <LogOut size={13} /> Sign out
      </button>
    </div>
  ) : null;

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  if (!account) {
    const cls = cn(
      "focus-ring inline-flex h-11 items-center gap-2 rounded-full border border-line-strong px-5 text-[13px] font-medium text-paper transition hover:border-paper/40 hover:bg-paper/[.06]",
      className,
    );

    if (connecting) {
      return (
        <button type="button" disabled className={cls + " opacity-60"}>
          <Wallet size={14} strokeWidth={1.75} />
          Connecting…
        </button>
      );
    }

    if (embedded) {
      return (
        <div className="relative" ref={ref}>
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-label="Account menu"
            aria-haspopup="menu"
            aria-expanded={open}
            className="focus-ring inline-flex h-11 items-center rounded-full transition hover:opacity-90"
          >
            <WalletAvatar address={embedded} size={36} />
          </button>

          {open && (
            <div className="glass absolute right-0 top-[48px] z-50 w-[248px] rounded-2xl p-2">
              <p className="px-3 pb-2 pt-1 font-mono text-[11px] text-mute">
                {shortAddress(embedded)}
              </p>
              <button
                type="button"
                onClick={() => { setOpen(false); void connect("embedded"); }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-[12px] text-body hover:bg-paper/[.06]"
              >
                <Wallet size={13} /> Use device wallet
              </button>
              <Link
                href="/app/wallet"
                onClick={() => setOpen(false)}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-[12px] text-body hover:bg-paper/[.06]"
              >
                <Wallet size={13} /> Wallet
              </Link>
              <a
                href={"https://basescan.org/address/" + embedded}
                target="_blank"
                rel="noreferrer"
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-[12px] text-body hover:bg-paper/[.06]"
              >
                <ExternalLink size={13} /> View on BaseScan
              </a>
              {accountSection}
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="relative" ref={ref}>
        <button type="button" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} className={cls}>
          <Wallet size={14} strokeWidth={1.75} />
          Connect
          <ChevronDown size={13} strokeWidth={1.75} />
        </button>

        {open && (
          <div className="glass absolute right-0 top-[52px] z-50 w-[300px] rounded-2xl p-2">
            <p className="px-2 pb-2 pt-1 text-[10px] uppercase tracking-[.2em] text-faint">
              Connect a wallet
            </p>
            <WalletButtons />
            <Link
              href="/wallet"
              onClick={() => setOpen(false)}
              className="mt-2 flex w-full items-center gap-2 border-t border-line px-3 py-2.5 text-[12px] text-body hover:bg-paper/[.06]"
            >
              <Plus size={13} /> Get a wallet
            </Link>
            <Link
              href="/connect"
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-[12px] text-body hover:bg-paper/[.06]"
            >
              <Info size={13} /> About wallet connection
            </Link>
            {accountSection}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={"Wallet menu for " + shortAddress(account)}
        className={cn(
          "focus-ring inline-flex h-11 items-center gap-2 rounded-full border border-line-strong px-4 text-[13px] font-medium text-paper transition hover:border-paper/40 hover:bg-paper/[.06]",
          className,
        )}
      >
        {!onBase && <AlertTriangle size={13} className="text-gold" strokeWidth={2} />}
        <span className="num">{shortAddress(account)}</span>
        <ChevronDown size={13} strokeWidth={1.75} />
      </button>

      {open && (
        <div className="glass absolute right-0 top-[52px] z-50 w-[248px] rounded-2xl p-2">
          <p className="px-3 pb-2 pt-1 text-[10px] uppercase tracking-[.2em] text-faint">
            {activeName || "Wallet"} ·{" "}
            {onBase ? "Base" : "Wrong network"}
          </p>
          {error && <p role="alert" className="px-3 pb-2 text-[11px] leading-5 text-gold">{error}</p>}
          {!onBase && (
            <button
              type="button"
              onClick={() => void switchToBase().catch(() => undefined)}
              className="mb-1 flex w-full items-center gap-2 px-3 py-2.5 text-left text-[12px] text-gold hover:bg-paper/[.06]"
            >
              <AlertTriangle size={13} /> Switch to Base
            </button>
          )}
          <Link
            href="/connect"
            onClick={() => setOpen(false)}
            className="flex w-full items-center gap-2 px-3 py-2.5 text-[12px] text-body hover:bg-paper/[.06]"
          >
            <CircleUserRound size={13} /> Account
          </Link>
          <a
            href={"https://basescan.org/address/" + account}
            target="_blank"
            rel="noreferrer"
            className="flex w-full items-center gap-2 px-3 py-2.5 text-[12px] text-body hover:bg-paper/[.06]"
          >
            <ExternalLink size={13} /> View on BaseScan
          </a>
          <button
            type="button"
            onClick={() => {
              disconnect();
              setOpen(false);
            }}
            className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[12px] text-body hover:bg-paper/[.06]"
          >
            <LogOut size={13} /> Disconnect wallet
          </button>
          {accountSection}
        </div>
      )}
    </div>
  );
}
