/**
 * Account wallet lifecycle rules for the automatically created embedded
 * (Privy) wallets.
 *
 * Pure decisions shared by the Privy bridge and the wallet provider:
 * - which wallet on a Privy account is "the" embedded wallet (one per
 *   account, never an external wallet);
 * - when an authenticated account still has no wallet and one must be
 *   created silently (idempotent, never a duplicate);
 * - whether an authenticated embedded wallet should be attached to the
 *   session automatically, so a login brings the same wallet back;
 * - the account's ONE Bitcoin wallet (Privy extended-chain
 *   bitcoin-segwit): detected from the account's linked accounts and
 *   created silently once when missing — never a second one.
 *
 * No React and no Privy SDK import: everything here is unit tested.
 */

export type EmbeddedWalletLike = {
  address: string;
  walletClientType?: string | null;
  chainType?: string | null;
  walletIndex?: number | null;
  imported?: boolean;
};

export type SelectedWalletLike = {
  rdns?: string | null;
  address?: string | null;
};

const EMBEDDED_WALLET_CLIENTS = ["privy", "privy-v2"];

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const BITCOIN_ADDRESS_PATTERN = /^(bc1[a-zA-HJ-NP-Z0-9]{11,71}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/;

/** True when a wallet client type is Privy's own embedded wallet. */
export function isEmbeddedWalletClient(value: unknown): boolean {
  return (
    typeof value === "string" &&
    EMBEDDED_WALLET_CLIENTS.includes(value.toLowerCase())
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function isEthereum(record: Record<string, unknown>): boolean {
  const chainType = record.chainType ?? record.chain_type;
  if (typeof chainType === "string" && chainType.toLowerCase() === "solana") return false;
  if (typeof chainType === "string" && chainType.toLowerCase().startsWith("bitcoin")) return false;
  const chainId = record.chainId ?? record.chain_id;
  if (typeof chainId === "string" && /^solana/i.test(chainId)) return false;
  return true;
}

/**
 * The account's embedded wallet from Privy's connected list. External
 * wallets, Solana wallets and Bitcoin wallets are ignored, and when
 * several embedded wallets exist the primary (non-imported, lowest
 * index) one wins, so the address stays stable across logins.
 */
export function primaryEmbeddedWallet<T extends EmbeddedWalletLike>(
  wallets: readonly T[] | null | undefined,
): T | null {
  if (!Array.isArray(wallets)) return null;
  const candidates = wallets.filter((wallet) => {
    const record = asRecord(wallet);
    if (!record) return false;
    return (
      isEmbeddedWalletClient(record.walletClientType ?? record.wallet_client_type) &&
      typeof record.address === "string" &&
      ADDRESS_PATTERN.test(record.address) &&
      isEthereum(record)
    );
  });
  if (!candidates.length) return null;
  return [...candidates].sort((a, b) => {
    if (Boolean(a.imported) !== Boolean(b.imported)) return a.imported ? 1 : -1;
    const ai = typeof a.walletIndex === "number" ? a.walletIndex : 0;
    const bi = typeof b.walletIndex === "number" ? b.walletIndex : 0;
    return ai - bi;
  })[0];
}

/**
 * True when the authenticated Privy user already has an embedded
 * Ethereum wallet on the account (even if the connected-wallet list has
 * not caught up yet). Used to avoid ever creating a second wallet.
 */
export function hasEmbeddedWalletOnUser(
  linkedAccounts: readonly unknown[] | null | undefined,
): boolean {
  if (!Array.isArray(linkedAccounts)) return false;
  return linkedAccounts.some((account) => {
    const record = asRecord(account);
    if (!record || record.type !== "wallet") return false;
    return (
      isEmbeddedWalletClient(record.walletClientType ?? record.wallet_client_type) &&
      typeof record.address === "string" &&
      ADDRESS_PATTERN.test(record.address) &&
      isEthereum(record)
    );
  });
}

export type BitcoinWalletInfo = {
  address: string;
  /** Compressed secp256k1 public key (hex) when Privy reports one. */
  publicKey: string | null;
};

/**
 * The account's ONE Bitcoin wallet (Privy extended-chain SegWit wallet)
 * from the user's linked accounts, with its public key so the
 * bitcoin-segwit (P2WPKH) signing flow can verify the address it signs
 * for. Bitcoin wallets are a different chain type from the EVM embedded
 * wallet and never replace it.
 */
export function bitcoinWalletFromUser(
  linkedAccounts: readonly unknown[] | null | undefined,
): BitcoinWalletInfo | null {
  if (!Array.isArray(linkedAccounts)) return null;
  for (const account of linkedAccounts) {
    const record = asRecord(account);
    if (!record || record.type !== "wallet") continue;
    const chainType = String(record.chainType ?? record.chain_type ?? "").toLowerCase();
    // SegWit only, never taproot: the signing flow is BIP143 P2WPKH, so a
    // taproot (bc1p…) address cannot be spent from here. Preferring a
    // segwit wallet wherever it sits in the list — and returning null for
    // a taproot-only account so a segwit wallet is created instead —
    // keeps the receive address shown to the user spendable.
    if (chainType !== "bitcoin-segwit") continue;
    if (typeof record.address !== "string" || !BITCOIN_ADDRESS_PATTERN.test(record.address) || !/^bc1q[a-z0-9]{38}$/.test(record.address)) continue;
    const rawKey = record.publicKey ?? record.public_key;
    const key = typeof rawKey === "string" ? rawKey.trim().replace(/^0x/i, "") : "";
    return {
      address: record.address,
      publicKey: /^(02|03)[0-9a-fA-F]{64}$/.test(key) ? key : null,
    };
  }
  return null;
}

/** The account's ONE Bitcoin wallet address, or null when it has none. */
export function bitcoinWalletAddressFromUser(
  linkedAccounts: readonly unknown[] | null | undefined,
): string | null {
  return bitcoinWalletFromUser(linkedAccounts)?.address ?? null;
}

export function hasBitcoinWalletOnUser(linkedAccounts: readonly unknown[] | null | undefined): boolean {
  return bitcoinWalletAddressFromUser(linkedAccounts) !== null;
}

export type CreateEmbeddedWalletInput = {
  ready: boolean;
  authenticated: boolean;
  walletsReady: boolean;
  hasEmbeddedInWallets: boolean;
  hasEmbeddedOnUser: boolean;
  alreadyAttempted: boolean;
};

/**
 * Create an embedded wallet only for a signed-in account that has none.
 * A wallet already on the account is never replaced or duplicated.
 */
export function shouldCreateEmbeddedWallet(input: CreateEmbeddedWalletInput): boolean {
  if (!input.ready || !input.authenticated || !input.walletsReady) return false;
  if (input.hasEmbeddedInWallets || input.hasEmbeddedOnUser) return false;
  return !input.alreadyAttempted;
}

export type CreateBitcoinWalletInput = {
  ready: boolean;
  authenticated: boolean;
  walletsReady: boolean;
  hasBitcoinOnUser: boolean;
  alreadyAttempted: boolean;
};

/**
 * The same idempotent rule for the account's ONE Bitcoin wallet: create
 * it silently once for a signed-in account that has none, never a second.
 */
export function shouldCreateBitcoinWallet(input: CreateBitcoinWalletInput): boolean {
  if (!input.ready || !input.authenticated || !input.walletsReady) return false;
  if (input.hasBitcoinOnUser) return false;
  return !input.alreadyAttempted;
}

/**
 * The "user already has an embedded wallet" race (automatic creation and
 * a manual create both ran): that is success, not an error — the
 * existing wallet is kept. Covers the Bitcoin wallet's "already exists"
 * errors from the extended-chain creation too.
 */
export function isEmbeddedWalletAlreadyExistsError(error: unknown): boolean {
  const record = asRecord(error);
  const code = String(record?.code ?? record?.errorCode ?? "").toLowerCase();
  if (/already.?exists|already.?has|wallet_exists|embedded_wallet_exists/.test(code)) return true;
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : String(record?.message ?? "");
  return /already\s+(has|have|owns)\b.*\bwallet|wallet\b.*\balready\s+exists|already\s+exists.*\bwallet/i.test(
    message,
  );
}

/**
 * Bitcoin wallet creation failure classes. "config" means the Privy app
 * is not set up for extended-chain Bitcoin wallets (retrying will not
 * help until the operator enables it); "transient" is network/timeout/
 * rate-limit/unknown and must stay retryable instead of marking Bitcoin
 * unavailable for the whole session.
 */
export type BitcoinWalletCreationFailure = "already-exists" | "config" | "transient";

export function classifyBitcoinWalletCreationError(error: unknown): BitcoinWalletCreationFailure {
  if (isEmbeddedWalletAlreadyExistsError(error)) return "already-exists";
  const record = asRecord(error);
  const code = String(record?.code ?? record?.errorCode ?? record?.status ?? "").toLowerCase();
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : String(record?.message ?? "");
  const haystack = code + " " + message.toLowerCase();
  if (
    /extended.?chain|bitcoin.*(not enabled|disabled|not allowed|not configured|unsupported)|not enabled.*bitcoin|invalid_chain_type|chain_type.*(invalid|unsupported|not allowed)|wallet.*creation.*(disabled|not allowed)|feature.*(disabled|not enabled)/.test(haystack)
  ) {
    return "config";
  }
  return "transient";
}

/** How long a started Privy login may auto-attach the embedded wallet. */
export const PRIVY_LOGIN_INTENT_TTL_MS = 30 * 60_000;

/** Persisted login intent is its start timestamp (ms), nothing else. */
export function serializePrivyLoginIntent(startedAtMs: number): string {
  return String(Math.floor(startedAtMs));
}

/**
 * Parse a persisted login intent: active only with a real timestamp
 * inside the TTL. Legacy "1" flags (no timestamp, unknown age) and
 * future/stale values are expired, never a permanent auto-attach grant.
 */
export function privyLoginIntentActive(value: string | null | undefined, nowMs: number): boolean {
  if (!value || !/^\d{10,}$/.test(value.trim())) return false;
  const startedAt = Number(value.trim());
  if (!Number.isFinite(startedAt) || startedAt <= 0) return false;
  if (startedAt > nowMs + 60_000) return false;
  return nowMs - startedAt <= PRIVY_LOGIN_INTENT_TTL_MS;
}

export type AttachEmbeddedSessionInput = {
  /** Address Privy reports for the authenticated account's embedded wallet. */
  embeddedAddress: string | null;
  /** Wallet currently selected in the app, if any. */
  selected: SelectedWalletLike | null;
  /** Wallet remembered in this browser, if any. */
  storedRdns: string | null;
  /** The user started a Privy login in this session. */
  loginRequested: boolean;
  /** An explicit disconnect here has not finished signing out yet. */
  suppressed: boolean;
};

/**
 * Decide whether the authenticated embedded wallet should be attached to
 * the session. Signing in to the account is signing in to its wallet: the
 * existing wallet is re-attached (same address), and it is never replaced.
 * A wallet the user explicitly chose (a wallet app, or the remembered one)
 * is not hijacked; an explicit disconnect suppresses re-attaching only
 * until the Privy sign-out completes.
 */
export function shouldAttachEmbeddedSession(input: AttachEmbeddedSessionInput): boolean {
  if (!input.embeddedAddress || !ADDRESS_PATTERN.test(input.embeddedAddress)) return false;
  if (input.suppressed) return false;
  // An explicit "sign in with email / Google / passkey" always attaches it.
  if (input.loginRequested) return true;
  const selected = input.selected;
  if (selected) {
    if (isEmbeddedWalletClient(selected.rdns) || selected.rdns === "privy") {
      // Already on the embedded wallet: only a different address is news.
      return (selected.address ?? "").toLowerCase() !== input.embeddedAddress.toLowerCase();
    }
    return false;
  }
  // A remembered wallet app is the user's choice; let its restore run.
  if (input.storedRdns && input.storedRdns !== "privy") return false;
  return true;
}
