import type { Metadata } from "next";
import { asset } from "./asset.ts";
import { parsePublicHttpsUrl } from "./market/uri.ts";

/** Canonical origin — the single source for every absolute PLUCO URL
 *  (metadataBase, robots, sitemap, artwork external links, footer). */
export const SITE_ORIGIN = "https://pluco.vectolith.workers.dev";

/** Absolute URL for a canonical path (JSON-LD and sitemap entries need one). */
export function absoluteUrl(path: string): string {
  return SITE_ORIGIN + (path.startsWith("/") ? path : "/" + path);
}

/** Shared social card for every public page (root layout uses the same file). */
export const OG_IMAGE = {
  url: asset("/og/pluco-v6.webp"),
  width: 1200,
  height: 630,
  alt: "PLUCO — discover and collect art on Base",
};

/**
 * Social-card image for a page with its own artwork: the artwork itself when
 * it is an https URL a crawler can fetch (collection cover art and token
 * images already resolve ipfs:// to a gateway), otherwise the shared card.
 * Width/height are omitted for artwork — its real dimensions were not read,
 * and claiming the shared card's 1200x630 for a 1:1 piece would be false.
 */
export function socialImage(
  artworkUrl: string | null | undefined,
  alt: string
): { url: string; alt: string } | typeof OG_IMAGE {
  const parsed = parsePublicHttpsUrl(artworkUrl);
  return parsed ? { url: parsed.toString(), alt } : OG_IMAGE;
}


/** decodeURIComponent that never throws on malformed %-escapes. */
export function safeDecodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Canonical collection address for URLs/metadata: lowercase, valid,
 * non-zero — or null when the segment is not an address at all (the
 * route then 404s instead of indexing a junk URL).
 */
export function canonicalCollectionAddress(value: string): string | null {
  const decoded = safeDecodeSegment(value).trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(decoded)) return null;
  const lower = decoded.toLowerCase();
  return lower === "0x0000000000000000000000000000000000000000" ? null : lower;
}

/**
 * Canonical item id "0x…:tokenId": address lowercased, token id with
 * leading zeros stripped and inside uint256 — or null when malformed.
 */
export function canonicalItemId(value: string): string | null {
  const decoded = safeDecodeSegment(value).trim();
  const match = /^(0x[a-fA-F0-9]{40}):(\d+)$/.exec(decoded);
  if (!match) return null;
  const address = canonicalCollectionAddress(match[1]);
  if (!address) return null;
  const digits = match[2].replace(/^0+(?=\d)/, "");
  if (digits.length > 78) return null;
  const tokenId = BigInt(digits);
  if (tokenId >= (BigInt(1) << BigInt(256))) return null;
  return address + ":" + tokenId.toString();
}

/** Cap creator-controlled text used in titles/descriptions/JSON-LD. */
export function truncateMetadataText(value: string, maxChars: number): string {
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c\ufeff]/g, "").trim();
  return text.length <= maxChars ? text : text.slice(0, Math.max(0, maxChars - 1)).trimEnd() + "…";
}

/**
 * Serialize JSON-LD for an inline <script type="application/ld+json">.
 * Names/descriptions come from creator metadata, so `<`, `>` and `&` are
 * unicode-escaped: a name containing "</script>" can never close the tag or
 * break out into markup. U+2028/U+2029 are escaped for the same reason.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Time-boxed, fully guarded read for metadata/sitemap generation: resolves
 * to the value, or null on timeout or any failure, so a slow RPC or dead
 * metadata host can never stall or break the page.
 *
 * Pass a function to get real cancellation: it receives an AbortSignal
 * that fires at the deadline, so cooperative fetches are aborted rather
 * than left running behind a lost Promise.race. The promise form is
 * kept for callers whose read cannot take a signal.
 */
export async function guardedRead<T>(
  read: Promise<T> | ((signal: AbortSignal) => Promise<T>),
  ms: number
): Promise<T | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const promise = typeof read === "function" ? read(controller.signal) : read;
    const result = await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(null);
        }, ms);
      }),
    ]);
    // An abort listener may resolve the read synchronously during
    // abort(), winning the race with a late value; the deadline wins.
    return controller.signal.aborted ? null : result;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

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
