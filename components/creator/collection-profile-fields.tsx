"use client";

/**
 * OpenSea-Studio-style collection profile fields: square (1:1) collection
 * artwork, wide banner, description and social links. Values are published
 * as the standard contract-level metadata JSON (contractURI) and registered
 * as the registry metadataURI, so the same artwork shows on Base, OpenSea,
 * wallets and PLUCO. The 1:1 artwork is the collection's icon — separate
 * from the banner and from every token's own artwork.
 */

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { GatewayImg } from "@/components/ui/gateway-img";
import { uploadCollectionProfile, uploadCollectionProfileDetailed, type UploadedCollectionProfile } from "@/lib/artwork-storage";
import { imageDimensionIssue, isSquareDimensions, squareCropRect, validateArtworkFile, validateArtworkFileContents } from "@/lib/artwork";
import { ensureWalletSupabaseSession } from "@/lib/wallet-session";
import type { InjectedProvider } from "@/lib/injected-wallet";

export type CollectionProfileForm = {
  description: string;
  website: string;
  twitter: string;
  discord: string;
  instagram: string;
  telegram: string;
  logoFile: File | null;
  bannerFile: File | null;
  /** Existing published images, kept when no replacement file is chosen. */
  coverImage: string | null;
  bannerImage: string | null;
};

export const EMPTY_PROFILE_FORM: CollectionProfileForm = {
  description: "",
  website: "",
  twitter: "",
  discord: "",
  instagram: "",
  telegram: "",
  logoFile: null,
  bannerFile: null,
  coverImage: null,
  bannerImage: null,
};

export function profileFormHasContent(form: CollectionProfileForm): boolean {
  return Boolean(
    form.description.trim() ||
      form.website.trim() ||
      form.twitter.trim() ||
      form.discord.trim() ||
      form.instagram.trim() ||
      form.telegram.trim() ||
      form.logoFile ||
      form.bannerFile ||
      form.coverImage ||
      form.bannerImage
  );
}

/**
 * Upload the profile and return its public metadata URL. Throws honestly.
 * The upload is stored under the connected wallet's PLUCO account — the
 * same wallet account that collects and creates; the first upload asks the
 * wallet for one free sign-in signature (Sign-In with Ethereum).
 */
export async function publishCollectionProfile(
  name: string,
  form: CollectionProfileForm,
  externalLink?: string,
  wallet?: { account: string | null | undefined; provider: InjectedProvider | null | undefined },
): Promise<string> {
  const { supabase, userId } = await ensureWalletSupabaseSession(wallet?.provider, wallet?.account);
  return uploadCollectionProfile(supabase, userId, profileUploadInput(name, form, externalLink));
}

/**
 * As publishCollectionProfile, but returns the published image URLs too,
 * so a republish (launch adding external_link after deploy) can reuse
 * them with the files stripped instead of uploading artwork twice.
 */
export async function publishCollectionProfileDetailed(
  name: string,
  form: CollectionProfileForm,
  externalLink?: string,
  wallet?: { account: string | null | undefined; provider: InjectedProvider | null | undefined },
): Promise<UploadedCollectionProfile> {
  const { supabase, userId } = await ensureWalletSupabaseSession(wallet?.provider, wallet?.account);
  return uploadCollectionProfileDetailed(supabase, userId, profileUploadInput(name, form, externalLink));
}

function profileUploadInput(name: string, form: CollectionProfileForm, externalLink?: string) {
  return {
    name,
    description: form.description,
    website: form.website,
    twitter: form.twitter,
    discord: form.discord,
    instagram: form.instagram,
    telegram: form.telegram,
    logoFile: form.logoFile,
    bannerFile: form.bannerFile,
    coverImage: form.coverImage,
    bannerImage: form.bannerImage,
    externalLink,
  };
}

/**
 * Center-crop an image file to a square (1:1) on a canvas, so collection
 * artwork is always truly square without blocking the creator. GIFs become
 * PNG (a canvas cannot keep animation); other formats keep their type.
 */
