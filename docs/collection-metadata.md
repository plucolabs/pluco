# Collection metadata

Every collection launched on PLUCO carries standard contract-level metadata
so its artwork shows on Base itself — BaseScan, OpenSea and wallets — not
only on the PLUCO site.

Two onchain pointers hold the same JSON URL:

- `contractURI()` on the collection contract (the OpenSea contract-level
  metadata standard), set by the owner with `setContractURI(uri)` at launch
  and whenever the profile is saved in Creator Studio.
- The registry `metadataURI`, set at registration and on profile save.

Collections launched before contract metadata have no `contractURI()`; their
artwork still shows on PLUCO via the registry, and Creator Studio says so
honestly instead of pretending the onchain step worked.

## Schema

```json
{
  "name": "Creator One",
  "description": "One line on the collection.",
  "image": "https://…/collection-artwork.png",
  "banner_image": "https://…/banner.png",
  "external_link": "https://pluco.vectolith.workers.dev/collections/0x…/",
  "coverImage": "https://…/collection-artwork.png",
  "bannerImage": "https://…/banner.png",
  "website": "https://example.com",
  "twitter": "handle-or-https://x.com/handle",
  "discord": "https://discord.gg/invite"
}
```

| Field | Used for | Size |
| --- | --- | --- |
| `name` | Collection name | — |
| `description` | Paragraph under the heading | — |
| `image` | **Square (1:1) collection artwork** — the collection icon on BaseScan, OpenSea, wallets and PLUCO. Required at launch; non-square uploads are center-cropped to 1:1. Separate from the banner and from every token's artwork | 1:1, 1000×1000 recommended |
| `banner_image` | Wide image across the top of the collection page | about 3:1, 1400×400 recommended |
| `external_link` | The collection's PLUCO page (set at launch once the address is known), or the creator website | — |
| `coverImage` / `bannerImage` | Backwards-compatible aliases of `image` / `banner_image` for earlier PLUCO readers | same as above |
| `website` / `twitter` / `discord` | Creator links shown on the collection page | — |

Image and link values must be `ipfs://` or `https://`; anything else is
ignored by PLUCO readers. `banner` is accepted as an alias of
`banner_image`, and `external_url` as an alias of `external_link`/`website`.
Missing or unreadable metadata leaves the page with name and registry data
only.

## Token metadata

Each token's `tokenURI` JSON is the standard ERC-721 shape, so token artwork
shows everywhere too:

```json
{
  "name": "Piece title",
  "description": "…",
  "image": "https://…/piece.png",
  "external_url": "https://pluco.vectolith.workers.dev/collections/0x…/",
  "attributes": [{ "trait_type": "Background", "value": "Obsidian" }]
}
```

`external_url` points at the token's collection page on PLUCO and is only
written when that collection is known at mint time — never a placeholder.

Creators set all of this from the launch flow or Creator Studio, which
publishes the JSON through PLUCO artwork storage (see
[artwork-storage.md](artwork-storage.md)) and updates the registry
`metadataURI` and, where the contract supports it, `contractURI`.
