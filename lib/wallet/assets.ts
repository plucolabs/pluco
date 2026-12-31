/**
 * Balance and transfer helpers for the embedded wallet.
 *
 * Works for any token on the chain: native gas token, any ERC-20 by
 * contract address, and any ERC-721 collection (enumerable ones list
 * their token ids; others just report the count). Every helper accepts
 * the chain's read provider, so the same code serves Base (8453) and
 * every other supported EVM chain (lib/chains.ts).
 *
 * Money-safety: recipients/contracts are checksummed and the zero address is
 * rejected (sending there burns funds), decimals and balances are re-read
 * onchain immediately before signing, false-returning ERC-20 transfers are
 * caught by simulation, and every send awaits its receipt status. A receipt
 * timeout throws a RECEIPT_TIMEOUT error carrying the hash — the outcome is
 * unknown, not failed.
 */

import { Contract, JsonRpcProvider, ZeroAddress, formatUnits, getAddress, parseUnits, type HDNodeWallet, type Signer } from "ethers";
import { assertSignerOnBase, awaitBroadcastReceipt, guardBroadcast, outcomeUnknownError } from "../tx-errors.ts";
import {
  MAX_TOKEN_NAME_LENGTH,
  MAX_TOKEN_SYMBOL_LENGTH,
  approvalNeedsZeroFirst,
  sanitizeTokenText,
} from "./trader-safety.ts";

const RPC_URL = process.env.NEXT_PUBLIC_BASE_RPC_URL || "https://mainnet.base.org";
const RECEIPT_TIMEOUT_MS = 180_000;

const ERC20_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
];

const ERC721_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function balanceOf(address) view returns (uint256)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenOfOwnerByIndex(address, uint256) view returns (uint256)",
  "function tokenURI(uint256) view returns (string)",
  "function safeTransferFrom(address from, address to, uint256 tokenId)",
];

export type TokenBalance = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  raw: bigint;
  formatted: string;
};

export type NftHolding = {
  collection: string;
  name: string;
  symbol: string;
  count: number;
  /** Decimal strings: token ids can exceed Number.MAX_SAFE_INTEGER. */
  tokenIds: string[] | null;
};

export function baseProvider(): JsonRpcProvider {
  return new JsonRpcProvider(RPC_URL, 8453, { staticNetwork: true });
}

/** Native gas-token balance (ETH, POL, BNB, AVAX…) on whichever chain `provider` reads. */
export async function readEthBalance(owner: string, provider = baseProvider()): Promise<bigint> {
  return provider.getBalance(getAddress(owner));
}

export const readNativeBalance = readEthBalance;

/** Read one ERC-20 by contract address. Throws if the address is not an ERC-20. */
export async function readToken(address: string, owner: string, provider = baseProvider()): Promise<TokenBalance> {
  const checked = checkedContract(address, "token contract");
  const token = new Contract(checked, ERC20_ABI, provider);
  const [name, symbol, decimals, raw] = await Promise.all([
    token.name() as Promise<string>,
    token.symbol() as Promise<string>,
    token.decimals() as Promise<bigint>,
    token.balanceOf(getAddress(owner)) as Promise<bigint>,
  ]);
  const dec = Number(decimals);
  if (!Number.isInteger(dec) || dec < 0 || dec > 36) {
    throw new Error("That token reported invalid decimals (" + String(decimals) + "), so amounts cannot be shown safely.");
  }
  // Name/symbol are attacker-controlled: strip control/format chars
  // and cap length before they reach any confirmation surface.
  const cleanSymbol = sanitizeTokenText(symbol, MAX_TOKEN_SYMBOL_LENGTH);
  const cleanName = sanitizeTokenText(name, MAX_TOKEN_NAME_LENGTH);
  if (!cleanSymbol) {
    throw new Error("That token reported no usable symbol, so it cannot be shown safely.");
  }
  return { address: checked, name: cleanName || cleanSymbol, symbol: cleanSymbol, decimals: dec, raw: BigInt(raw), formatted: formatUnits(raw, dec) };
}

