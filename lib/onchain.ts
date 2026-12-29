/**
 * Onchain reads for the gallery.
 *
 * Everything here is read-only and comes straight from Base mainnet. Contract
 * addresses resolve from public/config.json (or the NEXT_PUBLIC_* env vars), so
 * deploying the protocol needs no site rebuild — the pages pick addresses up on
 * the next load and render whatever the chain actually holds.
 */

import { Contract, Interface, formatEther } from "ethers";
import { loadChainConfig } from "./chain-config";
import { BASE_RPC_URL, getBaseProvider } from "./rpc";
import { isTransientRpcError, mapBounded } from "./market/format";
import { listingScanWindow } from "./market/listing-scan";

export { isTransientRpcError, mapBounded };

export const BASE_RPC = BASE_RPC_URL;

const REGISTRY_ABI = [
  "function page(uint256 offset, uint256 limit) view returns ((address collection, address artist, string name, string category, string metadataURI, uint64 registeredAt, bool active)[])",
  "function get(address collection) view returns ((address collection, address artist, string name, string category, string metadataURI, uint64 registeredAt, bool active))",
  "function collectionCount() view returns (uint256)",
  "function isActive(address collection) view returns (bool)",
  "function artistOf(address collection) view returns (address)",
];

const MARKETPLACE_ABI = [
  "function listingCount() view returns (uint256)",
  "function listings(uint256 listingId) view returns (address seller, address collection, uint256 tokenId, uint256 price, bool active)",
  "function activeListing(address collection, uint256 tokenId) view returns (uint256)",
  "function feeBps() view returns (uint96)",
];

const TOKEN_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function totalSupply() view returns (uint256)",
  "function totalMinted() view returns (uint256)",
  "function maxSupply() view returns (uint256)",
  "function MAX_SUPPLY() view returns (uint256)",
  "function mintPrice() view returns (uint256)",
  "function saleOpen() view returns (bool)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function getApproved(uint256 tokenId) view returns (address)",
  "function isApprovedForAll(address owner,address operator) view returns (bool)",
  "function royaltyInfo(uint256 tokenId, uint256 salePrice) view returns (address receiver, uint256 amount)",
];

export function getProvider() {
  return getBaseProvider();
}

/** Canonical Multicall3 deployment (same address on Base mainnet). */
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const MULTICALL_ABI = [
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])",
];

export type MulticallRequest = { target: string; iface: Interface; fragment: string; args: unknown[] };

const MULTICALL_CHUNK = 100;

/**
 * Batch many view calls into Multicall3 eth_calls (chunked, bounded
 * concurrency). Returns decoded results in request order, null where a
 * call reverted. On a network/rate-limit failure there is NO fallback
 * burst of individual calls — results are null (unknown). Only a
 * non-transient Multicall3 failure (e.g. aggregate3 unavailable) falls
 * back, and then with bounded concurrency.
 */
export async function multicall(requests: MulticallRequest[]): Promise<(unknown[] | null)[]> {
  if (!requests.length) return [];
  const provider = getProvider();
  const chunks: MulticallRequest[][] = [];
  for (let i = 0; i < requests.length; i += MULTICALL_CHUNK) chunks.push(requests.slice(i, i + MULTICALL_CHUNK));
  try {
    const perChunk = await mapBounded(chunks, 3, async (chunk) => {
      const mc = new Contract(MULTICALL3, MULTICALL_ABI, provider);
      const calls = chunk.map((r) => ({
        target: r.target,
        allowFailure: true,
        callData: r.iface.encodeFunctionData(r.fragment, r.args),
      }));
      const rows = (await mc.aggregate3(calls)) as [boolean, string][];
      return rows.map((row, i) => {
        if (!row[0] || row[1] === "0x") return null;
        try {
          return [...chunk[i].iface.decodeFunctionResult(chunk[i].fragment, row[1])] as unknown[];
        } catch {
          return null;
        }
      });
    });
    return perChunk.flat();
  } catch (error) {
    if (isTransientRpcError(error)) return requests.map(() => null);
    return mapBounded(requests, 4, async (r) => {
      try {
        const contract = new Contract(r.target, r.iface, provider);
        const value = await contract.getFunction(r.fragment)(...r.args);
        return Array.isArray(value) ? [...value] : [value];
      } catch {
        return null;
      }
    });
  }
}

