/**
 * Account settings model: a plain summary of the Privy account's linked
 * sign-in methods (email, Google, passkeys, wallets) for display, and
 * which of them may be unlinked. Pure parsing over Privy's
 * linkedAccounts shape (verified against the installed
 * @privy-io/react-auth types: email{address}, google_oauth{subject,
 * email}, passkey{credentialId}, wallet{address, chainType,
 * walletClientType}).
 *
 * Unlink rules (honest, matching Privy): an account can only be
 * unlinked when another sign-in method remains; the embedded EVM and
 * Bitcoin wallets are the account wallet itself and are never offered
 * for unlink here (removing them would strand the wallet).
 */

export type LinkedAccountKind = "email" | "google" | "passkey" | "wallet";

export type LinkedAccountSummary = {
  kind: LinkedAccountKind;
  /** Display label, e.g. the email address or a truncated wallet. */
  label: string;
  /** Identifier Privy's unlink calls need (email / subject / credentialId / address). */
  id: string;
  /** True for the account's own embedded EVM/Bitcoin wallets. */
  embedded: boolean;
  /** Wallet chain type ("ethereum", "bitcoin-segwit", …) for wallets. */
  chainType?: string;
  /** Whether unlink may be offered for this row. */
  canUnlink: boolean;
  /** Why unlink is not offered, when it is not. */
  unlinkBlockedReason?: string;
};

function isEmbeddedClient(value: unknown): boolean {
  return typeof value === "string" && /^privy(-v2)?$/i.test(value.trim());
}

export function summarizeLinkedAccounts(linkedAccounts: unknown): LinkedAccountSummary[] {
  if (!Array.isArray(linkedAccounts)) return [];
  const rows: LinkedAccountSummary[] = [];
  for (const raw of linkedAccounts) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const type = typeof row.type === "string" ? row.type : "";
    if (type === "email" && typeof row.address === "string" && row.address) {
      rows.push({ kind: "email", label: row.address, id: row.address, embedded: false, canUnlink: false });
    } else if (type === "google_oauth" && typeof row.subject === "string" && row.subject) {
      rows.push({
        kind: "google",
        label: typeof row.email === "string" && row.email ? row.email : "Google account",
        id: row.subject,
        embedded: false,
        canUnlink: false,
      });
    } else if (type === "passkey" && typeof row.credentialId === "string" && row.credentialId) {
      const device = typeof row.authenticatorName === "string" && row.authenticatorName
        ? row.authenticatorName
        : typeof row.createdWithDevice === "string" && row.createdWithDevice
          ? row.createdWithDevice
          : null;
      rows.push({
        kind: "passkey",
        label: device ? "Passkey · " + device : "Passkey",
        id: row.credentialId,
        embedded: false,
        canUnlink: false,
      });
    } else if (type === "wallet" && typeof row.address === "string" && row.address) {
      const chainTypeRaw = row.chainType ?? row.chain_type;
      const chainType = typeof chainTypeRaw === "string" ? chainTypeRaw : undefined;
      const clientRaw = row.walletClientType ?? row.wallet_client_type;
      // Fail closed: the embedded EVM wallet, ANY bitcoin-* wallet (the
      // account's BTC wallet, whatever client type Privy reports for it),
      // and any wallet whose client type is missing/unknown are treated
      // as the account wallet itself and never offered for unlink.
      // Only a wallet positively identified as an external client on a
      // non-Bitcoin chain may be unlinked.
      const embedded =
        isEmbeddedClient(clientRaw) ||
        (typeof chainType === "string" && chainType.toLowerCase().startsWith("bitcoin")) ||
        !(typeof clientRaw === "string" && clientRaw.trim());
      const short = row.address.length > 14
        ? row.address.slice(0, 8) + "…" + row.address.slice(-6)
        : row.address;
      rows.push({
        kind: "wallet",
        label: (embedded ? "Account wallet · " : "Linked wallet · ") + short +
          (chainType ? " (" + chainType + ")" : ""),
        id: row.address,
        embedded,
        chainType,
        canUnlink: false,
      });
    }
  }
  // Only email/Google/passkey are sign-in methods. A linked external
  // wallet is NOT a way back into the account, so it never counts as a
  // remaining method: email + linked wallet still cannot unlink the
  // email. The linked wallet itself may always be unlinked (removing
  // it cannot strand sign-in).
  const signInMethods = rows.filter(
    (row) => row.kind === "email" || row.kind === "google" || row.kind === "passkey",
  );
  for (const row of rows) {
    if (row.embedded) {
      row.canUnlink = false;
      row.unlinkBlockedReason = "This is your account wallet itself and cannot be unlinked.";
    } else if (row.kind === "wallet") {
      row.canUnlink = true;
    } else if (signInMethods.length <= 1) {
      row.canUnlink = false;
      row.unlinkBlockedReason = "Link another sign-in method first — the last one cannot be removed.";
    } else {
      row.canUnlink = true;
    }
  }
  const order: Record<LinkedAccountKind, number> = { email: 0, google: 1, passkey: 2, wallet: 3 };
  return rows.sort((a, b) => order[a.kind] - order[b.kind] || a.label.localeCompare(b.label));
}

/**
 * Recompute one row against the CURRENT linked accounts at unlink time.
 * A summary row captured earlier (settings render, confirm step) may be
 * stale — e.g. another sign-in method was just unlinked, making this
 * one the last — so unlink must re-derive canUnlink live and use the
 * fresh row, never the captured one. Returns the fresh row when it may
 * be unlinked now, else null with the current blocked reason.
 */
export function freshUnlinkRow(
  linkedAccounts: unknown,
  row: Pick<LinkedAccountSummary, "kind" | "id">,
): { row: LinkedAccountSummary | null; blockedReason: string } {
  const fresh = summarizeLinkedAccounts(linkedAccounts).find(
    (candidate) => candidate.kind === row.kind && candidate.id === row.id,
  );
  if (!fresh) return { row: null, blockedReason: "That account is no longer linked. Nothing changed." };
  if (!fresh.canUnlink) {
    return { row: null, blockedReason: fresh.unlinkBlockedReason || "That account cannot be unlinked." };
  }
  return { row: fresh, blockedReason: "" };
}

export function hasLinkedKind(rows: LinkedAccountSummary[], kind: LinkedAccountKind): boolean {
  return rows.some((row) => row.kind === kind);
}

/**
 * Plain-language mapping for link/unlink failures. Privy dashboard
 * configuration (a login method disabled for the app) and user
 * cancellation are the common cases; both are stated honestly instead
 * of a raw SDK error.
 */
export function linkErrorMessage(error: unknown, action: string): string {
  const code = typeof error === "string"
    ? error
    : (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const haystack = (String(code ?? "") + " " + message).toLowerCase();
  if (/exited|cancel|closed|denied|reject/.test(haystack)) {
    return action + " was cancelled. Nothing changed.";
  }
  if (/not enabled|disabled|not allowed|invalid_login_method|login method/.test(haystack)) {
    return action + " is not enabled for this app in the sign-in project settings, so it cannot be completed here. Nothing changed.";
  }
  if (/already/.test(haystack)) {
    return "That account is already linked. Nothing changed.";
  }
  if (/last|only account|at least one/.test(haystack)) {
    return "That is the last sign-in method on this account and cannot be removed. Link another method first.";
  }
  return message
    ? action + " did not complete: " + message
    : action + " did not complete. Nothing changed — try again.";
}
