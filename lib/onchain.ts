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
import { classifyProbeFailure, collectionProbeVerdict, type ProbeResult } from "./market/probe-core";
import {
  COLLECTION_ABI,
  REGISTRY_ABI,
  ZERO_ADDRESS,
  decodeListingTuple,
  isEthPayment,
  marketplaceAbi,
  paymentTokenInfo,
  type MarketplaceKind,
} from "./contracts";

export { isTransientRpcError, mapBounded };

export const BASE_RPC = BASE_RPC_URL;

const TOKEN_ABI = COLLECTION_ABI;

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

export type MulticallOutcome = ProbeResult<unknown[]>;

/**
 * Typed multicall: each call resolves to ok / absent (the call reverted or
 * returned undecodable data — the function/contract is not there) /
 * rpc-error (the read never got an answer — unknown, never absent).
 * A chunk-level RPC failure marks only that chunk rpc-error; there is no
 * fallback burst of individual calls on transient failures. Only a
 * non-transient Multicall3 failure (e.g. aggregate3 unavailable) falls
 * back, with bounded concurrency and the same typed outcomes.
 */
export async function multicallTyped(requests: MulticallRequest[]): Promise<MulticallOutcome[]> {
  if (!requests.length) return [];
  const provider = getProvider();
  const chunks: MulticallRequest[][] = [];
  for (let i = 0; i < requests.length; i += MULTICALL_CHUNK) chunks.push(requests.slice(i, i + MULTICALL_CHUNK));
  const perChunk = await mapBounded(chunks, 3, async (chunk): Promise<MulticallOutcome[]> => {
    try {
      const mc = new Contract(MULTICALL3, MULTICALL_ABI, provider);
      const calls = chunk.map((r) => ({
        target: r.target,
        allowFailure: true,
        callData: r.iface.encodeFunctionData(r.fragment, r.args),
      }));
      const rows = (await mc.aggregate3(calls)) as [boolean, string][];
      return rows.map((row, i): MulticallOutcome => {
        if (!row[0] || row[1] === "0x") {
          return { status: "absent", error: "Call reverted or returned no data." };
        }
        try {
          return { status: "ok", value: [...chunk[i].iface.decodeFunctionResult(chunk[i].fragment, row[1])] as unknown[] };
        } catch (cause) {
          return { status: "absent", error: cause instanceof Error ? cause.message : "Undecodable result data." };
        }
      });
    } catch (error) {
      if (isTransientRpcError(error) || classifyProbeFailure(error) === "rpc-error") {
        const message = error instanceof Error ? error.message : String(error);
        return chunk.map((): MulticallOutcome => ({ status: "rpc-error", error: message }));
      }
      return mapBounded(chunk, 4, async (r): Promise<MulticallOutcome> => {
        try {
          const contract = new Contract(r.target, r.iface, provider);
          const value = await contract.getFunction(r.fragment)(...r.args);
          return { status: "ok", value: Array.isArray(value) ? [...value] : [value] };
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : String(cause);
          return classifyProbeFailure(cause) === "absent"
            ? { status: "absent", error: message }
            : { status: "rpc-error", error: message };
        }
      });
    }
  });
  return perChunk.flat();
}

