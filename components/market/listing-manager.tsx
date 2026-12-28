"use client";

import { useRef, useState } from "react";
import { BrowserProvider, Contract, formatEther, parseEther } from "ethers";
import { Ban, ExternalLink, Loader2, Pencil, RefreshCw, ShieldOff, Tag } from "lucide-react";
import { useWallet } from "@/components/account/wallet-provider";
import { BASE_MAINNET, loadChainConfig } from "@/lib/chain-config";
import { waitForReceipt } from "@/lib/rpc";
import { invalidateCatalog } from "@/lib/market/use-catalog";
import { assertBaseAndAccount, classifyTxError, isAllowedMarketplace } from "@/lib/tx-errors";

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
  const inFlight = useRef(false);
  const [unknownOutcome, setUnknownOutcome] = useState<string | null>(null);

  if (!account || account.toLowerCase() !== seller.toLowerCase()) return null;

  async function signer() {
    if (!provider || !account) throw new Error("Reconnect the wallet that created this listing.");
    const config = await loadChainConfig();
    if (!marketplaceAddress || config.chainId !== BASE_MAINNET) throw new Error("The Base marketplace is not configured.");
    if (!isAllowedMarketplace(marketplaceAddress, config)) {
      throw new Error("This listing's marketplace (" + marketplaceAddress + ") is not the configured PLUCO marketplace. Nothing was sent.");
    }
    await switchChain(BASE_MAINNET);
    const wallet = new BrowserProvider(provider as never);
    const signer = await wallet.getSigner();
    const assertNow = async () => {
      const [network, address] = await Promise.all([wallet.getNetwork(), signer.getAddress()]);
      assertBaseAndAccount(network.chainId, address, account);
    };
    await assertNow();
    return { signer, assertNow };
  }
  function begin(): boolean {
    if (inFlight.current) return false;
    if (unknownOutcome !== null) {
      setNotice("A previous transaction was submitted, outcome unknown — check BaseScan and unlock below before sending another.");
      return false;
    }
    inFlight.current = true;
    return true;
  }

  async function submit(action: "price" | "cancel") {
    if (!begin()) return;
    let sentHash = "";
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
      const { signer: walletSigner, assertNow } = await signer();
      const market = new Contract(marketplaceAddress, ABI, walletSigner);
      const fresh = await market.listings(listingId);
      if (!Boolean(fresh[4])) throw new Error("This listing is no longer active on Base, so it cannot be updated or cancelled again. Refresh the page.");
      if (String(fresh[0]).toLowerCase() !== seller.toLowerCase()) throw new Error("This listing's seller changed since the page loaded. Refresh before acting.");
      if (action === "price") {
        await market.updatePrice.staticCall(listingId, nextPrice);
        await assertNow();
        setNotice("Confirm updating the listing price to exactly " + formatEther(nextPrice) + " ETH in your wallet…");
        const tx = await market.updatePrice(listingId, nextPrice);
        sentHash = tx.hash;
        setTxHash(tx.hash);
        setNotice("Price update submitted. Waiting for Base confirmation…");
        const receipt = await waitForReceipt(tx);
        if (!receipt || receipt.status !== 1) throw new Error("Price update did not confirm.");
        invalidateCatalog();
        setNotice("Listing price updated on Base. The catalog will re-read on the next view.");
      } else {
        await market.cancel.staticCall(listingId);
        await assertNow();
        const tx = await market.cancel(listingId);
        sentHash = tx.hash;
        setTxHash(tx.hash);
        setNotice("Delisting submitted. Waiting for Base confirmation…");
        const receipt = await waitForReceipt(tx);
        if (!receipt || receipt.status !== 1) throw new Error("Delisting did not confirm.");
        setCancelled(true);
        invalidateCatalog();
        setNotice("Listing cancelled on Base. The marketplace approval for this token is still in place — revoke it below if you do not plan to relist.");
      }
    } catch (error) {
      const classified = classifyTxError(error, "Listing update failed. Check BaseScan before retrying.");
      if (classified.kind === "receipt-timeout") setUnknownOutcome(classified.txHash ?? sentHash);
      setNotice(classified.message);
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  /** Revoke the persistent per-token (or for-all) marketplace approval. */
  async function revokeApproval() {
    if (!begin()) return;
    let sentHash = "";
    setBusy("revoke");
    setNotice("");
    setTxHash("");
    try {
      const { signer: walletSigner, assertNow } = await signer();
      const market = new Contract(marketplaceAddress, ABI, walletSigner);
      const row = await market.listings(listingId);
      const collection = String(row[1]);
      const tokenId = BigInt(row[2]);
      const nft = new Contract(collection, NFT_ABI, walletSigner);
      const [approved, approvedAll] = await Promise.all([
        nft.getApproved(tokenId).then(String).catch(() => null),
        nft.isApprovedForAll(account, marketplaceAddress).then(Boolean).catch(() => null),
      ]);
      if (approved === null || approvedAll === null) {
        // A failed approval read is unknown, not "no approval".
        throw new Error("The current marketplace approval could not be read from Base, so nothing was revoked. Retry in a moment.");
      }
      const perToken = approved.toLowerCase() === marketplaceAddress.toLowerCase();
      if (!perToken && !approvedAll) {
        setRevoked(true);
        setNotice("The marketplace is not approved for this token anymore — nothing to revoke.");
        return;
      }
      // Revoke BOTH approvals when both exist; revoking only one would
      // leave the marketplace able to transfer the token.
      if (perToken) {
        await nft.approve.staticCall(ZERO, tokenId);
        await assertNow();
        const tx = await nft.approve(ZERO, tokenId);
        sentHash = tx.hash;
        setTxHash(tx.hash);
        setNotice("Per-token approval revoke submitted. Waiting for Base confirmation…" + (approvedAll ? " A second transaction will revoke the approval-for-all." : ""));
        const receipt = await waitForReceipt(tx);
        if (!receipt || receipt.status !== 1) throw new Error("Per-token approval revoke did not confirm.");
      }
      if (approvedAll) {
        await nft.setApprovalForAll.staticCall(marketplaceAddress, false);
        await assertNow();
        const tx = await nft.setApprovalForAll(marketplaceAddress, false);
        sentHash = tx.hash;
        setTxHash(tx.hash);
        setNotice("Approval-for-all revoke submitted. Waiting for Base confirmation…");
        const receipt = await waitForReceipt(tx);
        if (!receipt || receipt.status !== 1) throw new Error("Approval-for-all revoke did not confirm. The marketplace may still be approved for all tokens in this collection.");
      }
      // Verify the end state instead of assuming it.
      const [approvedAfter, approvedAllAfter] = await Promise.all([
        nft.getApproved(tokenId).then(String).catch(() => null),
        nft.isApprovedForAll(account, marketplaceAddress).then(Boolean).catch(() => null),
      ]);
      if (approvedAfter === null || approvedAllAfter === null) {
        setNotice("Revoke transaction(s) confirmed, but the final approval state could not be re-read. Check the token on BaseScan before assuming the marketplace can no longer transfer it.");
        return;
      }
      if (approvedAfter.toLowerCase() === marketplaceAddress.toLowerCase() || approvedAllAfter) {
        setNotice("A marketplace approval is still in place after the revoke" + (approvedAllAfter ? " (approval-for-all for this collection)" : " (per-token)") + ". Revoke again to remove it.");
        return;
      }
      setRevoked(true);
      setNotice("Marketplace approval revoked (per-token and approval-for-all checked). The marketplace can no longer transfer this token; relisting will ask for a fresh approval.");
    } catch (error) {
      const classified = classifyTxError(error, "Approval revoke failed. Check BaseScan before retrying.");
      if (classified.kind === "receipt-timeout") setUnknownOutcome(classified.txHash ?? sentHash);
      setNotice(classified.message);
    } finally {
      inFlight.current = false;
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
            <input id="pluco-listing-price" inputMode="decimal" value={price} disabled={busy !== "" || unknownOutcome !== null}
              onChange={(event) => setPrice(event.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 py-2 text-[13px] text-paper outline-none focus:border-paper/40 disabled:opacity-50" />
            <button type="button" onClick={() => void submit("price")} disabled={busy !== "" || unknownOutcome !== null} className="btn-secondary disabled:opacity-50">
              {busy === "price" ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Pencil size={14} aria-hidden="true" />} Update
            </button>
          </div>
          <button type="button" onClick={() => void submit("cancel")} disabled={busy !== "" || unknownOutcome !== null}
            className="mt-3 inline-flex items-center gap-1.5 text-[11.5px] text-mute transition hover:text-paper disabled:opacity-50">
            {busy === "cancel" ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Ban size={14} aria-hidden="true" />} Cancel listing
          </button>
          <p className="num mt-2 break-all text-[11px] leading-5 text-faint">Current listing price: exactly {formatEther(BigInt(priceWei))} ETH.</p>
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
            <button type="button" onClick={() => void revokeApproval()} disabled={busy !== "" || unknownOutcome !== null} className="btn-secondary mt-3 disabled:opacity-50">
              {busy === "revoke" ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <ShieldOff size={14} aria-hidden="true" />}
              {busy === "revoke" ? "Revoking…" : "Revoke marketplace approval"}
            </button>
          ) : null}
          <button type="button" onClick={() => window.location.reload()} className="ml-2 inline-flex items-center gap-1.5 text-[11.5px] text-mute underline hover:text-paper">
            <RefreshCw size={13} aria-hidden="true" /> Refresh page
          </button>
        </div>
      )}
      {unknownOutcome !== null ? (
        <p role="alert" className="mt-3 break-all text-[11px] leading-5 text-gold">
          Transaction submitted, outcome unknown — check BaseScan before retrying. Listing actions stay locked until you confirm you checked.
          {unknownOutcome ? <a href={"https://basescan.org/tx/" + unknownOutcome} target="_blank" rel="noreferrer" className="ml-1 underline">View transaction</a> : null}
          <button type="button" onClick={() => setUnknownOutcome(null)} className="ml-2 inline-flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper">I checked BaseScan — unlock</button>
        </p>
      ) : null}
      {notice ? <p role="status" className="mt-3 break-all text-[11px] leading-5 text-mute">{notice}{txHash ? <a className="ml-1 inline-flex items-center gap-1 underline text-paper" href={"https://basescan.org/tx/" + txHash} target="_blank" rel="noreferrer">View transaction<ExternalLink size={14} aria-hidden="true" /></a> : null}</p> : null}
    </section>
  );
}
