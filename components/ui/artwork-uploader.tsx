"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { BookOpen, CheckCircle2, ImagePlus, Loader2, TriangleAlert, UploadCloud } from "lucide-react";
import { uploadArtworkAndMetadata } from "@/lib/artwork-storage";
import { parseTraitsWithWarnings, UPLOAD_QUOTA, validateArtworkFile, validateArtworkFileContents } from "@/lib/artwork";
import { useWallet } from "@/components/account/wallet-provider";
import { ensureWalletSupabaseSession } from "@/lib/wallet-session";

type UploadedSummary = {
  uri: string;
  name: string;
  description: string;
  traitCount: number;
  fileName: string;
  fileSize: number;
  /** The external_url baked into the metadata and the account it was
   *  uploaded under: changing either invalidates the upload. */
  externalUrl: string | undefined;
  account: string | null;
};

/**
 * Uploads artwork + metadata. Any edit to the file, title, description or
 * traits after a successful upload invalidates that upload: `onUploaded(null)`
 * is called so a stale metadata URI can never be minted, and the user must
 * re-upload before the piece is ready again.
 *
 * The upload is stored under the connected wallet's PLUCO account — the same
 * wallet account that collects and creates. The first upload asks the wallet
 * for one free Sign-In with Ethereum signature (no transaction, no gas).
 */
