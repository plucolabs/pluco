/**
 * Builds the marketplace catalog from Base mainnet.
 *
 * Registry page + active listings + ERC-721 metadata, joined by collection. The
 * catalog never invents a number: anything the contracts do not report (holder
 * counts, sale history, listing timestamps) stays null and renders as a dash.
 */

import { Contract, Interface } from "ethers";
import { ChainCollection, getProvider, isSafeTokenId, multicall, multicallTyped, OVERSIZED_TOKEN_ID_LABEL, readActiveListingForToken, readAllRegistry, readCollection, readListings } from "@/lib/onchain";
import { classifyProbeFailure, type ProbeResult } from "./probe-core";
import { isCheaperWei } from "./display-core";
import { mapBounded } from "./format";
import { withRarity } from "./rarity";
import { fetchMetadataJson, parseTokenMetadata, type TokenMetadata } from "./uri";
import { readCollectionMetadata, readContractURI } from "../collection-metadata.ts";
import { ActivityEvent, CollectionSummaryWithCover, MarketItem, Offer } from "./types";

/** Metadata documents fetched in parallel; deduped by URI first. */
const METADATA_CONCURRENCY = 8;

/**
 * One token's metadata through the shared guarded read path
 * (fetchMetadataJson: data:/ipfs gateway fallback/public https with caps)
 * and the shared capped parser, so the catalog renders exactly what the
 * owned/collection scans render. Unreadable metadata is empty, never
 * invented.
 */
async function readMetadata(uri: string, signal?: AbortSignal): Promise<TokenMetadata> {
  if (!uri.trim() || signal?.aborted) return { name: null, image: null, traits: [] };
  return parseTokenMetadata(await fetchMetadataJson(uri, { timeoutMs: 4_000, signal }));
}

