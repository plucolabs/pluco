/**
 * Signer holder for the legacy device (embedded) wallet.
 *
 * IMPORTANT: this provider is NOT wired into WalletProvider and the legacy
 * device wallet is NOT a marketplace signer — mint, buy, sell, studio and
 * launch do not work with it. Those flows use the connected email/Google/
 * passkey wallet or a wallet app. The legacy wallet exists for recovery:
 * unlock it in the wallet panel to see balances, reveal its seed phrase,
 * and withdraw ETH, tokens or NFTs.
 *
 * Only unlockEmbedded/lockEmbedded are used (by the wallet panel, to
 * hold/drop the in-memory signer). The former dead EIP-1193 adapter
 * export was removed in the Lane B wallet comb; nothing should claim
 * this wallet transacts on the marketplace.
 */

import { HDNodeWallet, JsonRpcProvider, getAddress } from "ethers";
import { loadWallet, walletFrom } from "./embedded-wallet";
import { isValidBaseRpcUrl } from "../rpc";

const RPC_OVERRIDE = process.env.NEXT_PUBLIC_BASE_RPC_URL;
const RPC_URL = isValidBaseRpcUrl(RPC_OVERRIDE) ? RPC_OVERRIDE! : "https://mainnet.base.org";
const CHAIN_ID = 8453;

let rpc: JsonRpcProvider | null = null;
let signer: HDNodeWallet | null = null;

function baseProvider(): JsonRpcProvider {
  // No staticNetwork: a wrong-chain endpoint is rejected, not trusted.
  if (!rpc) rpc = new JsonRpcProvider(RPC_URL, CHAIN_ID);
  return rpc;
}

/** Decrypt the device wallet and hold its signer in memory for this session. */
export async function unlockEmbedded(passphrase: string): Promise<string> {
  const stored = loadWallet();
  if (!stored) throw new Error("No wallet on this device.");
  const wallet = await walletFrom(stored, passphrase);
  const address = getAddress(await wallet.getAddress());
  signer = wallet.connect(baseProvider()) as HDNodeWallet;
  return address;
}

/** Drop the in-memory signer. The encrypted wallet on disk is kept. */
export function lockEmbedded(): void {
  signer = null;
}
