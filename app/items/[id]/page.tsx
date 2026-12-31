import type { Metadata } from "next";
import { Loader2 } from "lucide-react";
import { Suspense, cache } from "react";
import { ItemDetail } from "@/components/market/item-detail";
import { loadItemById, type LoadedItem } from "@/lib/market/catalog";
import { collectionIndexable, collectionRegistryState } from "@/lib/market/structure-core";
import { notFound } from "next/navigation";
import { absoluteUrl, canonicalItemId, guardedRead, serializeJsonLd, socialImage, truncateMetadataText } from "@/lib/seo";
import { createTtlCache } from "@/lib/server-guard";

/**
 * ISR: the server-rendered shell + metadata revalidate at most once a
 * minute per item instead of RPC + metadata-host reads on every hit.
 * The client detail view re-reads the live listing before purchase,
 * so a minute of metadata staleness is never a stale price to buy at.
 */
export const revalidate = 60;
/**
 * On-demand ISR for arbitrary ids: no paths are prerendered at
 * build time, each id is generated on first hit and then served
 * from cache for the revalidate window. force-static is required for
 * that cache to exist at all — the metadata read chain contains
 * `cache: "no-store"` fetches (creator metadata hosts, runtime
 * config), which otherwise opt the whole route into per-request
 * dynamic rendering and silently ignore `revalidate`. Nothing on
 * this route reads request headers/cookies server-side, so forcing
 * static loses nothing; live data is read client-side.
 */
export const dynamic = "force-static";
export const dynamicParams = true;
export function generateStaticParams(): { id: string }[] {
  return [];
}

/**
 * Cross-request cache for the SEO read (per Worker isolate): a read
 * token is reused for the ISR window; a negative read (nonexistent
 * token or unreadable upstream) only for 30s, so a just-minted token
 * or a recovered RPC appears quickly while repeat hits on a dead
 * upstream do not re-hammer it. In-flight reads are deduped.
 */
const itemSeoCache = createTtlCache<LoadedItem | null>({
  positiveTtlMs: 60_000,
  negativeTtlMs: 30_000,
  // Unread, unregistered, delisted and registry-unknown items are all
  // negative: they re-read sooner, so a collection that registers (or
  // a registry read that recovers) becomes indexable quickly.
  isNegative: (item) => !itemIndexable(item),
  maxEntries: 500,
});

/**
 * The token's own metadata for the title, social card and JSON-LD. The read
 * is time-boxed and fully guarded so metadata can never break or stall the
 * page; an unread token falls back to a descriptive title and the shared
 * card. Cached per request so generateMetadata and the page share one read.
 */
const loadItemSeo = cache(async (id: string): Promise<LoadedItem | null> =>
  itemSeoCache.getOrLoad(id, () =>
    // AbortController deadline: at 3s the signal fires and the
    // metadata fetch leg is cancelled, not merely raced.
    guardedRead((signal) => loadItemById(id, signal), 3000)
  )
);

/**
 * Indexable only when the token was read AND its collection is
 * confirmed registered+active in the registry -- the same rule as
 * the collection page. A token in an unregistered/delisted contract,
 * or one whose registry standing could not be read, keeps its
 * direct-link page but stays out of search indexes instead of
 * minting an indexable soft-404 for an arbitrary contract:tokenId.
 */
function itemIndexable(item: LoadedItem | null): boolean {
  if (!item) return false;
  return collectionIndexable(
    collectionRegistryState({
      registered: item.collectionRegistered,
      active: item.collectionActive,
    })
  );
}

function itemTitleDescription(id: string, item: LoadedItem | null) {
  // Creator-controlled names are capped before titles/descriptions/JSON-LD.
  const name = item?.name?.trim() ? truncateMetadataText(item.name, 80) : null;
  const collectionName = item?.collectionName?.trim() ? truncateMetadataText(item.collectionName, 80) : null;
  const tokenId = id.split(":")[1];
  const title = name ?? (tokenId ? `Token #${tokenId}` : "Artwork");
  const description = truncateMetadataText(
    name
      ? `${name}${collectionName && collectionName !== name ? ` from ${collectionName}` : ""} — collectible artwork, traded on PLUCO.`
      : "Collectible artwork, minted and traded on PLUCO.",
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
    // Only a read token in a registered+active collection is
    // indexable (see itemIndexable); the canonical form still points
    // at the clean URL either way.
    ...(itemIndexable(item) ? {} : { robots: { index: false, follow: true } }),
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
