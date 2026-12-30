# Accounts and wallets

PLUCO has an automatically created account wallet (Privy embedded) and
external wallets, plus PLUCO email/password accounts.
They are separate identities: signing in does not by itself prove ownership
of an external wallet, and every transaction is signed by the wallet the
user chooses. PLUCO never holds user keys or funds in any of them.

## Privy embedded wallet (email / Google / passkey)

The main sign-in path. "Continue with email", Google or a passkey runs
through Privy (`@privy-io/react-auth`, bridged in
`components/account/privy-bridge.tsx`), which auto-creates a self-custodial
embedded EVM wallet for the account.

- Created automatically at sign-up: the first sign-in with email, Google or
  a passkey creates the account's wallet as part of the login. There is no
  separate wallet setup step. If automatic creation has not happened yet for
  a signed-in account with no wallet, the app creates it silently once.
- Brought back automatically on every login: signing in again — on the same
  device or a new one — re-attaches the same wallet (same address, balances
  and assets) without a manual connect step. One wallet per account: an
  account that already has a wallet never gets a second one, and its
  address is never replaced.
- External wallet apps are untouched: a wallet app the user connected (or
  the one remembered in this browser) is not replaced by the embedded
  wallet on a background session restore. An explicit "Disconnect wallet"
  signs out of the embedded wallet; the next sign-in brings the same wallet
  back.
- Recovery phrase and private key: when the user wants them, the wallet
  settings (the connected wallet on the Connect page) have a guarded
  export section — risk warning, confirmation checkbox, then "Reveal
  recovery phrase" opens Privy's secure export window, where the user can
  view or copy the recovery phrase or private key. The key material is
  assembled in a separate secure window: PLUCO never receives it, never
  shows it in its own page, never logs it and never stores it. The
  confirmation clears when the window closes or the wallet changes.
- Custody: the wallet is Privy's embedded wallet, controlled through the
  user's Privy sign-in. PLUCO never sees or holds its keys, and only the
  public Privy App ID is configured in the browser
  (`NEXT_PUBLIC_PRIVY_APP_ID` or `privyAppId` in `public/config.json`) —
  no app secret.
- Recovery modes: through the sign-in method itself — the email one-time
  code, the Google account, or the passkey — and through the export above
  (the written-down recovery phrase or private key restores the wallet in
  another wallet client). Losing access to all sign-in methods and the
  exported phrase means losing access to the wallet; PLUCO cannot reset it
  for you.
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
that wallet's — PLUCO cannot export an external wallet's phrase or key.

## Legacy device wallet (recovery only)

Earlier PLUCO created a wallet on the device itself: a seed phrase shown
once for backup, stored encrypted with a user passphrase in the browser
(`components/account/embedded-wallet-setup.tsx`, `lib/wallet/`). It is now
a recovery path, not how new wallets are created:

- Unlock an existing device wallet with its passphrase, or restore one from
  its 12/24-word seed phrase to recover funds.
- Seed phrase reveal stays in the legacy wallet panel (risk warning,
  confirmation checkbox, reveal/copy/hide, cleared on lock).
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
