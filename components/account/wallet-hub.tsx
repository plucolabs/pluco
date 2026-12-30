"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowDownToLine, Copy, ExternalLink, LogOut, RefreshCw, TriangleAlert, Wallet } from "lucide-react";
import { BaseIcon } from "@/components/ui/brand-icons";
import { ChainIcon } from "@/components/ui/chain-icon";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { WalletRecovery } from "@/components/account/wallet-recovery";
import { useWallet } from "@/components/account/wallet-provider";
import { formatEth } from "@/lib/chain-config";
import { BITCOIN_EXPLORER, chainKeyForId, chainNameForId } from "@/lib/chains";

export function WalletHub() {
  const { account, provider, onBase, chainId, bitcoinAddress, isEmbeddedWallet, connecting, options, error, switchToBase, disconnect } = useWallet();
  const [balance, setBalance] = useState<string | null>(null);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const currentChainName = chainId === null ? "Unknown network" : chainNameForId(chainId);
  const currentChainKey = chainId === null ? null : chainKeyForId(chainId);

  const refreshBalance = useCallback(async () => {
    if (!account || !provider) {
      setBalance(null);
      return;
    }
    setBalanceError(null);
    setRefreshing(true);
    try {
      const raw = await provider.request({ method: "eth_getBalance", params: [account, "latest"] });
      if (typeof raw !== "string" || !/^0x[0-9a-f]+$/i.test(raw)) throw new Error("The wallet returned an invalid balance.");
      setBalance(formatEth(BigInt(raw)));
    } catch (cause) {
      setBalance(null);
      setBalanceError(cause instanceof Error ? cause.message : "Could not read the wallet balance.");
    } finally {
      setRefreshing(false);
    }
  }, [account, provider]);

  useEffect(() => {
    queueMicrotask(() => {
      setBalance(null);
      void refreshBalance();
    });
  }, [refreshBalance]);

  async function openFunding() {
    // No hosted onramp: funding happens in the user's own wallet app or by
    // sending native gas token to the connected address.
    if (!account) return;
    const copied = await copyAddress();
    if (copied) {
      setNotice("Address copied. Send ETH, POL, BNB or AVAX on any supported chain to it, or use the Buy feature inside your wallet app. PLUCO does not sell crypto.");
    }
  }

  async function copyAddress(): Promise<boolean> {
    if (!account) return false;
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(account);
      setNotice("Wallet address copied.");
      return true;
    } catch {
      setNotice("Copy is unavailable in this browser. Select the address above to copy it manually, then send the native token on any supported chain to it.");
      return false;
    }
  }

  async function copyBitcoinAddress(): Promise<void> {
    if (!bitcoinAddress) return;
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(bitcoinAddress);
      setNotice("Bitcoin wallet address copied.");
    } catch {
      setNotice("Copy is unavailable in this browser. Select the Bitcoin address to copy it manually.");
    }
  }

  return (
    <section id="fund-wallet" className="card rounded-2xl p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="eyebrow">Wallet</p>
          <h2 className="mt-2 text-[24px]">{account ? "Your wallet, your assets." : "Log in or sign up"}</h2>
          <p className="mt-2 max-w-[560px] text-[13px] leading-6 text-mute">
            {account
              ? "One EVM address works on Base, Ethereum, Arbitrum, Optimism, Polygon, BNB Smart Chain and Avalanche — plus one Bitcoin wallet for embedded accounts. PLUCO never asks for your recovery phrase or private key."
              : "Continue with email, Google or a passkey and a wallet is created for you — one EVM wallet for every supported chain and one Bitcoin wallet, synced across devices — or connect a wallet app you already own. PLUCO never asks for your recovery phrase or private key."}
          </p>
        </div>
        {account ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-[11px] text-body">
            {currentChainKey ? <ChainIcon chain={currentChainKey} size={14} /> : null}
            {onBase ? "Connected · Base" : "Connected · " + currentChainName}
          </span>
        ) : (
          <span className="rounded-full border border-line px-3 py-1.5 text-[11px] text-mute">Not connected</span>
        )}
      </div>

      {account ? (
        <div className="mt-6 grid gap-4 sm:grid-cols-[1fr_auto]">
          <div className="rounded-xl border border-line bg-ink p-4">
            <p className="text-[11px] text-faint">Connected EVM address (all supported EVM chains)</p>
            <p className="num mt-2 break-all text-[14px] text-paper">{account}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={() => void copyAddress()} className="btn-secondary">
                <Copy size={13} /> Copy address
              </button>
              <a className="btn-secondary" href={"https://basescan.org/address/" + account} target="_blank" rel="noreferrer">
                <ExternalLink size={13} /> BaseScan
              </a>
            </div>
            {isEmbeddedWallet && bitcoinAddress ? (
              <div className="mt-4 border-t border-line pt-4">
                <p className="flex items-center gap-1.5 text-[11px] text-faint"><ChainIcon chain="bitcoin" size={13} /> Bitcoin wallet address</p>
                <p className="num mt-2 break-all text-[13px] text-paper">{bitcoinAddress}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" onClick={() => void copyBitcoinAddress()} className="btn-secondary">
                    <Copy size={13} /> Copy BTC address
                  </button>
                  <a className="btn-secondary" href={BITCOIN_EXPLORER + "/address/" + bitcoinAddress} target="_blank" rel="noreferrer">
                    <ExternalLink size={13} /> Mempool.space
                  </a>
                </div>
              </div>
            ) : null}
          </div>
          <div className="rounded-xl border border-line bg-ink p-4 sm:min-w-[190px]">
            <p className="text-[11px] text-faint">{onBase ? "Balance on Base" : "Balance on " + currentChainName}</p>
            {/* formatEth output is exact — no Number() rounding that would hide tiny balances. */}
            <p className="num mt-2 break-all text-[25px] leading-tight text-paper">
              {refreshing && balance === null ? "…" : balance === null ? "— ETH" : balance + " ETH"}
            </p>
            <button type="button" onClick={() => void refreshBalance()} disabled={refreshing} className="mt-1 inline-flex min-h-11 items-center gap-2 text-[12px] text-body hover:text-paper disabled:opacity-60">
              <RefreshCw size={12} aria-hidden="true" className={refreshing ? "animate-spin" : undefined} /> Refresh
            </button>
            {balanceError && <p role="alert" className="mt-2 text-[11px] text-gold">{balanceError}</p>}
          </div>
        </div>
      ) : (
        <div className="mt-6 rounded-xl border border-line bg-ink p-4">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-full bg-surface-2"><Wallet size={18} /></div>
            <div>
              <p className="text-[14px] font-medium text-paper">Log in or sign up</p>
              <p className="mt-1 text-[12px] text-mute">Email, Google or passkey first — your wallet is created for you. Wallet apps are below.</p>
            </div>
          </div>
          <div className="mt-4">
            <WalletButtons />
            {options.length === 0 && !connecting && <p className="mt-3 text-[11px] leading-5 text-faint">On your phone, Coinbase Wallet, MetaMask and WalletConnect open your wallet app to approve.</p>}
          </div>
        </div>
      )}

      {account ? (
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <button type="button" onClick={() => void openFunding()} disabled={connecting} className="btn h-12 w-full">
            <ArrowDownToLine size={15} aria-hidden="true" />
            Copy address to fund
          </button>
          <button type="button" onClick={disconnect} className="btn-secondary h-12 w-full"><LogOut size={15} aria-hidden="true" /> Disconnect wallet</button>
          {!onBase ? (
            <button type="button" onClick={() => void switchToBase().catch(() => undefined)} className="btn-secondary h-12 w-full text-gold sm:col-span-2">
              <TriangleAlert size={15} aria-hidden="true" /> Not on Base — switch to Base
            </button>
          ) : null}
        </div>
      ) : null}
      {account ? <WalletRecovery /> : null}
      {account && error ? <p role="alert" className="mt-3 text-[12px] leading-5 text-gold">{error}</p> : null}
      {notice && <p role="status" className="mt-3 text-[12px] leading-5 text-mute">{notice}</p>}
      <div className="mt-5 border-t border-line pt-4">
        <p className="text-[12px] leading-6 text-mute">
          <strong className="font-medium text-paper">Import an existing wallet:</strong> open your trusted wallet app, use its Import wallet flow, and then return here to connect it. PLUCO never asks for your recovery phrase or private key. To fund this wallet, use its own Buy feature or send the native token on any supported chain to the address above.
        </p>
      </div>
    </section>
  );
}
