/** Onchain URI handling for token metadata and artwork. */
import { createConcurrencyCap, createKeyedConcurrencyCap } from "../server-guard.ts";

export const IPFS_GATEWAY = "https://gateway.lighthouse.storage/ipfs/";

/** Gateways tried in order when a CID cannot be read from the first one. */
export const IPFS_GATEWAYS = [IPFS_GATEWAY, "https://4everland.io/ipfs/", "https://ipfs.filebase.io/ipfs/"];

/** Hard cap for a metadata JSON body, however it arrives. */
export const MAX_METADATA_BYTES = 512 * 1024;

/**
 * Hard cap on a creator-supplied URL's length. Real metadata/artwork
 * URLs are far shorter; an unbounded URL string is memory/DOM weight
 * in every surface that renders it and a smuggling vector for
 * parser-differential tricks. Applied in parsePublicHttpsUrl, so
 * every https path (fetch, image, href, social card) inherits it.
 */
export const MAX_PUBLIC_URL_CHARS = 2048;

/**
 * Hard cap on an inline data: image URI (characters). Inline raster
 * art is legitimate, but an unbounded data URI in token metadata is
 * megabytes of base64 copied into every card/page that renders the
 * item. 1M chars is ~768 KiB of image -- generous for artwork,
 * bounded for abuse.
 */
export const MAX_DATA_IMAGE_CHARS = 1024 * 1024;

/**
 * True when an ipfs:// URI carries an actual CID path (Qm… or bafy…).
 * Placeholder paths such as ipfs://pluco/originals.json are not content-addressed
 * and no gateway can serve them, so callers skip the request instead of failing.
 */
export function isResolvableIpfs(uri: string): boolean {
  const path = uri.trim().replace(/^ipfs:\/\/(ipfs\/)?/, "");
  return /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,})(\/|$)/.test(path);
}

/** CID path of a resolvable ipfs:// URI ("bafy…/meta.json"), else null. */
export function ipfsPath(uri: string): string | null {
  const trimmed = uri.trim();
  // Same length bound as https URLs: a gateway rewrite must not be a
  // way to smuggle an unbounded URL past MAX_PUBLIC_URL_CHARS.
  if (trimmed.length > MAX_PUBLIC_URL_CHARS) return null;
  if (!trimmed.startsWith("ipfs://") || !isResolvableIpfs(trimmed)) return null;
  const path = trimmed.replace(/^ipfs:\/\/(ipfs\/)?/, "");
  if (/[?#\\]/.test(path)) return null;
  for (const seg of path.split("/")) {
    let d = seg; try { d = decodeURIComponent(seg); } catch { return null; }
    if (!d || d === "." || d === ".." || d.includes("/") || d.includes("\\")) return null;
  }
  return path;
}

/**
 * Every gateway URL for an ipfs:// URI, in fallback order. Empty for
 * non-ipfs or non-resolvable (placeholder) URIs. JSON reads try each in
 * turn (fetchPublicJson); image callers can walk the list on error.
 */
export function ipfsGatewayUrls(uri: string): string[] {
  const path = ipfsPath(uri);
  return path ? IPFS_GATEWAYS.map((gateway) => gateway + path) : [];
}

/**
 * Candidate URLs for a metadata image: all IPFS gateways for ipfs://,
 * otherwise the single safe URL (https or inline raster data), else [].
 * <img> callers should advance to the next candidate on error so one
 * dead gateway does not blank artwork that another gateway can serve.
 */
export function imageUriCandidates(uri: string): string[] {
  const gateways = ipfsGatewayUrls(uri);
  if (gateways.length) return gateways;
  const single = safeImageUri(uri);
  if (!single) return [];
  // Stored artwork is usually already a gateway URL (safeImageUri rewrote
  // ipfs://); a /ipfs/<CID> path on any host can still fall back across
  // the known gateways, original first.
  const parsed = parsePublicHttpsUrl(single);
  const cidPath = parsed
    ? /^\/ipfs\/((?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,})(?:\/.*)?)$/.exec(parsed.pathname)
    : null;
  if (!cidPath) return [single];
  const suffix = cidPath[1] + (parsed?.search ?? "");
  return [single, ...IPFS_GATEWAYS.map((gateway) => gateway + suffix).filter((c) => c !== single)];
}

/**
 * Warning when metadata lives on a mutable host: an https document can be
 * changed or removed by its host after mint, unlike content-addressed
 * ipfs:// or inline data. Null when the URI is immutable or unusable
 * (unusable URIs are rejected elsewhere, not warned about).
 */
export function metadataMutabilityWarning(uri: string | null | undefined): string | null {
  if (!uri) return null;
  const trimmed = uri.trim();
  if (ipfsPath(trimmed) || trimmed.startsWith("data:application/json")) return null;
  const parsed = parsePublicHttpsUrl(trimmed);
  if (!parsed) return null;
  return (
    "This metadata is hosted at " + parsed.hostname +
    ", not content-addressed on IPFS. The host can change or remove it after mint; " +
    "what PLUCO shows would change with it."
  );
}

/** Rewrite ipfs:// URIs to the public gateway; everything else is returned as-is. */
function normalizeUri(uri: string): string {
  const trimmed = uri.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("ipfs://")) { const p = ipfsPath(trimmed); return p ? IPFS_GATEWAY + p : ""; }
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

/** Expand an IPv6 literal to its 8 groups, or null when malformed. */
function ipv6Groups(host: string): number[] | null {
  let h = host.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (!h.includes(":")) return null;
  // Embedded dotted IPv4 tail (::ffff:127.0.0.1) -> two hex groups.
  const dotted = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (dotted) {
    const octets = dotted.slice(1).map(Number);
    if (octets.some((o) => o > 255)) return null;
    h = h.slice(0, dotted.index) +
      ((octets[0] << 8) | octets[1]).toString(16) + ":" +
      ((octets[2] << 8) | octets[3]).toString(16);
  }
  const halves = h.split("::");
  if (halves.length > 2) return null;
  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const groups = part.split(":").map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
    return groups.some((g) => Number.isNaN(g)) ? null : groups;
  };
  const head = parsePart(halves[0]);
  const tail = halves.length === 2 ? parsePart(halves[1]) : [];
  if (head === null || tail === null) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const missing = 8 - head.length - tail.length;
  if (missing < 1) return null;
  return [...head, ...Array(missing).fill(0), ...tail];
}

