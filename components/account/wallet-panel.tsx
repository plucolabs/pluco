"use client";

/**
 * Wallet panel: unlock the wallet stored on this device, see balances, receive, send and swap.
 */

import { useEffect, useState } from "react";
import { formatEther, formatUnits, parseUnits } from "ethers";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Wallet,
  X,
} from "lucide-react";
import {
  decryptWallet,
  loadWallet,
  walletFrom,
} from "@/lib/wallet/embedded-wallet";
import { lockEmbedded, unlockEmbedded } from "@/lib/wallet/embedded-provider";
import {
  readEthBalance,
  readNfts,
  readToken,
  sendEth,
  sendNft,
  sendToken,
  type NftHolding,
  type TokenBalance,
} from "@/lib/wallet/assets";
import { quoteBest, swap, WETH_BASE, type Quote } from "@/lib/wallet/swap";
import { readEthUsd, tokenUsdValue } from "@/lib/wallet/portfolio";
import { TokenIcon } from "@/components/ui/token-icon";
import { PortfolioChart } from "@/components/ui/portfolio-chart";
import { loadHistory, recordValue, type ValuePoint } from "@/lib/wallet/history";

const TRADING_ENABLED = process.env.NEXT_PUBLIC_TRADING_ENABLED !== "false";
const TOKENS_KEY = "pluco.wallet.tokens.v1";
const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;

type Holding = TokenBalance & { usd: number | null };

function friendlyError(cause: unknown, fallback: string): string {
  const code = (cause as { code?: number } | null)?.code;
  if (code === 4001) return "Request rejected in the wallet.";
  const message = cause instanceof Error ? cause.message : "";
  if (/insufficient funds/i.test(message)) return "Insufficient balance for this transfer plus Base gas.";
  if (/greater than zero|valid recipient|valid token|amount/i.test(message) && message.length < 140) return message;
  return fallback;
}

function savedTokenAddresses(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(TOKENS_KEY) || "[]") as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string" && ADDRESS_PATTERN.test(value))
      : [];
  } catch {
    return [];
  }
}

function saveTokenAddresses(addresses: string[]) {
  try {
    window.localStorage.setItem(TOKENS_KEY, JSON.stringify(addresses));
  } catch {
    // The token still shows for this session when storage is unavailable.
  }
}

