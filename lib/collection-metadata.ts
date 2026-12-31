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
  instagram: string | null;
  telegram: string | null;
};

import { fetchPublicJson, isResolvableIpfs, metadataFetchCandidates, parsePublicHttpsUrl, safeImageUri } from "./market/uri.ts";

const EMPTY: CollectionMetadata = {
  name: null,
  description: null,
  coverImage: null,
  bannerImage: null,
  website: null,
  twitter: null,
  discord: null,
  instagram: null,
  telegram: null,
};

export const MAX_COLLECTION_NAME_CHARS = 200;
export const MAX_COLLECTION_DESCRIPTION_CHARS = 2_000;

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

/** Instagram profile: https URL on an Instagram host, or a bare @handle. */
function asInstagram(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  const handle = text.replace(/^@/, "");
  if (/^[A-Za-z0-9._]{1,30}$/.test(handle) && !handle.startsWith(".") && !handle.endsWith("."))
    return "https://www.instagram.com/" + handle + "/";
  return asHttpsUrl(text, ["instagram.com", "www.instagram.com"]);
}

/** Telegram channel/group: https URL on a Telegram host, or a bare @handle. */
function asTelegram(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  const handle = text.replace(/^@/, "");
  if (/^[A-Za-z0-9_]{5,32}$/.test(handle)) return "https://t.me/" + handle;
  return asHttpsUrl(text, ["t.me", "telegram.me", "www.telegram.me"]);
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
    instagram: asInstagram(data.instagram),
    telegram: asTelegram(data.telegram),
  };
}

/** True when a metadata read produced nothing usable at all. */
export function isEmptyCollectionMetadata(meta: CollectionMetadata): boolean {
  return Object.values(meta).every((value) => value === null);
}

async function readCollectionMetadataOnce(
  uri: string,
  signal?: AbortSignal
): Promise<CollectionMetadata> {
  const trimmed = uri.trim();
  if (signal?.aborted) return EMPTY;
  if (trimmed.startsWith("ipfs://") && !isResolvableIpfs(trimmed)) return EMPTY;
  // fetchPublicJson applies gateway fallback for ipfs:// and gateway URLs.
  const raw = await fetchPublicJson(trimmed, { timeoutMs: 8_000, signal });
  return raw === null ? EMPTY : parseCollectionMetadata(raw);
}

/**
 * Read collection metadata, falling back to the registry metadataURI
 * when the primary (contractURI) document is empty, unparseable or
 * unreachable. Callers that prefer contractURI must pass the registry
 * URI as `fallbackUri`; without it a dead contractURI blanks the
 * collection even though the registry copy is fine.
 */
export async function readCollectionMetadata(
  uri: string | null | undefined,
  fallbackUri?: string | null,
  options: { signal?: AbortSignal } = {}
): Promise<CollectionMetadata> {
  const { signal } = options;
  const primary = uri?.trim() ? await readCollectionMetadataOnce(uri, signal) : EMPTY;
  if (!isEmptyCollectionMetadata(primary)) return primary;
  // Deadline fired: do not start the fallback fetch either.
  if (signal?.aborted) return primary;
  const fallback = fallbackUri?.trim();
  if (!fallback || fallback === uri?.trim()) return primary;
  const secondary = await readCollectionMetadataOnce(fallback, signal);
  return isEmptyCollectionMetadata(secondary) ? primary : secondary;
}

/** Longest contractURI accepted; longer values are rejected, never truncated. */
export const MAX_CONTRACT_URI_CHARS = 2_048;

/**
 * Validate a contractURI() value: non-empty, within the length cap, and
 * a fetchable public https / resolvable ipfs URI. Returns the trimmed
 * URI or null — an over-long URI is rejected outright instead of being
 * silently truncated into a broken address.
 */
export function validContractUri(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || trimmed.length > MAX_CONTRACT_URI_CHARS) return null;
  return metadataFetchCandidates(trimmed).length ? trimmed : null;
}

/**
 * Read contractURI() from a collection contract — the standard onchain
 * pointer to the collection metadata JSON (square artwork, banner, links)
 * that BaseScan, OpenSea and wallets use. Returns null for collections
 * launched before contract metadata, or when the read fails; callers fall
 * back to the registry metadataURI.
 */
export async function readContractURI(
  address: string,
  signal?: AbortSignal
): Promise<string | null> {
  // Ethers view calls take no AbortSignal; the signal is honoured
  // before the call and the caller's deadline race bounds the wait.
  if (signal?.aborted) return null;
  try {
    const { Contract } = await import("ethers");
    const { getBaseProvider } = await import("./rpc");
    const contract = new Contract(address, ["function contractURI() view returns (string)"], getBaseProvider());
    const value = String(await contract.contractURI());
    // Empty, over-long or unparseable contractURIs return null so callers
    // fall back to the registry metadataURI instead of fetching junk.
    return validContractUri(value);
  } catch {
    return null;
  }
}
