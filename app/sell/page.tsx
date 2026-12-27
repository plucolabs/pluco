"use client";

import { useState } from "react";
import { BrowserProvider, Contract, parseEther } from "ethers";
import { ExternalLink, Loader2, Store, Tag } from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { Button } from "@/components/ui/button";
import { useWallet } from "@/components/account/wallet-provider";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { BASE_MAINNET, isTokenId, loadChainConfig } from "@/lib/chain-config";

const ERC721 = ["function ownerOf(uint256 tokenId) view returns(address)", "function approve(address to,uint256 tokenId)"];
const MARKET = ["function list(address collection,uint256 tokenId,uint256 price) returns(uint256)"];

export default function SellPage() {
  const { account, provider, switchChain, error: walletError } = useWallet();
  const [collection, setCollection] = useState("");
  const [tokenId, setTokenId] = useState("");
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [txHash, setTxHash] = useState("");

  async function list() {
    setTxHash("");
    if (!account || !provider) { setStatus("Connect a wallet first."); return; }
    if (!/^0x[0-9a-fA-F]{40}$/.test(collection.trim())) { setStatus("Enter a valid collection contract address."); return; }
    if (!isTokenId(tokenId.trim())) { setStatus("Enter a valid token ID."); return; }
    try {
      if (!price.trim() || parseEther(price.trim()) <= BigInt(0)) { setStatus("Enter a price greater than zero."); return; }
    } catch { setStatus("Enter a valid ETH price."); return; }
    setBusy(true);
    setStatus("");
    try {
      const config = await loadChainConfig();
      if (!config.marketplace || config.chainId !== BASE_MAINNET) throw new Error("Marketplace is not correctly configured for Base.");
      await switchChain(BASE_MAINNET);
      const browser = new BrowserProvider(provider as never);
      const signer = await browser.getSigner();
      if ((await signer.getAddress()).toLowerCase() !== account.toLowerCase()) {
        throw new Error("The wallet account changed. Reconnect the wallet that owns this token.");
      }
      const nft = new Contract(collection.trim(), ERC721, signer);
      const market = new Contract(config.marketplace, MARKET, signer);
      const owner = await nft.ownerOf(BigInt(tokenId.trim()));
      if (owner.toLowerCase() !== account.toLowerCase()) throw new Error("This wallet does not own that token.");
      setStatus("Simulating approval…");
      await nft.approve.staticCall(config.marketplace, BigInt(tokenId.trim()));
      setStatus("Approve the marketplace in your wallet…");
      const approval = await nft.approve(config.marketplace, BigInt(tokenId.trim()));
      setTxHash(approval.hash);
      setStatus("Approval submitted. Waiting for Base confirmation…");
      const approvalReceipt = await approval.wait();
      if (!approvalReceipt || approvalReceipt.status !== 1) throw new Error("Approval transaction was not confirmed successfully.");
      setStatus("Simulating listing…");
      await market.list.staticCall(collection.trim(), BigInt(tokenId.trim()), parseEther(price.trim()));
      setStatus("Confirm listing in your wallet…");
      const tx = await market.list(collection.trim(), BigInt(tokenId.trim()), parseEther(price.trim()));
      setTxHash(tx.hash);
      setStatus("Listing transaction submitted. Waiting for Base confirmation…");
      const listingReceipt = await tx.wait();
      if (!listingReceipt || listingReceipt.status !== 1) throw new Error("Listing transaction was not confirmed successfully.");
      setStatus("Listing confirmed. View it in the marketplace.");
    } catch (err) {
      const code = (err as { code?: number }).code;
      setStatus(code === 4001 ? "Transaction cancelled in wallet." : err instanceof Error ? err.message : "Listing failed.");
    } finally { setBusy(false); }
  }

  const inputClass = "focus-ring mt-2 w-full border border-line bg-transparent p-3 font-mono text-sm text-paper";

  return (
    <main>
      <PageHero eyebrow="Sell" title="List a piece." body="Keep custody of your NFT. Approve and list it on the PLUCO marketplace on Base." />
      <section className="wrap grid gap-12 py-16 lg:grid-cols-[.8fr_1.2fr]">
        <div>
          <p className="eyebrow">Non-custodial</p>
          <h2 className="mt-4 text-[26px] leading-[1.15]">List from your wallet.</h2>
          <p className="mt-5 max-w-[320px] text-[13px] leading-6 text-mute">
            Your NFT stays in your wallet until the sale. The active marketplace fee is configured onchain;
            EIP-2981 royalties may also apply. Listing is not guaranteed until confirmed onchain.
          </p>
          <div className="mt-8"><Button href="/marketplace">Go to marketplace</Button></div>
        </div>
        <div className="border border-line bg-surface p-6 sm:p-8">
          {!account ? (
            <div className="mb-6">
              <p className="mb-3 flex items-center gap-2 text-sm text-body">
                <Tag size={14} aria-hidden="true" /> Connect the wallet that owns the piece to list it.
              </p>
              <WalletButtons />
            </div>
          ) : (
            <p className="mb-6 break-all font-mono text-[12px] text-mute">Listing from {account}</p>
          )}
          <form onSubmit={(event) => { event.preventDefault(); void list(); }}>
            <label htmlFor="sell-collection" className="block text-xs text-mute">Collection contract address</label>
            <input
              id="sell-collection"
              value={collection}
              onChange={(e) => setCollection(e.target.value)}
              placeholder="0x…"
              spellCheck={false}
              required
              className={inputClass}
            />
            <label htmlFor="sell-token" className="mt-5 block text-xs text-mute">Token ID</label>
            <input
              id="sell-token"
              value={tokenId}
              onChange={(e) => setTokenId(e.target.value)}
              inputMode="numeric"
              placeholder="1"
              required
              className={inputClass}
            />
            <label htmlFor="sell-price" className="mt-5 block text-xs text-mute">Listing price (ETH)</label>
            <input
              id="sell-price"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              inputMode="decimal"
              placeholder="0.01"
              required
              className={inputClass}
            />
            <button type="submit" disabled={busy || !account} className="btn mt-6 w-full disabled:opacity-50">
              {busy
                ? <><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Processing…</>
                : <><Store size={14} aria-hidden="true" /> Approve and list</>}
            </button>
            {!account ? <p className="mt-2 text-xs text-faint">Connect a wallet above before listing.</p> : null}
          </form>
          {status ? (
            <p role="status" className="mt-4 break-all text-sm text-mute">
              {status}
              {txHash ? (
                <a href={"https://basescan.org/tx/" + txHash} target="_blank" rel="noreferrer" className="link-underline ml-2 inline-flex items-center gap-1">
                  BaseScan <ExternalLink size={12} aria-hidden="true" />
                </a>
              ) : null}
            </p>
          ) : null}
          {account && walletError ? <p role="alert" className="mt-3 text-sm text-gold">{walletError}</p> : null}
        </div>
      </section>
    </main>
  );
}