async function cropToSquareFile(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  try {
    const dimensionIssue = imageDimensionIssue(bitmap.width, bitmap.height);
    if (dimensionIssue) throw new Error(dimensionIssue);
    if (isSquareDimensions(bitmap.width, bitmap.height)) return file;
    const rect = squareCropRect(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = rect.size;
    canvas.height = rect.size;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser could not crop the image. Choose a square image instead.");
    context.drawImage(bitmap, rect.x, rect.y, rect.size, rect.size, 0, 0, rect.size, rect.size);
    const type = file.type === "image/gif" ? "image/png" : file.type;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
    if (!blob) throw new Error("This browser could not crop the image. Choose a square image instead.");
    const base = file.name.replace(/\.[^.]+$/, "") || "collection-artwork";
    const extension = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
    return new File([blob], base + "-square." + extension, { type });
  } finally {
    bitmap.close();
  }
}

function ImagePicker({
  label,
  hint,
  file,
  existing,
  aspect,
  square = false,
  onChange,
  onRemoveExisting,
}: {
  label: string;
  hint: string;
  file: File | null;
  existing: string | null;
  aspect: string;
  /** Collection artwork: non-square images are center-cropped to 1:1. */
  square?: boolean;
  onChange: (file: File | null) => void;
  onRemoveExisting: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  // Generation guard: async validation/crop for an earlier pick (or a
  // pick since removed) must never overwrite the current selection.
  const pickGeneration = useRef(0);
  useEffect(() => () => { pickGeneration.current += 1; }, []);
  const [issue, setIssue] = useState("");
  // The center-crop note is information, not an error: it announces as a
  // status and must not mark the picker invalid.
  const [issueIsError, setIssueIsError] = useState(false);
  const issueId = useId();
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : ""), [file]);
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  const shown = preview || existing || "";

  return (
    <div>
      <span className="text-xs text-body">{label}</span>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="sr-only"
        aria-label={label}
        aria-invalid={(issue && issueIsError) || undefined}
        aria-describedby={issue ? issueId : undefined}
        onChange={(event) => {
          const next = event.currentTarget.files?.[0] ?? null;
          event.currentTarget.value = "";
          if (!next) return;
          const generation = ++pickGeneration.current;
          const isCurrent = () => pickGeneration.current === generation;
          const problem = validateArtworkFile(next);
          setIssue(problem ?? "");
          setIssueIsError(Boolean(problem));
          if (problem) return;
          if (!square) {
            // Header/dimension check before the file (and its preview
            // decode) is accepted: a decompression bomb must not reach
            // an <img> or storage just because its byte size is small.
            void validateArtworkFileContents(next).then((contentIssue) => {
              if (!isCurrent()) return;
              if (contentIssue) { setIssue(contentIssue); setIssueIsError(true); return; }
              onChange(next);
            });
            return;
          }
          void cropToSquareFile(next)
            .then((cropped) => {
              if (!isCurrent()) return;
              onChange(cropped);
              if (cropped !== next) { setIssue("Center-cropped to a square (1:1) — that is how it will show everywhere."); setIssueIsError(false); }
            })
            .catch((error) => {
              if (!isCurrent()) return;
              setIssue(error instanceof Error ? error.message : "Could not read that image.");
              setIssueIsError(true);
            });
        }}
      />
      <button
        type="button"
        aria-label={shown ? "Replace " + label.toLowerCase() : "Choose " + label.toLowerCase()}
        aria-describedby={issue ? issueId : undefined}
        onClick={() => inputRef.current?.click()}
        className={
          "focus-ring mt-2 flex w-full items-center justify-center overflow-hidden rounded-xl border border-dashed border-line-strong bg-ink/40 transition hover:border-paper/50 " +
          aspect
        }
      >
        {shown ? (
          <GatewayImg src={shown} alt="" className="size-full object-cover" />
        ) : (
          <span className="flex flex-col items-center gap-1.5 p-4 text-center">
            <ImagePlus size={18} className="text-faint" aria-hidden="true" />
            <span className="text-[11px] leading-4 text-faint">{hint}</span>
          </span>
        )}
      </button>
      {file || existing ? (
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <p className="truncate text-[11px] text-faint">{file ? file.name : "Current published image"}</p>
          <button
            type="button"
            aria-label={"Remove " + label.toLowerCase()}
            onClick={() => { pickGeneration.current += 1; setIssue(""); if (file) onChange(null); else onRemoveExisting(); }}
            className="inline-flex min-h-11 shrink-0 items-center gap-1 px-2 text-[11px] text-body underline-offset-4 hover:text-paper hover:underline"
          >
            <X size={11} aria-hidden="true" /> Remove
          </button>
        </div>
      ) : null}
      {issue ? <p id={issueId} role={issueIsError ? "alert" : "status"} className="mt-1.5 text-[11px] text-gold">{issue}</p> : null}
    </div>
  );
}

