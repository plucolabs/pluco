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
import { fetchMetadataJson, parseTokenMetadata, type TokenMetadata } from "./uri";
import { withRarity } from "./rarity";
import type { MarketItem, Offer } from "./types";
import { sortOffersForDisplay } from "./offers";
import { classifyProbeFailure, scanStatus, type ScanStatus } from "./probe-core";
import {
  UNIFIED_MARKETPLACE_ABI,
  decodeOfferTuple,
  isEthPayment,
  paymentTokenInfo,
} from "@/lib/contracts";

const TOKEN_ABI = [
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
];

const OFFER_ABI = UNIFIED_MARKETPLACE_ABI;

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
  /**
   * Typed scan outcome: "rpc-error" (nothing could be read — unknown,
   * not zero holders), "unknown-supply" (minted supply itself unknown),
   * "empty" (supply is genuinely zero), "partial", or "complete".
   */
  status: ScanStatus | "unknown-supply";
  /** ownerOf reads that RPC-failed (reverted/burned tokens excluded). */
  rpcFailures: number;
};

/**
 * Distinct holders by ownerOf over the minted ids. Collections may be
 * 0-based (ids 0..minted-1) or 1-based (1..minted): token 0 is probed
 * first and included when it exists; an RPC-failed probe scans both
 * ranges and labels the result partial. Burned tokens are skipped; a
 * scan where nothing resolves reports null, not zero.
 */
export async function readCollectionOwners(address: string, minted: number | null): Promise<OwnersResult> {
  if (minted === null) return { owners: null, scanned: 0, partial: true, status: "unknown-supply", rpcFailures: 0 };
  if (minted <= 0) return { owners: null, scanned: 0, partial: false, status: "empty", rpcFailures: 0 };
  const bounded = Math.min(minted, OWNER_SCAN_CAP);
  const token = new Contract(address, TOKEN_ABI, getProvider());
  let rpcFailures = 0;
  const readOwner = async (tokenId: number): Promise<string | null> => {
    try {
      return String(await token.ownerOf(tokenId)).toLowerCase();
    } catch (cause) {
      // A revert means that token is absent/burned; an RPC failure
      // means its holder is unknown. Only the latter is counted here.
      if (classifyProbeFailure(cause) === "rpc-error") rpcFailures += 1;
      return null;
    }
  };
  // Probe token 0: present => 0-based ids 0..bounded-1; definitively
  // absent => 1-based 1..bounded; RPC-failed => scan 0..bounded and
  // stay partial (the probe failure already counted).
  let zeroOwner: string | null = null;
  let zeroState: "present" | "absent" | "unknown" = "unknown";
  try {
    zeroOwner = String(await token.ownerOf(0)).toLowerCase();
    zeroState = "present";
  } catch (cause) {
    if (classifyProbeFailure(cause) === "rpc-error") rpcFailures += 1;
    else zeroState = "absent";
  }
  const ids = zeroState === "present"
    ? Array.from({ length: bounded - 1 }, (_, index) => index + 1)
    : zeroState === "absent"
      ? Array.from({ length: bounded }, (_, index) => index + 1)
      : Array.from({ length: bounded }, (_, index) => index + 1);
  const rest = await mapConcurrent(ids, readOwner);
  const holders = zeroState === "present" ? [zeroOwner, ...rest] : rest;
  const attempted = zeroState === "unknown" ? bounded + 1 : bounded;
  const resolved = holders.filter((holder): holder is string => Boolean(holder));
  const status = scanStatus({
    attempted, resolved: resolved.length, rpcFailures, capped: minted > OWNER_SCAN_CAP,
  });
  return {
    owners: resolved.length ? new Set(resolved).size : null,
    scanned: resolved.length,
    partial: status === "partial" || status === "rpc-error",
    status,
    rpcFailures,
  };
}

/** Metadata fetches are creator-hosted: bounded separately from chain
 *  reads, and identical tokenURIs are fetched once. */
const METADATA_CONCURRENCY = 8;

async function readTokenMetadata(uri: string): Promise<TokenMetadata> {
  return parseTokenMetadata(await fetchMetadataJson(uri, { timeoutMs: 4_000 }));
}

