"use client";

import { Contract, Interface, formatEther } from "ethers";
import { loadChainConfig } from "@/lib/chain-config";
import { getBaseProvider, withTimeout } from "@/lib/rpc";
import { ActivityEvent } from "./types";
import { ACTIVITY_WINDOW_BLOCKS } from "./collection-stats";
import { marketplaceCacheKey } from "./indexer-core";

const ABI = [
  "event Listed(uint256 indexed listingId,address indexed collection,uint256 indexed tokenId,address seller,uint256 price)",
  "event PriceUpdated(uint256 indexed listingId,uint256 price)",
  "event Delisted(uint256 indexed listingId)",
  "event Sold(uint256 indexed listingId,address indexed buyer,uint256 price,uint256 royalty,uint256 fee)",
  "event OfferMade(uint256 indexed offerId,address indexed collection,uint256 indexed tokenId,address bidder,uint256 amount,uint64 expiresAt)",
  "event OfferAccepted(uint256 indexed offerId,address indexed seller,uint256 amount,uint256 royalty,uint256 fee)",
  "function offers(uint256 offerId) view returns(address bidder,address collection,uint256 tokenId,uint256 amount,uint64 expiresAt,bool active)",
  "function listings(uint256 listingId) view returns (address seller,address collection,uint256 tokenId,uint256 price,bool active)",
  "function name() view returns (string)",
];

const iface = new Interface(ABI);
const TOPICS = ["Listed", "PriceUpdated", "Delisted", "Sold", "OfferMade", "OfferAccepted"].map((name) => iface.getEvent(name)!.topicHash);
const WINDOW_SIZE = ACTIVITY_WINDOW_BLOCKS;

type ListingDetails = { seller: string; collection: string; tokenId: bigint; price: bigint };

export type MarketActivityPage = {
  events: ActivityEvent[];
  fromBlock: number;
  toBlock: number;
  deploymentBlock: number;
  latestBlock: number;
  /**
   * Marketplace logs in the scanned range that failed to decode or whose
   * listing/offer read failed. Non-zero means the retained events are not
   * the complete history of the range; the lifetime indexer persists the
   * count so totals downgrade to found-so-far instead of claiming lifetime.
   */
  decodeFailures: number;
  /** Identity of the marketplace contract set scanned (indexer-core key). */
  marketplaceKey: string;
};

// Shared in-flight + short-TTL cache: the activity page, alerts poll
// and stats hooks all read the same recent window, so concurrent
// callers share one log scan instead of each firing their own.
const ACTIVITY_CACHE_MS = 20_000;
let activityCache: { key: string; at: number; page: MarketActivityPage } | null = null;
let activityInFlight: { key: string; promise: Promise<MarketActivityPage> } | null = null;

export async function readMarketActivity(toBlock?: number): Promise<MarketActivityPage> {
  const key = String(toBlock ?? "latest");
  if (activityCache?.key === key && Date.now() - activityCache.at < ACTIVITY_CACHE_MS) {
    return activityCache.page;
  }
  if (activityInFlight?.key === key) return activityInFlight.promise;
  const promise = withTimeout(readMarketActivityInner(undefined, toBlock), 25_000, "Reading marketplace activity timed out. Retry in a moment.")
    .then((page) => {
      activityCache = { key, at: Date.now(), page };
      return page;
    })
    .finally(() => {
      if (activityInFlight?.promise === promise) activityInFlight = null;
    });
  activityInFlight = { key, promise };
  return promise;
}

// Deployment receipts are immutable: verify once per tx, reuse forever.
const deploymentBlockCache = new Map<string, Promise<number>>();
function deploymentBlock(tx: string, address: string): Promise<number> {
  const key = tx.toLowerCase() + ":" + address.toLowerCase();
  const cached = deploymentBlockCache.get(key);
  if (cached) return cached;
  const pending = getBaseProvider().getTransactionReceipt(tx).then((receipt) => {
    if (!receipt || receipt.status !== 1 || receipt.contractAddress?.toLowerCase() !== address.toLowerCase()) {
      throw new Error("A configured marketplace deployment transaction could not be verified against its contract address.");
    }
    return receipt.blockNumber;
  });
  deploymentBlockCache.set(key, pending);
  pending.catch(() => deploymentBlockCache.delete(key));
  return pending;
}

