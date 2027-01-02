/**
 * Supported chains for the account wallet.
 *
 * ONE wallet per account: one EVM key whose single address works on every
 * EVM chain below, plus the account's Bitcoin address — all one wallet
 * holding every asset (BTC included). The chain only selects which network
 * a read or transaction goes to.
 *
 * Sources (read 2026-12-30):
 * - Chain ids, native tokens (including Celo's ERC-20 native CELO and
 *   Gnosis xDAI), RPC endpoints, explorers, Multicall3 and the LI.FI
 *   contracts (diamond, Permit2, Permit2 proxy) come from the live
 *   https://li.quest/v1/chains response. Each chain now reports its own
 *   LI.FI contracts, so every chain carries its own allowlist.
 * - Token addresses/decimals/verification come from the live
 *   https://li.quest/v1/tokens list for the same chains (verified tokens
 *   only), cross-checked against the Base curated list in lib/tokens.ts.
 *
 * Dependency-free so it can be imported by wallet helpers and unit tests.
 */

export type EvmChainKey =
  | "base"
  | "ethereum"
  | "arbitrum"
  | "optimism"
  | "polygon"
  | "bsc"
  | "avalanche"
  | "linea"
  | "scroll"
  | "zksync"
  | "mantle"
  | "gnosis"
  | "celo"
  | "sonic"
  | "berachain"
  | "unichain"
  | "ink"
  | "worldchain"
  | "hyperevm"
  | "monad"
  | "sei"
  | "flare"
  | "katana";
export type ChainKey = EvmChainKey | "bitcoin";

export type LifiContracts = {
  diamond: string;
  permit2: string;
  permit2Proxy: string;
};

export type EvmChain = {
  key: EvmChainKey;
  /** EVM chain id (also the LI.FI chain id for EVM chains). */
  chainId: number;
  name: string;
  short: string;
  nativeSymbol: string;
  nativeName: string;
  nativeDecimals: number;
  /**
   * Token address LI.FI uses for the chain's native asset. The zero address
   * on almost every chain; Celo's native CELO is an ERC-20 at its own
   * address (li.quest/v1/chains, 2026-12-30).
   */
  nativeTokenAddress: string;
  /** Wrapped native token contract (WETH/WBNB/WAVAX/WXDAI/…), if curated. */
  wrappedNative: string | null;
  rpcUrls: readonly string[];
  explorer: string;
  /** Multicall3 contract on this chain (zkSync's address differs). */
  multicallAddress: string;
  /** Self-hosted official chain mark under public/chains. */
  logo: string;
  color: string;
  /** Verified LI.FI contracts on this chain (allowlist). */
  lifi: LifiContracts;
};

export type CuratedChainToken = {
  chainId: number;
  symbol: string;
  name: string;
  /** The chain's native token address (zero address unless the chain uses an ERC-20 native). */
  address: string;
  decimals: number;
  /** Official logo: self-hosted when we have it, else the verified LI.FI logoURI. */
  logo: string;
  /** Every entry here is from the verified LI.FI list, the chain definition or the Base curated list. */
  verificationStatus: "verified";
};

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const MULTICALL3_ADDRESS = "0xcA11bde05977b3631167028862bE2a173976CA11";
export const MULTICALL3_ADDRESS_ZKSYNC = "0xF9cda624FBC7e059355ce98a31693d299FACd963";

/** Wallet/trade EVM default chain: Ethereum. NFTs/marketplace stay Base. */
export const DEFAULT_EVM_CHAIN_ID = 1;
export const BITCOIN_CHAIN_ID = 20000000000001;
export const BITCOIN_CHAIN_KEY = "btc";
export const BITCOIN_TOKEN_ADDRESS = "bitcoin";
export const BITCOIN_NATIVE_DECIMALS = 8;
export const BITCOIN_EXPLORER = "https://mempool.space";
export const BITCOIN_LOGO = "/chains/bitcoin.svg";

/** Base's LI.FI diamond + Permit2 + Permit2 proxy (also shared by several chains). */
export const LIFI_DIAMOND = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
export const LIFI_PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
export const LIFI_PERMIT2_PROXY = "0x8eEd5E28216C0Bc6F817df40Ae6CA11C2294CC1c";
const STANDARD_LIFI: LifiContracts = {
  diamond: LIFI_DIAMOND,
  permit2: LIFI_PERMIT2,
  permit2Proxy: LIFI_PERMIT2_PROXY,
};

function rpcUrls(override: string | undefined, primary: readonly string[]): readonly string[] {
  const values = [override, ...primary].filter(
    (url): url is string => typeof url === "string" && /^https:\/\//.test(url.trim()),
  );
  return [...new Set(values)];
}

