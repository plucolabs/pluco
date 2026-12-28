import { ImageOff } from "lucide-react";

export function ArtworkUnavailable({ label }: { label: string }) {
  return (
    <div
      role="img"
      aria-label={`Artwork preview unavailable for ${label}`}
      className="grid h-full min-h-0 w-full place-items-center overflow-hidden bg-gradient-to-br from-surface-2 via-ink to-surface-2 px-2 text-center"
    >
      <div className="flex flex-col items-center">
        <ImageOff size={18} aria-hidden="true" className="text-faint" />
        <p className="mt-2 hidden text-[10px] uppercase tracking-[.24em] text-faint min-[200px]:block">Original media</p>
        <p className="mt-1 text-[11px] leading-4 text-body">Artwork unavailable</p>
      </div>
    </div>
  );
}
