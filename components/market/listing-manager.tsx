"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserProvider, Contract, formatEther } from "ethers";
import { Ban, ExternalLink, Loader2, Pencil, RefreshCw, ShieldOff, Tag } from "lucide-react";
import { useWallet } from "@/components/account/wallet-provider";
import { trackWalletActivity } from "@/lib/wallet/activity";
import { BASE_MAINNET, loadChainConfig } from "@/lib/chain-config";
import { waitForReceipt } from "@/lib/rpc";
import { invalidateCatalog } from "@/lib/market/use-catalog";
import { assertBaseAndAccount, classifyTxError, isAllowedMarketplace } from "@/lib/tx-errors";
import { requireGasBalance, staticCallOrThrow } from "@/lib/market/trade-preflight";
import { marketplaceVersionFor, saleBreakdown } from "@/lib/market/sale-math";
import {
  decodeListingTuple,
  formatPaymentAmount,
  marketplaceAbi,
  marketplaceKindFor,
  parsePaymentAmount,
  paymentTokenInfo,
} from "@/lib/contracts";
import { getBaseProvider } from "@/lib/rpc";
import { loadUnknownLocks, storeUnknownLock, clearUnknownLock, PROCEEDS_CREDIT_NOTE, repriceBlockReason, unknownPaymentTokenReason } from "@/components/creator/batch-c-core";

// ABI shape depends on which marketplace owns the listing (legacy 5-field
// vs unified 6-field tuple); resolved from config via lib/contracts.
const NFT_ABI = [
  "function approve(address to,uint256 tokenId)",
  "function getApproved(uint256 tokenId) view returns(address)",
  "function isApprovedForAll(address owner,address operator) view returns(bool)",
  "function setApprovalForAll(address operator,bool approved)",
  "function royaltyInfo(uint256 tokenId,uint256 salePrice) view returns(address receiver,uint256 amount)",
  "function supportsInterface(bytes4 interfaceId) view returns(bool)",
];
const ZERO = "0x0000000000000000000000000000000000000000";

