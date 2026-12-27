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

/** Parse "Type: Value" lines from the create-item form into ERC-721 traits. */
export function parseTraits(input: string): ArtworkTrait[] {
  const traits: ArtworkTrait[] = [];
  for (const line of input.split("\n")) {
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    const type = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (!type || !value || type.length > 64 || value.length > 128) continue;
    if (traits.some((trait) => trait.trait_type.toLowerCase() === type.toLowerCase())) continue;
    traits.push({ trait_type: type, value });
    if (traits.length >= 32) break;
  }
  return traits;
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
