import type { Metadata } from "next";
import { asset } from "@/lib/asset";

/** Shared social card for every public page (root layout uses the same file). */
export const OG_IMAGE = {
  url: asset("/og/pluco-v6.png"),
  width: 1200,
  height: 630,
  alt: "PLUCO — discover and collect art on Base",
};

type PageMetadataOptions = {
  /** Page title without the "| PLUCO" suffix (the root template adds it). */
  title: string;
  description: string;
  /** Canonical path with trailing slash, e.g. "/about/". */
  path: string;
  /** Keep the page out of search indexes (account/transactional surfaces). */
  noindex?: boolean;
  /** Use `title` verbatim instead of the "%s | PLUCO" template (homepage). */
  absoluteTitle?: boolean;
};

/**
 * Per-page metadata with canonical + Open Graph + Twitter card, so no public
 * page inherits the homepage's URL or loses the share image. Next.js replaces
 * (not merges) openGraph/twitter objects per segment, so every page that sets
 * them must carry the image itself — that is what this helper guarantees.
 */
export function pageMetadata({
  title,
  description,
  path,
  noindex = false,
  absoluteTitle = false,
}: PageMetadataOptions): Metadata {
  const socialTitle = absoluteTitle ? title : `${title} | PLUCO`;
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      type: "website",
      siteName: "PLUCO",
      title: socialTitle,
      description,
      url: path,
      images: [OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title: socialTitle,
      description,
      images: [OG_IMAGE.url],
    },
  };
}
