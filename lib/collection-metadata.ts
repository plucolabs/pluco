/**
 * Collection metadata, read from the metadataURI the artist registered.
 *
 * Schema (docs/collection-metadata.md):
 *   { "name": "...", "description": "...", "coverImage": "ipfs://…|https://…", "bannerImage": "ipfs://…|https://…" }
 */

export type CollectionMetadata = {
  name: string | null;
  description: string | null;
  coverImage: string | null;
  bannerImage: string | null;
  /** Creator links, only when the metadata publishes them. https only. */
  website: string | null;
  twitter: string | null;
  discord: string | null;
};

import { IPFS_GATEWAY, isResolvableIpfs } from "./market/uri";

const EMPTY: CollectionMetadata = {
  name: null,
  description: null,
  coverImage: null,
  bannerImage: null,
  website: null,
  twitter: null,
  discord: null,
};

export function ipfsToHttp(uri: string): string {
  if (uri.startsWith("ipfs://ipfs/")) return IPFS_GATEWAY + uri.slice("ipfs://ipfs/".length);
  if (uri.startsWith("ipfs://")) return IPFS_GATEWAY + uri.slice("ipfs://".length);
  return uri;
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asImage(value: unknown): string | null {
  const text = asText(value);
  if (!text) return null;
  if (text.startsWith("ipfs://")) return ipfsToHttp(text);
  if (text.startsWith("https://")) return text;
  return null;
}

function asHttpsUrl(value: unknown): string | null {
  const text = asText(value);
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** X/Twitter profile: accepts an https URL or a bare @handle. */
function asTwitter(value: unknown): string | null {
  const text = asText(value);
  if (!text) return null;
  const handle = text.replace(/^@/, "");
  if (/^[A-Za-z0-9_]{1,15}$/.test(handle)) return "https://x.com/" + handle;
  const url = asHttpsUrl(text);
  if (!url) return null;
  const host = new URL(url).hostname.toLowerCase();
  return host === "x.com" || host === "www.x.com" || host === "twitter.com" || host === "www.twitter.com"
    ? url
    : null;
}

export function parseCollectionMetadata(raw: unknown): CollectionMetadata {
  if (!raw || typeof raw !== "object") return EMPTY;
  const data = raw as Record<string, unknown>;
  return {
    name: asText(data.name),
    description: asText(data.description),
    coverImage: asImage(data.coverImage ?? data.image),
    bannerImage: asImage(data.bannerImage ?? data.banner),
    website: asHttpsUrl(data.website ?? data.external_url ?? data.externalUrl),
    twitter: asTwitter(data.twitter ?? data.x),
    discord: asHttpsUrl(data.discord),
  };
}

export async function readCollectionMetadata(uri: string | null | undefined): Promise<CollectionMetadata> {
      if (!uri) return EMPTY;
      if (uri.startsWith("ipfs://") && !isResolvableIpfs(uri)) return EMPTY;
      const url = ipfsToHttp(uri);
      if (!url.startsWith("https://")) return EMPTY;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return EMPTY;
    return parseCollectionMetadata(await response.json());
  } catch {
    return EMPTY;
  }
}