export type Catalog = {
  items: MarketItem[];
  collections: CollectionSummaryWithCover[];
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
  /**
   * Set when some collections' minted supply RPC-failed (itemCount null =
   * unknown). A supply function that reverted (absent) does not set this.
   */
  supplyError?: string | null;
  /** True when the listing scan stopped at its safety bound (labelled partial). */
  listingsScanBoundHit?: boolean;
  /** True when listing reads RPC-failed: withheld rows are unknown, not inactive. */
  listingsPartial?: boolean;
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
  itemCount: number | null,
  coverFallback: string | null = null
): CollectionSummaryWithCover {
  // Floor is the cheapest exact-wei listing, converted once for display.
  const floorItem = items.reduce<MarketItem | null>((best, item) => {
    if (item.priceWei === null) return best;
    return best === null || isCheaperWei(item.priceWei, best.priceWei) ? item : best;
  }, null);
  const prices = items.map((item) => item.priceEth).filter((p): p is number => p !== null);
  const listedCount = items.filter((item) => item.listingId !== null).length;
  return {
    key,
    name,
    category,
    address,
    artist,
    floorEth: floorItem ? floorItem.priceEth : prices.length ? Math.min(...prices) : null,
    listedCount,
    itemCount,
    ownerCount: null,
    source,
    description,
    coverImage: items.find((item) => item.image)?.image ?? coverFallback,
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
      listingsPartial: listingsResult.partial ?? false,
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
    let supplyRpcFailures = 0;
    const first = await multicallTyped(
      registry.map((c) => ({ target: c.address, iface: supplyIface, fragment: "totalMinted", args: [] }))
    );
    const missing = registry.filter((_, i) => first[i].status !== "ok");
    const second = await multicallTyped(
      missing.map((c) => ({ target: c.address, iface: supplyIface, fragment: "totalSupply", args: [] }))
    );
    const secondByAddress = new Map(missing.map((c, i) => [c.address.toLowerCase(), second[i]]));
    registry.forEach((collection, i) => {
      const outcome = first[i].status === "ok"
        ? first[i]
        : secondByAddress.get(collection.address.toLowerCase());
      // Absent (both supply functions reverted) = supply not reported;
      // rpc-error = supply unknown. Both render itemCount null, but only
      // the latter is an error worth labelling.
      if (outcome?.status === "rpc-error") supplyRpcFailures += 1;
      const value = outcome?.status === "ok" ? BigInt(outcome.value[0] as bigint) : null;
      mintedByKey.set(
        collection.address.toLowerCase(),
        value !== null && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null
      );
    });
    return { mintedByKey, supplyRpcFailures };
  })();
  // Cover fallback for collections with no listed item carrying art
  // (minted-but-unlisted collections): collection metadata
  // (contractURI, then registry metadataURI), then the first minted
  // token's metadata image. Placeholder URIs (e.g. ipfs://pluco/…)
  // resolve to null honestly — no art is invented.
  const coverPromise = (async () => {
    const listedCover = new Set(
      listings.filter((l) => l.tokenURI).map((l) => l.collection.toLowerCase())
    );
    const need = registry.filter((c) => !listedCover.has(c.address.toLowerCase()));
    const covers = new Map<string, string | null>();
    await mapBounded(need, METADATA_CONCURRENCY, async (collection) => {
      const key = collection.address.toLowerCase();
      try {
        const contractUri = await readContractURI(collection.address);
        const meta = await readCollectionMetadata(contractUri, collection.metadataURI);
        if (meta.coverImage) { covers.set(key, meta.coverImage); return; }
        const tokenIface = new Interface(["function tokenURI(uint256) view returns (string)"]);
        for (const tokenId of [1, 0]) {
          const rows = await multicall([
            { target: collection.address, iface: tokenIface, fragment: "tokenURI", args: [tokenId] },
          ]);
          const uri = rows[0] ? String(rows[0][0]) : "";
          if (!uri) continue;
          const tokenMeta = await readMetadata(uri);
          if (tokenMeta.image) { covers.set(key, tokenMeta.image); return; }
        }
        covers.set(key, null);
      } catch {
        covers.set(key, null);
      }
    });
    return covers;
  })();
  const [metadata, mintedResult, coverByKey] = await Promise.all([metadataPromise, mintedPromise, coverPromise]);
  const mintedByKey = mintedResult.mintedByKey;

  const byToken = new Map<string, MarketItem>();
  listings.forEach((listing, index) => {
    const key = listing.collection.toLowerCase();
    const id = key + ":" + listing.tokenId;
    const meta = metadata[index];
    const registered = nameByAddress.get(key);
    const existing = byToken.get(id);
    const eth = listing.paymentSymbol === "ETH";
    const price = eth && listing.priceEth !== null ? Number(listing.priceEth) : null;
    // A token can carry more than one listing. ETH and ERC-20 prices are
    // not comparable without a feed: an ETH listing is primary, otherwise
    // the cheapest exact amount within the same payment token wins.
    if (existing) {
      const existingEth = existing.paymentSymbol === "ETH" || existing.priceWei !== null;
      if (existingEth && !eth) return;
      if (existingEth === eth) {
        if ((existing.paymentToken ?? "").toLowerCase() !== listing.paymentToken.toLowerCase()) return;
        if (!isCheaperWei(listing.priceAmount, existing.priceAmount ?? existing.priceWei)) return;
      }
    }
    byToken.set(id, {
      id,
      collectionKey: key,
      collectionName: registered?.name || listing.collectionName,
      category: (registered?.category || listing.category || "Uncategorized").split(" · ")[0],
      tokenId: listing.tokenId,
      name: meta.name ?? (registered?.name || listing.collectionName) + " #" + listing.tokenId,
      image: meta.image,
      priceEth: price,
      priceWei: eth ? listing.priceWei : null,
      paymentToken: listing.paymentToken,
      priceAmount: listing.priceAmount,
      paymentSymbol: listing.paymentSymbol,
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

  const chainCollections: CollectionSummaryWithCover[] = registry.map((collection) => {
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
      mintedByKey.get(key) ?? null,
      coverByKey.get(key) ?? null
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
        supplyError: mintedResult.supplyRpcFailures
          ? "Minted supply for " + mintedResult.supplyRpcFailures + " collection(s) could not be read from Base, so their item counts are unknown — not zero."
          : null,
        listingsScanBoundHit: listingsResult.scanBoundHit ?? false,
        listingsPartial: listingsResult.partial ?? false,
      };
    }

const ITEM_TOKEN_ABI = [
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
];

/**
 * A directly-read item; listingUnknown means "not listed" must not be
 * claimed. collectionRegistered/collectionActive are the registry
 * standing as actually read (null = registry read failed/unconfigured,
 * i.e. unknown -- never presented as unregistered); SEO indexing of
 * the item page is gated on registered+active, exactly like the
 * collection page.
 */
export type LoadedItem = MarketItem & {
  listingUnknown?: boolean;
  collectionRegistered: boolean | null;
  collectionActive: boolean | null;
};

/**
 * Read one token straight from Base with a typed outcome, so owned and
 * unlisted tokens have a detail page too: "absent" only when ownerOf
 * definitively reverts (no such token), "rpc-error" when the read never
 * got an answer (unknown — never "not found"). A tokenURI that reverts
 * is absent metadata on an existing token, not a missing token.
 */
export async function loadItemProbe(id: string, signal?: AbortSignal): Promise<ProbeResult<LoadedItem>> {
  const match = /^(0x[a-fA-F0-9]{40}):(\d+)$/.exec(id.trim());
  if (!match) return { status: "absent", error: "Not a collection:tokenId id." };
  const collectionKey = match[1].toLowerCase();
  // Canonical token id: leading zeros stripped, full uint256 range.
  const tokenIdBig = BigInt(match[2]);
  if (tokenIdBig >= (BigInt(1) << BigInt(256))) {
    return { status: "absent", error: "Token id out of range." };
  }
  const tokenIdText = tokenIdBig.toString();
  if (!isSafeTokenId(tokenIdBig)) {
    // MarketItem.tokenId is a number: Number(tokenIdBig) would round
    // this into a different token and every buy/offer/royalty read
    // would target that other token. Exclude it, labelled -- the
    // rpc-error status keeps "not found" from being claimed.
    return {
      status: "rpc-error",
      error: "Token #" + tokenIdText + " is excluded: 1 " + OVERSIZED_TOKEN_ID_LABEL,
    };
  }
  const tokenId = Number(tokenIdBig);
  const token = new Contract(collectionKey, ITEM_TOKEN_ABI, getProvider());
  // Independent legs read in parallel: owner, tokenURI, registry row and
  // the active-listing lookup no longer queue behind each other.
  const [ownerResult, uriResult, registeredResult, listingResult] = await Promise.all([
    token.ownerOf(tokenIdBig).then(
      (owner: unknown) => ({ ok: true as const, owner }),
      (cause: unknown) => ({ ok: false as const, cause })
    ),
    token.tokenURI(tokenIdBig).then(
      (uri: unknown) => ({ ok: true as const, uri: String(uri) }),
      (cause: unknown) => ({ ok: false as const, cause })
    ),
    readCollection(collectionKey),
    readActiveListingForToken(collectionKey, tokenIdBig),
  ]);
  if (!ownerResult.ok) {
    const error = ownerResult.cause instanceof Error ? ownerResult.cause.message : String(ownerResult.cause);
    return classifyProbeFailure(ownerResult.cause) === "absent"
      ? { status: "absent", error }
      : { status: "rpc-error", error };
  }
  if (!ownerResult.owner) return { status: "absent", error: "ownerOf returned no owner." };
  let uri = "";
  if (uriResult.ok) {
    uri = uriResult.uri;
  } else if (classifyProbeFailure(uriResult.cause) === "rpc-error") {
    const error = uriResult.cause instanceof Error ? uriResult.cause.message : String(uriResult.cause);
    return { status: "rpc-error", error };
  }
  // tokenURI reverted: metadata absent, token still exists.
  const meta = uri ? await readMetadata(uri, signal) : { name: null, image: null, traits: [] };
  const registered = registeredResult.data;
  // Direct activeListing(collection, tokenId) lookup on both
  // marketplaces — a share-linked listing older than the catalog's
  // capped newest-first scan is still found, never false "Not listed".
  // A failed read keeps price null and flags the listing state unknown
  // instead of claiming unlisted.
  const listing = listingResult.data;
  const baseName = registered?.name || listing?.collectionName || collectionKey.slice(0, 10) + "…";
  return {
    status: "ok",
    value: {
      id: collectionKey + ":" + tokenIdText,
      collectionKey,
      collectionName: baseName,
      category: (registered?.category || listing?.category || "Uncategorized").split(" · ")[0],
      tokenId,
      name: meta.name ?? baseName + " #" + tokenIdText,
      image: meta.image,
      priceEth: listing && listing.paymentSymbol === "ETH" && listing.priceEth !== null ? Number(listing.priceEth) : null,
      priceWei: listing && listing.paymentSymbol === "ETH" ? listing.priceWei : null,
      paymentToken: listing?.paymentToken ?? null,
      priceAmount: listing?.priceAmount ?? null,
      paymentSymbol: listing?.paymentSymbol ?? null,
      listingId: listing?.listingId ?? null,
      listingMarketplace: listing?.marketplace ?? null,
      seller: listing?.seller ?? null,
      traits: meta.traits,
      rarityRank: null,
      source: "chain",
      listingUnknown: !listing && Boolean(listingResult.error),
      collectionRegistered:
        registeredResult.error || !registeredResult.configured
          ? null
          : registered !== null,
      collectionActive: registered ? registered.active : null,
    },
  };
}

/** Back-compatible wrapper: null only when absent; RPC failure throws. */
export async function loadItemById(id: string, signal?: AbortSignal): Promise<LoadedItem | null> {
  const result = await loadItemProbe(id, signal);
  if (result.status === "ok") return result.value;
  if (result.status === "absent") return null;
  throw new Error(result.error);
}
