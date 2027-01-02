"use client";

/**
 * Multi-chain token market: same-chain swaps and cross-chain transfers
 * between every supported EVM chain (Base, Ethereum, Arbitrum, Optimism,
 * Polygon, BNB Smart Chain, Avalanche) through LI.FI, plus buying Bitcoin
 * from the same EVM Wallet. ONE EVM wallet address works on every
 * EVM chain; the wallet is switched to the pay chain before signing and
 * the chain is asserted again immediately before each signature.
 *
 * Every quote is validated before display and again before signing: the
 * router must be the verified LI.FI diamond on the pay chain, any approval
 * spender must be diamond/Permit2/Permit2Proxy, output/decimals/chain ids
 * must match the selected tokens, and the quote is bound to account, both
 * chains, tokens, amount, slippage and unverified-token acknowledgement,
 * expiring after 30 seconds.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrowserProvider, Contract, formatUnits, getAddress, parseUnits, ZeroAddress, type Eip1193Provider } from "ethers";
import { ArrowDownUp, ArrowRightLeft, Check, ChevronDown, CircleAlert, Clock, Coins, ExternalLink, LoaderCircle, RefreshCw, Search, ShieldCheck, TriangleAlert, Wallet, X } from "lucide-react";
import { TokenIcon } from "@/components/ui/token-icon";
import { useDialog } from "@/components/ui/use-dialog";
import { ChainIcon } from "@/components/ui/chain-icon";
import { useWallet } from "@/components/account/wallet-provider";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { assertChainAndAccount, capGasLimit, classifyTxError, guardBroadcast, toAmountMinMatchesSlippage } from "@/lib/tx-errors";
import { approveExactAmount, readToken, revokeAllowance } from "@/lib/wallet/assets";
import { isValidLifiCalldata, validateLifiCalldata } from "@/lib/wallet/lifi-calldata";
import { getChainProvider } from "@/lib/rpc";
import {
  BITCOIN_CHAIN_ID,
  BITCOIN_TOKEN_ADDRESS,
  CHAIN_TOKENS,
  EVM_CHAIN_IDS,
  chainKeyForId,
  chainNameForId,
  evmChainById,
  explorerTxUrl,
  isNativeAsset,
  isSupportedEvmChainId,
} from "@/lib/chains";
import {
  MAX_TOKEN_NAME_LENGTH,
  MAX_TOKEN_SYMBOL_LENGTH,
  isAllowlistedLifiRouterOnChain,
  isAllowlistedLifiSpenderOnChain,
  isExplicitlyVerified,
  lifiActionAddressesBound,
  materiallyWorseQuote,
  priceImpactGate,
  quoteSnapshotMatches,
  rankTokenMatches,
  sanitizeTokenText,
  truncateDecimal,
  type ImpactGate,
  type QuoteSnapshot,
} from "@/lib/wallet/trader-safety";
import { CURATED_TOKENS } from "@/lib/tokens";
import { priceFor, useTokenPrices } from "@/lib/token-prices";
import { LivePrice } from "@/components/market/live-price";
import { amountExceedsBalance, formatExecutionDuration, maxSpendableAmount, percentOfBalance, sanitizeAmountInput, tokenUsdPrice, usdForAmount } from "@/lib/market/trade-interface";
import { formatBtc, readBitcoinBalance } from "@/lib/wallet/multichain";
import {
  bitcoinKeyMatchesAddress,
  parsePsbt,
  signPsbtP2wpkh,
  txidOf,
  validateLifiBitcoinPsbt,
  type BitcoinPsbtSummary,
} from "@/lib/wallet/bitcoin";
import { broadcastBitcoinTransaction, isDefiniteBitcoinBroadcastRejection } from "@/lib/wallet/bitcoin-actions";
import { conflictingLock, isDefiniteSigningRejection, loadUtxoLocks, lockUtxos, tryLockUtxosLocked, unlockUtxos } from "@/lib/wallet/bitcoin-utxo-locks";
import { UNKNOWN_SWAP_CHECKED, loadWalletActivity, recordWalletActivity, swapSigningLock, updateWalletActivity } from "@/lib/wallet/activity";
import { isChainConfigFallback, loadChainConfig } from "@/lib/chain-config";
import {
  applyLifiFeeParams,
  feeDisclosureRows,
  hasPlucoFeeRow,
  plucoFeeLabel,
  swapFeeDisclosure,
} from "@/lib/wallet/lifi-fee";

const API = "https://li.quest/v1";
const BASE = 8453;
const DEFAULT_CHAIN = 1; // Ethereum: wallet/trade EVM default
const TRADING_ENABLED = process.env.NEXT_PUBLIC_TRADING_ENABLED !== "false";
const PAY_CHAIN_IDS: readonly number[] = [...EVM_CHAIN_IDS, BITCOIN_CHAIN_ID];
const RECEIVE_CHAIN_IDS: readonly number[] = [...EVM_CHAIN_IDS, BITCOIN_CHAIN_ID];
const BITCOIN_UNAVAILABLE_MESSAGE = "Bitcoin is unavailable right now: the sign-in project does not have Bitcoin extended-chain wallets enabled for this account.";
const BITCOIN_WALLET_NOT_READY_MESSAGE = "Bitcoin is not ready in your wallet yet. Sign in with your email, Google or passkey account wallet (not an external wallet app) and give it a moment, then try again.";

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
  verificationStatus?: string;
  logoURI?: string;
};

type Quote = {
  action: { fromToken: Token; toToken: Token; fromAmount: string; fromAddress?: string; toAddress?: string };
  estimate: {
    toAmount: string;
    toAmountMin: string;
    approvalAddress?: string;
    feeCosts?: Array<{ name?: string; amount?: string; amountUSD?: string; token?: Token; feeSplit?: { integratorFee?: string; lifiFee?: string } }>;
    gasCosts?: Array<{ amountUSD?: string; estimate?: string; token?: Token }>;
    executionDuration?: number;
  };
  includedSteps?: Array<{ type?: string; tool?: string; toolDetails?: { name?: string }; estimate?: { executionDuration?: number } }>;
  transactionRequest: { to: string; data: string; value?: string; gasLimit?: string; chainId?: number };
  toolDetails?: { name?: string };
};
type TokenResponse = { tokens?: Record<string, Token[]> };

type PendingApproval = {
  token: string;
  symbol: string;
  spender: string;
  account: string;
  decimals: number;
  chainId: number;
  /** Exact approved amount (raw units) captured when the approval was made. */
  amount: string;
};

function validAddress(value: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(value);
}
function nativeTokenFor(chainId: number): Token {
  if (chainId === BITCOIN_CHAIN_ID) {
    return { address: BITCOIN_TOKEN_ADDRESS, chainId, symbol: "BTC", name: "Bitcoin", decimals: 8, verificationStatus: "verified", logoURI: "/chains/bitcoin.svg" };
  }
  const chain = evmChainById(chainId);
  return {
    address: chain?.nativeTokenAddress ?? ZeroAddress,
    chainId,
    symbol: chain?.nativeSymbol ?? "ETH",
    name: chain?.nativeName ?? "Ether",
    decimals: chain?.nativeDecimals ?? 18,
    verificationStatus: "verified",
    logoURI: chain?.logo ?? "/tokens/eth.webp",
  };
}
const nativeBaseToken = nativeTokenFor(BASE);
const nativeDefaultToken = nativeTokenFor(DEFAULT_CHAIN);

