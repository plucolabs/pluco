import type { SupabaseClient } from "@supabase/supabase-js";
import {
  artworkExtension,
  ARTWORK_BUCKET,
  buildArtworkMetadata,
  buildCollectionProfile,
  evaluateUploadQuota,
  validateArtworkFileContents,
  type ExistingUpload,
  type CollectionProfileInput,
} from "./artwork";
import { verifyPublicTokenMetadata } from "./metadata-validation";

/**
 * Cache lifetime for uploaded artwork/metadata: one hour, not a year.
 * Object names are unique per upload, but a moderation takedown or a
 * replaced object must stop being served from browser/CDN caches
 * promptly -- a year-long cache-control would keep blocked content
 * alive in caches long after the object is deleted.
 */
export const ARTWORK_CACHE_CONTROL_SECONDS = "3600";

/**
 * Read the account folder and enforce the per-account upload quota
 * before anything is written. Fails closed: if existing usage cannot
 * be read, the upload does not proceed (server-side enforcement is in
 * supabase/migrations/20261231000100_upload_quota_moderation.sql).
 */
async function assertUploadQuota(
  supabase: SupabaseClient,
  userId: string,
  incoming: { count: number; bytes: number },
): Promise<void> {
  const storage = supabase.storage.from(ARTWORK_BUCKET);
  const existing: ExistingUpload[] = [];
  const pageSize = 1000;
  for (let offset = 0; offset < 10000; offset += pageSize) {
    const { data, error } = await storage.list(userId, { limit: pageSize, offset });
    if (error) {
      throw new Error("Could not verify your upload quota, so nothing was uploaded: " + error.message);
    }
    for (const row of data ?? []) {
      if (!row || row.id === null) continue; // folder placeholder rows
      const meta = (row as { metadata?: { size?: unknown } | null }).metadata;
      const size = typeof meta?.size === "number" && Number.isFinite(meta.size) ? meta.size : 0;
      const created = row.created_at ? Date.parse(row.created_at) : NaN;
      existing.push({ size, createdAt: Number.isFinite(created) ? created : null });
    }
    if (!data || data.length < pageSize) break;
  }
  const problem = evaluateUploadQuota(existing, incoming);
  if (problem) throw new Error(problem);
}

export async function uploadArtworkAndMetadata(
  supabase: SupabaseClient,
  userId: string,
  file: File,
  name: string,
  description: string,
  traits: { trait_type: string; value: string }[] = [],
  externalUrl?: string,
): Promise<string> {
  const validation = await validateArtworkFileContents(file);
  if (validation) throw new Error(validation);
  if (!userId || userId.includes("/")) throw new Error("Your PLUCO account session is invalid.");

  const extension = artworkExtension(file.type);
  if (!extension) throw new Error("Unsupported artwork format.");
  await assertUploadQuota(supabase, userId, { count: 2, bytes: file.size + 16 * 1024 });
  const id = crypto.randomUUID();
  const imagePath = userId + "/" + id + "." + extension;
  const metadataPath = userId + "/" + id + ".json";
  const storage = supabase.storage.from(ARTWORK_BUCKET);

  const imageResult = await storage.upload(imagePath, file, {
    cacheControl: ARTWORK_CACHE_CONTROL_SECONDS,
    contentType: file.type,
    upsert: false,
  });
  if (imageResult.error) {
    const message = imageResult.error.message;
    if (/bucket not found|not found/i.test(message)) {
      throw new Error("PLUCO artwork storage is not configured yet. The pluco-artwork bucket setup must be applied in Supabase.");
    }
    if (/row-level security|policy|permission/i.test(message)) {
      throw new Error("Supabase blocked this upload. Apply the PLUCO artwork storage policies and make sure you are signed in to your PLUCO account.");
    }
    throw new Error("Artwork upload failed: " + message);
  }

  const imageUrl = storage.getPublicUrl(imagePath).data.publicUrl;
  let metadata: ReturnType<typeof buildArtworkMetadata>;
  try {
    metadata = buildArtworkMetadata(name, description, imageUrl, traits, externalUrl);
  } catch (error) {
    const removal = await storage.remove([imagePath]);
    if (removal.error) {
      const reason = error instanceof Error ? error.message : "The artwork metadata could not be built.";
      throw new Error(
        reason + " The uploaded image also could not be removed (" + removal.error.message +
        "), so it may remain in storage at " + imagePath + "."
      );
    }
    throw error;
  }

  const metadataResult = await storage.upload(
    metadataPath,
    new Blob([JSON.stringify(metadata, null, 2)], { type: "application/json" }),
    {
      cacheControl: ARTWORK_CACHE_CONTROL_SECONDS,
      contentType: "application/json",
      upsert: false,
    },
  );
  if (metadataResult.error) {
    const removal = await storage.remove([imagePath]);
    throw new Error(
      "The artwork uploaded, but its metadata could not be saved: " + metadataResult.error.message +
      (removal.error
        ? " The uploaded image also could not be removed (" + removal.error.message +
          "), so it may remain in storage at " + imagePath + "."
        : "")
    );
  }

  const metadataUrl = storage.getPublicUrl(metadataPath).data.publicUrl;
  try {
    await verifyPublicTokenMetadata(metadataUrl);
  } catch (error) {
    const removal = await storage.remove([imagePath, metadataPath]);
    const reason = error instanceof Error ? error.message : "Public metadata could not be verified.";
    if (removal.error) {
      throw new Error(
        "Its public metadata check failed (" + reason + ") and the uploaded files could not be removed (" +
        removal.error.message + "), so they may remain in storage at " + imagePath + " and " + metadataPath + "."
      );
    }
    throw new Error("The upload was removed because its public metadata check failed: " + reason);
  }

  return metadataUrl;
}