const CHAIN_LIST: readonly EvmChain[] = [
  {
    key: "base", chainId: 8453, name: "Base", short: "Base",
    nativeSymbol: "ETH", nativeName: "Ether", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x4200000000000000000000000000000000000006",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_BASE_RPC_URL, ["https://mainnet.base.org", "https://base.drpc.org"]),
    explorer: "https://basescan.org", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/base.svg", color: "#0052FF", lifi: STANDARD_LIFI,
  },
  {
    key: "ethereum", chainId: 1, name: "Ethereum", short: "Ethereum",
    nativeSymbol: "ETH", nativeName: "Ether", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_ETHEREUM_RPC_URL, ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"]),
    explorer: "https://etherscan.io", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/ethereum.svg", color: "#627EEA", lifi: STANDARD_LIFI,
  },
  {
    key: "arbitrum", chainId: 42161, name: "Arbitrum One", short: "Arbitrum",
    nativeSymbol: "ETH", nativeName: "Ether", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_ARBITRUM_RPC_URL, ["https://arb1.arbitrum.io/rpc", "https://arbitrum-one-rpc.publicnode.com", "https://arbitrum.drpc.org"]),
    explorer: "https://arbiscan.io", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/arbitrum.svg", color: "#28A0F0", lifi: STANDARD_LIFI,
  },
  {
    key: "optimism", chainId: 10, name: "OP Mainnet", short: "Optimism",
    nativeSymbol: "ETH", nativeName: "Ether", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x4200000000000000000000000000000000000006",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_OPTIMISM_RPC_URL, ["https://mainnet.optimism.io", "https://optimism-rpc.publicnode.com", "https://optimism.drpc.org"]),
    explorer: "https://optimistic.etherscan.io", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/optimism.svg", color: "#FF0420", lifi: STANDARD_LIFI,
  },
  {
    key: "polygon", chainId: 137, name: "Polygon", short: "Polygon",
    nativeSymbol: "POL", nativeName: "Polygon Ecosystem Token", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_POLYGON_RPC_URL, ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org", "https://1rpc.io/matic"]),
    explorer: "https://polygonscan.com", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/polygon.svg", color: "#8247E5", lifi: STANDARD_LIFI,
  },
  {
    key: "bsc", chainId: 56, name: "BNB Smart Chain", short: "BNB Chain",
    nativeSymbol: "BNB", nativeName: "BNB", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_BSC_RPC_URL, ["https://bsc-dataseed.bnbchain.org", "https://bsc-rpc.publicnode.com"]),
    explorer: "https://bscscan.com", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/bsc.svg", color: "#F0B90B", lifi: STANDARD_LIFI,
  },
  {
    key: "avalanche", chainId: 43114, name: "Avalanche C-Chain", short: "Avalanche",
    nativeSymbol: "AVAX", nativeName: "AVAX", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_AVALANCHE_RPC_URL, ["https://api.avax.network/ext/bc/C/rpc", "https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org"]),
    explorer: "https://snowtrace.io", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/avalanche.svg", color: "#E84142", lifi: STANDARD_LIFI,
  },
  {
    key: "linea", chainId: 59144, name: "Linea", short: "Linea",
    nativeSymbol: "ETH", nativeName: "Ether", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_LINEA_RPC_URL, ["https://rpc.linea.build", "https://linea.drpc.org"]),
    explorer: "https://lineascan.build", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/linea.svg", color: "#61DFFF",
    lifi: { diamond: "0xde1e598b81620773454588b85d6b5d4eec32573e", permit2: LIFI_PERMIT2, permit2Proxy: "0x9bC676E8ef3DF0873422137EF96155C5B869e68C" },
  },
  {
    key: "scroll", chainId: 534352, name: "Scroll", short: "Scroll",
    nativeSymbol: "ETH", nativeName: "Ether", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x5300000000000000000000000000000000000004",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_SCROLL_RPC_URL, ["https://rpc.scroll.io", "https://scroll.drpc.org"]),
    explorer: "https://scrollscan.com", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/scroll.svg", color: "#EBC28E", lifi: STANDARD_LIFI,
  },
  {
    key: "zksync", chainId: 324, name: "zkSync Era", short: "zkSync",
    nativeSymbol: "ETH", nativeName: "Ether", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_ZKSYNC_RPC_URL, ["https://mainnet.era.zksync.io", "https://zksync.drpc.org"]),
    explorer: "https://explorer.zksync.io", multicallAddress: MULTICALL3_ADDRESS_ZKSYNC, logo: "/chains/zksync.svg", color: "#8C8DFC",
    lifi: { diamond: "0x341e94069f53234fe6dabef707ad424830525715", permit2: "0x0000000000225e31D15943971F47aD3022F714Fa", permit2Proxy: "0x3eA15e09fa5E39C810d3eeb84248Bb59126aaE9A" },
  },
  {
    key: "mantle", chainId: 5000, name: "Mantle", short: "Mantle",
    nativeSymbol: "MNT", nativeName: "Mantle", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x78c1b0C915c4FAA5FffA6CAbf0219DA63d7f4cb8",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_MANTLE_RPC_URL, ["https://rpc.mantle.xyz", "https://mantle.drpc.org"]),
    explorer: "https://explorer.mantle.xyz", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/mantle.svg", color: "#1F1F1F",
    lifi: { diamond: LIFI_DIAMOND, permit2: LIFI_PERMIT2, permit2Proxy: "0x18f202A33fd7774042E2F9Bda19b0677FF6E0bb7" },
  },
  {
    key: "gnosis", chainId: 100, name: "Gnosis", short: "Gnosis",
    nativeSymbol: "xDAI", nativeName: "xDAI", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0xe91D153E0b41518A2Ce8Dd3D7944Fa863463a97d",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_GNOSIS_RPC_URL, ["https://rpc.gnosischain.com", "https://gnosis.drpc.org"]),
    explorer: "https://gnosis.blockscout.com", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/gnosis.svg", color: "#3E6957", lifi: STANDARD_LIFI,
  },
  {
    key: "celo", chainId: 42220, name: "Celo", short: "Celo",
    nativeSymbol: "CELO", nativeName: "Celo", nativeDecimals: 18,
    nativeTokenAddress: "0x471EcE3750Da237f93B8E339c536989b8978a438",
    wrappedNative: null,
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_CELO_RPC_URL, ["https://forno.celo.org", "https://celo.drpc.org"]),
    explorer: "https://celoscan.io", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/celo.svg", color: "#FCFF52", lifi: STANDARD_LIFI,
  },
  {
    key: "sonic", chainId: 146, name: "Sonic", short: "Sonic",
    nativeSymbol: "S", nativeName: "Sonic", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x039e2fB66102314Ce7b64Ce5Ce3E5183bc94aD38",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_SONIC_RPC_URL, ["https://rpc.soniclabs.com", "https://sonic.drpc.org"]),
    explorer: "https://explorer.soniclabs.com", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/sonic.svg", color: "#FF8A5F", lifi: STANDARD_LIFI,
  },
  {
    key: "berachain", chainId: 80094, name: "Berachain", short: "Berachain",
    nativeSymbol: "BERA", nativeName: "Bera", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x6969696969696969696969696969696969696969",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_BERACHAIN_RPC_URL, ["https://berachain-rpc.publicnode.com", "https://rpc.berachain.com", "https://berachain.drpc.org"]),
    explorer: "https://berascan.com", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/berachain.svg", color: "#814625",
    lifi: { diamond: "0xf909c4Ae16622898b885B89d7F839E0244851c66", permit2: LIFI_PERMIT2, permit2Proxy: "0xE53F361aEc3a1752FF0C5caE0e056B8033706e27" },
  },
  {
    key: "unichain", chainId: 130, name: "Unichain", short: "Unichain",
    nativeSymbol: "ETH", nativeName: "Ether", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x4200000000000000000000000000000000000006",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_UNICHAIN_RPC_URL, ["https://mainnet.unichain.org", "https://unichain.drpc.org"]),
    explorer: "https://unichain.blockscout.com", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/unichain.svg", color: "#F50FB4",
    lifi: { diamond: "0x864b314D4C5a0399368609581d3E8933a63b9232", permit2: LIFI_PERMIT2, permit2Proxy: "0xAF39813d05CB1667c91A830E634bD7C7274199Cf" },
  },
  {
    key: "ink", chainId: 57073, name: "Ink", short: "Ink",
    nativeSymbol: "ETH", nativeName: "Ether", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x4200000000000000000000000000000000000006",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_INK_RPC_URL, ["https://rpc-gel.inkonchain.com", "https://ink.drpc.org"]),
    explorer: "https://explorer.inkonchain.com", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/ink.svg", color: "#7132F5",
    lifi: { diamond: "0x864b314D4C5a0399368609581d3E8933a63b9232", permit2: LIFI_PERMIT2, permit2Proxy: "0xAF39813d05CB1667c91A830E634bD7C7274199Cf" },
  },
  {
    key: "worldchain", chainId: 480, name: "World Chain", short: "World",
    nativeSymbol: "ETH", nativeName: "Ether", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: null,
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_WORLDCHAIN_RPC_URL, ["https://worldchain-mainnet.g.alchemy.com/public", "https://480.rpc.thirdweb.com"]),
    explorer: "https://worldscan.org", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/worldchain.svg", color: "#2C2C2C", lifi: STANDARD_LIFI,
  },
  {
    key: "hyperevm", chainId: 999, name: "HyperEVM", short: "HyperEVM",
    nativeSymbol: "HYPE", nativeName: "HYPE", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x5555555555555555555555555555555555555555",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_HYPEREVM_RPC_URL, ["https://rpc.hyperliquid.xyz/evm", "https://hyperliquid.drpc.org"]),
    explorer: "https://hyperevmscan.io", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/hyperevm.svg", color: "#072723",
    lifi: { diamond: "0x0a0758d937d1059c356D4714e57F5df0239bce1A", permit2: LIFI_PERMIT2, permit2Proxy: "0x5c006F9d4F33C13DE97FA7BD1c8745Ef0A5bfaCC" },
  },
  {
    key: "monad", chainId: 143, name: "Monad", short: "Monad",
    nativeSymbol: "MON", nativeName: "Monad", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_MONAD_RPC_URL, ["https://rpc.monad.xyz", "https://rpc1.monad.xyz"]),
    explorer: "https://monadscan.com", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/monad.svg", color: "#836EF9",
    lifi: { diamond: "0x026F252016A7C47CDEf1F05a3Fc9E20C92a49C37", permit2: LIFI_PERMIT2, permit2Proxy: "0xAF39813d05CB1667c91A830E634bD7C7274199Cf" },
  },
  {
    key: "sei", chainId: 1329, name: "Sei", short: "Sei",
    nativeSymbol: "SEI", nativeName: "Sei", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0xE30feDd158A2e3b13e9badaeABaFc5516e95e8C7",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_SEI_RPC_URL, ["https://evm-rpc.sei-apis.com", "https://sei.drpc.org"]),
    explorer: "https://seitrace.com", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/sei.svg", color: "#B52A2A", lifi: STANDARD_LIFI,
  },
  {
    key: "flare", chainId: 14, name: "Flare", short: "Flare",
    nativeSymbol: "FLR", nativeName: "Flare", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0x1D80c49BbBCd1C0911346656B529DF9E5c2F783d",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_FLARE_RPC_URL, ["https://flare-api.flare.network/ext/C/rpc", "https://flare.drpc.org"]),
    explorer: "https://flarescan.com", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/flare.svg", color: "#E62058",
    lifi: { diamond: "0x198FC70Dfe05E755C81e54bd67Bff3F729344B9b", permit2: "0x08208a5f56696E7AA3eAF7a307fa63B37bd8e8A5", permit2Proxy: "0xAF39813d05CB1667c91A830E634bD7C7274199Cf" },
  },
  {
    key: "katana", chainId: 747474, name: "Katana", short: "Katana",
    nativeSymbol: "ETH", nativeName: "Ether", nativeDecimals: 18, nativeTokenAddress: ZERO_ADDRESS,
    wrappedNative: "0xEE7D8BCFb72bC1880D0Cf19822eB0A2e6577aB62",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_KATANA_RPC_URL, ["https://rpc.katana.network", "https://katana.drpc.org"]),
    explorer: "https://katanascan.com", multicallAddress: MULTICALL3_ADDRESS, logo: "/chains/katana.svg", color: "#0541B2",
    lifi: { diamond: "0xC59fe32C9549e3E8B5dCcdAbC45BD287Bd5bA2bc", permit2: LIFI_PERMIT2, permit2Proxy: "0xc48807b1763513016029f5A565bb4cFDc4436B72" },
  },
];