export type ChainCollection = {
  address: string;
  artist: string;
  name: string;
  category: string;
  metadataURI: string;
  registeredAt: number;
  active: boolean;
};

export type ChainListing = {
  listingId: number;
  marketplace: string;
  seller: string;
  collection: string;
  collectionName: string;
  category: string;
  tokenId: number;
  priceWei: string;
  priceEth: string;
  tokenURI: string;
};

export type ChainCollectionDetail = ChainCollection & {
  symbol: string;
  minted: number | null;
  maxSupply: number | null;
  mintPriceEth: string | null;
  saleOpen: boolean | null;
  /** Creator royalty as a percent of sale price (royaltyInfo on 10,000). */
  royaltyPercent: number | null;
};

export type ReadResult<T> = { data: T; error: string | null; configured: boolean };

function toCollection(raw: {
  collection: string;
  artist: string;
  name: string;
  category: string;
  metadataURI: string;
  registeredAt: bigint;
  active: boolean;
}): ChainCollection {
  return {
    address: raw.collection,
    artist: raw.artist,
    name: raw.name,
    category: raw.category,
    metadataURI: raw.metadataURI,
    registeredAt: Number(raw.registeredAt),
    active: raw.active,
  };
}

/** Read every registered collection in bounded pages for complete portfolio and gallery scans. */
export async function readAllRegistry(pageSize = 48): Promise<ReadResult<ChainCollection[]>> {
  const config = await loadChainConfig();
  if (!config.registry) return { data: [], error: null, configured: false };
  try {
    const registry = new Contract(config.registry, REGISTRY_ABI, getProvider());
    const totalRaw = BigInt(await registry.collectionCount());
    if (totalRaw > 10000n) {
      return { data: [], error: "The registry exceeds the current browser indexing safety limit.", configured: true };
    }
    const total = Number(totalRaw);
    const offsets = Array.from({ length: Math.ceil(total / pageSize) }, (_, i) => i * pageSize);
    const pages = await mapBounded(offsets, 4, (offset) =>
      registry.page(offset, Math.min(pageSize, total - offset)) as Promise<Parameters<typeof toCollection>[0][]>);
    return { data: pages.flatMap((page) => page.map(toCollection)), error: null, configured: true };
  } catch (err) {
    return { data: [], error: explain(err), configured: true };
  }
}

/** One collection, straight from the registry. */
export async function readCollection(address: string): Promise<ReadResult<ChainCollection | null>> {
  const config = await loadChainConfig();
  if (!config.registry) return { data: null, error: null, configured: false };

  try {
    const registry = new Contract(config.registry, REGISTRY_ABI, getProvider());
    const raw = (await registry.get(address)) as Parameters<typeof toCollection>[0];
    if (raw.collection === "0x0000000000000000000000000000000000000000") {
      return { data: null, error: null, configured: true };
    }
    return { data: toCollection(raw), error: null, configured: true };
  } catch (err) {
    return { data: null, error: explain(err), configured: true };
  }
}

