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
- `components/account/`: wallet provider, wallet button/hub/panel, embedded wallet, account gate and auth panel.
- `components/ui/`: shared primitives (button, art, token icon, charts, uploader, reveal/motion).
- `components/creator/`: creator studio, claim form and claim history.
- `lib/`: chain config, Supabase, RPC, market data and wallet helpers.
- `public/`: static brand, artwork, token and config assets.
- `contracts/`: Solidity sources, Foundry tests and deploy scripts.
- `supabase/`: SQL migrations and the manual storage setup script.
- `auth/`: self-hosted auth realm (optional).
- `tests/`: Node test suite for the shared libraries.
- `docs/`: engineering and hosting documentation.

## Contracts (Base mainnet)

| Contract | Address |
| --- | --- |
| Collection registry | `0x9218b355bb2e69a0f53e072c697e74e1ad63f9ff` |
| Originals collection | `0x1f49c091da217f73493a5b517f490865dbabe15d` |
| Marketplace | `0x0bbdc74bd7144a32f29196753fd7727995df8e3c` |

## Docs

- [Development](docs/development.md)
- [Hosting](docs/hosting.md)
- [Contract CI](docs/contracts-ci.md)
- [Artwork storage](docs/artwork-storage.md)
- [Market data](docs/market-data.md)
- [Collections](docs/collections.md)
- [Collection metadata](docs/collection-metadata.md)
