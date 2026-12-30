"use client";

/**
 * Recovery export for the account's EVM Wallet: the EVM embedded wallet
 * (all supported EVM chains) and the wallet's Bitcoin keys.
 *
 * One guarded section covers the whole wallet: one risk warning, one
 * confirmation checkbox, then reveal buttons for the EVM recovery phrase
 * and the Bitcoin recovery phrase. Each opens the wallet provider's own
 * secure window (a separate origin): PLUCO never receives it, never shows
 * it in its own DOM, never logs it and never stores it. The confirmation
 * clears when hidden, closed, or the wallet changes.
 */

import { useEffect, useState } from "react";
import { KeyRound, Loader2, ShieldAlert } from "lucide-react";
import { useWallet } from "@/components/account/wallet-provider";
import { ChainIcon } from "@/components/ui/chain-icon";

export function WalletRecovery() {
  const { account, isEmbeddedWallet, bitcoinAddress, exportRecovery } = useWallet();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<"evm" | "bitcoin" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    queueMicrotask(() => {
      setConfirmed(false);
      setError(null);
      setNotice(null);
    });
  }, [account, isEmbeddedWallet, bitcoinAddress]);

  if (!account || !isEmbeddedWallet) return null;

  async function reveal(kind: "evm" | "bitcoin") {
    if (!confirmed) {
      setError("Confirm you understand the risk before revealing a recovery phrase.");
      return;
    }
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      await exportRecovery(kind);
      setNotice("Recovery window closed. PLUCO never sees or stores your recovery phrase or private key.");
    } catch {
      setError(
        kind === "bitcoin"
          ? "Could not open the Bitcoin recovery window. Make sure your email wallet is still signed in, then try again."
          : "Could not open the recovery window. Make sure your email wallet is still signed in, then try again."
      );
    } finally {
      setBusy(null);
      setConfirmed(false);
    }
  }

  return (
    <section aria-label="Recovery phrase and private key">
      <p className="eyebrow flex items-center gap-1.5">
        <ChainIcon chain="ethereum" size={14} /> <ChainIcon chain="bitcoin" size={14} /> EVM Wallet recovery
      </p>
      <h2 className="mt-1.5 text-[15px] font-semibold text-paper">Recovery phrase &amp; private key</h2>
      <p className="mt-2 max-w-[560px] text-[12.5px] leading-6 text-mute">
        This covers your whole EVM Wallet: the EVM wallet address that works on Base, Ethereum, Arbitrum, Optimism,
        Polygon, BNB Smart Chain, Avalanche and every other supported EVM chain, and the wallet&apos;s Bitcoin address
        for BTC.
      </p>
      <p className="mt-2 flex max-w-[560px] items-start gap-2 text-[12.5px] leading-6 text-body">
        <ShieldAlert size={15} className="mt-1 shrink-0 text-gold" aria-hidden="true" />
        <span>
          Anyone with your recovery phrase or private key controls this wallet and can take
          everything in it — on every chain, Bitcoin included. Never share it, never type it into a site someone
          sent you, and make sure nobody can see your screen. PLUCO will never ask for it.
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
        I understand anyone with my recovery phrase or private key controls this EVM Wallet and everything in it, and
        I am somewhere private.
      </label>
      <div className="mt-1 flex flex-wrap gap-2">
        <button
          type="button"
          aria-label="Reveal EVM recovery phrase and private key"
          disabled={busy !== null || !confirmed}
          onClick={() => void reveal("evm")}
          className="btn btn-secondary inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50"
        >
          {busy === "evm" ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <KeyRound size={13} aria-hidden="true" />}
          Reveal EVM recovery phrase
        </button>
        {bitcoinAddress ? (
          <button
            type="button"
            aria-label="Reveal Bitcoin recovery phrase and private key"
            disabled={busy !== null || !confirmed}
            onClick={() => void reveal("bitcoin")}
            className="btn btn-secondary inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50"
          >
            {busy === "bitcoin" ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <KeyRound size={13} aria-hidden="true" />}
            Reveal Bitcoin recovery phrase
          </button>
        ) : null}
      </div>
      {bitcoinAddress ? (
        <p className="mt-2 max-w-[560px] break-all font-mono text-[11.5px] text-mute">Bitcoin address: {bitcoinAddress}</p>
      ) : null}
      <p className="mt-2 max-w-[560px] text-[11px] leading-5 text-faint">
        Opens your wallet provider&apos;s secure window, where you can view or copy the recovery phrase or private
        key. It is assembled in a separate secure window, never shown to or stored by PLUCO, and closes when you
        close it.
      </p>
      {error ? <p role="alert" className="mt-2 text-[12px] leading-5 text-gold">{error}</p> : null}
      {notice ? <p role="status" className="mt-2 text-[12px] leading-5 text-mute">{notice}</p> : null}
    </section>
  );
}
