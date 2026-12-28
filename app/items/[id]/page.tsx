import type { Metadata } from "next";
import { Loader2 } from "lucide-react";
import { Suspense, cache } from "react";
import { ItemDetail } from "@/components/market/item-detail";
import { loadItemById } from "@/lib/market/catalog";
import type { MarketItem } from "@/lib/market/types";
import { notFound } from "next/navigation";
import { absoluteUrl, canonicalItemId, guardedRead, serializeJsonLd, socialImage, truncateMetadataText } from "@/lib/seo";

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
  // Creator-controlled names are capped before titles/descriptions/JSON-LD.
  const name = item?.name?.trim() ? truncateMetadataText(item.name, 80) : null;
  const collectionName = item?.collectionName?.trim() ? truncateMetadataText(item.collectionName, 80) : null;
  const tokenId = id.split(":")[1];
  const title = name ?? (tokenId ? `Token #${tokenId} on Base` : "Artwork on Base");
  const description = truncateMetadataText(
    name
      ? `${name}${collectionName && collectionName !== name ? ` from ${collectionName}` : ""} — collectible artwork on Base, traded on PLUCO.`
      : "Collectible artwork on Base, minted and traded on PLUCO.",
    200
  );
  return { title, description };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const canonicalId = canonicalItemId(id);
  if (!canonicalId) {
    return { title: "Item not found", robots: { index: false, follow: false } };
  }
  const canonical = `/items/${encodeURIComponent(canonicalId)}/`;
  const item = await loadItemSeo(canonicalId);
  const { title, description } = itemTitleDescription(canonicalId, item);
  const image = socialImage(item?.image, `${title} artwork`);
  return {
    title,
    description,
    // A token that could not be read (nonexistent or RPC failure) is not
    // indexable; the canonical form still points at the clean URL.
    ...(item ? {} : { robots: { index: false, follow: true } }),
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
  const canonicalId = canonicalItemId(id);
  if (!canonicalId) notFound();
  const canonical = `/items/${encodeURIComponent(canonicalId)}/`;
  const item = await loadItemSeo(canonicalId);
  const { title, description } = itemTitleDescription(canonicalId, item);
  // Product JSON-LD only when the token itself was read, and only with
  // fields that read actually returned. No Offer is emitted: schema.org
  // priceCurrency must be an ISO 4217 code and ETH is not one, so a real
  // listing price is noted as a plain property in ETH instead of a
  // machine-readable offer with an invalid currency.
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
              additionalProperty: {
                "@type": "PropertyValue",
                name: "Listing price",
                value: `${item.priceEth} ETH`,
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
            <ItemDetail id={canonicalId} />
          </Suspense>
        </div>
      </section>
    </main>
  );
}
