"use client";

/**
 * Recovery export for the automatically created account wallets:
 * the EVM wallet (email/Google/passkey embedded wallet) and the
 * account's Bitcoin wallet.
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
import { ChainIcon } from "@/components/ui/chain-icon";

export function WalletRecovery() {
  const { account, isEmbeddedWallet, bitcoinAddress, exportRecovery } = useWallet();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [btcConfirmed, setBtcConfirmed] = useState(false);
  const [btcBusy, setBtcBusy] = useState(false);
  const [btcError, setBtcError] = useState<string | null>(null);
  const [btcNotice, setBtcNotice] = useState<string | null>(null);

  // Account switch or wallet change: clear the confirmation and any state.
  useEffect(() => {
    queueMicrotask(() => {
      setConfirmed(false);
      setError(null);
      setNotice(null);
      setBtcConfirmed(false);
      setBtcError(null);
      setBtcNotice(null);
    });
  }, [account, isEmbeddedWallet, bitcoinAddress]);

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
      await exportRecovery("evm");
      setNotice("Recovery window closed. PLUCO never sees or stores your recovery phrase or private key.");
    } catch {
      setError("Could not open the recovery window. Make sure your email wallet is still signed in, then try again.");
    } finally {
      setBusy(false);
      // Close the reveal: confirmation must be given again next time.
      setConfirmed(false);
    }
  }

  async function revealBitcoin() {
    if (!btcConfirmed) {
      setBtcError("Confirm you understand the risk before revealing your Bitcoin recovery phrase.");
      return;
    }
    setBtcBusy(true);
    setBtcError(null);
    setBtcNotice(null);
    try {
      await exportRecovery("bitcoin");
      setBtcNotice("Recovery window closed. PLUCO never sees or stores your Bitcoin recovery phrase or private key.");
    } catch {
      setBtcError("Could not open the Bitcoin recovery window. Make sure your email wallet is still signed in, then try again.");
    } finally {
      setBtcBusy(false);
      setBtcConfirmed(false);
    }
  }

  return (
    <>
      <section className="mt-6 border-t border-line pt-5" aria-label="Recovery phrase and private key">
        <p className="eyebrow flex items-center gap-1.5"><ChainIcon chain="ethereum" size={14} /> EVM recovery</p>
        <h2 className="mt-1.5 text-[15px] font-semibold text-paper">Recovery phrase &amp; private key</h2>
        <p className="mt-2 max-w-[560px] text-[12.5px] leading-6 text-mute">
          This one EVM wallet address works on Base, Ethereum, Arbitrum, Optimism, Polygon, BNB Smart Chain and Avalanche.
        </p>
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

      {bitcoinAddress ? (
        <section className="mt-6 border-t border-line pt-5" aria-label="Bitcoin wallet recovery phrase and private key">
          <p className="eyebrow flex items-center gap-1.5"><ChainIcon chain="bitcoin" size={14} /> Bitcoin recovery</p>
          <h2 className="mt-1.5 text-[15px] font-semibold text-paper">Bitcoin wallet recovery phrase &amp; private key</h2>
          <p className="mt-2 break-all font-mono text-[11.5px] text-mute">{bitcoinAddress}</p>
          <p className="mt-2 flex max-w-[560px] items-start gap-2 text-[12.5px] leading-6 text-body">
            <ShieldAlert size={15} className="mt-1 shrink-0 text-gold" aria-hidden="true" />
            <span>
              Anyone with your Bitcoin recovery phrase or private key controls this Bitcoin wallet
              and can take everything in it. Never share it or type it into a site someone sent
              you. PLUCO will never ask for it.
            </span>
          </p>
          <label
            htmlFor="wallet-recovery-btc-confirm"
            className="mt-3 flex min-h-11 max-w-[560px] cursor-pointer items-start gap-2 py-2 text-[12.5px] leading-6 text-body"
          >
            <input
              id="wallet-recovery-btc-confirm"
              type="checkbox"
              checked={btcConfirmed}
              onChange={(event) => setBtcConfirmed(event.target.checked)}
              className="mt-1"
            />
            I understand anyone with my Bitcoin recovery phrase or private key controls this Bitcoin
            wallet, and I am somewhere private.
          </label>
          <button
            type="button"
            aria-label="Reveal Bitcoin recovery phrase and private key"
            disabled={btcBusy || !btcConfirmed}
            onClick={() => void revealBitcoin()}
            className="btn btn-secondary mt-1 inline-flex items-center gap-1.5 text-[12px] disabled:opacity-50"
          >
            {btcBusy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <KeyRound size={13} aria-hidden="true" />}
            Reveal Bitcoin recovery phrase
          </button>
          {btcError ? <p role="alert" className="mt-2 text-[12px] leading-5 text-gold">{btcError}</p> : null}
          {btcNotice ? <p role="status" className="mt-2 text-[12px] leading-5 text-mute">{btcNotice}</p> : null}
        </section>
      ) : null}
    </>
  );
}
