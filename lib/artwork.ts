export const ARTWORK_BUCKET = "pluco-artwork";
export const MAX_ARTWORK_BYTES = 10 * 1024 * 1024;

/**
 * Per-account upload quota (client-enforced before upload; the matching
 * server-side limits live in
 * supabase/migrations/20261231000100_upload_quota_moderation.sql, which
 * must be applied in Supabase for enforcement a direct Storage API
 * caller cannot bypass). Counts every object in the account folder
 * (artwork, metadata JSON, profile images/JSON).
 */
export const UPLOAD_QUOTA = {
  maxObjects: 500,
  maxTotalBytes: 250 * 1024 * 1024,
  maxObjectsPerDay: 60,
  maxBytesPerDay: 100 * 1024 * 1024,
} as const;

export type ExistingUpload = { size: number; createdAt: number | null };

/** Null when the incoming objects fit the quota, else the blocking reason. */
export function evaluateUploadQuota(
  existing: readonly ExistingUpload[],
  incoming: { count: number; bytes: number },
  now = Date.now(),
): string | null {
  const totalBytes = existing.reduce((sum, row) => sum + Math.max(0, row.size || 0), 0);
  const dayAgo = now - 24 * 60 * 60 * 1000;
  const recent = existing.filter((row) => row.createdAt !== null && row.createdAt >= dayAgo);
  const recentBytes = recent.reduce((sum, row) => sum + Math.max(0, row.size || 0), 0);
  if (existing.length + incoming.count > UPLOAD_QUOTA.maxObjects) {
    return "Upload quota reached: this account already stores " + existing.length +
      " files (limit " + UPLOAD_QUOTA.maxObjects + "). Delete unused uploads before adding more.";
  }
  if (totalBytes + incoming.bytes > UPLOAD_QUOTA.maxTotalBytes) {
    return "Upload quota reached: this account already stores " +
      Math.round(totalBytes / (1024 * 1024)) + " MB (limit " +
      Math.round(UPLOAD_QUOTA.maxTotalBytes / (1024 * 1024)) + " MB). Delete unused uploads before adding more.";
  }
  if (recent.length + incoming.count > UPLOAD_QUOTA.maxObjectsPerDay) {
    return "Daily upload limit reached (" + UPLOAD_QUOTA.maxObjectsPerDay +
      " files per 24 hours). Try again later.";
  }
  if (recentBytes + incoming.bytes > UPLOAD_QUOTA.maxBytesPerDay) {
    return "Daily upload limit reached (" +
      Math.round(UPLOAD_QUOTA.maxBytesPerDay / (1024 * 1024)) + " MB per 24 hours). Try again later.";
  }
  return null;
}

/**
 * Moderation sniff: executables and script-bearing markup are blocked
 * by magic bytes / leading content whatever the declared MIME type is.
 * Returns a short reason, or null when nothing blocked is detected in
 * the sampled header. This is a client-side gate, not malware scanning.
 */
export function blockedUploadContentReason(header: Uint8Array): string | null {
  const starts = (bytes: number[]) => bytes.every((b, i) => header[i] === b);
  if (starts([0x4d, 0x5a])) return "a Windows executable (MZ header)";
  if (starts([0x7f, 0x45, 0x4c, 0x46])) return "a Linux executable (ELF header)";
  if (starts([0xfe, 0xed, 0xfa, 0xce]) || starts([0xfe, 0xed, 0xfa, 0xcf]) ||
      starts([0xce, 0xfa, 0xed, 0xfe]) || starts([0xcf, 0xfa, 0xed, 0xfe]) ||
      starts([0xca, 0xfe, 0xba, 0xbe])) return "a macOS/Java executable (Mach-O/class header)";
  if (starts([0x23, 0x21])) return "a script (shebang header)";
  if (starts([0x50, 0x4b, 0x03, 0x04])) return "an archive (ZIP header), not an image";
  // Markup: decode the sample leniently and look for SVG/HTML/script.
  const text = new TextDecoder("utf-8", { fatal: false }).decode(header).toLowerCase();
  const trimmed = text.replace(/^\uFEFF/, "").trimStart();
  if (trimmed.startsWith("<")) {
    if (/<svg[\s>]/.test(trimmed)) {
      return /<script|on\w+\s*=|javascript:/.test(trimmed)
        ? "an SVG containing script or event handlers"
        : "an SVG image (SVG uploads are not accepted)";
    }
    if (/<script|<!doctype\s+html|<html[\s>]|<body[\s>]|<iframe|<object|<embed/.test(trimmed)) {
      return "HTML/script markup, not an image";
    }
    return "markup/text, not an image";
  }
  // Polyglot guard: script markup embedded right after an image header.
  if (/<script[\s>]|<svg[\s>]/.test(text)) return "embedded script/SVG markup inside the file";
  return null;
}

const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export type ArtworkTrait = { trait_type: string; value: string };

export type ArtworkMetadata = {
  name: string;
  description: string;
  image: string;
  /** Standard ERC-721/OpenSea field: where the token lives on PLUCO. */
  external_url?: string;
  attributes: ArtworkTrait[];
};

