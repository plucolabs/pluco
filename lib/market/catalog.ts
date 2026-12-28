/**
 * Builds the marketplace catalog from Base mainnet.
 *
 * Registry page + active listings + ERC-721 metadata, joined by collection. The
 * catalog never invents a number: anything the contracts do not report (holder
 * counts, sale history, listing timestamps) stays null and renders as a dash.
 */

import { Contract, Interface } from "ethers";
import { ChainCollection, getProvider, multicall, readActiveListingForToken, readAllRegistry, readCollection, readListings } from "@/lib/onchain";
import { isCheaperWei } from "./display-core";
import { mapBounded } from "./format";
import { withRarity } from "./rarity";
import { fetchMetadataJson, parseTokenMetadata, type TokenMetadata } from "./uri";
import { ActivityEvent, CollectionSummary, MarketItem, Offer } from "./types";

/** Metadata documents fetched in parallel; deduped by URI first. */
const METADATA_CONCURRENCY = 8;

/**
 * One token's metadata through the shared guarded read path
 * (fetchMetadataJson: data:/ipfs gateway fallback/public https with caps)
 * and the shared capped parser, so the catalog renders exactly what the
 * owned/collection scans render. Unreadable metadata is empty, never
 * invented.
 */
async function readMetadata(uri: string): Promise<TokenMetadata> {
  if (!uri.trim()) return { name: null, image: null, traits: [] };
  return parseTokenMetadata(await fetchMetadataJson(uri, { timeoutMs: 4_000 }));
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
  /** True when the listing scan stopped at its safety bound (labelled partial). */
  listingsScanBoundHit?: boolean;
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
  // Floor is the cheapest exact-wei listing, converted once for display.
  const floorItem = items.reduce<MarketItem | null>((best, item) => {
    if (item.priceWei === null) return best;
    return best === null || isCheaperWei(item.priceWei, best.priceWei) ? item : best;
  }, null);
  const prices = items.map((item) => item.priceEth).filter((p): p is number => p !== null);
  return {
    key,
    name,
    category,
    address,
    artist,
    floorEth: floorItem ? floorItem.priceEth : prices.length ? Math.min(...prices) : null,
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
      listingsScanBoundHit: listingsResult.scanBoundHit ?? false,
    };
  }

  const nameByAddress = new Map<string, ChainCollection>();
  for (const collection of registry) nameByAddress.set(collection.address.toLowerCase(), collection);

  // Dedupe identical tokenURIs, then fetch with bounded concurrency so a
  // 220-listing scan cannot fire 220 simultaneous creator-host requests.
  const uniqueUris = [...new Set(listings.map((listing) => listing.tokenURI))];
  const metadataPromise = mapBounded(uniqueUris, METADATA_CONCURRENCY, (uri) => readMetadata(uri)).then(
    (rows) => {
      const byUri = new Map(uniqueUris.map((uri, index) => [uri, rows[index]]));
      return listings.map((listing) => byUri.get(listing.tokenURI) ?? { name: null, image: null, traits: [] });
    }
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
    // A token can carry more than one listing; the market always shows the
    // lowest, compared in exact wei (float ETH can tie distinct prices).
    if (existing && !isCheaperWei(listing.priceWei, existing.priceWei)) return;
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
        listingsScanBoundHit: listingsResult.scanBoundHit ?? false,
      };
    }

    const ITEM_TOKEN_ABI = [
      "function ownerOf(uint256 tokenId) view returns (address)",
      "function tokenURI(uint256 tokenId) view returns (string)",
    ];

    /** A directly-read item; listingUnknown means "not listed" must not be claimed. */
    export type LoadedItem = MarketItem & { listingUnknown?: boolean };

    /** Read one token straight from Base, so owned and unlisted tokens have a detail page too. */
    export async function loadItemById(id: string): Promise<LoadedItem | null> {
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
        // Direct activeListing(collection, tokenId) lookup on both
        // marketplaces — a share-linked listing older than the catalog's
        // capped newest-first scan is still found, never false "Not
        // listed". A failed read keeps price null and flags the listing
        // state unknown instead of claiming unlisted.
        const listingResult = await readActiveListingForToken(collectionKey, tokenIdBig);
        const listing = listingResult.data;
        const baseName = registered?.name || listing?.collectionName || collectionKey.slice(0, 10) + "…";
        return {
          id: collectionKey + ":" + tokenIdText,
          collectionKey,
          collectionName: baseName,
          category: (registered?.category || listing?.category || "Uncategorized").split(" · ")[0],
          tokenId,
          name: meta.name ?? baseName + " #" + tokenIdText,
          image: meta.image,
          priceEth: listing ? Number(listing.priceEth) : null,
          priceWei: listing?.priceWei ?? null,
          listingId: listing?.listingId ?? null,
          listingMarketplace: listing?.marketplace ?? null,
          seller: listing?.seller ?? null,
          traits: meta.traits,
          rarityRank: null,
          source: "chain",
          listingUnknown: !listing && Boolean(listingResult.error),
        };
      } catch (cause) {
        if ((cause as { code?: string }).code === "CALL_EXCEPTION") return null;
        throw cause;
      }
    }