async function uploadProfileImage(
  supabase: SupabaseClient,
  userId: string,
  file: File,
  kind: "logo" | "banner"
): Promise<{ url: string; path: string }> {
  const validation = await validateArtworkFileContents(file);
  if (validation) throw new Error(validation);
  const extension = artworkExtension(file.type);
  if (!extension) throw new Error("Unsupported image format.");
  const path = userId + "/collection-" + kind + "-" + crypto.randomUUID() + "." + extension;
  const storage = supabase.storage.from(ARTWORK_BUCKET);
  const result = await storage.upload(path, file, {
    cacheControl: ARTWORK_CACHE_CONTROL_SECONDS,
    contentType: file.type,
    upsert: false,
  });
  if (result.error) {
    if (/bucket not found|not found/i.test(result.error.message)) {
      throw new Error("PLUCO artwork storage is not configured yet. The pluco-artwork bucket setup must be applied in Supabase.");
    }
    if (/row-level security|policy|permission/i.test(result.error.message)) {
      throw new Error("Supabase blocked this upload. Apply the PLUCO artwork storage policies and make sure you are signed in to your PLUCO account.");
    }
    throw new Error("Image upload failed: " + result.error.message);
  }
  return { url: storage.getPublicUrl(path).data.publicUrl, path };
}

/**
 * Upload logo/banner (when provided) and the collection profile JSON, and
 * return its public URL for the registry metadataURI. Existing image URLs
 * pass through, so editing text fields does not force a re-upload.
 */
export type UploadedCollectionProfile = {
  /** Public profile JSON URL (registry metadataURI / contractURI). */
  uri: string;
  /** Published 1:1 artwork URL actually used in the profile, or null. */
  coverImage: string | null;
  /** Published banner URL actually used in the profile, or null. */
  bannerImage: string | null;
};

export async function uploadCollectionProfile(
  supabase: SupabaseClient,
  userId: string,
  input: CollectionProfileInput & { logoFile?: File | null; bannerFile?: File | null }
): Promise<string> {
  return (await uploadCollectionProfileDetailed(supabase, userId, input)).uri;
}

/**
 * As uploadCollectionProfile, but also returns the published image URLs.
 * Callers that must republish the same profile with one field changed
 * (launch adds external_link once the contract address exists) pass
 * those URLs back with no files, so the artwork/banner are uploaded
 * once — not re-uploaded (and re-counted against quota) per publish.
 */
export async function uploadCollectionProfileDetailed(
  supabase: SupabaseClient,
  userId: string,
  input: CollectionProfileInput & { logoFile?: File | null; bannerFile?: File | null }
): Promise<UploadedCollectionProfile> {
  if (!userId || userId.includes("/")) throw new Error("Your PLUCO account session is invalid.");
  // Validate the text fields before uploading anything, so a bad link does
  // not leave orphaned images in storage.
  buildCollectionProfile({ ...input, coverImage: input.coverImage ?? null, bannerImage: input.bannerImage ?? null });
  if (input.logoFile) { const problem = await validateArtworkFileContents(input.logoFile); if (problem) throw new Error(problem); }
  if (input.bannerFile) { const problem = await validateArtworkFileContents(input.bannerFile); if (problem) throw new Error(problem); }
  const incomingFiles = [input.logoFile, input.bannerFile].filter(Boolean) as File[];
  await assertUploadQuota(supabase, userId, {
    count: incomingFiles.length + 1,
    bytes: incomingFiles.reduce((sum, f) => sum + f.size, 0) + 16 * 1024,
  });
  const uploaded: string[] = [];
  try {
    const logo = input.logoFile ? await uploadProfileImage(supabase, userId, input.logoFile, "logo") : null;
    if (logo) uploaded.push(logo.path);
    const banner = input.bannerFile ? await uploadProfileImage(supabase, userId, input.bannerFile, "banner") : null;
    if (banner) uploaded.push(banner.path);
    const profile = buildCollectionProfile({
      ...input,
      coverImage: logo?.url ?? input.coverImage ?? null,
      bannerImage: banner?.url ?? input.bannerImage ?? null,
    });
    const storage = supabase.storage.from(ARTWORK_BUCKET);
    const path = userId + "/collection-" + crypto.randomUUID() + ".json";
    const result = await storage.upload(
      path,
      new Blob([JSON.stringify(profile, null, 2)], { type: "application/json" }),
      { cacheControl: ARTWORK_CACHE_CONTROL_SECONDS, contentType: "application/json", upsert: false }
    );
    if (result.error) {
      throw new Error("The collection profile could not be saved: " + result.error.message);
    }
    return {
      uri: storage.getPublicUrl(path).data.publicUrl,
      coverImage: profile.image ?? null,
      bannerImage: profile.banner_image ?? null,
    };
  } catch (error) {
    if (uploaded.length) {
      const removal = await supabase.storage.from(ARTWORK_BUCKET).remove(uploaded)
        .catch((cause: unknown) => ({ error: { message: cause instanceof Error ? cause.message : String(cause) } }));
      if (removal.error) {
        const reason = error instanceof Error ? error.message : "The collection profile could not be saved.";
        throw new Error(
          reason + " The uploaded profile image(s) also could not be removed (" + removal.error.message +
          "), so they may remain in storage at " + uploaded.join(", ") + "."
        );
      }
    }
    throw error;
  }
}
