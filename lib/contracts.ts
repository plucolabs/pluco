/**
 * Single source of truth for PLUCO contract addresses, ABIs and payment
 * tokens (Lane H unified-contracts integration).
 *
 * Source note: the vendored @plucolabs/pluco-sdk / pluco-types tarballs in
 * vendor/ carry only the storefront ABI and chain/market types — no unified
 * marketplace ABI. The unified fragments below are therefore minimal typed
 * fragments transcribed from plucolabs/pluco-core `src/PlucoMarketplace.sol`
 * (unified head 20ff86b; one PlucoMarketplace settling ETH + whitelisted
 * ERC-20, `paymentToken == address(0)` = ETH, fee default 250 bps capped at
 * 500, pull `credits` / `tokenCredits`, escrowed offers) and
 * `src/PlucoCollection.sol` (contractURI, ERC-2981). Legacy fragments match
 * the live V1 contracts. No unified address is invented here: unified
 * addresses stay null until Ganiyu's funded mainnet deploy, then switch on
 * by public/config.json (or NEXT_PUBLIC_PLUCO_UNIFIED_* env) alone —
 * set `unifiedMarketplace`, `unifiedMarketplaceDeploymentTx` and
 * `marketplaceOffersEnabled: true`; no code change is needed. The older
 * cutover shape (`marketplace` = unified, `legacyMarketplace` = V1,
 * offers flag on) is also honoured.
 */
import { Interface } from "ethers";
import { saleBreakdown, type MarketplaceVersion, type SaleBreakdown } from "./market/sale-math.ts";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
/** Canonical Base mainnet USDC (same address as lib/tokens.ts). */
export const BASE_USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

/** Live legacy V1 deployment on Base — the default until unified deploys. */
export const LEGACY_V1 = {
  registry: "0x9218b355bb2e69a0f53e072c697e74e1ad63f9ff",
  marketplace: "0x0bbdc74bd7144a32f29196753fd7727995df8e3c",
  originals: "0x1f49c091da217f73493a5b517f490865dbabe15d",
} as const;

export const UNIFIED_FEE_DEFAULT_BPS = 250;
export const UNIFIED_FEE_CAP_BPS = 500;

/**
 * Collection artifact pin. The only collection artifact shipped in-repo is
 * the legacy Originals one; no unified PlucoCollection artifact is present
 * yet, so its path stays null and nothing pretends to deploy from it. The
 * sync test hashes the shipped file against this pin.
 */
export const COLLECTION_ARTIFACT = {
  path: "/contracts/VectolithOriginals.json",
  sha256: "ed7342e238ea66396efc3013e2e22403bb88b763ec754958d0fdff7afdb06e8d",
  unifiedCollectionArtifactPath: null as string | null,
} as const;

export type MarketplaceKind = "legacy-v1" | "unified";

export function isNonZeroAddress(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^0x[0-9a-fA-F]{40}$/.test(value.trim()) &&
    value.trim().toLowerCase() !== ZERO_ADDRESS
  );
}

function validAddress(value: unknown): string | null {
  return isNonZeroAddress(value) ? (value as string).trim() : null;
}

const same = (a: string | null, b: string | null) =>
  Boolean(a && b && a.toLowerCase() === b.toLowerCase());

// ---------------------------------------------------------------- payment

export type PaymentTokenInfo = {
  address: string;
  /** Null for a token this app cannot name — never guessed. */
  symbol: "ETH" | "USDC" | null;
  decimals: number | null;
  isNative: boolean;
};

export function paymentTokenInfo(address: string | null | undefined): PaymentTokenInfo {
  const value = (address ?? ZERO_ADDRESS).trim();
  if (!value || value.toLowerCase() === ZERO_ADDRESS) {
    return { address: ZERO_ADDRESS, symbol: "ETH", decimals: 18, isNative: true };
  }
  if (value.toLowerCase() === BASE_USDC_ADDRESS.toLowerCase()) {
    return { address: BASE_USDC_ADDRESS, symbol: "USDC", decimals: 6, isNative: false };
  }
  return { address: value, symbol: null, decimals: null, isNative: false };
}

