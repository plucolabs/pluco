"use client";

/**
 * One Send surface for the whole account wallet: pick any asset the wallet
 * holds on any supported EVM chain or Bitcoin, then send it through one
 * guarded flow (review, confirmation checkbox, then signature). Bitcoin
 * uses the existing BIP143 send flow; EVM assets use the guarded transfer with
 * chain + account re-asserted before signing.
 */

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { BrowserProvider, Contract, Interface, ZeroAddress, formatUnits, getAddress, parseUnits, type Eip1193Provider, type Signer } from "ethers";
import { ExternalLink, Loader2, Send } from "lucide-react";
import { BitcoinSend } from "@/components/account/bitcoin-send";
import { useWallet } from "@/components/account/wallet-provider";
import { TokenIcon } from "@/components/ui/token-icon";
import { NetworkPicker } from "@/components/account/network-picker";
import { sendNetworksForSymbol } from "@/lib/wallet/network-picker";
import {
  BITCOIN_CHAIN_ID,
  CHAIN_TOKENS,
  chainKeyForId,
  chainNameForId,
  evmChainById,
  explorerTxUrl,
  isNativeAsset,
} from "@/lib/chains";
import { assertGasAffordable, checkedRecipient } from "@/lib/wallet/assets";
import { getChainProvider } from "@/lib/rpc";
import { assertChainAndAccount, classifyTxError, guardBroadcast } from "@/lib/tx-errors";
import { recipientWarning, truncateDecimal, type RecipientWarning } from "@/lib/wallet/trader-safety";
import {
  isEnsName,
  maxAmountString,
  resolveEnsName,
  tokenAmountUsd,
  usdToTokenAmount,
} from "@/lib/wallet/send-helpers";
import { UNKNOWN_SEND_CHECKED, loadWalletActivity, recordWalletActivity, unknownSendLock, updateWalletActivity } from "@/lib/wallet/activity";
import { formatTokenPrice } from "@/lib/token-prices";

export type WalletSendAsset = {
  key: string;
  chainId: number;
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  logo?: string;
  /** Readable balance for the picker, or "—" when unknown. */
  balance?: string;
  /** Exact raw smallest-unit balance (string) for Max, when read. */
  rawBalance?: string;
  /** USD price per whole token when priced; enables the USD toggle. */
  priceUsd?: number | null;
};

const TRANSFER_ABI = new Interface(["function transfer(address to, uint256 amount) returns (bool)"]);

const ERC20_TRANSFER_ABI = [
  "function decimals() view returns (uint8)",
  "function balanceOf(address owner) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
];

type WalletAssetTransfer = {
  signer: Signer;
  owner: string;
  chainId: number;
  chainName: string;
  nativeSymbol: string;
  tokenAddress: string;
  symbol: string;
  decimals: number;
  amount: string;
  to: string;
  assertBeforeSign?: () => Promise<void>;
  onSubmitted?: (hash: string) => void;
};

