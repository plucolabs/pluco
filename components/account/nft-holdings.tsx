"use client";

/**
 * NFT holdings in the wallet: PLUCO-registered Base collections read
 * through readOwnedItems (ownership verified onchain), bounded display
 * with the scan's own partial/unsupported notes stated honestly, send
 * via guarded ERC-721 safeTransferFrom (confirm, chain/account
 * re-assert, simulation), and a collection-address import check for
 * any other Base ERC-721 (balance + enumerable token ids, sendable
 * the same way). NFT value is not part of the portfolio USD total.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BrowserProvider, type Eip1193Provider } from "ethers";
import { ExternalLink, Loader2, RefreshCw, Send } from "lucide-react";
import { useWallet } from "@/components/account/wallet-provider";
import { GatewayImg } from "@/components/ui/gateway-img";
import { readOwnedItems, type OwnedItemsResult } from "@/lib/market/owned";
import type { MarketItem } from "@/lib/market/types";
import { readNfts, type NftHolding } from "@/lib/wallet/assets";
import { sendErc721 } from "@/lib/wallet/approvals";
import { getChainProvider } from "@/lib/rpc";
import { assertChainAndAccount, classifyTxError } from "@/lib/tx-errors";
import { recordWalletActivity, updateWalletActivity } from "@/lib/wallet/activity";
import { explorerTxUrl } from "@/lib/chains";
import { isEnsName, resolveEnsName } from "@/lib/wallet/send-helpers";

const DISPLAY_CAP = 60;

type SendTarget = {
  collection: string;
  collectionName: string;
  tokenId: string;
  label: string;
};

export function NftHoldings() {
  const { account, provider, chainId, switchChain } = useWallet();
  const [result, setResult] = useState<OwnedItemsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [target, setTarget] = useState<SendTarget | null>(null);
  const [recipient, setRecipient] = useState("");
  const [resolved, setResolved] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [importAddress, setImportAddress] = useState("");
  const [imported, setImported] = useState<NftHolding | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importFailure, setImportFailure] = useState<string | null>(null);
  const generation = useRef(0);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (!account) {
      setResult(null);
      return;
    }
    const current = ++generation.current;
    setLoading(true);
    setFailure(null);
    try {
      const next = await readOwnedItems(account);
      if (generation.current !== current) return;
      setResult(next);
      if (next.error) setFailure(next.error);
    } catch (cause) {
      if (generation.current !== current) return;
      setFailure(cause instanceof Error ? cause.message : "Could not read NFT holdings right now.");
    } finally {
      if (generation.current === current) setLoading(false);
    }
  }, [account]);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  useEffect(() => {
    queueMicrotask(() => {
      setTarget(null);
      setImported(null);
      setImportAddress("");
      setRecipient("");
      setResolved(null);
      setConfirmed(false);
    });
  }, [account]);

  async function checkImport() {
    if (!account || importBusy) return;
    setImportBusy(true);
    setImportFailure(null);
    setImported(null);
    try {
      const holding = await readNfts(
        importAddress.trim(),
        account,
        getChainProvider(8453) as unknown as Parameters<typeof readNfts>[2],
        50,
      );
      setImported(holding);
    } catch (cause) {
      setImportFailure(
        "That address did not answer as a Base ERC-721 collection for this wallet" +
        (cause instanceof Error && cause.message ? " (" + cause.message + ")" : "") +
        ". Check the full contract address and network.",
      );
    } finally {
      setImportBusy(false);
    }
  }

  async function sendTarget() {
    if (!account || !provider || !target || !confirmed || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    setNotice(null);
    setTxHash(null);
    try {
      let to = recipient.trim();
      if (isEnsName(to)) {
        const address = await resolveEnsName(to).catch(() => {
          throw new Error("ENS resolution failed (Ethereum RPC unreachable). Enter the 0x address instead — nothing was sent.");
        });
        if (!address) throw new Error("That ENS name has no address record. Nothing was sent.");
        setResolved(address);
        to = address;
      }
      if (chainId !== 8453) await switchChain(8453);
      const browser = new BrowserProvider(provider as unknown as Eip1193Provider);
      const signer = await browser.getSigner();
      const assertNow = async () => {
        const [network, address] = await Promise.all([browser.getNetwork(), signer.getAddress()]);
        assertChainAndAccount(network.chainId, address, account, 8453, "Base");
      };
      await assertNow();
      const sent = await sendErc721({
        signer,
        account,
        collection: target.collection,
        tokenId: target.tokenId,
        to,
        chainId: 8453,
        assertBeforeSign: assertNow,
        onSubmitted: (hash) => {
          recordWalletActivity(account, {
            kind: "nft-send",
            label: "Send " + target.label + " on Base",
            chainId: 8453,
            txHash: hash,
          });
        },
      });
      updateWalletActivity(account, 8453, sent.txHash, { status: "confirmed" });
      setTxHash(sent.txHash);
      setNotice("Sent " + target.label + " on Base. Confirmed onchain.");
      setTarget(null);
      setRecipient("");
      setResolved(null);
      setConfirmed(false);
      await load();
      if (imported && imported.collection.toLowerCase() === target.collection.toLowerCase()) {
        void checkImport();
      }
    } catch (cause) {
      const classified = classifyTxError(cause, "The NFT transfer did not go through.");
      if (classified.txHash) {
        setTxHash(classified.txHash);
        updateWalletActivity(account, 8453, classified.txHash, {
          status: classified.kind === "receipt-timeout" ? "unknown" : "failed",
        });
      }
      setFailure(classified.kind === "rejected"
        ? "Signature cancelled in your wallet. Nothing was sent."
        : classified.message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (!account) return null;

  const items: MarketItem[] = result?.items ?? [];
  const shown = items.slice(0, DISPLAY_CAP);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-semibold text-paper">NFTs</h2>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="btn-secondary inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50"
        >
          <RefreshCw size={13} aria-hidden="true" className={loading ? "animate-spin" : undefined} />
          Refresh NFTs
        </button>
      </div>
      <p className="mt-1.5 text-[12px] leading-6 text-mute">
        NFTs this wallet owns in PLUCO-registered Base collections, verified onchain. NFT value is not included
        in the portfolio total above.
        {result ? " Scanned " + result.scannedCollections + " registered collection" +
          (result.scannedCollections === 1 ? "" : "s") + "." : ""}
        {result?.partial
          ? " The scan hit a bound (very large collection or older transfers), so some holdings may be missing here."
          : ""}
        {result && result.unsupportedCollections > 0
          ? " " + result.unsupportedCollections + " collection(s) could not be enumerated."
          : ""}
      </p>

      {loading && !result ? (
        <p role="status" className="mt-3 flex items-center gap-2 text-[12px] text-mute">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Reading NFT holdings on Base…
        </p>
      ) : items.length ? (
        <>
          <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {shown.map((item) => (
              <li key={item.id} className="overflow-hidden rounded-xl border border-line bg-ink">
                <div className="aspect-square bg-surface">
                  {item.image ? (
                    <GatewayImg src={item.image} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <div className="grid h-full place-items-center px-3 text-center text-[11px] text-faint">
                      No image in metadata
                    </div>
                  )}
                </div>
                <div className="p-3">
                  <p className="truncate text-[12px] font-medium text-paper" title={item.name}>{item.name}</p>
                  <p className="truncate text-[11px] text-mute" title={item.collectionName}>
                    {item.collectionName} · #{item.tokenId}
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setTarget({
                        collection: item.collectionKey,
                        collectionName: item.collectionName,
                        tokenId: String(item.tokenId),
                        label: item.name,
                      });
                      setConfirmed(false);
                      setNotice(null);
                      setFailure(null);
                    }}
                    className="btn-secondary mt-2 inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50"
                  >
                    <Send size={12} aria-hidden="true" /> Send
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {items.length > DISPLAY_CAP ? (
            <p className="mt-2 text-[11px] text-faint">
              Showing {DISPLAY_CAP} of {items.length} NFTs found.{" "}
              <Link href="/app/" className="underline underline-offset-4">Open your profile</Link> for the full list.
            </p>
          ) : null}
        </>
      ) : result && !loading ? (
        <p className="mt-3 text-[12px] leading-6 text-mute">
          No NFTs from registered Base collections in this wallet yet.{" "}
          <Link href="/explore/" className="text-paper underline underline-offset-4">Explore collections</Link>
        </p>
      ) : null}

      <div className="mt-6 border-t border-line pt-4">
        <h3 className="text-[13px] font-semibold text-paper">Check another collection</h3>
        <p className="mt-1 text-[11px] leading-5 text-mute">
          Paste any Base ERC-721 contract address to check what this wallet holds there. Non-enumerable
          collections report a count without token ids, so those cannot be sent from here.
        </p>
        <div className="mt-2 flex max-w-[520px] flex-wrap gap-2">
          <input
            value={importAddress}
            onChange={(event) => setImportAddress(event.target.value)}
            placeholder="0x… collection contract on Base"
            spellCheck={false}
            autoComplete="off"
            aria-label="Collection contract address on Base"
            className="focus-ring h-11 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 py-2 font-mono text-[12px] text-paper"
          />
          <button
            type="button"
            disabled={importBusy || !importAddress.trim()}
            onClick={() => void checkImport()}
            className="btn-secondary inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50"
          >
            {importBusy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : null}
            Check holdings
          </button>
        </div>
        {importFailure ? <p role="alert" className="mt-2 text-[12px] leading-5 text-gold">{importFailure}</p> : null}
        {imported ? (
          <div className="mt-3 rounded-xl border border-line bg-ink p-4">
            <p className="text-[12.5px] text-paper">
              {imported.name}{imported.symbol ? " (" + imported.symbol + ")" : ""} · {imported.count} held
            </p>
            <p className="mt-1 break-all font-mono text-[11px] text-mute">{imported.collection}</p>
            {imported.tokenIds === null ? (
              <p className="mt-2 text-[11px] leading-5 text-mute">
                This collection is not enumerable, so token ids cannot be listed or sent from here.
              </p>
            ) : imported.tokenIds.length ? (
              <ul className="mt-3 flex flex-wrap gap-2">
                {imported.tokenIds.map((tokenId) => (
                  <li key={tokenId}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setTarget({
                          collection: imported.collection,
                          collectionName: imported.name,
                          tokenId,
                          label: imported.name + " #" + tokenId,
                        });
                        setConfirmed(false);
                      }}
                      className="btn-secondary inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50"
                    >
                      <Send size={12} aria-hidden="true" /> Send #{tokenId}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-[11px] text-mute">This wallet holds none of this collection.</p>
            )}
            {imported.count > 50 ? (
              <p className="mt-2 text-[11px] text-faint">Showing the first 50 token ids of {imported.count}.</p>
            ) : null}
          </div>
        ) : null}
      </div>

      {target ? (
        <div className="mt-6 rounded-xl border border-line bg-ink p-4">
          <p className="text-[13px] font-medium text-paper">Send {target.label}</p>
          <p className="mt-1 break-all text-[11px] leading-5 text-mute">
            {target.collectionName} · token #{target.tokenId} · contract {target.collection} · Base
          </p>
          <label className="mt-3 grid max-w-[480px] gap-1 text-[12px] text-mute">
            Recipient address or ENS name
            <input
              value={recipient}
              onChange={(event) => { setRecipient(event.target.value); setResolved(null); setConfirmed(false); }}
              placeholder="0x… or name.eth"
              spellCheck={false}
              autoComplete="off"
              className="focus-ring h-11 rounded-lg border border-line bg-surface px-3 py-2 font-mono text-[12px] text-paper"
            />
          </label>
          {resolved ? (
            <p className="mt-2 break-all text-[11px] leading-5 text-mute">ENS resolves to {resolved}</p>
          ) : null}
          <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-2 py-1 text-[12.5px] leading-6 text-body">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              className="mt-1"
            />
            I checked the recipient, collection and token id. NFT transfers cannot be reversed; a listed token
            will leave its listing behind.
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !confirmed || !recipient.trim()}
              onClick={() => void sendTarget()}
              className="btn inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50"
            >
              {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Send size={13} aria-hidden="true" />}
              Send NFT
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => { setTarget(null); setConfirmed(false); }}
              className="btn-secondary inline-flex min-h-11 items-center text-[12px] disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
          <p className="mt-2 text-[11px] leading-5 text-faint">
            Ownership is re-read and the transfer simulated before signing; chain and account are re-asserted
            immediately before the signature.
          </p>
        </div>
      ) : null}

      {notice ? (
        <p role="status" className="mt-3 text-[12px] leading-5 text-body">
          {notice}
          {txHash ? (
            <a href={explorerTxUrl(8453, txHash)} target="_blank" rel="noreferrer" className="ml-2 inline-flex min-h-11 items-center gap-1 underline underline-offset-4">
              View transaction <ExternalLink size={12} aria-hidden="true" />
            </a>
          ) : null}
        </p>
      ) : null}
      {failure ? <p role="alert" className="mt-3 text-[12px] leading-5 text-gold">{failure}</p> : null}
    </div>
  );
}