/** Token-level detail for a collection page (supply, price, royalty, sale state). */
export async function readCollectionDetail(address: string): Promise<ReadResult<ChainCollectionDetail | null>> {
  const base = await readCollection(address);
  if (!base.data) return { data: null, error: base.error, configured: base.configured };

  const token = new Contract(address, TOKEN_ABI, getProvider());
  const [symbol, minted, maxSupply, mintPrice, saleOpen, royalty] = await Promise.all([
    token.symbol().catch(() => ""),
    // PLUCOCollection reports totalSupply/MAX_SUPPLY; Originals reports
    // totalMinted/maxSupply. Accept either, never invent a number.
    token.totalMinted().catch(() => token.totalSupply().catch(() => null)),
    token.maxSupply().catch(() => token.MAX_SUPPLY().catch(() => null)),
    token.mintPrice().catch(() => null),
    token.saleOpen().catch(() => null),
    token.royaltyInfo(0, BigInt(10_000)).catch(() => null),
  ]);

  return {
    data: {
      ...base.data,
      symbol: String(symbol ?? ""),
      minted: minted === null ? null : Number(minted),
      maxSupply: maxSupply === null ? null : Number(maxSupply),
      mintPriceEth: mintPrice === null ? null : formatEther(mintPrice as bigint),
      saleOpen: saleOpen === null ? null : Boolean(saleOpen),
      royaltyPercent: royalty ? Number((royalty as [string, bigint])[1]) / 100 : null,
    },
    error: null,
    configured: true,
  };
}

export type ListingsResult = ReadResult<ChainListing[]> & {
  /** Total listings ever created, all marketplaces. */
  total: number;
  /**
   * True when the stale-row scan bound stopped the read before reaching
   * the requested number of tradable listings while older listings remain
   * unscanned — the result is a labelled partial scan, not the full set.
   */
  scanBoundHit?: boolean;
};

/** Listing ids scanned per marketplace before the labelled bound stops us. */
export function listingScanBound(max: number): number {
  return Math.max(1_000, max * 10);
}

type ListingCandidate = { id: number; marketplace: string; seller: string; collection: string; tokenId: bigint; price: bigint };

/**
 * Resolve listing candidates against token/registry state, keeping only
 * tradable rows (seller still owns, marketplace still approved, registry
 * active). Returns kept rows plus how many collections' registry status
 * could not be read (their rows are withheld, never assumed active).
 */
async function resolveTradableListings(
  candidates: ListingCandidate[],
  registryAddress: string
): Promise<{ listings: ChainListing[]; registryUnknown: number }> {
  if (!candidates.length) return { listings: [], registryUnknown: 0 };
  const tokenIface = new Interface(TOKEN_ABI);
  const registryIface = new Interface(REGISTRY_ABI);
  const collections = [...new Set(candidates.map((row) => row.collection.toLowerCase()))];
  const [tokenRows, registryRows] = await Promise.all([
    multicall(candidates.flatMap((row) => [
      { target: row.collection, iface: tokenIface, fragment: "tokenURI", args: [row.tokenId] },
      { target: row.collection, iface: tokenIface, fragment: "ownerOf", args: [row.tokenId] },
      { target: row.collection, iface: tokenIface, fragment: "getApproved", args: [row.tokenId] },
      { target: row.collection, iface: tokenIface, fragment: "isApprovedForAll", args: [row.seller, row.marketplace] },
    ])),
    registryAddress
      ? multicall(collections.map((collection) => ({ target: registryAddress, iface: registryIface, fragment: "get", args: [collection] })))
      : Promise.resolve(collections.map(() => null)),
  ]);
  const infoByCollection = new Map<string, { name: string; category: string; active: boolean | null }>();
  let registryUnknown = 0;
  collections.forEach((collection, i) => {
    const raw = registryRows[i]?.[0] as { name: string; category: string; active: boolean } | undefined;
    if (!raw && registryAddress) registryUnknown += 1;
    infoByCollection.set(collection, raw ? { name: raw.name, category: raw.category, active: raw.active } : { name: "", category: "", active: registryAddress ? null : true });
  });
  const listings = candidates.flatMap((row, i) => {
    const [uri, owner, approved, approvedAll] = [0, 1, 2, 3].map((offset) => tokenRows[i * 4 + offset]?.[0]);
    const collectionInfo = infoByCollection.get(row.collection.toLowerCase())!;
    const stillOwned = String(owner ?? "").toLowerCase() === row.seller.toLowerCase();
    const stillApproved = String(approved ?? "").toLowerCase() === row.marketplace.toLowerCase() || Boolean(approvedAll);
    if (collectionInfo.active !== true || !stillOwned || !stillApproved) return [];
    return [{
      listingId: row.id,
      marketplace: row.marketplace,
      seller: row.seller,
      collection: row.collection,
      collectionName: collectionInfo.name || `${row.collection.slice(0, 6)}…${row.collection.slice(-4)}`,
      category: collectionInfo.category,
      tokenId: Number(row.tokenId),
      priceWei: row.price.toString(),
      priceEth: formatEther(row.price),
      tokenURI: String(uri ?? ""),
    }];
  });
  return { listings, registryUnknown };
}