// Block timestamps and collection names are immutable per block/address;
// share them across scans (bounded so a long session cannot grow forever).
const blockTimeCache = new Map<number, Promise<number>>();
const collectionNameCache = new Map<string, Promise<string>>();
function boundedSet<K, V>(cache: Map<K, V>, key: K, value: V, cap = 500) {
  if (cache.size >= cap) cache.delete(cache.keys().next().value as K);
  cache.set(key, value);
}

/**
 * Read one explicit block range (indexer-lite backfill). Same decoding and
 * deployment verification as the recent window; the caller owns chunking
 * so free-RPC log-range limits are respected adaptively.
 */
export async function readMarketActivityRange(fromBlock: number, toBlock: number): Promise<MarketActivityPage> {
  return withTimeout(readMarketActivityInner(fromBlock, toBlock), 60_000, "Reading marketplace activity range timed out.");
}

type MarketplaceDeployment = { address: string; tx: string };

/** The marketplace contract set actually scanned: configured + verifiable. */
async function marketplaceDeployments(): Promise<MarketplaceDeployment[]> {
  const config = await loadChainConfig();
  return [
    { address: config.marketplace, tx: config.marketplaceDeploymentTx },
    { address: config.legacyMarketplace, tx: config.legacyMarketplaceDeploymentTx },
  ].filter((item): item is MarketplaceDeployment => Boolean(item.address && item.tx));
}

/**
 * Addresses of the marketplace set activity reads scan, so the lifetime
 * indexer can key its cache to exactly this set before reading it.
 */
export async function marketplaceAddresses(): Promise<string[]> {
  const deployments = await marketplaceDeployments();
  if (!deployments.length) throw new Error("Marketplace deployment details are not configured.");
  return deployments.map((d) => d.address);
}

/** Latest block + earliest marketplace deployment block, no log scan. */
export async function readMarketHead(): Promise<{ latestBlock: number; deploymentBlock: number }> {
  const deployments = await marketplaceDeployments();
  if (!deployments.length) throw new Error("Marketplace deployment details are not configured.");
  const provider = getBaseProvider();
  const [latestBlock, blocks] = await Promise.all([
    provider.getBlockNumber(),
    Promise.all(deployments.map((d) => deploymentBlock(d.tx, d.address))),
  ]);
  return { latestBlock, deploymentBlock: Math.min(...blocks) };
}

