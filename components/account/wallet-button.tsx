"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Wallet, ChevronDown, LogOut, ExternalLink, AlertTriangle, CircleUserRound, Info, Plus } from "lucide-react";
import { useWallet, shortAddress } from "@/components/account/wallet-provider";
import { WalletButtons } from "@/components/account/wallet-buttons";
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
  } = useWallet();
  const [open, setOpen] = useState(false);
  const [embedded, setEmbedded] = useState<string | null>(null);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  // Mobile: fixed to the viewport edges (inset-x-3) so the panel can never
  // overflow the right edge or be clipped by the header row; the header's
  // backdrop blur makes it the containing block, and it spans the full
  // width, so inset-x-3 is still 12px from each screen edge. sm+: the
  // usual absolute dropdown anchored to the buttons. Opaque bg-ink under
  // the glass gradient plus z-[100] keeps hero content (z-10 wrappers)
  // from showing through or painting over the rows.
  const panelClass =
    "glass fixed inset-x-3 top-[60px] z-[100] max-h-[calc(100dvh-76px)] overflow-y-auto overscroll-contain rounded-2xl border border-line-strong bg-ink p-2 shadow-2xl backdrop-blur-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-[52px] sm:max-h-[calc(100dvh-128px)]";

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
      <p className="truncate px-3 pb-1 pt-2 text-[11px] text-mute" title={accountEmail}>PLUCO account · {accountEmail}</p>
      {signOutError ? <p role="alert" className="px-3 pb-1 text-[11px] leading-5 text-gold">{signOutError}</p> : null}
      <button
        type="button"
        onClick={() => void signOut()}
        className="flex w-full min-w-0 items-center gap-2 rounded-lg px-3 py-2.5 text-left text-[12px] text-body hover:bg-paper/[.06]"
      >
        <LogOut size={13} className="shrink-0" /> Sign out of PLUCO account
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
      "focus-ring inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-line-strong px-3.5 text-[13px] font-medium text-paper transition hover:border-paper/40 hover:bg-paper/[.06] sm:px-5",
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

    return (
      <div className="relative" ref={ref}>
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button type="button" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} className={cls}>
            Log in
          </button>
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-haspopup="menu"
            aria-expanded={open}
            className={cn(
              "focus-ring inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-paper px-3.5 text-[13px] font-semibold text-ink transition hover:bg-paper/85 sm:px-5",
              className,
            )}
          >
            Sign up
          </button>
        </div>

        {open && (
          <div role="menu" aria-label="Log in or sign up" className={panelClass + " sm:w-[320px]"}>
            <p className="px-2 pb-1 pt-1 text-[13px] font-semibold text-paper">
              Log in or sign up
            </p>
            <p className="px-2 pb-2 text-[11px] leading-5 text-faint">
              Email, Google or passkey — your wallet is created for you and synced across devices. Or connect a wallet app.
            </p>
            <WalletButtons />
            {embedded ? <p className="truncate px-3 pt-2 font-mono text-[11px] text-mute">Legacy device wallet {shortAddress(embedded)}</p> : null}
            <Link
              href="/wallet"
              onClick={() => setOpen(false)}
              className="mt-2 flex w-full min-w-0 items-center gap-2 border-t border-line px-3 py-2.5 text-[12px] text-body hover:bg-paper/[.06]"
            >
              <Plus size={13} /> Legacy device wallet
            </Link>
            <Link
              href="/connect"
              onClick={() => setOpen(false)}
              className="flex w-full min-w-0 items-center gap-2 px-3 py-2.5 text-[12px] text-body hover:bg-paper/[.06]"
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
        <div role="menu" aria-label="Wallet" className={panelClass + " sm:w-[260px]"}>
          <p className="px-3 pb-2 pt-1 text-[10px] uppercase tracking-[.2em] text-faint">
            {activeName || "Wallet"} ·{" "}
            {onBase ? "Base" : "Wrong network"}
          </p>
          {error && <p role="alert" className="px-3 pb-2 text-[11px] leading-5 text-gold">{error}</p>}
          {!onBase && (
            <button
              type="button"
              onClick={() => void switchToBase().catch(() => undefined)}
              className="mb-1 flex w-full min-w-0 items-center gap-2 px-3 py-2.5 text-left text-[12px] text-gold hover:bg-paper/[.06]"
            >
              <AlertTriangle size={13} /> Switch to Base
            </button>
          )}
          <Link
            href="/connect"
            onClick={() => setOpen(false)}
            className="flex w-full min-w-0 items-center gap-2 px-3 py-2.5 text-[12px] text-body hover:bg-paper/[.06]"
          >
            <CircleUserRound size={13} /> Account
          </Link>
          <a
            href={"https://basescan.org/address/" + account}
            target="_blank"
            rel="noreferrer"
            className="flex w-full min-w-0 items-center gap-2 px-3 py-2.5 text-[12px] text-body hover:bg-paper/[.06]"
          >
            <ExternalLink size={13} /> View on BaseScan
          </a>
          <button
            type="button"
            onClick={() => {
              disconnect();
              setOpen(false);
            }}
            className="flex w-full min-w-0 items-center gap-2 px-3 py-2.5 text-left text-[12px] text-body hover:bg-paper/[.06]"
          >
            <LogOut size={13} /> Disconnect wallet
          </button>
          {accountSection}
        </div>
      )}
    </div>
  );
}