export const isEthPayment = (address: string | null | undefined) =>
  paymentTokenInfo(address).isNative;

/** Exact decimal rendering of a raw amount; unknown tokens stay raw. */
export function formatPaymentAmount(amount: bigint, paymentToken: string | null | undefined): string {
  const info = paymentTokenInfo(paymentToken);
  if (info.decimals === null || info.symbol === null) {
    return amount.toString() + " (token " + info.address.slice(0, 6) + "…)";
  }
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const scale = 10n ** BigInt(info.decimals);
  const whole = abs / scale;
  const frac = (abs % scale).toString().padStart(info.decimals, "0").replace(/0+$/, "");
  return (negative ? "-" : "") + whole.toString() + (frac ? "." + frac : "") + " " + info.symbol;
}

/** Parse a user amount exactly at the token's decimals; throws on excess precision. */
export function parsePaymentAmount(text: string, paymentToken: string | null | undefined): bigint {
  const info = paymentTokenInfo(paymentToken);
  if (info.decimals === null) throw new Error("Unknown payment token; amount cannot be parsed safely.");
  const clean = text.trim();
  const pattern = new RegExp("^(?:\\d+(?:\\.\\d{0," + info.decimals + "})?|\\.\\d{1," + info.decimals + "})$");
  if (!pattern.test(clean)) {
    throw new Error("Enter a " + info.symbol + " amount with at most " + info.decimals + " decimal places.");
  }
  const [whole, frac = ""] = clean.split(".");
  const value = BigInt((whole || "0") + (frac + "0".repeat(info.decimals)).slice(0, info.decimals));
  if (value >= 1n << 256n) throw new Error("Amount exceeds the contract limit.");
  return value;
}

// -------------------------------------------------------------------- ABIs

export const REGISTRY_ABI = [
  "function page(uint256 offset, uint256 limit) view returns ((address collection, address artist, string name, string category, string metadataURI, uint64 registeredAt, bool active)[])",
  "function get(address collection) view returns ((address collection, address artist, string name, string category, string metadataURI, uint64 registeredAt, bool active))",
  "function collectionCount() view returns (uint256)",
  "function isActive(address collection) view returns (bool)",
  "function isRegistered(address collection) view returns (bool)",
  "function artistOf(address collection) view returns (address)",
] as const;

/** Live V1 marketplace: ETH only, 5-field listing tuple, pull credits. */
export const LEGACY_MARKETPLACE_ABI = [
  "function listingCount() view returns (uint256)",
  "function listings(uint256 listingId) view returns (address seller, address collection, uint256 tokenId, uint256 price, bool active)",
  "function activeListing(address collection, uint256 tokenId) view returns (uint256)",
  "function feeBps() view returns (uint96)",
  "function credits(address account) view returns (uint256)",
  "function list(address collection, uint256 tokenId, uint256 price) returns (uint256)",
  "function updatePrice(uint256 listingId, uint256 price)",
  "function cancel(uint256 listingId)",
  "function buy(uint256 listingId) payable",
  "function withdraw()",
  "event Listed(uint256 indexed listingId, address indexed collection, uint256 indexed tokenId, address seller, uint256 price)",
  "event PriceUpdated(uint256 indexed listingId, uint256 price)",
  "event Delisted(uint256 indexed listingId)",
  "event Sold(uint256 indexed listingId, address indexed buyer, uint256 price, uint256 royalty, uint256 fee)",
] as const;

