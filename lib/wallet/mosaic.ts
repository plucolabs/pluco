/**
 * Account mosaic avatar seeds.
 *
 * Each account/wallet gets a randomly generated seed the first time
 * its avatar renders on this device; the seed is persisted per
 * address so the mosaic is unique to that user and stable across
 * visits, and the user can shuffle it (a fresh random seed) from
 * account settings. No letters are ever drawn — pure mosaic.
 */

export const MOSAIC_EVENT = "pluco:mosaic-seed";

export function mosaicStorageKey(address: string): string {
  return "pluco.mosaic-seed:" + address.trim().toLowerCase();
}

/** 128-bit random seed as hex. */
export function randomMosaicSeed(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function isMosaicSeed(value: string | null): value is string {
  return typeof value === "string" && /^[0-9a-f]{32}$/i.test(value);
}

/**
 * The persisted seed for an address, generating and persisting a
 * fresh random one on first use. Returns null outside the browser
 * or when storage is unavailable (caller falls back to a
 * deterministic seed derived from the address).
 */
export function ensureMosaicSeed(address: string): string | null {
  if (!address || typeof window === "undefined") return null;
  try {
    const key = mosaicStorageKey(address);
    const existing = window.localStorage.getItem(key);
    if (isMosaicSeed(existing)) return existing.toLowerCase();
    const seed = randomMosaicSeed();
    window.localStorage.setItem(key, seed);
    return seed;
  } catch {
    return null;
  }
}

/** Replace the seed with a fresh random one and notify avatars. */
export function shuffleMosaicSeed(address: string): string | null {
  if (!address || typeof window === "undefined") return null;
  try {
    const seed = randomMosaicSeed();
    window.localStorage.setItem(mosaicStorageKey(address), seed);
    window.dispatchEvent(new CustomEvent(MOSAIC_EVENT, { detail: { address: address.toLowerCase(), seed } }));
    return seed;
  } catch {
    return null;
  }
}

/** Deterministic fallback seed (pre-hydration / no storage). */
export function fallbackMosaicSeed(address: string): string {
  const clean = address.replace(/^0x/i, "").toLowerCase() || "0";
  let out = "";
  let h = 0x811c9dc5;
  for (let i = 0; out.length < 32; i++) {
    h ^= clean.charCodeAt(i % clean.length) + i;
    h = Math.imul(h, 0x01000193) >>> 0;
    out += h.toString(16).padStart(8, "0");
  }
  return out.slice(0, 32);
}

const SHADES = ["#f5f5f3", "#d4d4d0", "#8a8a86", "#3d3d3b", "#171717"] as const;

/**
 * 5x5 mosaic cells (shade per cell) from a seed, mirrored
 * left-right like classic identicons so it reads as one mark.
 */
export function mosaicCells(seed: string): string[] {
  let state = 0;
  for (let i = 0; i < seed.length; i++) {
    state = (Math.imul(state, 31) + seed.charCodeAt(i)) >>> 0;
  }
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const half: string[] = [];
  for (let i = 0; i < 15; i++) {
    const r = next();
    half.push(r < 0.34 ? SHADES[0] : r < 0.52 ? SHADES[1] : r < 0.68 ? SHADES[2] : r < 0.84 ? SHADES[3] : SHADES[4]);
  }
  return Array.from({ length: 25 }, (_, i) => {
    const row = Math.floor(i / 5);
    const col = i % 5;
    const mirroredCol = col > 2 ? 4 - col : col;
    return half[row * 3 + mirroredCol];
  });
}

/** Uploaded profile photo (data URL) replacing the mosaic. */
export function mosaicPhotoKey(address: string): string {
  return "pluco.avatar-photo:" + address.trim().toLowerCase();
}
export function getAvatarPhoto(address: string): string | null {
  if (!address || typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(mosaicPhotoKey(address));
    return value && value.startsWith("data:image/") ? value : null;
  } catch { return null; }
}
export function setAvatarPhoto(address: string, dataUrl: string | null): boolean {
  if (!address || typeof window === "undefined") return false;
  try {
    if (dataUrl) window.localStorage.setItem(mosaicPhotoKey(address), dataUrl);
    else window.localStorage.removeItem(mosaicPhotoKey(address));
    window.dispatchEvent(new CustomEvent(MOSAIC_EVENT, { detail: { address: address.toLowerCase(), photo: dataUrl } }));
    return true;
  } catch { return false; }
}
/** Resize an uploaded image file to a square 256px JPEG data URL. */
export async function photoFileToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
  const bitmap = await createImageBitmap(file);
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Photo could not be processed on this device.");
  const side = Math.min(bitmap.width, bitmap.height);
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  return canvas.toDataURL("image/jpeg", 0.85);
}
