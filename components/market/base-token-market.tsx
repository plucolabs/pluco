"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrowserProvider, Contract, formatUnits, getAddress, parseUnits, ZeroAddress, type Eip1193Provider } from "ethers";
import { assertBaseAndAccount, capGasLimit, classifyTxError, toAmountMinMatchesSlippage } from "@/lib/tx-errors";
import { ArrowDownToLine, ArrowDownUp, ArrowRightLeft, ArrowUpFromLine, BadgeCheck, Ban, Check, ChartColumn, ChevronDown, CircleAlert, Clock, Coins, ExternalLink, Loader2, LoaderCircle, Percent, ReceiptText, RefreshCw, ScanSearch, Search, SearchX, ShieldCheck, SlidersHorizontal, TriangleAlert, Wallet, X } from "lucide-react";
import { TokenIcon } from "@/components/ui/token-icon";
import { useWallet } from "@/components/account/wallet-provider";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { approveExactAmount, baseProvider, readEthBalance, readToken, revokeAllowance } from "@/lib/wallet/assets";
import {
  MAX_TOKEN_NAME_LENGTH,
  MAX_TOKEN_SYMBOL_LENGTH,
  isAllowlistedLifiRouter,
  isAllowlistedLifiSpender,
  isExplicitlyVerified,
  materiallyWorseQuote,
  priceImpactGate,
  quoteSnapshotMatches,
  rankTokenMatches,
  sanitizeTokenText,
  truncateDecimal,
  type ImpactGate,
  type QuoteSnapshot,
} from "@/lib/wallet/trader-safety";
import Link from "next/link";
import { CURATED_TOKENS, tokenBySlug, tokenPagePath } from "@/lib/tokens";
import { priceFor, useTokenPrices, usdValue } from "@/lib/token-prices";
import { Change24h, LiveIndicator, LivePrice } from "@/components/market/live-price";
import { formatUsdValue } from "@/lib/market/format";

