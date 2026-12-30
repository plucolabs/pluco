/**
 * Supported chains for the account wallet.
 *
 * ONE EVM wallet per account: the same address works on every EVM chain
 * below (one key, one address; the chain only selects which network a
 * read or transaction goes to). Bitcoin is ONE separate wallet per
 * account (Privy extended-chain bitcoin-segwit), with its own address.
 *
 * Sources (read 2026-12-30):
 * - Chain ids, native tokens, RPC endpoints, explorers and the LI.FI
 *   contracts (diamond, Permit2, Permit2 proxy) come from the live
 *   https://li.quest/v1/chains response. All seven EVM chains below share
 *   the exact same three LI.FI addresses, which is the router/spender
 *   allowlist checked before signing. Bitcoin (chain id 20000000000001,
 *   UTXO) comes from the same endpoint with chainTypes=UTXO.
 * - Token addresses/decimals/verification come from the live
 *   https://li.quest/v1/tokens list for the same chains (verified tokens
 *   only), cross-checked against the Base curated list in lib/tokens.ts.
 *
 * Dependency-free so it can be imported by wallet helpers and unit tests.
 */

export type EvmChainKey = "base" | "ethereum" | "arbitrum" | "optimism" | "polygon" | "bsc" | "avalanche";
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
  /** Wrapped native token contract (WETH/WBNB/WAVAX), if curated. */
  wrappedNative: string | null;
  rpcUrls: readonly string[];
  explorer: string;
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
  /** The zero address is the chain's native gas token. */
  address: string;
  decimals: number;
  /** Official logo: self-hosted when we have it, else the verified LI.FI logoURI. */
  logo: string;
  /** Every entry here is from the verified LI.FI list or the Base curated list. */
  verificationStatus: "verified";
};

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export const BITCOIN_CHAIN_ID = 20000000000001;
export const BITCOIN_CHAIN_KEY = "btc";
export const BITCOIN_TOKEN_ADDRESS = "bitcoin";
export const BITCOIN_NATIVE_DECIMALS = 8;
export const BITCOIN_EXPLORER = "https://mempool.space";
export const BITCOIN_LOGO = "/chains/bitcoin.svg";

/** LI.FI diamond + Permit2 + Permit2 proxy, identical on all supported EVM chains (li.quest/v1/chains, 2026-12-30). */
export const LIFI_DIAMOND = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
export const LIFI_PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
export const LIFI_PERMIT2_PROXY = "0x8eEd5E28216C0Bc6F817df40Ae6CA11C2294CC1c";
const LIFI_CONTRACTS: LifiContracts = {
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
    key: "base",
    chainId: 8453,
    name: "Base",
    short: "Base",
    nativeSymbol: "ETH",
    nativeName: "Ether",
    nativeDecimals: 18,
    wrappedNative: "0x4200000000000000000000000000000000000006",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_BASE_RPC_URL, [
      "https://mainnet.base.org",
      "https://base.drpc.org",
    ]),
    explorer: "https://basescan.org",
    logo: "/chains/base.svg",
    color: "#0052FF",
    lifi: LIFI_CONTRACTS,
  },
  {
    key: "ethereum",
    chainId: 1,
    name: "Ethereum",
    short: "Ethereum",
    nativeSymbol: "ETH",
    nativeName: "Ether",
    nativeDecimals: 18,
    wrappedNative: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_ETHEREUM_RPC_URL, [
      "https://ethereum-rpc.publicnode.com",
      "https://eth.drpc.org",
    ]),
    explorer: "https://etherscan.io",
    logo: "/chains/ethereum.svg",
    color: "#627EEA",
    lifi: LIFI_CONTRACTS,
  },
  {
    key: "arbitrum",
    chainId: 42161,
    name: "Arbitrum One",
    short: "Arbitrum",
    nativeSymbol: "ETH",
    nativeName: "Ether",
    nativeDecimals: 18,
    wrappedNative: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_ARBITRUM_RPC_URL, [
      "https://arb1.arbitrum.io/rpc",
      "https://arbitrum-one-rpc.publicnode.com",
      "https://arbitrum.drpc.org",
    ]),
    explorer: "https://arbiscan.io",
    logo: "/chains/arbitrum.svg",
    color: "#28A0F0",
    lifi: LIFI_CONTRACTS,
  },
  {
    key: "optimism",
    chainId: 10,
    name: "OP Mainnet",
    short: "Optimism",
    nativeSymbol: "ETH",
    nativeName: "Ether",
    nativeDecimals: 18,
    wrappedNative: "0x4200000000000000000000000000000000000006",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_OPTIMISM_RPC_URL, [
      "https://mainnet.optimism.io",
      "https://optimism-rpc.publicnode.com",
      "https://optimism.drpc.org",
    ]),
    explorer: "https://optimistic.etherscan.io",
    logo: "/chains/optimism.svg",
    color: "#FF0420",
    lifi: LIFI_CONTRACTS,
  },
  {
    key: "polygon",
    chainId: 137,
    name: "Polygon",
    short: "Polygon",
    nativeSymbol: "POL",
    nativeName: "Polygon Ecosystem Token",
    nativeDecimals: 18,
    wrappedNative: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_POLYGON_RPC_URL, [
      "https://polygon-bor-rpc.publicnode.com",
      "https://polygon.drpc.org",
    ]),
    explorer: "https://polygonscan.com",
    logo: "/chains/polygon.svg",
    color: "#8247E5",
    lifi: LIFI_CONTRACTS,
  },
  {
    key: "bsc",
    chainId: 56,
    name: "BNB Smart Chain",
    short: "BNB Chain",
    nativeSymbol: "BNB",
    nativeName: "BNB",
    nativeDecimals: 18,
    wrappedNative: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_BSC_RPC_URL, [
      "https://bsc-dataseed.bnbchain.org",
      "https://bsc-rpc.publicnode.com",
    ]),
    explorer: "https://bscscan.com",
    logo: "/chains/bsc.svg",
    color: "#F0B90B",
    lifi: LIFI_CONTRACTS,
  },
  {
    key: "avalanche",
    chainId: 43114,
    name: "Avalanche C-Chain",
    short: "Avalanche",
    nativeSymbol: "AVAX",
    nativeName: "AVAX",
    nativeDecimals: 18,
    wrappedNative: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7",
    rpcUrls: rpcUrls(process.env.NEXT_PUBLIC_AVALANCHE_RPC_URL, [
      "https://api.avax.network/ext/bc/C/rpc",
      "https://avalanche-c-chain-rpc.publicnode.com",
      "https://avalanche.drpc.org",
    ]),
    explorer: "https://snowtrace.io",
    logo: "/chains/avalanche.svg",
    color: "#E84142",
    lifi: LIFI_CONTRACTS,
  },
];