export const EVM_CHAINS: readonly EvmChain[] = CHAIN_LIST;
/** Base first: it is the marketplace chain and the default network. */
export const EVM_CHAIN_IDS: readonly number[] = CHAIN_LIST.map((chain) => chain.chainId);
export const BASE_CHAIN = CHAIN_LIST[0];

export const CHAIN_LOGOS = {
  ...Object.fromEntries(CHAIN_LIST.map((chain) => [chain.key, chain.logo])),
  bitcoin: BITCOIN_LOGO,
} as Record<ChainKey, string>;

export const CHAIN_NAMES = {
  ...Object.fromEntries(CHAIN_LIST.map((chain) => [chain.key, chain.name])),
  bitcoin: "Bitcoin",
} as Record<ChainKey, string>;

export function evmChainByKey(key: EvmChainKey): EvmChain {
  const chain = CHAIN_LIST.find((row) => row.key === key);
  if (!chain) throw new Error("Unknown chain: " + key);
  return chain;
}

export function evmChainById(chainId: number): EvmChain | null {
  return CHAIN_LIST.find((row) => row.chainId === chainId) ?? null;
}

export function isSupportedEvmChainId(chainId: number | null | undefined): boolean {
  return typeof chainId === "number" && CHAIN_LIST.some((row) => row.chainId === chainId);
}