/**
 * Active listings, newest first, with the collection name and token URI
 * resolved. Stale rows (sold/transferred/unapproved/delisted) do not eat
 * the cap: scanning continues into older windows until `max` tradable
 * listings per marketplace are found, history runs out, or the labelled
 * scan bound is hit.
 */
export async function readListings(max = 24): Promise<ListingsResult> {
  const config = await loadChainConfig();
  const addresses = [...new Set([config.marketplace, config.legacyMarketplace].filter(Boolean))] as string[];
  if (!addresses.length) return { data: [], error: null, configured: false, total: 0 };

  try {
    const marketIface = new Interface(MARKETPLACE_ABI);
    const counts = await multicall(addresses.map((address) => ({ target: address, iface: marketIface, fragment: "listingCount", args: [] })));
    let total = 0;
    const cursors = addresses.map((address, index) => {
      if (!counts[index]) {
        throw new Error("Could not read the marketplace listing count from Base; the number of listings is unknown, not zero.");
      }
      const totalRaw = BigInt(counts[index]![0] as bigint);
      if (totalRaw > 1_000_000n) throw new Error("Marketplace listing history exceeds the browser safety limit.");
      const count = Number(totalRaw);
      total += count;
      // Listing ids are 0-based (activeListing returns listingId + 1), so
      // the highest valid id for `count` listings is count - 1 — never 0
      // skipped, never id == count scanned.
      return { address, end: count - 1, scanned: 0, kept: 0 };
    });

    const bound = listingScanBound(max);
    const windowSize = 200;
    const listings: ChainListing[] = [];
    let registryUnknown = 0;
    let scanBoundHit = false;
    // Newest-first windows, each window one Multicall3 eth_call instead of
    // one eth_call per listing. A window full of stale rows advances the
    // cursor instead of silently shrinking the catalog.
    while (cursors.some((cursor) => cursor.end >= 0 && cursor.kept < max)) {
      let progressed = false;
      for (const cursor of cursors) {
        if (cursor.end < 0 || cursor.kept >= max) continue;
        if (cursor.scanned >= bound) {
          scanBoundHit = true;
          continue;
        }
        progressed = true;
        const window = listingScanWindow(cursor.end, windowSize);
        if (!window) continue;
        const ids = window.ids;
        cursor.end = window.nextEnd;
        cursor.scanned += ids.length;
        const rows = await multicall(ids.map((id) => ({ target: cursor.address, iface: marketIface, fragment: "listings", args: [id] })));
        const candidates: ListingCandidate[] = [];
        ids.forEach((id, i) => {
          const raw = rows[i] as [string, string, bigint, bigint, boolean] | null;
          if (raw && raw[4]) {
            candidates.push({ id, marketplace: cursor.address, seller: raw[0], collection: raw[1], tokenId: BigInt(raw[2]), price: BigInt(raw[3]) });
          }
        });
        const resolved = await resolveTradableListings(candidates, config.registry);
        registryUnknown += resolved.registryUnknown;
        const room = max - cursor.kept;
        const kept = resolved.listings.slice(0, room);
        cursor.kept += kept.length;
        listings.push(...kept);
      }
      if (!progressed) break;
    }
    if (cursors.some((cursor) => cursor.end >= 0 && cursor.kept < max && cursor.scanned >= bound)) {
      scanBoundHit = true;
    }
    const notes: string[] = [];
    if (registryUnknown) {
      notes.push("Registry status could not be read for " + registryUnknown + " collection(s); their listings are withheld rather than assumed active.");
    }
    if (scanBoundHit) {
      notes.push("Listing scan hit its safety bound (" + bound.toLocaleString() + " listing ids per marketplace) before finding " + max + " tradable listings per marketplace; older active listings beyond the bound are not included.");
    }
    return {
      data: listings,
      error: notes.length ? notes.join(" ") : null,
      configured: true,
      total,
      scanBoundHit,
    };
  } catch (err) {
    return { data: [], error: explain(err), configured: true, total: 0 };
  }
}