/** Unified PlucoMarketplace (pluco-core): ETH + ERC-20, escrowed offers. */
export const UNIFIED_MARKETPLACE_ABI = [
  "function listingCount() view returns (uint256)",
  "function offerCount() view returns (uint256)",
  "function listings(uint256 listingId) view returns (address seller, address collection, uint256 tokenId, uint256 price, address paymentToken, bool active)",
  "function offers(uint256 offerId) view returns (address bidder, address collection, uint256 tokenId, uint256 amount, address paymentToken, uint64 expiresAt, bool active)",
  "function activeListing(address collection, uint256 tokenId) view returns (uint256)",
  "function feeBps() view returns (uint96)",
  "function MAX_FEE_BPS() view returns (uint96)",
  "function registry() view returns (address)",
  "function treasury() view returns (address)",
  "function allowedPaymentTokens(address paymentToken) view returns (bool)",
  "function credits(address account) view returns (uint256)",
  "function tokenCredits(address paymentToken, address account) view returns (uint256)",
  "function creditsOf(address paymentToken, address account) view returns (uint256)",
  "function getOfferCount(address collection, uint256 tokenId) view returns (uint256)",
  "function getOffers(address collection, uint256 tokenId, uint256 offset, uint256 limit) view returns (uint256[])",
  "function list(address collection, uint256 tokenId, uint256 price) returns (uint256)",
  "function list(address collection, uint256 tokenId, uint256 price, address paymentToken) returns (uint256)",
  "function updatePrice(uint256 listingId, uint256 price)",
  "function cancel(uint256 listingId)",
  "function buy(uint256 listingId) payable",
  "function makeOffer(address collection, uint256 tokenId, uint64 expiresAt) payable returns (uint256)",
  "function makeOffer(address collection, uint256 tokenId, uint256 amount, address paymentToken, uint64 expiresAt) returns (uint256)",
  "function cancelOffer(uint256 offerId)",
  "function expireOffer(uint256 offerId)",
  "function acceptOffer(uint256 offerId)",
  "function withdraw()",
  "function withdraw(address paymentToken)",
  "event Listed(uint256 indexed listingId, address indexed collection, uint256 indexed tokenId, address seller, uint256 price, address paymentToken)",
  "event PriceUpdated(uint256 indexed listingId, uint256 price, address paymentToken)",
  "event Delisted(uint256 indexed listingId)",
  "event Sold(uint256 indexed listingId, address indexed buyer, uint256 price, uint256 royalty, uint256 fee, address paymentToken)",
  "event Withdrawn(address indexed account, uint256 amount, address paymentToken)",
  "event OfferMade(uint256 indexed offerId, address indexed collection, uint256 indexed tokenId, address bidder, uint256 amount, uint64 expiresAt, address paymentToken)",
  "event OfferCancelled(uint256 indexed offerId)",
  "event OfferExpired(uint256 indexed offerId)",
  "event OfferAccepted(uint256 indexed offerId, address indexed seller, uint256 amount, uint256 royalty, uint256 fee, address paymentToken)",
] as const;

/** Unified PlucoCollection surface the app reads (contractURI + ERC-2981). */
export const COLLECTION_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function totalSupply() view returns (uint256)",
  "function totalMinted() view returns (uint256)",
  "function maxSupply() view returns (uint256)",
  "function MAX_SUPPLY() view returns (uint256)",
  "function mintPrice() view returns (uint256)",
  "function saleOpen() view returns (bool)",
  "function contractURI() view returns (string)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function getApproved(uint256 tokenId) view returns (address)",
  "function isApprovedForAll(address owner, address operator) view returns (bool)",
  "function approve(address to, uint256 tokenId)",
  "function setApprovalForAll(address operator, bool approved)",
  "function royaltyInfo(uint256 tokenId, uint256 salePrice) view returns (address receiver, uint256 amount)",
  "function supportsInterface(bytes4 interfaceId) view returns (bool)",
  "function owner() view returns (address)",
] as const;

export const ERC20_ABI = [
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
] as const;

