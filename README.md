<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/pluco-tile-dark.png?v=2">
    <img src="public/brand/pluco-tile-light.png?v=2" alt="PLUCO" width="132" height="132">
  </picture>
</p>

# PLUCO

PLUCO is a curated digital ownership and provenance protocol for digital art on Base.

![Base](https://img.shields.io/badge/Base-mainnet-0052FF) ![Stack](https://img.shields.io/badge/Next.js%20%2B%20TypeScript-app-black) ![Contracts](https://img.shields.io/badge/Solidity%20%2B%20Foundry-contracts-363636) ![Deploy](https://img.shields.io/badge/Cloudflare-Workers-F38020) ![License](https://img.shields.io/badge/license-MIT-blue)

Creators launch collections of up to 200 pieces and mint art. Wallet-connected collectors buy and sell; creators earn royalties on resales. Transactions are onchain, with fees and registry rules disclosed up front.

## Screenshots

![PLUCO homepage hero with the empty-market card](docs/screenshots/homepage.webp)

*Homepage hero and empty-market card. There is no active artwork yet.*

![Creator Studio / Launch sign-in gate](docs/screenshots/creator-signin.webp)

*Creator Studio / Launch sign-in gate.*

## Live demo

[pluco.vectolith.workers.dev](https://pluco.vectolith.workers.dev)

## Features

- Launch collections of up to 200 pieces and mint digital art.
- Wallet-connected collectors can buy and sell.
- Creators earn onchain royalties on resales; fees and registry rules are disclosed up front.

## Technology

Next.js App Router · TypeScript · Solidity · Foundry · Supabase · Privy · Cloudflare Workers via OpenNext

## Quick start

Install the root project dependencies, compile the contracts from their own package, then run the contract tests:

```bash
npm install
cd contracts
npm install
npm run compile
cd ..
npm test
```

For verbose Foundry output with a gas report:

```bash
cd contracts
forge test -vvv --gas-report
```

CI runs `forge test -vvv`. The app reads `NEXT_PUBLIC_BASE_PATH`; consult the application configuration for any other required runtime configuration.

Foundry configuration is in `contracts/foundry.toml`: Solidity 0.8.26, Cancun EVM, optimizer enabled for 200 runs, and fuzzing set to 256 runs.

## Project layout

- `app/`: Next.js App Router pages, one folder per route.
- `auth/`: authentication.
- `components/`: reusable UI components.
- `contracts/`: Solidity contracts and Foundry project.
- `docs/`: documentation and screenshots.
- `lib/`: shared application logic and utilities, including chain configuration.
- `public/`: static assets.
- `scripts/`: project scripts.
- `supabase/`: Supabase project files.
- `tests/`: tests.

## Deploy

Production deploys run on Cloudflare Workers through the repository's Workers Builds trigger: build command `npm run build:workers` (OpenNext), deploy command `npx wrangler deploy`.

## Fees and royalties

Applicable fees and registry rules are disclosed before a transaction. Creators earn royalties on resales, handled onchain. Review the collection and transaction details before confirming; this README does not specify fee or royalty amounts.

## Contracts & trust

The contracts are deployed on Base mainnet (chain ID `8453`). Verify these addresses on [Basescan](https://basescan.org):

- **Registry:** [`0x9218b355bb2e69a0f53e072c697e74e1ad63f9ff`](https://basescan.org/address/0x9218b355bb2e69a0f53e072c697e74e1ad63f9ff)
- **Originals:** [`0x1f49c091da217f73493a5b517f490865dbabe15d`](https://basescan.org/address/0x1f49c091da217f73493a5b517f490865dbabe15d)
- **Marketplace:** [`0x0bbdc74bd7144a32f29196753fd7727995df8e3c`](https://basescan.org/address/0x0bbdc74bd7144a32f29196753fd7727995df8e3c)

Before signing, buyers can compare the relevant contract address with this list and inspect it on Basescan, then review the transaction details in their wallet.

## Contributing

Contributions are welcome; open an issue or pull request with the proposed change.

## License

[MIT](https://github.com/plucolabs/pluco/blob/main/LICENSE) — Copyright (c) 2026 vectolith.
