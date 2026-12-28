/** On-chain URI handling for token metadata and artwork. No dependencies. */

export const IPFS_GATEWAY = "https://gateway.lighthouse.storage/ipfs/";

/** Gateways tried in order when a CID cannot be read from the first one. */
export const IPFS_GATEWAYS = [IPFS_GATEWAY, "https://4everland.io/ipfs/", "https://ipfs.filebase.io/ipfs/"];

/** Hard cap for a metadata JSON body, however it arrives. */
export const MAX_METADATA_BYTES = 512 * 1024;

/**
 * True when an ipfs:// URI carries an actual CID path (Qm… or bafy…).
 * Placeholder paths such as ipfs://pluco/originals.json are not content-addressed
 * and no gateway can serve them, so callers skip the request instead of failing.
 */
export function isResolvableIpfs(uri: string): boolean {
  const path = uri.trim().replace(/^ipfs:\/\/(ipfs\/)?/, "");
  return /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,})(\/|$)/.test(path);
}

/** Rewrite ipfs:// URIs to the public gateway; everything else is returned as-is. */
function normalizeUri(uri: string): string {
  const trimmed = uri.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("ipfs://ipfs/")) return IPFS_GATEWAY + trimmed.slice(12);
  if (trimmed.startsWith("ipfs://")) return IPFS_GATEWAY + trimmed.slice(7);
  return trimmed;
}

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p))) return false;
  const [a, b, c] = parts.map(Number);
  if (parts.some((p) => Number(p) > 255)) return true; // malformed literal: reject
  return (
    a === 0 || // "this host" / unspecified block
    a === 10 || // private
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT shared address space
    (a === 169 && b === 254) || // link-local (incl. cloud metadata)
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 0 && (c === 0 || c === 2)) || // IETF special / TEST-NET-1
    (a === 192 && b === 88 && c === 99) || // 6to4 relay anycast (deprecated)
    (a === 192 && b === 168) || // private
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    a >= 224 // multicast + reserved + broadcast
  );
}

function isPrivateIpv6(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (!h.includes(":")) return false;
  if (h === "::" || h === "::1") return true;
  // IPv4-mapped / compatible forms: judge by the embedded IPv4 address,
  // in dotted (::ffff:127.0.0.1) or hex (::ffff:7f00:1) spelling.
  const mapped = /^::(?:ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(h);
  if (mapped) return isPrivateIpv4(mapped[1]);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isPrivateIpv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  const first = h.startsWith("::") ? 0 : parseInt(h.split(":")[0] || "0", 16);
  return (
    (first & 0xfe00) === 0xfc00 || // fc00::/7 unique-local
    (first & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (first & 0xff00) === 0xff00 || // ff00::/8 multicast
    h.startsWith("2001:db8:") || h === "2001:db8::" || // documentation
    h.startsWith("2001:10:") || // ORCHID (deprecated)
    h.startsWith("64:ff9b:1:") // local-use NAT64
  );
}

/**
 * Parse a creator-supplied URL and accept it only when it is a public
 * https URL: https scheme (never http), no embedded credentials, and a
 * host that is not localhost, a single-label/internal name, or a
 * private/reserved IP literal. Returns the parsed URL or null.
 * (DNS names that resolve privately cannot be detected in the browser;
 * this stops the literal-address and local-name forms.)
 */
export function parsePublicHttpsUrl(value: string | null | undefined): URL | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return null;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home.arpa")) return null;
  if (host.includes(":")) return isPrivateIpv6(host) ? null : url; // IPv6 literal
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return isPrivateIpv4(host) ? null : url;
  if (!host.includes(".")) return null; // single-label intranet name
  return url;
}

export function isPublicHttpsUrl(value: string | null | undefined): boolean {
  return parsePublicHttpsUrl(value) !== null;
}

/**
 * Resolve a tokenURI to something fetchable: a public https URL (after
 * gateway rewrite) or a size-capped inline data:application/json URI.
 * http://, private/reserved hosts, javascript: and arbitrary data: types
 * are dropped.
 */
export function resolveUri(uri: string): string {
  const normalized = normalizeUri(uri);
  if (!normalized) return "";
  if (normalized.startsWith("data:application/json;base64,") || normalized.startsWith("data:application/json,")) {
    return normalized.length <= MAX_METADATA_BYTES ? normalized : "";
  }
  const parsed = parsePublicHttpsUrl(normalized);
  return parsed ? parsed.toString() : "";
}

const SAFE_IMAGE_DATA = /^data:image\/(png|jpeg|gif|webp|avif)[;,]/i;

/**
 * Resolve a metadata image URI for use in an <img>. Only public https
 * (parsed, not prefix-matched), ipfs and inline raster image data URIs
 * are allowed; http:, script-bearing or unknown schemes return "" so the
 * UI falls back to its generated tile.
 */
export function safeImageUri(uri: string): string {
  const normalized = normalizeUri(uri);
  if (!normalized) return "";
  if (SAFE_IMAGE_DATA.test(normalized)) return normalized;
  const parsed = parsePublicHttpsUrl(normalized);
  return parsed ? parsed.toString() : "";
}

/**
 * Href for a metadata link rendered as an <a>. Only public https:// and
 * ipfs:// (rewritten to the gateway) are allowed; http:, javascript:,
 * data: and every other scheme return "" so the link is not rendered.
 */
export function safeMetadataHref(uri: string): string {
  const trimmed = uri.trim();
  if (trimmed.startsWith("ipfs://")) {
    const parsed = parsePublicHttpsUrl(normalizeUri(trimmed));
    return parsed ? parsed.toString() : "";
  }
  const parsed = parsePublicHttpsUrl(trimmed);
  return parsed ? parsed.toString() : "";
}

const JSON_CONTENT_TYPES = [
  "application/json",
  "text/json",
  "text/plain", // some IPFS gateways / static hosts label JSON this way
  "application/octet-stream", // ditto; the body is still parsed as JSON
];

function isJsonContentType(header: string | null): boolean {
  if (!header) return false;
  const type = header.split(";")[0].trim().toLowerCase();
  return JSON_CONTENT_TYPES.includes(type) || /^application\/[a-z0-9.+-]+\+json$/.test(type);
}

/**
 * Fetch creator-hosted metadata JSON with the guards a hostile or broken
 * host requires: public-https URL only (re-checked on the final URL after
 * redirects), JSON content-type, a hard body byte cap enforced while
 * streaming, and a timeout. Returns the parsed value or null.
 */
export async function fetchPublicJson(
  url: string,
  { timeoutMs = 8_000, maxBytes = MAX_METADATA_BYTES }: { timeoutMs?: number; maxBytes?: number } = {}
): Promise<unknown> {
  const parsed = parsePublicHttpsUrl(url);
  if (!parsed) return null;
  try {
    const response = await fetch(parsed.toString(), {
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: "application/json" },
    });
    if (!response.ok) return null;
    // A redirect may land anywhere; the final URL must pass the same check.
    if (!parsePublicHttpsUrl(response.url)) return null;
    if (!isJsonContentType(response.headers.get("content-type"))) return null;
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) return null;
    if (!response.body) {
      const text = await response.text();
      if (text.length > maxBytes) return null;
      return JSON.parse(text) as unknown;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
}