export async function multicall(requests: MulticallRequest[]): Promise<(unknown[] | null)[]> {
  const outcomes = await multicallTyped(requests);
  return outcomes.map((outcome) => (outcome.status === "ok" ? outcome.value : null));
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

/**
 * ChainListing.tokenId is a JS number, so a tokenId above
 * Number.MAX_SAFE_INTEGER cannot be represented without rounding it
 * into a DIFFERENT token. Such listings are excluded (and labelled in
 * the result note), never rounded.
 */
export function isSafeTokenId(tokenId: bigint): boolean {
  return tokenId >= 0n && tokenId <= BigInt(Number.MAX_SAFE_INTEGER);
}

export const OVERSIZED_TOKEN_ID_LABEL =
  "listing(s) with a tokenId above Number.MAX_SAFE_INTEGER were excluded: " +
  "PLUCO cannot represent that tokenId exactly, and rounding it would point at a different token.";

export type ChainListing = {
  listingId: number;
  marketplace: string;
  marketplaceKind: MarketplaceKind;
  seller: string;
  collection: string;
  collectionName: string;
  category: string;
  tokenId: number;
  /** Raw price in payment-token units (wei for ETH, micro-USDC for USDC). */
  priceAmount: string;
  paymentToken: string;
  paymentSymbol: "ETH" | "USDC" | null;
  /** ETH listings only; null for ERC-20 listings (never "" — BigInt("") throws). */
  priceWei: string | null;
  priceEth: string | null;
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
  /**
   * Registry standing as actually read: true when the registry holds a
   * row, false when it confirms none exists (an imported / not-yet-
   * registered user collection, which still gets the full collection
   * page), null when the registry read itself failed (unknown — never
   * presented as unregistered).
   */
  registered: boolean | null;
  /** Contract owner() when the contract exposes one; null otherwise. */
  contractOwner: string | null;
  /**
   * Set when the token probe RPC-failed: token fields above are unknown
   * (null), not absent/zero. Null when the probe actually answered.
   */
  probeError: string | null;
};

export type ReadResult<T> = {
  data: T;
  error: string | null;
  configured: boolean;
  /** Typed outcome: absent (answered: not there) vs rpc-error (unknown). */
  status?: "ok" | "absent" | "rpc-error" | "unconfigured";
};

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

/**
 * Read registered collections in bounded pages. Without `limit` this
 * is the complete registry (portfolio/gallery scans; safety-capped at
 * 10,000 rows). With `limit`, only enough pages to return that many
 * rows are read -- callers with an output cap (the sitemap's 500
 * collection URLs) must not page through an arbitrarily large
 * registry, and a capped read is not subject to the complete-scan
 * safety limit.
 */
export async function readAllRegistry(
  pageSize = 48,
  limit?: number
): Promise<ReadResult<ChainCollection[]>> {
  const config = await loadChainConfig();
  if (!config.registry) return { data: [], error: null, configured: false, status: "unconfigured" };
  const safePageSize = Number.isFinite(pageSize) && pageSize >= 1 ? Math.floor(pageSize) : 48;
  const safeLimit =
    limit !== undefined && Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : undefined;
  try {
    const registry = new Contract(config.registry, REGISTRY_ABI, getProvider());
    const totalRaw = BigInt(await registry.collectionCount());
    if (safeLimit === undefined && totalRaw > 10000n) {
      return { data: [], error: "The registry exceeds the current browser indexing safety limit.", configured: true };
    }
    const total = safeLimit === undefined ? Number(totalRaw) : Math.min(Number(totalRaw), safeLimit);
    const offsets = Array.from({ length: Math.ceil(total / safePageSize) }, (_, i) => i * safePageSize);
    const pages = await mapBounded(offsets, 4, (offset) =>
      registry.page(offset, Math.min(safePageSize, total - offset)) as Promise<Parameters<typeof toCollection>[0][]>);
    return { data: pages.flatMap((page) => page.map(toCollection)).slice(0, total), error: null, configured: true };
  } catch (err) {
    return { data: [], error: explain(err), configured: true };
  }
}

/** One collection, straight from the registry. */
export async function readCollection(address: string): Promise<ReadResult<ChainCollection | null>> {
  const config = await loadChainConfig();
  if (!config.registry) return { data: null, error: null, configured: false, status: "unconfigured" };

  try {
    const registry = new Contract(config.registry, REGISTRY_ABI, getProvider());
    const raw = (await registry.get(address)) as Parameters<typeof toCollection>[0];
    if (raw.collection === ZERO_ADDRESS) {
      return { data: null, error: null, configured: true, status: "absent" };
    }
    return { data: toCollection(raw), error: null, configured: true, status: "ok" };
  } catch (err) {
    return { data: null, error: explain(err), configured: true, status: "rpc-error" };
  }
}

const COLLECTION_PROBE_ABI = [
  ...TOKEN_ABI,
  "function owner() view returns (address)",
  "function supportsInterface(bytes4 interfaceId) view returns (bool)",
];

/**
 * Token-level detail for a collection page (supply, price, royalty, sale
 * state). A user collection that is not in the registry yet — deployed
 * elsewhere, imported by address, or a launch whose registration was
 * interrupted — is first-class: its page is built from the contract
 * itself (name, symbol, supply, royalty, owner, contractURI) with the
 * same treatment as a registered collection, and its unregistered
 * standing is stated plainly (the marketplace contract rejects listings
 * until it is registered, so no floor is claimed for it). Only an
 * address with no readable ERC-721 contract behind it returns null.
 */
export async function readCollectionDetail(address: string): Promise<ReadResult<ChainCollectionDetail | null>> {
  // Registry row and the token probe read in parallel; the probe's
  // eleven view calls batch into one Multicall3 eth_call with typed
  // outcomes, so an RPC failure (unknown) is never read as a contract
  // that answered "not a collection" (absent).
  const probeIface = new Interface(COLLECTION_PROBE_ABI);
  const probe = (fragment: string, args: unknown[] = []) => ({
    target: address, iface: probeIface, fragment, args,
  });
  const [base, outcomes] = await Promise.all([
    readCollection(address),
    multicallTyped([
      probe("name"), probe("symbol"), probe("totalMinted"), probe("totalSupply"),
      probe("maxSupply"), probe("MAX_SUPPLY"), probe("mintPrice"), probe("saleOpen"),
      probe("royaltyInfo", [0, BigInt(10_000)]), probe("owner"),
      probe("supportsInterface", ["0x80ac58cd"]),
    ]),
  ]);
  const rows = outcomes.map((outcome) => (outcome.status === "ok" ? outcome.value : null));
  const probeRpcFailed = outcomes.some((outcome) => outcome.status === "rpc-error");
  const probeError = probeRpcFailed
    ? "Collection details (supply, mint price, royalty, owner) could not be read from Base right now, so they are unknown — not zero and not absent. Retry in a moment."
    : null;
  const field = (index: number) => rows[index]?.[0] ?? null;
  const name = field(0);
  const symbol = field(1) ?? "";
  // PLUCOCollection reports totalSupply/MAX_SUPPLY; Originals reports
  // totalMinted/maxSupply. Accept either, never invent a number.
  const minted = field(2) ?? field(3);
  const maxSupply = field(4) ?? field(5);
  const mintPrice = field(6);
  const saleOpen = field(7);
  const royalty = rows[8];
  const owner = field(9);
  const isErc721 = field(10);
  const contractOwner =
    typeof owner === "string" && /^0x[a-fA-F0-9]{40}$/.test(owner) &&
    owner.toLowerCase() !== "0x0000000000000000000000000000000000000000"
      ? owner
      : null;
  const tokenFields = {
    symbol: String(symbol ?? ""),
    minted: minted === null ? null : Number(minted),
    maxSupply: maxSupply === null ? null : Number(maxSupply),
    mintPriceEth: mintPrice === null ? null : formatEther(mintPrice as bigint),
    saleOpen: saleOpen === null ? null : Boolean(saleOpen),
    royaltyPercent: royalty ? Number((royalty as [string, bigint])[1]) / 100 : null,
    contractOwner,
    probeError,
  };

  const readableName = typeof name === "string" && name.trim() ? name.trim() : null;
  const verdict = collectionProbeVerdict({
    registered: Boolean(base.data),
    probeRpcFailed,
    isErc721: isErc721 === null ? null : Boolean(isErc721),
    name: readableName,
    minted,
  });

  if (base.data) {
    return {
      data: { ...base.data, ...tokenFields, registered: true },
      error: null,
      configured: true,
      status: "ok",
    };
  }

  // No registry row (or the registry could not be read). The contract
  // itself decides whether a collection page exists: it must answer as
  // an ERC-721 or at least report a name/supply like one. An address
  // with no contract, or a contract that is plainly not a collection,
  // is a real not-found — never a soft page. An RPC-failed probe is
  // unknown, never not-found.
  if (verdict === "unknown") {
    return {
      data: null,
      error: base.error ?? probeError,
      configured: base.configured,
      status: "rpc-error",
    };
  }
  if (verdict === "absent") {
    return { data: null, error: base.error, configured: base.configured, status: base.error ? "rpc-error" : "absent" };
  }
  return {
    data: {
      address,
      // No registrant exists; the contract owner is shown as the
      // controlling wallet, never dressed up as a verified creator.
      artist: contractOwner ?? "",
      name: readableName ?? "",
      category: "Unregistered",
      metadataURI: "",
      registeredAt: 0,
      active: false,
      ...tokenFields,
      registered: base.error || !base.configured ? null : false,
    },
    error: null,
    configured: base.configured,
    status: "ok",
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
  /**
   * True when some listing/token/registry reads RPC-failed: those rows are
   * unknown (withheld), never inactive — the result is a labelled partial
   * scan and counts/floors derived from it are lower bounds.
   */
  partial?: boolean;
};

/** Listing ids scanned per marketplace before the labelled bound stops us. */
export function listingScanBound(max: number): number {
  return Math.max(1_000, max * 10);
}

type ListingCandidate = { id: number; marketplace: string; kind: MarketplaceKind; seller: string; collection: string; tokenId: bigint; price: bigint; paymentToken: string };

/**
 * Resolve listing candidates against token/registry state, keeping only
 * tradable rows (seller still owns, marketplace still approved, registry
 * active). Returns kept rows plus how many collections' registry status
 * could not be read (their rows are withheld, never assumed active).
 */
async function resolveTradableListings(
  candidates: ListingCandidate[],
  registryAddress: string
): Promise<{ listings: ChainListing[]; registryUnknown: number; oversizedTokenIds: number; rpcFailures: number }> {
  if (!candidates.length) return { listings: [], registryUnknown: 0, oversizedTokenIds: 0, rpcFailures: 0 };
  const tokenIface = new Interface(TOKEN_ABI);
  const registryIface = new Interface(REGISTRY_ABI);
  const collections = [...new Set(candidates.map((row) => row.collection.toLowerCase()))];
  // Typed outcomes: an RPC failure is unknown (row withheld, scan
  // labelled partial), never collapsed into "inactive / not owned /
  // unapproved" the way an absent (reverted) answer is.
  const [tokenRows, registryRows] = await Promise.all([
    multicallTyped(candidates.flatMap((row) => [
      { target: row.collection, iface: tokenIface, fragment: "tokenURI", args: [row.tokenId] },
      { target: row.collection, iface: tokenIface, fragment: "ownerOf", args: [row.tokenId] },
      { target: row.collection, iface: tokenIface, fragment: "getApproved", args: [row.tokenId] },
      { target: row.collection, iface: tokenIface, fragment: "isApprovedForAll", args: [row.seller, row.marketplace] },
    ])),
    registryAddress
      ? multicallTyped(collections.map((collection) => ({ target: registryAddress, iface: registryIface, fragment: "get", args: [collection] })))
      : Promise.resolve(collections.map(() => null)),
  ]);
  const infoByCollection = new Map<string, { name: string; category: string; active: boolean | null }>();
  let registryUnknown = 0;
  let rpcFailures = 0;
  collections.forEach((collection, i) => {
    const outcome = registryRows[i];
    const raw = outcome?.status === "ok"
      ? outcome.value[0] as { collection: string; name: string; category: string; active: boolean }
      : undefined;
    if (outcome?.status === "rpc-error") { registryUnknown += 1; rpcFailures += 1; }
    // A zero registry row is a definitive "not registered" (inactive),
    // not unknown; only an RPC failure leaves standing unknown.
    const registered = raw && raw.collection.toLowerCase() !== ZERO_ADDRESS ? raw : undefined;
    infoByCollection.set(collection, registered
      ? { name: registered.name, category: registered.category, active: registered.active }
      : { name: "", category: "", active: !registryAddress ? true : outcome?.status === "rpc-error" ? null : false });
  });
  let oversizedTokenIds = 0;
  const listings = candidates.flatMap((row, i) => {
    if (!isSafeTokenId(row.tokenId)) {
      oversizedTokenIds += 1;
      return [];
    }
    const outcomes = [0, 1, 2, 3].map((offset) => tokenRows[i * 4 + offset]);
    const value = (offset: number) => outcomes[offset].status === "ok" ? outcomes[offset].value[0] : undefined;
    const [uri, owner, approved, approvedAll] = [value(0), value(1), value(2), value(3)];
    const collectionInfo = infoByCollection.get(row.collection.toLowerCase())!;
    // Owner/approval RPC failures make tradability unknown: withhold the
    // row and count it, instead of rendering it inactive. A tokenURI
    // RPC failure keeps the (proven tradable) row, labelled partial.
    if (outcomes.slice(1).some((outcome) => outcome.status === "rpc-error")) {
      rpcFailures += 1;
      return [];
    }
    if (outcomes[0].status === "rpc-error") rpcFailures += 1;
    const stillOwned = String(owner ?? "").toLowerCase() === row.seller.toLowerCase();
    const stillApproved = String(approved ?? "").toLowerCase() === row.marketplace.toLowerCase() || Boolean(approvedAll);
    if (collectionInfo.active !== true || !stillOwned || !stillApproved) return [];
    const eth = isEthPayment(row.paymentToken);
    return [{
      listingId: row.id,
      marketplace: row.marketplace,
      marketplaceKind: row.kind,
      seller: row.seller,
      collection: row.collection,
      collectionName: collectionInfo.name || `${row.collection.slice(0, 6)}…${row.collection.slice(-4)}`,
      category: collectionInfo.category,
      tokenId: Number(row.tokenId),
      priceAmount: row.price.toString(),
      paymentToken: row.paymentToken,
      paymentSymbol: paymentTokenInfo(row.paymentToken).symbol,
      priceWei: eth ? row.price.toString() : null,
      priceEth: eth ? formatEther(row.price) : null,
      tokenURI: String(uri ?? ""),
    }];
  });
  return { listings, registryUnknown, oversizedTokenIds, rpcFailures };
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
  const marketplaces = config.marketplaces;
  const addresses = marketplaces.map((m) => m.address);
  if (!addresses.length) return { data: [], error: null, configured: false, total: 0 };

  try {
    const ifaceFor = (address: string) =>
      new Interface([...marketplaceAbi(marketplaces.find((m) => m.address === address)?.kind ?? "legacy-v1")]);
    const counts = await multicallTyped(addresses.map((address) => ({ target: address, iface: ifaceFor(address), fragment: "listingCount", args: [] })));
    let total = 0;
    const cursors = addresses.map((address, index) => {
      if (counts[index].status !== "ok") {
        throw new Error(counts[index].status === "rpc-error"
          ? "Could not read the marketplace listing count from Base; the number of listings is unknown, not zero."
          : "The marketplace contract did not answer listingCount(); its listings cannot be read.");
      }
      const totalRaw = BigInt(counts[index].value[0] as bigint);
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
    let oversizedTokenIds = 0;
    let rpcFailures = 0;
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
        const rows = await multicallTyped(ids.map((id) => ({ target: cursor.address, iface: ifaceFor(cursor.address), fragment: "listings", args: [id] })));
        const candidates: ListingCandidate[] = [];
        const kind = marketplaces.find((m) => m.address === cursor.address)?.kind ?? "legacy-v1";
        ids.forEach((id, i) => {
          // RPC-failed rows are unknown, not inactive: count them so the
          // scan is labelled partial instead of silently dropping them.
          if (rows[i].status === "rpc-error") { rpcFailures += 1; return; }
          const decoded = decodeListingTuple(rows[i].status === "ok" ? rows[i].value : null);
          if (decoded && decoded.active) {
            candidates.push({ id, marketplace: cursor.address, kind, seller: decoded.seller, collection: decoded.collection, tokenId: decoded.tokenId, price: decoded.price, paymentToken: decoded.paymentToken });
          }
        });
        const resolved = await resolveTradableListings(candidates, config.registry);
        registryUnknown += resolved.registryUnknown;
        oversizedTokenIds += resolved.oversizedTokenIds;
        rpcFailures += resolved.rpcFailures;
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
    if (oversizedTokenIds) {
      notes.push(oversizedTokenIds + " " + OVERSIZED_TOKEN_ID_LABEL);
    }
    if (rpcFailures) {
      notes.push("Listing scan is partial: " + rpcFailures + " listing/token/registry read(s) failed on Base (RPC), so those listings are unknown — not inactive — and are withheld; counts and floors are lower bounds.");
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
      partial: rpcFailures > 0 || scanBoundHit,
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
  const marketplaces = config.marketplaces;
  const addresses = marketplaces.map((m) => m.address);
  if (!addresses.length) return { data: null, error: null, configured: false };
  try {
    const ifaceFor = (address: string) =>
      new Interface([...marketplaceAbi(marketplaces.find((m) => m.address === address)?.kind ?? "legacy-v1")]);
    const pointers = await multicallTyped(
      addresses.map((address) => ({ target: address, iface: ifaceFor(address), fragment: "activeListing", args: [collection, tokenId] }))
    );
    const failures: string[] = [];
    const candidates: ListingCandidate[] = [];
    await Promise.all(addresses.map(async (address, index) => {
      const outcome = pointers[index];
      if (outcome.status !== "ok") {
        // rpc-error = unknown; absent = marketplace did not answer the
        // lookup. Neither may render as "not listed".
        failures.push(address);
        return;
      }
      const pointer = BigInt(outcome.value[0] as bigint);
      if (pointer === 0n) return;
      const listingId = pointer - 1n;
      if (listingId > BigInt(Number.MAX_SAFE_INTEGER)) {
        failures.push(address);
        return;
      }
      const rows = await multicallTyped([{ target: address, iface: ifaceFor(address), fragment: "listings", args: [listingId] }]);
      const decoded = decodeListingTuple(rows[0].status === "ok" ? rows[0].value : null);
      if (!decoded) {
        failures.push(address);
        return;
      }
      // A stale pointer (inactive, or pointing at another token) is not a
      // listing for this token.
      if (!decoded.active || decoded.collection.toLowerCase() !== collection.toLowerCase() || decoded.tokenId !== tokenId) return;
      const kind = marketplaces.find((m) => m.address === address)?.kind ?? "legacy-v1";
      candidates.push({ id: Number(listingId), marketplace: address, kind, seller: decoded.seller, collection: decoded.collection, tokenId: decoded.tokenId, price: decoded.price, paymentToken: decoded.paymentToken });
    }));
    const resolved = await resolveTradableListings(candidates, config.registry);
    if (resolved.registryUnknown) failures.push("registry");
    if (resolved.rpcFailures) failures.push("token");
    if (resolved.oversizedTokenIds) {
      // Excluded, not rounded -- and labelled, so callers never render
      // this token as simply "not listed".
      return {
        data: null,
        error: resolved.oversizedTokenIds + " " + OVERSIZED_TOKEN_ID_LABEL,
        configured: true,
      };
    }
    // ETH and ERC-20 prices are not comparable without a price feed, so an
    // ETH listing is primary when one exists; within one payment token the
    // cheapest exact amount wins.
    const cheapest = resolved.listings.reduce<ChainListing | null>((best, row) => {
      if (best === null) return row;
      const rowEth = isEthPayment(row.paymentToken);
      const bestEth = isEthPayment(best.paymentToken);
      if (rowEth !== bestEth) return rowEth ? row : best;
      if (row.paymentToken.toLowerCase() !== best.paymentToken.toLowerCase()) return best;
      return BigInt(row.priceAmount) < BigInt(best.priceAmount) ? row : best;
    }, null);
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
    const market = new Contract(config.marketplace, [...marketplaceAbi(config.marketplaces[0]?.kind ?? "legacy-v1")], getProvider());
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
