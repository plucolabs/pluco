import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import Image from "next/image";
import { PageHero } from "@/components/layout/page-hero";
import { Button } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";
import { asset } from "@/lib/asset";
import { ExternalLink } from "lucide-react";

export const metadata: Metadata = pageMetadata({
  title: "AERYN GEM MT",
  description: "AERYN GEM MT — archived showcase of four graded-card pieces issued on Base (edition numbering #/200); current listings live on OpenSea.",
  path: "/collections/aeryn/",
});

const CONTRACT = "0xb51639e0489cbd7d5dfb60c552db3ba6ce6e6992";
const COLLECTION = "https://opensea.io/collection/aeryn-gem-mt-10-slab-552734664";

const pieces = [
  {
    id: 1,
    title: "Aeryn #001/200 — Obsidian Black",
    side: "Trainer front",
    image: "/aeryn/1.jpg",
  },
  {
    id: 2,
    title: "Aeryn #002/200 — Pure White",
    side: "Trainer front",
    image: "/aeryn/2.jpg",
  },
  {
    id: 3,
    title: "Aeryn #003/200 — Obsidian Black",
    side: "Trainer back",
    image: "/aeryn/3.jpg",
  },
  {
    id: 5,
    title: "Aeryn #005/200 — Pure White",
    side: "Trainer back",
    image: "/aeryn/5.jpg",
  },
];

export default function AerynPage() {
  return (
    <main>
      <PageHero
        eyebrow="Archived showcase · Base"
        title="AERYN GEM MT"
        body="Graded-card artwork issued on Base. Four pieces are shown here — #001, #002, #003 and #005; #004 is not part of this showcase. This page is a static archive, not a live listing: current availability and prices are on OpenSea."
      />

      <section className="px-5 sm:px-6 pb-16">
        <div className="mx-auto grid max-w-7xl gap-px border border-line bg-paper/[.06] sm:grid-cols-3">
          {[
            ["Pieces shown", "4"],
            ["Edition numbering", "#/200"],
            ["Chain", "Base"],
          ].map(([k, v]) => (
            <div key={k} className="bg-surface px-6 py-6">
              <p className="text-[10px] uppercase tracking-[.25em] text-faint">{k}</p>
              <p className="mt-3 text-2xl font-semibold">{v}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="px-5 sm:px-6 pb-20">
        <div className="mx-auto max-w-[1132px]">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
            <h2 className="text-sm uppercase tracking-[.25em] text-body">Four pieces shown</h2>
            <a
              href={COLLECTION}
              target="_blank"
              rel="noreferrer"
              className="link-underline text-sm text-paper"
            >
              <span className="inline-flex items-center gap-1.5">View on OpenSea <ExternalLink size={13} aria-hidden="true" /></span>
            </a>
          </div>

          <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {pieces.map((p) => (
              <Reveal key={p.id}>
                <a
                  href={`${COLLECTION}/${p.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="group focus-ring block border border-line bg-surface"
                >
                  <div className="relative aspect-[3/4] overflow-hidden bg-ink">
                    <Image
                      src={asset(p.image)}
                      alt={p.title}
                      fill
                      sizes="(max-width: 640px) 100vw, 25vw"
                      className="object-contain transition duration-700 group-hover:scale-[1.02]"
                    />
                  </div>
                  <div className="border-t border-line px-4 py-4">
                    <p className="text-[10px] uppercase tracking-[.2em] text-faint">{p.side}</p>
                    <p className="mt-2 text-sm leading-5 text-paper">{p.title}</p>
                    <p className="mt-3 text-xs text-body">Archived showcase — see OpenSea for current price and availability</p>
                  </div>
                </a>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="px-5 sm:px-6 pb-24">
        <div className="mx-auto grid max-w-7xl gap-10 border-t border-line pt-10 lg:grid-cols-[.9fr_1.1fr]">
          <div>
            <h2 className="text-2xl font-semibold">What it is, precisely.</h2>
            <p className="mt-4 text-sm leading-6 text-body">
              Each token shown represents one graded card, front or back. This archived page does
              not verify supply, uniqueness or current ownership — check the contract on Basescan
              for that. No price is quoted here because any earlier listing price would be stale;
              OpenSea carries current listings.
            </p>
          </div>
          <dl className="grid gap-4 text-sm">
            <div className="flex justify-between gap-6 border-b border-line pb-4">
              <dt className="text-faint">Collection</dt>
              <dd>AERYN GEM MT</dd>
            </div>
            <div className="flex justify-between gap-6 border-b border-line pb-4">
              <dt className="text-faint">Creator</dt>
              <dd>Not stated on this page</dd>
            </div>
            <div className="flex justify-between gap-6 border-b border-line pb-4">
              <dt className="text-faint">Contract</dt>
              <dd className="font-mono text-xs">
                <a
                  href={`https://basescan.org/address/${CONTRACT}`}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all underline decoration-white/30 underline-offset-4 hover:decoration-white/60"
                >
                  {CONTRACT}
                </a>
              </dd>
            </div>
            <div className="flex justify-between gap-6 border-b border-line pb-4">
              <dt className="text-faint">Current listings</dt>
              <dd>OpenSea (external)</dd>
            </div>
            <div className="flex justify-between gap-6">
              <dt className="text-faint">Chain</dt>
              <dd>Base · ETH</dd>
            </div>
          </dl>
        </div>
        <div className="mx-auto mt-10 flex max-w-7xl flex-wrap gap-3">
          <Button href={COLLECTION} arrow>Open the collection</Button>
          <Button href="/collections" variant="secondary">All collections</Button>
        </div>
      </section>
    </main>
  );
}
