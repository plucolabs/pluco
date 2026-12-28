/**
 * Balance and transfer helpers for the embedded wallet.
 *
 * Works for any token on the chain: native ETH, any ERC-20 by contract address, and any
 * ERC-721 collection (enumerable ones list their token ids; others just report the count).
 *
 * Money-safety: recipients/contracts are checksummed and the zero address is
 * rejected (sending there burns funds), decimals and balances are re-read
 * onchain immediately before signing, false-returning ERC-20 transfers are
 * caught by simulation, and every send awaits its receipt status. A receipt
 * timeout throws a RECEIPT_TIMEOUT error carrying the hash — the outcome is
 * unknown, not failed.
 */

import { Contract, JsonRpcProvider, ZeroAddress, formatUnits, getAddress, parseUnits, type HDNodeWallet } from "ethers";
import { assertSignerOnBase, receiptTimeoutError } from "../tx-errors.ts";

const RPC_URL = process.env.NEXT_PUBLIC_BASE_RPC_URL || "https://mainnet.base.org";
const RECEIPT_TIMEOUT_MS = 180_000;

const ERC20_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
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

export async function readEthBalance(owner: string, provider = baseProvider()): Promise<bigint> {
  return provider.getBalance(getAddress(owner));
}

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
  return { address: checked, name: String(name), symbol: String(symbol), decimals: dec, raw: BigInt(raw), formatted: formatUnits(raw, dec) };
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
  return { collection: checked, name: String(name), symbol: String(symbol), count, tokenIds };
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

/** Await the receipt; timeout = outcome unknown (locked), never "failed". */
export async function awaitReceipt<T extends SentTx>(tx: T, label: string): Promise<T> {
  let receipt: { status: number | null } | null;
  try {
    receipt = await tx.wait(1, RECEIPT_TIMEOUT_MS);
  } catch (cause) {
    if (/timeout/i.test(cause instanceof Error ? cause.message : String(cause))) {
      throw receiptTimeoutError(label, tx.hash);
    }
    throw cause;
  }
  if (!receipt || receipt.status !== 1) {
    throw new Error(label + " did not confirm successfully on Base (receipt status " + String(receipt?.status ?? "none") + "). Check BaseScan before retrying.");
  }
  return tx;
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
  const tx = await token.transfer(recipient, value);
  return awaitReceipt(tx, "Token transfer");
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
  const tx = await signer.sendTransaction({ to: recipient, value });
  return awaitReceipt(tx, "ETH transfer");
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
  const tx = await nft.safeTransferFrom(owner, recipient, id);
  return awaitReceipt(tx, "NFT transfer");
}