export function marketplaceAbi(kind: MarketplaceKind): readonly string[] {
  return kind === "unified" ? UNIFIED_MARKETPLACE_ABI : LEGACY_MARKETPLACE_ABI;
}

// ------------------------------------------------------------------ config

export type RawContractsConfig = {
  marketplace?: unknown;
  legacyMarketplace?: unknown;
  marketplaceOffersEnabled?: unknown;
  unifiedMarketplace?: unknown;
  unifiedRegistry?: unknown;
  unifiedFactory?: unknown;
  unifiedStorefront?: unknown;
  unifiedCreatorAttestation?: unknown;
  storefront?: unknown;
  creatorAttestation?: unknown;
  registry?: unknown;
  originals?: unknown;
};

export type ResolvedContracts = {
  /** Primary marketplace for new listings/offers (unified once configured). */
  marketplace: string;
  marketplaceKind: MarketplaceKind;
  /** V1 marketplace retained for legacy read/trade; null when it is primary. */
  legacyMarketplace: string | null;
  /** Unified addresses: null until the funded mainnet deploy is configured. */
  unifiedMarketplace: string | null;
  unifiedRegistry: string | null;
  unifiedFactory: string | null;
  unifiedStorefront: string | null;
  unifiedCreatorAttestation: string | null;
  registry: string;
  originals: string;
  /** Escrowed offers: only with a configured unified marketplace + flag. */
  offersEnabled: boolean;
  /** USDC listings/offers are shown only once unified is configured. */
  usdcEnabled: boolean;
  /** Every marketplace to read/trade, primary first, deduped. */
  marketplaces: { address: string; kind: MarketplaceKind }[];
};

export function resolveContractsConfig(raw: RawContractsConfig = {}): ResolvedContracts {
  const current = validAddress(raw.marketplace) ?? LEGACY_V1.marketplace;
  const legacyExplicit = validAddress(raw.legacyMarketplace);
  const unifiedExplicit = validAddress(raw.unifiedMarketplace);
  const offersFlag = raw.marketplaceOffersEnabled === true;

  let unified: string | null = null;
  let legacy: string | null = null;
  if (unifiedExplicit) {
    unified = unifiedExplicit;
    legacy = legacyExplicit ?? (same(current, unified) ? LEGACY_V1.marketplace : current);
    if (same(legacy, unified)) legacy = null;
  } else if (offersFlag && legacyExplicit && !same(legacyExplicit, current)) {
    // Legacy cutover shape: marketplace already points at the unified
    // contract and legacyMarketplace retains V1.
    unified = current;
    legacy = legacyExplicit;
  } else {
    legacy = legacyExplicit && !same(legacyExplicit, current) ? legacyExplicit : null;
  }

  const marketplace = unified ?? current;
  const marketplaces: ResolvedContracts["marketplaces"] = [
    { address: marketplace, kind: unified ? "unified" : "legacy-v1" },
  ];
  if (legacy && !same(legacy, marketplace)) {
    marketplaces.push({ address: legacy, kind: "legacy-v1" });
  }

  return {
    marketplace,
    marketplaceKind: unified ? "unified" : "legacy-v1",
    legacyMarketplace: legacy,
    unifiedMarketplace: unified,
    unifiedRegistry: validAddress(raw.unifiedRegistry),
    unifiedFactory: validAddress(raw.unifiedFactory),
    unifiedStorefront: validAddress(raw.unifiedStorefront) ?? validAddress(raw.storefront),
    unifiedCreatorAttestation:
      validAddress(raw.unifiedCreatorAttestation) ?? validAddress(raw.creatorAttestation),
    registry: validAddress(raw.registry) ?? LEGACY_V1.registry,
    originals: validAddress(raw.originals) ?? LEGACY_V1.originals,
    offersEnabled: offersFlag && unified !== null,
    usdcEnabled: unified !== null,
    marketplaces,
  };
}

