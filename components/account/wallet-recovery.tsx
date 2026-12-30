"use client";

/**
 * Recovery export for the automatically created account wallet (the
 * email/Google/passkey embedded wallet).
 *
 * Same guards as the legacy seed reveal: an explicit risk warning, a
 * confirmation checkbox, reveal only after confirming, and the
 * confirmation clears when hidden, closed, or the wallet changes. The
 * phrase/private key is assembled inside the wallet provider's own secure
 * window (a separate origin): PLUCO never receives it, never shows it in
 * its own DOM, never logs it and never stores it.
 */

import { useEffect, useState } from "react";
import { KeyRound, Loader2, ShieldAlert } from "lucide-react";
import { useWallet } from "@/components/account/wallet-provider";

export function WalletRecovery() {
  const { account, isEmbeddedWallet, exportRecovery } = useWallet();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Account switch or wallet change: clear the confirmation and any state.
  useEffect(() => {
    queueMicrotask(() => {
      setConfirmed(false);
      setError(null);
      setNotice(null);
    });
  }, [account, isEmbeddedWallet]);

  if (!account || !isEmbeddedWallet) return null;

  async function reveal() {
    if (!confirmed) {
      setError("Confirm you understand the risk before revealing your recovery phrase.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await exportRecovery();
      setNotice("Recovery window closed. PLUCO never sees or stores your recovery phrase or private key.");
    } catch {
      setError("Could not open the recovery window. Make sure your email wallet is still signed in, then try again.");
    } finally {
      setBusy(false);
      // Close the reveal: confirmation must be given again next time.
      setConfirmed(false);
    }
  }

  return (
    <section className="mt-6 border-t border-line pt-5" aria-label="Recovery phrase and private key">
      <p className="eyebrow">Recovery</p>
      <h2 className="mt-1.5 text-[15px] font-semibold text-paper">Recovery phrase &amp; private key</h2>
      <p className="mt-2 flex max-w-[560px] items-start gap-2 text-[12.5px] leading-6 text-body">
        <ShieldAlert size={15} className="mt-1 shrink-0 text-gold" aria-hidden="true" />
        <span>
          Anyone with your recovery phrase or private key controls this wallet and can take
          everything in it. Never share it, never type it into a site someone sent you, and make
          sure nobody can see your screen. PLUCO will never ask for it.
        </span>
      </p>
      <label
        htmlFor="wallet-recovery-confirm"
        className="mt-3 flex min-h-11 max-w-[560px] cursor-pointer items-start gap-2 py-2 text-[12.5px] leading-6 text-body"
      >
        <input
          id="wallet-recovery-confirm"
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          className="mt-1"
        />
        I understand anyone with my recovery phrase or private key controls this wallet, and I am
        somewhere private.
      </label>
      <button
        type="button"
        aria-label="Reveal recovery phrase and private key"
        disabled={busy || !confirmed}
        onClick={() => void reveal()}
        className="btn btn-secondary mt-1 inline-flex items-center gap-1.5 text-[12px] disabled:opacity-50"
      >
        {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <KeyRound size={13} aria-hidden="true" />}
        Reveal recovery phrase
      </button>
      <p className="mt-2 max-w-[560px] text-[11px] leading-5 text-faint">
        Opens your wallet provider&apos;s secure window, where you can view or copy the recovery
        phrase or private key. It is assembled in a separate secure window, never shown to or
        stored by PLUCO, and closes when you close it.
      </p>
      {error ? <p role="alert" className="mt-2 text-[12px] leading-5 text-gold">{error}</p> : null}
      {notice ? <p role="status" className="mt-2 text-[12px] leading-5 text-mute">{notice}</p> : null}
    </section>
  );
}
