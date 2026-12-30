# PLUCO account identity

PLUCO runs as a server-rendered Next.js app on Cloudflare Workers
(https://pluco.vectolith.workers.dev, via OpenNext; see `docs/hosting.md`).
PLUCO has ONE kind of account: the wallet. There is no account type or role,
no separate creator account and no approval gate — the same account collects
and creates at will.

## Privy embedded wallet (email / Google / passkey)

- "Continue with email", Google and passkey sign-in run through Privy
  (`@privy-io/react-auth`), bridged in `components/account/privy-bridge.tsx`
  and wired into the wallet state in `components/account/wallet-provider.tsx`.
- Privy auto-creates a self-custodial embedded EVM wallet for the account.
  PLUCO never sees or holds its keys; there is no Privy app secret in the
  browser — only the public App ID (`NEXT_PUBLIC_PRIVY_APP_ID`, or
  `privyAppId` in `public/config.json`).
- The bridge is dynamically imported only when a public Privy App ID is
  configured, keeping the SDK out of the initial bundle.

## Uploads: the same wallet, via Sign-In with Ethereum

- The gate (`components/account/account-gate.tsx`), Creator Studio, launch,
  mint and sell all gate on the connected wallet account — there is no
  separate email/password sign-in screen.
- Artwork and collection-profile uploads need a Supabase Storage session.
  `lib/wallet-session.ts` obtains one for the SAME wallet: the wallet signs
  one EIP-4361 message (no transaction, no gas) and
  `supabase.auth.signInWithWeb3` verifies it, creating/using a Supabase user
  whose `web3` identity is keyed by the wallet address. No password, no
  email. `lib/account-identity.ts` holds the message and link rules.
- Enable the **Web3 (Ethereum)** provider on the Supabase project
  (Authentication → Providers → Web3 Wallet, or
  `[auth.web3.ethereum] enabled = true`). Without it, uploads fail with a
  clear message and everything else still works.
- `supabase/migrations/20261230000100_pluco_wallet_account.sql` restricts
  storage writes to wallet accounts in their own uid folder
  (`public.pluco_is_wallet_account()`), so a legacy email/password Supabase
  session can no longer write.
- The Supabase client in `lib/supabase.ts` carries the public URL and
  publishable key only — no service-role key belongs in browser code.
- Logging (privacy): see `app/legal/page.tsx`.

## Legacy creator accounts

Email/password Supabase accounts from before this change are not deleted,
and every file they uploaded stays public at its existing URL. There is no
separate creator login anymore; those users sign in with the wallet login
using the same email (or Google) and a wallet is created — Studio then shows
the collections tied to their wallet address.

## External wallets

Coinbase Wallet, MetaMask and WalletConnect connect through their direct
SDKs (`lib/wallet-apps.ts`, `components/account/walletconnect-modal.tsx`) —
there is no Reown/AppKit integration. A legacy device wallet
(`components/account/embedded-wallet-setup.tsx`, `lib/wallet/`) can still be
unlocked or restored from its seed phrase for recovery; new wallets come
from Privy sign-in instead.

A connected wallet is used for the session and signs its own transactions;
the upload session is bound to that wallet by the signed Sign-In with
Ethereum message, never by trusting a connected address alone.
Disconnecting the wallet signs out of the upload session on that browser.

## Optional self-hosted Keycloak scaffold

The Keycloak and PostgreSQL files in this directory (`compose.yaml`,
`pluco-realm.json`, whose origins point at the Workers hostname) are an
optional, self-hosted identity-service scaffold. They are not used by the
deployed website and must not be presented as an active authentication
path. Do not start or expose this stack as a replacement without
implementing and verifying a complete OIDC authorization-code flow with
PKCE, callback handling, account linking rules, and production operations:
persistent storage, public HTTPS, backups, updates, monitoring, and an
incident-response plan. Pin container images to reviewed digests; configure
a trusted reverse proxy, verified SMTP, MFA for administrators, and tested
recovery procedures. Never expose the database or Keycloak's loopback port
publicly, and never put provider credentials or administrator passwords in
`NEXT_PUBLIC_*`.

Before switching providers, document the migration and account-linking plan
and prove that existing wallets retain access without accidental account
duplication or takeover.