export function ArtworkUploader({
  onUploaded,
  disabled = false,
  externalUrl,
}: {
  onUploaded: (uri: string | null) => void;
  disabled?: boolean;
  /** Standard token metadata external_url (the collection's PLUCO page). */
  externalUrl?: string;
}) {
  const { account, provider } = useWallet();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [traits, setTraits] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [uploaded, setUploaded] = useState<UploadedSummary | null>(null);

  const parsedTraits = useMemo(() => parseTraitsWithWarnings(traits), [traits]);
  const formId = useId();
  const traitsWarningId = formId + "-traits-warning";
  const statusId = formId + "-status";
  // File-choice failures belong to the file picker; progress, success and
  // wallet-level messages stay a plain status.
  const statusIsFileError = /choose|selected image|selected file|must be 10 MB|empty\./i.test(status);
  const statusIsError = statusIsFileError || /failed|connect your wallet/i.test(status);
  const locked = busy || disabled;

  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  /** Drop the previously uploaded URI the moment anything it encodes changes. */
  function invalidateUploaded() {
    if (!uploaded) return;
    setUploaded(null);
    onUploaded(null);
    setStatus("Changed after upload — the previous metadata no longer matches this piece, so it was discarded. Upload again to prepare the updated piece.");
  }

  // The metadata encodes externalUrl and lives under the uploading
  // account: switching collection (externalUrl) or wallet after upload
  // must discard the stale URI exactly like editing the form does.
  useEffect(() => {
    if (!uploaded) return;
    const accountNow = account?.toLowerCase() ?? null;
    if (uploaded.externalUrl !== externalUrl || uploaded.account !== accountNow) {
      queueMicrotask(() => {
        setUploaded(null);
        onUploaded(null);
        setStatus("Collection or wallet changed after upload — the previous metadata no longer matches, so it was discarded. Upload again to prepare the piece.");
      });
    }
    // onUploaded is a parent callback; the invalidation keys are the
    // uploaded summary versus the current externalUrl/account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploaded, externalUrl, account]);

  const chooseSeq = useRef(0);
  function chooseFile(next: File | null) {
    invalidateUploaded();
    const seq = ++chooseSeq.current;
    setFile(next);
    setPreview("");
    if (next) {
      const issue = validateArtworkFile(next);
      if (issue) setStatus(issue);
      else {
        if (!uploaded) setStatus("");
        // Magic-byte + dimension check as soon as the file is chosen, so
        // a blocked executable/SVG/script or decompression bomb is named
        // before any signing — and before the preview <img> decodes it.
        void validateArtworkFileContents(next).then((contentIssue) => {
          if (seq !== chooseSeq.current) return;
          if (contentIssue) setStatus((current) => current || contentIssue);
          else setPreview(URL.createObjectURL(next));
        });
      }
    }
  }

  async function upload() {
    if (!file) {
      setStatus("Choose the artwork image first.");
      return;
    }
    // Magic-byte check before asking for a wallet signature or uploading.
    const issue = await validateArtworkFileContents(file);
    if (issue) {
      setStatus(issue);
      return;
    }
    setBusy(true);
    setStatus("Uploading artwork and metadata…");
    try {
      if (!account || !provider) {
        throw new Error("Connect your wallet first — your wallet is your PLUCO account. Continue with email or Google to have a wallet created for you.");
      }
      // Uploads are stored under the wallet's PLUCO account: reuse its
      // Supabase wallet session, or ask the wallet for one free sign-in
      // signature when there is none yet.
      const { supabase, userId } = await ensureWalletSupabaseSession(provider, account);
      const uri = await uploadArtworkAndMetadata(supabase, userId, file, name, description, parsedTraits.traits, externalUrl);
      setUploaded({
        uri,
        name: name.trim(),
        description: description.trim(),
        traitCount: parsedTraits.traits.length,
        fileName: file.name,
        fileSize: file.size,
        externalUrl,
        account: account.toLowerCase(),
      });
      onUploaded(uri);
      setStatus(
        "Artwork uploaded and public metadata verified. The metadata URL below is ready to mint." +
          (parsedTraits.warnings.length
            ? " Note: " + parsedTraits.warnings.length + " trait line(s) were dropped — see the warnings above."
            : "")
      );
    } catch (error) {
      setUploaded(null);
      onUploaded(null);
      setStatus(error instanceof Error ? error.message : "Artwork upload failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 border border-line bg-ink/40 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-paper">Create piece metadata</p>
          <p className="mt-1 text-xs leading-5 text-faint">Upload artwork and generate its public ERC-721 metadata JSON.</p>
        </div>
        <ImagePlus size={18} aria-hidden="true" className="shrink-0 text-body" />
      </div>

      <label className="mt-4 block">
        <span className="text-xs text-body">Artwork title</span>
        <input value={name} disabled={locked} onChange={(event) => { invalidateUploaded(); setName(event.target.value); }} maxLength={100} placeholder="Name this piece" className="focus-ring mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-paper disabled:opacity-50" />
      </label>
      <label className="mt-3 block">
        <span className="text-xs text-body">Description <span className="text-faint">(optional)</span></span>
        <textarea value={description} disabled={locked} onChange={(event) => { invalidateUploaded(); setDescription(event.target.value); }} maxLength={1000} rows={3} placeholder="Tell collectors about the work" className="focus-ring mt-2 w-full resize-y rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-paper disabled:opacity-50" />
      </label>

      <label className="mt-3 block">
        <span className="text-xs text-body">Traits <span className="text-faint">(optional, one per line as Type: Value)</span></span>
        <textarea value={traits} disabled={locked} aria-invalid={parsedTraits.warnings.length > 0 || undefined} aria-describedby={parsedTraits.warnings.length ? traitsWarningId : undefined} onChange={(event) => { invalidateUploaded(); setTraits(event.target.value); }} rows={3} placeholder={"Background: Obsidian\nFinish: Matte"} className="focus-ring mt-2 w-full resize-y rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-paper disabled:opacity-50" />
      </label>
      {parsedTraits.warnings.length ? (
        <div id={traitsWarningId} role="alert" className="mt-2 border border-line bg-surface p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-medium text-gold"><TriangleAlert size={13} aria-hidden="true" />These trait lines will not be included:</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px] leading-5 text-body">
            {parsedTraits.warnings.map((warning) => <li key={warning}>{warning}</li>)}
          </ul>
          <p className="mt-1.5 text-[11px] text-faint">{parsedTraits.traits.length} valid trait{parsedTraits.traits.length === 1 ? "" : "s"} will be uploaded. Fix the lines above if that is not what you want.</p>
        </div>
      ) : traits.trim() ? (
        <p className="mt-2 text-[11px] text-faint">{parsedTraits.traits.length} trait{parsedTraits.traits.length === 1 ? "" : "s"} parsed.</p>
      ) : null}

      <input
        ref={inputRef}
        type="file"
        aria-label="Artwork image"
        aria-invalid={statusIsFileError || undefined}
        aria-describedby={statusIsFileError ? statusId : undefined}
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="sr-only"
        disabled={locked}
        onChange={(event) => {
          chooseFile(event.currentTarget.files?.[0] ?? null);
          event.currentTarget.value = "";
        }}
      />
      <button type="button" disabled={locked} aria-describedby={statusIsFileError ? statusId : undefined} onClick={() => inputRef.current?.click()} className="focus-ring mt-3 flex w-full items-center gap-3 rounded-lg border border-dashed border-line-strong p-3 text-left transition hover:border-paper/50 disabled:opacity-50">
        {preview ? (
          <Image src={preview} alt="Artwork preview" width={64} height={64} unoptimized className="h-16 w-16 rounded-md object-cover" />
        ) : (
          <span className="grid h-16 w-16 place-items-center rounded-md bg-surface"><ImagePlus size={18} aria-hidden="true" className="text-faint" /></span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium text-paper">{file?.name || "Choose artwork image"}</span>
          <span className="mt-1 block text-[11px] text-faint">PNG, JPEG, WebP or GIF · maximum 10 MB · executables and script-bearing files are blocked · account quota {UPLOAD_QUOTA.maxObjects} files / {Math.round(UPLOAD_QUOTA.maxTotalBytes / (1024 * 1024))} MB, {UPLOAD_QUOTA.maxObjectsPerDay} files per day</span>
        </span>
        <UploadCloud size={16} aria-hidden="true" className="shrink-0 text-body" />
      </button>

      <button type="button" onClick={() => void upload()} disabled={locked || !file || !name.trim()} className="focus-ring mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-paper px-5 py-3 text-sm font-semibold text-ink disabled:opacity-45">
        {busy ? <Loader2 size={16} aria-hidden="true" className="animate-spin" /> : <UploadCloud size={16} aria-hidden="true" />}
        {busy ? "Uploading…" : uploaded ? "Re-upload artwork and metadata" : "Upload artwork and prepare piece"}
      </button>

      {uploaded ? (
        <div className="mt-3 border border-line bg-surface p-3" role="status">
          <p className="flex items-center gap-1.5 text-xs font-medium text-paper"><CheckCircle2 size={14} aria-hidden="true" />Uploaded — ready to mint</p>
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] leading-5">
            <div><dt className="text-faint">Title</dt><dd className="truncate text-body">{uploaded.name}</dd></div>
            <div><dt className="text-faint">File</dt><dd className="truncate text-body">{uploaded.fileName} ({Math.max(1, Math.round(uploaded.fileSize / 1024))} KB)</dd></div>
            <div><dt className="text-faint">Traits</dt><dd className="text-body">{uploaded.traitCount}</dd></div>
            <div><dt className="text-faint">Description</dt><dd className="truncate text-body">{uploaded.description || "—"}</dd></div>
          </dl>
          <p className="mt-2 break-all font-mono text-[10.5px] leading-5 text-faint">{uploaded.uri}</p>
          <p className="mt-1.5 text-[11px] leading-5 text-faint">Editing the file, title, description or traits — or switching collection or wallet — discards this upload — you will need to upload again before minting.</p>
        </div>
      ) : null}

      {status ? <p id={statusId} role={statusIsError ? "alert" : "status"} className="mt-3 text-xs leading-5 text-body">{status}</p> : null}
      <p className="mt-3 text-[11px] leading-5 text-faint">Files are stored in PLUCO’s public artwork bucket, under your wallet account (the first upload asks for one free sign-in signature); your connected wallet separately approves the mint transaction. See the <a href="/docs" className="link-underline inline-flex items-center gap-1 text-body"><BookOpen size={14} aria-hidden="true" />documentation</a> for details.</p>
    </div>
  );
}
