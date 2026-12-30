/**
 * Creator-supplied token metadata verification (mint / artwork upload).
 *
 * All URL rules come from lib/market/uri — the same public-https / IPFS
 * checks every read path uses — so this verifier can never be weaker
 * than the renderer: private/reserved hosts, http:, embedded
 * credentials and placeholder ipfs:// paths are rejected here too.
 * Fetches go through fetchPublicJson / fetchPublicHttps (byte cap, JSON
 * content-type, manual per-hop-validated redirects capped at 3, IPFS
 * gateway fallback, no credentials/referrer).
 */

import {
  fetchPublicHttps,
  fetchPublicJson,
  imageUriCandidates,
  ipfsGatewayUrls,
  parsePublicHttpsUrl,
} from "./market/uri.ts";

export type PublicTokenMetadata = {
  name: string;
  description?: string;
  image: string;
  attributes?: unknown[];
};

/**
 * Resolve a creator metadata/image URI to a fetchable public URL, or
 * throw. ipfs:// must carry a real CID and resolves to the first
 * gateway; https must be a public host (see parsePublicHttpsUrl).
 */
export function resolvePublicTokenUrl(value: string): string {
  const uri = value.trim();
  if (uri.startsWith("ipfs://")) {
    const gateways = ipfsGatewayUrls(uri);
    if (!gateways.length) {
      throw new Error("The IPFS URI is invalid: it must carry a real content ID (CID).");
    }
    return gateways[0];
  }
  const parsed = parsePublicHttpsUrl(uri);
  if (!parsed) {
    throw new Error("Metadata and image URLs must be publicly accessible HTTPS or IPFS URLs.");
  }
  return parsed.toString();
}

export function parsePublicTokenMetadata(value: unknown): PublicTokenMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The metadata URL did not return a JSON object.");
  }
  const record = value as Record<string, unknown>;
  if (typeof record.name !== "string" || !record.name.trim()) {
    throw new Error("The metadata JSON must contain a non-empty name.");
  }
  if (typeof record.image !== "string" || !record.image.trim()) {
    throw new Error("The metadata JSON must contain a public image URL.");
  }
  if (record.description !== undefined && typeof record.description !== "string") {
    throw new Error("The metadata description must be text.");
  }
  if (record.attributes !== undefined && !Array.isArray(record.attributes)) {
    throw new Error("The metadata attributes must be an array.");
  }
  resolvePublicTokenUrl(record.image);
  return {
    name: record.name.trim(),
    ...(typeof record.description === "string" ? { description: record.description } : {}),
    image: record.image.trim(),
    ...(Array.isArray(record.attributes) ? { attributes: record.attributes } : {}),
  };
}

/** True when one candidate image URL serves an image over public https. */
async function imageReachable(url: string): Promise<boolean> {
  try {
    // Manual redirects (max 3 hops), every hop re-validated as public
    // https before it is requested; a redirect to a private/http target
    // is never followed.
    const response = await fetchPublicHttps(url, { timeoutMs: 15_000 });
    if (!response) return false;
    const ok =
      response.ok &&
      (response.headers.get("content-type")?.toLowerCase() ?? "").startsWith("image/");
    await response.body?.cancel().catch(() => undefined);
    return ok;
  } catch {
    return false;
  }
}

export async function verifyPublicTokenMetadata(uri: string): Promise<PublicTokenMetadata> {
  // Validate the URI itself first so the error names the real problem;
  // fetchPublicJson then applies the capped, gateway-falling-back read.
  resolvePublicTokenUrl(uri);
  const raw = await fetchPublicJson(uri.trim(), { timeoutMs: 15_000 });
  if (raw === null) {
    throw new Error(
      "The metadata URL could not be read as public JSON. Check that it is reachable, returns JSON, and is not oversized, then try again."
    );
  }
  const metadata = parsePublicTokenMetadata(raw);

  // Image must actually serve an image; IPFS images try every gateway.
  const candidates = imageUriCandidates(metadata.image);
  let reachable = false;
  for (const candidate of candidates) {
    if (await imageReachable(candidate)) {
      reachable = true;
      break;
    }
  }
  if (!reachable) {
    throw new Error("The artwork image URL did not return a reachable image.");
  }
  return metadata;
}
