"use client";

import { Contract, Interface } from "ethers";
import { readAllRegistry, getProvider, multicallTyped, mapBounded } from "@/lib/onchain";
import { classifyProbeFailure, probeCall } from "./probe-core";
import type { MarketItem } from "./types";
import { fetchMetadataJson, parseTokenMetadata, type TokenMetadata } from "./uri";

const OWNERSHIP_ABI = [
  "function totalMinted() view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function balanceOf(address owner) view returns (uint256)",
  "function tokenOfOwnerByIndex(address owner,uint256 index) view returns (uint256)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function name() view returns (string)",
];

const MAX_TOKENS_PER_COLLECTION = 2000;
const CONCURRENCY = 24;

/** Metadata fetches are creator-hosted: keep concurrency low and dedupe
 *  identical tokenURIs (many tokens share one metadata document). */
const METADATA_CONCURRENCY = 8;

async function readMetadata(uri: string): Promise<TokenMetadata> {
  return parseTokenMetadata(await fetchMetadataJson(uri, { timeoutMs: 4_000 }));
}

async function mapConcurrent<T, R>(values: T[], limit: number, task: (value: T) => Promise<R>): Promise<R[]> {
  const output = new Array<R>(values.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= values.length) return;
      output[index] = await task(values[index]);
    }
  });
  await Promise.all(workers);
  return output;
}

export type OwnedItemsResult = {
  items: MarketItem[];
  scannedCollections: number;
  unsupportedCollections: number;
  partial: boolean;
  error: string | null;
};

/**
 * Enumerates tokens from PLUCO-registered contracts that expose totalMinted().
 * Each token's owner is verified against ownerOf() on Base; no marketplace
 * listing or browser cache is treated as proof of ownership.
 */
