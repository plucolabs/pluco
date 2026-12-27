"use client";

/**
 * Portfolio: the connected account (email/Google/passkey wallet or wallet
 * app) with its real Base ETH balance first; the legacy device wallet —
 * stored only in this browser — is kept below, clearly labelled as such.
 */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { WalletPanel } from "@/components/account/wallet-panel";
import { EmbeddedWalletSetup } from "@/components/account/embedded-wallet-setup";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { useWallet } from "@/components/account/wallet-provider";
import { formatEth } from "@/lib/chain-config";
import { readEthBalance } from "@/lib/wallet/assets";

export default function AppWallet() {
  const { account, activeName, onBase, chainId, error: walletError, switchToBase } = useWallet();
  const [balance, setBalance] = useState<string | null>(null);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [loadingBalance, setLoadingBalance] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  const refreshBalance = useCallback(async () => {
    if (!account) {
      setBalance(null);
      setBalanceError(null);
      return;
    }
    setLoadingBalance(true);
    setBalanceError(null);
    try {
      // Public Base RPC read (readEthBalance defaults to mainnet.base.org);
      // formatEth keeps full precision, trimming only trailing zeros.
      const wei = await readEthBalance(account);
      setBalance(formatEth(wei));
    } catch {
      setBalance(null);
      setBalanceError("Could not read your Base balance. Check your connection and retry.");
    } finally {
      setLoadingBalance(false);
    }
  }, [account]);

  useEffect(() => {
    queueMicrotask(() => {
      setBalance(null);
      void refreshBalance();
    });
  }, [refreshBalance]);

  async function copyAddress() {
    if (!account) return;
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(account);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyFailed(true);
    }
  }

  return (
    <main className="max-w-[620px]">
      <p className="text-[11px] uppercase tracking-[.28em] text-faint">Portfolio</p>
      <h1 className="mt-2 text-[24px] font-semibold text-paper">Your wallet</h1>

      <section aria-label="Connected account" className="card mt-6 rounded-2xl p-5 sm:p-6">
        {account ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] text-faint">{activeName || "Connected account"}</p>
                <p className="num mt-1.5 break-all text-[13.5px] text-paper">{account}</p>
              </div>
              <span className="shrink-0 rounded-full border border-line px-3 py-1.5 text-[11px] text-body">
                {onBase ? "Connected · Base" : chainId === null ? "Connected · Network unknown" : "Connected · Wrong network"}
              </span>
            </div>

            <div className="mt-5 border-t border-line pt-4">
              <p className="text-[11px] text-faint">Base balance</p>
              {loadingBalance && balance === null ? (
                <p role="status" className="mt-2 flex items-center gap-2 text-[13px] text-mute">
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Reading balance…
                </p>
              ) : balance !== null ? (
                <p className="num mt-1.5 break-all text-[25px] leading-tight text-paper">{balance} ETH</p>
              ) : (
                <p className="num mt-1.5 text-[25px] leading-tight text-paper">— ETH</p>
              )}
              {balanceError ? (
                <p role="alert" className="mt-2 text-[12px] leading-5 text-gold">{balanceError}</p>
              ) : null}
              {!onBase ? (
                <p className="mt-2 text-[12px] leading-5 text-mute">
                  This is your address&apos;s balance on Base. Your wallet is{" "}
                  {chainId === null ? "on an unknown network" : "currently on another network"} — switch before transacting.
                </p>
              ) : null}
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void refreshBalance()}
                disabled={loadingBalance}
                className="btn-secondary h-9 disabled:opacity-60"
              >
                <RefreshCw size={13} aria-hidden="true" className={loadingBalance ? "animate-spin" : undefined} />
                Refresh balance
              </button>
              <button type="button" onClick={() => void copyAddress()} className="btn-secondary h-9">
                {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                {copied ? "Copied" : "Copy address"}
              </button>
              <a
                className="btn-secondary h-9"
                href={"https://basescan.org/address/" + account}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={13} aria-hidden="true" /> BaseScan
              </a>
              {!onBase ? (
                <button
                  type="button"
                  onClick={() => {
                    setSwitchError(null);
                    void switchToBase().catch((cause: unknown) =>
                      setSwitchError(cause instanceof Error ? cause.message : "Could not switch to Base."));
                  }}
                  className="btn-secondary h-9 text-gold"
                >
                  <AlertTriangle size={13} aria-hidden="true" /> Switch to Base
                </button>
              ) : null}
            </div>
            {copyFailed ? (
              <p role="alert" className="mt-2 text-[11px] leading-5 text-gold">
                Copy is unavailable in this browser. Select the address above to copy it manually.
              </p>
            ) : null}
            {switchError || walletError ? (
              <p role="alert" className="mt-2 text-[12px] leading-5 text-gold">
                {switchError || walletError}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <h2 className="text-[16px] font-semibold text-paper">Log in or sign up</h2>
            <p className="mt-1.5 text-[12.5px] leading-6 text-mute">
              Continue with email, Google or a passkey and a wallet is created for you,
              synced across devices — or connect a wallet app. Your Base balance and
              collection show here once connected.
            </p>
            <WalletButtons className="mt-4" />
          </>
        )}
      </section>

      <section aria-label="Legacy device wallet" className="mt-10">
        <h2 className="text-[16px] font-semibold text-paper">Legacy device wallet</h2>
        <p className="mt-1.5 max-w-[560px] text-[12.5px] leading-6 text-mute">
          Older PLUCO wallets stored only in this browser, protected by a passphrase.
          This is separate from the connected account above and does not sync across
          devices — keep its recovery phrase backed up.
        </p>
        <div className="mt-6 grid gap-8">
          <WalletPanel />
          <EmbeddedWalletSetup />
        </div>
      </section>
    </main>
  );
}