export function WalletPanel() {
  const [passphrase, setPassphrase] = useState("");
  const [exists, setExists] = useState<boolean | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [eth, setEth] = useState<string>("—");
  const [ethUsd, setEthUsd] = useState<number>(0);
  const [tokens, setTokens] = useState<Holding[]>([]);
  const [tokenAddress, setTokenAddress] = useState("");
  const [sendTo, setSendTo] = useState("");
  const [sendAmount, setSendAmount] = useState("");
  const [swapTokenOut, setSwapTokenOut] = useState("");
  const [swapAmount, setSwapAmount] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteToken, setQuoteToken] = useState<{ symbol: string; decimals: number } | null>(null);
  const [tab, setTab] = useState<"holdings" | "activity">("holdings");
  const [pane, setPane] = useState<"receive" | "send" | "swap">("receive");
  const [copied, setCopied] = useState(false);
  const [history, setHistory] = useState<ValuePoint[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Seed reveal: plaintext lives only in this state, only after explicit
  // confirmation, and is cleared on hide/lock. Never logged or stored.
  const [seedConfirmed, setSeedConfirmed] = useState(false);
  const [revealedSeed, setRevealedSeed] = useState<string | null>(null);
  const [seedCopied, setSeedCopied] = useState(false);
  // NFT transfer (legacy recovery: move an ERC-721 out of this wallet).
  const [nftCollection, setNftCollection] = useState("");
  const [nftHolding, setNftHolding] = useState<NftHolding | null>(null);
  const [nftTokenId, setNftTokenId] = useState("");
  const [nftTo, setNftTo] = useState("");
  const [nftConfirmed, setNftConfirmed] = useState(false);
  const [sendConfirmed, setSendConfirmed] = useState(false);

  // Wallet existence lives in localStorage, so it is read after mount:
  // reading it during render would mismatch the server-rendered page.
  useEffect(() => {
    function sync() {
      const stored = loadWallet();
      setExists(Boolean(stored));
      if (!stored) {
        setAddress(null);
        setPassphrase("");
        setRevealedSeed(null);
        setSeedConfirmed(false);
      }
    }
    sync();
    window.addEventListener("pluco-wallet-changed", sync);
    return () => window.removeEventListener("pluco-wallet-changed", sync);
  }, []);

  async function unlocked() {
    const stored = loadWallet();
    if (!stored) throw new Error("No wallet on this device.");
    return walletFrom(stored, passphrase);
  }

  async function refreshBalances(owner: string) {
    const balance = formatEther(await readEthBalance(owner));
    setEth(balance);
    const rate = await readEthUsd();
    setEthUsd(rate);
    setHistory(recordValue(Number(balance) * rate));
    const saved = savedTokenAddresses();
    if (saved.length) {
      const rows = await Promise.all(saved.map(async (tokenAddr) => {
        try {
          const token = await readToken(tokenAddr, owner);
          return { ...token, usd: await tokenUsdValue(token, rate) } satisfies Holding;
        } catch {
          return null;
        }
      }));
      setTokens(rows.filter((row): row is Holding => row !== null));
    }
  }

  async function unlock() {
    if (!passphrase) {
      setError("Enter your passphrase to unlock this wallet.");
      return;
    }
    setBusy(true);
    setError(null);
    let owner: string;
    try {
      const wallet = await unlocked();
      owner = await wallet.getAddress();
      await unlockEmbedded(passphrase);
    } catch {
      setError("Wrong passphrase, or no wallet on this device.");
      setBusy(false);
      return;
    }
    setAddress(owner);
    setStatus(null);
    try {
      await refreshBalances(owner);
    } catch {
      setError("Wallet unlocked, but balances could not be read from Base. Use Refresh to retry.");
    } finally {
      setBusy(false);
    }
  }

  function lock() {
    lockEmbedded();
    setAddress(null);
    setPassphrase("");
    setRevealedSeed(null);
    setSeedConfirmed(false);
    setSeedCopied(false);
    setNftHolding(null);
    setNftConfirmed(false);
    setTokens([]);
    setQuote(null); setQuoteToken(null);
    setStatus(null);
    setTxHash(null);
    setError(null);
  }

  async function addToken() {
    if (!address) return;
    const target = tokenAddress.trim();
    if (!ADDRESS_PATTERN.test(target)) {
      setError("Enter a token contract address (0x followed by 40 hex characters).");
      return;
    }
    if (tokens.some((token) => token.address.toLowerCase() === target.toLowerCase())) {
      setError("That token is already in your balances.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const token = await readToken(target, address);
      const value = await tokenUsdValue(token, ethUsd);
      const next = [...tokens, { ...token, usd: value }];
      setTokens(next);
      saveTokenAddresses(next.map((row) => row.address));
      setTokenAddress("");
    } catch {
      setError("That address did not answer as an ERC-20 token on Base.");
    } finally {
      setBusy(false);
    }
  }

  function removeToken(token: Holding) {
    const next = tokens.filter((row) => row.address.toLowerCase() !== token.address.toLowerCase());
    setTokens(next);
    saveTokenAddresses(next.map((row) => row.address));
  }

  function validateSend(): boolean {
    if (!ADDRESS_PATTERN.test(sendTo.trim())) {
      setError("Enter a valid recipient address (0x followed by 40 hex characters).");
      return false;
    }
    if (address && sendTo.trim().toLowerCase() === address.toLowerCase()) {
      setError("That recipient is this same legacy wallet. Enter the destination wallet instead.");
      return false;
    }
    if (!sendConfirmed) {
      setError("Confirm the amount and recipient below before sending — transfers cannot be undone.");
      return false;
    }
    try {
      if (parseUnits(sendAmount.trim(), 18) <= BigInt(0)) throw new Error("zero");
    } catch {
      setError("Enter an amount greater than zero.");
      return false;
    }
    return true;
  }

  async function send() {
    if (!validateSend()) return;
    if (eth !== "—" && Number(sendAmount) > Number(eth)) {
      setError("Amount exceeds your ETH balance (" + eth + " ETH) before gas.");
      return;
    }
    setBusy(true);
    setError(null);
    setTxHash(null);
    try {
      const wallet = await unlocked();
      const tx = await sendEth(wallet, sendTo.trim(), sendAmount.trim());
      setTxHash(tx.hash);
      setStatus("ETH transfer submitted. It settles once Base confirms it.");
      setSendAmount(""); setSendConfirmed(false);
      if (address) setEth(formatEther(await readEthBalance(address)));
    } catch (cause) {
      setError(friendlyError(cause, "The transfer did not go through. Nothing was sent if the wallet rejected it; check BaseScan before retrying."));
    } finally {
      setBusy(false);
    }
  }

  async function sendTokenAmount(token: Holding) {
    if (!validateSend()) return;
    setBusy(true);
    setError(null);
    setTxHash(null);
    try {
      const wallet = await unlocked();
      const tx = await sendToken(wallet, token.address, sendTo.trim(), sendAmount.trim(), token.decimals);
      setTxHash(tx.hash);
      setStatus(token.symbol + " transfer submitted. It settles once Base confirms it.");
      setSendAmount(""); setSendConfirmed(false);
    } catch (cause) {
      setError(friendlyError(cause, "The token transfer did not go through. Check BaseScan before retrying."));
    } finally {
      setBusy(false);
    }
  }

  async function getQuote() {
    if (!TRADING_ENABLED) {
      setError("Token trading is paused until connected-wallet approval, swap and receipt verification is complete.");
      return;
    }
    if (!ADDRESS_PATTERN.test(swapTokenOut.trim())) {
      setError("Enter the token contract you want to buy (0x followed by 40 hex characters).");
      return;
    }
    let amountIn: bigint;
    try {
      amountIn = parseUnits(swapAmount.trim(), 18);
      if (amountIn <= BigInt(0)) throw new Error("zero");
    } catch {
      setError("Enter an ETH amount greater than zero.");
      return;
    }
    setBusy(true);
    setError(null);
    setQuote(null); setQuoteToken(null);
    try {
      const best = await quoteBest(WETH_BASE, swapTokenOut.trim(), amountIn);
      if (!best) {
        setError("No pool for that pair on Base.");
        return;
      }
      setQuote(best);
      try {
        const meta = address ? await readToken(swapTokenOut.trim(), address) : null;
        setQuoteToken(meta ? { symbol: meta.symbol, decimals: meta.decimals } : null);
      } catch { setQuoteToken(null); }
    } catch {
      setError("Could not read a quote from Base. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  async function doSwap() {
    if (!TRADING_ENABLED) {
      setError("Token trading is paused until connected-wallet approval, swap and receipt verification is complete.");
      return;
    }
    if (!quote) {
      setError("Get a quote first, then swap at that quoted rate.");
      return;
    }
    setBusy(true);
    setError(null);
    setTxHash(null);
    try {
      const wallet = await unlocked();
      const tx = await swap(wallet, quote);
      setTxHash(tx.hash);
      setStatus("Swap submitted. It settles once Base confirms it.");
      setQuote(null); setQuoteToken(null);
      setSwapAmount("");
    } catch (cause) {
      setError(friendlyError(cause, "The swap did not go through. Get a fresh quote before retrying."));
    } finally {
      setBusy(false);
    }
  }

  async function revealSeed() {
    if (!seedConfirmed) {
      setError("Confirm you understand the risk before revealing the seed phrase.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const stored = loadWallet();
      if (!stored) throw new Error("No wallet on this device.");
      const phrase = await decryptWallet(stored, passphrase);
      // Verify the decrypted phrase really is this wallet before showing it.
      const check = await walletFrom(stored, passphrase);
      if ((await check.getAddress()).toLowerCase() !== stored.address.toLowerCase()) {
        throw new Error("Seed phrase does not match this wallet.");
      }
      setRevealedSeed(phrase);
      setSeedCopied(false);
    } catch {
      setRevealedSeed(null);
      setError("Could not reveal the seed phrase. Unlock the wallet again and retry.");
    } finally {
      setBusy(false);
    }
  }

  function hideSeed() {
    setRevealedSeed(null);
    setSeedConfirmed(false);
    setSeedCopied(false);
  }

  async function copySeed() {
    if (!revealedSeed) return;
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(revealedSeed);
      setSeedCopied(true);
    } catch {
      setSeedCopied(false);
      setError("Copy is unavailable in this browser. Write the words down instead.");
    }
  }

  async function checkNfts() {
    if (!address) return;
    if (!ADDRESS_PATTERN.test(nftCollection.trim())) {
      setError("Enter the NFT collection contract address (0x followed by 40 hex characters).");
      return;
    }
    setBusy(true);
    setError(null);
    setNftHolding(null);
    try {
      const holding = await readNfts(nftCollection.trim(), address);
      setNftHolding(holding);
      if (holding.tokenIds?.length) setNftTokenId(holding.tokenIds[0]);
      if (holding.count === 0) {
        setError("This wallet holds no NFTs from that collection on Base.");
      }
    } catch {
      setError("That address did not answer as an ERC-721 collection on Base.");
    } finally {
      setBusy(false);
    }
  }

  async function transferNft() {
    if (!ADDRESS_PATTERN.test(nftCollection.trim())) {
      setError("Enter the NFT collection contract address (0x followed by 40 hex characters).");
      return;
    }
    if (!/^\d+$/.test(nftTokenId.trim())) {
      setError("Enter the token id to transfer (check the collection first, or type it).");
      return;
    }
    if (!ADDRESS_PATTERN.test(nftTo.trim())) {
      setError("Enter a valid recipient address (0x followed by 40 hex characters).");
      return;
    }
    if (address && nftTo.trim().toLowerCase() === address.toLowerCase()) {
      setError("That recipient is this same legacy wallet. Enter the destination wallet instead.");
      return;
    }
    if (!nftConfirmed) {
      setError("Confirm the transfer details before sending the NFT.");
      return;
    }
    setBusy(true);
    setError(null);
    setTxHash(null);
    try {
      const wallet = await unlocked();
      const tx = await sendNft(wallet, nftCollection.trim(), nftTo.trim(), nftTokenId.trim());
      setTxHash(tx.hash);
      setStatus("NFT transfer submitted. It settles once Base confirms it.");
      setNftConfirmed(false);
      setNftHolding(null);
    } catch (cause) {
      setError(friendlyError(cause, "The NFT transfer did not go through. Check BaseScan before retrying — the wallet may not own that token id, or it needs ETH for Base gas."));
    } finally {
      setBusy(false);
    }
  }

  async function copyAddress() {
    if (!address) return;
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setError(null);
    } catch {
      setCopied(false);
      setError("Copy is unavailable in this browser. Select the address to copy it manually.");
    }
  }

  if (exists === null) {
    return (
      <p className="flex items-center gap-2 text-[13px] text-body" role="status">
        <Loader2 size={13} className="animate-spin" aria-hidden="true" /> Checking this device for a wallet…
      </p>
    );
  }

  if (!exists) {
    return (
      <div className="rounded-2xl border border-dashed border-line-strong p-6 text-center">
        <span className="mx-auto grid h-11 w-11 place-items-center rounded-full border border-line bg-surface">
          <Wallet size={18} aria-hidden="true" />
        </span>
        <p className="mt-3 text-[13px] leading-6 text-body">
          No legacy device wallet on this device. Continue with email from Connect for a new wallet, or restore a legacy seed phrase below to recover funds.
        </p>
      </div>
    );
  }

  if (!address) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-6">
        <p className="eyebrow">Unlock</p>
        <h2 className="mt-3 flex items-center gap-2 text-[20px]"><KeyRound size={18} aria-hidden="true" /> Enter your passphrase</h2>
        <form
          className="mt-4 flex max-w-[420px] gap-2"
          onSubmit={(event) => { event.preventDefault(); void unlock(); }}
        >
          <label className="sr-only" htmlFor="wallet-passphrase">Wallet passphrase</label>
          <input
            id="wallet-passphrase"
            type="password"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
            placeholder="Passphrase"
            autoComplete="current-password"
            className="focus-ring min-w-0 flex-1 h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[13px] text-paper"
          />
          <button type="submit" disabled={busy} className="btn inline-flex items-center gap-2 text-[12px] disabled:opacity-50">
            {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <KeyRound size={13} aria-hidden="true" />} Unlock
          </button>
        </form>
        {error ? <p role="alert" className="mt-3 text-[12.5px] text-gold">{error}</p> : null}
      </div>
    );
  }

  const ethAmount = Number(eth);
  const totalKnown = eth !== "—" && ethUsd > 0;
  const totalPartial = !totalKnown || tokens.some((token) => token.usd === null && Number(token.formatted.replace(/,/g, "")) > 0);
  const totalUsd = (Number.isFinite(ethAmount) ? ethAmount * ethUsd : 0)
    + tokens.reduce((sum, token) => sum + (token.usd ?? 0), 0);
  const glass =
    "grid min-h-11 min-w-11 place-items-center rounded-2xl border border-white/10 px-2 py-1.5 text-paper " +
    "backdrop-blur-xl bg-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]";
  const q = query.trim().toLowerCase();
  const shownTokens = tokens.filter((token) =>
    !q || token.name.toLowerCase().includes(q) || token.symbol.toLowerCase().includes(q));
  const showEth = !q || "eth ethereum".includes(q);
  const paneButtons = [
    { key: "receive" as const, label: "Receive", icon: ArrowDownToLine },
    { key: "swap" as const, label: "Swap", icon: ArrowLeftRight },
    { key: "send" as const, label: "Send", icon: Send },
  ];

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[13px] text-mute">Legacy device wallet · recovery only</p>
          <p className="num mt-1 text-[32px] font-semibold leading-none text-paper">
            {totalKnown ? "$" + totalUsd.toLocaleString(undefined, { maximumFractionDigits: 2 }) + (totalPartial ? " (partial)" : "") : "$—"}
          </p>
          <p className="mt-2 break-all font-mono text-[11px] text-faint">{address}</p>
        </div>
        <div className="flex gap-2">
          {paneButtons.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              aria-label={label}
              aria-pressed={tab === "holdings" && pane === key}
              onClick={() => { setPane(key); setTab("holdings"); }}
              className={glass + (tab === "holdings" && pane === key ? " border-paper/50" : "")}
            >
              <span className="flex flex-col items-center gap-0.5"><Icon size={18} strokeWidth={1.6} aria-hidden="true" /><span className="text-[10px] leading-none">{label}</span></span>
            </button>
          ))}
          <button
            type="button"
            aria-label="Lock wallet"
            onClick={lock}
            className={glass}
          >
            <span className="flex flex-col items-center gap-0.5"><Lock size={18} strokeWidth={1.6} aria-hidden="true" /><span className="text-[10px] leading-none">Lock</span></span>
          </button>
        </div>
      </div>

      <PortfolioChart points={history.length ? history : loadHistory()} />

      <div className="flex items-center gap-4 border-b border-line text-[13px]" role="tablist" aria-label="Wallet sections">
        {([["holdings", "Holdings"], ["activity", "Activity"]] as const).map(([option, label]) => (
          <button
            key={option}
            type="button"
            role="tab"
            aria-selected={tab === option}
            onClick={() => setTab(option)}
            className={
              tab === option
                ? "-mb-px inline-flex min-h-11 items-center border-b-2 border-paper pb-2 text-paper"
                : "inline-flex min-h-11 items-center pb-2 text-mute"
            }
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError(null);
            void refreshBalances(address)
              .catch(() => setError("Balances could not be read from Base. Try again in a moment."))
              .finally(() => setBusy(false));
          }}
          className="ml-auto inline-flex min-h-11 items-center gap-1.5 pb-2 text-[12px] text-body hover:text-paper disabled:opacity-50"
        >
          <RefreshCw size={12} className={busy ? "animate-spin" : ""} aria-hidden="true" /> Refresh
        </button>
      </div>

      {tab === "holdings" ? (
        <div className="flex min-h-11 items-center gap-2 rounded-2xl border border-line bg-white/[0.04] px-3 py-1">
          <Search size={15} className="shrink-0 text-mute" aria-hidden="true" />
          <input
            data-bare
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search assets"
            aria-label="Search assets"
            className="w-full bg-transparent text-[13px] text-paper outline-none placeholder:text-mute"
          />
          {query ? (
            <button type="button" aria-label="Clear asset search" onClick={() => setQuery("")} className="touch-target grid h-8 w-8 shrink-0 place-items-center rounded-full text-mute hover:text-paper">
              <X size={14} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}

      {tab === "activity" ? (
        <section className="rounded-2xl border border-line bg-surface p-6">
          <p className="eyebrow">Activity</p>
          <p className="mt-2 text-[13px] leading-6 text-body">
            Transfers you send from this wallet in this session appear here with a BaseScan link.
            For the full history, open the address on BaseScan.
          </p>
          {status ? (
            <p role="status" className="mt-3 break-all text-[12.5px] text-body">
              {status}
              {txHash ? (
                <a href={"https://basescan.org/tx/" + txHash} target="_blank" rel="noreferrer" className="ml-2 inline-flex min-h-11 items-center gap-1 underline underline-offset-4">
                  View transaction <ExternalLink size={12} aria-hidden="true" />
                </a>
              ) : null}
            </p>
          ) : (
            <p className="mt-3 text-[12.5px] text-mute">No transfers sent from this wallet in this session yet.</p>
          )}
          <a
            href={"https://basescan.org/address/" + address}
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-[12.5px] text-paper underline underline-offset-4"
          >
            View full history on BaseScan <ExternalLink size={12} aria-hidden="true" />
          </a>
        </section>
      ) : pane === "receive" ? (
        <section className="rounded-2xl border border-line bg-surface p-6">
          <p className="eyebrow">Receive</p>
          <p className="mt-2 text-[12.5px] leading-5 text-body">
            This legacy wallet is not your marketplace signer: it cannot mint or buy, and funds sent here do
            not appear in your connected account. Only receive here to recover or withdraw — send ETH or
            tokens on Base to this address, then move them out below.
          </p>
          <p className="mt-2 break-all font-mono text-[13px] text-paper">{address}</p>
          <button
            type="button"
            onClick={() => void copyAddress()}
            aria-label="Copy wallet address"
            className="btn btn-secondary mt-3 inline-flex items-center gap-1.5 text-[12px]"
          >
            {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
            {copied ? "Copied" : "Copy address"}
          </button>
        </section>
      ) : null}

      <section className={tab === "activity" ? "hidden" : "rounded-2xl border border-line bg-surface p-6"}>
        <p className="eyebrow">Balances</p>
        {showEth ? (
          <p className="num mt-2 flex items-center gap-1.5 text-[12.5px] text-mute">
            <TokenIcon symbol="ETH" size={20} /> {eth} ETH · ETH $
            {ethUsd > 0 ? ethUsd.toLocaleString(undefined, { maximumFractionDigits: 2 }) : "—"}
          </p>
        ) : null}
        {shownTokens.length ? (
          <ul className="mt-3 grid gap-1.5">
            {shownTokens.map((token) => (
              <li key={token.address} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[13px] text-paper">
                <span className="flex min-w-0 items-center gap-2">
                  <TokenIcon symbol={token.symbol} address={token.address} size={36} chain="base" />
                  <span title={token.name} className="min-w-0 truncate">{token.name}</span>
                  <span className="text-mute">({token.symbol})</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="num">
                    {token.formatted}
                    {token.usd === null ? "" : ` · $${token.usd.toLocaleString(undefined, { maximumFractionDigits: 2 })}`}
                  </span>
                  <button
                    type="button"
                    aria-label={"Remove " + token.symbol + " from balances"}
                    onClick={() => removeToken(token)}
                    className="touch-target grid h-8 w-8 shrink-0 place-items-center rounded-full text-faint hover:text-paper"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {q && !showEth && shownTokens.length === 0 ? (
          <p className="mt-3 flex items-center gap-2 text-[12.5px] text-body">
            <Search size={13} aria-hidden="true" /> No assets match “{query.trim()}”.
            <button type="button" onClick={() => setQuery("")} className="inline-flex min-h-11 items-center underline underline-offset-4">Clear search</button>
          </p>
        ) : null}
        <form
          className="mt-4 flex max-w-[420px] gap-2"
          onSubmit={(event) => { event.preventDefault(); void addToken(); }}
        >
          <label className="sr-only" htmlFor="wallet-token-address">Token contract address</label>
          <input
            id="wallet-token-address"
            value={tokenAddress}
            onChange={(event) => setTokenAddress(event.target.value)}
            placeholder="Token contract address"
            spellCheck={false}
            className="focus-ring min-w-0 flex-1 h-11 rounded-lg border border-line bg-ink px-3 py-2 font-mono text-[12px] text-paper"
          />
          <button type="submit" disabled={busy} className="btn btn-secondary inline-flex items-center gap-1.5 text-[12px] disabled:opacity-50">
            <Plus size={13} aria-hidden="true" /> Add token
          </button>
        </form>
      </section>

      {tab === "holdings" ? (
        <section className="rounded-2xl border border-line bg-surface p-6" aria-label="Seed phrase export">
          <p className="eyebrow">Seed phrase</p>
          <p className="mt-2 flex max-w-[520px] items-start gap-2 text-[12.5px] leading-6 text-body">
            <ShieldAlert size={15} className="mt-1 shrink-0 text-gold" aria-hidden="true" />
            <span>
              Anyone with these words controls this wallet and can take everything in it.
              Never share them, never type them into a site someone sent you, and make sure
              nobody can see your screen. PLUCO will never ask for them.
            </span>
          </p>
          {revealedSeed ? (
            <>
              <ol className="mt-4 grid max-w-[520px] grid-cols-3 gap-2 sm:grid-cols-4" aria-label="Seed phrase words">
                {revealedSeed.split(" ").map((word, index) => (
                  <li key={index} className="rounded-lg border border-line bg-ink px-2 py-1.5 text-[12px] text-paper">
                    <span className="mr-1.5 text-faint">{index + 1}.</span>{word}
                  </li>
                ))}
              </ol>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={() => void copySeed()} className="btn btn-secondary inline-flex items-center gap-1.5 text-[12px]">
                  {seedCopied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                  {seedCopied ? "Copied" : "Copy seed phrase"}
                </button>
                <button type="button" onClick={hideSeed} className="btn inline-flex items-center gap-1.5 text-[12px]">
                  <Lock size={13} aria-hidden="true" /> Hide seed phrase
                </button>
              </div>
            </>
          ) : (
            <>
              <label className="mt-4 flex min-h-11 max-w-[520px] cursor-pointer items-start gap-2 py-2 text-[12.5px] leading-6 text-body">
                <input
                  type="checkbox"
                  checked={seedConfirmed}
                  onChange={(event) => setSeedConfirmed(event.target.checked)}
                  className="mt-1"
                />
                I understand anyone with these words controls this wallet, and I am somewhere private.
              </label>
              <button
                type="button"
                disabled={busy || !seedConfirmed}
                onClick={() => void revealSeed()}
                className="btn btn-secondary mt-3 inline-flex items-center gap-1.5 text-[12px] disabled:opacity-50"
              >
                {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <KeyRound size={13} aria-hidden="true" />}
                Reveal seed phrase
              </button>
            </>
          )}
        </section>
      ) : null}

      {tab === "holdings" && pane === "send" ? (
        <section className="rounded-2xl border border-line bg-surface p-6">
          <p className="eyebrow">Send</p>
          <form
            onSubmit={(event) => { event.preventDefault(); void send(); }}
          >
            <div className="mt-3 grid max-w-[420px] gap-2">
              <label className="grid gap-1 text-[12px] text-mute">
                Recipient address
                <input
                  value={sendTo}
                  onChange={(event) => { setSendTo(event.target.value); setSendConfirmed(false); }}
                  placeholder="0x…"
                  spellCheck={false}
                  required
                  className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 font-mono text-[12px] text-paper"
                />
              </label>
              <label className="grid gap-1 text-[12px] text-mute">
                Amount
                <input
                  value={sendAmount}
                  onChange={(event) => { setSendAmount(event.target.value); setSendConfirmed(false); }}
                  placeholder="0.01"
                  inputMode="decimal"
                  required
                  className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper"
                />
              </label>
            </div>
            {sendTo.trim() && sendAmount.trim() ? (
              <p role="status" className="mt-3 max-w-[420px] break-all rounded-lg border border-line bg-ink px-3 py-2 text-[12.5px] leading-6 text-body">
                You are sending <strong className="text-paper">{sendAmount.trim()}</strong> (ETH or the token you pick below) to{" "}
                <span className="font-mono text-paper">{sendTo.trim()}</span> on Base. This cannot be undone.
                {address && sendTo.trim().toLowerCase() === address.toLowerCase() ? <span className="block text-gold">Warning: that is this same legacy wallet.</span> : null}
              </p>
            ) : null}
            <label className="mt-2 flex min-h-11 max-w-[420px] cursor-pointer items-start gap-2 py-2 text-[12.5px] leading-6 text-body">
              <input type="checkbox" checked={sendConfirmed} onChange={(event) => setSendConfirmed(event.target.checked)} className="mt-1" />
              I checked the amount, token and full recipient address.
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="submit" disabled={busy || !sendConfirmed} className="btn inline-flex items-center gap-1.5 text-[12px] disabled:opacity-50">
                {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Send size={13} aria-hidden="true" />} Send ETH
              </button>
              {tokens.map((token) => (
                <button
                  key={token.address}
                  type="button"
                  onClick={() => void sendTokenAmount(token)}
                  disabled={busy || !sendConfirmed}
                  className="btn btn-secondary inline-flex items-center gap-1.5 text-[12px] disabled:opacity-50"
                >
                  <Send size={13} aria-hidden="true" /> Send {token.symbol}
                </button>
              ))}
            </div>
          </form>
          <div className="mt-6 border-t border-line pt-5">
            <p className="eyebrow">Send an NFT</p>
            <p className="mt-2 max-w-[480px] text-[12.5px] leading-6 text-body">
              Move an ERC-721 from this legacy wallet to your connected wallet or anywhere else.
              This wallet needs a little ETH on Base for gas.
            </p>
            <div className="mt-3 grid max-w-[420px] gap-2">
              <label className="grid gap-1 text-[12px] text-mute">
                Collection contract address
                <input
                  value={nftCollection}
                  onChange={(event) => { setNftCollection(event.target.value); setNftHolding(null); }}
                  placeholder="0x…"
                  spellCheck={false}
                  className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 font-mono text-[12px] text-paper"
                />
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() => void checkNfts()}
                className="btn btn-secondary inline-flex w-fit items-center gap-1.5 text-[12px] disabled:opacity-50"
              >
                {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Search size={13} aria-hidden="true" />}
                Check NFTs in this wallet
              </button>
              {nftHolding ? (
                <p role="status" className="text-[12.5px] leading-6 text-body">
                  {nftHolding.name} ({nftHolding.symbol}): {nftHolding.count} held
                  {nftHolding.tokenIds
                    ? nftHolding.tokenIds.length
                      ? " · token ids " + nftHolding.tokenIds.join(", ") + (nftHolding.count > nftHolding.tokenIds.length ? " (first " + nftHolding.tokenIds.length + " shown)" : "")
                      : ""
                    : " · this collection does not list token ids, so type the id below"}
                </p>
              ) : null}
              <label className="grid gap-1 text-[12px] text-mute">
                Token id
                <input
                  value={nftTokenId}
                  onChange={(event) => setNftTokenId(event.target.value)}
                  placeholder="e.g. 42"
                  inputMode="numeric"
                  spellCheck={false}
                  className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper"
                />
              </label>
              <label className="grid gap-1 text-[12px] text-mute">
                Recipient address
                <input
                  value={nftTo}
                  onChange={(event) => setNftTo(event.target.value)}
                  placeholder="0x…"
                  spellCheck={false}
                  className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 font-mono text-[12px] text-paper"
                />
              </label>
              <label className="flex min-h-11 cursor-pointer items-start gap-2 py-2 text-[12.5px] leading-6 text-body">
                <input
                  type="checkbox"
                  checked={nftConfirmed}
                  onChange={(event) => setNftConfirmed(event.target.checked)}
                  className="mt-1"
                />
                I checked the collection, token id and recipient. NFT transfers cannot be undone.
              </label>
            </div>
            <button
              type="button"
              disabled={busy || !nftConfirmed}
              onClick={() => void transferNft()}
              className="btn mt-3 inline-flex items-center gap-1.5 text-[12px] disabled:opacity-50"
            >
              {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Send size={13} aria-hidden="true" />}
              Transfer NFT
            </button>
          </div>
        </section>
      ) : null}

      {tab === "holdings" && pane === "swap" ? (
        <section className="rounded-2xl border border-line bg-surface p-6">
          <p className="eyebrow">Swap</p>
          {!TRADING_ENABLED ? (
            <p className="mt-2 text-[12.5px] leading-6 text-body">
              Token trading is paused. Swaps are hidden until connected-wallet approval, swap and receipt verification is complete.
            </p>
          ) : (
            <form onSubmit={(event) => { event.preventDefault(); void getQuote(); }}>
              <p className="mt-1 text-[12.5px] text-body">ETH to any token on Base through Uniswap V3.</p>
              <div className="mt-3 grid max-w-[420px] gap-2">
                <label className="grid gap-1 text-[12px] text-mute">
                  ETH amount
                  <input
                    value={swapAmount}
                    onChange={(event) => { setSwapAmount(event.target.value); setQuote(null); setQuoteToken(null); }}
                    placeholder="0.01"
                    inputMode="decimal"
                    required
                    className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper"
                  />
                </label>
                <label className="grid gap-1 text-[12px] text-mute">
                  Token to buy (contract address)
                  <input
                    value={swapTokenOut}
                    onChange={(event) => { setSwapTokenOut(event.target.value); setQuote(null); setQuoteToken(null); }}
                    placeholder="0x…"
                    spellCheck={false}
                    required
                    className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 font-mono text-[12px] text-paper"
                  />
                </label>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button type="submit" disabled={busy} className="btn btn-secondary inline-flex items-center gap-1.5 text-[12px] disabled:opacity-50">
                  {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <ArrowLeftRight size={13} aria-hidden="true" />} Get quote
                </button>
                {quote ? (
                  <span className="num text-[12px] text-body">
                    {quoteToken ? formatUnits(quote.amountOut, quoteToken.decimals) + " " + quoteToken.symbol : quote.amountOut.toString() + " smallest units (decimals unread)"} out at fee {quote.fee / 10000}%
                  </span>
                ) : null}
                {quote ? (
                  <button type="button" onClick={() => void doSwap()} disabled={busy} className="btn inline-flex items-center gap-1.5 text-[12px] disabled:opacity-50">
                    <ArrowLeftRight size={13} aria-hidden="true" /> Swap
                  </button>
                ) : null}
              </div>
            </form>
          )}
        </section>
      ) : null}

      {status && tab !== "activity" ? (
        <p role="status" className="sticky bottom-4 z-30 break-all rounded-2xl border border-line bg-surface/95 px-4 py-3 text-[12.5px] text-body shadow-lg backdrop-blur">
          {status}
          {txHash ? (
            <a
              href={"https://basescan.org/tx/" + txHash}
              target="_blank"
              rel="noreferrer"
              className="ml-2 inline-flex items-center gap-1 underline underline-offset-4"
            >
              View transaction <ExternalLink size={12} aria-hidden="true" />
            </a>
          ) : null}
        </p>
      ) : null}
      {error ? <p role="alert" className="sticky bottom-4 z-30 rounded-2xl border border-line bg-surface/95 px-4 py-3 text-[12.5px] text-gold shadow-lg backdrop-blur">{error}</p> : null}
    </div>
  );
}