/** Chain-aware guarded transfer for any EVM asset held by the account wallet. */
async function sendWalletAsset(options: WalletAssetTransfer): Promise<{ txHash: string }> {
  const chainName = options.chainName || evmChainById(options.chainId)?.name || "chain " + options.chainId;
  const symbol = options.symbol || evmChainById(options.chainId)?.nativeSymbol || "ETH";
  const signer = options.signer;
  const owner = options.owner;
  const provider = signer.provider;
  if (!provider) throw new Error("Wallet provider is unavailable. Nothing was sent.");
  const recipient = checkedRecipient(options.to);
  if (recipient.toLowerCase() === owner.toLowerCase()) {
    throw new Error("That recipient is this same wallet. Enter a different destination address.");
  }
  let value: bigint;
  try {
    value = parseUnits(options.amount.trim(), options.decimals);
  } catch {
    throw new Error("Enter a valid amount using " + symbol + "'s decimal precision.");
  }
  if (value <= 0n) throw new Error("Enter an amount greater than zero.");
  if (isNativeAsset(options.chainId, options.tokenAddress)) {
    const [balance, gas, feeData] = await Promise.all([
      provider.getBalance(owner),
      provider.estimateGas({ from: owner, to: recipient, value }),
      provider.getFeeData(),
    ]);
    const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
    const gasReserve = gasPrice ? gas * gasPrice : 0n;
    if (BigInt(balance) < value + gasReserve) {
      throw new Error(
        "Amount plus " + chainName + " gas exceeds your " + symbol + " balance (" + formatUnits(balance, 18) + " " + symbol + "). Nothing was sent."
      );
    }
    await options.assertBeforeSign?.();
    // Any error after the send is attempted (except a wallet rejection
    // or a definite receipt failure) is outcome-unknown and locks.
    const tx = await guardBroadcast(
      () => signer.sendTransaction({ to: recipient, value, chainId: options.chainId }),
      symbol + " transfer",
      chainName,
      options.onSubmitted,
    );
    return { txHash: tx.hash };
  }
  const checkedToken = getAddress(options.tokenAddress.trim());
  if (checkedToken === ZeroAddress) throw new Error("The zero address is not a valid token contract.");
  const token = new Contract(checkedToken, ERC20_TRANSFER_ABI, signer);
  const [onchainDecimals, balance] = await Promise.all([
    token.decimals() as Promise<bigint>,
    token.balanceOf(owner) as Promise<bigint>,
  ]);
  if (Number(onchainDecimals) !== options.decimals) {
    throw new Error(
      symbol + " decimals on " + chainName + " are " + Number(onchainDecimals) + ", not " + options.decimals + ". Nothing was sent — refresh balances and review the amount."
    );
  }
  if (BigInt(balance) < value) {
    throw new Error("Amount exceeds your " + symbol + " balance (" + formatUnits(balance, options.decimals) + " " + symbol + ") — nothing was sent.");
  }
  const simulated = await token.transfer.staticCall(recipient, value);
  if (simulated === false) {
    throw new Error("The token contract refused this transfer (returned false in simulation). Nothing was sent.");
  }
  await assertGasAffordable(
    signer,
    owner,
    () => token.transfer.estimateGas(recipient, value) as Promise<bigint>,
    "token transfer",
    { nativeSymbol: options.nativeSymbol, chainName }
  );
  await options.assertBeforeSign?.();
  const tx = await guardBroadcast(
    () => token.transfer(recipient, value, { chainId: options.chainId }),
    "Token transfer",
    chainName,
    options.onSubmitted,
  );
  return { txHash: tx.hash };
}

type ReviewedEvmSend = {
  /** Account that reviewed this send; a different account can never sign it. */
  account: string;
  chainId: number;
  address: string;
  symbol: string;
  decimals: number;
  amount: string;
  value: bigint;
  recipient: string;
  /** ENS name the recipient was resolved from, when applicable. */
  ensName?: string;
  feeWei: bigint | null;
  warning: RecipientWarning;
};

/** Contracts on this chain a plain transfer to which usually strands funds. */
function knownContractsFor(asset: WalletSendAsset): string[] {
  const chain = evmChainById(asset.chainId);
  return [
    asset.address,
    ...(chain
      ? [chain.lifi.diamond, chain.lifi.permit2, chain.lifi.permit2Proxy, chain.multicallAddress,
         ...(chain.wrappedNative ? [chain.wrappedNative] : [])]
      : []),
    ...(CHAIN_TOKENS[asset.chainId] ?? []).map((token) => token.address),
  ];
}

function recipientWarningText(warning: RecipientWarning): string | null {
  if (warning === "burn") return "Warning: that is a burn address — sending there destroys the asset permanently.";
  if (warning === "known-contract") return "Warning: that recipient is a known contract (router/token/multicall), not a wallet — funds sent there are usually unrecoverable.";
  if (warning === "self") return "Warning: that is this same wallet.";
  return null;
}

function errorText(cause: unknown, fallback: string): string {
  const classified = classifyTxError(cause, fallback);
  return classified.message || fallback;
}

/** Which field a send failure belongs to, for aria-invalid/describedby.
 * Transaction-level failures return null and stay a plain alert. */
function failureField(failure: string | null): "recipient" | "amount" | null {
  if (!failure) return null;
  if (/recipient|ENS|destination address|valid address/i.test(failure)) return "recipient";
  if (/amount|balance|Max|gas/i.test(failure)) return "amount";
  return null;
}

