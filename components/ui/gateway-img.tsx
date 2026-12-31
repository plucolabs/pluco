"use client";

/**
 * Artwork <img> with IPFS gateway fallback: on error it advances through
 * imageUriCandidates (every known gateway for the CID, whether src is an
 * ipfs:// URI or an already-resolved gateway URL) before giving up, so
 * one dead gateway does not blank artwork another gateway can serve.
 * When every candidate fails, the caller's onError runs (e.g. swap in
 * the generated tile). Unsafe URIs render nothing.
 *
 * Defaults are lazy loading, async decoding and no referrer (the
 * artwork host learns nothing about which PLUCO page embedded it);
 * callers above the fold override with loading="eager" (item and
 * collection heroes do). Defaults come before {...rest} so an
 * explicit caller prop always wins.
 */

import { useMemo, useState, type ImgHTMLAttributes } from "react";
import { imageUriCandidates } from "@/lib/market/uri";

type GatewayImgProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  src: string;
};

export function GatewayImg({ src, alt = "", onError, ...rest }: GatewayImgProps) {
  const candidates = useMemo(
    () => (src.startsWith("blob:") ? [src] : imageUriCandidates(src)),
    [src],
  );
  // Index is keyed by src so a new artwork restarts at its first gateway.
  const [walk, setWalk] = useState<{ src: string; index: number }>({ src, index: 0 });
  const index = walk.src === src ? Math.min(walk.index, Math.max(0, candidates.length - 1)) : 0;
  if (!candidates.length) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- marketplace art comes from arbitrary gateways
    <img
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      {...rest}
      src={candidates[index]}
      alt={alt}
      onError={(event) => {
        if (index + 1 < candidates.length) {
          setWalk({ src, index: index + 1 });
        } else {
          onError?.(event);
        }
      }}
    />
  );
}
