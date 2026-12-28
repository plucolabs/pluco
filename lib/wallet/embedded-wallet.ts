/**
 * Embedded wallet for accounts with no wallet yet.
 *
 * Generates a 12-word wallet on the device, keeps it encrypted at rest, and lets the user
 * back it up (seed phrase shown once) or restore it on another device.
 * Nothing here talks to a server: the mnemonic and key never leave the browser.
 */

import { HDNodeWallet, Wallet, Mnemonic, getAddress } from "ethers";

const STORAGE_KEY = "pluco.wallet.v1";
/** Current PBKDF2 work factor for new/re-wrapped wallets (OWASP 2023+). */
export const PBKDF2_ITERATIONS = 600_000;
/** Work factor legacy stored wallets (no version/iterations) were made with. */
export const LEGACY_PBKDF2_ITERATIONS = 210_000;
/** Minimum passphrase length for newly created/restored device wallets. */
export const MIN_PASSPHRASE_LENGTH = 12;

export type StoredWallet = {
  /** 2 = PBKDF2 600k (kdfIterations recorded). Absent = legacy 210k. */
  version?: 2;
  /** PBKDF2 iterations used for this ciphertext. Absent = legacy 210k. */
  kdfIterations?: number;
  address: string;
  /** base64 salt for PBKDF2 */
  salt: string;
  /** base64 iv for AES-GCM */
  iv: string;
  /** base64 ciphertext holding the mnemonic words joined by spaces */
  ciphertext: string;
};

export type NewWallet = {
  address: string;
  mnemonic: string;
};

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function bytes(value: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(value.byteLength);
  new Uint8Array(copy).set(value);
  return copy;
}

/** Iterations a stored wallet was encrypted with; legacy records default. */
export function storedKdfIterations(stored: Pick<StoredWallet, "kdfIterations">): number {
  const n = stored.kdfIterations;
  // Bound the recorded value so a tampered record cannot force a
  // trivially weak or effectively endless derivation.
  return typeof n === "number" && Number.isInteger(n) && n >= 100_000 && n <= 2_000_000
    ? n
    : LEGACY_PBKDF2_ITERATIONS;
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", bytes(new TextEncoder().encode(passphrase)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: bytes(salt), iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/** Create a fresh wallet. The mnemonic is shown to the user once, as their backup. */
export function createWallet(): NewWallet {
  const wallet = Wallet.createRandom();
  if (!wallet.mnemonic) throw new Error("wallet has no mnemonic");
  return { address: wallet.address, mnemonic: wallet.mnemonic.phrase };
}

export function isValidMnemonic(phrase: string): boolean {
  try {
    Mnemonic.fromPhrase(phrase.trim());
    return true;
  } catch {
    return false;
  }
}

/** Address for a seed phrase, so a restore can show where funds went. */
export function addressForMnemonic(phrase: string): string {
  return HDNodeWallet.fromPhrase(phrase.trim()).address;
}

export async function encryptWallet(
  mnemonic: string,
  passphrase: string,
  options: { allowLegacyPassphrase?: boolean } = {}
): Promise<StoredWallet> {
  // New wallets need a longer passphrase. The one exception is re-wrapping
  // an existing legacy wallet on unlock, which must keep working with the
  // passphrase the user already has (see decryptWallet).
  if (!options.allowLegacyPassphrase && passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters.`);
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, PBKDF2_ITERATIONS);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: bytes(iv) }, key, bytes(new TextEncoder().encode(mnemonic)));
  return {
    version: 2,
    kdfIterations: PBKDF2_ITERATIONS,
    address: getAddress(addressForMnemonic(mnemonic)),
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptWallet(stored: StoredWallet, passphrase: string): Promise<string> {
  const iterations = storedKdfIterations(stored);
  const key = await deriveKey(passphrase, fromBase64(stored.salt), iterations);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(fromBase64(stored.iv)) }, key, bytes(fromBase64(stored.ciphertext)));
  const mnemonic = new TextDecoder().decode(plain);
  // Transparent upgrade: a legacy (210k) wallet that unlocks successfully
  // is re-wrapped at 600k with fresh salt/IV, same passphrase, when it is
  // the wallet currently stored on this device. Best-effort — a storage
  // failure never blocks unlocking.
  if (iterations < PBKDF2_ITERATIONS && typeof window !== "undefined") {
    try {
      const current = loadWallet();
      if (current && current.ciphertext === stored.ciphertext && current.address === stored.address) {
        saveWallet(await encryptWallet(mnemonic, passphrase, { allowLegacyPassphrase: true }));
      }
    } catch {
      // Keep the legacy record; it will retry on the next unlock.
    }
  }
  return mnemonic;
}

/** Tell the rest of the app the device wallet changed (created, restored, removed). */
function announceChange(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("pluco-wallet-changed"));
}

/** Save the encrypted wallet on this device. */
export function saveWallet(stored: StoredWallet): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  try {
    window.localStorage.removeItem("pluco.embedded.detached");
  } catch {
    // Detached flag is optional.
  }
  announceChange();
}

export function loadWallet(): StoredWallet | null {
  // During SSR there is no localStorage; return null so the page renders a
  // neutral state and hydrates from storage on the client.
  if (typeof window === "undefined") return null;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredWallet>;
    if (
      typeof parsed.address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(parsed.address) ||
      typeof parsed.salt !== "string" || !parsed.salt ||
      typeof parsed.iv !== "string" || !parsed.iv ||
      typeof parsed.ciphertext !== "string" || !parsed.ciphertext ||
      (parsed.version !== undefined && parsed.version !== 2) ||
      (parsed.kdfIterations !== undefined &&
        (typeof parsed.kdfIterations !== "number" || !Number.isInteger(parsed.kdfIterations)))
    ) return null;
    return parsed as StoredWallet;
  } catch {
    return null;
  }
}

export function hasWallet(): boolean {
  return loadWallet() !== null;
}

export function forgetWallet(): void {
  localStorage.removeItem(STORAGE_KEY);
  try {
    window.localStorage.removeItem("pluco.embedded.detached");
  } catch {
    // Detached flag is optional.
  }
  announceChange();
}

/** The decrypted wallet, for signing once the user has unlocked it. */
export async function walletFrom(stored: StoredWallet, passphrase: string): Promise<HDNodeWallet> {
  const mnemonic = await decryptWallet(stored, passphrase);
  return HDNodeWallet.fromPhrase(mnemonic);
}
