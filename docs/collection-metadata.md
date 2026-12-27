# Collection metadata

The registry stores a `metadataURI` per collection. It should point at a JSON document with
the collection's presentation data, so the site has a cover and banner to show beside the
items.

```json
{
  "name": "Creator One",
  "description": "One line on the collection.",
  "coverImage": "ipfs://bafy…",
  "bannerImage": "ipfs://bafy…"
}
```

| Field | Used for | Size |
| --- | --- | --- |
| `name` | Heading, if it should differ from the registry name | — |
| `description` | Paragraph under the heading | — |
| `coverImage` | Square image beside the name (avatar / collection art) | 1:1 |
| `bannerImage` | Wide image across the top of the collection page | about 3:1 |

`image` and `banner` are accepted as aliases of `coverImage` and `bannerImage`. Image values
must be `ipfs://` or `https://`; anything else is ignored. Missing or unreadable metadata
leaves the page as it is today (name and registry table only).

The creator sets it by calling `VectolithRegistry.setMetadataURI(collection, uri)`; the
registry only accepts that call from the artist. Artwork files and their URIs are stored the
way [artwork-storage.md](artwork-storage.md) describes.

Optional creator links are shown on the collection page when present:

```json
{
  "website": "https://example.com",
  "twitter": "handle-or-https://x.com/handle",
  "discord": "https://discord.gg/invite"
}
```

`external_url` is accepted as an alias of `website`, and `x` as an alias of
`twitter`. Links must be `https://` (a bare X handle is also accepted);
anything else is ignored. Creators set all of this from the launch flow or
Creator Studio, which publishes the JSON and updates the registry
`metadataURI` in one wallet transaction.
