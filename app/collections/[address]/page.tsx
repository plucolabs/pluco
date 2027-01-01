import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import { absoluteUrl, canonicalCollectionAddress, guardedRead, serializeJsonLd, socialImage, truncateMetadataText } from "@/lib/seo";
import { CollectionDetail } from "@/components/market/collection-detail";
import { readCollection } from "@/lib/onchain";
import { readCollectionMetadata, readContractURI } from "@/lib/collection-metadata";
import { short } from "@/lib/chain-config";
import { collectionIndexable, collectionRegistryState } from "@/lib/market/structure-core";
import { createTtlCache } from "@/lib/server-guard";

/**
 * ISR: the server-rendered shell + metadata revalidate at most once a
 * minute per collection instead of an RPC + metadata-host read on
 * every hit. The client detail view still reads live chain state, so
 * a minute of metadata staleness never shows a stale price to buy at.
 * A transient failure fallback is likewise cached for at most this
 * window; the in-process negative cache below is shorter.
 */
export const revalidate = 60;
/**
 * On-demand ISR for arbitrary addresss: no paths are prerendered at
 * build time, each address is generated on first hit and then served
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
export function generateStaticParams(): { address: string }[] {
  return [];
}

type CollectionSeo = {
  name: string | null;
  category: string | null;
  /** The collection's real square (1:1) artwork, https URL, or null. */
  coverImage: string | null;
  /** Registry standing as read; null = the registry could not be read. */
  registered: boolean | null;
  active: boolean | null;
};

/**
 * Cross-request cache for the SEO read (per Worker isolate): a good
 * read is reused for the ISR window; a negative read (unregistered,
 * unreadable, or no name/artwork) only for 30s, so a newly registered
 * collection or a recovered metadata host appears quickly while repeat
 * hits on a dead host do not re-hammer RPC/metadata upstreams.
 * In-flight reads for the same address are deduped.
 */
const collectionSeoCache = createTtlCache<CollectionSeo>({
  positiveTtlMs: 60_000,
  negativeTtlMs: 30_000,
  isNegative: (seo) => seo.registered !== true || (!seo.name && !seo.coverImage),
  maxEntries: 500,
});

/**
 * Registry name/category plus the collection's own 1:1 artwork, for the
 * title, social card and JSON-LD. Artwork precedence matches the detail
 * view: the contract's contractURI metadata first (what BaseScan/OpenSea/
 * wallets read), then the registry metadataURI. The whole chain is
 * time-boxed and fully guarded so metadata can never break or stall the
 * page; anything unread stays null and falls back honestly. Cached per
 * request so generateMetadata and the page share one read.
 */
const loadCollectionSeo = cache(async (address: string): Promise<CollectionSeo> => {
  const empty: CollectionSeo = { name: null, category: null, coverImage: null, registered: null, active: null };
  if (!/^0x[a-fA-F0-9]{40}$/.test(address.trim())) return empty;
  return collectionSeoCache.getOrLoad(address.toLowerCase(), async () => {
    // AbortController deadline: at 4s the signal fires and the
    // metadata fetch is cancelled, not merely raced.
    const result = await guardedRead(async (signal): Promise<CollectionSeo> => {
      const [registered, contractUri] = await Promise.all([
        readCollection(address),
        readContractURI(address, signal),
      ]);
      const data = registered.data;
      // contractURI first; the registry metadataURI is the fallback when
      // the contract document is empty or unreachable.
      const coverImage = (await readCollectionMetadata(contractUri, data?.metadataURI, { signal })).coverImage;
      return {
        name: data?.name?.trim() || null,
        category: data?.category?.trim() || null,
        coverImage,
        // A failed registry read is unknown, not unregistered; a clean
        // empty row is confirmed unregistered. Only registered+active
        // is indexable (see structure-core) — unregistered, delisted
        // and unreadable collections keep their direct-link page but
        // stay out of search indexes instead of minting soft-404s.
        registered: registered.error || !registered.configured ? null : data !== null,
        active: data ? data.active : null,
      };
    }, 4000);
    return result ?? empty;
  });
});

function collectionTitleDescription(address: string, seo: CollectionSeo) {
  // Creator-controlled registry text is capped before it reaches titles,
  // descriptions or JSON-LD.
  const name = seo.name ? truncateMetadataText(seo.name, 80) : null;
  const category = seo.category ? truncateMetadataText(seo.category, 40) : null;
  const title = name ?? `Collection ${short(address)}`;
  const description = truncateMetadataText(
    name
      ? `${name}${category ? ` (${category})` : ""} — artwork collection minted and traded on PLUCO.`
      : `Artwork collection ${address}, minted and traded on PLUCO.`,
    200
  );
  return { title, description };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ address: string }>;
}): Promise<Metadata> {
  const { address } = await params;
  const canonicalAddress = canonicalCollectionAddress(address);
  if (!canonicalAddress) {
    // Not an address: never indexable, and the page itself 404s.
    return { title: "Collection not found", robots: { index: false, follow: false } };
  }
  const canonical = `/collections/${canonicalAddress}/`;
  const seo = await loadCollectionSeo(canonicalAddress);
  const { title, description } = collectionTitleDescription(canonicalAddress, seo);
  const image = socialImage(seo.coverImage, `${title} collection artwork`);
  const registryState = collectionRegistryState({ registered: seo.registered, active: seo.active });
  const indexable = collectionIndexable(registryState);
  return {
    title,
    description,
    // Only registered+active is indexable: unregistered, delisted AND
    // registry-unknown (read failed) all stay noindex until the
    // registry confirms otherwise -- an unreadable registry must not
    // mint indexable soft-404s for arbitrary addresses.
    ...(indexable ? {} : { robots: { index: false, follow: true } }),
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

export default async function CollectionPage({
  params,
}: {
  params: Promise<{ address: string }>;
}) {
  const { address } = await params;
  const canonicalAddress = canonicalCollectionAddress(address);
  if (!canonicalAddress) notFound();
  const canonical = `/collections/${canonicalAddress}/`;
  const seo = await loadCollectionSeo(canonicalAddress);
  const { title, description } = collectionTitleDescription(canonicalAddress, seo);
  // Only fields actually read: no item list or counts are read server-side,
  // so none are claimed. The image is the collection's own artwork when it
  // was read; the shared PLUCO card is not passed off as collection art.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: title,
    description,
    url: absoluteUrl(canonical),
    ...(seo.coverImage?.startsWith("https://") ? { image: seo.coverImage } : {}),
    isPartOf: { "@type": "WebSite", name: "PLUCO", url: absoluteUrl("/") },
  };
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      <CollectionDetail address={canonicalAddress} />
      {/* Server-rendered body copy: the detail view above is client-side,
          so without this the indexed HTML carried only <head> metadata.
          Only fields actually read server-side are stated; live supply,
          floor and listings stay in the client view. */}
      <section className="border-t border-line px-5 py-8 sm:px-6" aria-label="About this collection">
        <div className="mx-auto max-w-[1180px]">
          <h2 className="text-[15px] font-medium text-paper">About {title}</h2>
          <p className="mt-2 max-w-[640px] text-[13px] leading-6 text-body">{description}</p>
          <p className="mt-2 break-all font-mono text-[11px] leading-5 text-mute">
            Contract {canonicalAddress} on Base.{" "}
            <a className="underline underline-offset-4 hover:text-paper" href={"https://basescan.org/address/" + canonicalAddress} target="_blank" rel="noreferrer">
              View on BaseScan
            </a>
          </p>
        </div>
      </section>
    </>
  );
}
