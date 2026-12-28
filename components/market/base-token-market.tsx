"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrowserProvider, Contract, formatUnits, getAddress, parseUnits, ZeroAddress, type Eip1193Provider } from "ethers";
import { assertBaseAndAccount, capGasLimit, classifyTxError, toAmountMinMatchesSlippage } from "@/lib/tx-errors";
import { ArrowDownToLine, ArrowDownUp, ArrowRightLeft, ArrowUpFromLine, BadgeCheck, Ban, Check, ChartColumn, ChevronDown, CircleAlert, Clock, Coins, ExternalLink, Loader2, LoaderCircle, Percent, ReceiptText, RefreshCw, ScanSearch, Search, SearchX, ShieldCheck, SlidersHorizontal, TriangleAlert, Wallet, X } from "lucide-react";
import { TokenIcon } from "@/components/ui/token-icon";
import { useWallet } from "@/components/account/wallet-provider";
import { baseProvider, readEthBalance, readToken } from "@/lib/wallet/assets";
import Link from "next/link";
import { CURATED_TOKENS, tokenBySlug, tokenPagePath } from "@/lib/tokens";
import { priceFor, useTokenPrices, usdValue } from "@/lib/token-prices";
import { Change24h, LiveIndicator, LivePrice } from "@/components/market/live-price";

const API = "https://li.quest/v1";
const BASE = 8453;
// Trading is live. The env var remains only as an emergency kill switch.
const TRADING_ENABLED = process.env.NEXT_PUBLIC_TRADING_ENABLED !== "false";
const NATIVE = ZeroAddress;
/**
 * LI.FI contracts on Base, verified 2026-12-27 against the live
 * https://li.quest/v1/chains response (chain 8453: diamondAddress,
 * permit2, permit2Proxy) and eth_getCode on Base for the diamond.
 * A quote whose router/spender is one of these is trusted as LI.FI.
 * Any other router is NOT trusted by default: it must be its own
 * approval spender, have contract code on Base, and is disclosed in
 * full with a persistent-approval warning + revoke path (see below),
 * so a legitimate non-diamond route still works without a guessed
 * allowlist silently blessing an arbitrary spender.
 */
const LIFI_DIAMOND_BASE = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
const LIFI_PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
const LIFI_PERMIT2_PROXY_BASE = "0x8eEd5E28216C0Bc6F817df40Ae6CA11C2294CC1c";
const LIFI_TRUSTED = new Set([LIFI_DIAMOND_BASE, LIFI_PERMIT2, LIFI_PERMIT2_PROXY_BASE].map((a) => a.toLowerCase()));
function isLifiTrusted(address: string) { return LIFI_TRUSTED.has(address.toLowerCase()); }
const ERC20_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
];

type Token = {
  address: string;
  chainId: number;
  symbol: string;
  name: string;
  decimals: number;
  priceUSD?: string;
  marketCapUSD?: number;
  volumeUSD24H?: number;
  verificationStatus?: "verified" | "unverified" | "flagged" | string;
  logoURI?: string;
};
type Quote = {
  id?: string;
  action: { fromToken: Token; toToken: Token; fromAmount: string };
  estimate: {
    toAmount: string;
    toAmountMin: string;
    approvalAddress?: string;
    feeCosts?: Array<{ name?: string; amount?: string; amountUSD?: string; token?: Token }>;
    gasCosts?: Array<{ amountUSD?: string; estimate?: string; token?: Token }>;
  };
  transactionRequest: { to: string; data: string; value?: string; gasLimit?: string; chainId?: number };
  toolDetails?: { name?: string; logoURI?: string };
};
type TokenResponse = { tokens?: Record<string, Token[]> };

const nativeToken: Token = {
  address: NATIVE, chainId: BASE, symbol: "ETH", name: "Ether", decimals: 18,
  verificationStatus: "verified",
};

function validAddress(value: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(value);
}
function displayAmount(value: string, decimals: number, precision = 6) {
  try {
    const n = Number(formatUnits(BigInt(value), decimals));
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: precision }).format(n);
  } catch { return "—"; }
}
function fetchWithTimeout(url: string, ms = 12_000) {
  return fetch(url, { cache: "no-store", signal: AbortSignal.timeout(ms) });
}
function formatBalance(raw: bigint, decimals: number) {
  if (raw === 0n) return "0";
  const formatted = displayAmount(raw.toString(), decimals);
  // A non-zero dust balance must not read as an exact zero.
  return formatted === "0" ? "<0.000001" : formatted;
}
function money(value?: string | number) {
  if (value === undefined || value === "") return "—";
  const n = Number(value);
  return Number.isFinite(n) && n >= 0
    ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n > 0 && n < 1 ? 6 : 2 }).format(n)
    : "—";
}
function compactMoney(value?: number) {
  return value && value > 0 ? "$" + value.toLocaleString(undefined, { notation: "compact", maximumFractionDigits: 2 }) : "—";
}
function errorMessage(error: unknown) {
  return classifyTxError(error, "The request failed. Please try again.").message;
}

/**
 * LI.FI token list cache, shared across mounts for 5 minutes: the list
 * (addresses/decimals/verification) changes slowly, live prices come from
 * the price feed, and re-fetching the full list every minute per mount
 * only burns the keyless rate limit. Manual refresh forces a refetch.
 */
const TOKEN_LIST_TTL_MS = 5 * 60_000;
let tokenListCache: { at: number; tokens: Token[] } | null = null;
let tokenListInFlight: Promise<Token[]> | null = null;

async function fetchTokenList(): Promise<Token[]> {
  if (tokenListCache && Date.now() - tokenListCache.at < TOKEN_LIST_TTL_MS) {
    return tokenListCache.tokens;
  }
  if (tokenListInFlight) return tokenListInFlight;
  tokenListInFlight = (async () => {
    const response = await fetchWithTimeout(API + "/tokens?chains=8453");
    if (!response.ok) throw new Error(response.status === 429 ? "Token service is rate-limited. Try again shortly." : "Could not load Base token discovery.");
    const data = await response.json() as TokenResponse;
    const discovered = (data.tokens?.["8453"] || data.tokens?.["BASE"] || [])
      .filter((token) => validAddress(token.address) && token.chainId === BASE && Number.isInteger(token.decimals) && token.decimals >= 0 && token.decimals <= 36)
      .filter((token) => token.verificationStatus !== "flagged");
    const unique = new Map<string, Token>();
    for (const token of discovered) unique.set(token.address.toLowerCase(), token);
    // Curated native/stablecoin/major tokens first, with verified
    // addresses/decimals and official icons; discovery fills the rest.
    const curated: Token[] = CURATED_TOKENS.map((token) => ({
      address: token.address, chainId: BASE, symbol: token.symbol, name: token.name,
      decimals: token.decimals, verificationStatus: "verified",
      priceUSD: unique.get(token.address.toLowerCase())?.priceUSD,
    }));
    for (const token of curated) unique.delete(token.address.toLowerCase());
    const rest = Array.from(unique.values()).sort((a, b) => a.symbol.localeCompare(b.symbol));
    const next = [...curated, ...rest];
    tokenListCache = { at: Date.now(), tokens: next };
    return next;
  })().finally(() => { tokenListInFlight = null; });
  return tokenListInFlight;
}

/**
 * Quote countdown leaf: owns the 1s tick so the whole swap panel does
 * not re-render every second. Reads Date.now() per tick (and on return
 * to visible), so a hidden tab never shows a stale "seconds left".
 */
