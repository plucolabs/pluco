/**
 * Account wallets manager model: every wallet on the signed-in PLUCO
 * account — embedded EVM wallets (the original plus any additional
 * ones the user created), external wallets linked/imported through a
 * wallet app (MetaMask, Coinbase, WalletConnect), and the Bitcoin
 * wallet. Pure parsing over Privy's linkedAccounts shape.
 *
 * Safety rules:
 * - Embedded wallets are never removable here (removing one could
 *   strand its assets; export recovery first, outside this flow).
 * - External linked wallets may be removed; removal only unlinks
 *   them from the account, assets stay in the wallet app.
 * - Switching the active wallet is EVM-only; Bitcoin is managed in
 *   the wallet page, not switched here.
 * - No seed phrase or private key is ever handled by PLUCO: importing
 *   an existing wallet happens inside the wallet app, then linking.
 */

export type AccountWalletKind = "embedded" | "external" | "bitcoin";

export type AccountWalletSummary = {
  address: string;
  kind: AccountWalletKind;
  /** e.g. "Account wallet", "Additional wallet", "MetaMask", "Bitcoin". */
  label: string;
  shortAddress: string;
  active: boolean;
  canSwitch: boolean;
  canRemove: boolean;
  removeBlockedReason?: string;
};

const CLIENT_LABELS: Record<string, string> = {
  metamask: "MetaMask",
  coinbase_wallet: "Coinbase Wallet",
  coinbase: "Coinbase Wallet",
  wallet_connect: "WalletConnect",
  rainbow: "Rainbow",
  phantom: "Phantom",
};

function short(address: string): string {
  return address.length > 14 ? address.slice(0, 8) + "…" + address.slice(-6) : address;
}

function isEmbeddedClient(value: unknown): boolean {
  return typeof value === "string" && /^privy(-v2)?$/i.test(value.trim());
}

export function summarizeAccountWallets(
  linkedAccounts: unknown,
  activeAddress: string | null | undefined,
): AccountWalletSummary[] {
  if (!Array.isArray(linkedAccounts)) return [];
  const active = (activeAddress ?? "").toLowerCase();
  const seen = new Set<string>();
  const embedded: AccountWalletSummary[] = [];
  const external: AccountWalletSummary[] = [];
  const bitcoin: AccountWalletSummary[] = [];
  for (const raw of linkedAccounts) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    if (row.type !== "wallet" || typeof row.address !== "string" || !row.address) continue;
    const key = row.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const chainTypeRaw = row.chainType ?? row.chain_type;
    const chainType = typeof chainTypeRaw === "string" ? chainTypeRaw.toLowerCase() : "";
    const clientRaw = row.walletClientType ?? row.wallet_client_type;
    const client = typeof clientRaw === "string" ? clientRaw.trim().toLowerCase() : "";
    const isActive = key === active;
    if (chainType.startsWith("bitcoin")) {
      bitcoin.push({
        address: row.address, kind: "bitcoin", label: "Bitcoin wallet",
        shortAddress: short(row.address), active: false, canSwitch: false, canRemove: false,
        removeBlockedReason: "Your account Bitcoin wallet cannot be removed here.",
      });
    } else if (isEmbeddedClient(client) || !client) {
      // Fail closed like linked-accounts: unknown client = account
      // wallet itself, never removable.
      embedded.push({
        address: row.address, kind: "embedded",
        label: embedded.length === 0 ? "Account wallet" : "Additional wallet",
        shortAddress: short(row.address), active: isActive, canSwitch: true, canRemove: false,
        removeBlockedReason: "Embedded wallets stay on your account so assets are never stranded. Export recovery from the wallet page if you need it elsewhere.",
      });
    } else {
      external.push({
        address: row.address, kind: "external",
        label: CLIENT_LABELS[client] ?? "Linked wallet",
        shortAddress: short(row.address), active: isActive, canSwitch: true, canRemove: true,
      });
    }
  }
  return [...embedded, ...external, ...bitcoin];
}

/**
 * Pick which connected wallet is active: the user's saved choice when
 * it is still connected (embedded or linked external EVM), else the
 * primary embedded wallet. Never picks Bitcoin/Solana rows.
 */
export function chooseActiveWallet<T extends { address?: unknown; chainType?: unknown; chain_type?: unknown }>(
  wallets: readonly T[] | null | undefined,
  preferredAddress: string | null | undefined,
  primary: T | null,
): T | null {
  if (!Array.isArray(wallets) || !wallets.length) return primary;
  const preferred = (preferredAddress ?? "").toLowerCase();
  if (preferred) {
    const match = wallets.find((wallet) => {
      if (typeof wallet.address !== "string" || wallet.address.toLowerCase() !== preferred) return false;
      const chain = wallet.chainType ?? wallet.chain_type;
      return typeof chain !== "string" || chain.toLowerCase() === "ethereum" || chain.toLowerCase() === "";
    });
    if (match) return match;
  }
  return primary;
}