/** Read the holdings of an ERC-721 collection for an owner. */
export async function readNfts(collection: string, owner: string, provider = baseProvider(), maxIds = 50): Promise<NftHolding> {
  const checked = checkedContract(collection, "collection contract");
  const nft = new Contract(checked, ERC721_ABI, provider);
  const [name, symbol, rawCount] = await Promise.all([
    nft.name() as Promise<string>,
    nft.symbol() as Promise<string>,
    nft.balanceOf(getAddress(owner)) as Promise<bigint>,
  ]);
  const count = Number(rawCount);
  let tokenIds: string[] | null = null;
  try {
    const ids: string[] = [];
    for (let i = 0; i < Math.min(count, maxIds); i += 1) {
      ids.push((await (nft.tokenOfOwnerByIndex(owner, i) as Promise<bigint>)).toString());
    }
    tokenIds = ids;
  } catch {
    // Collection is not enumerable; the count is still right.
    tokenIds = null;
  }
  const cleanSymbol = sanitizeTokenText(symbol, MAX_TOKEN_SYMBOL_LENGTH);
  const cleanName = sanitizeTokenText(name, MAX_TOKEN_NAME_LENGTH);
  return { collection: checked, name: cleanName || cleanSymbol || "Unknown collection", symbol: cleanSymbol, count, tokenIds };
}

function checkedAmount(amount: string, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error("Token decimals are unknown, so the amount cannot be converted safely. Re-read the token first.");
  }
  const value = parseUnits(amount.trim(), decimals);
  if (value <= BigInt(0)) throw new Error("Enter an amount greater than zero.");
  return value;
}

/**
 * Checksummed recipient, zero address rejected: ETH, ERC-20 and ERC-721
 * transfers to 0x000…000 burn the asset irreversibly.
 */
export function checkedRecipient(to: string): string {
  let address: string;
  try {
    address = getAddress(to.trim());
  } catch {
    throw new Error("Enter a valid recipient address.");
  }
  if (address === ZeroAddress) {
    throw new Error("That is the zero address (0x000…000) — sending there would burn the asset permanently. Enter the real destination wallet.");
  }
  return address;
}

export function checkedContract(address: string, label: string): string {
  let checked: string;
  try {
    checked = getAddress(address.trim());
  } catch {
    throw new Error("Enter a valid " + label + " address.");
  }
  if (checked === ZeroAddress) {
    throw new Error("The zero address is not a valid " + label + ".");
  }
  return checked;
}

/**
 * A wallet decrypted from the device store has no provider attached, and
 * ethers cannot send without one. Connect it to Base before signing.
 */
function connected(wallet: HDNodeWallet): HDNodeWallet {
  return wallet.provider ? wallet : (wallet.connect(baseProvider()) as HDNodeWallet);
}

/** Assert Base + this wallet's account immediately before signing. */
async function assertWallet(wallet: HDNodeWallet): Promise<HDNodeWallet> {
  const signer = connected(wallet);
  await assertSignerOnBase(signer, await wallet.getAddress());
  return signer;
}

type SentTx = { hash: string; wait: (confirms?: number, timeout?: number) => Promise<{ status: number | null } | null> };

/**
 * Await the receipt under outcome-unknown rules: status 1 confirms,
 * status 0 / replaced-with-receipt is a definite failure, and ANY
 * other wait error (timeout, network, missing receipt) is outcome
 * unknown carrying the hash — never "failed", callers stay locked.
 */
export async function awaitReceipt<T extends SentTx>(tx: T, label: string, chainName = "Base"): Promise<T> {
  return awaitBroadcastReceipt(tx, label, chainName, RECEIPT_TIMEOUT_MS);
}

/**
 * Native-token-for-gas check before signing a contract call: estimated
 * gas at the current fee must be covered by the signer's native balance.
 */
export async function assertGasAffordable(
  signer: Signer,
  owner: string,
  estimateGas: () => Promise<bigint>,
  label: string,
  options: { nativeSymbol?: string; chainName?: string } = {}
): Promise<void> {
  const symbol = options.nativeSymbol || "ETH";
  const chainName = options.chainName || "Base";
  const provider = signer.provider;
  if (!provider) throw new Error("Wallet provider is unavailable. Nothing was sent.");
  const [balance, gas, feeData] = await Promise.all([
    provider.getBalance(owner),
    estimateGas(),
    provider.getFeeData(),
  ]);
  const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
  if (gasPrice && balance < gas * gasPrice) {
    throw new Error(
      "Not enough " + symbol + " on " + chainName + " for gas for the " + label + " (balance " +
      formatUnits(balance, 18) + " " + symbol + "). Nothing was sent."
    );
  }
  if (balance === 0n) {
    throw new Error("You need " + symbol + " on " + chainName + " for gas before the " + label + ". Nothing was sent.");
  }
}

