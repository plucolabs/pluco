"use client";

/**
 * Account settings + linked accounts (OpenSea-style): the sign-in
 * methods linked to the account wallet — email, Google, passkeys and
 * wallets — with link/unlink controls through Privy. Only the embedded
 * email/Google/passkey session has an account to manage; an external
 * wallet connection says so honestly instead of showing someone else's
 * linked accounts. Adding a passkey stays available here even after
 * the post-login prompt was dismissed.
 */

import { useState, useSyncExternalStore } from "react";
import { Fingerprint, Loader2, Mail, Wallet } from "lucide-react";
import { GoogleIcon, MetaMaskIcon } from "@/components/ui/brand-icons";
import { useWallet } from "@/components/account/wallet-provider";
import { hasLinkedKind, type LinkedAccountSummary } from "@/lib/wallet/linked-accounts";
import { metamaskDappDeepLink } from "@/lib/wallet/link-wallet";

const KIND_LABEL: Record<LinkedAccountSummary["kind"], string> = {
  email: "Email",
  google: "Google",
  passkey: "Passkey",
  wallet: "Wallet",
};

export function AccountSettings() {
  const { account, isEmbeddedWallet, linkedAccounts, linkError, linkAccount, unlinkAccount } = useWallet();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Mobile fallback: open this page inside the MetaMask app browser,
  // where its wallet is injected and linking cannot hang waiting for
  // a WalletConnect deep link that never arrives.
  const metamaskLink = useSyncExternalStore(
    () => () => {},
    () => metamaskDappDeepLink(window.location.href),
    () => null,
  );

  if (!account) {
    return (
      <div>
        <h2 className="text-[16px] font-semibold text-paper">Account settings</h2>
        <p className="mt-1.5 text-[12px] leading-6 text-mute">
          Sign in with email, Google or a passkey to manage the sign-in methods linked to your account wallet.
        </p>
      </div>
    );
  }
  if (!isEmbeddedWallet) {
    return (
      <div>
        <h2 className="text-[16px] font-semibold text-paper">Account settings</h2>
        <p className="mt-1.5 text-[12px] leading-6 text-mute">
          You are connected with an external wallet app, which has no PLUCO account sign-in methods to manage.
          Connect your email, Google or passkey account wallet to link or unlink sign-in methods, add a passkey,
          or manage linked wallets.
        </p>
      </div>
    );
  }

  const hasEmail = hasLinkedKind(linkedAccounts, "email");
  const hasGoogle = hasLinkedKind(linkedAccounts, "google");
  const hasPasskey = hasLinkedKind(linkedAccounts, "passkey");

  async function unlink(row: LinkedAccountSummary) {
    if (busyId) return;
    setConfirmId(null);
    setBusyId(row.kind + ":" + row.id);
    setNotice(null);
    setFailure(null);
    try {
      await unlinkAccount(row);
      setNotice(KIND_LABEL[row.kind] + " unlinked. Your wallet and assets are unchanged.");
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "Unlinking did not complete. Nothing changed.");
    } finally {
      setBusyId(null);
    }
  }

  const linkButton = "btn-secondary inline-flex min-h-11 items-center gap-1.5 text-[12px]";

  return (
    <div>
      <h2 className="text-[16px] font-semibold text-paper">Account settings</h2>
      <p className="mt-1.5 text-[12px] leading-6 text-mute">
        Sign-in methods linked to this account. Any of them signs you back into the same wallet; linking another
        method never creates a new wallet.
      </p>

      {linkedAccounts.length ? (
        <ul className="mt-4 divide-y divide-line rounded-xl border border-line bg-ink px-4">
          {linkedAccounts.map((row) => (
            <li key={row.kind + ":" + row.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="min-w-0">
                <span className="block text-[12px] font-medium text-paper">{KIND_LABEL[row.kind]}</span>
                <span className="block break-all text-[11.5px] leading-5 text-mute">{row.label}</span>
                {!row.canUnlink && row.unlinkBlockedReason ? (
                  <span className="block text-[11px] leading-5 text-faint">{row.unlinkBlockedReason}</span>
                ) : null}
              </span>
              {row.canUnlink && confirmId !== row.kind + ":" + row.id ? (
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => { setConfirmId(row.kind + ":" + row.id); setNotice(null); setFailure(null); }}
                  className="btn-secondary inline-flex min-h-11 shrink-0 items-center gap-1.5 text-[12px] disabled:opacity-50"
                >
                  Unlink
                </button>
              ) : null}
              {row.canUnlink && confirmId === row.kind + ":" + row.id ? (
                <span className="flex shrink-0 flex-wrap items-center gap-2">
                  <span role="alert" className="text-[11.5px] leading-5 text-gold">
                    Unlink this {KIND_LABEL[row.kind].toLowerCase()}? You will no longer be able to sign in with it.
                  </span>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void unlink(row)}
                    className="btn-secondary inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50"
                  >
                    {busyId === row.kind + ":" + row.id
                      ? <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                      : null}
                    Confirm unlink
                  </button>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => setConfirmId(null)}
                    className="btn-secondary inline-flex min-h-11 items-center text-[12px] disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p role="status" className="mt-4 text-[12px] leading-6 text-mute">
          Reading linked sign-in methods…
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {!hasEmail ? (
          <button type="button" className={linkButton} onClick={() => linkAccount("email")}>
            <Mail size={13} aria-hidden="true" /> Link email
          </button>
        ) : null}
        {!hasGoogle ? (
          <button type="button" className={linkButton} onClick={() => linkAccount("google")}>
            <GoogleIcon size={14} /> Link Google
          </button>
        ) : null}
        <button type="button" className={linkButton} onClick={() => linkAccount("passkey")}>
          <Fingerprint size={13} aria-hidden="true" /> {hasPasskey ? "Add another passkey" : "Add a passkey"}
        </button>
        <button type="button" className={linkButton} onClick={() => linkAccount("wallet")}>
          <Wallet size={13} aria-hidden="true" /> Link a wallet
        </button>
        {metamaskLink ? (
          <a className={linkButton} href={metamaskLink}>
            <MetaMaskIcon size={14} /> Open in MetaMask app
          </a>
        ) : null}
      </div>
      <p className="mt-2 text-[11px] leading-5 text-faint">
        A passkey can be added here at any time, including after dismissing the prompt shown after sign-in.
        If a method is not enabled in the sign-in project settings, linking it will say so and nothing changes.
        Linking MetaMask on your phone opens the MetaMask app to approve — keep it installed and unlocked.
        If it waits without opening, close the prompt and use “Open in MetaMask app” to link inside MetaMask instead.
      </p>

      {linkError ? <p role="alert" className="mt-3 text-[12px] leading-5 text-gold">{linkError}</p> : null}
      {failure ? <p role="alert" className="mt-3 text-[12px] leading-5 text-gold">{failure}</p> : null}
      {notice ? <p role="status" className="mt-3 text-[12px] leading-5 text-body">{notice}</p> : null}
    </div>
  );
}
