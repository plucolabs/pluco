<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/pluco-tile-dark.png?v=2">
    <img src="public/brand/pluco-tile-light.png?v=2" alt="PLUCO" width="132" height="132">
  </picture>
</p>

Digital art marketplace on Base. Creators launch collections and mint artwork; collectors connect a wallet and buy or sell.

[pluco.vectolith.workers.dev](https://pluco.vectolith.workers.dev)

## Project layout

- `app/`: Next.js App Router pages, one folder per route (server-rendered; deployed to Cloudflare Workers via OpenNext).
- `components/layout/`: navbar, footer, logo, page hero, mobile bottom nav.
- `components/marketing/`: landing page sections (hero, marquee, creator pitch, showcase, live listings, protocol stats).
- `components/market/`: explore, item, collection, activity, profile and rankings views.
- `components/account/`: wallet provider, Privy bridge, WalletConnect modal, wallet button/hub/panel, legacy device wallet setup and account gate.
- `components/ui/`: shared primitives (button, token icon, charts, uploader, reveal/motion, brand icons, circuitry).
- `components/creator/`: creator studio, claim form and claim history.
- `lib/`: chain config, Supabase, RPC, market data and wallet helpers.
- `public/`: static brand, artwork, token and config assets.
- `contracts/`: Solidity sources, Foundry tests and deploy scripts.
- `supabase/`: SQL migrations and the manual storage setup script.
- `auth/`: account identity notes, plus an optional self-hosted Keycloak scaffold (not used by the deployed site).
- `scripts/`: operator scripts (marketplace event indexer; see `.env.example` for its variables).
- `.github/workflows/`: CI — build, contract CI, Solidity tests and dependency-lockfile refresh.
- `tests/`: Node test suite for the shared libraries.
- `docs/`: engineering and hosting documentation.

## Accounts & wallets

Sign in with email, Google or a passkey through Privy and PLUCO creates a
self-custodial embedded wallet for you — no seed phrase to manage, and PLUCO
never holds its keys. Prefer your own wallet? Connect Coinbase Wallet,
MetaMask or WalletConnect instead. A legacy device wallet from earlier
PLUCO can still be unlocked or restored from its seed phrase to recover
funds. PLUCO email/password accounts (Supabase Auth) are separate from
wallets. Details and custody/recovery honesty:
[docs/accounts-and-wallets.md](docs/accounts-and-wallets.md).

## Contracts (Base mainnet)

| Contract | Address |
| --- | --- |
| Collection registry | `0x9218b355bb2e69a0f53e072c697e74e1ad63f9ff` |
| Originals collection | `0x1f49c091da217f73493a5b517f490865dbabe15d` |
| Marketplace | `0x0bbdc74bd7144a32f29196753fd7727995df8e3c` |

## Docs

- [Development](docs/development.md)
- [Hosting](docs/hosting.md)
- [Accounts and wallets](docs/accounts-and-wallets.md)
- [Fees](docs/fees.md)
- [Artwork storage](docs/artwork-storage.md)
- [Market data](docs/market-data.md)
- [Base token exchange](docs/base-token-exchange.md)
- [Collections](docs/collections.md)
- [Collection metadata](docs/collection-metadata.md)
- [Creator attestation model](docs/creator-attestation-model.md)
- [Contract CI](docs/contracts-ci.md)
- [Marketplace V2 security hardening](docs/marketplace-v2-security-hardening.md)
- [Security review notes](docs/SECURITY_REVIEW_NOTES.md)
- [Dependency and release remediation](docs/REMEDIATION.md)
- [Auth identity](auth/README.md)
- [Contracts](contracts/README.md)
- [Security policy](SECURITY.md)

Internal review notes (dated engineering/security reviews and test plans,
not product documentation) live under `docs/engineering/` and
`docs/security/` and are not indexed here.
