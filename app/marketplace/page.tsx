import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/seo";
import { PageHero } from "@/components/layout/page-hero";
import { Button } from "@/components/ui/button";
import { LiveListings } from "@/components/marketing/live-listings";

export const metadata: Metadata = pageMetadata({
  title: "Marketplace",
  description:
    "Artwork listed on the PLUCO marketplace on Base, settling onchain in ETH.",
  path: "/marketplace/",
});

export default function MarketplacePage() {
  return (
    <main>
      <PageHero
        eyebrow="Marketplace"
        title="One market for art."
        body="Listings settle onchain through the PLUCO marketplace on Base. The seller keeps the token until it sells. Creator royalties are honoured on PLUCO marketplace resales; other venues may not honour EIP-2981. A marketplace fee applies on sales; the exact rate is shown in each sale's details and in the Terms."
      />
      <section className="wrap py-16">
        <LiveListings max={100} />
        <div className="mt-10 flex flex-wrap gap-3">
          <Button href="/mint">Mint a piece</Button>
          <Button href="/protocol" variant="secondary">How it works</Button>
        </div>
        <p className="mt-8 text-[13px] leading-6 text-mute">
          Looking at Base tokens instead? The{" "}
          <Link href="/trade/" className="text-paper underline underline-offset-4">
            token market
          </Link>{" "}
          lets you swap native ETH, stablecoins and major Base tokens with live quotes.
        </p>
      </section>
    </main>
  );
}