function embeddedIpv4IsPrivate(hi: number, lo: number): boolean {
  return isPrivateIpv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
}

function isPrivateIpv6(host: string): boolean {
  const g = ipv6Groups(host);
  if (g === null) return true; // malformed literal: reject
  const [a, b, c, d] = g;
  if (g.every((x) => x === 0)) return true; // :: unspecified
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  // IPv4-mapped / compatible (::ffff:a.b.c.d, ::a.b.c.d): judge by the
  // embedded IPv4 address.
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) {
    return embeddedIpv4IsPrivate(g[6], g[7]);
  }
  // NAT64: 64:ff9b::/96 (well-known) and 64:ff9b:1::/48 (local-use)
  // translate to an embedded IPv4 -- including private IPv4 through a
  // translator -- so the whole translation prefix is blocked, not
  // just private embeddings.
  if (a === 0x0064 && b === 0xff9b) return true;
  // 6to4 2002::/16 embeds the IPv4 relay/site address in groups 1-2:
  // block when that embedded IPv4 is private/reserved
  // (2002:7f00:1:: is 127.0.0.1 in a trench coat).
  if (a === 0x2002) return embeddedIpv4IsPrivate(b, c);
  // Teredo 2001:0000::/32 tunnels IPv4 (server in groups 2-3, client
  // obscured in the tail): blocked wholesale.
  if (a === 0x2001 && b === 0x0000) return true;
  void d;
  return (
    (a & 0xfe00) === 0xfc00 || // fc00::/7 unique-local
    (a & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (a & 0xffc0) === 0xfec0 || // fec0::/10 site-local (deprecated)
    (a & 0xff00) === 0xff00 || // ff00::/8 multicast
    (a === 0x0100 && b === 0 && c === 0 && d === 0) || // 100::/64 discard-only
    (a === 0x2001 && b === 0x0db8) || // 2001:db8::/32 documentation
    (a === 0x2001 && (b & 0xfff0) === 0x0010) || // 2001:10::/28 ORCHID
    (a === 0x2001 && (b & 0xfff0) === 0x0020) // 2001:20::/28 ORCHIDv2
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
  const trimmed = value.trim();
  if (trimmed.length > MAX_PUBLIC_URL_CHARS) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.port !== "") return null;
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (host !== url.hostname.toLowerCase() && /\.\./.test(url.hostname)) return null;
  if (!host) return null;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home.arpa")) return null;
  if (host.includes(":")) return isPrivateIpv6(host) ? null : url; // IPv6 literal
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return isPrivateIpv4(host) ? null : url;
  if (!host.includes(".")) return null; // single-label intranet name
  return url;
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
  if (SAFE_IMAGE_DATA.test(normalized)) {
    return normalized.length <= MAX_DATA_IMAGE_CHARS ? normalized : "";
  }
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
 * Candidate fetch URLs for a metadata document: every IPFS gateway for an
 * ipfs:// URI or a gateway URL carrying a CID path, else the single
 * public-https URL. Empty when the URI is not fetchable at all.
 */
export function metadataFetchCandidates(url: string): string[] {
  const gateways = ipfsGatewayUrls(url);
  if (gateways.length) return gateways;
  const parsed = parsePublicHttpsUrl(url);
  if (!parsed) return [];
  const cidPath = /^\/ipfs\/((?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,})(?:\/.*)?)$/.exec(parsed.pathname);
  if (cidPath) {
    const suffix = cidPath[1] + parsed.search;
    const candidates = IPFS_GATEWAYS.map((gateway) => gateway + suffix);
    return [parsed.toString(), ...candidates.filter((c) => c !== parsed.toString())];
  }
  return [parsed.toString()];
}

