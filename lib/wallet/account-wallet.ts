/**
 * Account wallet lifecycle rules for the automatically created embedded
 * (Privy) wallet.
 *
 * Pure decisions shared by the Privy bridge and the wallet provider:
 * - which wallet on a Privy account is "the" embedded wallet (one per
 *   account, never an external wallet);
 * - when an authenticated account still has no wallet and one must be
 *   created silently (idempotent, never a duplicate);
 * - whether an authenticated embedded wallet should be attached to the
 *   session automatically, so a login brings the same wallet back.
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
  const chainId = record.chainId ?? record.chain_id;
  if (typeof chainId === "string" && /^solana/i.test(chainId)) return false;
  return true;
}

/**
 * The account's embedded wallet from Privy's connected list. External
 * wallets and Solana wallets are ignored, and when several embedded
 * wallets exist the primary (non-imported, lowest index) one wins, so the
 * address stays stable across logins.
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
 * True when the authenticated Privy user already has an embedded Ethereum
 * wallet on the account (even if the connected-wallet list has not caught
 * up yet). Used to avoid ever creating a second wallet.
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

/**
 * The "user already has an embedded wallet" race (automatic creation and a
 * manual create both ran): that is success, not an error — the existing
 * wallet is kept.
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