function EvmAssetSend({
  asset,
  account,
  onSent,
  onLockChange,
}: {
  asset: WalletSendAsset;
  account: string;
  onSent: () => void | Promise<void>;
  /** Reports busy/review/unknown so the asset picker can lock: switching
   * asset remounts this form and would drop that state. */
  onLockChange?: (locked: boolean) => void;
}) {
  const { provider, chainId, switchChain } = useWallet();
  const chain = evmChainById(asset.chainId);
  const chainName = chainNameForId(asset.chainId);
  const nativeSymbol = chain?.nativeSymbol ?? "ETH";
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [amountMode, setAmountMode] = useState<"token" | "usd">("token");
  const [maxBusy, setMaxBusy] = useState(false);
  const [review, setReview] = useState<ReviewedEvmSend | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  // Outcome-unknown lock: a send was attempted and may still confirm.
  // Signing stays locked until the user confirms they checked.
  // Restore a persisted outcome-unknown lock (activity store) so a
  // remount/reload cannot bypass it; hash-less unknowns are session-only.
  const [unknownOutcome, setUnknownOutcome] = useState<{ hash: string | null; chainId?: number } | null>(() => {
    const persisted = unknownSendLock(loadWalletActivity(account));
    return persisted ? { hash: persisted.txHash, chainId: persisted.chainId } : null;
  });
  const inFlight = useRef(false);
  const formId = useId();
  const recipientId = formId + "-recipient";
  const warningId = formId + "-recipient-warning";
  const failureId = formId + "-failure";
  const pickerLocked = busy || Boolean(review) || Boolean(unknownOutcome);
  useEffect(() => {
    onLockChange?.(pickerLocked);
    return () => onLockChange?.(false);
  }, [pickerLocked, onLockChange]);
  const liveWarning = recipient.trim()
    ? recipientWarning(recipient.trim(), { self: account, knownContracts: knownContractsFor(asset) })
    : null;

  async function reviewSend() {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await reviewSendInner();
    } finally {
      inFlight.current = false;
    }
  }

  async function reviewSendInner() {
    setFailure(null);
    setNotice(null);
    setTxHash(null);
    try {
      let to: string;
      let ensName: string | undefined;
      if (isEnsName(recipient)) {
        ensName = recipient.trim().toLowerCase();
        const resolved = await resolveEnsName(ensName).catch(() => {
          throw new Error("ENS resolution failed (Ethereum RPC unreachable). Enter the 0x address instead — nothing was sent.");
        });
        if (!resolved) throw new Error("That ENS name has no address record. Nothing was sent.");
        to = checkedRecipient(resolved);
      } else {
        to = checkedRecipient(recipient);
      }
      if (to.toLowerCase() === account.toLowerCase()) {
        throw new Error("That recipient is this same wallet. Enter a different destination address.");
      }
      const effectiveAmount = amountMode === "usd"
        ? usdToTokenAmount(amount.trim(), asset.priceUsd, asset.decimals)
        : amount.trim();
      if (!effectiveAmount) {
        throw new Error(asset.priceUsd
          ? "Enter a valid USD amount."
          : "No USD price is available for " + asset.symbol + " right now — enter the token amount.");
      }
      let value: bigint;
      try {
        value = parseUnits(effectiveAmount, asset.decimals);
      } catch {
        throw new Error("Enter a valid amount using " + asset.symbol + "'s decimal precision.");
      }
      if (value <= 0n) throw new Error("Enter an amount greater than zero.");
      let feeWei: bigint | null = null;
      try {
        const rpc = getChainProvider(asset.chainId);
        const native = isNativeAsset(asset.chainId, asset.address);
        const gas = native
          ? await rpc.estimateGas({ from: account, to, value })
          : await rpc.estimateGas({
              from: account,
              to: asset.address,
              data: TRANSFER_ABI.encodeFunctionData("transfer", [to, value]),
            });
        const feeData = await rpc.getFeeData();
        const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
        if (gasPrice) feeWei = BigInt(gas) * BigInt(gasPrice);
      } catch {
        feeWei = null;
      }
      setReview({
        account,
        chainId: asset.chainId,
        address: asset.address,
        symbol: asset.symbol,
        decimals: asset.decimals,
        amount: effectiveAmount,
        value,
        recipient: to,
        ensName,
        feeWei,
        warning: recipientWarning(to, { self: account, knownContracts: knownContractsFor(asset) }),
      });
      setConfirmed(false);
    } catch (cause) {
      setReview(null);
      setFailure(errorText(cause, "Could not prepare the transfer. Nothing was sent."));
    }
  }

  async function sendReviewed() {
    if (unknownOutcome) {
      setFailure("A previous transfer was submitted, outcome unknown — check the explorer and unlock below before sending again.");
      return;
    }
    if (!review || !confirmed) {
      setFailure("Review the transfer and confirm it before sending.");
      return;
    }
    if (!provider) {
      setFailure("Connect your account wallet first.");
      return;
    }
    if (inFlight.current || busy) return;
    if (review.account.toLowerCase() !== account.toLowerCase()) {
      setReview(null);
      setConfirmed(false);
      setFailure("The account changed since this transfer was reviewed. Review it again from the current account — nothing was sent.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    setNotice(null);
    try {
      if (chainId !== review.chainId) await switchChain(review.chainId);
      const activeBrowser = new BrowserProvider(provider as unknown as Eip1193Provider);
      const signer = await activeBrowser.getSigner();
      const assertNow = async () => {
        const [network, address] = await Promise.all([activeBrowser.getNetwork(), signer.getAddress()]);
        assertChainAndAccount(network.chainId, address, account, review.chainId, chainName);
      };
      await assertNow();
      const result = await sendWalletAsset({
        signer,
        owner: account,
        chainId: review.chainId,
        chainName,
        nativeSymbol,
        tokenAddress: review.address,
        symbol: review.symbol,
        decimals: review.decimals,
        amount: review.amount,
        to: review.recipient,
        assertBeforeSign: assertNow,
        onSubmitted: (hash) => {
          recordWalletActivity(account, {
            kind: "send",
            label: "Send " + review.amount + " " + review.symbol + " on " + chainName,
            chainId: review.chainId,
            txHash: hash,
          });
        },
      });
      updateWalletActivity(account, review.chainId, result.txHash, { status: "confirmed" });
      setTxHash(result.txHash);
      setNotice("Sent " + review.amount + " " + review.symbol + " on " + chainName + ". Confirmed onchain.");
      setReview(null);
      setConfirmed(false);
      setRecipient("");
      setAmount("");
      await onSent();
    } catch (cause) {
      const classified = classifyTxError(cause, "The transfer did not go through.");
      if (classified.kind === "receipt-timeout") {
        // Outcome unknown (hash may be unknown too): lock signing.
        setUnknownOutcome({ hash: classified.txHash, chainId: review.chainId });
        if (classified.txHash) setTxHash(classified.txHash);
      }
      if (classified.txHash) {
        setTxHash(classified.txHash);
        if (classified.kind === "receipt-timeout" &&
            !loadWalletActivity(account).some((row) => row.chainId === review.chainId && row.txHash.toLowerCase() === classified.txHash!.toLowerCase())) {
          // Persist the lock even when onSubmitted never fired.
          recordWalletActivity(account, {
            kind: "send",
            label: "Send " + review.amount + " " + review.symbol + " on " + chainName,
            chainId: review.chainId,
            txHash: classified.txHash,
            status: "unknown",
          });
        } else {
          updateWalletActivity(account, review.chainId, classified.txHash, {
            status: classified.kind === "receipt-timeout" ? "unknown" : "failed",
          });
        }
      }
      if (classified.kind === "rejected") {
        setFailure("Signature cancelled in your wallet. Nothing was sent.");
      } else {
        setFailure(classified.message || "The transfer did not go through.");
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function fillMax() {
    if (maxBusy || review) return;
    setFailure(null);
    const raw = asset.rawBalance && /^\d+$/.test(asset.rawBalance) ? BigInt(asset.rawBalance) : null;
    if (raw === null) {
      setFailure("The exact balance is not read yet — refresh balances, then use Max.");
      return;
    }
    setMaxBusy(true);
    try {
      let reserve = 0n;
      if (isNativeAsset(asset.chainId, asset.address)) {
        // Leave room for gas: estimate a plain transfer at current fees.
        try {
          const rpc = getChainProvider(asset.chainId);
          const [gas, feeData] = await Promise.all([
            rpc.estimateGas({ from: account, to: account, value: 0n }),
            rpc.getFeeData(),
          ]);
          const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
          if (gasPrice) reserve = BigInt(gas) * BigInt(gasPrice);
        } catch {
          reserve = 0n;
        }
      }
      const max = maxAmountString(raw, asset.decimals, reserve);
      if (max === "0") {
        setFailure("Balance does not cover the amount plus " + chainName + " gas.");
        return;
      }
      setAmountMode("token");
      setAmount(max);
      setReview(null);
      if (isNativeAsset(asset.chainId, asset.address) && reserve === 0n) {
        setFailure("Max filled with the full balance; gas is paid from the same balance, so reduce slightly if the review fails.");
      }
    } finally {
      setMaxBusy(false);
    }
  }

  const amountUsd = amountMode === "token" ? tokenAmountUsd(amount, asset.priceUsd) : null;
  const usdConverted = amountMode === "usd"
    ? usdToTokenAmount(amount.trim(), asset.priceUsd, asset.decimals)
    : null;

  return (
    <form
      className="mt-4 grid max-w-[480px] gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!review) void reviewSend();
      }}
    >
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-mute">
        <TokenIcon symbol={asset.symbol} address={asset.address} size={22} logoUrl={asset.logo} chain={chainKeyForId(asset.chainId) ?? undefined} />
        <span className="text-paper">{asset.name}</span>
        <span>· {chainName}</span>
        <span className="text-faint">Balance: {asset.balance ?? "—"} {asset.symbol}</span>
      </div>
      <label className="grid gap-1 text-[12px] text-mute" htmlFor={recipientId}>
        Recipient address or ENS name (receives on {chainName})
        <input
          id={recipientId}
          aria-invalid={failureField(failure) === "recipient" || undefined}
          aria-describedby={
            [
              !review && liveWarning && liveWarning !== "self" ? warningId : null,
              failureField(failure) === "recipient" ? failureId : null,
            ].filter(Boolean).join(" ") || undefined
          }
          value={recipient}
          onChange={(event) => { setRecipient(event.target.value); setReview(null); }}
          disabled={Boolean(review)}
          placeholder="0x… or name.eth"
          spellCheck={false}
          autoComplete="off"
          className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 font-mono text-[12px] text-paper disabled:opacity-60"
        />
      </label>
      {!review && liveWarning && liveWarning !== "self" ? (
        <p id={warningId} role="alert" className="max-w-[520px] break-words text-[12px] leading-5 text-gold">
          {recipientWarningText(liveWarning)}
        </p>
      ) : null}
      <div className="grid gap-1">
        <span className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-mute">
          <label htmlFor={"send-amount-" + asset.key}>
            Amount ({amountMode === "usd" ? "USD" : asset.symbol})
          </label>
          <span className="flex items-center gap-1">
            {asset.priceUsd ? (
              <>
                <button
                  type="button"
                  disabled={Boolean(review)}
                  aria-pressed={amountMode === "token"}
                  onClick={() => { setAmountMode("token"); setAmount(""); setReview(null); }}
                  className={"inline-flex min-h-11 items-center rounded-full border px-3 text-[11px] disabled:opacity-50 " + (amountMode === "token" ? "border-paper bg-paper text-ink" : "border-line text-mute")}
                >
                  {asset.symbol}
                </button>
                <button
                  type="button"
                  disabled={Boolean(review)}
                  aria-pressed={amountMode === "usd"}
                  onClick={() => { setAmountMode("usd"); setAmount(""); setReview(null); }}
                  className={"inline-flex min-h-11 items-center rounded-full border px-3 text-[11px] disabled:opacity-50 " + (amountMode === "usd" ? "border-paper bg-paper text-ink" : "border-line text-mute")}
                >
                  USD
                </button>
              </>
            ) : null}
            <button
              type="button"
              disabled={Boolean(review) || maxBusy}
              onClick={() => void fillMax()}
              className="inline-flex min-h-11 items-center rounded-full border border-line px-3 text-[11px] text-mute hover:text-paper disabled:opacity-50"
            >
              {maxBusy ? "…" : "Max"}
            </button>
          </span>
        </span>
        <input
          id={"send-amount-" + asset.key}
          aria-invalid={failureField(failure) === "amount" || undefined}
          aria-describedby={failureField(failure) === "amount" ? failureId : undefined}
          value={amount}
          onChange={(event) => { setAmount(event.target.value); setReview(null); }}
          disabled={Boolean(review)}
          placeholder="0.0"
          inputMode="decimal"
          autoComplete="off"
          className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper disabled:opacity-60"
        />
        {amountUsd !== null && amount.trim() ? (
          <span className="text-[11px] text-faint">≈ {formatTokenPrice(amountUsd)} at the current price</span>
        ) : null}
        {amountMode === "usd" && amount.trim() ? (
          <span className="text-[11px] text-faint">
            {usdConverted
              ? "≈ " + usdConverted + " " + asset.symbol + " at the current price (exact amount shown at review)"
              : "Enter a valid USD amount."}
          </span>
        ) : null}
        {!asset.priceUsd ? (
          <span className="text-[11px] text-faint">No USD price for {asset.symbol} right now, so USD entry is unavailable.</span>
        ) : null}
      </div>

      {review ? (
        <>
          <div className="rounded-xl border border-line bg-ink p-4 text-[12.5px] leading-6 text-body">
            <p>
              You are sending <strong className="text-paper">{review.amount} {review.symbol}</strong> on{" "}
              <strong className="text-paper">{chainName}</strong> to{" "}
              <span className="break-all font-mono text-paper">{review.recipient}</span>
              {review.ensName ? <> (resolved from <span className="text-paper">{review.ensName}</span>)</> : null}.
            </p>
            <p className="mt-1">
              {review.feeWei !== null
                ? "Estimated network fee: " + truncateDecimal(formatUnits(review.feeWei, 18), 6) + " " + nativeSymbol + "."
                : "Network fee is shown in your wallet before you approve."}
            </p>
            {review.warning ? (
              <p role="alert" className="mt-1 text-gold">{recipientWarningText(review.warning)}</p>
            ) : null}
            {!isNativeAsset(review.chainId, review.address) ? (
              <p className="mt-1">This transfer spends {review.symbol} only; {nativeSymbol} stays in your wallet for gas.</p>
            ) : null}
          </div>
          <label className="flex min-h-11 cursor-pointer items-start gap-2 py-1 text-[12.5px] leading-6 text-body">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1" />
            I checked the recipient address, the asset, the amount and the network fee. Transfers cannot be reversed.
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || !confirmed || Boolean(unknownOutcome)}
              onClick={() => void sendReviewed()}
              className="btn inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50"
            >
              {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Send size={13} aria-hidden="true" />}
              Send {review.amount} {review.symbol}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => { setReview(null); setConfirmed(false); }}
              className="btn-secondary inline-flex min-h-11 items-center text-[12px] disabled:opacity-50"
            >
              Edit details
            </button>
          </div>
        </>
      ) : (
        <button type="submit" className="btn inline-flex min-h-11 w-fit items-center gap-1.5 text-[12px]">
          <Send size={13} aria-hidden="true" /> Review send
        </button>
      )}

      <p className="text-[11px] leading-5 text-faint">
        Only the selected asset on {chainName} is sent. Nothing is signed until you confirm above and approve the exact
        transaction in your wallet.
      </p>
      {unknownOutcome ? (
        <div role="alert" className="max-w-[520px] rounded-lg border border-red-400/25 bg-red-400/[.06] p-3 text-[12px] leading-5 text-red-200">
          <span className="break-all">Transfer submitted, outcome unknown — check the {chainName} explorer before retrying. Sending stays locked until you confirm you checked.{unknownOutcome.hash ? " Tx: " + unknownOutcome.hash : ""}</span>
          <button type="button" onClick={() => {
            // Persist the unlock so the restored lock does not reappear
            // on the next mount; the row itself stays outcome-unknown.
            if (unknownOutcome.hash) {
              updateWalletActivity(account, unknownOutcome.chainId ?? asset.chainId, unknownOutcome.hash, { settlement: UNKNOWN_SEND_CHECKED });
            }
            setUnknownOutcome(null);
          }} className="mt-2 flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper">I checked the explorer — unlock</button>
        </div>
      ) : null}
      {failure ? <p id={failureId} role="alert" className="max-w-[520px] break-words text-[12px] leading-5 text-gold">{failure}</p> : null}
      {notice ? (
        <p role="status" className="max-w-[520px] break-words text-[12px] leading-5 text-body">
          {notice}
          {txHash ? (
            <a href={explorerTxUrl(asset.chainId, txHash)} target="_blank" rel="noreferrer" className="ml-2 inline-flex min-h-11 items-center gap-1 underline underline-offset-4">
              View transaction <ExternalLink size={12} aria-hidden="true" />
            </a>
          ) : null}
        </p>
      ) : null}
    </form>
  );
}

