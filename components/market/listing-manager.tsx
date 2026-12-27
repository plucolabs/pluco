"use client";

import { useState } from "react";
import { BrowserProvider, Contract, formatEther, parseEther } from "ethers";
import { Ban, ExternalLink, Loader2, Pencil, RefreshCw, ShieldOff, Tag } from "lucide-react";
import { useWallet } from "@/components/account/wallet-provider";
import { BASE_MAINNET, loadChainConfig } from "@/lib/chain-config";

const ABI = [
  "function updatePrice(uint256 listingId,uint256 price)",
  "function cancel(uint256 listingId)",
  "function listings(uint256 listingId) view returns(address seller,address collection,uint256 tokenId,uint256 price,bool active)",
];
const NFT_ABI = [
  "function approve(address to,uint256 tokenId)",
  "function getApproved(uint256 tokenId) view returns(address)",
  "function isApprovedForAll(address owner,address operator) view returns(bool)",
  "function setApprovalForAll(address operator,bool approved)",
];
const ZERO = "0x0000000000000000000000000000000000000000";

export function ListingManager({ listingId, seller, priceWei, marketplaceAddress }: {
  listingId: number;
  marketplaceAddress: string;
  seller: string;
  priceWei: string;
}) {
  const { account, provider, switchChain } = useWallet();
  const [price, setPrice] = useState(() => formatEther(BigInt(priceWei)));
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [txHash, setTxHash] = useState("");
  const [cancelled, setCancelled] = useState(false);
  const [revoked, setRevoked] = useState(false);

  if (!account || account.toLowerCase() !== seller.toLowerCase()) return null;

  async function signer() {
    if (!provider || !account) throw new Error("Reconnect the wallet that created this listing.");
    const config = await loadChainConfig();
    if (!marketplaceAddress || config.chainId !== BASE_MAINNET) throw new Error("The Base marketplace is not configured.");
    await switchChain(BASE_MAINNET);
    const wallet = new BrowserProvider(provider as never);
    const signer = await wallet.getSigner();
    if ((await signer.getAddress()).toLowerCase() !== account.toLowerCase()) {
      throw new Error("The wallet account changed. Reconnect the wallet that created this listing.");
    }
    return signer;
  }

  async function submit(action: "price" | "cancel") {
    setBusy(action);
    setNotice("");
    setTxHash("");
    try {
      let nextPrice = BigInt(0);
      if (action === "price") {
        try {
          nextPrice = parseEther(price.trim());
        } catch {
          throw new Error("Enter a valid ETH price.");
        }
        if (nextPrice <= BigInt(0)) throw new Error("Enter a price greater than zero.");
      }
      const market = new Contract(marketplaceAddress, ABI, await signer());
      if (action === "price") {
        await market.updatePrice.staticCall(listingId, nextPrice);
        const tx = await market.updatePrice(listingId, nextPrice);
        setTxHash(tx.hash);
        setNotice("Price update submitted. Waiting for Base confirmation…");
        const receipt = await tx.wait();
        if (!receipt || receipt.status !== 1) throw new Error("Price update did not confirm.");
        setNotice("Listing price updated on Base. Refresh to see the new price everywhere.");
      } else {
        await market.cancel.staticCall(listingId);
        const tx = await market.cancel(listingId);
        setTxHash(tx.hash);
        setNotice("Delisting submitted. Waiting for Base confirmation…");
        const receipt = await tx.wait();
        if (!receipt || receipt.status !== 1) throw new Error("Delisting did not confirm.");
        setCancelled(true);
        setNotice("Listing cancelled on Base. The marketplace approval for this token is still in place — revoke it below if you do not plan to relist.");
      }
    } catch (error) {
      const code = (error as { code?: number }).code;
      setNotice(code === 4001 ? "Transaction cancelled in wallet." : error instanceof Error ? error.message : "Listing update failed.");
    } finally {
      setBusy("");
    }
  }

  /** Revoke the persistent per-token (or for-all) marketplace approval. */
  async function revokeApproval() {
    setBusy("revoke");
    setNotice("");
    setTxHash("");
    try {
      const walletSigner = await signer();
      const market = new Contract(marketplaceAddress, ABI, walletSigner);
      const row = await market.listings(listingId);
      const collection = String(row[1]);
      const tokenId = BigInt(row[2]);
      const nft = new Contract(collection, NFT_ABI, walletSigner);
      const [approved, approvedAll] = await Promise.all([
        nft.getApproved(tokenId).then(String).catch(() => null),
        nft.isApprovedForAll(account, marketplaceAddress).then(Boolean).catch(() => null),
      ]);
      if (approved?.toLowerCase() !== marketplaceAddress.toLowerCase() && !approvedAll) {
        setRevoked(true);
        setNotice("The marketplace is not approved for this token anymore — nothing to revoke.");
        return;
      }
      let tx;
      if (approved?.toLowerCase() === marketplaceAddress.toLowerCase()) {
        await nft.approve.staticCall(ZERO, tokenId);
        tx = await nft.approve(ZERO, tokenId);
      } else {
        await nft.setApprovalForAll.staticCall(marketplaceAddress, false);
        tx = await nft.setApprovalForAll(marketplaceAddress, false);
      }
      setTxHash(tx.hash);
      setNotice("Approval revoke submitted. Waiting for Base confirmation…");
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) throw new Error("Approval revoke did not confirm.");
      setRevoked(true);
      setNotice("Marketplace approval revoked. The marketplace can no longer transfer this token; relisting will ask for a fresh approval.");
    } catch (error) {
      const code = (error as { code?: number }).code;
      setNotice(code === 4001 ? "Transaction cancelled in wallet." : error instanceof Error ? error.message : "Approval revoke failed.");
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="mt-4 rounded-2xl border border-line bg-surface p-4" aria-label="Manage your listing">
      <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[.14em] text-faint"><Tag size={14} aria-hidden="true" />Your listing</p>
      {!cancelled ? (
        <>
          <label className="mt-3 flex items-center gap-1.5 text-[11px] text-mute" htmlFor="pluco-listing-price"><Tag size={14} aria-hidden="true" />Price in ETH</label>
          <div className="mt-1 flex gap-2">
            <input id="pluco-listing-price" inputMode="decimal" value={price} disabled={busy !== ""}
              onChange={(event) => setPrice(event.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 py-2 text-[13px] text-paper outline-none focus:border-paper/40 disabled:opacity-50" />
            <button type="button" onClick={() => void submit("price")} disabled={busy !== ""} className="btn-secondary disabled:opacity-50">
              {busy === "price" ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Pencil size={14} aria-hidden="true" />} Update
            </button>
          </div>
          <button type="button" onClick={() => void submit("cancel")} disabled={busy !== ""}
            className="mt-3 inline-flex items-center gap-1.5 text-[11.5px] text-mute transition hover:text-paper disabled:opacity-50">
            {busy === "cancel" ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Ban size={14} aria-hidden="true" />} Cancel listing
          </button>
          <p className="mt-2 text-[11px] leading-5 text-faint">
            Cancelling removes the listing but not the marketplace approval for this token — that approval
            persists until the token moves or you revoke it. You will be offered a revoke right after cancelling.
          </p>
        </>
      ) : (
        <div className="mt-3">
          <p className="text-[12px] leading-5 text-mute">
            This listing is cancelled. The marketplace approval for this token remains until revoked.
          </p>
          {!revoked ? (
            <button type="button" onClick={() => void revokeApproval()} disabled={busy !== ""} className="btn-secondary mt-3 disabled:opacity-50">
              {busy === "revoke" ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <ShieldOff size={14} aria-hidden="true" />}
              {busy === "revoke" ? "Revoking…" : "Revoke marketplace approval"}
            </button>
          ) : null}
          <button type="button" onClick={() => window.location.reload()} className="ml-2 inline-flex items-center gap-1.5 text-[11.5px] text-mute underline hover:text-paper">
            <RefreshCw size={13} aria-hidden="true" /> Refresh page
          </button>
        </div>
      )}
      {notice ? <p role="status" className="mt-3 break-all text-[11px] leading-5 text-mute">{notice}{txHash ? <a className="ml-1 inline-flex items-center gap-1 underline text-paper" href={"https://basescan.org/tx/" + txHash} target="_blank" rel="noreferrer">View transaction<ExternalLink size={14} aria-hidden="true" /></a> : null}</p> : null}
    </section>
  );
}
