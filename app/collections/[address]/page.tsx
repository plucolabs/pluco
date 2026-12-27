import type { Metadata } from "next";
import { OG_IMAGE } from "@/lib/seo";
import { CollectionDetail } from "@/components/market/collection-detail";
import { readCollection } from "@/lib/onchain";
import { short } from "@/lib/chain-config";

/**
 * Title/description from the onchain registry name when it can be read
 * quickly; a descriptive fallback otherwise. The read is time-boxed and
 * fully guarded so metadata can never break or stall the page.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ address: string }>;
}): Promise<Metadata> {
  const { address } = await params;
  const decoded = decodeURIComponent(address);
  const canonical = `/collections/${encodeURIComponent(decoded)}/`;
  let name: string | null = null;
  let category: string | null = null;
  try {
    const result = await Promise.race([
      readCollection(decoded),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
    ]);
    name = result?.data?.name?.trim() || null;
    category = result?.data?.category?.trim() || null;
  } catch {
    name = null;
  }
  const title = name ?? `Collection ${short(decoded)}`;
  const description = name
    ? `${name}${category ? ` (${category})` : ""} — artwork collection on Base, minted and traded on PLUCO.`
    : `Artwork collection ${decoded} on Base, minted and traded on PLUCO.`;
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
      images: [OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} | PLUCO`,
      description,
      images: [OG_IMAGE.url],
    },
  };
}

export default async function CollectionPage({
  params,
}: {
  params: Promise<{ address: string }>;
}) {
  const { address } = await params;
  return <CollectionDetail address={decodeURIComponent(address)} />;
}
