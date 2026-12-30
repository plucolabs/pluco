# Collections

A collection launched through PLUCO is one `VectolithOriginals` ERC-721 contract per
creator, deployed directly by the creator's wallet from the launch page. There is no
factory step and launching mints nothing: the contract starts empty, with its public
sale closed.

## Creating a collection

The launch page deploys `VectolithOriginals` with constructor arguments chosen by the
creator:

```solidity
new VectolithOriginals(
    name, symbol, maxSupply, mintPrice, maxPerWallet,
    owner, royaltyReceiver, treasury, feeBps
)
```

- `maxSupply` is the creator-chosen supply cap, between 1 and 200 in the PLUCO
  launch UI (the PLUCOCollectionFactory cap). It is immutable after deploy.
- `mintPrice` and `maxPerWallet` are likewise fixed at deploy (`maxPerWallet` of 0 in
  the UI means no per-wallet limit below the supply cap).
- `feeBps` is the primary mint fee to the treasury: 2.5% (250 bps) by default in the
  launch UI, hard-capped at 10% (1,000 bps) in the contract.
- The EIP-2981 default royalty starts at 7.5% to `royaltyReceiver`.

The creator then registers the deployed contract with the registry in a separate call:

```bash
VectolithRegistry.register(collection, name, category, metadataURI)
```

so the registry records them as the artist.

## VectolithOriginals

| Property | Value |
| --- | --- |
| Supply | Creator-chosen cap at deploy, 1–200 via the launch UI; immutable (`maxSupply`) |
| Sale state | Closed at deploy (`saleOpen` starts false); the owner opens it with `setSaleOpen(true)` |
| Public mint | `mint(uri)` payable at the fixed `mintPrice`, only while the sale is open, subject to the per-wallet limit; each token gets its own metadata URI |
| Creator reserve | `ownerMint(to, uri)` by the owner only, no mint price charged; counts against the same supply cap |
| Primary mint fee | `feeBps` of each paid mint forwarded to the treasury in the mint transaction; owner can change it with `setFeeBps`, capped at 10% |
| Royalty | EIP-2981 default royalty, 7.5% at deploy; the owner can change receiver and rate later with `setDefaultRoyalty` (PLUCO Studio caps the rate at 20% in the UI) |
| Trading | Listed and sold on the shared marketplace like any registered ERC-721 |

Royalties are honoured on PLUCO marketplace resales, where they are credited to the
royalty receiver to withdraw from Studio; other venues decide whether to honour
EIP-2981. Token URIs are set at mint and are not editable afterwards. Ownership of the
collection contract is transferable only by the owner.

Note: an older `PLUCOCollection` contract (200-token cap, owner-only minting) exists in
the contracts tree but is not what the PLUCO launch flow deploys.

## Tests

`contracts/test/VectolithOriginals.t.sol` covers supply and fee bounds, the
closed-at-deploy sale, public paid minting, per-wallet limits, the creator reserve,
royalty info and royalty changes, and interface support. Registration through the
registry is covered by `contracts/test/VectolithRegistry.t.sol`.
