# Accounts and wallets

PLUCO has ONE kind of account: the wallet. Anyone who signs in with a wallet
can collect AND create at will — there is no account type or role, no separate
creator signup, and no approval gate. A Privy sign-in (email, Google or
passkey) creates the account's embedded EVM Wallet automatically; external
wallets (MetaMask, Coinbase Wallet, WalletConnect) connect the same way. One
wallet per account, named EVM Wallet in the account's wallet surfaces: its
single EVM address works on every EVM chain the app supports, and the same
wallet holds Bitcoin at its Bitcoin address. The same account collects and
creates.

PLUCO never holds user keys or funds in any of them.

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
  signs out of the embedded wallet and ends the upload session it was
  linked to; the next sign-in brings the same wallet back.
- Recovery phrase and private key: when the user wants them, the wallet
  settings (the connected wallet on the Connect page and the EVM Wallet
  section) have one guarded export section covering the whole wallet — risk
  warning, confirmation checkbox, then reveal buttons for the EVM recovery
  phrase and the wallet's Bitcoin recovery phrase. Each opens Privy's
  secure export window, where the user can view or copy the recovery phrase
  or private key. The key material is assembled in a separate secure window:
  PLUCO never receives it, never shows it in its own page, never logs it
  and never stores it. The confirmation clears when the window closes or
  the wallet changes.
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
- The user funds the wallet themselves and pays their own gas. No sponsored
  gas: PLUCO pays nothing for user transactions.
- One wallet, one EVM address: the embedded wallet is one EVM key, so its
  single address is valid on every supported EVM chain — Base (8453) first,
  then Ethereum (1), Arbitrum One (42161), OP Mainnet (10), Polygon (137),
  BNB Smart Chain (56), Avalanche C-Chain (43114), Linea (59144), Scroll
  (534352), zkSync Era (324), Mantle (5000), Gnosis (100), Celo (42220),
  Sonic (146), Berachain (80094), Unichain (130), Ink (57073), World Chain
  (480), HyperEVM (999), Monad (143), Sei (1329), Flare (14) and Katana
  (747474). Holding tokens on any of them needs no bridge or second wallet;
  a transaction is sent on whichever chain the wallet is switched to. Each
  chain carries its own native token identity (Celo's native CELO is an
  ERC-20, Gnosis is xDAI), Multicall3 address, RPC/explorer and verified
  curated token list in `lib/chains.ts`.