/** Redirect hops followed for creator-hosted documents; every hop is re-validated. */
export const MAX_PUBLIC_REDIRECTS = 3;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Fetch a public https URL following redirects MANUALLY: at most
 * MAX_PUBLIC_REDIRECTS hops, and every hop (including relative Location
 * values resolved against the current URL) must pass parsePublicHttpsUrl
 * before it is requested. A redirect to http:, a private/reserved host,
 * a credentialed URL or a local name is never followed — the request for
 * that hop is not made at all. No cookies, no referrer. Returns the final
 * response, or null when the URL, any hop, or the hop count is unsafe.
 * (DNS names that resolve privately cannot be detected in the browser;
 * see parsePublicHttpsUrl.)
 */
export async function fetchPublicHttps(
  url: string,
  {
    timeoutMs = 8_000,
    method = "GET",
    headers,
    maxRedirects = MAX_PUBLIC_REDIRECTS,
    signal: callerSignal,
  }: {
    timeoutMs?: number;
    method?: string;
    headers?: Record<string, string>;
    maxRedirects?: number;
    /**
     * Caller cancellation (e.g. a server metadata deadline): aborting
     * it cancels the in-flight fetch and every redirect hop, instead
     * of the caller merely racing a promise that keeps running.
     */
    signal?: AbortSignal;
  } = {}
): Promise<Response | null> {
  let current = parsePublicHttpsUrl(url);
  if (!current) return null;
  if (callerSignal?.aborted) return null;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  // The combined signal stays live past return so it also bounds the
  // caller's body read, exactly as the bare timeout signal did.
  const signal =
    callerSignal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([callerSignal, timeoutSignal])
      : timeoutSignal;
  try {
    for (let hop = 0; ; hop += 1) {
      const response = await fetch(current.toString(), {
        method,
        redirect: "manual",
        signal,
        headers,
        // Creator hosts get no cookies and no referrer: reads must never
        // leak the visitor's session or the page they are viewing.
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
      });
      if (!REDIRECT_STATUSES.has(response.status)) {
        // Defence in depth: if a platform still followed a redirect for
        // us, the final URL must pass the same check.
        if (response.url && !parsePublicHttpsUrl(response.url)) {
          await response.body?.cancel().catch(() => undefined);
          return null;
        }
        return response;
      }
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location || hop >= maxRedirects) return null;
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return null;
      }
      const parsedNext = parsePublicHttpsUrl(next.toString());
      if (!parsedNext) return null;
      current = parsedNext;
    }
  } catch {
    return null;
  }
}