/** Canonical public origin (single source: lib/seo), re-exported for
 *  standard external_link/external_url builders. */
export { SITE_ORIGIN } from "./seo.ts";
import { SITE_ORIGIN } from "./seo.ts";

/** Public PLUCO page for a collection contract, for standard metadata links. */
export function collectionPageUrl(address: string): string {
  return SITE_ORIGIN + "/collections/" + address + "/";
}

/**
 * Center-crop rectangle that turns any image into a square (1:1) without
 * distorting it. Pure so the crop rule is unit-testable; the picker applies
 * it on a canvas before upload.
 */
export function squareCropRect(width: number, height: number): { x: number; y: number; size: number } {
  const size = Math.min(width, height);
  return { x: Math.floor((width - size) / 2), y: Math.floor((height - size) / 2), size };
}

export function isSquareDimensions(width: number, height: number): boolean {
  return width > 0 && width === height;
}

export type ParsedTraits = { traits: ArtworkTrait[]; warnings: string[] };

/**
 * Parse "Type: Value" lines into ERC-721 traits, reporting every line that
 * would be dropped so the UI can surface it instead of silently losing data.
 */
export function parseTraitsWithWarnings(input: string): ParsedTraits {
  const traits: ArtworkTrait[] = [];
  const warnings: string[] = [];
  const lines = input.split("\n");
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim()) continue;
    const label = "Trait line " + (index + 1) + " (\u201c" + line.trim().slice(0, 60) + "\u201d)";
    const separator = line.indexOf(":");
    if (separator <= 0) {
      warnings.push(label + " has no \u201cType: Value\u201d colon and will be dropped.");
      continue;
    }
    const type = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (!type || !value) {
      warnings.push(label + " needs both a type and a value and will be dropped.");
      continue;
    }
    if (type.length > 64) {
      warnings.push(label + " has a type over 64 characters and will be dropped.");
      continue;
    }
    if (value.length > 128) {
      warnings.push(label + " has a value over 128 characters and will be dropped.");
      continue;
    }
    if (traits.some((trait) => trait.trait_type.toLowerCase() === type.toLowerCase())) {
      warnings.push(label + " duplicates the \u201c" + type + "\u201d trait type; only the first is kept.");
      continue;
    }
    if (traits.length >= 32) {
      warnings.push(label + " exceeds the 32-trait limit and will be dropped.");
      continue;
    }
    traits.push({ trait_type: type, value });
  }
  return { traits, warnings };
}

/** Parse "Type: Value" lines from the create-item form into ERC-721 traits. */
export function parseTraits(input: string): ArtworkTrait[] {
  return parseTraitsWithWarnings(input).traits;
}

export type CollectionProfileInput = {
  name: string;
  description?: string;
  /** Square (1:1) collection artwork: the collection icon everywhere. */
  coverImage?: string | null;
  bannerImage?: string | null;
  website?: string;
  twitter?: string;
  discord?: string;
  instagram?: string;
  telegram?: string;
  /** Standard contract-level link; defaults to the website when omitted. */
  externalLink?: string;
};

/**
 * Contract-level collection metadata (the OpenSea `contractURI` schema),
 * also registered as the registry metadataURI so one JSON serves BaseScan,
 * OpenSea, wallets and the PLUCO site. `image` is the square (1:1)
 * collection artwork, separate from the wide `banner_image` and from every
 * token's own artwork. coverImage/bannerImage are kept for backwards
 * compatibility with earlier PLUCO readers.
 */
export type CollectionProfileMetadata = {
  name: string;
  description: string;
  image?: string;
  banner_image?: string;
  external_link?: string;
  coverImage?: string;
  bannerImage?: string;
  website?: string;
  twitter?: string;
  discord?: string;
  instagram?: string;
  telegram?: string;
};

function profileUrl(value: string | undefined, label: string): string | undefined {
  const text = (value ?? "").trim();
  if (!text) return undefined;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error(label + " must be a full https:// URL.");
  }
  if (url.protocol !== "https:") throw new Error(label + " must be a full https:// URL.");
  return url.toString();
}

