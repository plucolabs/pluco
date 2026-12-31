"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Info, Plus } from "lucide-react";
import { useWallet, shortAddress } from "@/components/account/wallet-provider";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { cn } from "@/lib/cn";

/**
 * Disconnected header entry point only: Log in / Sign up opening the
 * connect panel. The connected state is owned by the navbar account
 * drawer (avatar), so this component renders nothing once connected —
 * there is no second, divergent connected menu to keep in sync.
 *
 * The wallet is the PLUCO account: one sign-in collects and creates.
 */
export function WalletButton({ className = "" }: { className?: string }) {
  const { account, connecting, preloadPrivy } = useWallet();
  const [open, setOpen] = useState(false);
  const [intent, setIntent] = useState<"login" | "signup">("login");
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [embedded, setEmbedded] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  // Mobile: fixed to the viewport edges (inset-x-3) so the panel can never
  // overflow the right edge or be clipped by the header row; the header's
  // backdrop blur makes it the containing block, and it spans the full
  // width, so inset-x-3 is still 12px from each screen edge. sm+: the
  // usual absolute dropdown anchored to the buttons. Opaque bg-ink under
  // the glass gradient plus z-[100] keeps hero content (z-10 wrappers)
  // from showing through or painting over the rows.
  const panelClass =
    "glass fixed inset-x-3 top-[52px] z-[100] max-h-[calc(100dvh-68px)] overflow-y-auto overscroll-contain rounded-2xl border border-line-strong bg-ink p-2 shadow-2xl backdrop-blur-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-[52px] sm:max-h-[calc(100dvh-128px)]";

  // The legacy device wallet (and ethers with it) loads only when the
  // account panel opens — never as part of the shared header bundle.
  useEffect(() => {
    if (!open) return;
    // Opening the sign-in panel is intent: start the Privy SDK load now
    // so the email/Google rows enable as fast as possible.
    preloadPrivy();
    let live = true;
    void import("@/lib/wallet/embedded-wallet")
      .then(({ loadWallet }) => { if (live) setEmbedded(loadWallet()?.address ?? null); })
      .catch(() => { if (live) setEmbedded(null); });
    return () => { live = false; };
  }, [open, preloadPrivy]);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        const focusInside = panelRef.current?.contains(document.activeElement);
        setOpen(false);
        if (focusInside) openerRef.current?.focus();
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && open) {
        setOpen(false);
        // Restore focus to the Log in / Sign up button that opened it.
        openerRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Move focus into the panel when it opens (its heading), so keyboard
  // and screen-reader users land on the choices instead of behind them.
  useEffect(() => {
    if (open) panelRef.current?.querySelector<HTMLElement>("[data-panel-heading]")?.focus();
  }, [open, intent]);

  function togglePanel(nextIntent: "login" | "signup", opener: HTMLButtonElement) {
    openerRef.current = opener;
    if (open && intent === nextIntent) {
      setOpen(false);
      return;
    }
    // Clicking the other button while open switches intent/heading
    // instead of closing: Log in and Sign up are not identical here.
    setIntent(nextIntent);
    setOpen(true);
  }

  if (account) return null;

  const cls = cn(
    "focus-ring inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-line-strong px-3.5 text-[13px] font-medium text-paper transition hover:border-paper/40 hover:bg-paper/[.06] sm:px-5",
    className,
  );

  return (
    <div className="relative" ref={ref}>
      <div className="flex items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={(event) => togglePanel("login", event.currentTarget)}
          onMouseEnter={preloadPrivy}
          onFocus={preloadPrivy}
          onPointerDown={preloadPrivy}
          aria-haspopup="dialog"
          aria-controls="wallet-connect-panel"
          aria-expanded={open && intent === "login"}
          disabled={connecting}
          className={cls + (connecting ? " opacity-60" : "")}
        >
          {connecting ? "Connecting…" : "Log in"}
        </button>
        <button
          type="button"
          onClick={(event) => togglePanel("signup", event.currentTarget)}
          onMouseEnter={preloadPrivy}
          onFocus={preloadPrivy}
          onPointerDown={preloadPrivy}
          aria-haspopup="dialog"
          aria-controls="wallet-connect-panel"
          aria-expanded={open && intent === "signup"}
          disabled={connecting}
          className={cn(
            "focus-ring inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-paper px-3.5 text-[13px] font-semibold text-ink transition hover:bg-paper/85 sm:px-5",
            className,
          )}
        >
          Sign up
        </button>
      </div>

      {open && (
        <div
          id="wallet-connect-panel"
          ref={panelRef}
          role="dialog"
          aria-label={intent === "signup" ? "Create your account" : "Log in"}
          className={panelClass + " sm:w-[320px]"}
        >
          <p
            data-panel-heading
            tabIndex={-1}
            className="px-2 pb-1 pt-1 text-[13px] font-semibold text-paper outline-none"
          >
            {intent === "signup" ? "Create your account" : "Log in"}
          </p>
          <p className="px-2 pb-2 text-[11px] leading-5 text-faint">
            {intent === "signup"
              ? "New to PLUCO? Continue with email, Google or a passkey and your wallet is created for you, synced across devices. Already have an account? The same options log you in."
              : "Welcome back. Continue with email, Google or a passkey — your wallet syncs across devices. New here? The same options create your account."}
          </p>
          <WalletButtons intent={intent} />
          {embedded ? <p className="truncate px-3 pt-2 font-mono text-[11px] text-mute">Legacy device wallet {shortAddress(embedded)}</p> : null}
          <Link
            href="/wallet"
            onClick={() => setOpen(false)}
            className="mt-2 flex min-h-11 w-full min-w-0 items-center gap-2 border-t border-line px-3 py-2.5 text-[12px] text-body hover:bg-paper/[.06]"
          >
            <Plus size={13} aria-hidden="true" /> Legacy device wallet
          </Link>
          <Link
            href="/connect"
            onClick={() => setOpen(false)}
            className="flex min-h-11 w-full min-w-0 items-center gap-2 px-3 py-2.5 text-[12px] text-body hover:bg-paper/[.06]"
          >
            <Info size={13} aria-hidden="true" /> About wallet connection
          </Link>
        </div>
      )}
    </div>
  );
}