/**
 * Read a response body as bytes with a hard cap enforced while streaming
 * (declared Content-Length is checked first, but never trusted alone).
 * Returns null when the body exceeds maxBytes. The stream is cancelled
 * as soon as the cap is crossed, so a hostile host cannot make the
 * browser buffer an unbounded body.
 */
export async function readResponseBytesCapped(
  response: Response,
  maxBytes: number
): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength > maxBytes ? null : bytes;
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
  return bytes;
}

/**
 * Fetch a public https document as text through fetchPublicHttps (manual,
 * per-hop-validated redirects) with a capped streaming read. Returns the
 * body text, or null for an unsafe URL/hop, a non-2xx status, or a body
 * over maxBytes. Callers that need a specific error distinguish those by
 * validating the URL themselves first.
 */
export async function fetchPublicText(
  url: string,
  {
    timeoutMs = 8_000,
    maxBytes = MAX_METADATA_BYTES,
    signal,
  }: { timeoutMs?: number; maxBytes?: number; signal?: AbortSignal } = {}
): Promise<string | null> {
  // Same per-host + global caps as fetchPublicJson: a text read to a
  // creator host is the same socket load and must not bypass them.
  // Queue-full / aborted-while-queued resolves null (unknown).
  try {
    return await runMetadataFetch(url, signal, () =>
      fetchPublicTextOnce(url, timeoutMs, maxBytes, signal)
    );
  } catch {
    return null;
  }
}