/** Honest offers gate: enabled only when unified is configured and flagged. */
export function offersGate(raw: RawContractsConfig): { enabled: boolean; reason: string } {
  const resolved = resolveContractsConfig(raw);
  if (resolved.offersEnabled) return { enabled: true, reason: "Unified marketplace configured." };
  if (!resolved.unifiedMarketplace) {
    return { enabled: false, reason: "Unified marketplace is not deployed/configured yet." };
  }
  return { enabled: false, reason: "Unified marketplace configured but offers flag is off." };
}

export function marketplaceKindFor(
  address: string | null | undefined,
  raw: RawContractsConfig
): MarketplaceKind {
  const resolved = resolveContractsConfig(raw);
  if (address && same(address, resolved.unifiedMarketplace)) return "unified";
  if (!address && resolved.unifiedMarketplace) return "unified";
  return "legacy-v1";
}

// ------------------------------------------------------------- tuple decode

export type DecodedListing = {
  kind: MarketplaceKind;
  seller: string;
  collection: string;
  tokenId: bigint;
  price: bigint;
  paymentToken: string;
  active: boolean;
};

export type DecodedOffer = {
  kind: MarketplaceKind;
  bidder: string;
  collection: string;
  tokenId: bigint;
  amount: bigint;
  paymentToken: string;
  expiresAt: bigint;
  active: boolean;
};

function asBigInt(value: unknown): bigint | null {
  try {
    if (typeof value === "bigint") return value;
    if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
    if (typeof value === "string" && /^\d+$/.test(value)) return BigInt(value);
    return null;
  } catch {
    return null;
  }
}

/** Decode a listings() row of either shape; null on anything malformed. */
export function decodeListingTuple(row: unknown): DecodedListing | null {
  if (!Array.isArray(row) || (row.length !== 5 && row.length !== 6)) return null;
  const [seller, collection, tokenIdRaw, priceRaw] = row;
  if (!isNonZeroAddress(seller) || !isNonZeroAddress(collection)) return null;
  const tokenId = asBigInt(tokenIdRaw);
  const price = asBigInt(priceRaw);
  if (tokenId === null || price === null) return null;
  if (row.length === 5) {
    if (typeof row[4] !== "boolean") return null;
    return { kind: "legacy-v1", seller, collection, tokenId, price, paymentToken: ZERO_ADDRESS, active: row[4] };
  }
  const paymentToken = row[4];
  if (typeof paymentToken !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(paymentToken)) return null;
  if (typeof row[5] !== "boolean") return null;
  return { kind: "unified", seller, collection, tokenId, price, paymentToken, active: row[5] };
}

/** Decode an offers() row: unified 7-field, or the pre-unified 6-field draft. */
export function decodeOfferTuple(row: unknown): DecodedOffer | null {
  if (!Array.isArray(row) || (row.length !== 6 && row.length !== 7)) return null;
  const [bidder, collection, tokenIdRaw, amountRaw] = row;
  if (!isNonZeroAddress(bidder) || !isNonZeroAddress(collection)) return null;
  const tokenId = asBigInt(tokenIdRaw);
  const amount = asBigInt(amountRaw);
  if (tokenId === null || amount === null) return null;
  if (row.length === 6) {
    const expiresAt = asBigInt(row[4]);
    if (expiresAt === null || typeof row[5] !== "boolean") return null;
    return { kind: "legacy-v1", bidder, collection, tokenId, amount, paymentToken: ZERO_ADDRESS, expiresAt, active: row[5] };
  }
  const paymentToken = row[4];
  const expiresAt = asBigInt(row[5]);
  if (typeof paymentToken !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(paymentToken)) return null;
  if (expiresAt === null || typeof row[6] !== "boolean") return null;
  return { kind: "unified", bidder, collection, tokenId, amount, paymentToken, expiresAt, active: row[6] };
}

// ------------------------------------------------------------- event decode