function displayAmount(value: string, decimals: number, precision = 6): string {
  try { return truncateDecimal(formatUnits(BigInt(value), decimals), precision); }
  catch { return "—"; }
}
function formatBalance(raw: bigint, decimals: number): string {
  if (raw === 0n) return "0";
  const formatted = truncateDecimal(formatUnits(raw, decimals), 6);
  return formatted === "0" ? "<0.000001" : formatted;
}
function money(value?: string | number): string {
  if (value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return "—";
  return "$" + n.toLocaleString("en-US", { maximumFractionDigits: n > 0 && n < 1 ? 6 : 2 });
}
function fetchWithTimeout(url: string, ms = 12_000) {
  return fetch(url, { cache: "no-store", signal: AbortSignal.timeout(ms) });
}
function errorMessage(error: unknown): string {
  return classifyTxError(error, "The request failed. Please try again.").message;
}

const TOKEN_LIST_TTL_MS = 5 * 60_000;
const tokenListCache = new Map<number, { at: number; tokens: Token[] }>();
const tokenListInFlight = new Map<number, Promise<Token[]>>();

function curatedTokensFor(chainId: number, discovered: Map<string, Token>): Token[] {
  return (CHAIN_TOKENS[chainId] ?? []).map((token) => ({
    address: token.address,
    chainId,
    symbol: token.symbol,
    name: token.name,
    decimals: token.decimals,
    verificationStatus: "verified",
    logoURI: token.logo,
    priceUSD: discovered.get(token.address.toLowerCase())?.priceUSD,
  }));
}

async function fetchTokenList(chainId: number = DEFAULT_CHAIN): Promise<Token[]> {
  if (chainId === BITCOIN_CHAIN_ID) return [nativeTokenFor(BITCOIN_CHAIN_ID)];
  if (!isSupportedEvmChainId(chainId)) throw new Error("That chain is not supported.");
  const cached = tokenListCache.get(chainId);
  if (cached && Date.now() - cached.at < TOKEN_LIST_TTL_MS) return cached.tokens;
  const inFlight = tokenListInFlight.get(chainId);
  if (inFlight) return inFlight;
  const chainName = chainNameForId(chainId);
  const request = (async () => {
    const response = await fetchWithTimeout(API + "/tokens?chains=" + chainId);
    if (!response.ok) throw new Error(response.status === 429 ? "Token service is rate-limited. Try again shortly." : "Could not load " + chainName + " token discovery.");
    const data = await response.json() as TokenResponse;
    // Discovered symbol/name are attacker-controlled (anyone can list a
    // token): sanitize before they reach the picker or a confirmation
    // surface, and drop rows with no usable symbol at all.
    const discovered = Object.values(data.tokens ?? {}).flat()
      .filter((token) => token && validAddress(token.address) && Number(token.chainId) === chainId && Number.isInteger(token.decimals) && token.decimals >= 0 && token.decimals <= 36)
      .filter((token) => token.verificationStatus !== "flagged")
      .map((token) => {
        const symbol = sanitizeTokenText(token.symbol, MAX_TOKEN_SYMBOL_LENGTH);
        const name = sanitizeTokenText(token.name, MAX_TOKEN_NAME_LENGTH);
        return { ...token, symbol, name: name || symbol };
      })
      .filter((token) => token.symbol.length > 0);
    const unique = new Map<string, Token>();
    for (const token of discovered) unique.set(token.address.toLowerCase(), token);
    const curated = curatedTokensFor(chainId, unique);
    for (const token of curated) unique.delete(token.address.toLowerCase());
    const rest = Array.from(unique.values()).sort((a, b) => a.symbol.localeCompare(b.symbol));
    const next = [...curated, ...rest];
    if (!next.length) throw new Error("The token service returned no " + chainName + " tokens.");
    tokenListCache.set(chainId, { at: Date.now(), tokens: next });
    return next;
  })().finally(() => { tokenListInFlight.delete(chainId); });
  tokenListInFlight.set(chainId, request);
  return request;
}

export function BaseTokenMarket({ presetToSymbol, hideAssets = false }: { presetToSymbol?: string; hideAssets?: boolean } = {}) {
  const {
    account,
    provider,
    chainId,
    switchChain,
    bitcoinAddress,
    bitcoinPublicKey,
    bitcoinUnavailable,
    signBitcoinHash,
    connecting,
    isEmbeddedWallet,
  } = useWallet();
  const [tokenLists, setTokenLists] = useState<Record<number, Token[]>>({ [DEFAULT_CHAIN]: [nativeDefaultToken] });
  const [picker, setPicker] = useState<"from" | "to" | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  useDialog({ open: picker !== null, onClose: () => setPicker(null), containerRef: pickerRef, initialFocus: 'input[aria-label^="Search tokens"]' });
  const [pickerChainId, setPickerChainId] = useState<number>(DEFAULT_CHAIN);
  const [from, setFrom] = useState<Token>(nativeDefaultToken);
  const [to, setTo] = useState<Token | null>(() => {
    const preset = presetToSymbol ? CURATED_TOKENS.find((t) => t.symbol.toLowerCase() === presetToSymbol.toLowerCase()) : undefined;
    const wanted = !preset || preset.symbol === "ETH" ? "USDC" : preset.symbol;
    const onDefault = (CHAIN_TOKENS[DEFAULT_CHAIN] ?? []).find((t) => t.symbol === wanted);
    if (onDefault) return { address: onDefault.address, chainId: DEFAULT_CHAIN, symbol: onDefault.symbol, name: onDefault.name, decimals: onDefault.decimals, verificationStatus: "verified", logoURI: onDefault.logo };
    const target = preset?.symbol === "ETH" ? CURATED_TOKENS.find((t) => t.symbol === "USDC") : preset;
    return target ? { address: target.address, chainId: BASE, symbol: target.symbol, name: target.name, decimals: target.decimals, verificationStatus: "verified", logoURI: target.icon } : null;
  });
  const [amount, setAmount] = useState("0.1");
  const [query, setQuery] = useState("");
  const [slippage, setSlippage] = useState("0.5");
  const [customAddress, setCustomAddress] = useState("");
  const [acknowledgeUnverified, setAcknowledgeUnverified] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteAt, setQuoteAt] = useState(0);
  const [quoteSnapshot, setQuoteSnapshot] = useState<QuoteSnapshot | null>(null);
  const [quoteImpact, setQuoteImpact] = useState<ImpactGate | null>(null);
  const [needsFreshReview, setNeedsFreshReview] = useState(false);
  const [impactConfirmed, setImpactConfirmed] = useState(false);
  const [loadingTokens, setLoadingTokens] = useState(true);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [txHash, setTxHash] = useState("");
  const [unknownOutcome, setUnknownOutcome] = useState<{ hash: string | null; chainId?: number } | null>(null);
  const [btcPsbt, setBtcPsbt] = useState<BitcoinPsbtSummary | null>(null);
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
  const [existingAllowance, setExistingAllowance] = useState<bigint | null>(null);
  const [fromBalance, setFromBalance] = useState("—");
  const [fromBalanceRaw, setFromBalanceRaw] = useState<bigint | null>(null);
  const [pickerBalances, setPickerBalances] = useState<Record<string, string>>({});
  const [toBalance, setToBalance] = useState("—");
  const [balanceRefresh, setBalanceRefresh] = useState(0);
  const [showConnect, setShowConnect] = useState(false);
  // LI.FI integrator fee gate (config.json). False until the portal
  // integration fee wallet is active; see lib/wallet/lifi-fee.ts.
  const [lifiFeeEnabled, setLifiFeeEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void loadChainConfig()
      .then((config) => {
        // Config-load failure (fallback sentinel) is NOT fee-off: the
        // gate stays unknown (null) and quoting blocks on it below.
        if (live) setLifiFeeEnabled(isChainConfigFallback(config) ? null : config.lifiIntegratorFeeEnabled === true);
      })
      .catch(() => { if (live) setLifiFeeEnabled(null); });
    return () => { live = false; };
  }, []);
  const quoteGeneration = useRef(0);
  const quoteRef = useRef<Quote | null>(null);
  const requestId = useRef(0);
  const inFlight = useRef(false);
  const appliedTokenLists = useRef(new Set<number>());
  const priceFeed = useTokenPrices();
  const priceFeedRef = useRef(priceFeed);
  useEffect(() => { priceFeedRef.current = priceFeed; }, [priceFeed]);

  const unverified = !isExplicitlyVerified(from.verificationStatus) || (to !== null && !isExplicitlyVerified(to.verificationStatus));
  const fromChainName = chainNameForId(from.chainId);
  const toChainName = to ? chainNameForId(to.chainId) : chainNameForId(DEFAULT_CHAIN);
  const pickerTokens = useMemo(
    () => tokenLists[pickerChainId] ?? (pickerChainId === BITCOIN_CHAIN_ID ? [nativeTokenFor(BITCOIN_CHAIN_ID)] : []),
    [tokenLists, pickerChainId],
  );
  const filtered = useMemo(() => {
    if (!query.trim()) return pickerTokens.slice(0, 100);
    return rankTokenMatches(pickerTokens, query).slice(0, 100);
  }, [pickerTokens, query]);

  const invalidateQuote = useCallback(() => {
    quoteGeneration.current += 1;
    quoteRef.current = null;
    setQuote(null);
    setQuoteSnapshot(null);
    setQuoteImpact(null);
    setNeedsFreshReview(false);
    setImpactConfirmed(false);
    setBtcPsbt(null);
  }, []);

  const previousAccount = useRef<string | null>(account);
  useEffect(() => {
    if (previousAccount.current !== account) {
      previousAccount.current = account;
      invalidateQuote();
      setExistingAllowance(null);
      setUnknownOutcome(null);
    }
  }, [account, invalidateQuote]);

  // Shared swap-signing lock check, re-read from persisted activity:
  // a pending/unknown swap (or approval) row locks signing across
  // remounts, reloads and tabs — component state alone is not proof
  // the previous submission settled.
  const refreshSwapLock = useCallback((): boolean => {
    if (!account) return false;
    const lock = swapSigningLock(loadWalletActivity(account));
    if (!lock) return false;
    setUnknownOutcome({ hash: lock.txHash, chainId: lock.chainId });
    setTxHash(lock.txHash);
    return true;
  }, [account]);
  // Restore the lock when the account arrives / on mount.
  useEffect(() => {
    if (account && !inFlight.current) refreshSwapLock();
  }, [account, refreshSwapLock]);

  const loadChainTokens = useCallback(async (targetChain: number, force = false) => {
    if (!isSupportedEvmChainId(targetChain)) return;
    const cached = tokenListCache.get(targetChain);
    if (!force && appliedTokenLists.current.has(targetChain) && cached && Date.now() - cached.at < TOKEN_LIST_TTL_MS) return;
    if (force) tokenListCache.delete(targetChain);
    setLoadingTokens(true);
    try {
      const next = await fetchTokenList(targetChain);
      appliedTokenLists.current.add(targetChain);
      setTokenLists((current) => ({ ...current, [targetChain]: next }));
      setFrom((current) => current.chainId === targetChain
        ? next.find((token) => token.address.toLowerCase() === current.address.toLowerCase()) || current : current);
      setTo((current) => {
        if (!current) return next.find((token) => token.symbol === "USDC") || next[0] || null;
        return current.chainId === targetChain
          ? next.find((token) => token.address.toLowerCase() === current.address.toLowerCase()) || current : current;
      });
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setLoadingTokens(false);
    }
  }, []);

  const fromChain = from.chainId;
  const toChain = to?.chainId ?? DEFAULT_CHAIN;
  useEffect(() => {
    queueMicrotask(() => {
      void loadChainTokens(fromChain);
      void loadChainTokens(toChain);
      void loadChainTokens(pickerChainId);
    });
  }, [fromChain, toChain, pickerChainId, loadChainTokens]);

  // Balances on each token's own chain; unreadable stays "—" (never zero).
  const fromAddress = from.address;
  const fromDecimals = from.decimals;
  const toAddress = to?.address ?? null;
  const toDecimals = to?.decimals ?? 18;
  const toChainIdForBalance = to?.chainId ?? DEFAULT_CHAIN;
  useEffect(() => {
    let cancelled = false;
    async function loadBalances() {
      if (!account) {
        if (!cancelled) { setFromBalance("—"); setToBalance("—"); setFromBalanceRaw(null); }
        return;
      }
      const read = async (chain: number, address: string | null, decimals: number): Promise<{ label: string; raw: bigint | null }> => {
        if (!address) return { label: "—", raw: null };
        try {
          if (chain === BITCOIN_CHAIN_ID) {
            if (!bitcoinAddress) return { label: "—", raw: null };
            const stats = await readBitcoinBalance(bitcoinAddress);
            return { label: formatBalance(stats.balanceSats, 8), raw: stats.balanceSats };
          }
          const rpc = getChainProvider(chain);
          if (isNativeAsset(chain, address)) { const raw = await rpc.getBalance(account); return { label: formatBalance(raw, decimals), raw }; }
          const balance = await readToken(address, account, rpc as unknown as Parameters<typeof readToken>[2]);
          return { label: formatBalance(balance.raw, balance.decimals), raw: balance.raw };
        } catch {
          return { label: "—", raw: null };
        }
      };
      const [nextFrom, nextTo] = await Promise.all([
        read(fromChain, fromAddress, fromDecimals),
        read(toChainIdForBalance, toAddress, toDecimals),
      ]);
      if (!cancelled) { setFromBalance(nextFrom.label); setToBalance(nextTo.label); setFromBalanceRaw(nextFrom.raw); }
    }
    queueMicrotask(() => void loadBalances());
    const refresh = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadBalances();
    }, 30_000);
    return () => { cancelled = true; window.clearInterval(refresh); };
  }, [account, bitcoinAddress, balanceRefresh, fromAddress, fromDecimals, fromChain, toAddress, toDecimals, toChainIdForBalance]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!quote || !account || isNativeAsset(from.chainId, from.address) || from.chainId === BITCOIN_CHAIN_ID || !quote.estimate.approvalAddress) {
        if (!cancelled) setExistingAllowance(null);
        return;
      }
      const token = new Contract(from.address, ERC20_ABI, getChainProvider(from.chainId));
      void (token.allowance(account, quote.estimate.approvalAddress) as Promise<bigint>)
        .then((value) => { if (!cancelled) setExistingAllowance(BigInt(value)); })
        .catch(() => { if (!cancelled) setExistingAllowance(null); });
    });
    return () => { cancelled = true; };
  }, [quote, account, from.address, from.chainId]);

  const selectToken = useCallback((token: Token) => {
    // While a swap is signing or outcome-unknown, token selection is
    // locked (same pattern as wallet-send): inputs must not change
    // under an in-flight/locked transaction.
    if (busy || unknownOutcome) return;
    if (picker === "from") {
      if (token.chainId === BITCOIN_CHAIN_ID) {
        if (!bitcoinAddress) {
          setFailure(bitcoinUnavailable ? BITCOIN_UNAVAILABLE_MESSAGE : BITCOIN_WALLET_NOT_READY_MESSAGE);
          return;
        }
        if (to && to.chainId === BITCOIN_CHAIN_ID) setTo(nativeBaseToken);
        setFrom(token);
        invalidateQuote();
        setAcknowledgeUnverified(false);
        setPicker(null);
        setQuery("");
        setCustomAddress("");
        return;
      }
      if (to && token.chainId === to.chainId && token.address.toLowerCase() === to.address.toLowerCase()) setTo(from);
      setFrom(token);
    } else {
      if (token.chainId === BITCOIN_CHAIN_ID) {
        if (from.chainId === BITCOIN_CHAIN_ID) {
          setFailure("Choose an EVM chain and token to receive — selling BTC delivers an EVM token.");
          return;
        }
        if (!bitcoinAddress) {
          setFailure(bitcoinUnavailable ? BITCOIN_UNAVAILABLE_MESSAGE : BITCOIN_WALLET_NOT_READY_MESSAGE);
          return;
        }
      }
      if (token.chainId === from.chainId && token.address.toLowerCase() === from.address.toLowerCase()) setFrom(to ?? token);
      setTo(token);
    }
    invalidateQuote();
    setFailure("");
    setAcknowledgeUnverified(false);
    setPicker(null);
    setQuery("");
    setCustomAddress("");
  }, [picker, to, from, bitcoinAddress, bitcoinUnavailable, invalidateQuote, busy, unknownOutcome]);

  function selectChain(side: "from" | "to", targetChain: number) {
    if (busy || unknownOutcome) return;
    if (side === "from" && targetChain === BITCOIN_CHAIN_ID) {
      if (!bitcoinAddress) {
        setFailure(bitcoinUnavailable ? BITCOIN_UNAVAILABLE_MESSAGE : BITCOIN_WALLET_NOT_READY_MESSAGE);
        return;
      }
      if (to && to.chainId === BITCOIN_CHAIN_ID) setTo(nativeBaseToken);
    }
    if (side === "to" && targetChain === BITCOIN_CHAIN_ID) {
      if (from.chainId === BITCOIN_CHAIN_ID) {
        setFailure("Choose an EVM chain and token to receive — selling BTC delivers an EVM token.");
        return;
      }
      if (!bitcoinAddress) {
        setFailure(bitcoinUnavailable ? BITCOIN_UNAVAILABLE_MESSAGE : BITCOIN_WALLET_NOT_READY_MESSAGE);
        return;
      }
    }
    const token = tokenLists[targetChain]?.find((row) => isNativeAsset(targetChain, row.address))
      ?? nativeTokenFor(targetChain);
    if (side === "from") {
      if (to && to.chainId === targetChain && to.address.toLowerCase() === token.address.toLowerCase()) {
        if (targetChain === BITCOIN_CHAIN_ID) setTo(nativeBaseToken);
        else {
          const usdc = tokenLists[targetChain]?.find((row) => row.symbol === "USDC");
          if (usdc) setTo(usdc);
        }
      }
      setFrom(token);
    } else {
      if (from.chainId === targetChain && from.address.toLowerCase() === token.address.toLowerCase()) {
        const usdc = tokenLists[targetChain]?.find((row) => row.symbol === "USDC");
        if (usdc) setFrom(usdc);
      }
      setTo(token);
    }
    invalidateQuote();
    setFailure("");
    setAcknowledgeUnverified(false);
    void loadChainTokens(targetChain);
  }

  const addCustomToken = useCallback(async () => {
    const target = customAddress.trim();
    if (pickerChainId === BITCOIN_CHAIN_ID || !validAddress(target) || isNativeAsset(pickerChainId, target)) {
      setFailure("Enter a valid " + chainNameForId(pickerChainId) + " token contract address (not the zero address).");
      return;
    }
    const existing = pickerTokens.find((item) => item.address.toLowerCase() === target.toLowerCase());
    if (existing) { selectToken(existing); setCustomAddress(""); setFailure(""); return; }
    try {
      const contract = new Contract(getAddress(target), ERC20_ABI, getChainProvider(pickerChainId));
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
        address: getAddress(target), chainId: pickerChainId,
        name: cleanName || cleanSymbol, symbol: cleanSymbol,
        decimals: precision, verificationStatus: "unverified",
      };
      setTokenLists((current) => ({
        ...current,
        [pickerChainId]: [token, ...(current[pickerChainId] ?? []).filter((item) => item.address.toLowerCase() !== target.toLowerCase())],
      }));
      setFailure("");
      setCustomAddress("");
      selectToken(token);
    } catch (error) {
      setFailure(errorMessage(error));
    }
  }, [customAddress, pickerChainId, pickerTokens, selectToken]);

  const getQuote = useCallback(async (silent = false) => {
    // Retry the config load on every quote intent: a failed first load
    // must not pin the fee gate off (0% disclosure, lost fee) for the
    // session. A cached success returns immediately; the gate state
    // used here is bound into the quote snapshot below.
    if (!silent && refreshSwapLock()) {
      setFailure("A previous swap was submitted, outcome unknown — check the explorer and unlock below before signing again.");
      return;
    }
    // Config failure blocks the quote: the fallback sentinel means
    // config.json never loaded, so its fee gate is a guess — never
    // quote fee-off (lost fee / wrong disclosure) on a guess.
    const lifiFeeEnabled = await loadChainConfig({ retry: true })
      .then((config) => isChainConfigFallback(config) ? null : config.lifiIntegratorFeeEnabled === true)
      .catch(() => null);
    if (lifiFeeEnabled === null) {
      if (!silent) setFailure("Swap configuration could not be loaded, so no quote was requested. Try again in a moment.");
      return;
    }
    setLifiFeeEnabled(lifiFeeEnabled);
    if (unverified && !acknowledgeUnverified) {
      setFailure("Acknowledge the unverified-token risk before requesting a quote.");
      return;
    }
    if (from.chainId === BITCOIN_CHAIN_ID) {
      if (!bitcoinAddress) {
        setFailure(bitcoinUnavailable ? BITCOIN_UNAVAILABLE_MESSAGE : BITCOIN_WALLET_NOT_READY_MESSAGE);
        return;
      }
      if (!bitcoinPublicKey || !bitcoinKeyMatchesAddress(bitcoinPublicKey, bitcoinAddress)) {
        setFailure("Your wallet cannot sign Bitcoin right now (no matching public key on this account), so no sell quote can be signed. Nothing can be sent; your BTC stays at this address.");
        return;
      }
      if (!to || to.chainId === BITCOIN_CHAIN_ID) {
        setFailure("Choose an EVM chain and token to receive — selling BTC delivers an EVM token.");
        return;
      }
    }
    if (to && to.chainId === from.chainId && from.address.toLowerCase() === to.address.toLowerCase()) {
      setFailure("Choose two different tokens — swapping a token for itself is not a trade.");
      return;
    }
    if (!to || !amount.trim() || Number(amount) <= 0) {
      setFailure("Choose both chains and tokens, and enter an amount greater than zero.");
      return;
    }
    if (to.chainId === BITCOIN_CHAIN_ID && account && !bitcoinAddress) {
      setFailure(bitcoinUnavailable ? BITCOIN_UNAVAILABLE_MESSAGE : BITCOIN_WALLET_NOT_READY_MESSAGE);
      return;
    }
    if (from.chainId === BITCOIN_CHAIN_ID && !account) {
      setFailure("Connect your account wallet first — the sell delivers to its EVM address.");
      return;
    }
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
      fromChainId: from.chainId,
      toChainId: to.chainId,
      lifiFeeEnabled,
    };
    const generation = quoteGeneration.current;
    const fetchStartedAt = Date.now();
    try {
      for (const selected of [from, to]) {
        if (isNativeAsset(selected.chainId, selected.address) || selected.chainId === BITCOIN_CHAIN_ID) continue;
        if (selected.address === BITCOIN_TOKEN_ADDRESS) continue;
        const onchain = Number(await new Contract(selected.address, ERC20_ABI, getChainProvider(selected.chainId)).decimals());
        if (!Number.isInteger(onchain) || onchain < 0 || onchain > 36) throw new Error("bad decimals");
        if (onchain !== selected.decimals) {
          const label = chainNameForId(selected.chainId);
          invalidateQuote();
          setFailure(selected.symbol + " decimals on " + label + " are " + onchain + ", not " + selected.decimals + " as listed. Quote blocked — re-select the token so amounts are exact.");
          setTokenLists((lists) => ({
            ...lists,
            [selected.chainId]: (lists[selected.chainId] ?? []).map((row) => row.address.toLowerCase() === selected.address.toLowerCase() ? { ...row, decimals: onchain } : row),
          }));
          if (from.address.toLowerCase() === selected.address.toLowerCase() && from.chainId === selected.chainId) setFrom({ ...from, decimals: onchain });
          if (to.address.toLowerCase() === selected.address.toLowerCase() && to.chainId === selected.chainId) setTo({ ...to, decimals: onchain });
          return;
        }
      }
    } catch (error) {
      if (error instanceof Error && /decimals on /.test(error.message)) return;
      if (!silent) setFailure("Could not verify token decimals onchain (RPC failure), so no quote was requested. Retry in a moment.");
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
      setBtcPsbt(null);
    }
    try {
      const params = new URLSearchParams({
        fromChain: String(from.chainId),
        toChain: String(to.chainId),
        fromToken: from.address,
        toToken: to.address,
        fromAmount: rawAmount.toString(),
        fromAddress: from.chainId === BITCOIN_CHAIN_ID ? bitcoinAddress! : (account ?? nativeTokenFor(from.chainId).address),
        slippage: String(slippageBps / 10_000),
        order: "RECOMMENDED",
      });
      // integrator=pluco always (analytics); fee=0.005 only when the
      // config gate is on (portal fee wallet active), else quotes 1011.
      applyLifiFeeParams(params, lifiFeeEnabled === true);
      // Destination is always this wallet: the Bitcoin address when
      // receiving BTC, otherwise the connected EVM account (EVM -> EVM
      // and BTC -> EVM alike). Without a connected account this is an
      // indicative quote only and nothing can be signed from it.
      if (to.chainId === BITCOIN_CHAIN_ID && bitcoinAddress) params.set("toAddress", bitcoinAddress);
      else if (account) params.set("toAddress", account);
      const response = await fetchWithTimeout(API + "/quote?" + params.toString(), 15_000);
      const data = await response.json();
      if (!response.ok) throw new Error(data?.message || data?.error || "No executable route is available for this pair and amount.");
      const result = data as Quote;
      const isBtcSource = from.chainId === BITCOIN_CHAIN_ID;
      const sharedOk = Boolean(
        result.estimate?.toAmount && result.estimate?.toAmountMin &&
        result.action?.fromToken?.chainId === from.chainId && result.action?.toToken?.chainId === to.chainId &&
        result.action?.fromToken?.address?.toLowerCase() === from.address.toLowerCase() &&
        result.action?.toToken?.address?.toLowerCase() === to.address.toLowerCase() &&
        result.action?.fromAmount === rawAmount.toString() &&
        result.action?.fromToken?.decimals === from.decimals &&
        result.action?.toToken?.decimals === to.decimals &&
        BigInt(result.estimate.toAmount) > 0n && BigInt(result.estimate.toAmountMin) > 0n &&
        BigInt(result.estimate.toAmountMin) <= BigInt(result.estimate.toAmount) &&
        toAmountMinMatchesSlippage(BigInt(result.estimate.toAmount), BigInt(result.estimate.toAmountMin), slippageBps) &&
        result.action?.fromToken?.verificationStatus !== "flagged" && result.action?.toToken?.verificationStatus !== "flagged",
      );
      let btcSummary: BitcoinPsbtSummary | null = null;
      if (isBtcSource) {
        const psbtHex = typeof result.transactionRequest?.data === "string" ? result.transactionRequest.data.replace(/^0x/i, "") : "";
        const btcOk = sharedOk && Boolean(bitcoinAddress) && Boolean(bitcoinPublicKey) && Boolean(account) &&
          lifiActionAddressesBound(result.action, bitcoinAddress, account) &&
          /^70736274ff[0-9a-fA-F]+$/.test(psbtHex) && psbtHex.length % 2 === 0;
        if (!btcOk) {
          throw new Error("The routing provider returned an incomplete, chain-mismatched or non-signable Bitcoin quote. No transaction can be sent.");
        }
        btcSummary = validateLifiBitcoinPsbt(psbtHex, bitcoinAddress!, bitcoinPublicKey!, rawAmount);
      } else {
        const evmOk = sharedOk &&
          // With a wallet connected the quote must be bound to it: source
          // is the account and the output lands back in the same account
          // (or this wallet's Bitcoin address when buying BTC). A quote
          // naming any other from/to address is rejected, never signed.
          (!account || lifiActionAddressesBound(
            result.action,
            account,
            to.chainId === BITCOIN_CHAIN_ID ? bitcoinAddress : account,
          )) &&
          validAddress(result.transactionRequest?.to || "") && isValidLifiCalldata(result.transactionRequest.data) &&
          (result.transactionRequest.chainId === undefined || result.transactionRequest.chainId === from.chainId) &&
          (isNativeAsset(from.chainId, from.address)
            ? BigInt(result.transactionRequest.value || "0") === rawAmount
            : BigInt(result.transactionRequest.value || "0") === 0n) &&
          !(!isNativeAsset(from.chainId, from.address) &&
            (!result.estimate?.approvalAddress || !validAddress(result.estimate.approvalAddress) ||
             result.estimate.approvalAddress.toLowerCase() === ZeroAddress.toLowerCase())) &&
          isAllowlistedLifiRouterOnChain(from.chainId, result.transactionRequest.to) &&
          !(result.estimate.approvalAddress !== undefined &&
            !isAllowlistedLifiSpenderOnChain(from.chainId, result.estimate.approvalAddress)) &&
          !(!isNativeAsset(from.chainId, from.address) && !isAllowlistedLifiSpenderOnChain(from.chainId, result.estimate.approvalAddress));
        if (!evmOk) {
          throw new Error("The routing provider returned an incomplete or chain-mismatched quote for " + fromChainName + ". No transaction can be sent.");
        }
      }
      if (current !== requestId.current || generation !== quoteGeneration.current) return;
      const referenceUsd = (token: Token, raw: bigint, quoted?: Token) => {
        if (!isExplicitlyVerified(token.verificationStatus)) return null;
        const live = token.chainId === BASE ? priceFor(priceFeedRef.current, token.address)?.priceUsd : undefined;
        const price = [live, Number(token.priceUSD), Number(quoted?.priceUSD)].find(
          (value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0,
        );
        if (price === undefined) return null;
        const value = Number(formatUnits(raw, token.decimals)) * price;
        return Number.isFinite(value) ? value : null;
      };
      const impact = priceImpactGate(
        referenceUsd(from, rawAmount, result.action?.fromToken),
        referenceUsd(to, BigInt(result.estimate.toAmount), result.action?.toToken),
        // Gate on the guaranteed minimum, not just the expected output.
        referenceUsd(to, BigInt(result.estimate.toAmountMin), result.action?.toToken),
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
      setBtcPsbt(btcSummary);
      setQuoteSnapshot(snapshot);
      setQuoteImpact(impact);
      setQuoteAt(fetchStartedAt);
      if (worse) {
        setNeedsFreshReview(true);
        setImpactConfirmed(false);
        setNotice("The refreshed quote is worse than the one you reviewed. Review the new quote details and confirm before signing.");
      } else if (!silent) {
        setNeedsFreshReview(false);
      }
    } catch (error) {
      if (current === requestId.current && !silent) setFailure(errorMessage(error));
    } finally {
      if (current === requestId.current) setLoadingQuote(false);
    }
  }, [account, acknowledgeUnverified, amount, bitcoinAddress, bitcoinPublicKey, bitcoinUnavailable, from, fromChainName, invalidateQuote, refreshSwapLock, slippage, to, unverified]);

  const executeSwap = useCallback(async () => {
    if (!TRADING_ENABLED) { setFailure("Trading is temporarily paused by the operator."); return; }
    if (!quote || !account || (from.chainId !== BITCOIN_CHAIN_ID && !provider)) { setFailure("Connect a wallet and request a fresh quote first."); return; }
    if (inFlight.current) return;
    if (unknownOutcome || refreshSwapLock()) { setFailure("A previous swap was submitted, outcome unknown — check the explorer and unlock below before signing again."); return; }
    if (Date.now() - quoteAt > 30_000) {
      invalidateQuote();
      setFailure("This quote has expired. Request a fresh quote before signing.");
      return;
    }
    let currentRaw: bigint | null = null;
    try { currentRaw = parseUnits(amount, from.decimals); } catch { currentRaw = null; }
    const currentSnapshot: QuoteSnapshot = {
      account,
      fromAddress: from.address,
      toAddress: to?.address ?? "",
      rawAmount: currentRaw?.toString() ?? "",
      slippageBps: Math.round(Math.min(3, Math.max(0.1, Number(slippage) || 0.5)) * 100),
      acknowledgeUnverified,
      fromChainId: from.chainId,
      toChainId: to?.chainId ?? DEFAULT_CHAIN,
      lifiFeeEnabled: lifiFeeEnabled === true,
    };
    if (!quoteSnapshot || !quoteSnapshotMatches(quoteSnapshot, currentSnapshot)) {
      invalidateQuote();
      setFailure("Inputs changed since this quote was taken (account, chains, tokens, amount, slippage or acknowledgement). Request a fresh quote — nothing was sent.");
      return;
    }
    if (unverified && !acknowledgeUnverified) { setFailure("Acknowledge the unverified-token risk before signing."); return; }
    if (needsFreshReview) { setFailure("The refreshed quote is worse than the one you reviewed. Review the new terms and confirm them before signing."); return; }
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
    const swapChainId = from.chainId;
    const swapChainName = chainNameForId(swapChainId);
    const nativeSymbol = evmChainById(swapChainId)?.nativeSymbol ?? "ETH";
    try {
      if (from.chainId === BITCOIN_CHAIN_ID) {
        if (!bitcoinAddress || !bitcoinPublicKey) {
          throw new Error("Your wallet is not ready to sign Bitcoin. Nothing was sent.");
        }
        if (!bitcoinKeyMatchesAddress(bitcoinPublicKey, bitcoinAddress)) {
          throw new Error("Your EVM Wallet cannot sign this Bitcoin transaction: the account's public key does not match the wallet address. Nothing was sent.");
        }
        if (!to || to.chainId === BITCOIN_CHAIN_ID) {
          throw new Error("Choose an EVM chain and token to receive. Nothing was sent.");
        }
        if (!quote.action || quote.action.fromToken.chainId !== BITCOIN_CHAIN_ID ||
            quote.action.fromAddress?.toLowerCase() !== bitcoinAddress.toLowerCase() ||
            quote.action.toAddress?.toLowerCase() !== account.toLowerCase() ||
            quote.action.toToken.chainId !== to.chainId ||
            quote.action.toToken.address.toLowerCase() !== to.address.toLowerCase() ||
            quote.action.fromAmount !== currentRaw?.toString()) {
          throw new Error("This quote is not bound to your EVM Wallet, amount and destination token. Request a fresh quote; nothing was sent.");
        }
        const psbtHex = typeof quote.transactionRequest?.data === "string" ? quote.transactionRequest.data.replace(/^0x/i, "") : "";
        if (!/^70736274ff[0-9a-fA-F]+$/.test(psbtHex) || psbtHex.length % 2 !== 0) {
          throw new Error("The quote does not contain a signable Bitcoin transaction (PSBT). Nothing was sent; request a fresh quote.");
        }
        const summary = validateLifiBitcoinPsbt(psbtHex, bitcoinAddress, bitcoinPublicKey, BigInt(quote.action.fromAmount));
        if (!btcPsbt || btcPsbt.feeSats !== summary.feeSats || btcPsbt.inputCount !== summary.inputCount ||
            btcPsbt.netDebitSats !== summary.netDebitSats || btcPsbt.changeSats !== summary.changeSats ||
            btcPsbt.outputs.length !== summary.outputs.length ||
            btcPsbt.outputs.some((output, index) =>
              output.valueSats !== summary.outputs[index].valueSats ||
              output.scriptHex !== summary.outputs[index].scriptHex)) {
          throw new Error("The Bitcoin transaction changed since you reviewed the quote. Request a fresh quote and review it before signing.");
        }
        if (Date.now() - quoteAt > 30_000) throw new Error("The quote expired before signing. Request a fresh quote; no Bitcoin was sent.");
        const psbtInputs = parsePsbt(psbtHex).tx.inputs;
        const conflict = conflictingLock(loadUtxoLocks(bitcoinAddress), psbtInputs);
        if (conflict) {
          throw new Error("This quote spends Bitcoin already locked by a pending broadcast (" +
            (conflict.spentBy ?? "unknown tx") + "). Wait for it to confirm, then request a fresh quote; nothing was signed.");
        }
        setNotice(
          "Confirm the Bitcoin transaction in your wallet (Privy signs each input hash). " +
          "Total debit: " + formatBtc(summary.netDebitSats) + " BTC (" + summary.netDebitSats.toString() + " sats = quote " +
          quote.action.fromAmount + " sats + network fee " + summary.feeSats.toString() + " sats; change back to you " +
          summary.changeSats.toString() + " sats across " + summary.outputs.length + " outputs), " +
          "minimum received: " + formatUnits(BigInt(quote.estimate.toAmountMin), to.decimals) + " " + to.symbol + " on " + chainNameForId(to.chainId) + "."
        );
        setTxHash("");
        // Re-check locks and lock optimistically in one synchronous step
        // immediately before signing (the txid is known pre-signature):
        // a lock taken by another tab/flow after the check above is
        // caught here, and these coins cannot be re-planned meanwhile.
        const expectedTxid = txidOf(parsePsbt(psbtHex).tx);
        const lockAttempt = await tryLockUtxosLocked(bitcoinAddress, psbtInputs, expectedTxid);
        if (!lockAttempt.locked) {
          throw new Error(lockAttempt.reason === "storage"
            ? "Bitcoin UTXO locks could not be stored in this browser, so signing is blocked to avoid a double-spend. Enable site storage and request a fresh quote; nothing was signed."
            : lockAttempt.reason === "too-many-inputs"
              ? "This quote spends too many Bitcoin inputs to lock safely. Consolidate small UTXOs or request a smaller quote; nothing was signed."
              : "This quote spends Bitcoin already locked by a pending broadcast (" +
                (lockAttempt.conflict?.spentBy ?? "unknown tx") + "). Wait for it to confirm, then request a fresh quote; nothing was signed.");
        }
        let signed: Awaited<ReturnType<typeof signPsbtP2wpkh>>;
        try {
          signed = await signPsbtP2wpkh({
            psbtHex,
            address: bitcoinAddress,
            publicKey: bitcoinPublicKey,
            expectedFromAmountSats: BigInt(quote.action.fromAmount),
            signHash: signBitcoinHash,
          });
        } catch (signError) {
          // Only a definite user rejection releases the optimistic lock.
          if (isDefiniteSigningRejection(signError)) {
            try { unlockUtxos(bitcoinAddress, psbtInputs, expectedTxid); } catch { /* locks remain: fail closed */ }
          }
          throw signError;
        }
        let txid: string;
        try {
          txid = await broadcastBitcoinTransaction(signed.txHex, signed.txid);
          if (txid.toLowerCase() !== signed.txid.toLowerCase()) {
            throw new Error("Bitcoin broadcast returned a different txid than the signed transaction, so the outcome is unknown. Check " + signed.txid + " on mempool.space before retrying.");
          }
        } catch (broadcastError) {
          if (isDefiniteBitcoinBroadcastRejection(broadcastError)) {
            // 4xx node rejection: definite, release the optimistic lock.
            try { unlockUtxos(bitcoinAddress, psbtInputs, signed.txid); } catch { /* locks remain: fail closed */ }
            throw broadcastError;
          }
          // 429/5xx/network: outcome unknown, locks stay.
          try { lockUtxos(bitcoinAddress, psbtInputs, signed.txid); } catch { /* broadcast already happened; activity row below records it */ }
          recordWalletActivity(account, {
            kind: "swap",
            label: "Swap BTC to " + to.symbol + " on " + chainNameForId(to.chainId),
            chainId: BITCOIN_CHAIN_ID,
            toChainId: to.chainId,
            txHash: signed.txid,
            bridge: quote.toolDetails?.name,
            status: "unknown",
            settlement: "Bitcoin broadcast reply lost — check mempool.space.",
          });
          setUnknownOutcome({ hash: signed.txid, chainId: BITCOIN_CHAIN_ID });
          setTxHash(signed.txid);
          throw new Error(
            "Bitcoin transaction signed but the broadcast reply was lost: outcome unknown. Check " +
            signed.txid + " on mempool.space before retrying; signing stays locked until you confirm you checked."
          );
        }
        try { lockUtxos(bitcoinAddress, psbtInputs, txid); } catch { /* broadcast already happened; activity row below records it */ }
        recordWalletActivity(account, {
          kind: "swap",
          label: "Swap BTC to " + to.symbol + " on " + chainNameForId(to.chainId),
          chainId: BITCOIN_CHAIN_ID,
          toChainId: to.chainId,
          txHash: txid,
          bridge: quote.toolDetails?.name,
          settlement: "Bitcoin broadcast; awaiting LI.FI settlement.",
        });
        setNotice(
          "Bitcoin transaction broadcast. Settlement into " + to.symbol + " on " + chainNameForId(to.chainId) +
          " is pending — track it in Wallet activity. Tx: " + txid
        );
        setTxHash(txid);
        setPendingApproval(null);
        setBalanceRefresh((value) => value + 1);
        invalidateQuote();
        setAmount("");
        return;
      }
      if (!lifiActionAddressesBound(
        quote.action,
        account,
        to?.chainId === BITCOIN_CHAIN_ID ? bitcoinAddress : account,
      )) {
        throw new Error("This quote is not bound to your account as both source and destination. Request a fresh quote; nothing was approved or sent.");
      }
      if (chainId !== swapChainId) await switchChain(swapChainId);
      const activeBrowser = new BrowserProvider(provider as unknown as Eip1193Provider);
      const signer = await activeBrowser.getSigner();
      const assertNow = async () => {
        const [network, address] = await Promise.all([activeBrowser.getNetwork(), signer.getAddress()]);
        assertChainAndAccount(network.chainId, address, account, swapChainId, swapChainName);
      };
      await assertNow();
      const required = BigInt(quote.action.fromAmount);
      const routerTo = getAddress(quote.transactionRequest.to);
      const spender = quote.estimate.approvalAddress ? getAddress(quote.estimate.approvalAddress) : null;
      if (!isAllowlistedLifiRouterOnChain(swapChainId, routerTo)) {
        throw new Error("Router " + routerTo + " is not the verified LI.FI diamond on " + swapChainName + ". Nothing was approved or sent — request a fresh quote.");
      }
      if (spender && !isAllowlistedLifiSpenderOnChain(swapChainId, spender)) {
        throw new Error("Approval spender " + spender + " is not a verified LI.FI contract (diamond/Permit2) on " + swapChainName + ". Nothing was approved — request a fresh quote.");
      }
      if (!isNativeAsset(swapChainId, from.address) && (!spender || spender === ZeroAddress)) {
        throw new Error("The quote did not provide a valid approval spender. No approval was requested.");
      }
      const rpc = getChainProvider(swapChainId);
      for (const target of [...new Set([routerTo, ...(spender ? [spender] : [])])]) {
        let code: string;
        try { code = await rpc.getCode(target); }
        catch { throw new Error("Could not verify contract code at " + target + " on " + swapChainName + " (RPC failure), so nothing was signed. Retry in a moment."); }
        if (!code || code === "0x") throw new Error("No contract code exists at " + target + " on " + swapChainName + ". Nothing was signed — this quote destination is not a router contract.");
      }
      const feeData = await rpc.getFeeData().catch(() => null);
      const gasPrice = feeData?.maxFeePerGas ?? feeData?.gasPrice ?? null;
      const nativeBalance = await rpc.getBalance(account);
      if (isNativeAsset(swapChainId, from.address)) {
        const quotedGas = quote.transactionRequest.gasLimit ? BigInt(quote.transactionRequest.gasLimit) : 500_000n;
        const reserve = gasPrice ? quotedGas * gasPrice : 0n;
        if (nativeBalance < required + reserve) throw new Error(nativeSymbol + " amount plus estimated " + swapChainName + " gas exceeds your balance (" + formatUnits(nativeBalance, 18) + " " + nativeSymbol + "). Nothing was sent.");
      } else {
        const tokenRead = new Contract(from.address, ERC20_ABI, rpc);
        const [tokenBalance, onchainDecimals] = await Promise.all([
          tokenRead.balanceOf(account) as Promise<bigint>,
          tokenRead.decimals() as Promise<bigint>,
        ]);
        if (Number(onchainDecimals) !== from.decimals) {
          throw new Error(from.symbol + " decimals on " + swapChainName + " are " + Number(onchainDecimals) + ", not " + from.decimals + ". Nothing was approved — re-select the token and re-quote.");
        }
        if (BigInt(tokenBalance) < required) throw new Error("Swap amount exceeds your " + from.symbol + " balance (" + formatUnits(tokenBalance, from.decimals) + " " + from.symbol + "). No approval was requested.");
        if (nativeBalance === 0n) throw new Error("You need " + nativeSymbol + " on " + swapChainName + " for gas before approving or swapping. No approval was requested.");
      }
      if (!isNativeAsset(swapChainId, from.address) && spender) {
        const token = new Contract(from.address, ERC20_ABI, signer);
        const allowance = BigInt(await token.allowance(account, spender));
        setExistingAllowance(allowance);
        if (allowance > required) {
          setNotice("Warning: spender " + spender + " already has an allowance of " + formatUnits(allowance, from.decimals) + " " + from.symbol + ", more than this swap's " + formatUnits(required, from.decimals) + ". That excess persists until revoked — use Revoke allowance in the quote details if you do not want it.");
        }
        if (allowance < required) {
          setNotice(
            "Approval required. Confirm the exact token allowance in your wallet. Spender: " + spender +
            " (verified LI.FI contract on " + swapChainName + "); allowance is exactly " +
            formatUnits(required, from.decimals) + " " + from.symbol + ", not unlimited. " +
            "The approval persists until spent or revoked, including if you abandon the swap — a revoke button will appear here."
          );
          setPendingApproval({ token: from.address, symbol: from.symbol, spender, account, decimals: from.decimals, chainId: swapChainId, amount: required.toString() });
          let approvalHash: string | null = null;
          await approveExactAmount({
            signer,
            account,
            tokenAddress: from.address,
            spender,
            amount: required,
            chainId: swapChainId,
            chainName: swapChainName,
            nativeSymbol,
            assertBeforeSign: assertNow,
            onSubmitted: (hash) => {
              approvalHash = hash;
              setTxHash(hash);
              recordWalletActivity(account, {
                kind: "approval",
                label: "Approve " + formatUnits(required, from.decimals) + " " + from.symbol + " for spender on " + swapChainName,
                chainId: swapChainId,
                txHash: hash,
              });
              setNotice("Token approval submitted. Waiting for " + swapChainName + " confirmation…");
            },
          });
          // Settle the approval row: a stale pending row would keep
          // the shared swap lock engaged after a confirmed approval.
          if (approvalHash) updateWalletActivity(account, swapChainId, approvalHash, { status: "confirmed" });
          setExistingAllowance(required);
          await assertNow();
          invalidateQuote();
          setNotice("Token approval confirmed on " + swapChainName + " for spender " + spender + " and re-read onchain. That approval persists until the swap spends it or you revoke it. Request a fresh quote before the swap; no swap has been sent. If you abandon this swap, revoke the allowance below.");
          return;
        }
      }
      if (Date.now() - quoteAt > 30_000) throw new Error("The quote expired before signing. Request a fresh quote; no swap was sent.");
      await assertNow();
      const calldataVerdict = validateLifiCalldata(quote.transactionRequest.data);
      if (!validAddress(quote.transactionRequest.to) || !calldataVerdict.ok ||
          (quote.transactionRequest.chainId !== undefined && quote.transactionRequest.chainId !== swapChainId)) {
        throw new Error("The transaction request no longer passes " + swapChainName + " transaction validation" +
          (!calldataVerdict.ok ? " (" + calldataVerdict.reason + ")" : "") + ". Nothing was sent.");
      }
      const expectedValue = isNativeAsset(swapChainId, from.address) ? required : 0n;
      if (BigInt(quote.transactionRequest.value || "0") !== expectedValue) {
        throw new Error("The quote transaction value does not match the quoted input amount. Nothing was sent — request a fresh quote.");
      }
      if (quote.action.fromToken.decimals !== from.decimals || (to && quote.action.toToken.decimals !== to.decimals)) {
        throw new Error("The quote token decimals do not match the selected tokens. Nothing was sent — request a fresh quote.");
      }
      if (!toAmountMinMatchesSlippage(BigInt(quote.estimate.toAmount), BigInt(quote.estimate.toAmountMin), Math.round(Math.min(3, Math.max(0.1, Number(slippage) || 0.5)) * 100))) {
        throw new Error("The quote minimum-received does not match the selected slippage. Nothing was sent — request a fresh quote.");
      }
      const txRequest = { to: routerTo, data: quote.transactionRequest.data, value: expectedValue, chainId: swapChainId };
      let estimate: bigint;
      try { estimate = await signer.estimateGas({ ...txRequest, from: account }); }
      catch (cause) { throw new Error("Swap simulation failed (" + errorMessage(cause) + ") Nothing was sent — request a fresh quote."); }
      const quotedGas = quote.transactionRequest.gasLimit ? BigInt(quote.transactionRequest.gasLimit) : null;
      const { gasLimit, capped } = capGasLimit(quotedGas, estimate);
      if (gasPrice && nativeBalance < (isNativeAsset(swapChainId, from.address) ? required : 0n) + gasLimit * gasPrice) {
        throw new Error(isNativeAsset(swapChainId, from.address)
          ? nativeSymbol + " amount plus estimated " + swapChainName + " gas exceeds your balance. Nothing was sent."
          : "Estimated " + swapChainName + " gas exceeds your " + nativeSymbol + " balance. Nothing was sent.");
      }
      if (Date.now() - quoteAt > 30_000) throw new Error("The quote expired before signing. Request a fresh quote; no swap was sent.");
      await assertNow();
      setNotice(
        "Confirm the quoted swap in your wallet. Destination (router): " + routerTo +
        " (verified LI.FI diamond on " + swapChainName + ")." +
        " Minimum received: " + formatUnits(BigInt(quote.estimate.toAmountMin), to?.decimals || 18) + " " + (to?.symbol || "") +
        (to && to.chainId !== swapChainId ? " on " + chainNameForId(to.chainId) : "") +
        " at " + slippage + "% slippage." + (capped ? " Provider gas limit was adjusted to the local estimate range." : "")
      );
      // Guarded broadcast: any error after the send is attempted
      // (except wallet rejection or a definite receipt failure —
      // status 0 / replaced-with-receipt) is outcome-unknown and the
      // catch below locks signing until the user checks the explorer.
      let submittedHash: string | null = null;
      let tx: Awaited<ReturnType<typeof signer.sendTransaction>>;
      try {
        tx = await guardBroadcast(
          () => signer.sendTransaction({ ...txRequest, gasLimit, chainId: swapChainId }),
          "Swap",
          swapChainName,
          (hash) => {
            submittedHash = hash;
            setTxHash(hash);
            recordWalletActivity(account, {
              kind: "swap",
              label: "Swap " + from.symbol + " on " + swapChainName + " to " + (to?.symbol ?? "") +
                (to && to.chainId !== swapChainId ? " on " + chainNameForId(to.chainId) : ""),
              chainId: swapChainId,
              toChainId: to?.chainId,
              txHash: hash,
              bridge: quote.toolDetails?.name,
              settlement: to && to.chainId !== swapChainId
                ? "Source transaction submitted; awaiting LI.FI settlement."
                : undefined,
            });
            setNotice("Swap submitted. Waiting for the " + swapChainName + " transaction receipt…");
          },
        );
      } catch (cause) {
        const classified = classifyTxError(cause, "The swap did not go through.");
        if (submittedHash && classified.kind !== "receipt-timeout") {
          // Definite receipt failure: mark activity failed, no lock.
          updateWalletActivity(account, swapChainId, submittedHash, { status: "failed" });
        }
        if (submittedHash && classified.kind === "receipt-timeout") {
          updateWalletActivity(account, swapChainId, submittedHash, { status: "unknown" });
        }
        throw cause;
      }
      if (to && to.chainId !== swapChainId) {
        // Source leg confirmed; destination settlement is still pending
        // until LI.FI /status reports DONE (polled in Wallet activity).
        updateWalletActivity(account, swapChainId, tx.hash, {
          settlement: "Source transaction confirmed on " + swapChainName + "; awaiting LI.FI settlement to " + chainNameForId(to.chainId) + ".",
        });
        setNotice("Source transaction confirmed on " + swapChainName + ". Settlement to " + to.symbol + " on " +
          chainNameForId(to.chainId) + " is pending — track it in Wallet activity. Tx: " + tx.hash);
      } else {
        updateWalletActivity(account, swapChainId, tx.hash, { status: "confirmed" });
        setNotice("Swap confirmed on " + swapChainName + ". Tx: " + tx.hash);
      }
      setPendingApproval(null);
      setBalanceRefresh((value) => value + 1);
      invalidateQuote();
      setAmount("");
    } catch (error) {
      const classified = classifyTxError(error, "The swap did not go through.");
      if (classified.kind === "receipt-timeout") {
        // Outcome unknown after broadcast/send attempt: lock signing,
        // persisted in activity so a remount/reload restores the lock.
        setUnknownOutcome({ hash: classified.txHash, chainId: swapChainId });
        if (classified.txHash) {
          setTxHash(classified.txHash);
          if (loadWalletActivity(account).some((row) => row.chainId === swapChainId && row.txHash.toLowerCase() === classified.txHash!.toLowerCase())) {
            updateWalletActivity(account, swapChainId, classified.txHash, { status: "unknown" });
          } else {
            recordWalletActivity(account, {
              kind: "swap",
              label: "Swap " + from.symbol + " on " + swapChainName,
              chainId: swapChainId,
              toChainId: to?.chainId,
              txHash: classified.txHash,
              status: "unknown",
            });
          }
        }
      } else if (classified.txHash) {
        updateWalletActivity(account, swapChainId, classified.txHash, { status: "failed" });
      }
      setFailure(classified.message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [account, acknowledgeUnverified, amount, bitcoinAddress, bitcoinPublicKey, btcPsbt, chainId, from, impactConfirmed, invalidateQuote, needsFreshReview, provider, quote, quoteAt, quoteImpact, quoteSnapshot, refreshSwapLock, signBitcoinHash, slippage, switchChain, to, unknownOutcome, unverified, lifiFeeEnabled]);

  const revokeApproval = useCallback(async (target: PendingApproval) => {
    const swapLocked = Boolean(unknownOutcome) || refreshSwapLock();
    if (!provider || !account || inFlight.current || swapLocked) {
      if (swapLocked) setFailure("A previous transaction outcome is unknown — check the explorer and unlock below before sending another transaction.");
      return;
    }
    if (target.account.toLowerCase() !== account.toLowerCase()) {
      setFailure("That approval belongs to a different account (" + target.account + "). Reconnect that account to revoke it.");
      return;
    }
    if (!isAllowlistedLifiSpenderOnChain(target.chainId, target.spender)) {
      setFailure("Spender " + target.spender + " is not a verified LI.FI contract on this chain, so this panel will not sign a revoke for it. Revoke it from a trusted allowance manager after verifying the full address.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setFailure("");
    try {
      const chainName = chainNameForId(target.chainId);
      const chainMeta = evmChainById(target.chainId);
      if (chainId !== target.chainId) await switchChain(target.chainId);
      const activeBrowser = new BrowserProvider(provider as unknown as Eip1193Provider);
      const signer = await activeBrowser.getSigner();
      const assertNow = async () => {
        const [network, address] = await Promise.all([activeBrowser.getNetwork(), signer.getAddress()]);
        assertChainAndAccount(network.chainId, address, account, target.chainId, chainName);
      };
      await assertNow();
      setNotice("Confirm revoking the " + target.symbol + " allowance for spender " + target.spender + " (approve 0) in your wallet.");
      const result = await revokeAllowance({
        signer,
        account,
        tokenAddress: target.token,
        spender: target.spender,
        chainId: target.chainId,
        chainName,
        nativeSymbol: chainMeta?.nativeSymbol,
        assertBeforeSign: assertNow,
        onSubmitted: (hash) => {
          setTxHash(hash);
          recordWalletActivity(account, {
            kind: "approval-revoke",
            label: "Revoke " + target.symbol + " allowance on " + chainName,
            chainId: target.chainId,
            txHash: hash,
          });
          setNotice("Revoke submitted. Waiting for " + chainName + " confirmation…");
        },
      });
      if (result.txHash) updateWalletActivity(account, target.chainId, result.txHash, { status: "confirmed" });
      setPendingApproval(null);
      setExistingAllowance(0n);
      setNotice(result.txHash
        ? "Allowance revoked and re-read as zero. " + target.spender + " can no longer pull your " + target.symbol + "."
        : "No allowance remains for " + target.spender + " — nothing to revoke.");
    } catch (error) {
      const classified = classifyTxError(error, "The revoke did not go through.");
      if (classified.kind === "receipt-timeout") {
        setUnknownOutcome({ hash: classified.txHash, chainId: target.chainId });
        if (classified.txHash) {
          setTxHash(classified.txHash);
          if (loadWalletActivity(account).some((row) => row.chainId === target.chainId && row.txHash.toLowerCase() === classified.txHash!.toLowerCase())) {
            updateWalletActivity(account, target.chainId, classified.txHash, { status: "unknown" });
          } else {
            recordWalletActivity(account, {
              kind: "approval-revoke",
              label: "Revoke " + target.symbol + " allowance on " + chainNameForId(target.chainId),
              chainId: target.chainId,
              txHash: classified.txHash,
              status: "unknown",
            });
          }
        }
      } else if (classified.txHash) {
        updateWalletActivity(account, target.chainId, classified.txHash, { status: "failed" });
      }
      setFailure(classified.message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [account, chainId, provider, refreshSwapLock, switchChain, unknownOutcome]);

  const [expiredQuoteAt, setExpiredQuoteAt] = useState<number | null>(null);
  useEffect(() => {
    if (!quote) return;
    const remaining = Math.max(0, quoteAt + 30_000 - Date.now());
    const timer = window.setTimeout(() => setExpiredQuoteAt(quoteAt), remaining);
    return () => window.clearTimeout(timer);
  }, [quote, quoteAt]);
  const quoteFresh = Boolean(quote && expiredQuoteAt !== quoteAt);
  const fromPrice = from.chainId === BASE ? priceFor(priceFeed, from.address) : undefined;
  const insufficientBalance = Boolean(account && amountExceedsBalance(amount, from.decimals, fromBalanceRaw));
  const fromUsdPrice = tokenUsdPrice([fromPrice?.priceUsd, from.priceUSD, quote?.action.fromToken.priceUSD]);
  const toUsdPrice = to ? tokenUsdPrice([to.chainId === BASE ? priceFor(priceFeed, to.address)?.priceUsd : undefined, to.priceUSD, quote?.action.toToken.priceUSD]) : null;
  const payUsd = usdForAmount(Number(amount), fromUsdPrice);
  const receiveUsd = quote && to ? usdForAmount(Number(formatUnits(BigInt(quote.estimate.toAmount), to.decimals)), toUsdPrice) : null;
  const routeSteps = (quote?.includedSteps ?? []).map((step) => step.toolDetails?.name || step.tool).filter((name): name is string => Boolean(name));
  const etaLabel = formatExecutionDuration(quote?.estimate.executionDuration
    ?? (quote?.includedSteps?.length ? quote.includedSteps.reduce((sum, step) => sum + (step.estimate?.executionDuration ?? 0), 0) : undefined));
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (!quote) return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [quote, quoteAt]);
  const quoteSecondsLeft = quote ? Math.max(0, Math.ceil((quoteAt + 30_000 - nowTick) / 1000)) : null;

  // Auto-quote (debounced) on amount/token/chain/slippage change, and
  // silent auto-refresh when a quote expires. One attempt per input
  // signature; failures stay quiet and the manual button remains.
  const autoQuoteSignature = [account ?? "", from.chainId, from.address, to?.chainId ?? "", to?.address ?? "", amount, slippage, acknowledgeUnverified].join("|");
  const lastAutoQuote = useRef("");
  useEffect(() => {
    if (!to || busy || unknownOutcome || loadingQuote || insufficientBalance) return;
    if (!amount.trim() || !(Number(amount) > 0)) return;
    if (to.chainId === from.chainId && from.address.toLowerCase() === to.address.toLowerCase()) return;
    if (unverified && !acknowledgeUnverified) return;
    if (from.chainId === BITCOIN_CHAIN_ID && !bitcoinAddress) return;
    if (to.chainId === BITCOIN_CHAIN_ID && account && !bitcoinAddress) return;
    if (lastAutoQuote.current === autoQuoteSignature) return;
    const timer = window.setTimeout(() => {
      lastAutoQuote.current = autoQuoteSignature;
      void getQuote(true);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [autoQuoteSignature, to, busy, unknownOutcome, loadingQuote, insufficientBalance, amount, from, unverified, acknowledgeUnverified, bitcoinAddress, account, getQuote]);
  const refreshedQuoteAt = useRef(0);
  useEffect(() => {
    if (!quote || expiredQuoteAt !== quoteAt || busy || unknownOutcome || loadingQuote) return;
    if (refreshedQuoteAt.current === quoteAt) return;
    refreshedQuoteAt.current = quoteAt;
    void getQuote(true);
  }, [quote, expiredQuoteAt, quoteAt, busy, unknownOutcome, loadingQuote, getQuote]);

  // Picker balances for the first curated rows (real reads, cached in state).
  useEffect(() => {
    if (!picker || !account) return;
    let cancelled = false;
    const rows = pickerTokens.slice(0, 12);
    void (async () => {
      const entries = await Promise.all(rows.map(async (token): Promise<[string, string] | null> => {
        const key = token.chainId + ":" + token.address.toLowerCase();
        try {
          if (token.chainId === BITCOIN_CHAIN_ID) {
            if (!bitcoinAddress) return null;
            const stats = await readBitcoinBalance(bitcoinAddress);
            return [key, formatBalance(stats.balanceSats, 8)];
          }
          const rpc = getChainProvider(token.chainId);
          if (isNativeAsset(token.chainId, token.address)) return [key, formatBalance(await rpc.getBalance(account), token.decimals)];
          const balance = await readToken(token.address, account, rpc as unknown as Parameters<typeof readToken>[2]);
          return [key, formatBalance(balance.raw, balance.decimals)];
        } catch { return null; }
      }));
      if (!cancelled) {
        setPickerBalances((current) => {
          const next = { ...current };
          for (const entry of entries) if (entry) next[entry[0]] = entry[1];
          return next;
        });
      }
    })();
    return () => { cancelled = true; };
  }, [picker, account, pickerTokens, bitcoinAddress]);
  // Max on a native token / BTC must leave room for gas / network
  // fee paid from the same balance, or signing always fails.
  const fillPercent = async (pct: number) => {
    if (fromBalanceRaw === null) return;
    setFailure(""); invalidateQuote();
    if (pct < 100) { setAmount(percentOfBalance(fromBalanceRaw, pct, from.decimals)); return; }
    let reserve = 0n;
    try {
      if (from.chainId === BITCOIN_CHAIN_ID) {
        const { fetchBitcoinFeeRates } = await import("@/lib/wallet/bitcoin-actions");
        const rates = await fetchBitcoinFeeRates();
        reserve = BigInt(Math.ceil(250 * rates.halfHour)); // ~250 vB route tx
      } else if (isNativeAsset(from.chainId, from.address)) {
        const feeData = await getChainProvider(from.chainId).getFeeData();
        const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
        if (gasPrice) reserve = 500_000n * gasPrice;
      }
    } catch { reserve = 0n; }
    const max = maxSpendableAmount(fromBalanceRaw, reserve, from.decimals);
    if (max === "0") { setFailure("Balance does not cover the amount plus " + fromChainName + " gas."); return; }
    setAmount(max);
    if (reserve === 0n && (from.chainId === BITCOIN_CHAIN_ID || isNativeAsset(from.chainId, from.address))) {
      setFailure("Max filled with the full balance; gas is paid from the same balance, so reduce slightly if signing fails.");
    }
  };
  const shortChainName = (id: number) => id === BITCOIN_CHAIN_ID ? "Bitcoin" : evmChainById(id)?.short ?? chainNameForId(id);
  const fromNativeSymbol = from.chainId === BITCOIN_CHAIN_ID ? "BTC" : evmChainById(from.chainId)?.nativeSymbol ?? "ETH";

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[1.05fr_.95fr]">
      <section className="min-w-0 rounded-2xl border border-line bg-surface p-5 sm:p-7">
        <div className="flex items-center justify-between">
          <div>
            <p className="eyebrow flex items-center gap-1.5"><Coins size={14} aria-hidden="true" />Multi-chain token market</p>
            <h2 className="mt-2 flex items-center gap-2 text-[22px]"><ArrowRightLeft size={18} aria-hidden="true" className="text-mute" />Swap tokens</h2>
          </div>
          <button type="button" onClick={() => { void loadChainTokens(from.chainId, true); void loadChainTokens(toChain, true); }} disabled={loadingTokens} aria-label="Refresh token list" className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-line text-mute hover:text-paper disabled:opacity-50">
            <RefreshCw size={16} aria-hidden="true" className={loadingTokens ? "animate-spin" : ""} />
          </button>
        </div>
        <p className="mt-2 hidden text-[12px] leading-6 text-mute sm:block">{account && !isEmbeddedWallet
          ? "Trade EVM tokens across the EVM chains PLUCO supports with your connected external wallet — same chain or across chains. Bitcoin buying/selling needs the email, Google or passkey account wallet, because an external wallet app has no Bitcoin wallet in this session. " + "Swap and routing fees are shown in the quote details before you sign."
          : "Trade tokens in your wallet across the EVM chains PLUCO supports — same chain or across chains — buy Bitcoin with an EVM token, or sell Bitcoin for an EVM token. One wallet, one EVM address that works on each of those chains, and Bitcoin as one of its assets. " + "Swap and routing fees are shown in the quote details before you sign."}</p>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="swap-from-chain" className="text-[10px] font-medium uppercase tracking-[.18em] text-faint">Pay with chain</label>
            <div className="relative mt-2">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2">{chainKeyForId(from.chainId) ? <ChainIcon chain={chainKeyForId(from.chainId)!} size={16} /> : null}</span>
              <select id="swap-from-chain" aria-label="Pay with chain" disabled={busy || Boolean(unknownOutcome)} value={from.chainId} onChange={(event) => selectChain("from", Number(event.target.value))} className="h-11 w-full appearance-none rounded-full border border-line bg-ink pl-9 pr-9 text-[12.5px] text-paper outline-none hover:border-line-strong">
                {PAY_CHAIN_IDS.map((id) => <option key={id} value={id}>{shortChainName(id)}</option>)}
              </select>
              <ChevronDown size={14} aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-mute" />
            </div>
          </div>
          <div>
            <label htmlFor="swap-to-chain" className="text-[10px] font-medium uppercase tracking-[.18em] text-faint">Receive on chain</label>
            <div className="relative mt-2">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2">{to && chainKeyForId(to.chainId) ? <ChainIcon chain={chainKeyForId(to.chainId)!} size={16} /> : null}</span>
              <select id="swap-to-chain" aria-label="Receive on chain" disabled={busy || Boolean(unknownOutcome)} value={to?.chainId ?? DEFAULT_CHAIN} onChange={(event) => selectChain("to", Number(event.target.value))} className="h-11 w-full appearance-none rounded-full border border-line bg-ink pl-9 pr-9 text-[12.5px] text-paper outline-none hover:border-line-strong">
                {RECEIVE_CHAIN_IDS.map((id) => <option key={id} value={id}>{shortChainName(id)}</option>)}
              </select>
              <ChevronDown size={14} aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-mute" />
            </div>
          </div>
        </div>

        {!TRADING_ENABLED && <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-line bg-paper/[.04] p-3 text-[11px] leading-5 text-body" role="status"><TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" /><span>Trading is temporarily paused by the operator. You can still inspect live quotes.</span></div>}

        <div className="mt-6 rounded-xl border border-line bg-ink p-4">
          <div className="flex items-center justify-between text-[11px] text-mute"><label htmlFor="swap-amount" className="inline-flex items-center gap-1.5">You pay</label><span className="inline-flex items-center gap-1.5"><Wallet size={14} aria-hidden="true" />Balance: {fromBalance} {from.symbol}</span></div>
          <div className="mt-3 flex items-center gap-3">
            <input id="swap-amount" disabled={busy || Boolean(unknownOutcome)} inputMode="decimal" aria-invalid={/valid amount|amount must|amount greater than zero/i.test(failure) || undefined} aria-describedby={/valid amount|amount must|amount greater than zero/i.test(failure) ? "swap-failure" : undefined} value={amount} onChange={(event) => { setAmount(sanitizeAmountInput(event.target.value, from.decimals)); setFailure(""); invalidateQuote(); }} placeholder="0.0" className="min-w-0 flex-1 bg-transparent text-[26px] font-medium tracking-tight text-paper outline-none placeholder:text-mute" />
            <button type="button" disabled={busy || Boolean(unknownOutcome)} onClick={() => { setPicker("from"); setPickerChainId(from.chainId); setQuery(""); }} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-line bg-surface-2 px-3 py-2 text-[13px] font-medium hover:border-line-strong">
              <TokenIcon symbol={from.symbol} address={from.address} size={24} logoUrl={isExplicitlyVerified(from.verificationStatus) ? from.logoURI : undefined} unverified={!isExplicitlyVerified(from.verificationStatus)} chain={chainKeyForId(from.chainId) ?? undefined} />{from.symbol}<ChevronDown size={14} aria-hidden="true" />
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-[11px] text-mute">
            <span>{payUsd === null ? "—" : "≈ " + money(payUsd)}</span>
            {fromPrice ? <span className="text-faint">1 {from.symbol} = <LivePrice price={fromPrice} /></span> : fromUsdPrice ? <span className="text-faint">1 {from.symbol} ≈ {money(fromUsdPrice)}</span> : null}
            {account && fromBalanceRaw !== null && fromBalanceRaw > 0n ? (
              <span className="ml-auto inline-flex gap-1">
                {[25, 50, 75, 100].map((pct) => (
                  <button key={pct} type="button" disabled={busy || Boolean(unknownOutcome)} onClick={() => { void fillPercent(pct); }} className="min-h-8 rounded-full border border-line px-2.5 text-[10.5px] text-mute hover:border-line-strong hover:text-paper disabled:opacity-50">{pct === 100 ? "Max" : pct + "%"}</button>
                ))}
              </span>
            ) : null}
          </div>
          {insufficientBalance ? <p role="alert" className="mt-2 text-[11px] text-red-200">Insufficient {from.symbol} — balance is {fromBalance} {from.symbol} on {fromChainName}.</p> : null}
          <p className="mt-1 break-all text-[10px] text-faint">{isNativeAsset(from.chainId, from.address) ? "Native " + fromChainName + " token · " + from.symbol : from.address}</p>
        </div>

        <div className="relative z-10 -my-3 flex justify-center">
          <button type="button" aria-label="Reverse swap tokens" disabled={busy || Boolean(unknownOutcome)} onClick={() => { if (to) { const carried = quote ? formatUnits(BigInt(quote.estimate.toAmount), to.decimals) : amount; setFrom(to); setTo(from); setAmount(sanitizeAmountInput(carried, to.decimals)); setFailure(""); invalidateQuote(); setAcknowledgeUnverified(false); } }} className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-body transition hover:border-line-strong hover:text-paper">
            <ArrowDownUp size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="rounded-xl border border-line bg-ink p-4">
          <div className="flex items-center justify-between text-[11px] text-mute"><span className="inline-flex items-center gap-1.5">You receive</span><span className="inline-flex items-center gap-1.5"><Wallet size={14} aria-hidden="true" />Balance: {toBalance} {to?.symbol || ""}</span></div>
          <div className="mt-3 flex items-center gap-3">
            <div title={quote ? displayAmount(quote.estimate.toAmount, to?.decimals || 18) : undefined} className="num min-w-0 flex-1 truncate text-[26px] font-medium tracking-tight text-paper">{quote ? displayAmount(quote.estimate.toAmount, to?.decimals || 18) : "—"}</div>
            <button type="button" disabled={busy || Boolean(unknownOutcome)} onClick={() => { setPicker("to"); setPickerChainId(to?.chainId ?? DEFAULT_CHAIN); setQuery(""); }} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-line bg-surface-2 px-3 py-2 text-[13px] font-medium hover:border-line-strong">
              {to ? <TokenIcon symbol={to.symbol} address={to.address} size={24} logoUrl={isExplicitlyVerified(to.verificationStatus) ? to.logoURI : undefined} unverified={!isExplicitlyVerified(to.verificationStatus)} chain={chainKeyForId(to.chainId) ?? undefined} /> : null}{to?.symbol || "Choose"}<ChevronDown size={14} aria-hidden="true" />
            </button>
          </div>
          <p className="mt-2 text-[11px] text-mute">{quote ? (receiveUsd === null ? "—" : "≈ " + money(receiveUsd)) : loadingQuote ? "Finding a route…" : "Enter an amount — quote updates automatically"}</p>
          <p className="mt-1 break-all text-[10px] text-faint">{to ? (isNativeAsset(to.chainId, to.address) ? "Native " + toChainName + " token · " + to.symbol : to.address === BITCOIN_TOKEN_ADDRESS ? "Native Bitcoin" : to.address) : "Choose a " + toChainName + " token"}</p>
        </div>

        {quote ? (
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl border border-line bg-paper/[.03] p-3.5 text-[11px] sm:grid-cols-4">
            <div><dt className="text-faint">Rate</dt><dd className="num mt-0.5 text-paper">1 {from.symbol} ≈ {(() => { const inn = Number(formatUnits(BigInt(quote.action.fromAmount), from.decimals)); const out = Number(formatUnits(BigInt(quote.estimate.toAmount), to?.decimals || 18)); return inn > 0 && Number.isFinite(out / inn) ? (out / inn).toLocaleString("en-US", { maximumFractionDigits: 6 }) : "—"; })()} {to?.symbol}</dd></div>
            <div><dt className="text-faint">Min received</dt><dd className="num mt-0.5 text-paper">{displayAmount(quote.estimate.toAmountMin, to?.decimals || 18)} {to?.symbol}</dd></div>
            <div><dt className="text-faint">PLUCO fee</dt><dd className="mt-0.5 text-paper">{lifiFeeEnabled ? "Included in quote" : "None"}</dd></div>
            <div><dt className="text-faint">{etaLabel ? "Est. time" : "Route"}</dt><dd className="mt-0.5 text-paper">{etaLabel ?? quote.toolDetails?.name ?? "LI.FI route"}</dd></div>
          </dl>
        ) : null}

        <div className="mt-5 flex items-center justify-between gap-3">
          <label htmlFor="swap-slippage" className="inline-flex items-center gap-1.5 text-[12px] text-mute">Slippage tolerance</label>
          <select id="swap-slippage" disabled={busy || Boolean(unknownOutcome)} value={slippage} onChange={(event) => { setSlippage(event.target.value); invalidateQuote(); }} className="h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper outline-none">
            <option value="0.3">0.3%</option><option value="0.5">0.5%</option><option value="1">1.0%</option><option value="2">2.0%</option><option value="3">3.0%</option>
          </select>
        </div>

        {unverified && <div className="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/[.06] p-3 text-[11px] leading-5 text-amber-100"><div className="flex gap-2"><TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" />A selected token is not explicitly verified (anything not verified is treated as unverified). Confirm the full contract address and understand the risk before trading. Its logo is not shown; a copied logo proves nothing.</div><label className="mt-3 flex min-h-11 items-start gap-2 py-2 text-amber-50"><input type="checkbox" aria-invalid={/acknowledge the unverified/i.test(failure) || undefined} aria-describedby={/acknowledge the unverified/i.test(failure) ? "swap-failure" : undefined} checked={acknowledgeUnverified} onChange={(event) => { setAcknowledgeUnverified(event.target.checked); invalidateQuote(); }} className="mt-0.5 accent-white" /><span>I understand this token is unverified and may be unsafe or illiquid.</span></label></div>}
        {failure && <p id="swap-failure" role="alert" className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-400/25 bg-red-400/[.06] p-3 text-[12px] leading-5 text-red-200"><CircleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{failure}</span></p>}
        {txHash && <p className="mt-3 text-[11px]"><a href={explorerTxUrl(from.chainId, txHash)} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-mute underline underline-offset-4">View transaction on {fromChainName} explorer<ExternalLink size={14} aria-hidden="true" /></a></p>}
        {notice && <p role="status" className="mt-4 flex items-start gap-2.5 rounded-lg border border-line bg-paper/[.04] p-3 text-[12px] leading-5 text-body"><Check size={16} aria-hidden="true" className="mt-0.5 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{notice}</span></p>}
        {pendingApproval && <div role="alert" className="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/[.06] p-3 text-[12px] leading-5 text-amber-100">
          <span className="break-all">Persistent approval: {pendingApproval.spender} can pull up to {formatUnits(BigInt(pendingApproval.amount), pendingApproval.decimals)} {pendingApproval.symbol} from {pendingApproval.account} until the swap spends it or you revoke it. If you abandon this swap, revoke it now.</span>
          <button type="button" disabled={busy || Boolean(unknownOutcome)} onClick={() => void revokeApproval(pendingApproval)} className="mt-2 flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper disabled:opacity-50">Revoke allowance (approve 0)</button>
        </div>}
        {unknownOutcome && <div role="alert" className="mt-4 rounded-lg border border-red-400/25 bg-red-400/[.06] p-3 text-[12px] leading-5 text-red-200">
          <span className="break-all">Transaction submitted, outcome unknown — check the explorer before retrying. Signing stays locked until you confirm you checked.{unknownOutcome.hash ? " Tx: " + unknownOutcome.hash : ""}</span>
          <button type="button" onClick={() => {
            // Persist the unlock so the restored activity lock does
            // not reappear on the next mount; the row stays as-is.
            if (account && unknownOutcome.hash) {
              updateWalletActivity(account, unknownOutcome.chainId ?? from.chainId, unknownOutcome.hash, { settlement: UNKNOWN_SWAP_CHECKED });
            }
            setUnknownOutcome(null);
          }} className="mt-2 flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper">I checked the explorer — unlock</button>
        </div>}
        {quote && needsFreshReview ? (
          <div role="alert" className="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/[.06] p-3 text-[12px] leading-5 text-amber-100">
            <span className="break-all">Refreshed quote changed for the worse. Signing is blocked until you re-review the new terms.</span>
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
            <button type="button" disabled={loadingQuote || loadingTokens || !to || busy} onClick={() => void getQuote()} className="btn w-full disabled:opacity-50">{loadingQuote ? <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> : null}{loadingQuote ? "Finding a route…" : quote ? "Refresh indicative quote" : "Get indicative quote"}</button>
            <button type="button" disabled={connecting} aria-expanded={showConnect} onClick={() => setShowConnect((value) => !value)} className="btn btn-secondary w-full disabled:opacity-50">{connecting ? "Connecting…" : "Connect wallet — choose how"}</button>
            {showConnect ? <WalletButtons /> : null}
          </div>
        ) : from.chainId !== BITCOIN_CHAIN_ID && chainId !== from.chainId ? (
          <button type="button" onClick={() => void switchChain(from.chainId).catch((error) => setFailure(errorMessage(error)))} className="btn mt-5 w-full"><ArrowRightLeft size={16} aria-hidden="true" />Switch to {fromChainName}</button>
        ) : quote && quoteFresh ? (
          TRADING_ENABLED
            ? <button type="button" disabled={busy || Boolean(unknownOutcome) || needsFreshReview || Boolean(quoteImpact && (quoteImpact.level === "confirm" || quoteImpact.level === "no-reference") && !impactConfirmed)} onClick={() => void executeSwap()} className="btn mt-5 w-full disabled:opacity-50">{busy ? <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> : <Check size={16} aria-hidden="true" />} {busy ? "Processing…" : from.chainId === BITCOIN_CHAIN_ID ? "Sign & send Bitcoin payment" : "Confirm swap in wallet"}</button>
            : <button type="button" disabled className="btn mt-5 w-full cursor-not-allowed opacity-50">Trading not enabled</button>
        ) : (
          <button type="button" disabled={loadingQuote || loadingTokens || !to || busy || insufficientBalance} onClick={() => void getQuote()} className="btn mt-5 w-full disabled:opacity-50">{loadingQuote ? <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> : null}{insufficientBalance ? "Insufficient " + from.symbol + " balance" : loadingQuote ? "Finding a route…" : quote ? "Refresh quote" : "Get swap quote"}</button>
        )}
        {quote && <button type="button" onClick={() => void getQuote()} disabled={loadingQuote || busy} className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-1.5 text-center text-[11px] text-mute underline underline-offset-4 hover:text-paper"><RefreshCw size={14} aria-hidden="true" className={loadingQuote ? "animate-spin" : ""} />{quoteFresh && quoteSecondsLeft !== null ? "Quote expires in " + quoteSecondsLeft + "s — refresh" : "Refreshing quote…"}</button>}
        <p className="mt-4 flex items-start justify-center gap-1.5 text-center text-[10px] leading-5 text-faint"><Clock size={14} aria-hidden="true" className="mt-0.5 shrink-0" /><span>{from.chainId === BITCOIN_CHAIN_ID ? "Bitcoin network fees are paid in BTC from your wallet. Quotes expire after 30 seconds. Review the exact transaction before signing." : fromChainName + " gas is paid in " + fromNativeSymbol + ". Quotes expire after 30 seconds. Review the exact transaction in your wallet before signing."}</span></p>
      </section>

      <aside className="min-w-0 space-y-5">
        <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold">Quote details</h3>
          {!quote ? <p className="mt-4 text-[12px] leading-6 text-mute">Your estimated output, minimum received amount, and route fees will appear here after a live quote is returned. {swapFeeDisclosure(lifiFeeEnabled === true)}</p> : (
            <div className="mt-4 space-y-3 text-[12px]">
              <div className="flex justify-between gap-4"><span className="text-mute">Route</span><span>{from.symbol} on {fromChainName} → {to?.symbol} on {toChainName}</span></div>
              <div className="flex justify-between gap-4"><span className="text-mute">Rate</span><span className="num text-right">1 {from.symbol} ≈ {(() => { const inn = Number(formatUnits(BigInt(quote.action.fromAmount), from.decimals)); const out = Number(formatUnits(BigInt(quote.estimate.toAmount), to?.decimals || 18)); return inn > 0 && Number.isFinite(out / inn) ? (out / inn).toLocaleString("en-US", { maximumFractionDigits: 6 }) : "—"; })()} {to?.symbol}</span></div>
              <div className="flex justify-between gap-4"><span className="text-mute">Expected output (exact)</span><span className="num break-all text-right text-paper">{formatUnits(BigInt(quote.estimate.toAmount), to?.decimals || 18)} {to?.symbol}</span></div>
              <div className="flex justify-between gap-4"><span className="text-mute">Minimum received (exact, {slippage}% slippage)</span><span className="num break-all text-right text-paper">{formatUnits(BigInt(quote.estimate.toAmountMin), to?.decimals || 18)} {to?.symbol}</span></div>
              {from.chainId !== BITCOIN_CHAIN_ID && !isNativeAsset(from.chainId, from.address) && quote.estimate.approvalAddress ? <div className="flex justify-between gap-4"><span className="text-mute">Approval spender</span><span className="num break-all text-right text-paper">{quote.estimate.approvalAddress} (verified LI.FI)</span></div> : null}
              {from.chainId === BITCOIN_CHAIN_ID
                ? <div className="flex justify-between gap-4"><span className="text-mute">Bitcoin transaction</span><span className="text-right">PSBT · {btcPsbt ? btcPsbt.inputCount + " input" + (btcPsbt.inputCount === 1 ? "" : "s") : "signed in your Bitcoin wallet"}</span></div>
                : <div className="flex justify-between gap-4"><span className="text-mute">Router destination</span><span className="num break-all text-right text-paper">{quote.transactionRequest.to} (verified LI.FI diamond)</span></div>}
              {btcPsbt ? <div className="flex justify-between gap-4"><span className="text-mute">Bitcoin network fee</span><span className="num text-right text-paper">{formatBtc(btcPsbt.feeSats)} BTC ({btcPsbt.feeSats.toString()} sats)</span></div> : null}
              {btcPsbt ? <div className="flex justify-between gap-4"><span className="text-mute">Total Bitcoin debit</span><span className="num text-right text-paper">{formatBtc(btcPsbt.netDebitSats)} BTC ({btcPsbt.netDebitSats.toString()} sats = quote {quote.action.fromAmount} + fee {btcPsbt.feeSats.toString()})</span></div> : null}
              {btcPsbt ? <div className="flex justify-between gap-4"><span className="text-mute">Change back to you</span><span className="num text-right text-paper">{formatBtc(btcPsbt.changeSats)} BTC ({btcPsbt.changeSats.toString()} sats)</span></div> : null}
              {btcPsbt ? (
                <div>
                  <span className="text-mute">Bitcoin outputs ({btcPsbt.outputs.length})</span>
                  <ul className="mt-1 space-y-1">
                    {btcPsbt.outputs.map((output, index) => (
                      <li key={index} className="num break-all text-right text-[11px] leading-5 text-paper">
                        {formatBtc(output.valueSats)} BTC ({output.valueSats.toString()} sats)
                        {output.isChange ? " — change back to you" : output.isOpReturn ? " — OP_RETURN memo" : " — route output"}
                        <span className="block break-all text-faint">script {output.scriptHex}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {from.chainId !== BITCOIN_CHAIN_ID && !isNativeAsset(from.chainId, from.address) && quote.estimate.approvalAddress && existingAllowance !== null && existingAllowance > BigInt(quote.action.fromAmount) ? (
                <div className="rounded-lg border border-amber-400/30 bg-amber-400/[.06] p-3 text-[11px] leading-5 text-amber-100">
                  Existing allowance warning: spender {quote.estimate.approvalAddress} can already pull up to {formatUnits(existingAllowance, from.decimals)} {from.symbol} — more than this swap needs. That excess persists until revoked.
                  <button type="button" disabled={busy || Boolean(unknownOutcome)} onClick={() => account && void revokeApproval({ token: from.address, symbol: from.symbol, spender: quote.estimate.approvalAddress!, account, decimals: from.decimals, chainId: from.chainId, amount: existingAllowance.toString() })} className="mt-2 flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper disabled:opacity-50">Revoke allowance (approve 0)</button>
                </div>
              ) : null}
              {quoteImpact ? (
                <div className="flex justify-between gap-4">
                  <span className="text-mute">Price impact vs reference at minimum received (est.)</span>
                  <span>{quoteImpact.impactPct === null ? "No reference price" : quoteImpact.impactPct.toFixed(2) + "%"}</span>
                </div>
              ) : null}
              <div className="flex justify-between gap-4"><span className="text-mute">Routing</span><span>{quote.toolDetails?.name || "LI.FI route"}</span></div>
              {etaLabel ? <div className="flex justify-between gap-4"><span className="text-mute">Estimated time</span><span>{etaLabel}{from.chainId !== toChain ? " (cross-chain)" : ""}</span></div> : null}
              {routeSteps.length ? <div className="flex justify-between gap-4"><span className="text-mute">Route steps</span><span className="text-right">{routeSteps.join(" → ")}</span></div> : null}
              {feeDisclosureRows(quote.estimate.feeCosts, lifiFeeEnabled === true).map((fee, index) => <div key={index} className="flex justify-between gap-4"><span className="text-mute">{fee.label}</span><span>{fee.amountUSD ? money(fee.amountUSD) : fee.amount && fee.symbol && fee.decimals !== undefined ? displayAmount(fee.amount, fee.decimals) + " " + fee.symbol : "Included in quote"}</span></div>)}
              {!hasPlucoFeeRow(quote.estimate.feeCosts, lifiFeeEnabled === true) ? <div className="flex justify-between gap-4"><span className="text-mute">PLUCO fee</span><span>{plucoFeeLabel(lifiFeeEnabled === true)}{lifiFeeEnabled ? " (included in quote)" : ""}</span></div> : null}
              {(quote.estimate.gasCosts || []).map((gas, index) => <div key={"gas-" + index} className="flex justify-between gap-4"><span className="text-mute">Estimated gas</span><span>{gas.amountUSD ? money(gas.amountUSD) : gas.estimate && gas.token ? displayAmount(gas.estimate, gas.token.decimals) + " " + gas.token.symbol : "Wallet estimate"}</span></div>)}
              <p className="pt-2 text-[10px] leading-5 text-faint">{swapFeeDisclosure(lifiFeeEnabled === true)} Market prices are indicative. Venue and network fees may apply.</p>
            </div>
          )}
        </section>

        {!hideAssets && <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold"><Coins size={16} aria-hidden="true" className="text-mute" />Browse tokens</h3>
          <p className="mt-2 text-[11px] leading-5 text-mute">Pick any verified token from the dropdown — search by name, symbol or address. Official icons only; unverified tokens show no remote logo.</p>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            <button type="button" disabled={busy || Boolean(unknownOutcome)} onClick={() => { setPicker("from"); setPickerChainId(from.chainId); setQuery(""); }} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-line px-4 text-[11.5px] text-paper hover:border-line-strong"><Search size={14} aria-hidden="true" />Pay token: {from.symbol}<ChevronDown size={14} aria-hidden="true" /></button>
            <button type="button" disabled={busy || Boolean(unknownOutcome)} onClick={() => { setPicker("to"); setPickerChainId(to?.chainId ?? from.chainId); setQuery(""); }} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-line px-4 text-[11.5px] text-paper hover:border-line-strong"><Search size={14} aria-hidden="true" />Receive token: {to?.symbol || "Choose"}<ChevronDown size={14} aria-hidden="true" /></button>
          </div>
        </section>}

        <section className="rounded-xl border border-line p-4">
          <p className="flex items-center gap-1.5 text-[11px] font-medium text-paper"><ShieldCheck size={14} aria-hidden="true" />Token address is identity.</p>
          <p className="mt-1 text-[10px] leading-5 text-mute">Names and symbols can be copied. Verify the full contract address independently. Unverified tokens can be malicious or illiquid; a price or logo is not proof of safety.</p>
        </section>
      </aside>

      {picker && <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/75 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label={"Choose a " + chainNameForId(pickerChainId) + " token"} onClick={() => setPicker(null)}>
        <div ref={pickerRef} tabIndex={-1} className="max-h-[calc(100dvh-2rem)] w-full max-w-[460px] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface p-5 shadow-2xl outline-none" onClick={(event) => event.stopPropagation()}>
          <div className="flex items-center justify-between"><h3 className="text-[17px] font-semibold">Choose {picker === "from" ? "pay" : "receive"} token</h3><button type="button" onClick={() => setPicker(null)} aria-label="Close token picker" className="focus-ring touch-target grid h-8 w-8 place-items-center rounded-full text-mute transition hover:text-paper"><X size={16} aria-hidden="true" /></button></div>
          <div className="relative mt-3">
            <label htmlFor="picker-chain" className="sr-only">Token chain</label>
            <select id="picker-chain" aria-label="Token chain" value={pickerChainId} onChange={(event) => { const id = Number(event.target.value); setPickerChainId(id); setQuery(""); void loadChainTokens(id); }} className="h-11 w-full appearance-none rounded-full border border-line bg-ink px-4 pr-9 text-[12.5px] text-paper outline-none hover:border-line-strong">
              {(picker === "from" ? PAY_CHAIN_IDS : RECEIVE_CHAIN_IDS).map((id) => <option key={id} value={id}>{shortChainName(id)}</option>)}
            </select>
            <ChevronDown size={14} aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-mute" />
          </div>
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-line bg-ink px-3"><Search size={14} aria-hidden="true" className="text-faint" /><input autoFocus aria-label="Search tokens by name, symbol or address" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, symbol or address" className="h-11 min-w-0 flex-1 bg-transparent text-[12px] outline-none" /></div>
          {(() => { const popular = ["ETH", "USDC", "USDT", "DAI", "WBTC", "BTC", "SOL", "MATIC", "BNB", "AVAX"].map((sym) => pickerTokens.find((t) => t.symbol === sym && isExplicitlyVerified(t.verificationStatus))).filter((t): t is Token => Boolean(t)).slice(0, 6); return popular.length ? (
            <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Popular tokens">
              {popular.map((token) => <button key={"pop-" + token.address} type="button" onClick={() => selectToken(token)} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line px-3 text-[11.5px] text-paper hover:border-line-strong"><TokenIcon symbol={token.symbol} address={token.address} size={18} logoUrl={token.logoURI} chain={chainKeyForId(token.chainId) ?? undefined} />{token.symbol}</button>)}
            </div>
          ) : null; })()}
          <p className="mt-3 text-[10px] text-faint">Showing {filtered.length} of {pickerTokens.length} {chainNameForId(pickerChainId)} tokens{filtered.length < pickerTokens.length ? " — search by name, symbol or address to narrow" : ""}</p>
          <div className="mt-1 max-h-[262px] overflow-y-auto divide-y divide-line">
            {filtered.map((token) => <button key={token.chainId + ":" + token.address} type="button" onClick={() => selectToken(token)} className="flex min-w-0 w-full items-center justify-between gap-3 py-3 text-left hover:bg-paper/[.04]"><span className="min-w-0"><span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-paper"><TokenIcon symbol={token.symbol} address={token.address} size={32} logoUrl={isExplicitlyVerified(token.verificationStatus) ? token.logoURI : undefined} unverified={!isExplicitlyVerified(token.verificationStatus)} chain={chainKeyForId(token.chainId) ?? undefined} /><span className="shrink-0">{token.symbol}</span> <span title={token.name} className="min-w-0 truncate font-normal text-mute">{token.name}</span></span><span className="mt-1 block break-all text-[9px] leading-4 text-faint">{isNativeAsset(token.chainId, token.address) ? "Native " + chainNameForId(token.chainId) + " token · " + token.symbol : token.address === BITCOIN_TOKEN_ADDRESS ? "Native Bitcoin · BTC" : token.address}</span></span><span className="shrink-0 text-right">{pickerBalances[token.chainId + ":" + token.address.toLowerCase()] !== undefined ? <span className="num block text-[11px] text-paper">{pickerBalances[token.chainId + ":" + token.address.toLowerCase()]} {token.symbol}</span> : null}<span className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-mute">{isExplicitlyVerified(token.verificationStatus) ? "Verified" : "Unverified"}</span></span></button>)}
            {!filtered.length && <p className="flex flex-col items-center gap-2 py-5 text-center text-[11px] text-mute">{loadingTokens ? "Loading the token list from " + chainNameForId(pickerChainId) + "…" : failure ? "Token list could not be loaded. " + failure : "No curated token matched. Add a contract address below."}</p>}
          </div>
          <div className="mt-4 border-t border-line pt-4"><label htmlFor="custom-token-address" className="text-[11px] text-mute">Custom {chainNameForId(pickerChainId)} token address</label><div className="mt-2 flex gap-2"><input id="custom-token-address" aria-invalid={/valid .* token contract address/i.test(failure) || undefined} aria-describedby={/valid .* token contract address/i.test(failure) ? "custom-token-error" : undefined} value={customAddress} onChange={(event) => setCustomAddress(event.target.value)} placeholder="0x…" disabled={pickerChainId === BITCOIN_CHAIN_ID} className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 text-[11px] outline-none disabled:opacity-50" /><button type="button" disabled={pickerChainId === BITCOIN_CHAIN_ID} onClick={() => void addCustomToken()} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line px-3 text-[11px] hover:bg-paper/[.06] disabled:opacity-50">Inspect &amp; select</button></div>{failure && /valid .* token contract address/i.test(failure) ? <p id="custom-token-error" role="alert" className="mt-2 text-[11px] leading-5 text-red-200">{failure}</p> : null}<p className="mt-2 text-[9px] leading-4 text-faint">Custom tokens are marked unverified, show no remote logo, and are selected directly by full address. Inspection reads metadata from the {chainNameForId(pickerChainId)} RPC (no wallet needed); it does not certify safety or liquidity. Confirm the full address before trading.</p></div>
        </div>
      </div>}
    </div>
  );
}

export default BaseTokenMarket;