export const EVM_CHAINS: readonly EvmChain[] = CHAIN_LIST;
/** Base first: it is the marketplace chain and the default network. */
export const EVM_CHAIN_IDS: readonly number[] = CHAIN_LIST.map((chain) => chain.chainId);
export const BASE_CHAIN = CHAIN_LIST[0];

export const CHAIN_LOGOS: Record<ChainKey, string> = {
  base: "/chains/base.svg",
  ethereum: "/chains/ethereum.svg",
  arbitrum: "/chains/arbitrum.svg",
  optimism: "/chains/optimism.svg",
  polygon: "/chains/polygon.svg",
  bsc: "/chains/bsc.svg",
  avalanche: "/chains/avalanche.svg",
  bitcoin: BITCOIN_LOGO,
};

export const CHAIN_NAMES: Record<ChainKey, string> = {
  base: "Base",
  ethereum: "Ethereum",
  arbitrum: "Arbitrum One",
  optimism: "OP Mainnet",
  polygon: "Polygon",
  bsc: "BNB Smart Chain",
  avalanche: "Avalanche C-Chain",
  bitcoin: "Bitcoin",
};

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
    nativeCurrency: {
      name: chain.nativeName,
      symbol: chain.nativeSymbol,
      decimals: chain.nativeDecimals,
    },
    rpcUrls: [...chain.rpcUrls],
    blockExplorerUrls: [chain.explorer],
  };
}

// ---------------------------------------------------------------------------
// Curated, verified tokens per chain (native first). Every address/decimals
// below was read from the verified LI.FI token list on 2026-12-30 for that
// exact chain id; Base entries match lib/tokens.ts. Logos are self-hosted
// where public/tokens already holds the official mark, otherwise the
// verified LI.FI logoURI.
// ---------------------------------------------------------------------------

const L = {
  eth: "/tokens/eth.png",
  usdc: "/tokens/usdc.png",
  usdt: "/tokens/usdt.png",
  dai: "/tokens/dai.png",
  wbtc: "/tokens/wbtc.png",
  link: "/tokens/link.png",
  uni: "/tokens/uni.png",
  aave: "/tokens/aave.png",
  aero: "/tokens/aero.png",
  cbbtc: "/tokens/cbbtc.webp",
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
} as const;

function tokensFor(chainId: number, rows: Array<[string, string, string, number, string]>): CuratedChainToken[] {
  return rows.map(([symbol, name, address, decimals, logo]) => ({
    chainId,
    symbol,
    name,
    address,
    decimals,
    logo,
    verificationStatus: "verified" as const,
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
  return chainTokens(chainId).find((token) => token.address.toLowerCase() === ZERO_ADDRESS.toLowerCase() || token.address === BITCOIN_TOKEN_ADDRESS) ?? null;
}