export type DecodedMarketplaceEvent = {
  kind: MarketplaceKind;
  name: string;
  listingId: bigint | null;
  offerId: bigint | null;
  collection: string | null;
  tokenId: bigint | null;
  seller: string | null;
  buyer: string | null;
  bidder: string | null;
  /** Price/amount in the payment token's raw units. */
  price: bigint | null;
  royalty: bigint | null;
  fee: bigint | null;
  paymentToken: string;
  expiresAt: bigint | null;
};

const legacyIface = new Interface([...LEGACY_MARKETPLACE_ABI]);
const unifiedIface = new Interface([...UNIFIED_MARKETPLACE_ABI]);

/** Decode a marketplace log of either shape by topic; null if neither. */
export function decodeMarketplaceEvent(log: {
  topics: readonly string[];
  data: string;
}): DecodedMarketplaceEvent | null {
  for (const [kind, iface] of [
    ["unified", unifiedIface],
    ["legacy-v1", legacyIface],
  ] as const) {
    let parsed;
    try {
      parsed = iface.parseLog({ topics: [...log.topics], data: log.data });
    } catch {
      continue;
    }
    if (!parsed) continue;
    const args = parsed.args;
    const str = (i: number) => (typeof args[i] === "string" ? (args[i] as string) : null);
    const big = (i: number) => asBigInt(args[i]);
    const base: DecodedMarketplaceEvent = {
      kind, name: parsed.name, listingId: null, offerId: null, collection: null,
      tokenId: null, seller: null, buyer: null, bidder: null, price: null,
      royalty: null, fee: null, paymentToken: ZERO_ADDRESS, expiresAt: null,
    };
    const unified = kind === "unified";
    switch (parsed.name) {
      case "Listed":
        return { ...base, listingId: big(0), collection: str(1), tokenId: big(2), seller: str(3), price: big(4), paymentToken: unified ? str(5) ?? ZERO_ADDRESS : ZERO_ADDRESS };
      case "PriceUpdated":
        return { ...base, listingId: big(0), price: big(1), paymentToken: unified ? str(2) ?? ZERO_ADDRESS : ZERO_ADDRESS };
      case "Delisted":
        return { ...base, listingId: big(0) };
      case "Sold":
        return { ...base, listingId: big(0), buyer: str(1), price: big(2), royalty: big(3), fee: big(4), paymentToken: unified ? str(5) ?? ZERO_ADDRESS : ZERO_ADDRESS };
      case "OfferMade":
        return { ...base, offerId: big(0), collection: str(1), tokenId: big(2), bidder: str(3), price: big(4), expiresAt: big(5), paymentToken: unified ? str(6) ?? ZERO_ADDRESS : ZERO_ADDRESS };
      case "OfferAccepted":
        return { ...base, offerId: big(0), seller: str(1), price: big(2), royalty: big(3), fee: big(4), paymentToken: unified ? str(5) ?? ZERO_ADDRESS : ZERO_ADDRESS };
      case "OfferCancelled":
      case "OfferExpired":
        return { ...base, offerId: big(0) };
      case "Withdrawn":
        return { ...base, seller: str(0), price: big(1), paymentToken: str(2) ?? ZERO_ADDRESS };
      default:
        return null;
    }
  }
  return null;
}

/** Topic hashes for log scans, per marketplace kind. */
export function marketplaceEventTopics(kind: MarketplaceKind): string[] {
  const iface = kind === "unified" ? unifiedIface : legacyIface;
  const names = kind === "unified"
    ? ["Listed", "PriceUpdated", "Delisted", "Sold", "OfferMade", "OfferAccepted"]
    : ["Listed", "PriceUpdated", "Delisted", "Sold"];
  return names.map((name) => iface.getEvent(name)!.topicHash);
}

// ----------------------------------------------------------- classification

/**
 * Read-only probe outcomes: true = call succeeded, false = reverted/absent,
 * null = unknown (network). Unknown never classifies — fail honest.
 */