type ApprovalOptions = {
  signer: Signer;
  account: string;
  tokenAddress: string;
  spender: string;
  /** EVM chain id the token/spender live on (selects zero-first rules and messages). */
  chainId?: number;
  chainName?: string;
  nativeSymbol?: string;
  /** Re-assert chain/account immediately before each signature. */
  assertBeforeSign?: () => Promise<void>;
  onSubmitted?: (hash: string) => void;
};

async function sendApproval(
  token: Contract,
  options: ApprovalOptions,
  amount: bigint,
  label: string
): Promise<string> {
  // Simulate first: false-returning approve() is caught before signing.
  const simulated = await token.approve.staticCall(options.spender, amount);
  if (simulated === false) {
    throw new Error("The token contract refused the " + label + " (returned false in simulation). Nothing was sent.");
  }
  await assertGasAffordable(
    options.signer,
    options.account,
    () => token.approve.estimateGas(options.spender, amount) as Promise<bigint>,
    label,
    { nativeSymbol: options.nativeSymbol, chainName: options.chainName }
  );
  await options.assertBeforeSign?.();
  const tx = await guardBroadcast(
    // Pin chainId in the contract overrides: if the wallet switched
    // chains after assertBeforeSign, the send must fail, not land on
    // the wrong chain.
    () => token.approve(options.spender, amount, { chainId: options.chainId ?? 8453 }),
    label === "revoke" ? "Allowance revoke" : "Token approval",
    options.chainName,
    options.onSubmitted,
    RECEIPT_TIMEOUT_MS,
  );
  return tx.hash;
}


/**
 * Re-read an allowance after a confirmed approval/revoke. Any failure
 * here is post-broadcast: the approval transaction exists, so the
 * error carries its hash as outcome-unknown and callers stay locked
 * until the user checks the explorer, instead of blindly re-approving.
 */
async function rereadAllowanceAfterBroadcast(
  token: Contract,
  options: ApprovalOptions,
  spender: string,
  txHash: string,
  label: string,
): Promise<bigint> {
  try {
    return BigInt(await token.allowance(options.account, spender));
  } catch (cause) {
    throw outcomeUnknownError(label, txHash, options.chainName, cause);
  }
}

/**
 * Approve exactly `amount` (never unlimited): simulate, check the
 * false return, gas+balance check, USDT zero-first reset when a
 * non-zero allowance must change, then re-read the allowance after
 * confirmation. Returns the verified allowance and tx hash (null
 * when the existing allowance already covered the amount).
 */
export async function approveExactAmount(
  options: ApprovalOptions & { amount: bigint }
): Promise<{ allowance: bigint; txHash: string | null }> {
  const token = new Contract(checkedContract(options.tokenAddress, "token contract"), ERC20_ABI, options.signer);
  const spender = checkedContract(options.spender, "approval spender");
  const opts = { ...options, spender };
  let current = BigInt(await token.allowance(options.account, spender));
  if (current >= options.amount) return { allowance: current, txHash: null };
  let txHash: string | null = null;
  if (approvalNeedsZeroFirst(options.tokenAddress, current, options.amount, options.chainId)) {
    txHash = await sendApproval(token, opts, 0n, "approval reset");
    current = await rereadAllowanceAfterBroadcast(token, opts, spender, txHash, "Token approval reset");
    if (current !== 0n) {
      throw outcomeUnknownError("Token approval reset", txHash, options.chainName,
        new Error("USDT allowance reset did not take effect (allowance is still non-zero). The swap was not sent."));
    }
  }
  txHash = await sendApproval(token, opts, options.amount, "approval");
  const allowance = await rereadAllowanceAfterBroadcast(token, opts, spender, txHash, "Token approval");
  if (allowance < options.amount) {
    throw outcomeUnknownError("Token approval", txHash, options.chainName,
      new Error("Approval confirmed but the re-read allowance is below the approved amount. The swap was not sent."));
  }
  return { allowance, txHash };
}

/**
 * Revoke an allowance (approve 0) with the same simulation,
 * false-return, gas and re-read checks. No-op when already zero.
 */
export async function revokeAllowance(
  options: ApprovalOptions
): Promise<{ allowance: bigint; txHash: string | null }> {
  const token = new Contract(checkedContract(options.tokenAddress, "token contract"), ERC20_ABI, options.signer);
  const spender = checkedContract(options.spender, "approval spender");
  const current = BigInt(await token.allowance(options.account, spender));
  if (current === 0n) return { allowance: 0n, txHash: null };
  const txHash = await sendApproval(token, { ...options, spender }, 0n, "revoke");
  const allowance = await rereadAllowanceAfterBroadcast(token, options, spender, txHash, "Allowance revoke");
  if (allowance !== 0n) {
    throw outcomeUnknownError("Allowance revoke", txHash, options.chainName,
      new Error("Revoke confirmed but the re-read allowance is still non-zero."));
  }
  return { allowance, txHash };
}