const API = "https://li.quest/v1";
const BASE = 8453;
// Trading is live. The env var remains only as an emergency kill switch.
const TRADING_ENABLED = process.env.NEXT_PUBLIC_TRADING_ENABLED !== "false";
const NATIVE = ZeroAddress;
/**
 * LI.FI router/spender hard allowlist (lib/wallet/trader-safety):
 * verified 2026-12-28 against https://li.quest/v1/chains for Base
 * (8453) — diamondAddress, permit2, permit2Proxy. The transaction
 * destination must be the diamond and any approval spender must be
 * one of those three; every other router/spender is rejected by
 * default. Arbitrary calldata is never trusted.
 */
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
    // Truncate, never round: a receive/balance display must not show
    // more than the quote/balance actually holds.
    return truncateDecimal(formatUnits(BigInt(value), decimals), precision);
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
    ? formatUsdValue(n, { minimumFractionDigits: 0, maximumFractionDigits: n > 0 && n < 1 ? 6 : 2 }) ?? "—"
    : "—";
}
function compactMoney(value?: number) {
  return value && value > 0 ? formatUsdValue(value, { compact: true }) ?? "—" : "—";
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
  const { account, provider, onBase, switchToBase, connecting } = useWallet();
  const [tokens, setTokens] = useState<Token[]>([nativeToken]);
  const [from, setFrom] = useState<Token>(nativeToken);
  const [to, setTo] = useState<Token | null>(() => {
    const preset = presetToSymbol ? CURATED_TOKENS.find((t) => t.symbol.toLowerCase() === presetToSymbol.toLowerCase()) : undefined;
    // /trade/eth presets ETH -> USDC (never ETH -> ETH).
    const target = preset?.symbol === "ETH"
      ? CURATED_TOKENS.find((t) => t.symbol === "USDC")
      : preset;
    return target ? { address: target.address, chainId: BASE, symbol: target.symbol, name: target.name, decimals: target.decimals, verificationStatus: "verified" } : null;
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
  const [pendingApproval, setPendingApproval] = useState<{ token: string; symbol: string; spender: string; amount: bigint; account: string; decimals: number } | null>(null);
  const [quoteSnapshot, setQuoteSnapshot] = useState<QuoteSnapshot | null>(null);
  const [quoteImpact, setQuoteImpact] = useState<ImpactGate | null>(null);
  const [needsFreshReview, setNeedsFreshReview] = useState(false);
  const [impactConfirmed, setImpactConfirmed] = useState(false);
  const [showConnect, setShowConnect] = useState(false);
  const quoteGeneration = useRef(0);
  const quoteRef = useRef<Quote | null>(null);
  const [existingAllowance, setExistingAllowance] = useState<bigint | null>(null);
  const priceFeed = useTokenPrices();
  const priceFeedRef = useRef(priceFeed);
  priceFeedRef.current = priceFeed;
  const requestId = useRef(0);

  const browser = useMemo(() => provider ? new BrowserProvider(provider as unknown as Eip1193Provider) : null, [provider]);
  // Anything not explicitly verified is unverified and needs the ack.
  const unverified = !isExplicitlyVerified(from.verificationStatus) ||
    (to !== null && !isExplicitlyVerified(to.verificationStatus));
  const filtered = useMemo(() => {
    if (!query.trim()) return tokens.slice(0, 80);
    // Exact address/symbol first; a copycat symbol never outranks it.
    return rankTokenMatches(tokens, query).slice(0, 80);
  }, [tokens, query]);

  // Any input/account change bumps the generation and drops the quote:
  // a quote is bound to its snapshot and can never execute against
  // different inputs.
  const invalidateQuote = useCallback(() => {
    quoteGeneration.current += 1;
    quoteRef.current = null;
    setQuote(null);
    setQuoteSnapshot(null);
    setQuoteImpact(null);
    setNeedsFreshReview(false);
    setImpactConfirmed(false);
  }, []);
  const previousAccount = useRef<string | null>(account);
  useEffect(() => {
    if (previousAccount.current !== account) {
      previousAccount.current = account;
      invalidateQuote();
      setExistingAllowance(null);
    }
  }, [account, invalidateQuote]);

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
    const target = customAddress.trim();
    if (!validAddress(target) || target.toLowerCase() === NATIVE.toLowerCase()) {
      setFailure("Enter a valid Base token contract address (not the zero address).");
      return;
    }
    // Already listed (curated/discovered): select that row with its
    // real verification status instead of re-marking it custom.
    const existing = tokens.find((item) => item.address.toLowerCase() === target.toLowerCase());
    if (existing) {
      selectToken(existing);
      setCustomAddress("");
      setFailure("");
      return;
    }
    try {
      // Metadata read through the Base RPC directly — no wallet needed,
      // and never trusted from the connected wallet's network.
      const contract = new Contract(getAddress(target), ERC20_ABI, baseProvider());
      const [name, symbol, decimals] = await Promise.all([
        contract.name() as Promise<string>,
        contract.symbol() as Promise<string>,
        contract.decimals() as Promise<bigint>,
      ]);
      const precision = Number(decimals);
      const cleanSymbol = sanitizeTokenText(symbol, MAX_TOKEN_SYMBOL_LENGTH);
      const cleanName = sanitizeTokenText(name, MAX_TOKEN_NAME_LENGTH);
      if (!cleanSymbol || !Number.isInteger(precision) || precision < 0 || precision > 36) {
        throw new Error("This contract did not return valid ERC-20 metadata.");
      }
      const token: Token = {
        address: getAddress(target), chainId: BASE,
        name: cleanName || cleanSymbol, symbol: cleanSymbol,
        decimals: precision, verificationStatus: "unverified",
      };
      setTokens((current) => [token, ...current.filter((item) => item.address.toLowerCase() !== target.toLowerCase())]);
      setFailure("");
      setCustomAddress("");
      // Selected directly by address into the picker side that asked.
      selectToken(token);
    } catch (error) {
      setFailure(errorMessage(error));
    }
    // selectToken is a hoisted function declaration below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customAddress, tokens, showPicker, from, to]);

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
    // Without a wallet the quote is indicative only: snapshot account
    // is null, execution is blocked, and connecting invalidates it.
    let rawAmount: bigint;
    try { rawAmount = parseUnits(amount, from.decimals); }
    catch { setFailure("Enter a valid amount using the selected token's decimal precision."); return; }
    if (rawAmount <= 0n) { setFailure("Amount must be greater than zero."); return; }
    const slippageBps = Math.round(Math.min(3, Math.max(0.1, Number(slippage) || 0.5)) * 100);
    const snapshot: QuoteSnapshot = {
      account: account ?? null,
      fromAddress: from.address,
      toAddress: to.address,
      rawAmount: rawAmount.toString(),
      slippageBps,
      acknowledgeUnverified,
    };
    const generation = quoteGeneration.current;
    // Quote age runs from fetch start (decimals check included).
    const fetchStartedAt = Date.now();
    // Discovered-token decimals are provider-supplied; verify onchain
    // before quoting, since wrong decimals misstate every amount.
    try {
      const rpc = baseProvider();
      for (const selected of [from, to]) {
        if (selected.address === NATIVE) continue;
        const onchain = Number(await new Contract(selected.address, ERC20_ABI, rpc).decimals());
        if (!Number.isInteger(onchain) || onchain < 0 || onchain > 36) throw new Error("bad decimals");
        if (onchain !== selected.decimals) {
          invalidateQuote();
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
      quoteRef.current = null;
      setQuote(null);
      setQuoteSnapshot(null);
      setQuoteImpact(null);
      setNeedsFreshReview(false);
      setImpactConfirmed(false);
    }
    try {
      const params = new URLSearchParams({
        fromChain: String(BASE),
        toChain: String(BASE),
        fromToken: from.address,
        toToken: to.address,
        fromAmount: rawAmount.toString(),
        fromAddress: account ?? NATIVE,
        slippage: String(slippageBps / 10_000),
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
          !toAmountMinMatchesSlippage(BigInt(result.estimate.toAmount), BigInt(result.estimate.toAmountMin), slippageBps) ||
          // Hard allowlist: destination must be the verified LI.FI
          // diamond; any approval spender must be diamond/Permit2/
          // Permit2Proxy. Unknown routers are rejected, full stop.
          !isAllowlistedLifiRouter(result.transactionRequest.to) ||
          (result.estimate.approvalAddress !== undefined &&
            !isAllowlistedLifiSpender(result.estimate.approvalAddress)) ||
          (from.address !== NATIVE && !isAllowlistedLifiSpender(result.estimate.approvalAddress)) ||
          result.action?.fromToken?.verificationStatus === "flagged" || result.action?.toToken?.verificationStatus === "flagged") {
        throw new Error("The routing provider returned an incomplete or non-Base quote. No transaction can be sent.");
      }
      if (current !== requestId.current || generation !== quoteGeneration.current) return;
      // Reference valuation only from trusted prices for explicitly
      // verified tokens; discovered/unverified tokens get the
      // no-reference gate, never a provider-supplied price.
      const referenceUsd = (token: Token, raw: bigint) => {
        if (!isExplicitlyVerified(token.verificationStatus)) return null;
        const price = priceFor(priceFeedRef.current, token.address)?.priceUsd ?? Number(token.priceUSD);
        if (!Number.isFinite(price) || price <= 0) return null;
        const value = Number(formatUnits(raw, token.decimals)) * price;
        return Number.isFinite(value) ? value : null;
      };
      const impact = priceImpactGate(
        referenceUsd(from, rawAmount),
        referenceUsd(to, BigInt(result.estimate.toAmount))
      );
      const previous = quoteRef.current;
      const worse = Boolean(silent && previous && materiallyWorseQuote(
        {
          router: previous.transactionRequest.to,
          spender: previous.estimate.approvalAddress ?? null,
          toAmount: BigInt(previous.estimate.toAmount),
          toAmountMin: BigInt(previous.estimate.toAmountMin),
        },
        {
          router: result.transactionRequest.to,
          spender: result.estimate.approvalAddress ?? null,
          toAmount: BigInt(result.estimate.toAmount),
          toAmountMin: BigInt(result.estimate.toAmountMin),
        }
      ));
      quoteRef.current = result;
      setQuote(result);
      setQuoteSnapshot(snapshot);
      setQuoteImpact(impact);
      setQuoteAt(fetchStartedAt);
      if (worse) {
        // Never silently swap in worse terms: flag for fresh review
        // and block execution until the user re-reviews.
        setNeedsFreshReview(true);
        setImpactConfirmed(false);
        setNotice("The refreshed quote is worse than the one you reviewed (output, minimum, router or spender changed). Review the new quote details and confirm before signing.");
      } else if (!silent) {
        setNeedsFreshReview(false);
      }
    } catch (error) {
      // A silent refresh failure keeps the still-fresh quote on screen;
      // it expires on schedule and signing stays blocked after that.
      if (current === requestId.current && !silent) setFailure(errorMessage(error));
    } finally {
      if (current === requestId.current) setLoadingQuote(false);
    }
  }, [account, acknowledgeUnverified, amount, from, invalidateQuote, slippage, to, unverified]);

  const revokeApproval = useCallback(async (target: { token: string; symbol: string; spender: string; account: string; decimals: number }) => {
    if (!browser || !account || inFlight.current || unknownOutcome) {
      if (unknownOutcome) setFailure("A previous transaction outcome is unknown — check BaseScan and unlock below before sending another transaction.");
      return;
    }
    if (target.account.toLowerCase() !== account.toLowerCase()) {
      setFailure("That approval belongs to a different account (" + target.account + "). Reconnect that account to revoke it.");
      return;
    }
    if (!isAllowlistedLifiSpender(target.spender)) {
      setFailure("Spender " + target.spender + " is not a verified LI.FI contract, so this panel will not sign a revoke for it. Revoke it from a trusted allowance manager after verifying the full address.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setFailure("");
    try {
      const signer = await browser.getSigner();
      const assertNow = async () => {
        const [network, address] = await Promise.all([browser.getNetwork(), signer.getAddress()]);
        assertBaseAndAccount(network.chainId, address, account);
      };
      await assertNow();
      setNotice("Confirm revoking the " + target.symbol + " allowance for spender " + target.spender + " (approve 0) in your wallet.");
      const result = await revokeAllowance({
        signer,
        account,
        tokenAddress: target.token,
        spender: target.spender,
        assertBeforeSign: assertNow,
        onSubmitted: (hash) => {
          setTxHash(hash);
          setNotice("Revoke submitted. Waiting for Base confirmation…");
        },
      });
      setPendingApproval(null);
      setExistingAllowance(0n);
      setNotice(result.txHash
        ? "Allowance revoked and re-read as zero. " + target.spender + " can no longer pull your " + target.symbol + "."
        : "No allowance remains for " + target.spender + " — nothing to revoke.");
    } catch (error) {
      const classified = classifyTxError(error, "The revoke did not go through.");
      if (classified.kind === "receipt-timeout") {
        setUnknownOutcome({ hash: classified.txHash });
        if (classified.txHash) setTxHash(classified.txHash);
      }
      setFailure(classified.message);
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
      invalidateQuote();
      setFailure("This quote has expired. Request a fresh quote before signing.");
      return;
    }
    // Snapshot binding: account, pair, raw amount, slippage and the
    // unverified ack must be exactly what the quote was taken under.
    let currentRaw: bigint | null = null;
    try { currentRaw = parseUnits(amount, from.decimals); } catch { currentRaw = null; }
    const currentSnapshot: QuoteSnapshot = {
      account,
      fromAddress: from.address,
      toAddress: to?.address ?? "",
      rawAmount: currentRaw?.toString() ?? "",
      slippageBps: Math.round(Math.min(3, Math.max(0.1, Number(slippage) || 0.5)) * 100),
      acknowledgeUnverified,
    };
    if (!quoteSnapshot || !quoteSnapshotMatches(quoteSnapshot, currentSnapshot)) {
      invalidateQuote();
      setFailure("Inputs changed since this quote was taken (account, tokens, amount, slippage or acknowledgement). Request a fresh quote — nothing was sent.");
      return;
    }
    if (unverified && !acknowledgeUnverified) {
      setFailure("Acknowledge the unverified-token risk before signing.");
      return;
    }
    if (needsFreshReview) {
      setFailure("The refreshed quote is worse than the one you reviewed. Review the new terms and confirm them before signing.");
      return;
    }
    if (quoteImpact && (quoteImpact.level === "confirm" || quoteImpact.level === "no-reference") && !impactConfirmed) {
      setFailure(quoteImpact.level === "confirm"
        ? "Price impact/deviation is above 5%. Confirm that separately below before signing."
        : "No trusted reference price exists for this pair (illiquid or discovered token). Confirm that separately below before signing.");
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
      // Hard allowlist, re-checked at signing: destination is the
      // verified LI.FI diamond; spender is diamond/Permit2/Proxy.
      if (!isAllowlistedLifiRouter(routerTo)) {
        throw new Error("Router " + routerTo + " is not the verified LI.FI diamond on Base. Nothing was approved or sent — request a fresh quote.");
      }
      if (spender && !isAllowlistedLifiSpender(spender)) {
        throw new Error("Approval spender " + spender + " is not a verified LI.FI contract (diamond/Permit2). Nothing was approved — request a fresh quote.");
      }
      if (from.address !== NATIVE && (!spender || spender === ZeroAddress)) {
        throw new Error("The quote did not provide a valid approval spender. No approval was requested.");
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
            " (verified LI.FI contract on Base); allowance is exactly " +
            formatUnits(required, from.decimals) + " " + from.symbol + ", not unlimited. " +
            "The approval persists until spent or revoked, including if you abandon the swap — a revoke button will appear here."
          );
          // Bound to this account/decimals before signing, so the
          // revoke path exists even if the outcome is unknown.
          setPendingApproval({ token: from.address, symbol: from.symbol, spender, amount: required, account, decimals: from.decimals });
          await approveExactAmount({
            signer,
            account,
            tokenAddress: from.address,
            spender,
            amount: required,
            assertBeforeSign: assertNow,
            onSubmitted: (hash) => {
              setTxHash(hash);
              setNotice("Token approval submitted. Waiting for Base confirmation…");
            },
          });
          setExistingAllowance(required);
          await assertNow();
          // Approval changes wallet state and can take longer than the quote lifetime.
          // Never execute the pre-approval transaction after waiting for approval.
          invalidateQuote();
          setNotice("Token approval confirmed on Base for spender " + spender + " and re-read onchain. That approval persists until the swap spends it or you revoke it. Request a fresh quote before the swap; no swap has been sent. If you abandon this swap, revoke the allowance below.");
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
      // Gas+balance for the swap itself, both input kinds.
      if (gasPrice && ethBalance < (from.address === NATIVE ? required : 0n) + gasLimit * gasPrice) {
        throw new Error(from.address === NATIVE
          ? "ETH amount plus estimated Base gas exceeds your balance. Nothing was sent."
          : "Estimated Base gas exceeds your ETH balance. Nothing was sent.");
      }
      if (Date.now() - quoteAt > 30_000) throw new Error("The quote expired before signing. Request a fresh quote; no swap was sent.");
      await assertNow();
      setNotice(
        "Confirm the quoted swap in your wallet. Destination (router): " + routerTo +
        " (verified LI.FI diamond on Base)." +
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
      invalidateQuote();
      setAmount("");
    } catch (error) {
      const classified = classifyTxError(error, "The swap did not go through.");
      if (classified.kind === "receipt-timeout") {
        setUnknownOutcome({ hash: classified.txHash });
        if (classified.txHash) setTxHash(classified.txHash);
      }
      setFailure(classified.message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [account, acknowledgeUnverified, amount, browser, from, impactConfirmed, invalidateQuote, needsFreshReview, provider, quote, quoteAt, quoteImpact, quoteSnapshot, slippage, to, unknownOutcome, unverified]);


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
    invalidateQuote();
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
            <input id="swap-amount" inputMode="decimal" value={amount} onChange={(event) => { setAmount(event.target.value); invalidateQuote(); }} placeholder="0.0" className="min-w-0 flex-1 bg-transparent text-[30px] font-medium tracking-tight text-paper outline-none placeholder:text-faint" />
            <button type="button" onClick={() => { setShowPicker("from"); setQuery(""); }} className="inline-flex shrink-0 items-center gap-2 rounded-full border border-line bg-surface-2 px-3 py-2 text-[13px] font-medium hover:border-line-strong">
              <TokenIcon symbol={from.symbol} address={from.address} size={28} logoUrl={isExplicitlyVerified(from.verificationStatus) ? from.logoURI : undefined} unverified={!isExplicitlyVerified(from.verificationStatus)} chain="base" />{from.symbol}<ChevronDown size={14} aria-hidden="true" />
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
          <button type="button" aria-label="Reverse swap tokens" onClick={() => { if (to) { setFrom(to); setTo(from); invalidateQuote(); setAcknowledgeUnverified(false); } }} className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-body transition hover:border-line-strong hover:text-paper">
            <ArrowDownUp size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="rounded-xl border border-line bg-ink p-4">
          <div className="flex items-center justify-between text-[11px] text-mute"><span className="inline-flex items-center gap-1.5"><ArrowDownToLine size={14} aria-hidden="true" />You receive</span><span className="inline-flex items-center gap-1.5"><Wallet size={14} aria-hidden="true" />Balance: {toBalance} {to?.symbol || ""}</span></div>
          <div className="mt-3 flex items-center gap-3">
            <div title={quote ? displayAmount(quote.estimate.toAmount, to?.decimals || 18) : undefined} className="num min-w-0 flex-1 truncate text-[30px] font-medium tracking-tight text-paper">{quote ? displayAmount(quote.estimate.toAmount, to?.decimals || 18) : "—"}</div>
            <button type="button" onClick={() => { setShowPicker("to"); setQuery(""); }} className="inline-flex shrink-0 items-center gap-2 rounded-full border border-line bg-surface-2 px-3 py-2 text-[13px] font-medium hover:border-line-strong">
              {to ? <TokenIcon symbol={to.symbol} address={to.address} size={28} logoUrl={isExplicitlyVerified(to.verificationStatus) ? to.logoURI : undefined} unverified={!isExplicitlyVerified(to.verificationStatus)} chain="base" /> : null}{to?.symbol || "Choose"}<ChevronDown size={14} aria-hidden="true" />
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
          <select id="swap-slippage" value={slippage} onChange={(event) => { setSlippage(event.target.value); invalidateQuote(); }} className="h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper outline-none">
            <option value="0.3">0.3%</option><option value="0.5">0.5%</option><option value="1">1.0%</option><option value="2">2.0%</option><option value="3">3.0%</option>
          </select>
        </div>

        {unverified && <div className="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/[.06] p-3 text-[11px] leading-5 text-amber-100"><div className="flex gap-2"><TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" />A selected token is not explicitly verified (anything not verified is treated as unverified). Confirm the full contract address{!isExplicitlyVerified(from.verificationStatus) ? " — pay: " + from.address : ""}{to && !isExplicitlyVerified(to.verificationStatus) ? " — receive: " + to.address : ""} — and understand the risk before trading. Its logo is not shown; a copied logo proves nothing.</div><label className="mt-3 flex min-h-11 items-start gap-2 py-2 text-amber-50"><input type="checkbox" checked={acknowledgeUnverified} onChange={(event) => { setAcknowledgeUnverified(event.target.checked); invalidateQuote(); }} className="mt-0.5 accent-white" /><span>I understand this token is unverified and may be unsafe or illiquid.</span></label></div>}
        {failure && <p role="alert" className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-400/25 bg-red-400/[.06] p-3 text-[12px] leading-5 text-red-200"><CircleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{failure}</span></p>}
        {txHash && <p className="mt-3 text-[11px]"><a href={"https://basescan.org/tx/" + txHash} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-mute underline underline-offset-4">View transaction on BaseScan<ExternalLink size={14} aria-hidden="true" /></a></p>}
        {notice && <p role="status" className="mt-4 flex items-start gap-2.5 rounded-lg border border-line bg-paper/[.04] p-3 text-[12px] leading-5 text-body"><Check size={16} aria-hidden="true" className="mt-0.5 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{notice}</span></p>}
        {pendingApproval && <div role="alert" className="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/[.06] p-3 text-[12px] leading-5 text-amber-100">
          <span className="break-all">Persistent approval: {pendingApproval.spender} can pull up to {formatUnits(pendingApproval.amount, pendingApproval.decimals)} {pendingApproval.symbol} from {pendingApproval.account} until the swap spends it or you revoke it. If you abandon this swap, revoke it now.</span>
          <button type="button" disabled={busy || Boolean(unknownOutcome)} onClick={() => void revokeApproval(pendingApproval)} className="mt-2 flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper disabled:opacity-50">Revoke allowance (approve 0)</button>
        </div>}
        {unknownOutcome && <div role="alert" className="mt-4 rounded-lg border border-red-400/25 bg-red-400/[.06] p-3 text-[12px] leading-5 text-red-200">
          <span className="break-all">Transaction submitted, outcome unknown — check BaseScan before retrying. Signing stays locked until you confirm you checked.{unknownOutcome.hash ? " Tx: " + unknownOutcome.hash : ""}</span>
          <button type="button" onClick={() => setUnknownOutcome(null)} className="mt-2 flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper">I checked BaseScan — unlock</button>
        </div>}

        {quote && needsFreshReview ? (
          <div role="alert" className="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/[.06] p-3 text-[12px] leading-5 text-amber-100">
            <span className="break-all">Refreshed quote changed for the worse. New minimum received: {formatUnits(BigInt(quote.estimate.toAmountMin), to?.decimals || 18)} {to?.symbol}; router {quote.transactionRequest.to}{quote.estimate.approvalAddress ? "; spender " + quote.estimate.approvalAddress : ""}. Signing is blocked until you re-review.</span>
            <button type="button" onClick={() => setNeedsFreshReview(false)} className="mt-2 flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper">I reviewed the new quote terms</button>
          </div>
        ) : null}
        {quote && quoteImpact && (quoteImpact.level === "confirm" || quoteImpact.level === "no-reference") ? (
          <div role="alert" className="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/[.06] p-3 text-[12px] leading-5 text-amber-100">
            {quoteImpact.level === "confirm"
              ? "Price impact/deviation versus the reference price is " + quoteImpact.impactPct?.toFixed(2) + "% — above 5%. You may receive materially less value than you pay."
              : "No trusted reference price exists for this pair (illiquid or discovered token), so price impact cannot be checked. The output may be worth far less than the input."}
            <label className="mt-2 flex min-h-11 items-start gap-2 py-2 text-amber-50">
              <input type="checkbox" checked={impactConfirmed} onChange={(event) => setImpactConfirmed(event.target.checked)} className="mt-0.5 accent-white" />
              <span>I understand and want to proceed at the quoted minimum received.</span>
            </label>
          </div>
        ) : null}
        {!account ? (
          <div className="mt-5 grid gap-2">
            {quote ? <p role="status" className="rounded-lg border border-line bg-paper/[.04] p-3 text-[11px] leading-5 text-body">Indicative quote only — no wallet connected, nothing can be signed. Connect a wallet and request a fresh executable quote.</p> : null}
            <button type="button" disabled={loadingQuote || loadingTokens || !to || busy} onClick={() => void getQuote()} className="btn w-full disabled:opacity-50">{loadingQuote ? <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> : <ReceiptText size={16} aria-hidden="true" />}{loadingQuote ? "Finding a route…" : "Get indicative quote"}</button>
            <button type="button" disabled={connecting} aria-expanded={showConnect} onClick={() => setShowConnect((value) => !value)} className="btn btn-secondary w-full disabled:opacity-50">{connecting ? <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> : <Wallet size={16} aria-hidden="true" />}{connecting ? "Connecting…" : "Connect wallet — choose how"}</button>
            {showConnect ? <WalletButtons /> : null}
          </div>
        ) : !onBase ? (
          <button type="button" onClick={() => void switchToBase().catch((error) => setFailure(errorMessage(error)))} className="btn mt-5 w-full"><ArrowRightLeft size={16} aria-hidden="true" />Switch to Base</button>
        ) : quote && quoteFresh ? (
          TRADING_ENABLED
            ? <button type="button" disabled={busy || Boolean(unknownOutcome) || needsFreshReview || Boolean(quoteImpact && (quoteImpact.level === "confirm" || quoteImpact.level === "no-reference") && !impactConfirmed)} onClick={() => void executeSwap()} className="btn mt-5 w-full disabled:opacity-50">{busy ? <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> : <Check size={16} aria-hidden="true" />} {busy ? "Processing…" : "Confirm swap in wallet"}</button>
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
              {from.address !== NATIVE && quote.estimate.approvalAddress ? <div className="flex justify-between gap-4"><span className="text-mute">Approval spender</span><span className="num break-all text-right text-paper">{quote.estimate.approvalAddress}{" (verified LI.FI)"}</span></div> : null}
              <div className="flex justify-between gap-4"><span className="text-mute">Router destination</span><span className="num break-all text-right text-paper">{quote.transactionRequest.to}{" (verified LI.FI diamond)"}</span></div>
              {from.address !== NATIVE && quote.estimate.approvalAddress && existingAllowance !== null && existingAllowance > BigInt(quote.action.fromAmount) ? (
                <div className="rounded-lg border border-amber-400/30 bg-amber-400/[.06] p-3 text-[11px] leading-5 text-amber-100">
                  Existing allowance warning: spender {quote.estimate.approvalAddress} can already pull up to {formatUnits(existingAllowance, from.decimals)} {from.symbol} — more than this swap needs. That excess persists until revoked.
                  <button type="button" disabled={busy || Boolean(unknownOutcome)} onClick={() => account && void revokeApproval({ token: from.address, symbol: from.symbol, spender: quote.estimate.approvalAddress!, account, decimals: from.decimals })} className="mt-2 flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper disabled:opacity-50">Revoke allowance (approve 0)</button>
                </div>
              ) : null}
              <div className="flex justify-between gap-4"><span className="text-mute">Slippage</span><span>{slippage}%</span></div>
              {quoteImpact ? (
                <div className="flex justify-between gap-4">
                  <span className="text-mute">Price impact vs reference (est.)</span>
                  <span className={quoteImpact.level === "confirm" || quoteImpact.level === "no-reference" ? "text-red-300" : quoteImpact.level === "warn" ? "text-amber-200" : undefined}>
                    {quoteImpact.impactPct === null ? "No reference price" : quoteImpact.impactPct.toFixed(2) + "%" + (quoteImpact.impactPct < 0 ? " (in your favour)" : "")}
                  </span>
                </div>
              ) : null}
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
                <button type="button" onClick={() => { setTo(tokens.find((t) => t.address.toLowerCase() === token.address.toLowerCase()) ?? { address: token.address, chainId: BASE, symbol: token.symbol, name: token.name, decimals: token.decimals, verificationStatus: "verified" }); invalidateQuote(); setAcknowledgeUnverified(false); }} className="mt-2 inline-flex min-h-[44px] items-center text-[11px] text-paper underline underline-offset-4" aria-label={"Trade to " + token.symbol}>Trade {token.symbol}</button>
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
            {filtered.map((token) => <div key={token.address} className="flex items-center gap-1"><button type="button" onClick={() => selectToken(token)} className="flex min-w-0 flex-1 items-center justify-between gap-3 py-3 text-left hover:bg-paper/[.04]"><span className="min-w-0"><span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-paper"><TokenIcon symbol={token.symbol} address={token.address} size={36} logoUrl={isExplicitlyVerified(token.verificationStatus) ? token.logoURI : undefined} unverified={!isExplicitlyVerified(token.verificationStatus)} chain="base" /><span className="shrink-0">{token.symbol}</span> <span title={token.name} className="min-w-0 truncate font-normal text-mute">{token.name}</span></span><span className="mt-1 block break-all text-[9px] leading-4 text-faint">{token.address === NATIVE ? "Native Base asset · ETH" : token.address}</span></span><span className="shrink-0 text-right">
                <span className="block text-[12px] text-paper"><LivePrice price={priceFor(priceFeed, token.address)} /></span>
                <span className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-mute"><Change24h price={priceFor(priceFeed, token.address)} />{isExplicitlyVerified(token.verificationStatus) ? <span className="inline-flex items-center gap-1"><BadgeCheck size={14} aria-hidden="true" />Verified</span> : <span className="inline-flex items-center gap-1 text-amber-200"><TriangleAlert size={14} aria-hidden="true" />Unverified</span>}</span>
              </span></button>{tokenBySlug(token.symbol) && tokenBySlug(token.symbol)?.address.toLowerCase() === token.address.toLowerCase() ? <Link href={tokenPagePath(tokenBySlug(token.symbol)!)} aria-label={token.symbol + " price and data"} className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full text-mute hover:text-paper"><ChartColumn size={16} aria-hidden="true" /></Link> : null}</div>)}
            {!filtered.length && <p className="flex flex-col items-center gap-2 py-5 text-center text-[11px] text-mute"><SearchX size={18} aria-hidden="true" />{loadingTokens ? "Loading the token list from Base…" : failure ? "Token list could not be loaded. " + failure : "No curated token matched. Add a contract address below."}</p>}
          </div>
          <div className="mt-4 border-t border-line pt-4"><label htmlFor="custom-token-address" className="text-[11px] text-mute">Custom Base token address</label><div className="mt-2 flex gap-2"><input id="custom-token-address" value={customAddress} onChange={(event) => setCustomAddress(event.target.value)} placeholder="0x…" className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 text-[11px] outline-none" /><button type="button" onClick={() => void addCustomToken()} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line px-3 text-[11px] hover:bg-paper/[.06]"><ScanSearch size={14} aria-hidden="true" />Inspect &amp; select</button></div><p className="mt-2 text-[9px] leading-4 text-faint">Custom tokens are marked unverified, show no remote logo, and are selected directly by full address. Inspection reads metadata from the Base RPC (no wallet needed); it does not certify safety or liquidity. Confirm the full address before trading.</p></div>
        </div>
      </div>}
    </div>
  );
}