export function WalletSend({
  assets,
  onSent,
}: {
  assets: WalletSendAsset[];
  onSent: () => void | Promise<void>;
}) {
  const {
    account,
    bitcoinAddress,
    bitcoinPublicKey,
    bitcoinUnavailable,
    signBitcoinHash,
  } = useWallet();
  const [selectedKey, setSelectedKey] = useState("");
  const [pickerLocked, setPickerLocked] = useState(false);
  const selected = useMemo(
    () => assets.find((asset) => asset.key === selectedKey) ?? assets.find((asset) => asset.chainId === 1) ?? assets[0] ?? null,
    [assets, selectedKey],
  );
  // Token first, then network: only networks where this token is
  // actually held (available to send), never every network.
  const sendSymbols = useMemo(
    () => [...new Map(assets.map((asset) => [asset.symbol, asset])).values()],
    [assets],
  );
  const sendNetworks = selected ? sendNetworksForSymbol(assets, selected.symbol) : [];

  if (!account) {
    return (
      <p className="mt-3 text-[12px] leading-6 text-mute">
        Sign in or connect a wallet to send assets from your EVM Wallet.
      </p>
    );
  }
  if (!assets.length) {
    return (
      <p className="mt-3 text-[12px] leading-6 text-mute">
        No asset with a balance to send yet. Receive funds into your EVM Wallet first.
      </p>
    );
  }

  return (
    <div>
      <label className="grid max-w-[480px] gap-1 text-[12px] text-mute">
        Token to send
        <span className="flex items-center gap-2">
          {selected ? <TokenIcon symbol={selected.symbol} logoUrl={selected.logo} size={22} /> : null}
          <select
            value={selected?.symbol ?? ""}
            disabled={pickerLocked}
            onChange={(event) => {
              if (pickerLocked) return;
              const first = assets.find((asset) => asset.symbol === event.target.value && asset.chainId === 1) ?? assets.find((asset) => asset.symbol === event.target.value);
              if (first) setSelectedKey(first.key);
            }}
            className="focus-ring h-11 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper disabled:opacity-60"
          >
            {sendSymbols.map((asset) => (
              <option key={asset.symbol} value={asset.symbol}>
                {asset.symbol} · {asset.name}
              </option>
            ))}
          </select>
        </span>
      </label>
      {selected ? (
        <div className="mt-3">
          <NetworkPicker
            label={"Network to send " + selected.symbol + " on"}
            networks={sendNetworks}
            value={selected.chainId}
            disabled={pickerLocked}
            onChange={(chainId) => {
              const match = assets.find(
                (asset) => asset.symbol === selected.symbol && asset.chainId === chainId);
              if (match) setSelectedKey(match.key);
            }}
          />
          <p className="mt-1.5 text-[11px] leading-5 text-faint">
            Balance on {chainNameForId(selected.chainId)}: {selected.balance ?? "—"} {selected.symbol}
          </p>
        </div>
      ) : null}
      {selected?.chainId === BITCOIN_CHAIN_ID ? (
        bitcoinAddress ? (
          <BitcoinSend
            key={"bitcoin-send:" + bitcoinAddress}
            account={account}
            priceUsd={selected.priceUsd ?? null}
            address={bitcoinAddress}
            publicKey={bitcoinPublicKey}
            signHash={signBitcoinHash}
            unavailable={bitcoinUnavailable}
            onSent={onSent}
            onLockChange={setPickerLocked}
          />
        ) : (
          <p role="status" className="mt-3 max-w-[520px] rounded-lg border border-line bg-ink px-3 py-2 text-[12px] leading-5 text-body">
            Bitcoin is unavailable right now in this account wallet. Your EVM assets are unaffected.
          </p>
        )
      ) : selected ? (
        <EvmAssetSend key={selected.key + ":" + account} asset={selected} account={account} onSent={onSent} onLockChange={setPickerLocked} />
      ) : null}
      {!bitcoinAddress && bitcoinUnavailable ? (
        <p className="mt-3 text-[11px] leading-5 text-faint">
          Bitcoin is unavailable right now: the sign-in project does not have Bitcoin extended-chain wallets enabled for
          this account.
        </p>
      ) : null}
    </div>
  );
}

export default WalletSend;
