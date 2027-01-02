"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowDownToLine, Copy, ExternalLink, LogOut, RefreshCw, TriangleAlert, Wallet } from "lucide-react";
import { ChainIcon } from "@/components/ui/chain-icon";
import { TokenIcon } from "@/components/ui/token-icon";
import { NetworkPicker } from "@/components/account/network-picker";
import { networksForToken, receiveTokenOptions } from "@/lib/wallet/network-picker";
import { chainTokens } from "@/lib/chains";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { WalletRecovery } from "@/components/account/wallet-recovery";
import { useWallet } from "@/components/account/wallet-provider";
import { formatEth } from "@/lib/chain-config";
import {
  BITCOIN_CHAIN_ID,
  chainKeyForId,
  chainNameForId,
  evmChainById,
  explorerAddressUrl,
} from "@/lib/chains";

export function WalletHub() {
  const { account, provider, onBase, chainId, bitcoinAddress, bitcoinUnavailable, isEmbeddedWallet, connecting, options, error, switchToBase, disconnect } = useWallet();
  const [balance, setBalance] = useState<string | null>(null);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [receiveChain, setReceiveChain] = useState<number>(8453);
  const [receiveToken, setReceiveToken] = useState<string>("ETH");
  const currentChainName = chainId === null ? "Unknown network" : chainNameForId(chainId);
  const currentChainKey = chainId === null ? null : chainKeyForId(chainId);
  const receiveNetworks = networksForToken(receiveToken);
  const receiveChainEffective = receiveNetworks.some((n) => n.chainId === receiveChain)
    ? receiveChain
    : receiveNetworks[0]?.chainId ?? 8453;
  const receiveTokenEntry = chainTokens(receiveChainEffective).find(
    (token) => token.symbol === receiveToken);
  const receiveIsBitcoin = receiveChainEffective === BITCOIN_CHAIN_ID;
  const receiveAddress = receiveIsBitcoin ? bitcoinAddress : account;
  const receiveLabel = receiveIsBitcoin ? "Bitcoin" : chainNameForId(receiveChainEffective);
  const nativeSymbol = chainId === null ? "ETH" : evmChainById(chainId)?.nativeSymbol ?? "ETH";
  const receiveNativeSymbol = receiveToken;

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
    if (!account) return;
    if (!receiveAddress) {
      setNotice(receiveIsBitcoin
        ? (isEmbeddedWallet
          ? "The wallet's Bitcoin address is not ready yet, so there is nothing to copy. Reload the page if it does not appear."
          : "Bitcoin is part of the email, Google or passkey account wallet. This external wallet has no Bitcoin address in this session — pick an EVM network to copy its address.")
        : "No address is available to copy yet.");
      return;
    }
    const copied = await copyAddress();
    if (copied) {
      setNotice(isEmbeddedWallet
        ? "Address copied. PLUCO does not sell crypto and this account wallet has no built-in buy feature: buy on an exchange or in another wallet app you control, then send " +
          receiveNativeSymbol + " on " + receiveLabel + " to this address. Start with a small test amount."
        : "Address copied. PLUCO does not sell crypto. If your wallet app offers a Buy feature, funds bought there land in the same external wallet; otherwise send " +
          receiveNativeSymbol + " on " + receiveLabel + " to this address. Start with a small test amount.");
    }
  }

  async function copyAddress(): Promise<boolean> {
    if (!receiveAddress) return false;
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(receiveAddress);
      setNotice(receiveIsBitcoin ? "Bitcoin address copied." : "EVM Wallet address copied.");
      return true;
    } catch {
      setNotice("Copy is unavailable in this browser. Select the address above to copy it manually.");
      return false;
    }
  }

  return (
    <section id="fund-wallet" className="card scroll-mt-24 rounded-2xl p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="eyebrow">Wallet</p>
          <h2 className="mt-2 text-[21px]">{account ? "EVM Wallet" : "Log in or sign up"}</h2>
          <p className="mt-2 max-w-[560px] text-[13px] leading-6 text-mute">
            {account
              ? "One EVM Wallet: one EVM address that works on the EVM chains PLUCO supports, and Bitcoin held in the same wallet at its Bitcoin address. PLUCO never asks for your recovery phrase or private key."
              : "Continue with email, Google or a passkey and an EVM Wallet is created for you — one wallet for the EVM chains PLUCO supports plus Bitcoin, synced across devices — or connect a wallet app you already own. PLUCO never asks for your recovery phrase or private key."}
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
            <p className="text-[11px] text-faint">EVM Wallet address</p>
            <p className="num mt-2 break-all text-[14px] text-paper">
              {receiveAddress ?? (receiveIsBitcoin ? "Bitcoin address not available in this session" : "—")}
            </p>
            <p className="mt-2 text-[11px] leading-5 text-mute">
              {receiveIsBitcoin
                ? "Receive only Bitcoin at this address."
                : "The same EVM address works on the EVM chains PLUCO supports."}
            </p>
            {receiveAddress ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => void copyAddress()} className="btn-secondary">
                  <Copy size={13} aria-hidden="true" /> {receiveIsBitcoin ? "Copy BTC address" : "Copy address"}
                </button>
                <a className="btn-secondary" href={explorerAddressUrl(receiveChainEffective, receiveAddress)} target="_blank" rel="noreferrer">
                  <ExternalLink size={13} aria-hidden="true" /> {receiveIsBitcoin ? "Mempool.space" : receiveLabel + " explorer"}
                </a>
              </div>
            ) : null}
            <label className="mt-4 grid gap-1 border-t border-line pt-4 text-[11px] text-faint">
              Token to receive
              <span className="flex items-center gap-2">
                <TokenIcon symbol={receiveToken} logoUrl={receiveTokenEntry?.logo} size={22} />
                <select
                  value={receiveToken}
                  onChange={(event) => setReceiveToken(event.target.value)}
                  className="focus-ring h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-[12px] text-paper"
                >
                  {receiveTokenOptions().map((token) => (
                    <option key={token.symbol} value={token.symbol}>{token.symbol} · {token.name}</option>
                  ))}
                </select>
              </span>
            </label>
            <div className="mt-3">
              <NetworkPicker
                label={"Network to receive " + receiveToken + " on"}
                networks={receiveNetworks}
                value={receiveChainEffective}
                onChange={setReceiveChain}
              />
            </div>
            {receiveIsBitcoin && !bitcoinAddress ? (
              <p role="status" className="mt-2 text-[11px] leading-5 text-body">
                {bitcoinUnavailable
                  ? "Bitcoin is unavailable right now: the sign-in project does not have Bitcoin extended-chain wallets enabled for this account. Your EVM assets are unaffected."
                  : isEmbeddedWallet
                    ? "The wallet's Bitcoin address is still being created. Reload the page if it does not appear."
                    : "Bitcoin is part of the email, Google or passkey EVM Wallet. An external wallet app keeps custody on its own chain."}
              </p>
            ) : null}
          </div>
          <div className="rounded-xl border border-line bg-ink p-4 sm:min-w-[190px]">
            <p className="text-[11px] text-faint">{onBase ? "Balance on Base" : "Balance on " + currentChainName}</p>
            <p className="num mt-2 break-all text-[22px] leading-tight text-paper">
              {refreshing && balance === null ? "…" : balance === null ? "— " + nativeSymbol : balance + " " + nativeSymbol}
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
            <div className="grid h-10 w-10 place-items-center rounded-full bg-surface-2"><Wallet size={18} aria-hidden="true" /></div>
            <div>
              <p className="text-[14px] font-medium text-paper">Log in or sign up</p>
              <p className="mt-1 text-[12px] text-mute">Email, Google or passkey first — your EVM Wallet is created for you. Wallet apps are below.</p>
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
      {account ? <div className="mt-10 border-t border-line pt-8"><WalletRecovery /></div> : null}
      {account && error ? <p role="alert" className="mt-3 text-[12px] leading-5 text-gold">{error}</p> : null}
      {notice && <p role="status" className="mt-3 text-[12px] leading-5 text-mute">{notice}</p>}
      <div className="mt-5 border-t border-line pt-4">
        <p className="text-[12px] leading-6 text-mute">
          <strong className="font-medium text-paper">Import an existing wallet:</strong> open your trusted wallet app, use its Import wallet flow, and then return here to connect it. PLUCO never asks for your recovery phrase or private key. PLUCO does not sell crypto: fund the account wallet by buying on an exchange or in another wallet app and sending to its address on the exact network; an external wallet app&apos;s own Buy feature, if it has one, funds that external wallet.
        </p>
      </div>
    </section>
  );
}
