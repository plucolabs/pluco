import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { RankingsView } from "@/components/market/rankings-view";

export const metadata: Metadata = pageMetadata({
  title: "Rankings",
  description:
    "PLUCO collections ranked from live data: floors and listed counts from the listing scan, sales and volume labelled by window or lifetime.",
  path: "/rankings/",
});

export default function RankingsPage() {
  return (
    <main>
      <section className="relative overflow-hidden border-b border-line">
        <div className="wrap relative py-10 sm:py-12">
          <p className="eyebrow">Rankings</p>
          <h1 className="mt-3 text-[30px] leading-[1.05] sm:text-[38px]">Top collections</h1>
          <p className="mt-3 max-w-[620px] text-[13px] leading-6 text-mute">
            Collections ranked using available live marketplace data — floors and listed counts from the listing scan; sales and volume cover the last ~66 minutes until the lifetime history scan completes in your browser, and are labelled either way. Metrics not exposed by the contracts are not estimated.
          </p>
        </div>
      </section>
      <section className="wrap py-8">
        <div className="w-full">
          <RankingsView />
        </div>
      </section>
    </main>
  );
}