/** LIFI chain id for any supported chain (Bitcoin is its own LI.FI id). */
export function lifiChainId(chainId: number): number {
  return chainId === BITCOIN_CHAIN_ID ? BITCOIN_CHAIN_ID : isSupportedEvmChainId(chainId) ? chainId : NaN;
}

export function chainNameForId(chainId: number): string {
  if (chainId === BITCOIN_CHAIN_ID) return "Bitcoin";
  return evmChainById(chainId)?.name ?? "chain " + chainId;
}

export function chainKeyForId(chainId: number): ChainKey | null {
  if (chainId === BITCOIN_CHAIN_ID) return "bitcoin";
  return evmChainById(chainId)?.key ?? null;
}

export function chainLogoForId(chainId: number): string | null {
  const key = chainKeyForId(chainId);
  return key ? CHAIN_LOGOS[key] : null;
}

/** The address that identifies a chain's native token (zero address except Celo's ERC-20 CELO). */
export function nativeTokenAddressFor(chainId: number): string {
  if (chainId === BITCOIN_CHAIN_ID) return BITCOIN_TOKEN_ADDRESS;
  return evmChainById(chainId)?.nativeTokenAddress ?? ZERO_ADDRESS;
}

/** True when the address is the chain's native asset (zero address or its native ERC-20). */
export function isNativeAsset(chainId: number, address: string | null | undefined): boolean {
  if (typeof address !== "string") return false;
  const target = address.toLowerCase();
  if (chainId === BITCOIN_CHAIN_ID) return target === BITCOIN_TOKEN_ADDRESS;
  const chain = evmChainById(chainId);
  if (!chain) return target === ZERO_ADDRESS.toLowerCase();
  return target === chain.nativeTokenAddress.toLowerCase() || target === ZERO_ADDRESS.toLowerCase();
}

export function explorerTxUrl(chainId: number, hash: string): string {
  if (chainId === BITCOIN_CHAIN_ID) return BITCOIN_EXPLORER + "/tx/" + hash;
  const chain = evmChainById(chainId) ?? BASE_CHAIN;
  return chain.explorer + "/tx/" + hash;
}

export function explorerAddressUrl(chainId: number, address: string): string {
  if (chainId === BITCOIN_CHAIN_ID) return BITCOIN_EXPLORER + "/address/" + address;
  const chain = evmChainById(chainId) ?? BASE_CHAIN;
  return chain.explorer + "/address/" + address;
}

/** Params for wallet_addEthereumChain (EIP-3085) from the chain's own data. */
export function addChainParams(chain: EvmChain): {
  chainId: string;
  chainName: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: string[];
  blockExplorerUrls: string[];
} {
  return {
    chainId: "0x" + chain.chainId.toString(16),
    chainName: chain.name,
    nativeCurrency: { name: chain.nativeName, symbol: chain.nativeSymbol, decimals: chain.nativeDecimals },
    rpcUrls: [...chain.rpcUrls],
    blockExplorerUrls: [chain.explorer],
  };
}

