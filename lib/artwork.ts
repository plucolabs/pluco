export const ARTWORK_BUCKET = "pluco-artwork";
export const MAX_ARTWORK_BYTES = 10 * 1024 * 1024;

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
  attributes: ArtworkTrait[];
};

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
  coverImage?: string | null;
  bannerImage?: string | null;
  website?: string;
  twitter?: string;
  discord?: string;
};

export type CollectionProfileMetadata = {
  name: string;
  description: string;
  coverImage?: string;
  bannerImage?: string;
  website?: string;
  twitter?: string;
  discord?: string;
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
  if (input.coverImage) profile.coverImage = profileUrl(input.coverImage, "Logo image");
  if (input.bannerImage) profile.bannerImage = profileUrl(input.bannerImage, "Banner image");
  const website = profileUrl(input.website, "Website");
  if (website) profile.website = website;
  if (twitter) profile.twitter = twitter;
  const discord = profileUrl(input.discord, "Discord");
  if (discord) profile.discord = discord;
  return profile;
}

export function validateArtworkFile(file: { type: string; size: number }): string | null {
  if (!IMAGE_TYPES[file.type]) return "Choose a PNG, JPEG, WebP or GIF image.";
  if (file.size <= 0) return "The selected image is empty.";
  if (file.size > MAX_ARTWORK_BYTES) return "The image must be 10 MB or smaller.";
  return null;
}

export function artworkExtension(mimeType: string): string | null {
  return IMAGE_TYPES[mimeType] ?? null;
}

export function buildArtworkMetadata(
  name: string,
  description: string,
  image: string,
  traits: ArtworkTrait[] = []
): ArtworkMetadata {
  const title = name.trim();
  if (!title) throw new Error("Enter a title for the piece.");
  if (title.length > 100) throw new Error("The title must be 100 characters or fewer.");
  if (description.length > 1000) throw new Error("The description must be 1,000 characters or fewer.");
  if (!/^https:\/\//i.test(image)) throw new Error("The uploaded artwork URL is invalid.");
  return { name: title, description: description.trim(), image, attributes: traits.slice(0, 32) };
}