async function readMarketActivityInner(rangeFrom: number | undefined, toBlock?: number): Promise<MarketActivityPage> {
  const deployments = await marketplaceDeployments();
  if (!deployments.length) {
    throw new Error("Marketplace deployment details are not configured. No activity is inferred from current listings.");
  }

  const provider = getBaseProvider();
  const latestBlock = await provider.getBlockNumber();
  const end = Math.min(toBlock ?? latestBlock, latestBlock);
  function collectionName(address: string): Promise<string> {
    const key = address.toLowerCase();
    const cached = collectionNameCache.get(key);
    if (cached) return cached;
    const pending = new Contract(address, ["function name() view returns (string)"], provider).name()
      .then((name: string) => name || address.slice(0, 10) + "…")
      .catch(() => address.slice(0, 10) + "…");
    boundedSet(collectionNameCache, key, pending);
    return pending;
  }

  function blockTime(number: number): Promise<number> {
    const cached = blockTimeCache.get(number);
    if (cached) return cached;
    const pending = provider.getBlock(number).then((block) => block?.timestamp ?? 0).catch(() => 0);
    boundedSet(blockTimeCache, number, pending);
    return pending;
  }

  const pages = await Promise.all(deployments.map(async (deployment) => {
    const deployedAt = await deploymentBlock(deployment.tx, deployment.address);
    const fromBlock = Math.max(deployedAt, rangeFrom ?? end - WINDOW_SIZE + 1);
    if (fromBlock > end) {
      return { events: [] as { blockNumber: number; logIndex: number; event: ActivityEvent }[], fromBlock, deploymentBlock: deployedAt, decodeFailures: 0 };
    }

    const logs = await provider.getLogs({
      address: deployment.address,
      fromBlock,
      toBlock: end,
      topics: [TOPICS],
    });
    logs.sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
    const listingContract = new Contract(deployment.address, ABI, provider);
    const listingCache = new Map<string, Promise<ListingDetails>>();

    function getListing(id: string): Promise<ListingDetails> {
      const cached = listingCache.get(id);
      if (cached) return cached;
      const pending = listingContract.listings(BigInt(id)).then((row) => ({
        seller: String(row[0]),
        collection: String(row[1]),
        tokenId: BigInt(row[2]),
        price: BigInt(row[3]),
      }));
      listingCache.set(id, pending);
      return pending;
    }

    let decodeFailures = 0;
    const events = await Promise.all(logs.map(async (log): Promise<{ blockNumber: number; logIndex: number; event: ActivityEvent } | null> => {
     try {
      const parsed = iface.parseLog({ topics: [...log.topics], data: log.data });
      if (!parsed) { decodeFailures += 1; return null; }
      const name = parsed.name;
      let listingId: string;
      let collection: string;
      let tokenId: bigint;
      let seller: string;
      let buyer: string | null = null;
      let price: bigint;
      // Sale split from the event itself (Sold/OfferAccepted carry the
      // royalty and fee amounts); every other kind stays null.
      let royalty: bigint | null = null;
      let fee: bigint | null = null;
      let kind: ActivityEvent["kind"];

      if (name === "Listed") {
        listingId = BigInt(parsed.args[0]).toString();
        collection = String(parsed.args[1]);
        tokenId = BigInt(parsed.args[2]);
        seller = String(parsed.args[3]);
        price = BigInt(parsed.args[4]);
        kind = "list";
      } else if (name === "OfferMade") {
        listingId = BigInt(parsed.args[0]).toString();
        collection = String(parsed.args[1]);
        tokenId = BigInt(parsed.args[2]);
        seller = String(parsed.args[3]);
        price = BigInt(parsed.args[4]);
        kind = "offer";
      } else if (name === "OfferAccepted") {
        listingId = BigInt(parsed.args[0]).toString();
        const offer = await listingContract.offers(BigInt(listingId));
        collection = String(offer[1]);
        tokenId = BigInt(offer[2]);
        seller = String(parsed.args[1]);
        buyer = String(offer[0]);
        price = BigInt(parsed.args[2]);
        royalty = BigInt(parsed.args[3]);
        fee = BigInt(parsed.args[4]);
        kind = "sale";
      } else {
        listingId = BigInt(parsed.args[0]).toString();
        const listing = await getListing(listingId);
        collection = listing.collection;
        tokenId = listing.tokenId;
        seller = listing.seller;
        if (name === "PriceUpdated") {
          price = BigInt(parsed.args[1]);
          kind = "update";
        } else if (name === "Delisted") {
          price = listing.price;
          kind = "cancel";
        } else if (name === "Sold") {
          buyer = String(parsed.args[1]);
          price = BigInt(parsed.args[2]);
          royalty = BigInt(parsed.args[3]);
          fee = BigInt(parsed.args[4]);
          kind = "sale";
        } else {
          decodeFailures += 1;
          return null;
        }
      }

      const [nameLabel, timestamp] = await Promise.all([
        collectionName(collection),
        blockTime(log.blockNumber),
      ]);
      return {
        blockNumber: log.blockNumber,
        logIndex: log.index,
        event: {
        id: log.transactionHash + ":" + log.index,
        kind,
        itemId: collection.toLowerCase() + ":" + tokenId.toString(),
        collectionName: nameLabel,
        tokenId: tokenId.toString(),
        priceEth: Number(formatEther(price)),
        feeEth: fee === null ? null : Number(formatEther(fee)),
        royaltyEth: royalty === null ? null : Number(formatEther(royalty)),
        from: seller,
        to: buyer,
        at: timestamp || null,
        source: "chain",
        },
      };
     } catch {
      // One undecodable/unreadable event must not sink the whole feed,
      // but it is counted: the retained set is not complete.
      decodeFailures += 1;
      return null;
     }
    }));

    return {
      events: events.filter((row): row is { blockNumber: number; logIndex: number; event: ActivityEvent } => row !== null),
      fromBlock,
      deploymentBlock: deployedAt,
      decodeFailures,
    };
  }));

  return {
    // Newest first by block, then log index within the block — the exact
    // onchain order, not the coarser block timestamp.
    events: pages
      .flatMap((page) => page.events)
      .sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex)
      .map((row) => row.event),
    fromBlock: Math.min(...pages.map((page) => page.fromBlock)),
    toBlock: end,
    deploymentBlock: Math.min(...pages.map((page) => page.deploymentBlock)),
    latestBlock,
    decodeFailures: pages.reduce((sum, page) => sum + page.decodeFailures, 0),
    marketplaceKey: marketplaceCacheKey(deployments.map((d) => d.address)),
  };
}
