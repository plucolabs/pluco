"use client";

/**
 * Collection-page chain reads beyond the catalog: holder count, the full
 * minted item set (not just listings), and active onchain offers.
 *
 * Everything is read from Base and bounded: supplies above the scan caps
 * report partial results instead of pretending to be complete.
 */

import { Contract, formatEther } from "ethers";
import { getProvider } from "@/lib/onchain";
import { loadChainConfig } from "@/lib/chain-config";
import { resolveUri, safeImageUri } from "./uri";
import { withRarity } from "./rarity";
import type { MarketItem, Offer, Trait } from "./types";

const TOKEN_ABI = [
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
];

const OFFER_ABI = [
  "function getOfferCount(address collection,uint256 tokenId) view returns(uint256)",
  "function getOffers(address collection,uint256 tokenId,uint256 offset,uint256 limit) view returns(uint256[])",
  "function offers(uint256 offerId) view returns(address bidder,address collection,uint256 tokenId,uint256 amount,uint64 expiresAt,bool active)",
];

export const OWNER_SCAN_CAP = 2000;
/** Onchain offers read per token: only the newest 50 offer ids are scanned. */
export const OFFER_SCAN_CAP = 50;
export const OFFER_SCAN_NOTE =
  "Only the newest 50 offers per item are read from the onchain offer book; older offers beyond that scan are not shown.";
export const ITEM_SCAN_CAP = 500;
const CONCURRENCY = 24;

async function mapConcurrent<T, R>(values: T[], task: (value: T) => Promise<R>): Promise<R[]> {
  const output = new Array<R>(values.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, values.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= values.length) return;
      output[index] = await task(values[index]);
    }
  });
  await Promise.all(workers);
  return output;
}

export type OwnersResult = {
  /** Distinct current holders across scanned tokens. Null when unreadable. */
  owners: number | null;
  scanned: number;
  partial: boolean;
};

/**
 * Distinct holders by ownerOf over token ids 1..minted (the PLUCO mint
 * convention, same assumption as the portfolio scan). Burned or unreadable
 * tokens are skipped; a scan where nothing resolves reports null, not zero.
 */
export async function readCollectionOwners(address: string, minted: number | null): Promise<OwnersResult> {
  if (minted === null || minted <= 0) return { owners: null, scanned: 0, partial: false };
  const bounded = Math.min(minted, OWNER_SCAN_CAP);
  const token = new Contract(address, TOKEN_ABI, getProvider());
  const holders = await mapConcurrent(
    Array.from({ length: bounded }, (_, index) => index + 1),
    async (tokenId) => {
      try {
        return String(await token.ownerOf(tokenId)).toLowerCase();
      } catch {
        return null;
      }
    }
  );
  const resolved = holders.filter((holder): holder is string => Boolean(holder));
  return {
    owners: resolved.length ? new Set(resolved).size : null,
    scanned: resolved.length,
    partial: minted > OWNER_SCAN_CAP || resolved.length < bounded,
  };
}

type TokenMetadata = { name: string | null; image: string | null; traits: Trait[] };

async function readTokenMetadata(uri: string): Promise<TokenMetadata> {
  const empty: TokenMetadata = { name: null, image: null, traits: [] };
  const url = resolveUri(uri);
  if (!url) return empty;
  try {
    let raw: Record<string, unknown>;
    if (url.startsWith("data:application/json;base64,")) {
      raw = JSON.parse(atob(url.slice(29))) as Record<string, unknown>;
    } else if (url.startsWith("data:application/json,")) {
      raw = JSON.parse(decodeURIComponent(url.slice(22))) as Record<string, unknown>;
    } else {
      const res = await fetch(url, { cache: "force-cache", signal: AbortSignal.timeout(4_000) });
      if (!res.ok) return empty;
      raw = (await res.json()) as Record<string, unknown>;
    }
    const traits: Trait[] = [];
    if (Array.isArray(raw.attributes)) {
      for (const attribute of raw.attributes) {
        if (!attribute || typeof attribute !== "object") continue;
        const record = attribute as Record<string, unknown>;
        if (typeof record.trait_type !== "string" || record.value === undefined || record.value === null) continue;
        traits.push({ type: record.trait_type, value: String(record.value) });
      }
    }
    return {
      name: typeof raw.name === "string" ? raw.name : null,
      image: typeof raw.image === "string" ? safeImageUri(raw.image) || null : null,
      traits,
    };
  } catch {
    return empty;
  }
}