// Curated, verified tokens per chain (native first) from the verified LI.FI
// token list read 2026-12-30; Base entries match lib/tokens.ts.
const L = {
  eth: "/tokens/eth.webp", usdc: "/tokens/usdc.webp", usdt: "/tokens/usdt.webp", dai: "/tokens/dai.webp", wbtc: "/tokens/wbtc.webp",
  link: "/tokens/link.webp", uni: "/tokens/uni.webp", aave: "/tokens/aave.webp", aero: "/tokens/aero.webp", cbbtc: "/tokens/cbbtc.webp",
  arb: "https://static.debank.com/image/coin/logo_url/arbitrum/854f629937ce94bebeb2cd38fb336de7.png",
  op: "https://optimistic.etherscan.io/token/images/optimism_32.png",
  pol: "https://static.debank.com/image/matic_token/logo_url/matic/6f5a6b6f0732a7a235131bd7804d357c.png",
  wpol: "https://static.debank.com/image/matic_token/logo_url/0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270/f6e604ba0324726a3d687c618aa4f163.png",
  bnb: "/chains/bsc.svg",
  wbnb: "https://static.debank.com/image/coin/logo_url/bnb/9784283a36f23a58982fc964574ea530.png",
  btcb: "https://static.debank.com/image/bsc_token/logo_url/0x7130d2a12b9bcbfae4f2634d864a1ee1ce3ead9c/6f9302fa889419e4ce8745931d2e19bf.png",
  fdusd: "https://static.debank.com/image/eth_token/logo_url/0xc5f0f7b66764f6ec8c8dff7ba683102295e16409/9c61b134f82d8780005895d8fb6b19ab.png",
  avax: "/chains/avalanche.svg",
  wavax: "https://static.debank.com/image/avax_token/logo_url/0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7/753d82f0137617110f8dec56309b4065.png",
  btcbAvax: "https://static.debank.com/image/avax_token/logo_url/0x152b9d0fdc40c096757f570a51e494bd4b943e50/2411fb147c1cc4328edff5d204f09f80.png",
  usdt0: "https://static.debank.com/image/ink_token/logo_url/0x0200c29006150606b650577bbe7b6248f58470c1/8bba37fddc2774e06a94b8952e3e3ad7.png",
  xdai: "https://static.debank.com/image/xdai_token/logo_url/0xe91d153e0b41518a2ce8dd3d7944fa863463a97d/3fedab836c5425fc3fc2eb542c34c81a.png",
  gno: "https://static.debank.com/image/xdai_token/logo_url/0x9c58bacc331c9aa871afd802db6379a98e80cedb/69e5fedeca09913fe078a8dca5b7e48c.png",
  sdai: "https://static.debank.com/image/xdai_token/logo_url/0xaf204776c7245bf4147c2612bf6e5972ee483701/8230d73bf3b22b0b095a61c79f1815cb.png",
  celo: "https://s2.coinmarketcap.com/static/img/coins/64x64/5567.png",
  s: "https://static.debank.com/image/sonic_token/logo_url/0x039e2fb66102314ce7b64ce5ce3e5183bc94ad38/b4cc70d040518a88adac18d906fcbfff.png",
  wbera: "https://raw.githubusercontent.com/lifinance/types/main/src/assets/icons/tokens/wbera.svg",
  honey: "https://raw.githubusercontent.com/lifinance/types/main/src/assets/icons/tokens/honey.svg",
  bera: "/chains/berachain.svg",
  hype: "https://static.debank.com/image/hyper_token/logo_url/hyper/0b3e288cfe418e9ce69eef4c96374583.png",
  whype: "https://static.debank.com/image/hyper_token/logo_url/0x5555555555555555555555555555555555555555/752e760ec0b1a17b81c7535e09e76ef8.png",
  mon: "https://static.debank.com/image/monad_token/logo_url/monad/9df1611d238781f78045fba9101359a3.png",
  wmon: "https://static.debank.com/image/ink_token/logo_url/0xfbbf3f86a29467f3866d0ab37b8c72b5ca1b159f/d75d4109e99126aa282e2da1e5267db7.png",
  sei: "https://cdn.sei.io/sei-app/sei-icon.png",
  flr: "https://static.debank.com/image/flr_token/logo_url/flr/c7d8087092d5d7b80794630612afb32e.png",
  wflr: "https://static.debank.com/image/flr_token/logo_url/0x1d80c49bbbcd1c0911346656b529df9e5c2f783d/c7d8087092d5d7b80794630612afb32e.png",
  ausd: "https://static.debank.com/image/katana_token/logo_url/0x00000000efe302beaa2b3e6e1b18d08d69a9012a/c5d2361b611592a1b9981553c2788bf9.png",
  mnt: "https://static.debank.com/image/mnt_token/logo_url/0x78c1b0c915c4faa5fffa6cabf0219da63d7f4cb8/a443c78c33704d48f06e5686bb87f85e.png",
  wmnt: "https://static.debank.com/image/mnt_token/logo_url/0x78c1b0c915c4faa5fffa6cabf0219da63d7f4cb8/a443c78c33704d48f06e5686bb87f85e.png",
} as const;

function tokensFor(chainId: number, rows: Array<[string, string, string, number, string]>): CuratedChainToken[] {
  return rows.map(([symbol, name, address, decimals, logo]) => ({
    chainId, symbol, name, address, decimals, logo, verificationStatus: "verified" as const,
  }));
}

