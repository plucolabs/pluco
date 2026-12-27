import type { Metadata } from "next";
import { CollectionsView } from "@/components/market/collections-view";

export const metadata: Metadata = {
  title: "Collections",
  description: "Browse every collection registered on PLUCO — floor, volume, listed count and category, read live from Base.",
  alternates: { canonical: "/collections/" },
};

export default function CollectionsPage() {
  return (
    <main>
      <section className="border-b border-line">
        <div className="wrap py-10 sm:py-12">
          <p className="eyebrow">Discover</p>
          <h1 className="mt-3 text-[34px] leading-[1.05] sm:text-[44px]">Collections</h1>
          <p className="mt-3 max-w-[560px] text-[13.5px] leading-6 text-mute">
            Every collection registered on Base, with live floor and listing stats. Metrics the
            contracts do not expose are shown as unknown, never estimated.
          </p>
        </div>
      </section>
      <section className="wrap py-8 pb-20">
        <CollectionsView />
      </section>
    </main>
  );
}