function QuoteCountdown({ quoteAt }: { quoteAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [quoteAt]);
  return (
    <span className="num inline-flex items-center gap-1 text-[10px] text-mute">
      <Clock size={14} aria-hidden="true" />
      {Math.max(0, Math.ceil((30_000 - (now - quoteAt)) / 1000))}s left
    </span>
  );
}

export function BaseTokenMarket({ presetToSymbol, hideAssets = false }: { presetToSymbol?: string; hideAssets?: boolean } = {}) {
  const { account, provider, onBase, connect, switchToBase, connecting } = useWallet();
  const [tokens, setTokens] = useState<Token[]>([nativeToken]);
  const [from, setFrom] = useState<Token>(nativeToken);
  const [to, setTo] = useState<Token | null>(() => {
    const preset = presetToSymbol ? CURATED_TOKENS.find((t) => t.symbol.toLowerCase() === presetToSymbol.toLowerCase()) : undefined;
    return preset ? { address: preset.address, chainId: BASE, symbol: preset.symbol, name: preset.name, decimals: preset.decimals, verificationStatus: "verified" } : null;
  });
  const [amount, setAmount] = useState("0.1");
  const [query, setQuery] = useState("");
  const [showPicker, setShowPicker] = useState<"from" | "to" | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteAt, setQuoteAt] = useState(0);
  const [loadingTokens, setLoadingTokens] = useState(true);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [txHash, setTxHash] = useState("");
  const [failure, setFailure] = useState("");
  const [slippage, setSlippage] = useState("0.5");
  const [customAddress, setCustomAddress] = useState("");
  const [acknowledgeUnverified, setAcknowledgeUnverified] = useState(false);
  const [fromBalance, setFromBalance] = useState("—");
  const [toBalance, setToBalance] = useState("—");
  const [balanceRefresh, setBalanceRefresh] = useState(0);
  const [showAllAssets, setShowAllAssets] = useState(false);
  const balanceKey = useRef("");
  const inFlight = useRef(false);
  const [unknownOutcome, setUnknownOutcome] = useState<{ hash: string | null } | null>(null);
  const [pendingApproval, setPendingApproval] = useState<{ token: string; symbol: string; spender: string; amount: bigint } | null>(null);
  const [existingAllowance, setExistingAllowance] = useState<bigint | null>(null);
  const priceFeed = useTokenPrices();
  const requestId = useRef(0);

  const browser = useMemo(() => provider ? new BrowserProvider(provider as unknown as Eip1193Provider) : null, [provider]);
  const unverified = Boolean(from.verificationStatus === "unverified" || to?.verificationStatus === "unverified");
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return tokens.slice(0, 80);
    return tokens.filter((token) =>
      token.symbol.toLowerCase().includes(term) ||
      token.name.toLowerCase().includes(term) ||
      token.address.toLowerCase() === term
    ).slice(0, 80);
  }, [tokens, query]);

  const appliedTokenList = useRef(false);
  const loadTokens = useCallback(async (force = false) => {
    // Fresh cache + already applied in this mount: keep current state
    // (selection, custom token) instead of re-applying the same list.
    if (!force && appliedTokenList.current && tokenListCache && Date.now() - tokenListCache.at < TOKEN_LIST_TTL_MS) {
      return;
    }
    if (force) tokenListCache = null;
    setLoadingTokens(true);
    setFailure("");
    try {
      const next = await fetchTokenList();
      appliedTokenList.current = true;
      setTokens(next);
      setFrom((current) => next.find((token) => token.address.toLowerCase() === current.address.toLowerCase()) || current);
      setTo((current) => current ? next.find((token) => token.address.toLowerCase() === current.address.toLowerCase()) || current : next.find((token) => token.symbol === "USDC") || null);
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setLoadingTokens(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void loadTokens());
    // Poll at the cache TTL, paused while hidden; returning to visible
    // re-checks (a no-op while the cache is still fresh).
    const refresh = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadTokens();
    }, TOKEN_LIST_TTL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadTokens();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadTokens]);

  // Real Base balances for the connected account, read through the shared
  // wallet helpers. Disconnected, unselected or unreadable stays "—" rather
  // than a fabricated zero; a failed read never clobbers the quote flow.
  // Keyed by token addresses (decimals are fixed per address), not token
  // objects: a token-list refresh minting new objects for the same pair
  // must not reset the poll or refetch balances.
  const fromAddress = from.address;
  const fromDecimals = from.decimals;
  const toAddress = to?.address ?? null;
  const toDecimals = to?.decimals ?? 18;
  useEffect(() => {
    let cancelled = false;
    async function loadBalances() {
      if (!account) {
        if (!cancelled) { setFromBalance("—"); setToBalance("—"); }
        return;
      }
      const rpc = baseProvider();
      const read = async (address: string | null, decimals: number): Promise<string> => {
        if (!address) return "—";
        try {
          if (address === NATIVE) return formatBalance(await readEthBalance(account, rpc), decimals);
          const balance = await readToken(address, account, rpc);
          return formatBalance(balance.raw, balance.decimals);
        } catch {
          return "—";
        }
      };
      if (toAddress && toAddress.toLowerCase() === fromAddress.toLowerCase()) {
        const value = await read(fromAddress, fromDecimals);
        if (!cancelled) { setFromBalance(value); setToBalance(value); }
        return;
      }
      const [nextFrom, nextTo] = await Promise.all([read(fromAddress, fromDecimals), read(toAddress, toDecimals)]);
      if (!cancelled) { setFromBalance(nextFrom); setToBalance(nextTo); }
    }
    queueMicrotask(() => {
      // Clear only when the account/pair actually changed, so a periodic
      // refresh does not flicker the balances back to "—".
      const key = [account ?? "", fromAddress.toLowerCase(), toAddress?.toLowerCase() ?? ""].join(":");
      if (balanceKey.current !== key) {
        balanceKey.current = key;
        setFromBalance("—");
        setToBalance("—");
      }
      void loadBalances();
    });
    // 30s poll, paused while hidden; visible again reloads immediately.
    const refresh = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadBalances();
    }, 30_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadBalances();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [account, balanceRefresh, fromAddress, fromDecimals, toAddress, toDecimals]);


  // Existing allowance for the quoted spender, so an excess/persistent
  // allowance is warned about before signing, not discovered after.
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!quote || !account || from.address === NATIVE || !quote.estimate.approvalAddress) {
        if (!cancelled) setExistingAllowance(null);
        return;
      }
      const token = new Contract(from.address, ERC20_ABI, baseProvider());
      void (token.allowance(account, quote.estimate.approvalAddress) as Promise<bigint>)
        .then((value) => { if (!cancelled) setExistingAllowance(BigInt(value)); })
        .catch(() => { if (!cancelled) setExistingAllowance(null); });
    });
    return () => { cancelled = true; };
  }, [quote, account, from.address]);

  const addCustomToken = useCallback(async () => {
    if (!browser || !validAddress(customAddress) || customAddress.toLowerCase() === NATIVE.toLowerCase()) {
      setFailure("Enter a valid Base token contract address and connect a wallet to inspect it.");
      return;
    }
    try {
      const network = await browser.getNetwork();
      if (Number(network.chainId) !== BASE) throw new Error("Switch the connected wallet to Base before inspecting a custom token.");
      const contract = new Contract(customAddress, ERC20_ABI, browser);
      const [name, symbol, decimals] = await Promise.all([
        contract.name() as Promise<string>,
        contract.symbol() as Promise<string>,
        contract.decimals() as Promise<bigint>,
      ]);
      const precision = Number(decimals);
      if (!name || !symbol || !Number.isInteger(precision) || precision < 0 || precision > 36) throw new Error("This contract did not return valid ERC-20 metadata.");
      const token: Token = { address: customAddress, chainId: BASE, name, symbol, decimals: precision, verificationStatus: "unverified" };
      setTokens((current) => [token, ...current.filter((item) => item.address.toLowerCase() !== customAddress.toLowerCase())]);
      setQuery(symbol);
      setFailure("");
      setCustomAddress("");
    } catch (error) {
      setFailure(errorMessage(error));
    }
  }, [browser, customAddress]);

  const getQuote = useCallback(async (silent = false) => {
    if (unverified && !acknowledgeUnverified) {
      setFailure("Acknowledge the unverified-token risk before requesting a quote.");
      return;
    }
    if (to && from.address.toLowerCase() === to.address.toLowerCase()) {
      setFailure("Choose two different tokens — swapping a token for itself is not a trade.");
      return;
    }
    if (!to || !amount.trim() || Number(amount) <= 0) {
      setFailure("Choose both tokens and enter an amount greater than zero.");
      return;
    }
    if (!account) {
      setFailure("Connect a wallet before requesting an executable quote.");
      return;
    }
    let rawAmount: bigint;
    try { rawAmount = parseUnits(amount, from.decimals); }
    catch { setFailure("Enter a valid amount using the selected token's decimal precision."); return; }
    if (rawAmount <= 0n) { setFailure("Amount must be greater than zero."); return; }
    // Discovered-token decimals are provider-supplied; verify onchain
    // before quoting, since wrong decimals misstate every amount.
    try {
      const rpc = baseProvider();
      for (const selected of [from, to]) {
        if (selected.address === NATIVE) continue;
        const onchain = Number(await new Contract(selected.address, ERC20_ABI, rpc).decimals());
        if (!Number.isInteger(onchain) || onchain < 0 || onchain > 36) throw new Error("bad decimals");
        if (onchain !== selected.decimals) {
          setQuote(null);
          setFailure(selected.symbol + " decimals on Base are " + onchain + ", not " + selected.decimals + " as listed. Quote blocked — re-select the token so amounts are exact.");
          setTokens((rows) => rows.map((row) => row.address.toLowerCase() === selected.address.toLowerCase() ? { ...row, decimals: onchain } : row));
          if (from.address.toLowerCase() === selected.address.toLowerCase()) setFrom({ ...from, decimals: onchain });
          if (to.address.toLowerCase() === selected.address.toLowerCase()) setTo({ ...to, decimals: onchain });
          return;
        }
      }
    } catch (error) {
      if (error instanceof Error && /decimals on Base/.test(error.message)) return;
      if (!silent) setFailure("Could not verify token decimals on Base (RPC failure), so no quote was requested. Retry in a moment.");
      return;
    }
    const current = ++requestId.current;
    setLoadingQuote(true);
    if (!silent) {
      setFailure("");
      setNotice("");
      setQuote(null);
    }
    try {
      const params = new URLSearchParams({
        fromChain: String(BASE),
        toChain: String(BASE),
        fromToken: from.address,
        toToken: to.address,
        fromAmount: rawAmount.toString(),
        fromAddress: account,
        slippage: String(Math.min(3, Math.max(0.1, Number(slippage) || 0.5)) / 100),
        order: "RECOMMENDED",
        integrator: "pluco",
      });
      const response = await fetchWithTimeout(API + "/quote?" + params.toString(), 15_000);
      const data = await response.json();
      if (!response.ok) throw new Error(data?.message || data?.error || "No executable route is available for this pair and amount.");
      const result = data as Quote;
      if (!validAddress(result.transactionRequest?.to || "") || !/^0x[0-9a-fA-F]+$/.test(result.transactionRequest.data || "") ||
          (result.transactionRequest.chainId !== undefined && result.transactionRequest.chainId !== BASE) ||
          !result.estimate?.toAmount || !result.estimate?.toAmountMin ||
          result.action?.fromToken?.chainId !== BASE || result.action?.toToken?.chainId !== BASE ||
          result.action?.fromToken?.address?.toLowerCase() !== from.address.toLowerCase() ||
          result.action?.toToken?.address?.toLowerCase() !== to.address.toLowerCase() ||
          result.action?.fromAmount !== rawAmount.toString() ||
          result.action?.fromToken?.decimals !== from.decimals ||
          result.action?.toToken?.decimals !== to.decimals ||
          // Native input: tx value must equal the quoted amount exactly.
          // ERC-20 input: tx must not also demand native ETH.
          (from.address === NATIVE
            ? BigInt(result.transactionRequest.value || "0") !== rawAmount
            : BigInt(result.transactionRequest.value || "0") !== 0n) ||
          (from.address !== NATIVE &&
            (!result.estimate?.approvalAddress || !validAddress(result.estimate.approvalAddress) ||
             result.estimate.approvalAddress.toLowerCase() === NATIVE.toLowerCase())) ||
          BigInt(result.estimate.toAmount) <= 0n || BigInt(result.estimate.toAmountMin) <= 0n ||
          BigInt(result.estimate.toAmountMin) > BigInt(result.estimate.toAmount) ||
          // toAmountMin must actually reflect the requested slippage.
          !toAmountMinMatchesSlippage(BigInt(result.estimate.toAmount), BigInt(result.estimate.toAmountMin), Math.round(Math.min(3, Math.max(0.1, Number(slippage) || 0.5)) * 100)) ||
          result.transactionRequest.to.toLowerCase() === NATIVE.toLowerCase() ||
          // Untrusted router: it must be its own approval spender. A
          // third-party spender for an unknown router is never approved.
          (from.address !== NATIVE && !isLifiTrusted(result.transactionRequest.to) &&
            result.estimate.approvalAddress?.toLowerCase() !== result.transactionRequest.to.toLowerCase()) ||
          (from.address !== NATIVE && isLifiTrusted(result.transactionRequest.to) &&
            !isLifiTrusted(result.estimate.approvalAddress || "") &&
            result.estimate.approvalAddress?.toLowerCase() !== result.transactionRequest.to.toLowerCase()) ||
          result.action?.fromToken?.verificationStatus === "flagged" || result.action?.toToken?.verificationStatus === "flagged") {
        throw new Error("The routing provider returned an incomplete or non-Base quote. No transaction can be sent.");
      }
      if (current !== requestId.current) return;
      setQuote(result);
      setQuoteAt(Date.now());
    } catch (error) {
      // A silent refresh failure keeps the still-fresh quote on screen;
      // it expires on schedule and signing stays blocked after that.
      if (current === requestId.current && !silent) setFailure(errorMessage(error));
    } finally {
      if (current === requestId.current) setLoadingQuote(false);
    }
  }, [account, acknowledgeUnverified, amount, from, slippage, to, unverified]);

  const revokeApproval = useCallback(async (target: { token: string; symbol: string; spender: string }) => {
    if (!browser || !account || inFlight.current || unknownOutcome) {
      if (unknownOutcome) setFailure("A previous transaction outcome is unknown — check BaseScan and unlock below before sending another transaction.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setFailure("");
    try {
      const signer = await browser.getSigner();
      const network = await browser.getNetwork();
      assertBaseAndAccount(network.chainId, await signer.getAddress(), account);
      const token = new Contract(target.token, ERC20_ABI, signer);
      const current = BigInt(await token.allowance(account, target.spender));
      if (current === 0n) {
        setPendingApproval(null);
        setExistingAllowance(0n);
        setNotice("No allowance remains for " + target.spender + " — nothing to revoke.");
        return;
      }
      setNotice("Confirm revoking the " + target.symbol + " allowance for spender " + target.spender + " (approve 0) in your wallet.");
      const tx = await token.approve(target.spender, 0n);
      setTxHash(tx.hash);
      setNotice("Revoke submitted. Waiting for Base confirmation…");
      let receipt;
      try {
        receipt = await tx.wait(1, 180_000);
      } catch (cause) {
        if (/timeout/i.test(cause instanceof Error ? cause.message : "")) {
          setUnknownOutcome({ hash: tx.hash });
          throw new Error("Revoke submitted, outcome unknown — check BaseScan before retrying. Tx: " + tx.hash);
        }
        throw cause;
      }
      if (!receipt || receipt.status !== 1) throw new Error("Revoke did not confirm. The allowance may still be in place.");
      setPendingApproval(null);
      setExistingAllowance(0n);
      setNotice("Allowance revoked. " + target.spender + " can no longer pull your " + target.symbol + ".");
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [account, browser, unknownOutcome]);

  const executeSwap = useCallback(async () => {
    if (!TRADING_ENABLED) {
      setFailure("Trading is temporarily paused by the operator.");
      return;
    }
    if (!quote || !browser || !account || !provider) {
      setFailure("Connect a wallet and request a fresh quote first.");
      return;
    }
    if (inFlight.current) return; // synchronous double-submit guard
    if (unknownOutcome) {
      setFailure("A previous swap was submitted, outcome unknown — check BaseScan and unlock below before signing again.");
      return;
    }
    if (Date.now() - quoteAt > 30_000) {
      setQuote(null);
      setFailure("This quote has expired. Request a fresh quote before signing.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setFailure("");
    setNotice("");
    const waitReceipt = async (tx: { hash: string; wait: (c?: number, t?: number) => Promise<{ status: number | null } | null> }, label: string) => {
      try {
        return await tx.wait(1, 180_000);
      } catch (cause) {
        if (/timeout/i.test(cause instanceof Error ? cause.message : "")) {
          setUnknownOutcome({ hash: tx.hash });
          setTxHash(tx.hash);
          throw new Error(label + " submitted, outcome unknown — no receipt arrived. Check BaseScan before retrying; signing stays locked until you confirm you checked. Tx: " + tx.hash);
        }
        throw cause;
      }
    };
    try {
      const signer = await browser.getSigner();
      const assertNow = async () => {
        const [network, address] = await Promise.all([browser.getNetwork(), signer.getAddress()]);
        assertBaseAndAccount(network.chainId, address, account);
      };
      await assertNow();
      const required = BigInt(quote.action.fromAmount);
      const routerTo = getAddress(quote.transactionRequest.to);
      const spender = quote.estimate.approvalAddress ? getAddress(quote.estimate.approvalAddress) : null;
      const trustedRouter = isLifiTrusted(routerTo);
      // Router/spender trust: verified LI.FI diamond/permit2, or the router
      // must be its own spender with real contract code on Base.
      if (from.address !== NATIVE) {
        if (!spender || spender === ZeroAddress) throw new Error("The quote did not provide a valid approval spender. No approval was requested.");
        if (!trustedRouter && spender.toLowerCase() !== routerTo.toLowerCase()) {
          throw new Error("This quote asks to approve a spender (" + spender + ") that is neither the verified LI.FI contract nor the router itself (" + routerTo + "). Nothing was approved — request a fresh quote.");
        }
        if (trustedRouter && !isLifiTrusted(spender) && spender.toLowerCase() !== routerTo.toLowerCase()) {
          throw new Error("Approval spender " + spender + " is not a verified LI.FI contract. Nothing was approved — request a fresh quote.");
        }
      }
      // Contract code must exist at router (and spender) on Base.
      const rpc = baseProvider();
      for (const target of [...new Set([routerTo, ...(spender ? [spender] : [])])]) {
        let code: string;
        try {
          code = await rpc.getCode(target);
        } catch {
          throw new Error("Could not verify contract code at " + target + " on Base (RPC failure), so nothing was signed. Retry in a moment.");
        }
        if (!code || code === "0x") {
          throw new Error("No contract code exists at " + target + " on Base. Nothing was signed — this quote destination is not a router contract.");
        }
      }
      // Balance + gas check BEFORE any approval is requested.
      const feeData = await rpc.getFeeData().catch(() => null);
      const gasPrice = feeData?.maxFeePerGas ?? feeData?.gasPrice ?? null;
      const ethBalance = await rpc.getBalance(account);
      if (from.address === NATIVE) {
        const quotedGas = quote.transactionRequest.gasLimit ? BigInt(quote.transactionRequest.gasLimit) : 500_000n;
        const reserve = gasPrice ? quotedGas * gasPrice : 0n;
        if (ethBalance < required + reserve) {
          throw new Error("ETH amount plus estimated Base gas exceeds your balance (" + formatUnits(ethBalance, 18) + " ETH). Nothing was sent.");
        }
      } else {
        const tokenRead = new Contract(from.address, ERC20_ABI, rpc);
        const [tokenBalance, onchainDecimals] = await Promise.all([
          tokenRead.balanceOf(account) as Promise<bigint>,
          tokenRead.decimals() as Promise<bigint>,
        ]);
        if (Number(onchainDecimals) !== from.decimals) {
          throw new Error(from.symbol + " decimals on Base are " + Number(onchainDecimals) + ", not " + from.decimals + ". Nothing was approved — re-select the token and re-quote.");
        }
        if (BigInt(tokenBalance) < required) {
          throw new Error("Swap amount exceeds your " + from.symbol + " balance (" + formatUnits(tokenBalance, from.decimals) + " " + from.symbol + "). No approval was requested.");
        }
        if (ethBalance === 0n) {
          throw new Error("You need ETH on Base for gas before approving or swapping. No approval was requested.");
        }
      }
      if (from.address !== NATIVE && spender) {
        const token = new Contract(from.address, ERC20_ABI, signer);
        const allowance = BigInt(await token.allowance(account, spender));
        setExistingAllowance(allowance);
        if (allowance > required) {
          setNotice("Warning: spender " + spender + " already has an allowance of " + formatUnits(allowance, from.decimals) + " " + from.symbol + ", more than this swap's " + formatUnits(required, from.decimals) + ". That excess persists until revoked — use Revoke allowance in the quote details if you do not want it.");
        }
        if (allowance < required) {
          setNotice(
            "Approval required. Confirm the exact token allowance in your wallet. Spender: " + spender +
            (trustedRouter ? " (verified LI.FI contract on Base)" : " (NOT a verified LI.FI contract — it is the router from this quote; verify the full address)") +
            "; allowance is exactly " + formatUnits(required, from.decimals) + " " + from.symbol + ", not unlimited. " +
            "The approval persists until spent or revoked, including if you abandon the swap — a revoke button will appear here."
          );
          await assertNow();
          const approval = await token.approve(spender, required);
          setTxHash(approval.hash);
          setNotice("Token approval submitted. Waiting for Base confirmation…");
          const approved = await waitReceipt(approval, "Token approval");
          if (!approved || approved.status !== 1) throw new Error("Token approval did not confirm. The swap was not sent.");
          setPendingApproval({ token: from.address, symbol: from.symbol, spender, amount: required });
          await assertNow();
          // Approval changes wallet state and can take longer than the quote lifetime.
          // Never execute the pre-approval transaction after waiting for approval.
          setQuote(null);
          setNotice("Token approval confirmed on Base for spender " + spender + ". That approval persists until the swap spends it or you revoke it. Request a fresh quote before the swap; no swap has been sent. If you abandon this swap, revoke the allowance below.");
          return;
        }
      }
      if (Date.now() - quoteAt > 30_000) throw new Error("The quote expired before signing. Request a fresh quote; no swap was sent.");
      await assertNow();
      if (!validAddress(quote.transactionRequest.to) || !/^0x[0-9a-fA-F]+$/.test(quote.transactionRequest.data) ||
          (quote.transactionRequest.chainId !== undefined && quote.transactionRequest.chainId !== BASE)) {
        throw new Error("The transaction request no longer passes Base transaction validation. Nothing was sent.");
      }
      const expectedValue = from.address === NATIVE ? required : 0n;
      if (BigInt(quote.transactionRequest.value || "0") !== expectedValue) {
        throw new Error("The quote transaction value does not match the quoted input amount. Nothing was sent — request a fresh quote.");
      }
      if (quote.action.fromToken.decimals !== from.decimals || (to && quote.action.toToken.decimals !== to.decimals)) {
        throw new Error("The quote token decimals do not match the selected tokens. Nothing was sent — request a fresh quote.");
      }
      if (!toAmountMinMatchesSlippage(BigInt(quote.estimate.toAmount), BigInt(quote.estimate.toAmountMin), Math.round(Math.min(3, Math.max(0.1, Number(slippage) || 0.5)) * 100))) {
        throw new Error("The quote minimum-received does not match the selected slippage. Nothing was sent — request a fresh quote.");
      }
      const txRequest = {
        to: routerTo,
        data: quote.transactionRequest.data,
        value: expectedValue,
      };
      // Simulate + estimate gas before signing; cap the provider gas limit
      // against the local estimate (estimate + 50% headroom max).
      let estimate: bigint;
      try {
        estimate = await signer.estimateGas({ ...txRequest, from: account });
      } catch (cause) {
        throw new Error("Swap simulation failed (" + errorMessage(cause) + ") Nothing was sent — request a fresh quote.");
      }
      const quotedGas = quote.transactionRequest.gasLimit ? BigInt(quote.transactionRequest.gasLimit) : null;
      const { gasLimit, capped } = capGasLimit(quotedGas, estimate);
      if (from.address === NATIVE && gasPrice && ethBalance < required + gasLimit * gasPrice) {
        throw new Error("ETH amount plus estimated Base gas exceeds your balance. Nothing was sent.");
      }
      if (Date.now() - quoteAt > 30_000) throw new Error("The quote expired before signing. Request a fresh quote; no swap was sent.");
      await assertNow();
      setNotice(
        "Confirm the quoted swap in your wallet. Destination (router): " + routerTo +
        (trustedRouter ? " (verified LI.FI diamond on Base)." : " (not a verified LI.FI contract — verify this full address before signing).") +
        " Minimum received: " + formatUnits(BigInt(quote.estimate.toAmountMin), to?.decimals || 18) + " " + (to?.symbol || "") +
        " at " + slippage + "% slippage." + (capped ? " Provider gas limit was capped against the local estimate." : "")
      );
      const tx = await signer.sendTransaction({ ...txRequest, gasLimit });
      setTxHash(tx.hash);
      setNotice("Swap submitted. Waiting for the Base transaction receipt…");
      const receipt = await waitReceipt(tx, "Swap");
      if (!receipt || receipt.status !== 1) throw new Error("The swap transaction reverted or has no successful receipt.");
      setNotice("Swap confirmed on Base. Tx: " + tx.hash);
      setPendingApproval(null);
      setBalanceRefresh((value) => value + 1);
      setQuote(null);
      setAmount("");
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [account, browser, from, provider, quote, quoteAt, slippage, to, unknownOutcome]);


  function selectToken(token: Token) {
    // Selecting the token already on the other side swaps the pair instead
    // of creating a same-token "swap".
    if (showPicker === "from") {
      if (to && token.address.toLowerCase() === to.address.toLowerCase()) setTo(from);
      setFrom(token);
    } else {
      if (token.address.toLowerCase() === from.address.toLowerCase()) setFrom(to ?? token);
      setTo(token);
    }
    setQuote(null);
    setAcknowledgeUnverified(false);
    setShowPicker(null);
    setQuery("");
  }

  // Freshness flips once at expiry via timeout (execution re-checks
  // Date.now() - quoteAt at signing regardless); the per-second display
  // lives in the QuoteCountdown leaf, not this component.
  const [expiredQuoteAt, setExpiredQuoteAt] = useState<number | null>(null);
  useEffect(() => {
    if (!quote) return;
    const remaining = Math.max(0, quoteAt + 30_000 - Date.now());
    const timer = window.setTimeout(() => setExpiredQuoteAt(quoteAt), remaining);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - quoteAt > 30_000) setExpiredQuoteAt(quoteAt);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [quote, quoteAt]);
  const quoteFresh = Boolean(quote && expiredQuoteAt !== quoteAt);

  // Keep the receive amount live: while inputs are unchanged (any edit
  // clears the quote), silently re-quote at 20s, before the 30s expiry.
  // Never auto-executes; a stale quote still cannot be signed.
  useEffect(() => {
    if (!quote || busy || loadingQuote || !account) return;
    const delay = Math.max(0, quoteAt + 20_000 - Date.now());
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "visible") void getQuote(true);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [quote, quoteAt, busy, loadingQuote, account, getQuote]);

  // Token-picker dialog focus management (mirrors walletconnect-modal):
  // move focus into the dialog on open, trap Tab inside it, close on
  // Escape, and restore focus to the opener on close.
  const pickerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showPicker) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const dialog = pickerRef.current;
    const focusables = () =>
      dialog
        ? Array.from(
            dialog.querySelectorAll<HTMLElement>(
              'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )
          )
        : [];
    // The search input is the useful starting point, not the close button.
    (dialog?.querySelector<HTMLElement>("input") ?? focusables()[0])?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setShowPicker(null);
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus?.();
    };
  }, [showPicker]);

  return (
    <div className="mx-auto grid max-w-[1120px] gap-8 lg:grid-cols-[1.05fr_.95fr]">
      <section className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
        <div className="flex items-center justify-between">
          <div>
            <p className="eyebrow flex items-center gap-1.5"><Coins size={14} aria-hidden="true" />Base token market</p>
            <h2 className="mt-2 flex items-center gap-2 text-[25px]"><ArrowRightLeft size={18} aria-hidden="true" className="text-mute" />Swap tokens</h2>
          </div>
          <button type="button" onClick={() => void loadTokens(true)} disabled={loadingTokens} aria-label="Refresh token list" className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-line text-mute hover:text-paper disabled:opacity-50">
            <RefreshCw size={16} aria-hidden="true" className={loadingTokens ? "animate-spin" : ""} />
          </button>
        </div>
        <p className="mt-2 text-[12px] leading-6 text-mute">Trade native ETH, wrapped/staked ETH, stablecoins and major Base tokens. Live routing quotes, exact-amount approvals, and swaps signed in your wallet — PLUCO adds no swap fee; routing fees are shown in the quote before you sign.</p>
        <p className="mt-2"><LiveIndicator feed={priceFeed} /></p>
        {!TRADING_ENABLED && <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-line bg-paper/[.04] p-3 text-[11px] leading-5 text-body" role="status"><Ban size={16} aria-hidden="true" className="mt-0.5 shrink-0" /><span>Trading is temporarily paused by the operator. You can still inspect live quotes.</span></div>}

        <div className="mt-7 rounded-xl border border-line bg-ink p-4">
          <div className="flex items-center justify-between text-[11px] text-mute"><label htmlFor="swap-amount" className="inline-flex items-center gap-1.5"><ArrowUpFromLine size={14} aria-hidden="true" />You pay</label><span className="inline-flex items-center gap-1.5"><Wallet size={14} aria-hidden="true" />Balance: {fromBalance} {from.symbol}</span></div>
          <div className="mt-3 flex items-center gap-3">
            <input id="swap-amount" inputMode="decimal" value={amount} onChange={(event) => { setAmount(event.target.value); setQuote(null); }} placeholder="0.0" className="min-w-0 flex-1 bg-transparent text-[30px] font-medium tracking-tight text-paper outline-none placeholder:text-faint" />
            <button type="button" onClick={() => { setShowPicker("from"); setQuery(""); }} className="inline-flex shrink-0 items-center gap-2 rounded-full border border-line bg-surface-2 px-3 py-2 text-[13px] font-medium hover:border-line-strong">
              <TokenIcon symbol={from.symbol} address={from.address} size={28} logoUrl={from.logoURI} chain="base" />{from.symbol}<ChevronDown size={14} aria-hidden="true" />
            </button>
          </div>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 text-[11px] text-mute">
            <span>{(() => { const v = usdValue(Number(amount), priceFor(priceFeed, from.address)); return v === null ? "—" : "≈ " + money(v); })()}</span>
            <span className="text-faint">1 {from.symbol} = <LivePrice price={priceFor(priceFeed, from.address)} /></span>
            <Change24h price={priceFor(priceFeed, from.address)} />
          </p>
          <p className="mt-1 break-all text-[10px] text-faint">{from.address === NATIVE ? "Native Base asset · ETH" : from.address}</p>
        </div>

        <div className="relative z-10 -my-3 flex justify-center">
          <button type="button" aria-label="Reverse swap tokens" onClick={() => { if (to) { setFrom(to); setTo(from); setQuote(null); } }} className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-body transition hover:border-line-strong hover:text-paper">
            <ArrowDownUp size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="rounded-xl border border-line bg-ink p-4">
          <div className="flex items-center justify-between text-[11px] text-mute"><span className="inline-flex items-center gap-1.5"><ArrowDownToLine size={14} aria-hidden="true" />You receive</span><span className="inline-flex items-center gap-1.5"><Wallet size={14} aria-hidden="true" />Balance: {toBalance} {to?.symbol || ""}</span></div>
          <div className="mt-3 flex items-center gap-3">
            <div title={quote ? displayAmount(quote.estimate.toAmount, to?.decimals || 18) : undefined} className="num min-w-0 flex-1 truncate text-[30px] font-medium tracking-tight text-paper">{quote ? displayAmount(quote.estimate.toAmount, to?.decimals || 18) : "—"}</div>
            <button type="button" onClick={() => { setShowPicker("to"); setQuery(""); }} className="inline-flex shrink-0 items-center gap-2 rounded-full border border-line bg-surface-2 px-3 py-2 text-[13px] font-medium hover:border-line-strong">
              {to ? <TokenIcon symbol={to.symbol} address={to.address} size={28} logoUrl={to.logoURI} chain="base" /> : null}{to?.symbol || "Choose"}<ChevronDown size={14} aria-hidden="true" />
            </button>
          </div>
          {to ? <p className="mt-2 flex flex-wrap items-center gap-x-2 text-[11px] text-mute">
            <span>{(() => { const v = quote ? usdValue(Number(displayAmount(quote.estimate.toAmount, to.decimals, 18).replace(/,/g, "")), priceFor(priceFeed, to.address)) : null; return v === null ? "—" : "≈ " + money(v); })()}</span>
            <span className="text-faint">1 {to.symbol} = <LivePrice price={priceFor(priceFeed, to.address)} /></span>
            <Change24h price={priceFor(priceFeed, to.address)} />
          </p> : null}
          <p className="mt-1 break-all text-[10px] text-faint">{to?.address || "Choose a Base token"}</p>
        </div>

        <div className="mt-5 flex items-center justify-between gap-3">
          <label htmlFor="swap-slippage" className="inline-flex items-center gap-1.5 text-[12px] text-mute"><SlidersHorizontal size={14} aria-hidden="true" />Slippage tolerance<Percent size={14} aria-hidden="true" className="text-faint" /></label>
          <select id="swap-slippage" value={slippage} onChange={(event) => { setSlippage(event.target.value); setQuote(null); }} className="h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper outline-none">
            <option value="0.3">0.3%</option><option value="0.5">0.5%</option><option value="1">1.0%</option><option value="2">2.0%</option><option value="3">3.0%</option>
          </select>
        </div>

        {unverified && <div className="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/[.06] p-3 text-[11px] leading-5 text-amber-100"><div className="flex gap-2"><TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" />One selected token is unverified. Confirm its full contract address and understand the risk before trading.</div><label className="mt-3 flex min-h-11 items-start gap-2 py-2 text-amber-50"><input type="checkbox" checked={acknowledgeUnverified} onChange={(event) => { setAcknowledgeUnverified(event.target.checked); setQuote(null); }} className="mt-0.5 accent-white" /><span>I understand this token is unverified and may be unsafe or illiquid.</span></label></div>}
        {failure && <p role="alert" className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-400/25 bg-red-400/[.06] p-3 text-[12px] leading-5 text-red-200"><CircleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{failure}</span></p>}
        {txHash && <p className="mt-3 text-[11px]"><a href={"https://basescan.org/tx/" + txHash} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-mute underline underline-offset-4">View transaction on BaseScan<ExternalLink size={14} aria-hidden="true" /></a></p>}
        {notice && <p role="status" className="mt-4 flex items-start gap-2.5 rounded-lg border border-line bg-paper/[.04] p-3 text-[12px] leading-5 text-body"><Check size={16} aria-hidden="true" className="mt-0.5 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{notice}</span></p>}
        {pendingApproval && <div role="alert" className="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/[.06] p-3 text-[12px] leading-5 text-amber-100">
          <span className="break-all">Persistent approval: {pendingApproval.spender} can pull up to {formatUnits(pendingApproval.amount, from.decimals)} {pendingApproval.symbol} until the swap spends it or you revoke it. If you abandon this swap, revoke it now.</span>
          <button type="button" disabled={busy || Boolean(unknownOutcome)} onClick={() => void revokeApproval(pendingApproval)} className="mt-2 flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper disabled:opacity-50">Revoke allowance (approve 0)</button>
        </div>}
        {unknownOutcome && <div role="alert" className="mt-4 rounded-lg border border-red-400/25 bg-red-400/[.06] p-3 text-[12px] leading-5 text-red-200">
          <span className="break-all">Transaction submitted, outcome unknown — check BaseScan before retrying. Signing stays locked until you confirm you checked.{unknownOutcome.hash ? " Tx: " + unknownOutcome.hash : ""}</span>
          <button type="button" onClick={() => setUnknownOutcome(null)} className="mt-2 flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper">I checked BaseScan — unlock</button>
        </div>}

        {!account ? (
          <button type="button" disabled={connecting} onClick={() => void connect()} className="btn mt-5 w-full disabled:opacity-50">{connecting ? <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> : <Wallet size={16} aria-hidden="true" />}{connecting ? "Connecting…" : "Connect wallet"}</button>
        ) : !onBase ? (
          <button type="button" onClick={() => void switchToBase().catch((error) => setFailure(errorMessage(error)))} className="btn mt-5 w-full"><ArrowRightLeft size={16} aria-hidden="true" />Switch to Base</button>
        ) : quote && quoteFresh ? (
          TRADING_ENABLED
            ? <button type="button" disabled={busy || Boolean(unknownOutcome)} onClick={() => void executeSwap()} className="btn mt-5 w-full disabled:opacity-50">{busy ? <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> : <Check size={16} aria-hidden="true" />} {busy ? "Processing…" : "Confirm swap in wallet"}</button>
            : <button type="button" disabled className="btn mt-5 w-full cursor-not-allowed opacity-50"><Ban size={16} aria-hidden="true" />Trading not enabled</button>
        ) : (
          <button type="button" disabled={loadingQuote || loadingTokens || !to || busy} onClick={() => void getQuote()} className="btn mt-5 w-full disabled:opacity-50">{loadingQuote ? <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> : <ReceiptText size={16} aria-hidden="true" />}{loadingQuote ? "Finding a route…" : "Get swap quote"}</button>
        )}
        {quote && <button type="button" onClick={() => void getQuote()} disabled={loadingQuote || busy} className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-1.5 text-center text-[11px] text-mute underline underline-offset-4 hover:text-paper"><RefreshCw size={14} aria-hidden="true" className={loadingQuote ? "animate-spin" : ""} />Refresh quote</button>}
        <p className="mt-4 flex items-start justify-center gap-1.5 text-center text-[10px] leading-5 text-faint"><Clock size={14} aria-hidden="true" className="mt-0.5 shrink-0" /><span>Base gas is paid in ETH. Quotes expire after 30 seconds and auto-refresh while inputs are unchanged. Review the exact transaction in your wallet before signing.</span></p>
      </section>

      <aside className="space-y-5">
        <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
          <div className="flex items-center justify-between"><h3 className="flex items-center gap-2 text-[15px] font-semibold"><ReceiptText size={16} aria-hidden="true" className="text-mute" />Quote details</h3>{quote && <QuoteCountdown quoteAt={quoteAt} />}</div>
          {!quote ? <p className="mt-4 flex items-start gap-2 text-[12px] leading-6 text-mute"><ReceiptText size={14} aria-hidden="true" className="mt-1 shrink-0" /><span>Your estimated output, minimum received amount, and route fees will appear here after a live quote is returned. PLUCO fee 0%; LI.FI routing fee typically ~0.25%, included in the quote.</span></p> : (
            <div className="mt-4 space-y-3 text-[12px]">
              <div className="flex justify-between gap-4"><span className="text-mute">Expected output (exact)</span><span className="num break-all text-right text-paper">{formatUnits(BigInt(quote.estimate.toAmount), to?.decimals || 18)} {to?.symbol}</span></div>
              <div className="flex justify-between gap-4"><span className="text-mute">Minimum received (exact, {slippage}% slippage)</span><span className="num break-all text-right text-paper">{formatUnits(BigInt(quote.estimate.toAmountMin), to?.decimals || 18)} {to?.symbol}</span></div>
              {from.address !== NATIVE && quote.estimate.approvalAddress ? <div className="flex justify-between gap-4"><span className="text-mute">Approval spender</span><span className="num break-all text-right text-paper">{quote.estimate.approvalAddress}{isLifiTrusted(quote.estimate.approvalAddress) ? " (verified LI.FI)" : " (not a verified LI.FI contract)"}</span></div> : null}
              <div className="flex justify-between gap-4"><span className="text-mute">Router destination</span><span className="num break-all text-right text-paper">{quote.transactionRequest.to}{isLifiTrusted(quote.transactionRequest.to) ? " (verified LI.FI diamond)" : " (not a verified LI.FI contract — verify the full address; signing requires contract code on Base and, for token input, that it is its own approval spender)"}</span></div>
              {from.address !== NATIVE && quote.estimate.approvalAddress && existingAllowance !== null && existingAllowance > BigInt(quote.action.fromAmount) ? (
                <div className="rounded-lg border border-amber-400/30 bg-amber-400/[.06] p-3 text-[11px] leading-5 text-amber-100">
                  Existing allowance warning: spender {quote.estimate.approvalAddress} can already pull up to {formatUnits(existingAllowance, from.decimals)} {from.symbol} — more than this swap needs. That excess persists until revoked.
                  <button type="button" disabled={busy || Boolean(unknownOutcome)} onClick={() => void revokeApproval({ token: from.address, symbol: from.symbol, spender: quote.estimate.approvalAddress! })} className="mt-2 flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper disabled:opacity-50">Revoke allowance (approve 0)</button>
                </div>
              ) : null}
              <div className="flex justify-between gap-4"><span className="text-mute">Slippage</span><span>{slippage}%</span></div>
              {(() => {
                const inUsd = (priceFor(priceFeed, from.address)?.priceUsd ?? Number(from.priceUSD)) * Number(amount);
                const outUsd = (to ? priceFor(priceFeed, to.address)?.priceUsd ?? Number(to.priceUSD) : NaN) * Number(displayAmount(quote.estimate.toAmount, to?.decimals || 18, 18).replace(/,/g, ""));
                if (!Number.isFinite(inUsd) || !Number.isFinite(outUsd) || inUsd <= 0 || outUsd <= 0) return null;
                const impact = (1 - outUsd / inUsd) * 100;
                return <div className="flex justify-between gap-4"><span className="text-mute">Price impact (est.)</span><span className={impact >= 3 ? "text-red-300" : undefined}>{impact.toFixed(2)}%{impact < 0 ? " (in your favour)" : ""}</span></div>;
              })()}
              <div className="h-px bg-line" />
              <div className="flex justify-between gap-4"><span className="text-mute">Routing</span><span>{quote.toolDetails?.name || "LI.FI route"}</span></div>
              {(quote.estimate.feeCosts || []).map((fee, index) => <div key={index} className="flex justify-between gap-4"><span className="text-mute">{fee.name || "Route fee"}</span><span>{fee.amountUSD ? money(fee.amountUSD) : fee.amount && fee.token ? displayAmount(fee.amount, fee.token.decimals) + " " + fee.token.symbol : "Included in quote"}</span></div>)}
              {!(quote.estimate.feeCosts || []).length ? <div className="flex justify-between gap-4"><span className="text-mute">LI.FI routing fee</span><span>~0.25% est., included in quote</span></div> : null}
              <div className="flex justify-between gap-4"><span className="text-mute">PLUCO fee</span><span>0%</span></div>
              {(quote.estimate.gasCosts || []).map((gas, index) => <div key={"gas-" + index} className="flex justify-between gap-4"><span className="text-mute">Estimated gas</span><span>{gas.amountUSD ? money(gas.amountUSD) : gas.estimate && gas.token ? displayAmount(gas.estimate, gas.token.decimals) + " " + gas.token.symbol : "Wallet estimate"}</span></div>)}
              <p className="pt-2 text-[10px] leading-5 text-faint">PLUCO fee is 0%. The LI.FI routing fee is typically ~0.25%, charged by LI.FI and already included in this quote — the exact amount is the route fee above when LI.FI itemizes it. Market prices are indicative. This router quote is the execution estimate. Venue and network fees may apply.</p>
            </div>
          )}
        </section>

        {!hideAssets && <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
          <div className="flex items-center justify-between"><h3 className="flex items-center gap-2 text-[15px] font-semibold"><Coins size={16} aria-hidden="true" className="text-mute" />Base assets</h3><span className="text-[10px] text-mute">{CURATED_TOKENS.length} curated · {Math.max(0, tokens.length - CURATED_TOKENS.length)} more discovered</span></div>
          <p className="mt-2 text-[11px] leading-5 text-mute">Curated assets from the routing provider. The list is not a complete registry of Base tokens; use contract lookup for other assets.</p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            {(showAllAssets ? CURATED_TOKENS : CURATED_TOKENS.slice(0, 8)).map((token) => {
              const live = priceFor(priceFeed, token.address);
              return <div key={token.address} className="rounded-lg border border-line bg-ink p-3 hover:border-line-strong">
                <Link href={tokenPagePath(token)} className="block" aria-label={token.symbol + " price and data"}>
                  <p className="flex items-center gap-2 text-[13px] font-medium text-paper"><TokenIcon symbol={token.symbol} address={token.address} size={36} chain="base" />{token.symbol}</p>
                  <p className="mt-1.5 text-[12px] text-paper"><LivePrice price={live} /></p>
                  <p className="mt-1 flex items-center gap-1 text-[10px] text-faint">24h <Change24h price={live} /></p>
                  {live?.liquidityUsd ? <p className="mt-1 text-[10px] leading-4 text-faint">Liquidity {compactMoney(live.liquidityUsd)} · Vol {compactMoney(live.volume24h)}</p> : null}
                  {live?.marketCap ? <p className="mt-1 text-[10px] leading-4 text-faint">MCap {compactMoney(live.marketCap)} · FDV {compactMoney(live.fdv)}</p> : null}
                </Link>
                <button type="button" onClick={() => { setTo(tokens.find((t) => t.address.toLowerCase() === token.address.toLowerCase()) ?? { address: token.address, chainId: BASE, symbol: token.symbol, name: token.name, decimals: token.decimals, verificationStatus: "verified" }); setQuote(null); }} className="mt-2 inline-flex min-h-[44px] items-center text-[11px] text-paper underline underline-offset-4" aria-label={"Trade to " + token.symbol}>Trade {token.symbol}</button>
              </div>;
            })}
          </div>
          <p className="mt-3 flex flex-wrap items-center gap-x-2 text-[9px] leading-4 text-faint"><LiveIndicator feed={priceFeed} /><span>· DexScreener Base pools, CoinGecko fills gaps. Reference prices; swap quotes may differ.</span></p>
          {loadingTokens && <p className="mt-3 flex items-center gap-2 text-[11px] text-mute"><Loader2 size={14} aria-hidden="true" className="animate-spin" />Loading curated token data…</p>}
          <div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={() => setShowAllAssets((v) => !v)} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line px-4 text-[11px] text-paper">{showAllAssets ? "Show fewer assets" : "Show all " + CURATED_TOKENS.length + " assets"}</button><button type="button" onClick={() => { setShowPicker("to"); setQuery(""); }} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line px-4 text-[11px] text-paper"><Search size={14} aria-hidden="true" />Browse tokens</button></div>
        </section>}

        <section className="rounded-xl border border-line p-4">
          <p className="flex items-center gap-1.5 text-[11px] font-medium text-paper"><ShieldCheck size={14} aria-hidden="true" />Token address is identity.</p>
          <p className="mt-1 text-[10px] leading-5 text-mute">Names and symbols can be copied. Verify the full contract address independently. Unverified tokens can be malicious or illiquid; a price or logo is not proof of safety.</p>
          <a href="https://docs.li.fi/faqs/token-support" target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-11 items-center gap-1 text-[10px] text-mute underline underline-offset-4">Token coverage and risk notes <ExternalLink size={14} aria-hidden="true" /></a>
        </section>
      </aside>

      {showPicker && <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/75 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label="Choose a Base token" onClick={() => setShowPicker(null)}>
        <div ref={pickerRef} className="max-h-[calc(100dvh-2rem)] w-full max-w-[460px] overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
          <div className="flex items-center justify-between"><div><h3 className="text-[17px] font-semibold">Choose {showPicker === "from" ? "pay" : "receive"} token</h3><LiveIndicator feed={priceFeed} /></div><button type="button" onClick={() => setShowPicker(null)} aria-label="Close token picker" className="focus-ring touch-target grid h-8 w-8 place-items-center rounded-full text-mute transition hover:text-paper"><X size={16} aria-hidden="true" /></button></div>
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-line bg-ink px-3"><Search size={14} aria-hidden="true" className="text-faint" /><input autoFocus aria-label="Search tokens by name, symbol or address" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, symbol or address" className="h-11 min-w-0 flex-1 bg-transparent text-[12px] outline-none" /></div>
          <div className="mt-3 max-h-[300px] overflow-y-auto divide-y divide-line">
            {filtered.map((token) => <div key={token.address} className="flex items-center gap-1"><button type="button" onClick={() => selectToken(token)} className="flex min-w-0 flex-1 items-center justify-between gap-3 py-3 text-left hover:bg-paper/[.04]"><span className="min-w-0"><span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-paper"><TokenIcon symbol={token.symbol} address={token.address} size={36} logoUrl={token.logoURI} chain="base" /><span className="shrink-0">{token.symbol}</span> <span title={token.name} className="min-w-0 truncate font-normal text-mute">{token.name}</span></span><span className="mt-1 block truncate text-[9px] text-faint">{token.address}</span></span><span className="shrink-0 text-right">
                <span className="block text-[12px] text-paper"><LivePrice price={priceFor(priceFeed, token.address)} /></span>
                <span className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-mute"><Change24h price={priceFor(priceFeed, token.address)} />{token.verificationStatus === "verified" ? <BadgeCheck size={14} aria-hidden="true" /> : <TriangleAlert size={14} aria-hidden="true" />}</span>
              </span></button>{tokenBySlug(token.symbol) && tokenBySlug(token.symbol)?.address.toLowerCase() === token.address.toLowerCase() ? <Link href={tokenPagePath(tokenBySlug(token.symbol)!)} aria-label={token.symbol + " price and data"} className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full text-mute hover:text-paper"><ChartColumn size={16} aria-hidden="true" /></Link> : null}</div>)}
            {!filtered.length && <p className="flex flex-col items-center gap-2 py-5 text-center text-[11px] text-mute"><SearchX size={18} aria-hidden="true" />{loadingTokens ? "Loading the token list from Base…" : failure ? "Token list could not be loaded. " + failure : "No curated token matched. Add a contract address below."}</p>}
          </div>
          <div className="mt-4 border-t border-line pt-4"><label htmlFor="custom-token-address" className="text-[11px] text-mute">Custom Base token address</label><div className="mt-2 flex gap-2"><input id="custom-token-address" value={customAddress} onChange={(event) => setCustomAddress(event.target.value)} placeholder="0x…" className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 text-[11px] outline-none" /><button type="button" onClick={() => void addCustomToken()} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line px-3 text-[11px] hover:bg-paper/[.06]"><ScanSearch size={14} aria-hidden="true" />Inspect</button></div><p className="mt-2 text-[9px] leading-4 text-faint">Custom tokens are marked unverified. Inspection reads metadata from Base; it does not certify safety or liquidity.</p></div>
        </div>
      </div>}
    </div>
  );
}