/** Send any ERC-20 held by this wallet. Awaits the confirmed receipt. */
export async function sendToken(wallet: HDNodeWallet, tokenAddress: string, to: string, amount: string, decimals: number) {
  const signer = await assertWallet(wallet);
  const owner = await wallet.getAddress();
  const recipient = checkedRecipient(to);
  const token = new Contract(checkedContract(tokenAddress, "token contract"), ERC20_ABI, signer);
  // Decimals and balance are re-read onchain: a stale or spoofed decimals
  // value would send the wrong magnitude of tokens.
  const [onchainDecimals, balance] = await Promise.all([
    token.decimals() as Promise<bigint>,
    token.balanceOf(owner) as Promise<bigint>,
  ]);
  if (Number(onchainDecimals) !== decimals) {
    throw new Error(
      "Token decimals changed (shown " + decimals + ", onchain " + Number(onchainDecimals) + "). Nothing was sent — refresh balances and review the amount."
    );
  }
  const value = checkedAmount(amount, decimals);
  if (BigInt(balance) < value) {
    throw new Error("Amount exceeds your token balance (" + formatUnits(balance, decimals) + ") — nothing was sent.");
  }
  // Some ERC-20s return false instead of reverting; simulation catches that
  // before any transaction is signed.
  const simulated = await token.transfer.staticCall(recipient, value);
  if (simulated === false) {
    throw new Error("The token contract refused this transfer (returned false in simulation). Nothing was sent.");
  }
  await assertGasAffordable(signer, owner, () => token.transfer.estimateGas(recipient, value) as Promise<bigint>, "token transfer");
  await assertSignerOnBase(signer, owner);
  return guardBroadcast(() => token.transfer(recipient, value, { chainId: 8453 }), "Token transfer", "Base", undefined, RECEIPT_TIMEOUT_MS);
}

/** Send ETH. Awaits the confirmed receipt. */
export async function sendEth(wallet: HDNodeWallet, to: string, amount: string) {
  const signer = await assertWallet(wallet);
  const owner = await wallet.getAddress();
  const recipient = checkedRecipient(to);
  const value = checkedAmount(amount, 18);
  const provider = signer.provider;
  if (!provider) throw new Error("Wallet provider is unavailable. Nothing was sent.");
  const [balance, gas, feeData] = await Promise.all([
    provider.getBalance(owner),
    provider.estimateGas({ from: owner, to: recipient, value }),
    provider.getFeeData(),
  ]);
  const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
  const gasReserve = gasPrice ? gas * gasPrice : 0n;
  if (balance < value + gasReserve) {
    throw new Error(
      "Amount plus Base gas exceeds your ETH balance (" + formatUnits(balance, 18) + " ETH). Nothing was sent."
    );
  }
  return guardBroadcast(() => signer.sendTransaction({ to: recipient, value, chainId: 8453 }), "ETH transfer", "Base", undefined, RECEIPT_TIMEOUT_MS);
}

/** Send an ERC-721 token the wallet owns. Token id is a decimal string. Awaits the receipt. */
export async function sendNft(wallet: HDNodeWallet, collection: string, to: string, tokenId: string) {
  if (!/^\d+$/.test(tokenId.trim())) throw new Error("Enter a valid token id.");
  const signer = await assertWallet(wallet);
  const owner = await wallet.getAddress();
  const recipient = checkedRecipient(to);
  const nft = new Contract(checkedContract(collection, "collection contract"), ERC721_ABI, signer);
  const id = BigInt(tokenId.trim());
  const currentOwner = String(await nft.ownerOf(id));
  if (currentOwner.toLowerCase() !== owner.toLowerCase()) {
    throw new Error("This wallet does not own token " + tokenId.trim() + " (owner is " + currentOwner + "). Nothing was sent.");
  }
  // Simulate: catches receiver-contract rejection before signing.
  await nft.safeTransferFrom.staticCall(owner, recipient, id);
  await assertGasAffordable(signer, owner, () => nft.safeTransferFrom.estimateGas(owner, recipient, id) as Promise<bigint>, "NFT transfer");
  await assertSignerOnBase(signer, owner);
  return guardBroadcast(() => nft.safeTransferFrom(owner, recipient, id, { chainId: 8453 }), "NFT transfer", "Base", undefined, RECEIPT_TIMEOUT_MS);
}