- Trading across chains: the token market (`components/market/base-token-market.tsx`)
  gets live quotes from LI.FI for same-chain swaps and cross-chain transfers
  between any of those EVM chains, can send to Bitcoin, and can sell native BTC
  from the account's EVM Wallet for an EVM token (or ETH) on any supported
  EVM chain. BTC is one asset of the same wallet. Before signing an EVM
  transaction, the transaction destination must be the chain's verified LI.FI
  diamond and any approval spender must be that chain's diamond, Permit2 or
  Permit2 proxy (a per-chain allowlist, each set read from
  https://li.quest/v1/chains on 2026-12-30); anything else is rejected. Quotes are bound to the account, chains, tokens, amount,
  slippage and unverified-token acknowledgement, and expire after 30 seconds.
  Gas is paid in the pay chain's own native token (ETH, POL, BNB or AVAX).
- Bitcoin in the EVM Wallet: a signed-in embedded account's EVM Wallet holds
  Bitcoin at its Bitcoin address (Privy extended-chain `bitcoin-segwit`,
  native SegWit P2WPKH), created silently once and restored from the
  account's linked wallets on every login — never a second wallet. Its
  address can receive BTC and its confirmed balance is read from
  mempool.space. It is shown as one asset of the EVM Wallet (balance list,
  Receive network picker, Send asset picker and the one recovery section),
  never as a separate Bitcoin wallet. Sending BTC to any mainnet Bitcoin address and selling
  BTC for an EVM token are available in the app:
  - The Privy web SDK (`@privy-io/react-auth/extended-chains`) exposes no
    sendTransaction/signPSBT for Bitcoin; it only signs raw hashes
    (`useSignRawHash` on the `bitcoin-segwit` wallet, secp256k1 ECDSA). PLUCO
    therefore builds the Bitcoin transaction itself in `lib/wallet/bitcoin.ts`
    (browser and unit tested): BIP143 sighashes for the wallet's own P2WPKH
    inputs, strict-DER low-S signatures from Privy's raw signature, witness
    assembly and raw transaction serialization, plus a conservative fee
    estimator. UTXOs and fee rates come from mempool.space, and the signed raw
    transaction is broadcast to mempool.space. Each send shows the exact
    recipient, amount, network fee and change, and requires a confirmation
    checkbox before any hash is signed; only confirmed UTXOs are spent.
  - Selling BTC: LI.FI's Bitcoin-source quote returns a PSBT in
    `transactionRequest.data`. Before it is shown or signed, every input must
    be the wallet's own P2WPKH script (from the PSBT's witness_utxo /
    non_witness_utxo), SIGHASH_ALL only, outputs untouched, dust outputs
    rejected and the fee bounded. The quote is bound to the Bitcoin address,
    the EVM destination (the account's own EVM address) and the selected
    token; after signing, the raw transaction is broadcast through
    mempool.space.
  - Guardrails: mainnet address validation (P2WPKH/P2WSH/P2TR/P2PKH/P2SH),
    the Bitcoin public key on the account must match the wallet address before
    signing, the transaction fee is capped, and a lost broadcast reply leaves
    the flow locked as "outcome unknown" with the txid to check on
    mempool.space rather than retrying.
  - If the Privy app does not have Bitcoin extended chains enabled (the wallet
    cannot be created or its public key/signer is unavailable), the UI shows a
    plain unavailable message instead of failing silently; the EVM Wallet's
    other assets are unaffected. The recovery phrase/private key can still be
    exported (below) to a Bitcoin wallet app.
- Official logos: every chain shows its own mark (`public/chains/*.svg`, from
  the LI.FI chain list, which republishes each chain's brand asset) and
  curated tokens show their official logo (self-hosted in `public/tokens` or
  the verified token list's `logoURI`). Unverified tokens never show a remote
  logo — a monogram with a warning badge instead.
- The bridge is dynamically imported only when a Privy App ID is
  configured, so the SDK stays out of the initial bundle.

## External wallets (direct SDKs)

Coinbase Wallet, MetaMask and WalletConnect connect through their direct
SDKs in `lib/wallet-apps.ts` (`@coinbase/wallet-sdk`,
`@metamask/connect-evm`, `@walletconnect/universal-provider` with PLUCO's
own pairing modal in `components/account/walletconnect-modal.tsx`). There
is no Reown/AppKit integration. The connected wallet is used for the
session and signs its own transactions; custody and recovery are entirely
that wallet's — PLUCO cannot export an external wallet's phrase or key.

## PLUCO wallet account (uploads)

The wallet is the account on every surface: the gate, Creator Studio,
launch, mint and sell all read the connected wallet address. Artwork and
collection-profile uploads are stored in Supabase Storage under the same
wallet's account. The browser bridges to it with Sign-In with Ethereum
(EIP-4361): the first upload asks the wallet for one free signature (no
transaction, no gas), Supabase Auth (`supabase.auth.signInWithWeb3`)
verifies it against the wallet address and issues a normal session whose
`web3` identity is keyed by that wallet address — no password and no email.
`lib/wallet-session.ts` holds the bridge; `lib/account-identity.ts` holds
the pure message and link rules.

- The Supabase project must have the **Web3 (Ethereum)** provider enabled
  (Authentication → Providers → Web3 Wallet, or
  `[auth.web3.ethereum] enabled = true` in `config.toml`). Without it,
  uploads fail with a clear "wallet sign-in is not switched on" message
  and nothing else is affected.
- Storage rules (`supabase/migrations/20261230000100_pluco_wallet_account.sql`):
  only the caller's own uid folder, and only for a wallet account
  (`web3` identity). A legacy email/password Supabase user cannot write.
- Disconnecting the wallet signs out of this upload session on that
  browser; the next wallet starts its own.
- Legacy creator accounts (email/password) are not deleted. Their uploaded
  files stay public at their existing URLs. They sign in with the wallet
  login using the same email (or Google): a wallet is created, it becomes
  their account, and Studio shows the collections tied to their wallet
  address. There is no separate creator login anymore.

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

## Security rules

- No private key, seed phrase or session key in the database, logs or email.
- No silent signing: value-moving transactions prompt in the wallet.
- The site is server-rendered on Cloudflare Workers (see `hosting.md`);
  wallet connections and signing happen browser-side.
- Optional per-chain RPC overrides (`NEXT_PUBLIC_ETHEREUM_RPC_URL`,
  `NEXT_PUBLIC_ARBITRUM_RPC_URL`, `NEXT_PUBLIC_OPTIMISM_RPC_URL`,
  `NEXT_PUBLIC_POLYGON_RPC_URL`, `NEXT_PUBLIC_BSC_RPC_URL`,
  `NEXT_PUBLIC_AVALANCHE_RPC_URL`) must be public https URLs; otherwise the
  chain's public fallback endpoints are used.