export const CHAIN_TOKENS: Record<number, readonly CuratedChainToken[]> = {
  8453: tokensFor(8453, [
    ["ETH", "Ether", ZERO_ADDRESS, 18, L.eth],
    ["WETH", "Wrapped Ether", "0x4200000000000000000000000000000000000006", 18, L.eth],
    ["USDC", "USD Coin", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", 6, L.usdc],
    ["USDT", "Tether USD", "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2", 6, L.usdt],
    ["DAI", "DAI Stablecoin", "0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb", 18, L.dai],
    ["cbBTC", "Coinbase Wrapped BTC", "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", 8, L.cbbtc],
    ["WBTC", "Wrapped BTC", "0x0555E30da8f98308EdB960aa94C0Db47230d2B9c", 8, L.wbtc],
    ["AERO", "Aerodrome Finance", "0x940181a94A35A4569E4529A3CDfB74e38FD98631", 18, L.aero],
  ]),
  1: tokensFor(1, [
    ["ETH", "Ether", ZERO_ADDRESS, 18, L.eth],
    ["WETH", "WETH", "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", 18, L.eth],
    ["USDC", "USD Coin", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", 6, L.usdc],
    ["USDT", "Tether USD", "0xdAC17F958D2ee523a2206206994597C13D831ec7", 6, L.usdt],
    ["DAI", "DAI Stablecoin", "0x6B175474E89094C44Da98b954EedeAC495271d0F", 18, L.dai],
    ["WBTC", "Wrapped BTC", "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", 8, L.wbtc],
    ["LINK", "Chainlink", "0x514910771AF9Ca656af840dff83E8264EcF986CA", 18, L.link],
    ["UNI", "Uniswap", "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984", 18, L.uni],
    ["AAVE", "Aave", "0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9", 18, L.aave],
  ]),
  42161: tokensFor(42161, [
    ["ETH", "Ether", ZERO_ADDRESS, 18, L.eth],
    ["WETH", "WETH", "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", 18, L.eth],
    ["USDC", "USD Coin", "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", 6, L.usdc],
    ["USDT0", "USDT0", "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", 6, L.usdt0],
    ["DAI", "DAI Stablecoin", "0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1", 18, L.dai],
    ["WBTC", "Wrapped BTC", "0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f", 8, L.wbtc],
    ["ARB", "Arbitrum", "0x912CE59144191C1204E64559FE8253a0e49E6548", 18, L.arb],
  ]),
  10: tokensFor(10, [
    ["ETH", "Ether", ZERO_ADDRESS, 18, L.eth],
    ["WETH", "Wrapped ETH", "0x4200000000000000000000000000000000000006", 18, L.eth],
    ["USDC", "USD Coin", "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", 6, L.usdc],
    ["USDT", "USDT", "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58", 6, L.usdt],
    ["DAI", "DAI Stablecoin", "0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1", 18, L.dai],
    ["WBTC", "Wrapped BTC", "0x68f180fcCe6836688e9084f035309E29Bf0A2095", 8, L.wbtc],
    ["OP", "Optimism", "0x4200000000000000000000000000000000000042", 18, L.op],
  ]),
  137: tokensFor(137, [
    ["POL", "Polygon Ecosystem Token", ZERO_ADDRESS, 18, L.pol],
    ["WPOL", "Wrapped POL", "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", 18, L.wpol],
    ["WETH", "Wrapped Ether", "0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619", 18, L.eth],
    ["USDC", "USD Coin", "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", 6, L.usdc],
    ["USDT", "Tether USD", "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", 6, L.usdt],
    ["DAI", "DAI Stablecoin", "0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063", 18, L.dai],
    ["WBTC", "Wrapped BTC", "0x1BFD67037B42Cf73acF2047067bd4F2C47D9BfD6", 8, L.wbtc],
  ]),
  56: tokensFor(56, [
    ["BNB", "BNB", ZERO_ADDRESS, 18, L.bnb],
    ["WBNB", "Wrapped BNB", "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", 18, L.wbnb],
    ["USDC", "USD Coin", "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", 18, L.usdc],
    ["USDT", "Tether USD", "0x55d398326f99059fF775485246999027B3197955", 18, L.usdt],
    ["BTCB", "Binance Bitcoin", "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c", 18, L.btcb],
    ["FDUSD", "FDUSD", "0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409", 18, L.fdusd],
  ]),
  43114: tokensFor(43114, [
    ["AVAX", "AVAX", ZERO_ADDRESS, 18, L.avax],
    ["WAVAX", "Wrapped AVAX", "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", 18, L.wavax],
    ["USDC", "USD Coin", "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", 6, L.usdc],
    ["USDt", "TetherToken", "0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7", 6, L.usdt],
    ["WBTC", "Wrapped BTC", "0x50b7545627a5162F82A992c33b87aDc75187B218", 8, L.wbtc],
    ["BTC.b", "Bitcoin", "0x152b9d0FdC40C096757F570A51E494bd4b943E50", 8, L.btcbAvax],
  ]),
  59144: tokensFor(59144, [
    ["ETH", "Ether", ZERO_ADDRESS, 18, L.eth],
    ["WETH", "Wrapped Ether", "0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f", 18, L.eth],
    ["USDC", "USDC", "0x176211869cA2b568f2A7D4EE941E073a821EE1ff", 6, L.usdc],
    ["USDT", "USDT", "0xA219439258ca9da29E9Cc4cE5596924745e12B93", 6, L.usdt],
    ["WBTC", "Wrapped BTC", "0x3aAB2285ddcDdaD8edf438C1bAB47e1a9D05a9b4", 8, L.wbtc],
    ["DAI", "Dai Stablecoin", "0x4AF15ec2A0BD43Db75dd04E62FAA3B8EF36b00d5", 18, L.dai],
  ]),
  534352: tokensFor(534352, [
    ["ETH", "Ether", ZERO_ADDRESS, 18, L.eth],
    ["WETH", "WETH", "0x5300000000000000000000000000000000000004", 18, L.eth],
    ["USDC", "USD Coin", "0x06eFdBFf2a14a7c8E15944D1F4A48F9F95F663A4", 6, L.usdc],
    ["USDT", "USDT", "0xf55BEC9cafDbE8730f096Aa55dad6D22d44099Df", 6, L.usdt],
    ["WBTC", "WBTC", "0x3C1BCa5a656e69edCD0D4E36BEbb3FcDAcA60Cf1", 8, L.wbtc],
    ["DAI", "DAI Stablecoin", "0xcA77eB3fEFe3725Dc33bccB54eDEFc3D9f764f97", 18, L.dai],
  ]),
  324: tokensFor(324, [
    ["ETH", "Ether", ZERO_ADDRESS, 18, L.eth],
    ["WETH", "Wrapped Ether", "0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91", 18, L.eth],
    ["USDC", "USD Coin", "0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4", 6, L.usdc],
    ["USDT", "USDT", "0x493257fD37EDB34451f62EDf8D2a0C418852bA4C", 6, L.usdt],
    ["WBTC", "Wrapped BTC", "0xBBeB516fb02a01611cBBE0453Fe3c580D7281011", 8, L.wbtc],
    ["USDC.e", "Bridged USD Coin", "0x3355df6D4c9C3035724Fd0e3914dE96A5a83aaf4", 6, L.usdc],
  ]),
  5000: tokensFor(5000, [
    ["MNT", "Mantle", ZERO_ADDRESS, 18, L.mnt],
    ["WMNT", "Wrapped Mantle", "0x78c1b0C915c4FAA5FffA6CAbf0219DA63d7f4cb8", 18, L.wmnt],
    ["USDC", "USD Coin", "0x09Bc4E0D864854c6aFB6eB9A9cdF58aC190D0dF9", 6, L.usdc],
    ["USDT", "USDT", "0x201EBa5CC46D216Ce6DC03F6a759e8E766e956aE", 6, L.usdt],
    ["USDT0", "USDT0", "0x779Ded0c9e1022225f8E0630b35a9b54bE713736", 6, L.usdt0],
    ["WBTC", "WBTC", "0xCAbAE6f6Ea1ecaB08Ad02fE02ce9A44F09aebfA2", 8, L.wbtc],
    ["aUSD", "Aurelius USD", "0xD2B4C9B0d70e3Da1fBDD98f469bD02E77E12FC79", 18, L.ausd],
  ]),
  100: tokensFor(100, [
    ["xDAI", "xDAI", ZERO_ADDRESS, 18, L.xdai],
    ["WXDAI", "WXDAI", "0xe91D153E0b41518A2Ce8Dd3D7944Fa863463a97d", 18, L.xdai],
    ["USDC", "USD Coin", "0xDDAfbb505ad214D7b80b1f830fcCc89B60fb7A83", 6, L.usdc],
    ["USDT", "USDT", "0x4ECaBa5870353805a9F068101A40E0f32ed605C6", 6, L.usdt],
    ["WETH", "Wrapped Ether", "0x6A023CCd1ff6F2045C3309768eAd9E68F978f6e1", 18, L.eth],
    ["WBTC", "WBTC", "0x8e5bBbb09Ed1ebdE8674Cda39A0c169401db4252", 8, L.wbtc],
    ["GNO", "Gnosis Token", "0x9C58BAcC331c9aa871AFD802DB6379a98e80CEdb", 18, L.gno],
    ["sDAI", "Savings xDAI", "0xaf204776c7245bF4147c2612BF6e5972Ee483701", 18, L.sdai],
  ]),
  42220: tokensFor(42220, [
    ["CELO", "Celo", "0x471EcE3750Da237f93B8E339c536989b8978a438", 18, L.celo],
    ["USDC", "USD Coin", "0xcebA9300f2b948710d2653dD7B07f33A8B32118C", 6, L.usdc],
    ["USDT", "Tether USD", "0x617f3112bf5397D0467D315cC709EF968D9ba546", 6, L.usdt],
    ["WETH", "WETH", "0x122013fd7dF1C6F636a5bb8f03108E876548b455", 18, L.eth],
    ["WBTC", "WBTC", "0xBAAB46E28388d2779e6E31Fd00cF0e5Ad95E327B", 8, L.wbtc],
    ["DAI", "DAI Stablecoin", "0x90Ca507a5D4458a4C6C6249d186b6dCb02a5BCCd", 18, L.dai],
  ]),
  146: tokensFor(146, [
    ["S", "Sonic", ZERO_ADDRESS, 18, L.s],
    ["wS", "Wrapped Sonic", "0x039e2fB66102314Ce7b64Ce5Ce3E5183bc94aD38", 18, L.s],
    ["USDC", "USDC (Native)", "0x29219dd400f2Bf60E5a23d13Be72B486D4038894", 6, L.usdc],
    ["USDT", "USDT", "0x6047828dc181963ba44974801FF68e538dA5eaF9", 6, L.usdt],
    ["WBTC", "WBTC", "0x0555E30da8f98308EdB960aa94C0Db47230d2B9c", 8, L.wbtc],
    ["WETH", "WETH", "0x50c42dEAcD8Fc9773493ED674b675bE577f2634b", 18, L.eth],
  ]),
  80094: tokensFor(80094, [
    ["BERA", "Bera", ZERO_ADDRESS, 18, L.bera],
    ["WBERA", "Wrapped Bera", "0x6969696969696969696969696969696969696969", 18, L.wbera],
    ["HONEY", "HONEY", "0xFCBD14DC51f0A4d49d5E53C2E0950e0bC26d0Dce", 18, L.honey],
    ["USDC", "Bridged USD (Stargate)", "0x549943e04f40284185054145c6E4e9568C1D3241", 6, L.usdc],
    ["USDT0", "USDT0", "0x779Ded0c9e1022225f8E0630b35a9b54bE713736", 6, L.usdt0],
    ["WBTC", "WBTC", "0x0555E30da8f98308EdB960aa94C0Db47230d2B9c", 8, L.wbtc],
    ["WETH", "WETH", "0x2F6F07CDcf3588944Bf4C42aC74ff24bF56e7590", 18, L.eth],
  ]),
  130: tokensFor(130, [
    ["ETH", "Ether", ZERO_ADDRESS, 18, L.eth],
    ["WETH", "WETH", "0x4200000000000000000000000000000000000006", 18, L.eth],
    ["USDC", "USD Coin", "0x078D782b760474a361dDA0AF3839290b0EF57AD6", 6, L.usdc],
    ["USDT0", "USDT0", "0x9151434b16b9763660705744891fA906F660EcC5", 6, L.usdt0],
    ["WBTC", "Wrapped BTC", "0x0555E30da8f98308EdB960aa94C0Db47230d2B9c", 8, L.wbtc],
    ["DAI", "DAI Stablecoin", "0x20CAb320A855b39F724131C69424240519573f81", 18, L.dai],
  ]),
  57073: tokensFor(57073, [
    ["ETH", "Ether", ZERO_ADDRESS, 18, L.eth],
    ["WETH", "WETH", "0x4200000000000000000000000000000000000006", 18, L.eth],
    ["USDC", "USDC", "0x2D270e6886d130D724215A266106e6832161EAEd", 6, L.usdc],
    ["USDT0", "USDT0", "0x0200C29006150606B650577BBE7B6248F58470c1", 6, L.usdt0],
    ["USDC.e", "Bridged USDC (Stargate)", "0xF1815bd50389c46847f0Bda824eC8da914045D14", 6, L.usdc],
  ]),
  480: tokensFor(480, [
    ["ETH", "Ether", ZERO_ADDRESS, 18, L.eth],
  ]),
  999: tokensFor(999, [
    ["HYPE", "HYPE", ZERO_ADDRESS, 18, L.hype],
    ["WHYPE", "Wrapped HYPE", "0x5555555555555555555555555555555555555555", 18, L.whype],
    ["USDC", "USDC", "0xb88339CB7199b77E23DB6E890353E22632Ba630f", 6, L.usdc],
    ["USDT0", "USDT0", "0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb", 6, L.usdt0],
    ["WBTC", "Wrapped BTC", "0x0555E30da8f98308EdB960aa94C0Db47230d2B9c", 8, L.wbtc],
  ]),
  143: tokensFor(143, [
    ["MON", "Monad", ZERO_ADDRESS, 18, L.mon],
    ["WMON", "Wrapped Monad", "0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A", 18, L.wmon],
    ["USDC", "USD Coin", "0x754704Bc059F8C67012fEd69BC8A327a5aafb603", 6, L.usdc],
    ["USDT0", "USDT0", "0xe7cd86e13AC4309349F30B3435a9d337750fC82D", 6, L.usdt0],
    ["WBTC", "Wrapped BTC", "0x0555E30da8f98308EdB960aa94C0Db47230d2B9c", 8, L.wbtc],
    ["AUSD", "Agora USD", "0x00000000eFE302BEAA2b3e6e1b18d08D69a9012a", 6, L.ausd],
    ["WETH", "Wrapped ETH", "0xEE8c0E9f1BFFb4Eb878d8f15f368A02a35481242", 18, L.eth],
  ]),
  1329: tokensFor(1329, [
    ["SEI", "Sei", ZERO_ADDRESS, 18, L.sei],
    ["WSEI", "Wrapped SEI", "0xE30feDd158A2e3b13e9badaeABaFc5516e95e8C7", 18, L.sei],
    ["USDC", "USDC", "0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392", 6, L.usdc],
    ["USDT0", "USDT0", "0x9151434b16b9763660705744891fA906F660EcC5", 6, L.usdt0],
    ["WBTC", "WBTC", "0x0555E30da8f98308EdB960aa94C0Db47230d2B9c", 8, L.wbtc],
    ["WETH", "WETH", "0x160345fC359604fC6e70E3c5fAcbdE5F7A9342d8", 18, L.eth],
  ]),
  14: tokensFor(14, [
    ["FLR", "Flare", ZERO_ADDRESS, 18, L.flr],
    ["WFLR", "Wrapped Flare", "0x1D80c49BbBCd1C0911346656B529DF9E5c2F783d", 18, L.wflr],
    ["USDT0", "USDT0", "0xe7cd86e13AC4309349F30B3435a9d337750fC82D", 6, L.usdt0],
    ["USDC", "Bridged USDC (Stargate)", "0xFbDa5F676cB37624f28265A144A48B0d6e87d3b6", 6, L.usdc],
    ["USDT", "USDT", "0x0B38e83B86d491735fEaa0a791F65c2B99535396", 6, L.usdt],
    ["WETH", "WETH", "0x1502FA4be69d526124D453619276FacCab275d3D", 18, L.eth],
  ]),
  747474: tokensFor(747474, [
    ["ETH", "Ether", ZERO_ADDRESS, 18, L.eth],
    ["WETH", "WETH", "0xEE7D8BCFb72bC1880D0Cf19822eB0A2e6577aB62", 18, L.eth],
    ["AUSD", "AUSD", "0x00000000eFE302BEAA2b3e6e1b18d08D69a9012a", 6, L.ausd],
    ["USDC", "Vault Bridge USDC", "0x203A662b0BD271A6ed5a60EdFbd04bFce608FD36", 6, L.usdc],
    ["USDT", "USDT", "0x2DCa96907fde857dd3D816880A0df407eeB2D2F2", 6, L.usdt],
    ["WBTC", "WBTC", "0x0913DA6Da4b42f538B445599b46Bb4622342Cf52", 8, L.wbtc],
  ]),
  [BITCOIN_CHAIN_ID]: tokensFor(BITCOIN_CHAIN_ID, [
    ["BTC", "Bitcoin", BITCOIN_TOKEN_ADDRESS, BITCOIN_NATIVE_DECIMALS, BITCOIN_LOGO],
  ]),
};

export function chainTokens(chainId: number): readonly CuratedChainToken[] {
  return CHAIN_TOKENS[chainId] ?? [];
}

export function tokenLogoFor(chainId: number, address: string): string | null {
  const target = address.toLowerCase();
  return chainTokens(chainId).find((token) => token.address.toLowerCase() === target)?.logo ?? null;
}

/** True when address + chain match a curated, verified token (native counts). */
export function isCuratedToken(chainId: number, address: string): boolean {
  const target = address.toLowerCase();
  return chainTokens(chainId).some((token) => token.address.toLowerCase() === target);
}

/** Native token entry for an EVM chain or Bitcoin. */
export function nativeTokenFor(chainId: number): CuratedChainToken | null {
  if (chainId === BITCOIN_CHAIN_ID) return chainTokens(chainId)[0] ?? null;
  const native = nativeTokenAddressFor(chainId).toLowerCase();
  return chainTokens(chainId).find((token) => token.address.toLowerCase() === native) ?? null;
}