/** Collection profile JSON registered as the registry metadataURI. */
export function buildCollectionProfile(input: CollectionProfileInput): CollectionProfileMetadata {
  const name = input.name.trim();
  if (!name) throw new Error("Enter a collection name.");
  if (name.length > 100) throw new Error("The collection name must be 100 characters or fewer.");
  const description = (input.description ?? "").trim();
  if (description.length > 2000) throw new Error("The description must be 2,000 characters or fewer.");
  const twitter = (input.twitter ?? "").trim().replace(/^@/, "");
  if (twitter && !/^[A-Za-z0-9_]{1,15}$/.test(twitter) && !/^https:\/\/(www\.)?(x|twitter)\.com\//i.test(twitter)) {
    throw new Error("Enter an X handle (without @) or a full https://x.com/ URL.");
  }
  const profile: CollectionProfileMetadata = { name, description };
  if (input.coverImage) {
    profile.coverImage = profileUrl(input.coverImage, "Collection artwork");
    profile.image = profile.coverImage;
  }
  if (input.bannerImage) {
    profile.bannerImage = profileUrl(input.bannerImage, "Banner image");
    profile.banner_image = profile.bannerImage;
  }
  const website = profileUrl(input.website, "Website");
  if (website) profile.website = website;
  const externalLink = profileUrl(input.externalLink, "External link") ?? website;
  if (externalLink) profile.external_link = externalLink;
  if (twitter) profile.twitter = twitter;
  const discord = profileUrl(input.discord, "Discord");
  if (discord) profile.discord = discord;
  // Social links are host-allowlisted at publish time too, so a profile
  // can never point an "Instagram" button at a lookalike host.
  const instagram = (input.instagram ?? "").trim().replace(/^@/, "");
  if (instagram) {
    if (/^[A-Za-z0-9._]{1,30}$/.test(instagram) && !instagram.startsWith(".") && !instagram.endsWith(".")) {
      profile.instagram = "https://www.instagram.com/" + instagram + "/";
    } else {
      const url = profileUrl(instagram, "Instagram");
      if (!url || !["instagram.com", "www.instagram.com"].includes(new URL(url).hostname.toLowerCase()))
        throw new Error("Enter an Instagram handle or a full https://www.instagram.com/ URL.");
      profile.instagram = url;
    }
  }
  const telegram = (input.telegram ?? "").trim().replace(/^@/, "");
  if (telegram) {
    if (/^[A-Za-z0-9_]{5,32}$/.test(telegram)) {
      profile.telegram = "https://t.me/" + telegram;
    } else {
      const url = profileUrl(telegram, "Telegram");
      if (!url || !["t.me", "telegram.me", "www.telegram.me"].includes(new URL(url).hostname.toLowerCase()))
        throw new Error("Enter a Telegram handle or a full https://t.me/ URL.");
      profile.telegram = url;
    }
  }
  return profile;
}

/**
 * Sniff an image type from its magic bytes (first 12+ bytes), or null
 * when the header matches none of PNG/JPEG/WebP/GIF. The declared MIME
 * type is attacker-controlled; the header is what storage and other
 * marketplaces will actually serve.
 */
export function sniffArtworkImageType(header: Uint8Array): string | null {
  const startsWith = (bytes: number[], offset = 0) =>
    bytes.every((byte, index) => header[offset + index] === byte);
  if (header.length >= 8 && startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (header.length >= 3 && startsWith([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (header.length >= 6 && startsWith([0x47, 0x49, 0x46, 0x38]) && (header[4] === 0x37 || header[4] === 0x39) && header[5] === 0x61) return "image/gif";
  if (header.length >= 12 && startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

export function validateArtworkFile(
  file: { type: string; size: number },
  header?: Uint8Array | null,
): string | null {
  if (!IMAGE_TYPES[file.type]) return "Choose a PNG, JPEG, WebP or GIF image.";
  if (file.size <= 0) return "The selected image is empty.";
  if (file.size > MAX_ARTWORK_BYTES) return "The image must be 10 MB or smaller.";
  if (header !== undefined && header !== null) {
    const blocked = blockedUploadContentReason(header);
    if (blocked) {
      return "This file was blocked by upload moderation: its contents look like " + blocked +
        ". Choose a real PNG, JPEG, WebP or GIF image.";
    }
    const sniffed = sniffArtworkImageType(header);
    if (sniffed !== file.type) {
      return "The selected file's contents do not match its declared image type, so it was not uploaded. Choose a real PNG, JPEG, WebP or GIF image.";
    }
  }
  return null;
}

/**
 * validateArtworkFile plus a magic-byte check of the actual file
 * header, read client-side before upload. This stops a renamed
 * non-image (or a different image type than declared) from reaching
 * public storage under an image MIME type; it is a client-side check,
 * not a substitute for server-side content verification (see
 * SECURITY.md, upload-abuse residual).
 */
export async function validateArtworkFileContents(
  file: { type: string; size: number; slice: (start: number, end: number) => { arrayBuffer: () => Promise<ArrayBuffer> } },
): Promise<string | null> {
  const basic = validateArtworkFile(file);
  if (basic) return basic;
  let header: Uint8Array;
  try {
    header = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
  } catch {
    return "The selected image could not be read. Choose it again.";
  }
  return validateArtworkFile(file, header);
}

export function artworkExtension(mimeType: string): string | null {
  return IMAGE_TYPES[mimeType] ?? null;
}

export function buildArtworkMetadata(
  name: string,
  description: string,
  image: string,
  traits: ArtworkTrait[] = [],
  externalUrl?: string
): ArtworkMetadata {
  const title = name.trim();
  if (!title) throw new Error("Enter a title for the piece.");
  if (title.length > 100) throw new Error("The title must be 100 characters or fewer.");
  if (description.length > 1000) throw new Error("The description must be 1,000 characters or fewer.");
  if (!/^https:\/\//i.test(image)) throw new Error("The uploaded artwork URL is invalid.");
  const metadata: ArtworkMetadata = {
    name: title,
    description: description.trim(),
    image,
    attributes: traits.slice(0, 32),
  };
  const external = profileUrl(externalUrl, "External URL");
  if (external) metadata.external_url = external;
  return metadata;
}
