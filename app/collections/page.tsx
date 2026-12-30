import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/seo";
import { CollectionsView } from "@/components/market/collections-view";

export const metadata: Metadata = pageMetadata({
  title: "Collections",
  description:
    "Browse PLUCO collections: live floors and listed counts from the listing scan, with sales and volume labelled by window or lifetime.",
  path: "/collections/",
});

export default function CollectionsPage() {
  return (
    <main>
      <section className="border-b border-line">
        <div className="wrap py-10 sm:py-12">
          <p className="eyebrow">Discover</p>
          <h1 className="mt-3 text-[30px] leading-[1.05] sm:text-[38px]">Collections</h1>
          <p className="mt-3 max-w-[560px] text-[13.5px] leading-6 text-mute">
            Collections registered on Base, with live floor and listing stats from the
            listing scan; sales and volume cover the last ~66 minutes until the lifetime
            history scan completes in your browser, and are labelled either way. Metrics
            the contracts do not expose are shown as unknown, never estimated. Already
            deployed a collection?{" "}
            <Link href="/studio#import" className="text-paper underline underline-offset-4">
              Register it in Creator Studio
            </Link>{" "}
            and it gets the same collection page as every other collection here.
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