const inputClass =
  "focus-ring mt-2 h-11 w-full rounded-lg border border-line bg-ink px-3 py-2 text-sm text-paper";

export function CollectionProfileFields({
  value,
  onChange,
  artworkRequired = false,
}: {
  value: CollectionProfileForm;
  onChange: (next: CollectionProfileForm) => void;
  /** Launch: the square collection artwork is mandatory. */
  artworkRequired?: boolean;
}) {
  const set = (patch: Partial<CollectionProfileForm>) => onChange({ ...value, ...patch });
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
        <ImagePicker
          label={artworkRequired ? "Collection artwork (1:1) — required" : "Collection artwork (1:1)"}
          hint="Square artwork, 1000×1000 recommended. This is the collection icon on Base, OpenSea and wallets — separate from each token's artwork."
          file={value.logoFile}
          existing={value.coverImage}
          aspect="aspect-square"
          square
          onChange={(logoFile) => set({ logoFile })}
          onRemoveExisting={() => set({ coverImage: null })}
        />
        <ImagePicker
          label="Banner image"
          hint="Wide banner, 1400×400 recommended. Shown across the top of the collection page."
          file={value.bannerFile}
          existing={value.bannerImage}
          aspect="aspect-[16/9] sm:aspect-auto sm:h-[calc(100%-24px)]"
          onChange={(bannerFile) => set({ bannerFile })}
          onRemoveExisting={() => set({ bannerImage: null })}
        />
      </div>
      <label className="block">
        <span className="text-xs text-body">Description</span>
        <textarea
          value={value.description}
          onChange={(event) => set({ description: event.target.value })}
          maxLength={2000}
          rows={3}
          placeholder="Tell collectors what this collection is about"
          className={inputClass + " resize-y"}
        />
      </label>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block">
          <span className="text-xs text-body">Website</span>
          <input
            value={value.website}
            onChange={(event) => set({ website: event.target.value })}
            placeholder="https://…"
            inputMode="url"
            className={inputClass}
          />
        </label>
        <label className="block">
          <span className="text-xs text-body">X (Twitter)</span>
          <input
            value={value.twitter}
            onChange={(event) => set({ twitter: event.target.value })}
            placeholder="@handle"
            className={inputClass}
          />
        </label>
        <label className="block">
          <span className="text-xs text-body">Discord</span>
          <input
            value={value.discord}
            onChange={(event) => set({ discord: event.target.value })}
            placeholder="https://discord.gg/…"
            inputMode="url"
            className={inputClass}
          />
        </label>
        <label className="block">
          <span className="text-xs text-body">Instagram</span>
          <input
            value={value.instagram}
            onChange={(event) => set({ instagram: event.target.value })}
            placeholder="@handle"
            className={inputClass}
          />
        </label>
        <label className="block">
          <span className="text-xs text-body">Telegram</span>
          <input
            value={value.telegram}
            onChange={(event) => set({ telegram: event.target.value })}
            placeholder="@handle"
            className={inputClass}
          />
        </label>
      </div>
    </div>
  );
}
