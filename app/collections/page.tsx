import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/seo";
import { CollectionsView } from "@/components/market/collections-view";

export const metadata: Metadata = pageMetadata({
  title: "Collections",
  description:
    "Browse collections registered on PLUCO, read live from Base. Floors and listed counts cover the newest 220 active listings scanned per marketplace; sales and volume cover roughly the last 66 minutes.",
  path: "/collections/",
});

export default function CollectionsPage() {
  return (
    <main>
      <section className="border-b border-line">
        <div className="wrap py-10 sm:py-12">
          <p className="eyebrow">Discover</p>
          <h1 className="mt-3 text-[34px] leading-[1.05] sm:text-[44px]">Collections</h1>
          <p className="mt-3 max-w-[560px] text-[13.5px] leading-6 text-mute">
            Collections registered on Base, with live floor and listing stats from the newest 220
            active listings scanned per marketplace; sales and volume cover roughly the last 66
            minutes. Metrics the contracts do not expose are shown as unknown, never estimated.
          </p>
        </div>
      </section>
      <section className="wrap py-8 pb-20">
        <CollectionsView />
        <p className="mt-10 text-[13px] leading-6 text-mute">
          Archived showcase:{" "}
          <Link href="/collections/aeryn/" className="text-paper underline underline-offset-4">
            AERYN GEM MT
          </Link>{" "}
          — four graded-card pieces issued on Base (edition numbering #/200), shown as a static
          archive; current listings live on OpenSea.
        </p>
      </section>
    </main>
  );
}
