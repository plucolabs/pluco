# PLUCO account identity

PLUCO runs as a server-rendered Next.js app on Cloudflare Workers
(https://pluco.vectolith.workers.dev, via OpenNext; see `docs/hosting.md`).
Two sign-in systems are live, and they are separate identities:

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

## Supabase Auth (PLUCO email/password accounts)

- Email/password accounts use Supabase Auth. The browser client is
  `lib/supabase.ts` (public URL and publishable key only — no service-role
  key belongs in browser code), and `components/account/account-gate.tsx`
  restores sessions, signs users in, and creates accounts.
- Configure email confirmation, password policy, leaked-password protection,
  SMTP, and recovery behavior in the Supabase project. Test sign-up,
  confirmation, sign-in, session restoration, recovery, and sign-out before
  changing account flows.

## External wallets

Coinbase Wallet, MetaMask and WalletConnect connect through their direct
SDKs (`lib/wallet-apps.ts`, `components/account/walletconnect-modal.tsx`) —
there is no Reown/AppKit integration. A legacy device wallet
(`components/account/embedded-wallet-setup.tsx`, `lib/wallet/`) can still be
unlocked or restored from its seed phrase for recovery; new wallets come
from Privy sign-in instead.

A PLUCO account and a connected wallet are separate identities. Signing in
does not by itself prove ownership of an external wallet or authorize
marketplace transactions; every transaction is signed by the wallet the user
chooses. Any future wallet linking must verify a one-time wallet signature
challenge rather than trusting a connected address alone.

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
and prove that existing Supabase and Privy users can retain access without
accidental account duplication or takeover.
