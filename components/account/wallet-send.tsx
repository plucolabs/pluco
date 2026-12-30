"use client";

/**
 * One Send surface for the whole account wallet: pick any asset the wallet
 * holds on any supported EVM chain or Bitcoin, then send it through one
 * guarded flow (review, confirmation checkbox, then signature). Bitcoin
 * uses the existing BIP143 send flow; EVM assets use the guarded transfer with
 * chain + account re-asserted before signing.
 */

import { useMemo, useState } from "react";
import { BrowserProvider, Contract, Interface, ZeroAddress, formatUnits, getAddress, parseUnits, type Eip1193Provider, type Signer } from "ethers";
import { ExternalLink, Loader2, Send } from "lucide-react";
import { BitcoinSend } from "@/components/account/bitcoin-send";
import { useWallet } from "@/components/account/wallet-provider";
import { TokenIcon } from "@/components/ui/token-icon";
import {
  BITCOIN_CHAIN_ID,
  chainKeyForId,
  chainNameForId,
  evmChainById,
  explorerTxUrl,
  isNativeAsset,
} from "@/lib/chains";
import { assertGasAffordable, checkedRecipient } from "@/lib/wallet/assets";
import { getChainProvider } from "@/lib/rpc";
import { assertChainAndAccount, classifyTxError, receiptTimeoutError } from "@/lib/tx-errors";
import { truncateDecimal } from "@/lib/wallet/trader-safety";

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
    const tx = await signer.sendTransaction({ to: recipient, value });
    try {
      const receipt = await tx.wait(1, 180_000);
      if (!receipt || receipt.status !== 1) {
        throw new Error(symbol + " transfer did not confirm successfully on " + chainName + ". Check the explorer before retrying.");
      }
    } catch (cause) {
      if (/timeout/i.test(cause instanceof Error ? cause.message : String(cause))) {
        throw receiptTimeoutError(symbol + " transfer", tx.hash, chainName);
      }
      throw cause;
    }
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
  const tx = await token.transfer(recipient, value);
  try {
    const receipt = await tx.wait(1, 180_000);
    if (!receipt || receipt.status !== 1) {
      throw new Error("Token transfer did not confirm successfully on " + chainName + " (receipt status " + String(receipt?.status ?? "none") + "). Check the explorer before retrying.");
    }
  } catch (cause) {
    if (/timeout/i.test(cause instanceof Error ? cause.message : String(cause))) {
      throw receiptTimeoutError("Token transfer", tx.hash, chainName);
    }
    throw cause;
  }
  return { txHash: tx.hash };
}

type ReviewedEvmSend = {
  chainId: number;
  address: string;
  symbol: string;
  decimals: number;
  amount: string;
  value: bigint;
  recipient: string;
  feeWei: bigint | null;
};

function errorText(cause: unknown, fallback: string): string {
  const classified = classifyTxError(cause, fallback);
  return classified.message || fallback;
}

