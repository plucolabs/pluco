"use client";

import Link from "next/link";
import { Activity, ArrowUpRight, Clock, ExternalLink, Image as ImageIcon, ReceiptText, Tag, User, Users } from "lucide-react";
import { ACTIVITY_KIND_ICONS, EmptyState } from "@/components/ui/market-icons";
import { ethLabel, shortAddress, timeAgo } from "@/lib/market/format";
import { ActivityEvent } from "@/lib/market/types";
import { cn } from "@/lib/cn";

const KIND_LABEL: Record<ActivityEvent["kind"], string> = {
  list: "List",
  update: "Price update",
  sale: "Sale",
  mint: "Mint",
  cancel: "Delisted",
  offer: "Offer",
};

export function ActivityTable({ events, empty }: { events: ActivityEvent[]; empty: string }) {
  if (!events.length) {
    return (
      <EmptyState icon={Activity} className="border border-line bg-surface px-5 py-8">
        <p className="mt-3 max-w-[440px] text-[13px] leading-6 text-mute">{empty}</p>
      </EmptyState>
    );
  }

  return (
    <div tabIndex={0} role="region" aria-label="Marketplace activity" className="overflow-x-auto border border-line [mask-image:linear-gradient(90deg,#000_96%,transparent)] lg:[mask-image:none]">
      <table className="w-full min-w-[820px] border-collapse text-left">
        <thead>
          <tr className="border-b border-line text-[10px] uppercase tracking-[.16em] text-faint">
                <th scope="col" className="px-4 py-2.5 font-normal"><span className="inline-flex items-center gap-1.5"><Activity size={14} aria-hidden="true" />Event</span></th>
                <th scope="col" className="px-4 py-2.5 font-normal"><span className="inline-flex items-center gap-1.5"><ImageIcon size={14} aria-hidden="true" />Item</span></th>
                <th scope="col" className="px-4 py-2.5 font-normal"><span className="inline-flex items-center gap-1.5"><Tag size={14} aria-hidden="true" />Price</span></th>
                <th scope="col" className="px-4 py-2.5 font-normal"><span className="inline-flex items-center gap-1.5"><User size={14} aria-hidden="true" />From</span></th>
                <th scope="col" className="px-4 py-2.5 font-normal"><span className="inline-flex items-center gap-1.5"><Users size={14} aria-hidden="true" />To</span></th>
                <th scope="col" className="px-4 py-2.5 font-normal"><span className="inline-flex items-center gap-1.5"><Clock size={14} aria-hidden="true" />Time</span></th>
                <th scope="col" className="px-4 py-2.5 font-normal"><span className="inline-flex items-center gap-1.5"><ReceiptText size={14} aria-hidden="true" />Tx</span></th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => {
            const KindIcon = ACTIVITY_KIND_ICONS[event.kind];
            return (
            <tr key={event.id} className="border-b border-line/60 last:border-0 hover:bg-paper/[.02]">
              <td className="px-4 py-3">
                <span className={cn("inline-flex items-center gap-1.5 border px-1.5 py-0.5 text-[10.5px] uppercase tracking-[.1em]", event.kind === "list" ? "border-line-strong text-paper" : "border-line text-mute")}>
                  <KindIcon size={14} aria-hidden="true" /> {KIND_LABEL[event.kind]}
                </span>
              </td>
              <td className="px-4 py-3">
                <Link href={"/items/" + encodeURIComponent(event.itemId) + "/"} className="focus-ring group inline-flex min-h-11 items-center gap-1.5 text-[12.5px] text-paper">
                  <span className="max-w-[220px] truncate">{event.collectionName}</span>
                  <span className="num text-faint">#{event.tokenId}</span>
                  <ArrowUpRight size={14} aria-hidden="true" className="text-faint group-hover:text-paper" />
                </Link>
              </td>
              <td className="num px-4 py-3 text-[12.5px] text-paper">{ethLabel(event.priceEth)}</td>
              <td className="px-4 py-3 font-mono text-[11px] text-mute" title={event.from ?? undefined}>{event.from ? shortAddress(event.from) : "—"}</td>
              <td className="px-4 py-3 font-mono text-[11px] text-mute" title={event.to ?? undefined}>{event.to ? shortAddress(event.to) : "—"}</td>
              <td className="num px-4 py-3 text-[11.5px] text-faint">{event.at === null ? "—" : timeAgo(event.at)}</td>
              <td className="px-4 py-3">
                {/^0x[a-fA-F0-9]{64}$/.test(event.id.split(":")[0]) ? (
                  <a
                    href={"https://basescan.org/tx/" + event.id.split(":")[0]}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={"View transaction for " + event.collectionName + " #" + event.tokenId + " on Basescan"}
                    className="focus-ring inline-flex min-h-11 items-center gap-1 font-mono text-[11px] text-mute hover:text-paper"
                  >
                    {event.id.slice(0, 6)}…<ExternalLink size={14} aria-hidden="true" />
                  </a>
                ) : <span className="text-faint">—</span>}
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
