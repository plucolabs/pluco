# PLUCO artwork storage

PLUCO stores the original artwork image and its ERC-721 metadata JSON in the
`pluco-artwork` Supabase Storage bucket. The bucket is public for reads so
wallets and marketplaces can retrieve token metadata. Only a signed-in wallet
account can write, and only within its own UID folder.

## Live project configuration

The storage migrations have been applied to the Supabase project configured in
`lib/supabase.ts`. The live project was queried after the first migration and
confirmed to contain:

- Public bucket: `pluco-artwork`.
- Maximum object size: 10 MiB.
- Allowed types: JPEG, PNG, WebP, GIF, and JSON.
- INSERT, UPDATE, and DELETE policies restricted to the authenticated user's
  first object-path segment matching `auth.uid()`.

The wallet-account migration
(`supabase/migrations/20261230000100_pluco_wallet_account.sql`, mirrored at
`supabase/pluco-wallet-account.sql`) adds one more condition to those three
policies: the caller must be a wallet account (`public.pluco_is_wallet_account()`
— a `web3` identity from Sign-In with Ethereum). It must be applied to the
Supabase project, and the Web3 (Ethereum) provider enabled under
Authentication → Providers, before uploads work with the wallet account. Hosting
(Cloudflare Workers) does not run database migrations.

## Storage and access model

- Bucket: `pluco-artwork`.
- Public reads: enabled so ERC-721 metadata and image URLs can be fetched by
  marketplaces.
- Writes: wallet accounts only — a Supabase session created by the connected
  wallet's Sign-In with Ethereum (`lib/wallet-session.ts`), inside its own uid
  folder. A legacy email/password Supabase user cannot write.
- Object path: `<auth.uid()>/<random-id>.<extension>` for artwork and
  `<auth.uid()>/<random-id>.json` for metadata.
- RLS: insert, update, and delete are limited to the authenticated user's
  first path segment and to wallet accounts.
- Accepted images: JPEG, PNG, WebP, and GIF, up to 10 MiB.
- Metadata: JSON with `name`, `description`, `image`, and `attributes`.

The wallet IS the PLUCO account — the same account collects and creates. The
first upload asks the connected wallet for one free Sign-In with Ethereum
signature (no transaction, no gas), which links the upload to that wallet's
account; the wallet then separately approves the mint.

Before either public mint or creator reserve mint, the mint page now fetches the
metadata document and its image. It checks for a JSON response, a non-empty
`name`, and an image URL that resolves to an image response. HTTPS and IPFS
URIs are supported; IPFS preflight uses the public `ipfs.io` gateway. The
wallet is not asked to authorize a mint if these checks fail. A successful
preflight is still only a point-in-time availability check; it does not make
Supabase-hosted files immutable.

## Persistence and portability

This is public Supabase object storage, not IPFS or Arweave. URLs remain
dependent on the configured Supabase project and its storage availability.
Do not describe these uploads as immutable or content-addressed. A future
decentralized-storage adapter can migrate the same metadata shape to
IPFS/Arweave without changing the ERC-721 metadata fields.

## Remaining production verification

The bucket and authorization policies are configured, but a complete
browser upload and subsequent public metadata fetch have not yet been
exercised with a real wallet-signed-in user and a real artwork file. Do not
mark creator uploads fully end-to-end verified until that test and a real
mint receipt are checked.

## Troubleshooting

- **Wallet sign-in is not switched on:** enable the Web3 (Ethereum) provider
  on the Supabase project (Authentication → Providers → Web3 Wallet).
- **Bucket not found:** confirm the website points to the intended Supabase
  project and that the migrations are applied there.
- **Row-level security / permission error:** confirm the wallet is connected
  and the session is valid (a `web3` identity for this wallet) and that the
  storage policies from the wallet-account migration are present.
- **Upload succeeds but mint fails:** the artwork and metadata may remain
  uploaded; verify the wallet is on Base, the selected collection is correct,
  and inspect the transaction revert reason before retrying.
- **Metadata not visible on a marketplace:** open the metadata URL and verify
  it returns JSON with a public HTTPS image URL. Marketplace indexing is
  external and may take time.