/**
 * Direct active-listing lookup for one token on both marketplaces via
 * `activeListing(collection, tokenId)` — never a capped newest-first
 * scan, so a share-linked older listing is found. Returns the cheapest
 * tradable listing (exact wei compare), null when neither marketplace
 * has one, and an error when a marketplace read failed (unknown, which
 * callers must not render as "not listed").
 */
export async function readActiveListingForToken(
  collection: string,
  tokenId: bigint
): Promise<ReadResult<ChainListing | null>> {
  const config = await loadChainConfig();
  const addresses = [...new Set([config.marketplace, config.legacyMarketplace].filter(Boolean))] as string[];
  if (!addresses.length) return { data: null, error: null, configured: false };
  try {
    const marketIface = new Interface(MARKETPLACE_ABI);
    const pointers = await multicall(
      addresses.map((address) => ({ target: address, iface: marketIface, fragment: "activeListing", args: [collection, tokenId] }))
    );
    const failures: string[] = [];
    const candidates: ListingCandidate[] = [];
    await Promise.all(addresses.map(async (address, index) => {
      const row = pointers[index];
      if (!row) {
        failures.push(address);
        return;
      }
      const pointer = BigInt(row[0] as bigint);
      if (pointer === 0n) return;
      const listingId = pointer - 1n;
      if (listingId > BigInt(Number.MAX_SAFE_INTEGER)) {
        failures.push(address);
        return;
      }
      const rows = await multicall([{ target: address, iface: marketIface, fragment: "listings", args: [listingId] }]);
      const raw = rows[0] as [string, string, bigint, bigint, boolean] | null;
      if (!raw) {
        failures.push(address);
        return;
      }
      // A stale pointer (inactive, or pointing at another token) is not a
      // listing for this token.
      if (!raw[4] || raw[1].toLowerCase() !== collection.toLowerCase() || BigInt(raw[2]) !== tokenId) return;
      candidates.push({ id: Number(listingId), marketplace: address, seller: raw[0], collection: raw[1], tokenId: BigInt(raw[2]), price: BigInt(raw[3]) });
    }));
    const resolved = await resolveTradableListings(candidates, config.registry);
    if (resolved.registryUnknown) failures.push("registry");
    const cheapest = resolved.listings.reduce<ChainListing | null>(
      (best, row) => (best === null || BigInt(row.priceWei) < BigInt(best.priceWei) ? row : best),
      null
    );
    return {
      data: cheapest,
      error: failures.length
        ? "The active listing for this token could not be fully read from Base (" + failures.length + " read(s) failed), so whether it is listed is unknown."
        : null,
      configured: true,
    };
  } catch (err) {
    return { data: null, error: explain(err), configured: true };
  }
}

/** Marketplace protocol fee, for showing what a sale costs. */
export async function readMarketFee(): Promise<number | null> {
  const config = await loadChainConfig();
  if (!config.marketplace) return null;
  try {
    const market = new Contract(config.marketplace, MARKETPLACE_ABI, getProvider());
    return Number(await market.feeBps()) / 100;
  } catch {
    return null;
  }
}

function explain(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/could not coalesce|network|failed to fetch|missing response/i.test(raw)) {
    return "Couldn't reach Base right now. The addresses are set, the read just failed — retry in a moment.";
  }
  return raw.length > 160 ? raw.slice(0, 160) + "…" : raw;
}

export function basescanAddress(address: string) {
  return `https://basescan.org/address/${address}`;
}

export function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