async function mapBounded<T, R>(values: T[], limit: number, task: (value: T) => Promise<R>): Promise<R[]> {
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

export type CollectionItemsResult = {
  items: MarketItem[];
  /** True when supply exceeds the scan cap or some tokens were unreadable. */
  partial: boolean;
  enumerated: boolean;
  /** Typed scan outcome; "rpc-error" = nothing read, unknown — not empty. */
  status: ScanStatus | "unknown-supply";
  rpcFailures: number;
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
  if (minted === null) {
    return { items: listed, partial: true, enumerated: false, status: "unknown-supply", rpcFailures: 0 };
  }
  if (minted <= 0) {
    return { items: listed, partial: false, enumerated: false, status: "empty", rpcFailures: 0 };
  }
  const bounded = Math.min(minted, ITEM_SCAN_CAP);
  const key = address.toLowerCase();
  const token = new Contract(address, TOKEN_ABI, getProvider());
  let rpcFailures = 0;
  type UriRow = { tokenId: number; uri: string | null; rpcFailed: boolean };
  const readUri = async (tokenId: number): Promise<UriRow> => {
    try {
      return { tokenId, uri: String(await token.tokenURI(tokenId)), rpcFailed: false };
    } catch (cause) {
      const rpcFailed = classifyProbeFailure(cause) === "rpc-error";
      if (rpcFailed) rpcFailures += 1;
      return { tokenId, uri: null, rpcFailed };
    }
  };
  // Probe token 0 (0-based collections mint it; 1-based revert). An
  // RPC-failed probe keeps token 0 in the scan and labels it partial.
  const zeroRow = await readUri(0);
  const zeroPresent = zeroRow.uri !== null || zeroRow.rpcFailed;
  const restIds = zeroPresent && !zeroRow.rpcFailed
    ? Array.from({ length: bounded - 1 }, (_, index) => index + 1)
    : Array.from({ length: bounded }, (_, index) => index + 1);
  const uriRows: UriRow[] = [
    ...(zeroPresent ? [zeroRow] : []),
    ...(await mapConcurrent(restIds, readUri)),
  ];
  const uniqueUris = [...new Set(uriRows.flatMap((row) => (row.uri ? [row.uri] : [])))];
  const metadataByUri = new Map<string, TokenMetadata>(
    await mapBounded(uniqueUris, METADATA_CONCURRENCY, async (uri) => [uri, await readTokenMetadata(uri)] as const)
  );
  const emptyMeta: TokenMetadata = { name: null, image: null, traits: [] };
  const rows = uriRows.map(({ tokenId, uri, rpcFailed }): MarketItem | null => {
    const existing = listedByToken.get(tokenId);
    if (!uri) {
      if (existing) return existing;
      if (uri === "") {
        // tokenURI answered with an empty string: token exists, no metadata.
        return {
          id: key + ":" + tokenId, collectionKey: key, collectionName, category,
          tokenId, name: collectionName + " #" + tokenId, image: null,
          priceEth: null, priceWei: null, listingId: null,
          listingMarketplace: null, seller: null, traits: [],
          rarityRank: null, source: "chain",
        };
      }
      // RPC-failed tokenURI: the token is in the minted range but its
      // metadata is unknown — retain it (labelled partial) instead of
      // silently dropping it. A definitive revert stays absent/burned.
      if (!rpcFailed) return null;
      return {
        id: key + ":" + tokenId,
        collectionKey: key,
        collectionName,
        category,
        tokenId,
        name: collectionName + " #" + tokenId,
        image: null,
        priceEth: null,
        priceWei: null,
        listingId: null,
        listingMarketplace: null,
        seller: null,
        traits: [],
        rarityRank: null,
        source: "chain",
      };
    }
    const meta = metadataByUri.get(uri) ?? emptyMeta;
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
  });
  const found = rows.filter((row): row is MarketItem => row !== null);
  // Listed tokens belong in the grid regardless of scan bounds: token 0,
  // tokens beyond the cap, and tokens whose tokenURI reverted alike.
  const foundIds = new Set(found.map((item) => item.tokenId));
  for (const item of listed) {
    if (!foundIds.has(item.tokenId)) found.push(item);
  }
  const status = scanStatus({
    attempted: uriRows.length,
    resolved: uriRows.filter((row) => row.uri !== null).length,
    rpcFailures,
    capped: minted > ITEM_SCAN_CAP,
  });
  return {
    items: withRarity(found),
    partial: status === "partial" || status === "rpc-error",
    enumerated: true,
    status,
    rpcFailures,
  };
}

export type CollectionOffersResult = {
  /**
   * "disabled" = gated off in config (offers null, never an empty book);
   * "rpc-error" = every token read failed (unknown, not empty);
   * "partial" = some tokens unreadable, offers shown are a lower bound.
   */
  status: "disabled" | "complete" | "partial" | "rpc-error" | "empty";
  offers: Offer[] | null;
  failures: number;
  scanned: number;
  /**
   * True when a scan cap truncated the book: more tokens than
   * ITEM_SCAN_CAP, or a token with more than OFFER_SCAN_CAP offers
   * (only its newest offers were read). A truncated book is partial —
   * the best offer may sit in the unscanned remainder — and is never
   * reported "complete".
   */
  truncated: boolean;
  error: string | null;
};

/**
 * Active, unexpired onchain offers across the given tokens, best first,
 * with a typed outcome distinguishing gated-off, genuinely empty,
 * partial, and RPC-failed (unknown) offer books.
 */
export async function readCollectionOffersTyped(
  address: string,
  collectionName: string,
  tokenIds: number[]
): Promise<CollectionOffersResult> {
  const config = await loadChainConfig();
  // Effective gate: flag on AND a unified marketplace configured.
  if (config.marketplaceOffersEnabled !== true || !config.unifiedMarketplace) {
    return { status: "disabled", offers: null, failures: 0, scanned: 0, truncated: false, error: null };
  }
  const market = new Contract(config.unifiedMarketplace, [...OFFER_ABI], getProvider());
  const now = Math.floor(Date.now() / 1000);
  let failures = 0;
  let truncatedTokens = 0;
  const scanned = tokenIds.slice(0, ITEM_SCAN_CAP);
  const tokensTruncated = tokenIds.length > scanned.length;
  const perToken = await mapConcurrent(scanned, async (tokenId) => {
    try {
      const total = BigInt(await market.getOfferCount(address, BigInt(tokenId)));
      if (total === 0n) return [];
      if (total > BigInt(OFFER_SCAN_CAP)) truncatedTokens += 1;
      const offset = total > BigInt(OFFER_SCAN_CAP) ? total - BigInt(OFFER_SCAN_CAP) : 0n;
      const ids = (await market.getOffers(address, BigInt(tokenId), offset, OFFER_SCAN_CAP)) as bigint[];
      const rows = await Promise.all(
        ids.map(async (id) => {
          const row = await market.offers(id);
          const decoded = decodeOfferTuple(row);
        if (!decoded) throw new Error("Offer row could not be decoded.");
        const eth = isEthPayment(decoded.paymentToken);
        return {
            id: "offer-" + id.toString(),
            itemId: address.toLowerCase() + ":" + tokenId,
            collectionKey: address.toLowerCase(),
            collectionName,
            tokenId,
            priceEth: eth ? Number(formatEther(decoded.amount)) : null,
            paymentToken: decoded.paymentToken,
            amount: decoded.amount.toString(),
            paymentSymbol: paymentTokenInfo(decoded.paymentToken).symbol,
            from: decoded.bidder,
            at: null,
            expiresAt: Number(decoded.expiresAt),
            active: decoded.active,
          };
        })
      );
      return rows.filter((row) => row.active && row.expiresAt > now);
    } catch {
      failures += 1;
      return [];
    }
  });
  const offers = sortOffersForDisplay(
    perToken.flat().map(({ active: _active, ...offer }) => ({ ...offer, source: "chain" as const }))
  );
  const truncated = tokensTruncated || truncatedTokens > 0;
  if (scanned.length && failures === scanned.length) {
    return {
      status: "rpc-error",
      offers: null,
      failures,
      scanned: scanned.length,
      truncated,
      error: "Onchain offers could not be read from Base; the offer book is unknown, not empty.",
    };
  }
  if (!scanned.length) {
    return { status: "empty", offers: [], failures: 0, scanned: 0, truncated: false, error: null };
  }
  const partialNotes: string[] = [];
  if (failures) {
    partialNotes.push(
      "Offers for " + failures + " of " + scanned.length + " items could not be read from Base, so this offer book is partial — the best offer may be missing."
    );
  }
  if (tokensTruncated) {
    partialNotes.push(
      "Only the first " + scanned.length + " of " + tokenIds.length + " items were scanned for offers, so this offer book is partial — offers on the remaining items are not shown."
    );
  }
  if (truncatedTokens) {
    partialNotes.push(
      truncatedTokens + " item(s) have more than " + OFFER_SCAN_CAP + " offers; only the newest " + OFFER_SCAN_CAP + " per item were read, so an older higher offer may be missing."
    );
  }
  return {
    status: failures || truncated ? "partial" : "complete",
    offers,
    failures,
    scanned: scanned.length,
    truncated,
    error: partialNotes.length ? partialNotes.join(" ") : null,
  };
}

/**
 * Back-compatible wrapper: null when gated off, throws when the whole
 * book is RPC-unknown, otherwise the offers (possibly partial — callers
 * that label completeness should use readCollectionOffersTyped).
 */
export async function readCollectionOffers(
  address: string,
  collectionName: string,
  tokenIds: number[]
): Promise<Offer[] | null> {
  const result = await readCollectionOffersTyped(address, collectionName, tokenIds);
  if (result.status === "disabled") return null;
  if (result.status === "rpc-error") throw new Error(result.error ?? "Onchain offers could not be read from Base.");
  return result.offers ?? [];
}
