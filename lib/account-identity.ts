/**
 * PLUCO has ONE kind of account: the wallet. Anyone who signs in with a
 * wallet (a Privy email/Google/passkey sign-in with its automatically
 * created embedded wallet, or a connected wallet app) can collect and
 * create at will — there is no separate creator account, no role and no
 * approval gate.
 *
 * These are the pure identity rules shared by the browser session bridge
 * and the tests: wallet-address validation, the EIP-4361 (Sign-In with
 * Ethereum) message Supabase Auth verifies, and the local link between a
 * wallet address and its Supabase wallet account.
 *
 * No React, no Supabase and no ethers import: every function here is unit
 * tested directly in Node.
 */

export type WalletAccountLink = {
  /** Lowercase 0x wallet address. */
  address: string;
  /** Supabase Auth user id created by the wallet's Sign-In with Ethereum. */
  userId: string;
};

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const DOMAIN_PATTERN = /^[A-Za-z0-9.-]+(?::\d{1,5})?$/;
const NONCE_PATTERN = /^[A-Za-z0-9]{8,}$/;

/** A usable wallet address: 0x + 40 hex characters, not the burn address. */
export function isValidWalletAddress(value: unknown): value is string {
  return (
    typeof value === "string" &&
    ADDRESS_PATTERN.test(value) &&
    value.toLowerCase() !== ZERO_ADDRESS
  );
}

/** Lowercase account key for a wallet address, or null when invalid. */
export function normalizeWalletAddress(value: unknown): string | null {
  if (!isValidWalletAddress(value)) return null;
  return value.toLowerCase();
}

export type SiweMessageInput = {
  /** Host that serves the app, e.g. pluco.vectolith.workers.dev. */
  domain: string;
  /** Wallet address, EIP-55 checksummed (as ethers getAddress returns). */
  address: string;
  /** Human-readable reason the wallet is asked to sign; shown in the wallet. */
  statement?: string;
  /** Origin of the page the sign-in happens on. */
  uri: string;
  chainId: number;
  nonce: string;
  /** ISO-8601 timestamp. */
  issuedAt: string;
  /** ISO-8601 timestamp; the message is rejected after this. */
  expirationTime?: string;
};

function validTimestamp(value: string): boolean {
  return typeof value === "string" && value.length > 0 && Number.isFinite(Date.parse(value));
}

function validPublicOrigin(uri: string): boolean {
  try {
    const url = new URL(uri);
    if (url.username || url.password || url.hash) return false;
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Build an EIP-4361 Sign-In with Ethereum message. Supabase Auth verifies
 * the signature against the address in this message and issues a normal
 * session for the wallet's account — no password and no email involved.
 */
export function buildSiweMessage(input: SiweMessageInput): string {
  const domain = input.domain.trim();
  if (!DOMAIN_PATTERN.test(domain) || domain.length > 253) {
    throw new Error("That domain cannot be used for wallet sign-in.");
  }
  if (!ADDRESS_PATTERN.test(input.address) || input.address.toLowerCase() === ZERO_ADDRESS) {
    throw new Error("That is not a valid wallet address.");
  }
  if (!validPublicOrigin(input.uri)) {
    throw new Error("Wallet sign-in needs an https site address (or localhost for development).");
  }
  if (!Number.isInteger(input.chainId) || input.chainId <= 0) {
    throw new Error("Wallet sign-in needs a valid chain id.");
  }
  if (!NONCE_PATTERN.test(input.nonce)) {
    throw new Error("Wallet sign-in needs a nonce of at least 8 letters or digits.");
  }
  if (!validTimestamp(input.issuedAt)) {
    throw new Error("Wallet sign-in needs a valid issue time.");
  }
  if (input.expirationTime !== undefined && !validTimestamp(input.expirationTime)) {
    throw new Error("Wallet sign-in needs a valid expiration time.");
  }
  const lines = [
    `${domain} wants you to sign in with your Ethereum account:`,
    input.address,
    "",
  ];
  const statement = input.statement?.trim();
  if (statement) {
    lines.push(statement, "");
  }
  lines.push(
    `URI: ${input.uri}`,
    "Version: 1",
    `Chain ID: ${input.chainId}`,
    `Nonce: ${input.nonce}`,
    `Issued At: ${input.issuedAt}`,
  );
  if (input.expirationTime) lines.push(`Expiration Time: ${input.expirationTime}`);
  return lines.join("\n");
}

const NONCE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** Alphanumeric nonce (EIP-4361 requires at least 8) from random bytes. */
export function nonceFromBytes(bytes: Uint8Array | ArrayLike<number>): string {
  const list = Array.from(bytes);
  if (list.length < 8) throw new Error("A sign-in nonce needs at least 8 random bytes.");
  return list
    .map((byte) => NONCE_ALPHABET[Math.abs(Math.trunc(Number(byte))) % NONCE_ALPHABET.length])
    .join("");
}

/** Validate a stored wallet↔account link (localStorage JSON). */
export function parseWalletLink(raw: string | null | undefined): WalletAccountLink | null {
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    const address = normalizeWalletAddress(record.address);
    const userId = record.userId;
    if (!address || typeof userId !== "string" || !userId || userId.length > 64 || userId.includes("/")) {
      return null;
    }
    return { address, userId };
  } catch {
    return null;
  }
}

export function serializeWalletLink(link: WalletAccountLink): string {
  return JSON.stringify({ address: link.address.toLowerCase(), userId: link.userId });
}

/** True only when the stored link names this wallet and this Supabase user. */
export function walletLinkMatches(
  link: WalletAccountLink | null,
  address: string | null | undefined,
  userId: string | null | undefined,
): boolean {
  const wallet = normalizeWalletAddress(address);
  return Boolean(link && wallet && userId && link.address === wallet && link.userId === userId);
}

/**
 * The wallet address of a Supabase Web3 identity (provider "web3"), compared
 * case-insensitively. Supabase Auth returns the address nested at
 * identity_data.custom_claims.address, with identity_data.sub and the
 * identity id both shaped "web3:ethereum:0x…" (verified live 2026-12-30);
 * flat identity_data.address is also accepted. null when the session is not
 * a wallet account or belongs to a different wallet — callers fail closed.
 */
export function walletIdentityAddress(
  identities:
    | readonly {
        id?: string | null;
        provider?: string | null;
        identity_data?: Record<string, unknown> | null;
      }[]
    | null
    | undefined,
): string | null {
  if (!Array.isArray(identities)) return null;
  for (const identity of identities) {
    if (!identity || identity.provider !== "web3") continue;
    const data = identity.identity_data ?? {};
    const claims =
      data.custom_claims && typeof data.custom_claims === "object"
        ? (data.custom_claims as Record<string, unknown>)
        : {};
    const fromSub = (value: unknown): unknown =>
      typeof value === "string" && value.startsWith("web3:ethereum:")
        ? value.slice("web3:ethereum:".length)
        : undefined;
    const candidates = [
      claims.address,
      data.address,
      data.wallet_address,
      fromSub(data.sub),
      fromSub(identity.id),
    ];
    for (const address of candidates) {
      if (isValidWalletAddress(address)) return (address as string).toLowerCase();
    }
  }
  return null;
}