export async function readOwnedItems(address: string): Promise<OwnedItemsResult> {
  const registry = await readAllRegistry();
  if (!registry.configured || registry.error) {
    return { items: [], scannedCollections: 0, unsupportedCollections: 0, partial: false, error: registry.error ?? "The Base collection registry is not configured." };
  }

  const collections = registry.data;
  const provider = getProvider();

  // Collections scan with bounded concurrency (registry order kept in
  // the merged result); each returns its own partial/unsupported flags.
  const perCollection = await mapBounded(collections, 4, async (collection) => {
    let unsupportedCollections = 0;
    let partial = false;
    const items: MarketItem[] = [];
    const contract = new Contract(collection.address, OWNERSHIP_ABI, provider);
    let tokenIds: number[] = [];
    let enumerable = false;
    try {
      const balance = BigInt(await contract.balanceOf(address));
      if (balance > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Wallet NFT balance exceeds the supported range.");
      const count = Number(balance);
      if (count > MAX_TOKENS_PER_COLLECTION) partial = true;
      const bounded = Math.min(count, MAX_TOKENS_PER_COLLECTION);
      const iface = new Interface(OWNERSHIP_ABI);
      const idRows = await multicallTyped(Array.from({ length: bounded }, (_, index) => ({
        target: collection.address, iface, fragment: "tokenOfOwnerByIndex", args: [address, index],
      })));
      tokenIds = idRows.map((row) => {
        if (row.status !== "ok") {
          // RPC failure is unknown, not "not enumerable": label partial
          // before falling back to the minted-range scan.
          if (row.status === "rpc-error") partial = true;
          throw new Error("Enumerable token read failed.");
        }
        const tokenId = BigInt(row.value[0] as bigint);
        if (tokenId > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Token ID exceeds the supported portfolio range.");
        return Number(tokenId);
      });
      enumerable = true;
    } catch (cause) {
      // Many ERC-721 contracts do not implement ERC-721 Enumerable
      // (absent). An RPC failure is unknown — the fallback scan below
      // still runs, but the result stays labelled partial.
      if (classifyProbeFailure(cause) === "rpc-error") partial = true;
    }

    if (!enumerable) {
      let minted: number | null = null;
      const mintedProbe = await probeCall(() => contract.totalMinted());
      const supplyProbe = mintedProbe.status === "ok" ? mintedProbe : await probeCall(() => contract.totalSupply());
      if (supplyProbe.status === "ok") {
        const value = BigInt(supplyProbe.value as bigint);
        if (value <= BigInt(Number.MAX_SAFE_INTEGER)) minted = Number(value);
      } else if (supplyProbe.status === "rpc-error" || mintedProbe.status === "rpc-error") {
        partial = true;
      }
      if (minted !== null) {
        if (minted > MAX_TOKENS_PER_COLLECTION) partial = true;
        // Include token 0: 0-based collections mint ids 0..minted-1,
        // 1-based mint 1..minted. Scanning 0..bounded covers both; the
        // non-existent endpoint reverts ownerOf and is dropped.
        tokenIds = Array.from(
          { length: Math.min(minted, MAX_TOKENS_PER_COLLECTION) + 1 },
          (_, index) => index
        );
      } else {
        // Generic ERC-721 fallback: discover recent incoming Transfer events,
        // then verify current ownership through ownerOf. The bounded window
        // avoids unbounded RPC scans; older transfers are reported as partial.
        const latest = await provider.getBlockNumber();
        const first = Math.max(0, latest - 250_000);
        const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
        const recipientTopic = "0x" + address.toLowerCase().replace(/^0x/, "").padStart(64, "0");
        const discovered = new Set<number>();
        try {
          for (let from = first; from <= latest; from += 10_000) {
            const to = Math.min(latest, from + 9_999);
            const logs = await provider.getLogs({ address: collection.address, fromBlock: from, toBlock: to, topics: [transferTopic, null, recipientTopic] });
            for (const log of logs) {
              const rawId = BigInt(log.topics[3] ?? "0x0");
              if (rawId <= BigInt(Number.MAX_SAFE_INTEGER)) discovered.add(Number(rawId));
            }
          }
          tokenIds = Array.from(discovered);
          partial = true;
        } catch {
          unsupportedCollections++;
          partial = true;
          return { items, unsupportedCollections, partial };
        }
      }
    }

    // ownerOf (non-enumerable path) + tokenURI batch through
    // Multicall3 with typed outcomes. Ownership must be proven: an
    // ownerOf RPC failure withholds the token and labels the scan
    // partial. A tokenURI failure (revert or RPC) never drops a token
    // whose ownership is proven — it is retained with empty metadata
    // and the scan is labelled partial.
    const tokenIface = new Interface(OWNERSHIP_ABI);
    const tokenRows = await multicallTyped(tokenIds.flatMap((tokenId) => [
      ...(enumerable ? [] : [{ target: collection.address, iface: tokenIface, fragment: "ownerOf", args: [tokenId] }]),
      { target: collection.address, iface: tokenIface, fragment: "tokenURI", args: [tokenId] },
    ]));
    const stride = enumerable ? 1 : 2;
    const owned = tokenIds.map((tokenId, index) => {
      const ownerRow = enumerable ? null : tokenRows[index * stride];
      const uriRow = tokenRows[index * stride + (stride - 1)];
      if (!enumerable) {
        if (ownerRow?.status === "rpc-error") { partial = true; return null; }
        const owner = ownerRow?.status === "ok" ? String(ownerRow.value[0]) : "";
        if (owner.toLowerCase() !== address.toLowerCase()) return null;
      }
      if (uriRow.status !== "ok") {
        partial = true;
        return { tokenId, uri: "" };
      }
      return { tokenId, uri: String(uriRow.value[0]) };
    });

    const matches = owned.filter((entry): entry is { tokenId: number; uri: string } => entry !== null);
    const uniqueUris = [...new Set(matches.map((entry) => entry.uri).filter(Boolean))];
    const metadataByUri = new Map<string, TokenMetadata>(
      await mapConcurrent(uniqueUris, METADATA_CONCURRENCY, async (uri) => [uri, await readMetadata(uri)] as const)
    );
    const metadata = matches.map((entry) => metadataByUri.get(entry.uri) ?? { name: null, image: null, traits: [] });
    matches.forEach((entry, index) => {
      const meta = metadata[index];
      items.push({
        id: collection.address.toLowerCase() + ":" + entry.tokenId,
        collectionKey: collection.address.toLowerCase(),
        collectionName: collection.name,
        category: collection.category.split(" · ")[0] || "Uncategorized",
        tokenId: entry.tokenId,
        name: meta.name ?? collection.name + " #" + entry.tokenId,
        image: meta.image,
        priceEth: null,
        priceWei: null,
        listingId: null,
        listingMarketplace: null,
        seller: null,
        traits: meta.traits,
        rarityRank: null,
        source: "chain",
      });
    });
    return { items, unsupportedCollections, partial };
  });

  return {
    items: perCollection.flatMap((row) => row.items),
    scannedCollections: collections.length,
    unsupportedCollections: perCollection.reduce((sum, row) => sum + row.unsupportedCollections, 0),
    partial: perCollection.some((row) => row.partial),
    error: null,
  };
}

/**
 * Merge active listing state into owned items so an owned-but-listed token
 * shows its listed price instead of "not listed". Ownership metadata (name,
 * image, traits) stays from the owned scan; only listing fields are copied.
 */
export function mergeOwnedWithListings(owned: MarketItem[], listed: MarketItem[]): MarketItem[] {
  if (!listed.length) return owned;
  const byId = new Map(listed.map((item) => [item.id.toLowerCase(), item]));
  return owned.map((item) => {
    const listing = byId.get(item.id.toLowerCase());
    if (!listing) return item;
    return {
      ...item,
      priceEth: listing.priceEth,
      // Never carry ""/garbage wei forward: BigInt("") throws downstream
      // (sweep total). A non-ETH listing has no wei price at all.
      priceWei: listing.priceWei && /^\d+$/.test(listing.priceWei) ? listing.priceWei : null,
      priceAmount: listing.priceAmount ?? null,
      paymentToken: listing.paymentToken ?? null,
      paymentSymbol: listing.paymentSymbol ?? null,
      listingId: listing.listingId,
      listingMarketplace: listing.listingMarketplace,
      seller: listing.seller,
    };
  });
}