export type MarketplaceProbes = {
  listingCount: boolean | null;
  credits: boolean | null;
  tokenCredits: boolean | null;
  allowedPaymentTokens: boolean | null;
  creditsOf: boolean | null;
  offerCount: boolean | null;
};

export function classifyMarketplace(probes: MarketplaceProbes): MarketplaceKind | "unknown" {
  const unifiedSignals = [probes.tokenCredits, probes.allowedPaymentTokens, probes.creditsOf, probes.offerCount];
  if (unifiedSignals.filter((v) => v === true).length >= 2 && probes.listingCount === true) {
    return "unified";
  }
  if (
    probes.listingCount === true &&
    probes.credits === true &&
    probes.tokenCredits === false &&
    probes.allowedPaymentTokens === false &&
    probes.offerCount === false
  ) {
    return "legacy-v1";
  }
  return "unknown";
}

/**
 * Probe a marketplace through a caller-supplied eth_call. `call(fragment,
 * args)` resolves true on success, false on revert, null when unknown.
 */
export async function probeMarketplaceKind(
  call: (fragment: string, args: unknown[]) => Promise<boolean | null>
): Promise<MarketplaceKind | "unknown"> {
  const [listingCount, credits, tokenCredits, allowedPaymentTokens, creditsOf, offerCount] =
    await Promise.all([
      call("listingCount", []),
      call("credits", [ZERO_ADDRESS]),
      call("tokenCredits", [ZERO_ADDRESS, ZERO_ADDRESS]),
      call("allowedPaymentTokens", [ZERO_ADDRESS]),
      call("creditsOf", [ZERO_ADDRESS, ZERO_ADDRESS]),
      call("offerCount", []),
    ]);
  return classifyMarketplace({ listingCount, credits, tokenCredits, allowedPaymentTokens, creditsOf, offerCount });
}

// --------------------------------------------------------------- sale math

export type PaymentSaleBreakdown = SaleBreakdown & {
  paymentToken: PaymentTokenInfo;
  price: bigint;
  formatted: { price: string; fee: string; royalty: string; seller: string | null };
};

/**
 * Exact fee/royalty/net in the listing's own payment token units (wei for
 * ETH, micro-USDC for USDC). Unified caps royalty at price - fee; V1 keeps
 * its would-revert semantics. No cross-token conversion is ever implied.
 */
export function paymentSaleBreakdown(
  kind: MarketplaceKind,
  paymentToken: string | null | undefined,
  price: bigint,
  feeBps: bigint | number,
  royaltyRaw: bigint
): PaymentSaleBreakdown {
  const version: MarketplaceVersion = kind === "unified" ? "unified" : "v1";
  const math = saleBreakdown(version, price, feeBps, royaltyRaw);
  const token = paymentTokenInfo(paymentToken);
  return {
    ...math,
    paymentToken: token,
    price,
    formatted: {
      price: formatPaymentAmount(price, token.address),
      fee: formatPaymentAmount(math.feeWei, token.address),
      royalty: formatPaymentAmount(math.royaltyWei, token.address),
      seller: math.sellerWei === null ? null : formatPaymentAmount(math.sellerWei, token.address),
    },
  };
}

// ------------------------------------------------------------------ credits

/** Fragment to read a pull credit; null when that kind cannot hold it. */
export function creditReadFragment(
  kind: MarketplaceKind,
  paymentToken: string | null | undefined
): "credits" | "tokenCredits" | null {
  if (isEthPayment(paymentToken)) return "credits";
  return kind === "unified" ? "tokenCredits" : null;
}

/** Fragment to withdraw a pull credit; null when unsupported. */
export function withdrawFragment(
  kind: MarketplaceKind,
  paymentToken: string | null | undefined
): "withdraw()" | "withdraw(address)" | null {
  if (isEthPayment(paymentToken)) return "withdraw()";
  return kind === "unified" ? "withdraw(address)" : null;
}
