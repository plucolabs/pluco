"use client";

/**
 * Portfolio: the account's EVM Wallet — one wallet across every supported
 * EVM chain and Bitcoin.
 *
 * ONE EVM address works on every EVM chain below; the account wallet also
 * holds Bitcoin at its Bitcoin address. Both are one wallet: one balance
 * list (grouped and filterable by chain, with the total in one place), one
 * Receive (network picker covering every EVM chain and Bitcoin), one Send
 * (any asset, BTC included), one recovery section, and the trade page.
 * The legacy device wallet is kept below, recovery-only.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { formatUnits } from "ethers";
import { Check, Copy, ExternalLink, Loader2, QrCode, RefreshCw } from "lucide-react";
import Link from "next/link";
import { WalletPanel } from "@/components/account/wallet-panel";
import { EmbeddedWalletSetup } from "@/components/account/embedded-wallet-setup";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { WalletRecovery } from "@/components/account/wallet-recovery";
import { WalletSend, type WalletSendAsset } from "@/components/account/wallet-send";
import { useWallet } from "@/components/account/wallet-provider";
import { AddressQr } from "@/components/account/address-qr";
import { TokenIcon } from "@/components/ui/token-icon";
import { ChainIcon } from "@/components/ui/chain-icon";
import {
  BITCOIN_CHAIN_ID,
  BITCOIN_EXPLORER,
  BITCOIN_LOGO,
  BITCOIN_TOKEN_ADDRESS,
  EVM_CHAINS,
  chainKeyForId,
  chainNameForId,
  explorerAddressUrl,
} from "@/lib/chains";
import {
  formatBtc,
  readBitcoinBalance,
  readChainHoldings,
  type BitcoinAddressStats,
  type ChainHoldings,
} from "@/lib/wallet/multichain";
import { truncateDecimal } from "@/lib/wallet/trader-safety";
import { NATIVE_ETH, tokenBySlug, tokenPagePath } from "@/lib/tokens";
import { formatTokenPrice, priceFor, useTokenPrices, usdValue } from "@/lib/token-prices";
import { LiveIndicator, LivePrice } from "@/components/market/live-price";

type Loaded = { state: "loading" } | { state: "ready"; data: ChainHoldings } | { state: "failed"; error: string };

function tokenAmount(raw: bigint, decimals: number): string {
  return truncateDecimal(formatUnits(raw, decimals), 6);
}

export default function AppWallet() {
  const {
    account,
    activeName,
    chainId,
    bitcoinAddress,
    bitcoinUnavailable,
    isEmbeddedWallet,
    error: walletError,
  } = useWallet();
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [holdings, setHoldings] = useState<Record<number, Loaded>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [bitcoin, setBitcoin] = useState<{ state: "idle" | "loading" | "ready" | "failed"; stats?: BitcoinAddressStats; error?: string }>({ state: "idle" });
  const [chainFilter, setChainFilter] = useState<"all" | number>("all");
  const [receiveChain, setReceiveChain] = useState<number>(8453);
  const [receiveCopied, setReceiveCopied] = useState(false);
  const [receiveQr, setReceiveQr] = useState(false);
  const priceFeed = useTokenPrices();
  const generation = useRef(0);
  const previousAccount = useRef<string | null>(account);

  useEffect(() => {
    if (previousAccount.current !== account) {
      previousAccount.current = account;
      generation.current += 1;
      queueMicrotask(() => {
        setHoldings({});
        setBitcoin({ state: "idle" });
        setCopied(false);
        setReceiveCopied(false);
        setShowQr(false);
        setReceiveQr(false);
        setChainFilter("all");
        setReceiveChain(8453);
      });
    }
  }, [account]);

  const loadAll = useCallback(async () => {
    if (!account) {
      setHoldings({});
      return;
    }
    const current = generation.current;
    setRefreshing(true);
    setHoldings((prev) => {
      const next: Record<number, Loaded> = { ...prev };
      for (const chain of EVM_CHAINS) next[chain.chainId] = { state: "loading" };
      return next;
    });
    await Promise.all(EVM_CHAINS.map(async (chain) => {
      try {
        const data = await readChainHoldings(account, chain.chainId);
        if (generation.current !== current) return;
        setHoldings((prev) => ({ ...prev, [chain.chainId]: { state: "ready", data } }));
      } catch (cause) {
        if (generation.current !== current) return;
        setHoldings((prev) => ({
          ...prev,
          [chain.chainId]: { state: "failed", error: cause instanceof Error ? cause.message : "Could not read " + chain.name + " balances." },
        }));
      }
    }));
    if (generation.current === current) setRefreshing(false);
  }, [account]);

  useEffect(() => {
    queueMicrotask(() => void loadAll());
  }, [loadAll]);

  const loadBitcoin = useCallback(async () => {
    if (!bitcoinAddress) {
      setBitcoin({ state: "idle" });
      return;
    }
    const current = generation.current;
    setBitcoin({ state: "loading" });
    try {
      const stats = await readBitcoinBalance(bitcoinAddress);
      if (generation.current !== current) return;
      setBitcoin({ state: "ready", stats });
    } catch (cause) {
      if (generation.current !== current) return;
      setBitcoin({ state: "failed", error: cause instanceof Error ? cause.message : "Could not read the Bitcoin balance." });
    }
  }, [bitcoinAddress]);

  useEffect(() => {
    queueMicrotask(() => void loadBitcoin());
  }, [loadBitcoin]);

  async function copyText(value: string, onCopied: (ok: boolean) => void) {
    try {
      await navigator.clipboard.writeText(value);
      onCopied(true);
      window.setTimeout(() => onCopied(false), 2000);
    } catch {
      onCopied(false);
      setCopyFailed(true);
    }
  }

  const basePrice = priceFor(priceFeed, NATIVE_ETH);
  const currentChainName = chainId === null ? "network unknown" : chainNameForId(chainId);
  const currentChainKey = chainId === null ? null : chainKeyForId(chainId);

  let knownTotalUsd = 0;
  let hasPriced = false;
  let hasUnpriced = false;
  if (account) {
    for (const chain of EVM_CHAINS) {
      const loaded = holdings[chain.chainId];
      if (loaded?.state !== "ready") continue;
      for (const { token, raw } of loaded.data.tokens) {
        if (raw === null || raw <= 0n) continue;
        if (chain.chainId === 8453) {
          const units = Number(formatUnits(raw, token.decimals));
          const price = priceFor(priceFeed, token.address);
          const usd = usdValue(units, price) ?? (token.address === "0x0000000000000000000000000000000000000000" ? usdValue(units, basePrice) : null);
          if (usd !== null) {
            knownTotalUsd += usd;
            hasPriced = true;
          } else {
            hasUnpriced = true;
          }
        } else {
          hasUnpriced = true;
        }
      }
    }
    if (bitcoin.state === "ready" && bitcoin.stats && bitcoin.stats.balanceSats > 0n) hasUnpriced = true;
  }

  const sendAssets: WalletSendAsset[] = [];
  if (account) {
    for (const chain of EVM_CHAINS) {
      const loaded = holdings[chain.chainId];
      if (loaded?.state !== "ready") continue;
      for (const { token, raw } of loaded.data.tokens) {
        if (raw === null || raw <= 0n) continue;
        sendAssets.push({
          key: chain.chainId + ":" + token.address,
          chainId: chain.chainId,
          address: token.address,
          symbol: token.symbol,
          name: token.name,
          decimals: token.decimals,
          logo: token.logo,
          balance: tokenAmount(raw, token.decimals),
        });
      }
    }
    if (isEmbeddedWallet && bitcoinAddress) {
      sendAssets.push({
        key: "bitcoin:btc",
        chainId: BITCOIN_CHAIN_ID,
        address: BITCOIN_TOKEN_ADDRESS,
        symbol: "BTC",
        name: "Bitcoin",
        decimals: 8,
        logo: BITCOIN_LOGO,
        balance: bitcoin.state === "ready" && bitcoin.stats ? formatBtc(bitcoin.stats.balanceSats) : "—",
      });
    }
  }

  const visibleChains = EVM_CHAINS.filter((chain) => chainFilter === "all" || chainFilter === chain.chainId);
  const showBitcoinGroup = chainFilter === "all" || chainFilter === BITCOIN_CHAIN_ID;
  const receiveIsBitcoin = receiveChain === BITCOIN_CHAIN_ID;
  const receiveAddress = receiveIsBitcoin ? bitcoinAddress : account;
  const receiveLabel = receiveIsBitcoin ? "Bitcoin" : chainNameForId(receiveChain);

  return (
    <main className="max-w-[620px]">
      <p className="text-[11px] uppercase tracking-[.28em] text-faint">Portfolio</p>
      <h1 className="mt-2 text-[24px] font-semibold text-paper">EVM Wallet</h1>
      <p className="mt-1.5 text-[12px] leading-6 text-mute">
        One wallet for every supported EVM chain and Bitcoin. BTC is one asset of this wallet.
      </p>

      <section aria-label="EVM Wallet" className="card mt-6 rounded-2xl p-5 sm:p-6">
        {account ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] text-faint">{activeName || "EVM Wallet"}</p>
                <p className="num mt-1.5 break-all text-[13.5px] text-paper">{account}</p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-[11px] text-body">
                {currentChainKey ? <ChainIcon chain={currentChainKey} size={14} /> : null}
                Connected · {currentChainName}
              </span>
            </div>
            <p className="mt-3 text-[12px] leading-6 text-mute">
              One wallet, one EVM address that works on every supported chain — same wallet, same address, no bridge
              needed to hold tokens on any of them — and Bitcoin held at the wallet&apos;s Bitcoin address. Your
              wallet is currently on {currentChainName}; trading switches networks for the chain you pay from.
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void loadAll()}
                disabled={refreshing}
                className="btn-secondary disabled:opacity-60"
              >
                <RefreshCw size={13} aria-hidden="true" className={refreshing ? "animate-spin" : undefined} />
                Refresh balances
              </button>
              <button type="button" onClick={() => void copyText(account, setCopied)} className="btn-secondary">
                {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                {copied ? "Copied" : "Copy address"}
              </button>
              <button
                type="button"
                onClick={() => setShowQr((value) => !value)}
                aria-expanded={showQr}
                aria-controls="wallet-address-qr"
                className="btn-secondary"
              >
                <QrCode size={13} aria-hidden="true" /> {showQr ? "Hide QR" : "Show QR"}
              </button>
              <a
                className="btn-secondary"
                href={explorerAddressUrl(chainId ?? 8453, account)}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={13} aria-hidden="true" /> {currentChainName} explorer
              </a>
            </div>
            {showQr ? (
              <div id="wallet-address-qr" className="mt-4 border-t border-line pt-4">
                <AddressQr value={account} label="Scan to send on any supported EVM chain" />
              </div>
            ) : null}
            {copyFailed ? (
              <p role="alert" className="mt-2 text-[11px] leading-5 text-gold">
                Copy is unavailable in this browser. Select the address above to copy it manually.
              </p>
            ) : null}
            {walletError ? (
              <p role="alert" className="mt-2 text-[12px] leading-5 text-gold">{walletError}</p>
            ) : null}
          </>
        ) : (
          <>
            <h2 className="text-[16px] font-semibold text-paper">Log in or sign up</h2>
            <p className="mt-1.5 text-[12.5px] leading-6 text-mute">
              Continue with email, Google or a passkey and an EVM Wallet is created for you — one wallet holding every
              supported EVM-chain token plus Bitcoin, synced across devices. Or connect a wallet app.
            </p>
            <WalletButtons className="mt-4" />
          </>
        )}
      </section>

      {account ? (
        <section aria-label="Balances" className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[16px] font-semibold text-paper">Balances</h2>
            <LiveIndicator feed={priceFeed} />
          </div>
          <p className="mt-1.5 text-[12px] leading-6 text-mute">
            One list for the whole EVM Wallet: every supported EVM chain plus Bitcoin. Each chain reads its own
            native balance and the verified tokens we track on it; a failed read shows as unknown (—), never as zero.
          </p>

          <div className="mt-4 flex flex-wrap items-end justify-between gap-3 rounded-2xl border border-line bg-surface p-5">
            <div>
              <p className="text-[11px] uppercase tracking-[.18em] text-faint">Total value</p>
              <p className="num mt-1.5 text-[24px] font-semibold text-paper">
                {hasPriced ? "≈ " + formatTokenPrice(knownTotalUsd) : "—"}
              </p>
              <p className="mt-1 text-[11px] leading-5 text-mute">
                {hasUnpriced
                  ? "Priced assets only — some held assets on other chains or Bitcoin have no price feed yet."
                  : hasPriced
                    ? "All held assets are priced."
                    : "No priced holdings yet."}
              </p>
            </div>
            <label className="grid gap-1 text-[11px] text-mute">
              Chain
              <select
                value={String(chainFilter)}
                onChange={(event) => setChainFilter(event.target.value === "all" ? "all" : Number(event.target.value))}
                className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper"
              >
                <option value="all">All chains</option>
                <option value={String(BITCOIN_CHAIN_ID)}>Bitcoin</option>
                {EVM_CHAINS.map((chain) => (
                  <option key={chain.chainId} value={String(chain.chainId)}>{chain.name}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="mt-4 grid gap-4">
            {visibleChains.map((chain) => {
              const loaded = holdings[chain.chainId];
              const key = chain.key;
              const ready = loaded?.state === "ready" ? loaded.data : null;
              const nativeAddress = chain.nativeTokenAddress.toLowerCase();
              const nativeRow = ready?.tokens.find((row) => row.token.address.toLowerCase() === nativeAddress);
              const nativeFormatted = nativeRow?.raw != null ? formatUnits(nativeRow.raw, chain.nativeDecimals) : null;
              const nativeUsd = chain.chainId === 8453 && nativeFormatted !== null
                ? usdValue(Number(nativeFormatted), basePrice)
                : null;
              const tokenRows = (ready?.tokens ?? []).filter(
                (row) => row.token.address.toLowerCase() !== nativeAddress && row.raw !== null && row.raw > 0n,
              );
              return (
                <section key={chain.chainId} aria-label={chain.name + " balances"} className="rounded-2xl border border-line bg-surface p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-[14px] font-semibold text-paper">
                      <ChainIcon chain={key} size={20} /> {chain.name}
                    </p>
                    <a
                      href={explorerAddressUrl(chain.chainId, account)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-11 items-center gap-1 text-[11px] text-mute underline underline-offset-4 hover:text-paper"
                    >
                      Explorer <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  </div>
                  {loaded?.state === "loading" || !loaded ? (
                    <p role="status" className="mt-2 flex items-center gap-2 text-[12px] text-mute">
                      <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Reading {chain.name} balances…
                    </p>
                  ) : loaded.state === "failed" ? (
                    <p role="alert" className="mt-2 text-[12px] leading-5 text-gold">{loaded.error}</p>
                  ) : (
                    <>
                      <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                        <TokenIcon symbol={chain.nativeSymbol} size={26} chain={key} logoUrl={chain.logo} />
                        <span className="num text-[20px] font-semibold text-paper">
                          {nativeRow?.raw != null ? tokenAmount(nativeRow.raw, chain.nativeDecimals) : "—"} {chain.nativeSymbol}
                        </span>
                        {chain.nativeSymbol === "ETH" ? (
                          <span className="text-[11px] text-mute">
                            1 ETH = <LivePrice price={basePrice} />
                          </span>
                        ) : null}
                        {nativeUsd !== null ? (
                          <span className="num text-[11px] text-mute">≈ {formatTokenPrice(nativeUsd)}</span>
                        ) : null}
                      </div>
                      {ready?.error ? <p role="alert" className="mt-2 text-[11px] leading-5 text-gold">{ready.error}</p> : null}
                      {tokenRows.length ? (
                        <ul className="mt-3 divide-y divide-line">
                          {tokenRows.map(({ token, raw }) => {
                            const value = raw as bigint;
                            const baseToken = chain.chainId === 8453 ? tokenBySlug(token.symbol) : undefined;
                            const hasPage = Boolean(baseToken && baseToken.address.toLowerCase() === token.address.toLowerCase());
                            const usd = chain.chainId === 8453
                              ? usdValue(Number(formatUnits(value, token.decimals)), priceFor(priceFeed, token.address))
                              : null;
                            return (
                              <li key={token.address} className="flex items-center justify-between gap-3 py-2.5">
                                <span className="flex min-w-0 items-center gap-2.5 text-[13px] text-paper">
                                  <TokenIcon symbol={token.symbol} address={token.address} size={34} chain={key} logoUrl={token.logo} />
                                  {hasPage && baseToken ? (
                                    <Link href={tokenPagePath(baseToken)} className="shrink-0 underline underline-offset-4" aria-label={token.symbol + " price and data"}>{token.symbol}</Link>
                                  ) : <span className="shrink-0">{token.symbol}</span>}
                                  <span title={token.name} className="min-w-0 break-words text-[11px] text-mute">{token.name}</span>
                                </span>
                                <span className="shrink-0 text-right">
                                  <span className="num block text-[13px] text-body" title={formatUnits(value, token.decimals) + " " + token.symbol + " (exact)"}>
                                    {tokenAmount(value, token.decimals)} {token.symbol}
                                  </span>
                                  {usd !== null ? <span className="num block text-[11px] text-mute">≈ {formatTokenPrice(usd)}</span> : null}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <p className="mt-3 text-[12px] text-mute">
                          No tracked {chain.short} tokens held. <Link href="/trade/" className="text-paper underline underline-offset-4">Trade on {chain.short}</Link>
                        </p>
                      )}
                    </>
                  )}
                </section>
              );
            })}

            {showBitcoinGroup ? (
              <section aria-label="Bitcoin balances" className="rounded-2xl border border-line bg-surface p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-2 text-[14px] font-semibold text-paper">
                    <ChainIcon chain="bitcoin" size={20} /> Bitcoin
                  </p>
                  {bitcoinAddress ? (
                    <a href={BITCOIN_EXPLORER + "/address/" + bitcoinAddress} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-[11px] text-mute underline underline-offset-4 hover:text-paper">
                      Explorer <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  ) : null}
                </div>
                {bitcoinAddress ? (
                  <>
                    <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <TokenIcon symbol="BTC" address={BITCOIN_TOKEN_ADDRESS} size={26} chain="bitcoin" logoUrl={BITCOIN_LOGO} />
                      <span className="num text-[20px] font-semibold text-paper">
                        {bitcoin.state === "ready" && bitcoin.stats
                          ? formatBtc(bitcoin.stats.balanceSats) + " BTC"
                          : bitcoin.state === "loading" ? "… BTC" : "— BTC"}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-5 text-mute">
                      {bitcoin.state === "ready" && bitcoin.stats
                        ? "Confirmed balance · " + bitcoin.stats.txCount + " transaction" + (bitcoin.stats.txCount === 1 ? "" : "s") + " · read from mempool.space"
                        : bitcoin.state === "failed"
                          ? (bitcoin.error || "Could not read the Bitcoin balance right now.")
                          : "Reading confirmed balance from mempool.space…"}
                    </p>
                    <p className="num mt-3 break-all text-[12px] text-paper">{bitcoinAddress}</p>
                    <button type="button" onClick={() => { setReceiveChain(BITCOIN_CHAIN_ID); setReceiveQr(true); }} className="btn-secondary mt-3 inline-flex min-h-11 items-center gap-1.5 text-[12px]">
                      <QrCode size={13} aria-hidden="true" /> Receive BTC
                    </button>
                  </>
                ) : bitcoinUnavailable ? (
                  <p role="status" className="mt-2 text-[12px] leading-6 text-body">
                    Bitcoin is unavailable right now: the sign-in project does not have Bitcoin extended-chain wallets
                    enabled for this account. Your EVM assets are unaffected. Reloading the page retries.
                  </p>
                ) : isEmbeddedWallet ? (
                  <p className="mt-2 text-[12px] leading-6 text-mute">
                    Bitcoin is created automatically with your EVM Wallet. If it does not appear after a moment, reload
                    the page — your EVM assets are unaffected.
                  </p>
                ) : (
                  <p className="mt-2 text-[12px] leading-6 text-mute">
                    Bitcoin is part of the email, Google or passkey EVM Wallet. An external wallet app keeps custody on
                    its own chain; you can still buy BTC to a Bitcoin address from the trade page.
                  </p>
                )}
              </section>
            ) : null}
          </div>
        </section>
      ) : null}

      {account ? (
        <section aria-label="Receive" className="mt-8 rounded-2xl border border-line bg-surface p-5">
          <h2 className="text-[16px] font-semibold text-paper">Receive</h2>
          <p className="mt-1.5 text-[12px] leading-6 text-mute">
            Pick a network. Every EVM chain uses the same wallet address; Bitcoin uses the wallet&apos;s Bitcoin address.
          </p>
          <label className="mt-3 grid max-w-[480px] gap-1 text-[11px] text-mute">
            Network
            <select
              value={String(receiveChain)}
              onChange={(event) => { setReceiveChain(Number(event.target.value)); setReceiveCopied(false); }}
              className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper"
            >
              <option value={String(BITCOIN_CHAIN_ID)}>Bitcoin</option>
              {EVM_CHAINS.map((chain) => (
                <option key={chain.chainId} value={String(chain.chainId)}>{chain.name}</option>
              ))}
            </select>
          </label>
          {receiveIsBitcoin && !receiveAddress ? (
            <p role="status" className="mt-3 text-[12px] leading-6 text-body">
              {bitcoinUnavailable
                ? "Bitcoin is unavailable right now: the sign-in project does not have Bitcoin extended-chain wallets enabled for this account. Your EVM assets are unaffected."
                : isEmbeddedWallet
                  ? "The wallet's Bitcoin address is still being created. Reload the page if it does not appear."
                  : "Bitcoin is part of the email, Google or passkey EVM Wallet. An external wallet app keeps custody on its own chain."}
            </p>
          ) : receiveAddress ? (
            <>
              <p className="num mt-3 break-all rounded-xl border border-line bg-ink p-4 text-[13px] text-paper">{receiveAddress}</p>
              <p className="mt-2 text-[11px] leading-5 text-mute">
                {receiveIsBitcoin
                  ? "Send only Bitcoin to this address."
                  : "Same address on every supported EVM chain — send only " + receiveLabel + " network assets to it."}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => void copyText(receiveAddress, setReceiveCopied)} className="btn-secondary">
                  {receiveCopied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                  {receiveCopied ? "Copied" : receiveIsBitcoin ? "Copy BTC address" : "Copy address"}
                </button>
                <button type="button" onClick={() => setReceiveQr((value) => !value)} aria-expanded={receiveQr} className="btn-secondary">
                  <QrCode size={13} aria-hidden="true" /> {receiveQr ? "Hide QR" : "Show QR"}
                </button>
                <a
                  className="btn-secondary"
                  href={explorerAddressUrl(receiveChain, receiveAddress)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink size={13} aria-hidden="true" /> {receiveLabel} explorer
                </a>
              </div>
              {receiveQr ? (
                <div className="mt-4 border-t border-line pt-4">
                  <AddressQr value={receiveAddress} label={receiveIsBitcoin ? "Scan to send Bitcoin" : "Scan to send on " + receiveLabel} />
                </div>
              ) : null}
            </>
          ) : null}
        </section>
      ) : null}

      {account ? (
        <section aria-label="Send" className="mt-8 rounded-2xl border border-line bg-surface p-5">
          <h2 className="text-[16px] font-semibold text-paper">Send</h2>
          <p className="mt-1.5 text-[12px] leading-6 text-mute">
            Send any asset in your EVM Wallet — an EVM token on any supported chain or Bitcoin.
          </p>
          <WalletSend assets={sendAssets} onSent={() => { void loadAll(); void loadBitcoin(); }} />
        </section>
      ) : null}

      {account ? (
        <section aria-label="Trade" className="mt-8 rounded-2xl border border-line bg-surface p-5">
          <h2 className="text-[16px] font-semibold text-paper">Trade</h2>
          <p className="mt-1.5 text-[12px] leading-6 text-mute">
            Swap and trade every token in your EVM Wallet across chains — BTC is just another token you can pay with or
            receive into.
          </p>
          <Link href="/trade/" className="btn-secondary mt-3 inline-flex min-h-11 items-center">Open token market</Link>
        </section>
      ) : null}

      {account && isEmbeddedWallet ? (
        <section aria-label="EVM Wallet recovery" className="mt-8 rounded-2xl border border-line bg-surface p-5">
          <WalletRecovery />
        </section>
      ) : null}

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
