import type { Metadata } from "next";
import { Loader2 } from "lucide-react";
import { Suspense, cache } from "react";
import { ItemDetail } from "@/components/market/item-detail";
import { loadItemById } from "@/lib/market/catalog";
import type { MarketItem } from "@/lib/market/types";
import { absoluteUrl, guardedRead, serializeJsonLd, socialImage } from "@/lib/seo";

/**
 * The token's own metadata for the title, social card and JSON-LD. The read
 * is time-boxed and fully guarded so metadata can never break or stall the
 * page; an unread token falls back to a descriptive title and the shared
 * card. Cached per request so generateMetadata and the page share one read.
 */
const loadItemSeo = cache(async (id: string): Promise<MarketItem | null> =>
  guardedRead(loadItemById(id), 3000)
);

function itemTitleDescription(id: string, item: MarketItem | null) {
  const name = item?.name?.trim() || null;
  const collectionName = item?.collectionName?.trim() || null;
  const tokenMatch = /^(0x[a-fA-F0-9]{40}):(\d+)$/.exec(id.trim());
  const title =
    name ?? (tokenMatch ? `Token #${tokenMatch[2]} on Base` : "Artwork on Base");
  const description = name
    ? `${name}${collectionName && collectionName !== name ? ` from ${collectionName}` : ""} — collectible artwork on Base, traded on PLUCO.`
    : "Collectible artwork on Base, minted and traded on PLUCO.";
  return { title, description };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const decoded = decodeURIComponent(id);
  const canonical = `/items/${encodeURIComponent(decoded)}/`;
  const item = await loadItemSeo(decoded);
  const { title, description } = itemTitleDescription(decoded, item);
  const image = socialImage(item?.image, `${title} artwork`);
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      type: "website",
      siteName: "PLUCO",
      title: `${title} | PLUCO`,
      description,
      url: canonical,
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} | PLUCO`,
      description,
      images: [image.url],
    },
  };
}

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const decoded = decodeURIComponent(id);
  const canonical = `/items/${encodeURIComponent(decoded)}/`;
  const item = await loadItemSeo(decoded);
  const { title, description } = itemTitleDescription(decoded, item);
  // Product JSON-LD only when the token itself was read, and only with
  // fields that read actually returned: an offer appears only for a real
  // listing price (priceEth set), priced in ETH. An unlisted or unread
  // token claims no price and no availability.
  const jsonLd = item
    ? {
        "@context": "https://schema.org",
        "@type": "Product",
        name: title,
        description,
        url: absoluteUrl(canonical),
        sku: item.id,
        ...(item.image?.startsWith("https://") ? { image: item.image } : {}),
        ...(item.priceEth !== null && Number.isFinite(item.priceEth)
          ? {
              offers: {
                "@type": "Offer",
                url: absoluteUrl(canonical),
                price: item.priceEth,
                priceCurrency: "ETH",
                availability: "https://schema.org/InStock",
              },
            }
          : {}),
      }
    : null;
  return (
    <main>
      {jsonLd ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
        />
      ) : null}
      <section className="px-5 py-8 sm:px-6">
        <div className="mx-auto max-w-[1180px]">
          <Suspense fallback={<p className="flex items-center gap-2 text-[13px] text-faint" role="status"><Loader2 size={13} className="animate-spin" aria-hidden="true" /> Loading item…</p>}>
            <ItemDetail id={decoded} />
          </Suspense>
        </div>
      </section>
    </main>
  );
}
