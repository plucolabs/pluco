import type { Metadata } from "next";
import { Loader2 } from "lucide-react";
import { pageMetadata } from "@/lib/seo";
import { Suspense } from "react";
import { ExploreView } from "@/components/market/explore-view";

export const metadata: Metadata = pageMetadata({
  title: "Explore",
  description:
    "Browse artwork listed on PLUCO — the newest 220 active listings scanned per marketplace — filter by status, price, category and traits.",
  path: "/explore/",
});

export default function ExplorePage() {
  return (
    <main>
      <section className="relative overflow-hidden border-b border-line">
        <div className="wrap relative py-10 sm:py-12">
          <p className="eyebrow">Explore</p>
          <h1 className="mt-3 text-balance text-[34px] leading-[1.05] sm:text-[44px]">Explore items</h1>
          <p className="mt-3 max-w-[520px] text-[13px] leading-6 text-mute">
            Artwork from the newest 220 active listings scanned per marketplace; older active listings beyond that scan are not included.
          </p>
        </div>
      </section>
      <section className="wrap py-8">
        <div className="w-full">
          <Suspense
            fallback={
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" role="status" aria-label="Loading listings">
                <p className="flex items-center gap-2 text-[13px] text-faint sm:col-span-2 lg:col-span-4">
                  <Loader2 size={13} className="animate-spin" aria-hidden="true" /> Loading listings from Base…
                </p>
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="aspect-square animate-pulse rounded-2xl border border-line bg-surface" aria-hidden="true" />
                ))}
              </div>
            }
          >
            <ExploreView />
          </Suspense>
        </div>
      </section>
    </main>
  );
}
