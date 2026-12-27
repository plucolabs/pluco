# Accounts and wallets

PLUCO has three ways to hold a wallet, plus PLUCO email/password accounts.
They are separate identities: signing in does not by itself prove ownership
of an external wallet, and every transaction is signed by the wallet the
user chooses. PLUCO never holds user keys or funds in any of them.

## Privy embedded wallet (email / Google / passkey)

The main sign-in path. "Continue with email", Google or a passkey runs
through Privy (`@privy-io/react-auth`, bridged in
`components/account/privy-bridge.tsx`), which auto-creates a self-custodial
embedded EVM wallet for the account.

- Custody: the wallet is Privy's embedded wallet, controlled through the
  user's Privy sign-in. PLUCO never sees or holds its keys, and only the
  public Privy App ID is configured in the browser
  (`NEXT_PUBLIC_PRIVY_APP_ID` or `privyAppId` in `public/config.json`) —
  no app secret.
- Recovery: through the sign-in method itself — the email one-time code,
  the Google account, or the passkey. Losing access to all of those means
  losing access to the wallet; PLUCO cannot reset it for you.
- The user funds the wallet themselves on Base (ETH for gas and purchases)
  and pays their own gas. No sponsored gas: PLUCO pays nothing for user
  transactions.
- The bridge is dynamically imported only when a Privy App ID is
  configured, so the SDK stays out of the initial bundle otherwise.

## External wallets (direct SDKs)

Coinbase Wallet, MetaMask and WalletConnect connect through their direct
SDKs in `lib/wallet-apps.ts` (`@coinbase/wallet-sdk`,
`@metamask/connect-evm`, `@walletconnect/universal-provider` with PLUCO's
own pairing modal in `components/account/walletconnect-modal.tsx`). There
is no Reown/AppKit integration. The connected wallet is used for the
session and signs its own transactions; custody and recovery are entirely
that wallet's.

## Legacy device wallet (recovery only)

Earlier PLUCO created a wallet on the device itself: a seed phrase shown
once for backup, stored encrypted with a user passphrase in the browser
(`components/account/embedded-wallet-setup.tsx`, `lib/wallet/`). It is now
a recovery path, not how new wallets are created:

- Unlock an existing device wallet with its passphrase, or restore one from
  its 12/24-word seed phrase to recover funds.
- Custody honesty: the encrypted wallet lives in that browser's storage.
  PLUCO does not know the passphrase and cannot reset it. Clearing browser
  storage, or replacing the wallet on the device, removes access there —
  only the written-down seed phrase restores it. Funds stay at the old
  address, never move to a new wallet on their own.
- Never enter that seed phrase anywhere except this restore flow, and never
  share it; nobody from PLUCO will ever ask for it.

## PLUCO accounts (Supabase Auth)

Email/password accounts run through Supabase Auth (`lib/supabase.ts`,
`components/account/account-gate.tsx`) and gate creator uploads. See
`auth/README.md`. An account is not a wallet: it does not hold funds or
authorize transactions.

## Security rules

- No private key, seed phrase or session key in the database, logs or email.
- No silent signing: value-moving transactions prompt in the wallet.
- The site is server-rendered on Cloudflare Workers (see `hosting.md`);
  wallet connections and signing happen browser-side.
