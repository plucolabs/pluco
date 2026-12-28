/**
 * Collection metadata, read from the metadataURI the artist registered.
 *
 * Schema (docs/collection-metadata.md): the standard contract-level
 * (contractURI) JSON — { "name", "description", "image" (square 1:1
 * collection artwork), "banner_image", "external_link" } — with
 * coverImage/bannerImage accepted as backwards-compatible aliases.
 *
 * The URI and every URL inside the document are creator-controlled, so
 * reads go through the guarded fetch in lib/market/uri (public https /
 * ipfs only, private/reserved hosts rejected, redirect target re-checked,
 * JSON content-type, body byte cap) and text fields are length-capped.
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

import { IPFS_GATEWAY, fetchPublicJson, isResolvableIpfs, parsePublicHttpsUrl, safeImageUri } from "./market/uri.ts";

const EMPTY: CollectionMetadata = {
  name: null,
  description: null,
  coverImage: null,
  bannerImage: null,
  website: null,
  twitter: null,
  discord: null,
};

export const MAX_COLLECTION_NAME_CHARS = 200;
export const MAX_COLLECTION_DESCRIPTION_CHARS = 2_000;

export function ipfsToHttp(uri: string): string {
  if (uri.startsWith("ipfs://ipfs/")) return IPFS_GATEWAY + uri.slice("ipfs://ipfs/".length);
  if (uri.startsWith("ipfs://")) return IPFS_GATEWAY + uri.slice("ipfs://".length);
  return uri;
}

function asText(value: unknown, maxChars: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text.slice(0, maxChars) : null;
}

function asImage(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  // https (public host, parsed) or ipfs only; http/private/data dropped.
  if (text.startsWith("data:")) return null;
  return safeImageUri(text) || null;
}

function asHttpsUrl(value: unknown, allowedHosts?: string[]): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  const url = parsePublicHttpsUrl(text);
  if (!url) return null;
  if (allowedHosts && !allowedHosts.includes(url.hostname.toLowerCase())) return null;
  return url.toString();
}

/** X/Twitter profile: accepts an https URL or a bare @handle. */
function asTwitter(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  const handle = text.replace(/^@/, "");
  if (/^[A-Za-z0-9_]{1,15}$/.test(handle)) return "https://x.com/" + handle;
  return asHttpsUrl(text, ["x.com", "www.x.com", "twitter.com", "www.twitter.com"]);
}

export function parseCollectionMetadata(raw: unknown): CollectionMetadata {
  if (!raw || typeof raw !== "object") return EMPTY;
  const data = raw as Record<string, unknown>;
  return {
    name: asText(data.name, MAX_COLLECTION_NAME_CHARS),
    description: asText(data.description, MAX_COLLECTION_DESCRIPTION_CHARS),
    coverImage: asImage(data.image ?? data.coverImage),
    bannerImage: asImage(data.banner_image ?? data.bannerImage ?? data.banner),
    website: asHttpsUrl(data.website ?? data.external_link ?? data.external_url ?? data.externalUrl),
    twitter: asTwitter(data.twitter ?? data.x),
    discord: asHttpsUrl(data.discord, ["discord.com", "www.discord.com", "discord.gg"]),
  };
}

export async function readCollectionMetadata(uri: string | null | undefined): Promise<CollectionMetadata> {
  if (!uri) return EMPTY;
  const trimmed = uri.trim();
  if (trimmed.startsWith("ipfs://") && !isResolvableIpfs(trimmed)) return EMPTY;
  const url = ipfsToHttp(trimmed);
  const raw = await fetchPublicJson(url, { timeoutMs: 8_000 });
  return raw === null ? EMPTY : parseCollectionMetadata(raw);
}

/**
 * Read contractURI() from a collection contract — the standard onchain
 * pointer to the collection metadata JSON (square artwork, banner, links)
 * that BaseScan, OpenSea and wallets use. Returns null for collections
 * launched before contract metadata, or when the read fails; callers fall
 * back to the registry metadataURI.
 */
export async function readContractURI(address: string): Promise<string | null> {
  try {
    const { Contract } = await import("ethers");
    const { getBaseProvider } = await import("./rpc");
    const contract = new Contract(address, ["function contractURI() view returns (string)"], getBaseProvider());
    const value = String(await contract.contractURI());
    return value.trim() ? value.trim().slice(0, 2_048) : null;
  } catch {
    return null;
  }
}
