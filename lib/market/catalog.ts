/**
 * Builds the marketplace catalog from Base mainnet.
 *
 * Registry page + active listings + ERC-721 metadata, joined by collection. The
 * catalog never invents a number: anything the contracts do not report (holder
 * counts, sale history, listing timestamps) stays null and renders as a dash.
 */

import { Contract, Interface } from "ethers";
import { ChainCollection, getProvider, multicall, readAllRegistry, readCollection, readListings } from "@/lib/onchain";
import { withRarity } from "./rarity";
import { fetchPublicJson, isResolvableIpfs, resolveUri, safeImageUri } from "./uri";
import { ActivityEvent, CollectionSummary, MarketItem, Offer, Trait } from "./types";

type TokenMetadata = { name: string | null; image: string | null; traits: Trait[] };

export const MAX_TOKEN_NAME_CHARS = 200;
export const MAX_TRAITS = 100;
export const MAX_TRAIT_TYPE_CHARS = 100;
export const MAX_TRAIT_VALUE_CHARS = 500;

async function readMetadata(uri: string): Promise<TokenMetadata> {
  const empty: TokenMetadata = { name: null, image: null, traits: [] };
  const url = resolveUri(uri);
  if (!url) return empty;
  if (uri.trim().startsWith("ipfs://") && !isResolvableIpfs(uri)) return empty;

  try {
    if (url.startsWith("data:application/json;base64,")) {
      const json = atob(url.slice(29));
      return parseMetadata(JSON.parse(json) as Record<string, unknown>);
    }
    if (url.startsWith("data:application/json,")) {
      return parseMetadata(JSON.parse(decodeURIComponent(url.slice(22))) as Record<string, unknown>);
    }
    // Creator-hosted JSON: public https/ipfs only, private/reserved hosts
    // rejected, redirect target re-checked, JSON content-type and a body
    // byte cap (see fetchPublicJson). A hostile host yields empty metadata.
    const raw = await fetchPublicJson(url, { timeoutMs: 4_000 });
    if (!raw || typeof raw !== "object") return empty;
    return parseMetadata(raw as Record<string, unknown>);
  } catch {
    return empty;
  }
}

/** Parse creator metadata with length/count caps; non-primitive trait values drop. */
export function parseMetadata(raw: Record<string, unknown>): TokenMetadata {
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, MAX_TOKEN_NAME_CHARS) : null;
  const image = typeof raw.image === "string" ? safeImageUri(raw.image) || null : null;
  const attributes = Array.isArray(raw.attributes) ? raw.attributes.slice(0, MAX_TRAITS) : [];
  const traits: Trait[] = [];
  for (const attribute of attributes) {
    if (!attribute || typeof attribute !== "object") continue;
    const record = attribute as Record<string, unknown>;
    const type = typeof record.trait_type === "string" && record.trait_type.trim()
      ? record.trait_type.trim().slice(0, MAX_TRAIT_TYPE_CHARS)
      : null;
    const value = record.value;
    if (!type || value === undefined || value === null) continue;
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") continue;
    traits.push({ type, value: String(value).slice(0, MAX_TRAIT_VALUE_CHARS) });
  }
  return { name, image, traits };
}

export type Catalog = {
  items: MarketItem[];
  collections: CollectionSummary[];
  activity: ActivityEvent[];
  offers: Offer[];
  chainItems: number;
  chainCollections: number;
  /** Collections in the onchain registry. */
  registeredCollections: number;
  /** Listings ever created across marketplaces. */
  listingsCreated: number;
  error: string | null;
  /** Per-source read errors, so one failed read does not blank the other stat. */
  registryError?: string | null;
  listingsError?: string | null;
};

function summarize(
  key: string,
  name: string,
  category: string,
  items: MarketItem[],
  address: string | null,
  artist: string | null,
  description: string,
  source: "chain",
  itemCount: number | null
): CollectionSummary {
  const prices = items.map((item) => item.priceEth).filter((p): p is number => p !== null);
  return {
    key,
    name,
    category,
    address,
    artist,
    floorEth: prices.length ? Math.min(...prices) : null,
    listedCount: prices.length,
    itemCount,
    ownerCount: null,
    source,
    description,
  };
}

