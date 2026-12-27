"use client";

/**
 * OpenSea-Studio-style collection profile fields: logo, banner, description
 * and social links. Values are published as the registry metadataURI JSON
 * through PLUCO artwork storage; nothing here is stored offchain-only.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase";
import { uploadCollectionProfile } from "@/lib/artwork-storage";
import { validateArtworkFile } from "@/lib/artwork";

export type CollectionProfileForm = {
  description: string;
  website: string;
  twitter: string;
  discord: string;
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
      form.logoFile ||
      form.bannerFile ||
      form.coverImage ||
      form.bannerImage
  );
}

/** Upload the profile and return its public metadata URL. Throws honestly. */
export async function publishCollectionProfile(
  name: string,
  form: CollectionProfileForm
): Promise<string> {
  const supabase = supabaseBrowser();
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error("Could not verify your PLUCO account: " + error.message);
  const userId = data.session?.user.id;
  if (!userId) {
    throw new Error(
      "Sign in to your PLUCO account before publishing collection images and links. Wallet connection alone is not an account session."
    );
  }
  return uploadCollectionProfile(supabase, userId, {
    name,
    description: form.description,
    website: form.website,
    twitter: form.twitter,
    discord: form.discord,
    logoFile: form.logoFile,
    bannerFile: form.bannerFile,
    coverImage: form.coverImage,
    bannerImage: form.bannerImage,
  });
}

function ImagePicker({
  label,
  hint,
  file,
  existing,
  aspect,
  onChange,
  onRemoveExisting,
}: {
  label: string;
  hint: string;
  file: File | null;
  existing: string | null;
  aspect: string;
  onChange: (file: File | null) => void;
  onRemoveExisting: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [issue, setIssue] = useState("");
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
        onChange={(event) => {
          const next = event.currentTarget.files?.[0] ?? null;
          event.currentTarget.value = "";
          if (!next) return;
          const problem = validateArtworkFile(next);
          setIssue(problem ?? "");
          if (!problem) onChange(next);
        }}
      />
      <button
        type="button"
        aria-label={shown ? "Replace " + label.toLowerCase() : "Choose " + label.toLowerCase()}
        onClick={() => inputRef.current?.click()}
        className={
          "focus-ring mt-2 flex w-full items-center justify-center overflow-hidden rounded-xl border border-dashed border-line-strong bg-ink/40 transition hover:border-paper/50 " +
          aspect
        }
      >
        {shown ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shown} alt={label + " preview"} className="size-full object-cover" />
        ) : (
          <span className="flex flex-col items-center gap-1.5 p-4 text-center">
            <ImagePlus size={18} className="text-faint" />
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
            onClick={() => { setIssue(""); if (file) onChange(null); else onRemoveExisting(); }}
            className="inline-flex shrink-0 items-center gap-1 text-[11px] text-body underline-offset-4 hover:text-paper hover:underline"
          >
            <X size={11} aria-hidden="true" /> Remove
          </button>
        </div>
      ) : null}
      {issue ? <p role="alert" className="mt-1.5 text-[11px] text-gold">{issue}</p> : null}
    </div>
  );
}

const inputClass =
  "focus-ring mt-2 w-full rounded-lg border border-line bg-ink px-3 py-2 text-sm text-paper";

export function CollectionProfileFields({
  value,
  onChange,
}: {
  value: CollectionProfileForm;
  onChange: (next: CollectionProfileForm) => void;
}) {
  const set = (patch: Partial<CollectionProfileForm>) => onChange({ ...value, ...patch });
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
        <ImagePicker
          label="Logo image"
          hint="Square, 350×350 recommended"
          file={value.logoFile}
          existing={value.coverImage}
          aspect="aspect-square"
          onChange={(logoFile) => set({ logoFile })}
          onRemoveExisting={() => set({ coverImage: null })}
        />
        <ImagePicker
          label="Banner image"
          hint="Wide banner, 1400×400 recommended"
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
      <div className="grid gap-4 sm:grid-cols-3">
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
      </div>
    </div>
  );
}