async function fetchPublicTextOnce(
  url: string,
  timeoutMs: number,
  maxBytes: number,
  signal?: AbortSignal
): Promise<string | null> {
  const response = await fetchPublicHttps(url, { timeoutMs, signal });
  if (!response) return null;
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  try {
    const bytes = await readResponseBytesCapped(response, maxBytes);
    return bytes === null ? null : new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

async function fetchPublicJsonOnce(
  url: string,
  timeoutMs: number,
  maxBytes: number,
  signal?: AbortSignal
): Promise<unknown> {
  try {
    const response = await fetchPublicHttps(url, {
      timeoutMs,
      headers: { accept: "application/json" },
      signal,
    });
    if (!response) return null;
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    if (!isJsonContentType(response.headers.get("content-type"))) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const bytes = await readResponseBytesCapped(response, maxBytes);
    if (bytes === null) return null;
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

/**
 * Fetch creator-hosted metadata JSON with the guards a hostile or broken
 * host requires: public-https URL only (redirects followed manually,
 * at most 3 hops, every hop re-validated before it is requested), JSON
 * content-type, a hard body byte cap enforced while
 * streaming, no credentials/referrer, and a timeout. ipfs:// URIs (and
 * gateway URLs) fall back across IPFS_GATEWAYS. Returns the parsed value
 * or null.
 */
/**
 * Global (per-isolate) cap on concurrent creator-host metadata
 * fetches. Per-caller bounded maps do not compose across requests:
 * concurrent SEO collection/item renders would otherwise multiply
 * sockets to arbitrary creator hosts without bound. 16 in flight,
 * FIFO queue beyond that; a queued read whose caller deadline fires
 * never starts, and queue overflow resolves null (unknown metadata),
 * never an unbounded backlog.
 */
export const METADATA_FETCH_CONCURRENCY = 16;
const metadataFetchCap = createConcurrencyCap(METADATA_FETCH_CONCURRENCY, 256);

/**
 * Per-host slice of the global cap: at most this many concurrent
 * fetches to any one creator host, so a single slow/hostile host
 * (or one collection whose every token points at it) cannot hold
 * all 16 global slots and starve every other metadata read.
 */
export const METADATA_FETCH_PER_HOST_CONCURRENCY = 4;
const metadataHostCap = createKeyedConcurrencyCap(
  METADATA_FETCH_PER_HOST_CONCURRENCY,
  64,
  256
);

/**
 * Run one metadata fetch under the per-host cap (outer, so a host's
 * queued work does not occupy global slots) and the global cap
 * (inner). Host is the initial URL's hostname; redirect hops are
 * still re-validated per hop by fetchPublicHttps.
 */
async function runMetadataFetch<T>(
  url: string,
  signal: AbortSignal | undefined,
  fn: () => Promise<T>
): Promise<T> {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = "";
  }
  const runGlobal = () => metadataFetchCap.run(fn, signal);
  return host ? metadataHostCap.run(host, runGlobal, signal) : runGlobal();
}

export async function fetchPublicJson(
  url: string,
  {
    timeoutMs = 8_000,
    maxBytes = MAX_METADATA_BYTES,
    signal,
  }: { timeoutMs?: number; maxBytes?: number; signal?: AbortSignal } = {}
): Promise<unknown> {
  for (const candidate of metadataFetchCandidates(url)) {
    // A caller deadline that already fired must not start another
    // gateway attempt; the whole read is over.
    if (signal?.aborted) return null;
    let raw: unknown;
    try {
      raw = await runMetadataFetch(candidate, signal, () =>
        fetchPublicJsonOnce(candidate, timeoutMs, maxBytes, signal)
      );
    } catch {
      // Queue full or aborted while queued: metadata is unknown for
      // this read; do not pile onto the next gateway either.
      return null;
    }
    if (raw !== null) return raw;
  }
  return null;
}

/**
 * Read a tokenURI's JSON wherever it lives: inline data:application/json
 * (size-capped by resolveUri), ipfs:// via gateway fallback, or public
 * https via fetchPublicJson. Null for anything else. This is the only
 * metadata read path; surfaces must not fetch tokenURIs directly.
 */
export async function fetchMetadataJson(
  uri: string,
  options: { timeoutMs?: number; maxBytes?: number; signal?: AbortSignal } = {}
): Promise<unknown> {
  if (options.signal?.aborted) return null;
  const trimmed = uri.trim();
  if (trimmed.startsWith("ipfs://")) {
    if (!isResolvableIpfs(trimmed)) return null;
    return fetchPublicJson(trimmed, options);
  }
  const url = resolveUri(trimmed);
  if (!url) return null;
  try {
    if (url.startsWith("data:application/json;base64,")) {
      return JSON.parse(atob(url.slice("data:application/json;base64,".length))) as unknown;
    }
    if (url.startsWith("data:application/json,")) {
      return JSON.parse(decodeURIComponent(url.slice("data:application/json,".length))) as unknown;
    }
  } catch {
    return null;
  }
  return fetchPublicJson(url, options);
}

export type TokenMetadata = {
  name: string | null;
  image: string | null;
  traits: { type: string; value: string }[];
};

export const MAX_TOKEN_NAME_CHARS = 200;
export const MAX_TRAITS = 100;
export const MAX_TRAIT_TYPE_CHARS = 100;
export const MAX_TRAIT_VALUE_CHARS = 500;

/**
 * Parse creator token metadata with length/count caps; non-primitive
 * trait values drop. Shared by catalog, owned and collection scans so no
 * surface renders uncapped creator strings.
 */
export function parseTokenMetadata(raw: unknown): TokenMetadata {
  const empty: TokenMetadata = { name: null, image: null, traits: [] };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  const record = raw as Record<string, unknown>;
  const name =
    typeof record.name === "string" && record.name.trim()
      ? record.name.trim().slice(0, MAX_TOKEN_NAME_CHARS)
      : null;
  const image = typeof record.image === "string" ? safeImageUri(record.image) || null : null;
  const attributes = Array.isArray(record.attributes) ? record.attributes.slice(0, MAX_TRAITS) : [];
  const traits: TokenMetadata["traits"] = [];
  for (const attribute of attributes) {
    if (!attribute || typeof attribute !== "object") continue;
    const row = attribute as Record<string, unknown>;
    const type =
      typeof row.trait_type === "string" && row.trait_type.trim()
        ? row.trait_type.trim().slice(0, MAX_TRAIT_TYPE_CHARS)
        : null;
    const value = row.value;
    if (!type || value === undefined || value === null) continue;
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") continue;
    traits.push({ type, value: String(value).slice(0, MAX_TRAIT_VALUE_CHARS) });
  }
  return { name, image, traits };
}