/** Live catalog. Only registered collections and active listings read from Base are included. */
export async function loadCatalog(limit = 220): Promise<Catalog> {
  const [registryResult, listingsResult] = await Promise.all([readAllRegistry(), readListings(limit)]);
  const registry: ChainCollection[] = registryResult.data;
  const listings = listingsResult.data;

  if (!registry.length && !listings.length) {
    return {
      items: [],
      collections: [],
      activity: [],
      offers: [],
      chainItems: 0,
      chainCollections: 0,
      registeredCollections: 0,
      listingsCreated: listingsResult.total,
      error: listingsResult.error ?? registryResult.error,
      registryError: registryResult.error,
      listingsError: listingsResult.error,
    };
  }

  const nameByAddress = new Map<string, ChainCollection>();
  for (const collection of registry) nameByAddress.set(collection.address.toLowerCase(), collection);

  const metadataByUri = new Map<string, Promise<TokenMetadata>>();
  const metadataPromise = Promise.all(
    listings.map((listing) => {
      let pending = metadataByUri.get(listing.tokenURI);
      if (!pending) {
        pending = readMetadata(listing.tokenURI);
        metadataByUri.set(listing.tokenURI, pending);
      }
      return pending;
    })
  );
  // Minted supply per registered collection via Multicall3, in parallel with
  // metadata so neither waits on the other.
  const supplyIface = new Interface([
    "function totalMinted() view returns (uint256)",
    "function totalSupply() view returns (uint256)",
  ]);
  const mintedPromise = (async () => {
    const mintedByKey = new Map<string, number | null>();
    const first = await multicall(
      registry.map((c) => ({ target: c.address, iface: supplyIface, fragment: "totalMinted", args: [] }))
    );
    const missing = registry.filter((_, i) => !first[i]);
    const second = await multicall(
      missing.map((c) => ({ target: c.address, iface: supplyIface, fragment: "totalSupply", args: [] }))
    );
    const secondByAddress = new Map(missing.map((c, i) => [c.address.toLowerCase(), second[i]]));
    registry.forEach((collection, i) => {
      const row = first[i] ?? secondByAddress.get(collection.address.toLowerCase());
      const value = row ? BigInt(row[0] as bigint) : null;
      mintedByKey.set(
        collection.address.toLowerCase(),
        value !== null && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null
      );
    });
    return mintedByKey;
  })();
  const [metadata, mintedByKey] = await Promise.all([metadataPromise, mintedPromise]);

  const byToken = new Map<string, MarketItem>();
  listings.forEach((listing, index) => {
    const key = listing.collection.toLowerCase();
    const id = key + ":" + listing.tokenId;
    const meta = metadata[index];
    const registered = nameByAddress.get(key);
    const existing = byToken.get(id);
    const price = Number(listing.priceEth);
    // A token can carry more than one listing; the market always shows the lowest.
    if (existing && existing.priceEth !== null && existing.priceEth <= price) return;
    byToken.set(id, {
      id,
      collectionKey: key,
      collectionName: registered?.name || listing.collectionName,
      category: (registered?.category || listing.category || "Uncategorized").split(" · ")[0],
      tokenId: listing.tokenId,
      name: meta.name ?? (registered?.name || listing.collectionName) + " #" + listing.tokenId,
      image: meta.image,
      priceEth: price,
      priceWei: listing.priceWei,
      listingId: listing.listingId,
      listingMarketplace: listing.marketplace,
      seller: listing.seller,
      traits: meta.traits,
      rarityRank: null,
      source: "chain",
    });
  });

  // Rarity is per collection: ranks computed across one collection mean nothing
  // when pooled with another.
  const groups = new Map<string, MarketItem[]>();
  for (const item of byToken.values()) {
    const bucket = groups.get(item.collectionKey) ?? [];
    bucket.push(item);
    groups.set(item.collectionKey, bucket);
  }
  const chainItems = [...groups.values()].flatMap((group) => withRarity(group));

  const chainCollections: CollectionSummary[] = registry.map((collection) => {
    const key = collection.address.toLowerCase();
    const owned = chainItems.filter((item) => item.collectionKey === key);
    return summarize(
      key,
      collection.name || key.slice(0, 8),
      (collection.category || "Uncategorized").split(" · ")[0],
      owned,
      collection.address,
      collection.artist,
      "Registered on Base through the PLUCO registry.",
      "chain",
      mintedByKey.get(key) ?? null
    );
  });

  // Collections that have listings but no registry row still belong in the grid.
  for (const [key, owned] of groups) {
    if (chainCollections.some((collection) => collection.key === key)) continue;
    chainCollections.push(
      summarize(key, owned[0].collectionName, owned[0].category, owned, key, null, "Unregistered contract with active listings.", "chain", null)
    );
  }

    return {
        items: chainItems,
        collections: chainCollections,
        activity: [],
        offers: [],
        chainItems: chainItems.length,
        chainCollections: chainCollections.length,
        registeredCollections: registry.length,
        listingsCreated: listingsResult.total,
        error: registryResult.error ?? listingsResult.error,
        registryError: registryResult.error,
        listingsError: listingsResult.error,
      };
    }

    const ITEM_TOKEN_ABI = [
      "function ownerOf(uint256 tokenId) view returns (address)",
      "function tokenURI(uint256 tokenId) view returns (string)",
    ];

    /** Read one token straight from Base, so owned and unlisted tokens have a detail page too. */
    export async function loadItemById(id: string): Promise<MarketItem | null> {
      const match = /^(0x[a-fA-F0-9]{40}):(\d+)$/.exec(id.trim());
      if (!match) return null;
      const collectionKey = match[1].toLowerCase();
      // Canonical token id: leading zeros stripped, full uint256 range.
      const tokenIdBig = BigInt(match[2]);
      if (tokenIdBig >= (BigInt(1) << BigInt(256))) return null;
      const tokenIdText = tokenIdBig.toString();
      const tokenId = Number(tokenIdBig);
      try {
        const token = new Contract(collectionKey, ITEM_TOKEN_ABI, getProvider());
        let owner: unknown;
        try {
          owner = await token.ownerOf(tokenIdBig);
        } catch (cause) {
          // A contract revert means the token does not exist; an RPC
          // failure means unknown and must not render as "not found".
          const code = (cause as { code?: string }).code;
          if (code === "CALL_EXCEPTION") return null;
          throw cause;
        }
        if (!owner) return null;
        const uri = String(await token.tokenURI(tokenIdBig));
        const meta = uri ? await readMetadata(uri) : { name: null, image: null, traits: [] };
        const registered = (await readCollection(collectionKey)).data;
        // Cheapest active listing for this token, so item pages and their
        // JSON-LD offer carry the real price. A failed listings read keeps
        // price null (unknown), never an invented offer.
        let listing: { priceEth: number; priceWei: string; listingId: number; marketplace: string; seller: string } | null = null;
        try {
          const { data } = await readListings(220);
          for (const row of data) {
            if (row.collection.toLowerCase() !== collectionKey || String(row.tokenId) !== tokenIdText) continue;
            const priceEth = Number(row.priceEth);
            if (!listing || priceEth < listing.priceEth) {
              listing = { priceEth, priceWei: row.priceWei, listingId: row.listingId, marketplace: row.marketplace, seller: row.seller };
            }
          }
        } catch {
          listing = null;
        }
        const baseName = registered?.name || collectionKey.slice(0, 10) + "…";
        return {
          id: collectionKey + ":" + tokenIdText,
          collectionKey,
          collectionName: baseName,
          category: (registered?.category || "Uncategorized").split(" · ")[0],
          tokenId,
          name: meta.name ?? baseName + " #" + tokenIdText,
          image: meta.image,
          priceEth: listing?.priceEth ?? null,
          priceWei: listing?.priceWei ?? null,
          listingId: listing?.listingId ?? null,
          listingMarketplace: listing?.marketplace ?? null,
          seller: listing?.seller ?? null,
          traits: meta.traits,
          rarityRank: null,
          source: "chain",
        };
      } catch (cause) {
        if ((cause as { code?: string }).code === "CALL_EXCEPTION") return null;
        throw cause;
      }
    }
