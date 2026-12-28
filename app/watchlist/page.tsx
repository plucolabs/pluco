import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { WatchlistView } from "@/components/market/watchlist-view";

export const metadata: Metadata = pageMetadata({
  title: "Watchlist",
  description: "Items you watch on PLUCO, with live prices, collection floor context and sale/offer alerts.",
  path: "/watchlist/",
  noindex: true,
});

export default function WatchlistPage() {
  return (
    <main>
      <section className="border-b border-line">
        <div className="wrap py-10 sm:py-12">
          <p className="eyebrow">Watchlist</p>
          <h1 className="mt-3 text-balance text-[34px] leading-[1.05] sm:text-[42px]">What you are watching.</h1>
          <p className="mt-3 max-w-[520px] text-[13px] leading-6 text-mute">
            Stored only in this browser. Sales, offers and price changes on
            watched items show up in your alerts.
          </p>
        </div>
      </section>
      <section className="wrap py-8">
        <WatchlistView />
      </section>
    </main>
  );
}