export type CollectionItemsResult = {
  items: MarketItem[];
  /** True when supply exceeds the scan cap or some tokens were unreadable. */
  partial: boolean;
  enumerated: boolean;
};

/**
 * Every minted item in the collection, merged with active listings from the
 * catalog so listed tokens keep their price. Falls back to listed items only
 * when the contract does not report a minted supply.
 */
export async function readCollectionItems(
  address: string,
  collectionName: string,
  category: string,
  minted: number | null,
  listed: MarketItem[]
): Promise<CollectionItemsResult> {
  const listedByToken = new Map(listed.map((item) => [item.tokenId, item]));
  if (minted === null || minted <= 0) {
    return { items: listed, partial: minted === null, enumerated: false };
  }
  const bounded = Math.min(minted, ITEM_SCAN_CAP);
  const key = address.toLowerCase();
  const token = new Contract(address, TOKEN_ABI, getProvider());
  const rows = await mapConcurrent(
    Array.from({ length: bounded }, (_, index) => index + 1),
    async (tokenId): Promise<MarketItem | null> => {
      const existing = listedByToken.get(tokenId);
      try {
        const uri = String(await token.tokenURI(tokenId));
        const meta = uri ? await readTokenMetadata(uri) : { name: null, image: null, traits: [] };
        if (existing) {
          return {
            ...existing,
            name: existing.name || meta.name || collectionName + " #" + tokenId,
            image: existing.image ?? meta.image,
            traits: existing.traits.length ? existing.traits : meta.traits,
          };
        }
        return {
          id: key + ":" + tokenId,
          collectionKey: key,
          collectionName,
          category,
          tokenId,
          name: meta.name ?? collectionName + " #" + tokenId,
          image: meta.image,
          priceEth: null,
          priceWei: null,
          listingId: null,
          listingMarketplace: null,
          seller: null,
          traits: meta.traits,
          rarityRank: null,
          source: "chain",
        };
      } catch {
        return existing ?? null;
      }
    }
  );
  const found = rows.filter((row): row is MarketItem => row !== null);
  // Listed tokens beyond the scan cap still belong in the grid.
  for (const item of listed) {
    if (item.tokenId > bounded) found.push(item);
  }
  return {
    items: withRarity(found),
    partial: minted > ITEM_SCAN_CAP || found.length < bounded,
    enumerated: true,
  };
}

/**
 * Active, unexpired onchain offers across the given tokens, best first.
 * Returns null when the offer book is not enabled for this deployment, so
 * the UI can say so instead of showing an empty book.
 */
export async function readCollectionOffers(
  address: string,
  collectionName: string,
  tokenIds: number[]
): Promise<Offer[] | null> {
  const config = await loadChainConfig();
  if (config.marketplaceOffersEnabled !== true || !config.marketplace) return null;
  const market = new Contract(config.marketplace, OFFER_ABI, getProvider());
  const now = Math.floor(Date.now() / 1000);
  let failures = 0;
  const scanned = tokenIds.slice(0, ITEM_SCAN_CAP);
  const perToken = await mapConcurrent(scanned, async (tokenId) => {
    try {
      const total = BigInt(await market.getOfferCount(address, BigInt(tokenId)));
      if (total === 0n) return [];
      const offset = total > BigInt(OFFER_SCAN_CAP) ? total - BigInt(OFFER_SCAN_CAP) : 0n;
      const ids = (await market.getOffers(address, BigInt(tokenId), offset, OFFER_SCAN_CAP)) as bigint[];
      const rows = await Promise.all(
        ids.map(async (id) => {
          const row = await market.offers(id);
          return {
            id: "offer-" + id.toString(),
            itemId: address.toLowerCase() + ":" + tokenId,
            collectionKey: address.toLowerCase(),
            collectionName,
            tokenId,
            priceEth: Number(formatEther(BigInt(row[3]))),
            from: String(row[0]),
            at: null,
            expiresAt: Number(BigInt(row[4])),
            active: Boolean(row[5]),
          };
        })
      );
      return rows.filter((row) => row.active && row.expiresAt > now);
    } catch {
      failures += 1;
      return [];
    }
  });
  if (scanned.length && failures === scanned.length) {
    throw new Error("Onchain offers could not be read from Base; the offer book is unknown, not empty.");
  }
  return perToken
    .flat()
    .map(({ active: _active, ...offer }) => ({ ...offer, source: "chain" as const }))
    .sort((a, b) => b.priceEth - a.priceEth);
}