function EvmAssetSend({
  asset,
  account,
  onSent,
}: {
  asset: WalletSendAsset;
  account: string;
  onSent: () => void | Promise<void>;
}) {
  const { provider, chainId, switchChain } = useWallet();
  const chain = evmChainById(asset.chainId);
  const chainName = chainNameForId(asset.chainId);
  const nativeSymbol = chain?.nativeSymbol ?? "ETH";
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [review, setReview] = useState<ReviewedEvmSend | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  async function reviewSend() {
    setFailure(null);
    setNotice(null);
    setTxHash(null);
    try {
      const to = checkedRecipient(recipient);
      if (to.toLowerCase() === account.toLowerCase()) {
        throw new Error("That recipient is this same wallet. Enter a different destination address.");
      }
      let value: bigint;
      try {
        value = parseUnits(amount.trim(), asset.decimals);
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
        chainId: asset.chainId,
        address: asset.address,
        symbol: asset.symbol,
        decimals: asset.decimals,
        amount: amount.trim(),
        value,
        recipient: to,
        feeWei,
      });
      setConfirmed(false);
    } catch (cause) {
      setReview(null);
      setFailure(errorText(cause, "Could not prepare the transfer. Nothing was sent."));
    }
  }

  async function sendReviewed() {
    if (!review || !confirmed) {
      setFailure("Review the transfer and confirm it before sending.");
      return;
    }
    if (!provider) {
      setFailure("Connect your account wallet first.");
      return;
    }
    if (busy) return;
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
      });
      setTxHash(result.txHash);
      setNotice("Sent " + review.amount + " " + review.symbol + " on " + chainName + ". Confirmed onchain.");
      setReview(null);
      setConfirmed(false);
      setRecipient("");
      setAmount("");
      await onSent();
    } catch (cause) {
      const classified = classifyTxError(cause, "The transfer did not go through.");
      if (classified.txHash) setTxHash(classified.txHash);
      if (classified.kind === "rejected") {
        setFailure("Signature cancelled in your wallet. Nothing was sent.");
      } else {
        setFailure(classified.message || "The transfer did not go through.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="mt-4 grid max-w-[480px] gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!review) void reviewSend();
      }}
    >
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-mute">
        <TokenIcon symbol={asset.symbol} address={asset.address} size={26} logoUrl={asset.logo} chain={chainKeyForId(asset.chainId) ?? undefined} />
        <span className="text-paper">{asset.name}</span>
        <span>· {chainName}</span>
        <span className="text-faint">Balance: {asset.balance ?? "—"} {asset.symbol}</span>
      </div>
      <label className="grid gap-1 text-[12px] text-mute">
        Recipient address on {chainName}
        <input
          value={recipient}
          onChange={(event) => { setRecipient(event.target.value); setReview(null); }}
          disabled={Boolean(review)}
          placeholder="0x…"
          spellCheck={false}
          autoComplete="off"
          className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 font-mono text-[12px] text-paper disabled:opacity-60"
        />
      </label>
      <label className="grid gap-1 text-[12px] text-mute">
        Amount ({asset.symbol})
        <input
          value={amount}
          onChange={(event) => { setAmount(event.target.value); setReview(null); }}
          disabled={Boolean(review)}
          placeholder="0.0"
          inputMode="decimal"
          autoComplete="off"
          className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper disabled:opacity-60"
        />
      </label>

      {review ? (
        <>
          <div className="rounded-xl border border-line bg-ink p-4 text-[12.5px] leading-6 text-body">
            <p>
              You are sending <strong className="text-paper">{review.amount} {review.symbol}</strong> on{" "}
              <strong className="text-paper">{chainName}</strong> to{" "}
              <span className="break-all font-mono text-paper">{review.recipient}</span>.
            </p>
            <p className="mt-1">
              {review.feeWei !== null
                ? "Estimated network fee: " + truncateDecimal(formatUnits(review.feeWei, 18), 6) + " " + nativeSymbol + "."
                : "Network fee is shown in your wallet before you approve."}
            </p>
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
              disabled={busy || !confirmed}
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
      {failure ? <p role="alert" className="max-w-[520px] break-words text-[12px] leading-5 text-gold">{failure}</p> : null}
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
  const selected = useMemo(
    () => assets.find((asset) => asset.key === selectedKey) ?? assets[0] ?? null,
    [assets, selectedKey],
  );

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
        Asset
        <select
          value={selected?.key ?? ""}
          onChange={(event) => setSelectedKey(event.target.value)}
          className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper"
        >
          {assets.map((asset) => (
            <option key={asset.key} value={asset.key}>
              {asset.symbol} · {chainNameForId(asset.chainId)}
              {asset.balance ? " · " + asset.balance : ""}
            </option>
          ))}
        </select>
      </label>
      {selected?.chainId === BITCOIN_CHAIN_ID ? (
        bitcoinAddress ? (
          <BitcoinSend
            key="bitcoin-send"
            address={bitcoinAddress}
            publicKey={bitcoinPublicKey}
            signHash={signBitcoinHash}
            unavailable={bitcoinUnavailable}
            onSent={onSent}
          />
        ) : (
          <p role="status" className="mt-3 max-w-[520px] rounded-lg border border-line bg-ink px-3 py-2 text-[12px] leading-5 text-body">
            Bitcoin is unavailable right now in this account wallet. Your EVM assets are unaffected.
          </p>
        )
      ) : selected ? (
        <EvmAssetSend key={selected.key} asset={selected} account={account} onSent={onSent} />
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