export function ListingManager({ listingId, seller, priceWei, paymentToken, marketplaceAddress }: {
  listingId: number;
  marketplaceAddress: string;
  seller: string;
  /** Raw price in payment-token units. */
  priceWei: string;
  paymentToken?: string | null;
}) {
  const tokenInfo = paymentTokenInfo(paymentToken);
  const symbol = tokenInfo.symbol ?? "token";
  const { account, provider, switchChain } = useWallet();
  const [price, setPrice] = useState(() => formatPaymentAmount(BigInt(priceWei), paymentToken).replace(/ (ETH|USDC)$/, ""));
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [txHash, setTxHash] = useState("");
  const [cancelled, setCancelled] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const inFlight = useRef(false);
  const [unknownOutcome, setUnknownOutcome] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [freshPriceWei, setFreshPriceWei] = useState<string | null>(null);
  const [breakdown, setBreakdown] = useState<{ key: string; priceWei: string; feeWei: bigint; royaltyWei: bigint; netWei: bigint | null; wouldRevert: boolean } | null>(null);
  // Keyed by marketplace + listing + collection + token + exact price +
  // payment token; only a breakdown for the currently entered price may
  // render or block — typing a new price clears the stale preview.
  const breakdownKeyFor = useCallback((collection: string, tokenId: bigint, nextPrice: bigint, token: string) =>
    marketplaceAddress.toLowerCase() + ":" + listingId + ":" + collection.toLowerCase() + ":" + tokenId.toString() + ":" + nextPrice.toString() + ":" + token.toLowerCase(),
  [marketplaceAddress, listingId]);
  let enteredPriceWei: string | null = null;
  try {
    const parsed = parsePaymentAmount(price.trim(), paymentToken);
    if (parsed > BigInt(0)) enteredPriceWei = parsed.toString();
  } catch { enteredPriceWei = null; }
  const currentBreakdown = breakdown && enteredPriceWei !== null && breakdown.priceWei === enteredPriceWei &&
    breakdown.key.startsWith(marketplaceAddress.toLowerCase() + ":" + listingId + ":")
    ? breakdown : null;
  const lockScope = "listing:" + marketplaceAddress.toLowerCase() + ":" + listingId;

  useEffect(() => {
    const locks = loadUnknownLocks(lockScope);
    if (!locks.length) return;
    const lock = locks[locks.length - 1];
    queueMicrotask(() => setUnknownOutcome(lock.hash));
    void getBaseProvider().getTransactionReceipt(lock.hash).then((receipt) => {
      if (!receipt) return;
      clearUnknownLock(lockScope);
      setUnknownOutcome(null);
      setNotice(receipt.status === 1
        ? "Your earlier " + lock.action + " transaction confirmed on Base, so listing actions are unlocked. Refresh to see the current listing state."
        : "Your earlier " + lock.action + " transaction reverted, so listing actions are unlocked.");
    }).catch(() => { /* keep locked */ });
  }, [lockScope]);

  // Fresh listing price + fee/royalty/net preview for the entered price.
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const read = getBaseProvider();
          const config0 = await loadChainConfig().catch(() => null);
          const market = new Contract(marketplaceAddress, [...marketplaceAbi(marketplaceKindFor(marketplaceAddress, config0 ?? {}))], read);
          const decoded = decodeListingTuple(await market.listings(listingId));
          if (!live || !decoded) return;
          setFreshPriceWei(decoded.price.toString());
          let nextPrice: bigint | null = null;
          try { nextPrice = parsePaymentAmount(price.trim(), decoded.paymentToken); } catch { nextPrice = null; }
          if (nextPrice === null || nextPrice <= BigInt(0)) { setBreakdown(null); return; }
          const collection = decoded.collection; const tokenId = decoded.tokenId;
          const nft = new Contract(collection, NFT_ABI, read);
          const [feeBps, supportsRoyalty] = await Promise.all([
            market.feeBps().then((v: bigint) => BigInt(v)).catch(() => null),
            nft.supportsInterface("0x2a55205a").then(Boolean).catch(() => null),
          ]);
          if (!live || feeBps === null || supportsRoyalty === null) { setBreakdown(null); return; }
          let royaltyWei = BigInt(0);
          if (supportsRoyalty) {
            const royalty = await nft.royaltyInfo(tokenId, nextPrice).catch(() => null);
            if (!royalty) { setBreakdown(null); return; }
            royaltyWei = String(royalty[0]).toLowerCase() === ZERO ? BigInt(0) : BigInt(royalty[1]);
          }
          // Reprice preview follows this listing's own marketplace version.
          const config = await loadChainConfig().catch(() => null);
          const math = saleBreakdown(
            marketplaceVersionFor(marketplaceAddress, config ?? {}),
            nextPrice, feeBps, royaltyWei
          );
          if (live) setBreakdown({ key: breakdownKeyFor(collection, tokenId, nextPrice, decoded.paymentToken), priceWei: nextPrice.toString(), feeWei: math.feeWei, royaltyWei: math.royaltyWei, netWei: math.sellerWei, wouldRevert: math.wouldRevert });
        } catch { if (live) setBreakdown(null); }
      })();
    }, 400);
    return () => { live = false; window.clearTimeout(timer); };
  }, [price, listingId, marketplaceAddress, breakdownKeyFor]);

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
        const unknownToken = unknownPaymentTokenReason(tokenInfo.symbol, paymentToken);
        if (unknownToken) throw new Error(unknownToken);
        try {
          nextPrice = parsePaymentAmount(price.trim(), paymentToken);
        } catch {
          throw new Error("Enter a valid " + symbol + " price.");
        }
        if (nextPrice <= BigInt(0)) throw new Error("Enter a price greater than zero.");
        if (currentBreakdown?.priceWei === nextPrice.toString() && currentBreakdown.wouldRevert) {
          throw new Error("At this price a sale would revert: the creator royalty exceeds the price minus the marketplace fee. Raise the price or lower the royalty — nothing was sent.");
        }
      }
      const { signer: walletSigner, assertNow } = await signer();
      const config = await loadChainConfig();
      const market = new Contract(marketplaceAddress, [...marketplaceAbi(marketplaceKindFor(marketplaceAddress, config))], walletSigner);
      const fresh = decodeListingTuple(await market.listings(listingId));
      if (!fresh) throw new Error("This listing could not be decoded from Base. Refresh before acting — nothing was sent.");
      if (!fresh.active) throw new Error("This listing is no longer active on Base, so it cannot be updated or cancelled again. Refresh the page.");
      if (fresh.seller.toLowerCase() !== seller.toLowerCase()) throw new Error("This listing's seller changed since the page loaded. Refresh before acting.");
      if (fresh.paymentToken.toLowerCase() !== (paymentToken ?? ZERO).toLowerCase()) throw new Error("This listing's payment token changed since the page loaded. Refresh before acting.");
      setFreshPriceWei(fresh.price.toString());
      if (action === "price") {
        // Fresh fee/royalty at signing time: the preview breakdown may
        // be stale or unknown (null), and neither may authorise a
        // reprice into a sale that would revert. Unknown blocks too.
        const freshUnknownToken = unknownPaymentTokenReason(
          paymentTokenInfo(fresh.paymentToken).symbol, fresh.paymentToken);
        if (freshUnknownToken) throw new Error(freshUnknownToken);
        const nftRead = new Contract(fresh.collection, NFT_ABI, getBaseProvider());
        const [feeNow, supportsRoyaltyNow] = await Promise.all([
          market.feeBps().then((v: bigint) => BigInt(v)).catch(() => null),
          nftRead.supportsInterface("0x2a55205a").then(Boolean).catch(() => null),
        ]);
        let freshMath = null;
        if (feeNow !== null && supportsRoyaltyNow !== null) {
          let royaltyWei = BigInt(0);
          let royaltyKnown = true;
          if (supportsRoyaltyNow) {
            const royalty = await nftRead.royaltyInfo(fresh.tokenId, nextPrice).catch(() => null);
            if (!royalty) royaltyKnown = false;
            else royaltyWei = String(royalty[0]).toLowerCase() === ZERO ? BigInt(0) : BigInt(royalty[1]);
          }
          if (royaltyKnown) {
            freshMath = saleBreakdown(
              marketplaceVersionFor(marketplaceAddress, config), nextPrice, feeNow, royaltyWei);
          }
        }
        const repriceBlock = repriceBlockReason(freshMath);
        if (repriceBlock) {
          if (freshMath) {
            setBreakdown({ key: breakdownKeyFor(fresh.collection, fresh.tokenId, nextPrice, fresh.paymentToken), priceWei: nextPrice.toString(), feeWei: freshMath.feeWei, royaltyWei: freshMath.royaltyWei, netWei: freshMath.sellerWei, wouldRevert: freshMath.wouldRevert });
          }
          throw new Error(repriceBlock);
        }
        if (freshMath) {
          setBreakdown({ key: breakdownKeyFor(fresh.collection, fresh.tokenId, nextPrice, fresh.paymentToken), priceWei: nextPrice.toString(), feeWei: freshMath.feeWei, royaltyWei: freshMath.royaltyWei, netWei: freshMath.sellerWei, wouldRevert: freshMath.wouldRevert });
        }
        requireGasBalance(await getBaseProvider().getBalance(seller), null, (wei) => formatEther(wei), "update this listing price");
        await staticCallOrThrow("Price update", () => market.updatePrice.staticCall(listingId, nextPrice));
        await assertNow();
        setNotice("Confirm updating the listing price to exactly " + formatPaymentAmount(nextPrice, paymentToken) + " in your wallet…");
        const tx = await market.updatePrice(listingId, nextPrice);
        sentHash = tx.hash;
        trackWalletActivity(account, "list", "Update listing price on Base", tx.hash);
        setTxHash(tx.hash);
        setNotice("Price update submitted. Waiting for Base confirmation…");
        const receipt = await waitForReceipt(tx);
        if (!receipt || receipt.status !== 1) throw new Error("Price update did not confirm.");
        invalidateCatalog();
        setNotice("Listing price updated on Base. The catalog will re-read on the next view.");
      } else {
        requireGasBalance(await getBaseProvider().getBalance(seller), null, (wei) => formatEther(wei), "cancel this listing");
        await staticCallOrThrow("Listing cancellation", () => market.cancel.staticCall(listingId));
        await assertNow();
        const tx = await market.cancel(listingId);
        sentHash = tx.hash;
        trackWalletActivity(account, "list", "Delist item on Base", tx.hash);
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
      if (classified.kind === "receipt-timeout") {
        const hash = classified.txHash ?? sentHash;
        setUnknownOutcome(hash);
        if (hash) storeUnknownLock({ hash, action, scope: lockScope });
      }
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
      const config = await loadChainConfig();
      const market = new Contract(marketplaceAddress, [...marketplaceAbi(marketplaceKindFor(marketplaceAddress, config))], walletSigner);
      const decoded = decodeListingTuple(await market.listings(listingId));
      if (!decoded) throw new Error("This listing could not be decoded from Base, so nothing was revoked.");
      const collection = decoded.collection;
      const tokenId = decoded.tokenId;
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
        requireGasBalance(await getBaseProvider().getBalance(seller), null, (wei) => formatEther(wei), "revoke this approval");
        await staticCallOrThrow("Approval revoke", () => nft.approve.staticCall(ZERO, tokenId));
        await assertNow();
        const tx = await nft.approve(ZERO, tokenId);
        sentHash = tx.hash;
        trackWalletActivity(account, "approval-revoke", "Revoke per-token marketplace approval on Base", tx.hash);
        setTxHash(tx.hash);
        setNotice("Per-token approval revoke submitted. Waiting for Base confirmation…" + (approvedAll ? " A second transaction will revoke the approval-for-all." : ""));
        const receipt = await waitForReceipt(tx);
        if (!receipt || receipt.status !== 1) throw new Error("Per-token approval revoke did not confirm.");
      }
      if (approvedAll) {
        await staticCallOrThrow("Approval-for-all revoke", () => nft.setApprovalForAll.staticCall(marketplaceAddress, false));
        await assertNow();
        const tx = await nft.setApprovalForAll(marketplaceAddress, false);
        sentHash = tx.hash;
        trackWalletActivity(account, "approval-revoke", "Revoke marketplace approval-for-all on Base", tx.hash);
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
      if (classified.kind === "receipt-timeout") {
        const hash = classified.txHash ?? sentHash;
        setUnknownOutcome(hash);
        if (hash) storeUnknownLock({ hash, action: "revoke", scope: lockScope });
      }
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
          <label className="mt-3 flex items-center gap-1.5 text-[11px] text-mute" htmlFor="pluco-listing-price"><Tag size={14} aria-hidden="true" />Price in {symbol}</label>
          <div className="mt-1 flex gap-2">
            <input id="pluco-listing-price" inputMode="decimal" value={price} aria-invalid={/enter a (valid|price)|sale would revert/i.test(notice) || undefined} aria-describedby={/enter a (valid|price)|sale would revert/i.test(notice) ? "listing-notice" : undefined} disabled={busy !== "" || unknownOutcome !== null}
              onChange={(event) => setPrice(event.target.value)}
              className="min-h-11 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 py-2 text-[13px] text-paper outline-none focus:border-paper/40 disabled:opacity-50" />
            <button type="button" onClick={() => void submit("price")} disabled={busy !== "" || unknownOutcome !== null || Boolean(currentBreakdown?.wouldRevert)} className="btn-secondary disabled:opacity-50">
              {busy === "price" ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Pencil size={14} aria-hidden="true" />} Update
            </button>
          </div>
          {currentBreakdown ? (
            <dl className="num mt-3 space-y-1 border border-line bg-ink/40 p-3 text-[11px] leading-5">
              <div className="flex justify-between gap-3"><dt className="text-faint">Marketplace fee at new price</dt><dd className="text-paper">−{formatPaymentAmount(currentBreakdown.feeWei, paymentToken)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-faint">Creator royalty (credited to receiver, withdrawable)</dt><dd className="text-paper">−{formatPaymentAmount(currentBreakdown.royaltyWei, paymentToken)}</dd></div>
              <div className="flex justify-between gap-3 border-t border-line pt-1"><dt className="text-paper">You receive if sold (credited, withdrawable)</dt><dd className="font-semibold text-paper">{currentBreakdown.wouldRevert ? "— sale would revert at this price" : currentBreakdown.netWei === null ? "— unknown" : formatPaymentAmount(currentBreakdown.netWei, paymentToken)}</dd></div>
            </dl>
          ) : (
            <p className="mt-3 text-[11px] leading-5 text-faint">Fee/royalty/net preview unavailable for this price (read failed or invalid price) — it is re-checked before signing.</p>
          )}
          <p className="mt-2 text-[11px] leading-5 text-faint">{PROCEEDS_CREDIT_NOTE}</p>
          {confirmCancel ? (
            <div role="alert" className="mt-3 border border-line bg-ink/40 p-3 text-[11.5px] leading-5 text-body">
              <p>Cancel this listing at {formatPaymentAmount(BigInt(freshPriceWei ?? priceWei), paymentToken)}? The token stays in your wallet; the marketplace approval remains until you revoke it.</p>
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => { setConfirmCancel(false); void submit("cancel"); }} disabled={busy !== "" || unknownOutcome !== null}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[11px] text-paper disabled:opacity-50">
                  {busy === "cancel" ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Ban size={14} aria-hidden="true" />} Confirm cancel listing
                </button>
                <button type="button" onClick={() => setConfirmCancel(false)} disabled={busy !== ""}
                  className="inline-flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-mute disabled:opacity-50">Keep listing</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmCancel(true)} disabled={busy !== "" || unknownOutcome !== null}
              className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-[11.5px] text-mute transition hover:text-paper disabled:opacity-50">
              <Ban size={14} aria-hidden="true" /> Cancel listing
            </button>
          )}
          {!revoked ? (
            <div className="mt-2">
              <button type="button" onClick={() => void revokeApproval()} disabled={busy !== "" || unknownOutcome !== null}
                className="inline-flex min-h-11 items-center gap-1.5 text-[11.5px] text-mute transition hover:text-paper disabled:opacity-50">
                {busy === "revoke" ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <ShieldOff size={14} aria-hidden="true" />}
                {busy === "revoke" ? "Revoking…" : "Revoke marketplace approval"}
              </button>
              <p className="text-[11px] leading-5 text-faint">Reachable any time, not only after cancelling. Revoking while this listing is active makes it unbuyable until you approve again.</p>
            </div>
          ) : null}
          <p className="num mt-2 break-all text-[11px] leading-5 text-faint">
            Current listing price: exactly {formatPaymentAmount(BigInt(freshPriceWei ?? priceWei), paymentToken)}
            {freshPriceWei !== null && freshPriceWei !== priceWei ? " (refreshed from Base — it changed since this page loaded)" : " (refreshed from Base)"}.
          </p>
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
          <button type="button" onClick={() => { clearUnknownLock(lockScope); setUnknownOutcome(null); }} className="ml-2 inline-flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper">I checked BaseScan — unlock</button>
        </p>
      ) : null}
      {notice ? <p id="listing-notice" role={/failed|rejected|could not|still in place|unknown/i.test(notice) ? "alert" : "status"} className="mt-3 break-all text-[11px] leading-5 text-mute">{notice}{txHash ? <a className="ml-1 inline-flex items-center gap-1 underline text-paper" href={"https://basescan.org/tx/" + txHash} target="_blank" rel="noreferrer">View transaction<ExternalLink size={14} aria-hidden="true" /></a> : null}</p> : null}
    </section>
  );
}
