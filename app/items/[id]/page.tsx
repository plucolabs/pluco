import type { Metadata } from "next";
import { OG_IMAGE } from "@/lib/seo";
import { Loader2 } from "lucide-react";
import { Suspense } from "react";
import { ItemDetail } from "@/components/market/item-detail";
import { loadItemById } from "@/lib/market/catalog";

/**
 * Title/description from the token's own metadata when it can be read
 * quickly; a descriptive fallback otherwise. The read is time-boxed and
 * fully guarded so metadata can never break or stall the page.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const decoded = decodeURIComponent(id);
  const canonical = `/items/${encodeURIComponent(decoded)}/`;
  let name: string | null = null;
  let collectionName: string | null = null;
  try {
    const item = await Promise.race([
      loadItemById(decoded),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
    ]);
    name = item?.name?.trim() || null;
    collectionName = item?.collectionName?.trim() || null;
  } catch {
    name = null;
  }
  const tokenMatch = /^(0x[a-fA-F0-9]{40}):(\d+)$/.exec(decoded.trim());
  const title =
    name ?? (tokenMatch ? `Token #${tokenMatch[2]} on Base` : "Artwork on Base");
  const description = name
    ? `${name}${collectionName && collectionName !== name ? ` from ${collectionName}` : ""} — collectible artwork on Base, traded on PLUCO.`
    : "Collectible artwork on Base, minted and traded on PLUCO.";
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

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <main>
      <section className="px-5 py-8 sm:px-6">
        <div className="mx-auto max-w-[1180px]">
          <Suspense fallback={<p className="flex items-center gap-2 text-[13px] text-faint" role="status"><Loader2 size={13} className="animate-spin" aria-hidden="true" /> Loading item…</p>}>
            <ItemDetail id={decodeURIComponent(id)} />
          </Suspense>
        </div>
      </section>
    </main>
  );
}
