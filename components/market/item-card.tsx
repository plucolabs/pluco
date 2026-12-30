"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Gem, Info, Plus, Tag, TagX } from "lucide-react";
import { ethLabel, formatEth, shortAddress } from "@/lib/market/format";
import { MarketItem } from "@/lib/market/types";
import { cn } from "@/lib/cn";
import { EthIcon } from "@/components/ui/eth-icon";
import { ArtworkUnavailable } from "@/components/market/generative-tile";
import { WatchButton } from "@/components/market/watch-button";
import { formatUsd, useEthUsd } from "@/lib/eth-price";
import { GatewayImg } from "@/components/ui/gateway-img";
import { formatPaymentAmount } from "@/lib/contracts";

const ACCENTS = [
  "from-neutral-400/40 via-neutral-200 to-ink",
  "from-neutral-500/35 via-neutral-100 to-ink",
  "from-neutral-300/40 via-neutral-200 to-ink",
  "from-neutral-600/25 via-neutral-100 to-ink",
];

function accentFor(item: MarketItem): string {
  let h = 0;
  for (let i = 0; i < item.collectionKey.length; i += 1) h = (h * 31 + item.collectionKey.charCodeAt(i)) >>> 0;
  return ACCENTS[h % ACCENTS.length];
}

export function ItemCard({ item, selected, onSelect }: { item: MarketItem; selected?: boolean; onSelect?: (id: string) => void }) {
  const href = "/items/" + encodeURIComponent(item.id) + "/";
  const { rate } = useEthUsd();
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const imageFailed = failedFor === item.id + ":" + (item.image ?? "");
  const usdLabel = formatUsd(item.priceEth, rate);
  const listed = item.listingId !== null && Boolean(item.priceAmount ?? item.priceWei);

  return (
    <article
      className={cn(
        "market-card group relative overflow-hidden rounded-xl border bg-surface transition duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-[0_8px_24px_rgba(0,0,0,.09)]",
        selected ? "border-paper" : "border-line"
      )}
    >
      {onSelect && item.priceEth !== null ? (
        <button
          type="button"
          aria-label={selected ? "Remove from sweep" : "Add to sweep"}
          title={selected ? "Remove from sweep" : "Add to sweep"}
          aria-pressed={Boolean(selected)}
          onClick={() => onSelect(item.id)}
          className={cn(
            "focus-ring absolute right-3 top-3 z-10 grid h-11 w-11 place-items-center rounded-full border border-white/20 text-[12px] backdrop-blur transition",
            selected
              ? "border-accent bg-accent text-ink"
              : "border-white/25 bg-black/60 text-white opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100"
          )}
        >
          {selected ? <Check size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
        </button>
      ) : null}

      {/* Top-left, opposite the sweep toggle; the rarity badge sits
          below it so the two never collide. Outside the link, and the
          button stops its own click, so watching never navigates. */}
      <WatchButton id={item.id} name={item.name} className="absolute left-3 top-3 z-10" />

      <Link href={href} className="block rounded-2xl outline-none focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-paper">
        <div className="relative aspect-square overflow-hidden bg-surface-2">
          {item.image && !imageFailed ? (
            // alt="" — the item name is the adjacent link text below.
            // GatewayImg walks IPFS gateways before onError swaps in the tile.
            <GatewayImg src={item.image} alt="" loading="lazy" decoding="async" onError={() => setFailedFor(item.id + ":" + (item.image ?? ""))} className="h-full w-full object-cover transition duration-500 group-hover:scale-105" />
          ) : (
            <div className="h-full w-full">
              <ArtworkUnavailable label={item.name} />
            </div>
          )}

          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/55 to-transparent opacity-0 transition group-hover:opacity-100" />

          {item.rarityRank !== null ? (
            <span className="absolute left-3 top-[54px] inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/60 px-2.5 py-1 text-[10px] font-medium uppercase tracking-[.1em] text-white backdrop-blur">
              <Gem size={14} aria-hidden="true" /> Rank #{item.rarityRank}
            </span>
          ) : null}

          {!listed && item.priceEth === null ? (
            <span className="absolute bottom-3 left-3 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[10px] font-medium text-white/80 backdrop-blur"><TagX size={14} aria-hidden="true" />Not listed</span>
          ) : null}
        </div>

        <div className="p-2.5 sm:p-3">
          <p title={item.collectionName} className="break-words text-[12px] text-mute">{item.collectionName} <span className="num font-mono text-[10.5px] text-faint" title={"Collection contract " + item.collectionKey}>{shortAddress(item.collectionKey)}</span></p>
          <p title={item.name} className="mt-0.5 break-words text-[14px] font-semibold text-paper">{item.name}</p>

          <div className="mt-2 flex items-center justify-between gap-2 border-t border-line px-0 pt-2">
            <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-[.12em] text-faint">
              {!listed && item.priceEth === null ? <Info size={12} aria-hidden="true" /> : <Tag size={12} aria-hidden="true" />}
              {!listed && item.priceEth === null ? "Status" : "Price"}
            </span>
            <span className="flex flex-col items-end">
              <span className="flex items-center gap-1.5 text-[13px] font-semibold text-paper">
                {item.priceEth !== null ? (
                  <>
                    <EthIcon size={11} className="text-accent-2" />
                    <span className="num">{formatEth(item.priceEth)} ETH</span>
                  </>
                ) : listed && item.priceAmount ? (
                  <span className="num">{formatPaymentAmount(BigInt(item.priceAmount), item.paymentToken)}</span>
                ) : (
                  <span className="text-[12px] font-medium text-mute">—</span>
                )}
              </span>
              <span className="num mt-0.5 min-h-[14px] text-[11px] font-normal text-mute" title={usdLabel ? "Approximate USD value at the current ETH price (CoinGecko)" : undefined}>
                {usdLabel ? "≈ " + usdLabel : ""}
              </span>
            </span>
          </div>
        </div>
      </Link>
    </article>
  );
}

export function ItemGrid({ items, selectedIds, onSelect }: { items: MarketItem[]; selectedIds?: Set<string>; onSelect?: (id: string) => void }) {
  return (
    <div className="market-grid">
      {items.map((item) => (
        <ItemCard key={item.id} item={item} selected={selectedIds?.has(item.id)} onSelect={onSelect} />
      ))}
    </div>
  );
}

export { accentFor as itemAccentFor, ethLabel };
