/**
 * EIP-1193 adapter for the legacy device (embedded) wallet.
 *
 * IMPORTANT: this provider is NOT wired into WalletProvider and the legacy
 * device wallet is NOT a marketplace signer — mint, buy, sell, studio and
 * launch do not work with it. Those flows use the connected email/Google/
 * passkey wallet or a wallet app. The legacy wallet exists for recovery:
 * unlock it in the wallet panel to see balances, reveal its seed phrase,
 * and withdraw ETH, tokens or NFTs.
 *
 * Only unlockEmbedded/lockEmbedded are used today (by the wallet panel, to
 * hold/drop the in-memory signer). embeddedProvider is retained for a
 * possible future wiring; until then nothing should claim it transacts
 * on the marketplace.
 */

import { HDNodeWallet, JsonRpcProvider, getBytes, getAddress } from "ethers";
import type { InjectedProvider } from "@/lib/injected-wallet";
import { loadWallet, walletFrom } from "./embedded-wallet";

const RPC_URL = process.env.NEXT_PUBLIC_BASE_RPC_URL || "https://mainnet.base.org";
const CHAIN_ID = 8453;
const DETACHED_KEY = "pluco.embedded.detached";

let rpc: JsonRpcProvider | null = null;
let signer: HDNodeWallet | null = null;
let signerAddress: string | null = null;

function baseProvider(): JsonRpcProvider {
  if (!rpc) rpc = new JsonRpcProvider(RPC_URL, CHAIN_ID, { staticNetwork: true });
  return rpc;
}

/** Address of the wallet stored on this device, if there is one. */
export function embeddedAddress(): string | null {
  try {
    return loadWallet()?.address ?? null;
  } catch {
    return null;
  }
}

/** Address of the unlocked signer, if the wallet is unlocked in this session. */
export function embeddedUnlockedAddress(): string | null {
  return signerAddress;
}

/** True when the user explicitly disconnected the device wallet on this browser. */
export function isEmbeddedDetached(): boolean {
  try {
    return window.localStorage.getItem(DETACHED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setEmbeddedDetached(detached: boolean): void {
  try {
    if (detached) window.localStorage.setItem(DETACHED_KEY, "1");
    else window.localStorage.removeItem(DETACHED_KEY);
  } catch {
    // The in-memory connection still works when storage is unavailable.
  }
}

/** Decrypt the device wallet and hold its signer in memory for this session. */
export async function unlockEmbedded(passphrase: string): Promise<string> {
  const stored = loadWallet();
  if (!stored) throw new Error("No wallet on this device.");
  const wallet = await walletFrom(stored, passphrase);
  const address = getAddress(await wallet.getAddress());
  signer = wallet.connect(baseProvider()) as HDNodeWallet;
  signerAddress = address;
  return address;
}

/** Drop the in-memory signer. The encrypted wallet on disk is kept. */
export function lockEmbedded(): void {
  signer = null;
  signerAddress = null;
}

function requireSigner(): HDNodeWallet {
  if (!signer) throw new Error("Your device wallet is locked. Unlock it in Wallets to send transactions.");
  // The stored wallet may have been replaced or removed after unlocking;
  // never sign with a key that no longer matches the device wallet.
  if (!signerAddress || embeddedAddress()?.toLowerCase() !== signerAddress.toLowerCase()) {
    lockEmbedded();
    throw new Error("Your device wallet changed. Unlock it again in Wallets to send transactions.");
  }
  return signer;
}

async function request({ method, params }: { method: string; params?: unknown[] | object }): Promise<unknown> {
  const address = embeddedAddress();
  const list = Array.isArray(params) ? params : params === undefined ? [] : [params];

  switch (method) {
    case "eth_requestAccounts":
    case "eth_accounts":
      if (!address) throw Object.assign(new Error("No wallet on this device."), { code: 4100 });
      return [address];
    case "eth_chainId":
      return "0x" + CHAIN_ID.toString(16);
    case "net_version":
      return String(CHAIN_ID);
    case "wallet_switchEthereumChain":
    case "wallet_addEthereumChain":
      return null;
    case "personal_sign": {
      const wallet = requireSigner();
      const message = list[0];
      if (typeof message !== "string") throw new Error("Invalid sign request.");
      return wallet.signMessage(message.startsWith("0x") ? getBytes(message) : message);
    }
    case "eth_signTypedData_v4": {
      const wallet = requireSigner();
      const raw = list[1];
      if (typeof raw !== "string") throw new Error("Invalid typed-data sign request.");
      let parsed: { domain?: Record<string, unknown>; types?: Record<string, unknown>; primaryType?: string; message?: Record<string, unknown> };
      try {
        parsed = JSON.parse(raw) as typeof parsed;
      } catch {
        throw new Error("Invalid typed-data sign request.");
      }
      if (!parsed.domain || !parsed.types || !parsed.message) throw new Error("Invalid typed-data sign request.");
      const types = { ...parsed.types } as Record<string, Array<{ name: string; type: string }>>;
      delete types.EIP712Domain;
      return wallet.signTypedData(parsed.domain, types, parsed.message);
    }
    case "eth_sendTransaction": {
      const wallet = requireSigner();
      const tx = (list[0] ?? {}) as { from?: string; to?: string; data?: string; value?: string; gas?: string };
      if (tx.from && tx.from.toLowerCase() !== signerAddress?.toLowerCase()) {
        throw new Error("This transaction is for a different wallet than the unlocked device wallet.");
      }
      if (!tx.to && !tx.data) throw new Error("Transaction is missing a recipient.");
      const response = await wallet.sendTransaction({
        // No recipient means a contract deployment (e.g. launching a collection).
        to: tx.to || undefined,
        data: tx.data,
        value: tx.value ? BigInt(tx.value) : undefined,
        gasLimit: tx.gas ? BigInt(tx.gas) : undefined,
      });
      return response.hash;
    }
    default:
      return baseProvider().send(method, list);
  }
}

export const embeddedProvider: InjectedProvider = { request };
