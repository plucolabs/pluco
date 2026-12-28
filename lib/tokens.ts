/**
 * Curated Base token list for trading and portfolio balances.
 *
 * Every address/decimals pair was verified two ways on 2026-12-27:
 * LI.FI's verified token list for chain 8453, and an onchain
 * symbol()/decimals() read on Base mainnet. Do not add a token here
 * without both checks — a wrong address trades a fake token.
 *
 * Icons are the projects' official marks, self-hosted in public/tokens/
 * (sourced from TrustWallet assets / LI.FI logoURI, which republishes the
 * official token logos). No letter placeholders for listed tokens.
 */

export type CuratedToken = {
  symbol: string;
  name: string;
  /** Zero address = native ETH. */
  address: string;
  decimals: number;
  icon: string;
  kind: "native" | "wrapped" | "stablecoin" | "major";
};

export const NATIVE_ETH = "0x0000000000000000000000000000000000000000";

export const CURATED_TOKENS: CuratedToken[] = [
  { symbol: "ETH", name: "Ether", address: NATIVE_ETH, decimals: 18, icon: "/tokens/eth.png", kind: "native" },
  { symbol: "WETH", name: "Wrapped Ether", address: "0x4200000000000000000000000000000000000006", decimals: 18, icon: "/tokens/eth.png", kind: "wrapped" },
  { symbol: "cbETH", name: "Coinbase Wrapped Staked ETH", address: "0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22", decimals: 18, icon: "/tokens/cbeth.png", kind: "wrapped" },
  { symbol: "wstETH", name: "Wrapped liquid staked Ether 2.0", address: "0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452", decimals: 18, icon: "/tokens/wsteth.png", kind: "wrapped" },
  { symbol: "weETH", name: "Wrapped eETH", address: "0x04C0599Ae5A44757c0af6F9eC3b93da8976c150A", decimals: 18, icon: "/tokens/weeth.png", kind: "wrapped" },
  { symbol: "USDC", name: "USD Coin", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6, icon: "/tokens/usdc.png", kind: "stablecoin" },
  { symbol: "USDT", name: "Tether USD", address: "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2", decimals: 6, icon: "/tokens/usdt.png", kind: "stablecoin" },
  { symbol: "DAI", name: "Dai Stablecoin", address: "0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb", decimals: 18, icon: "/tokens/dai.png", kind: "stablecoin" },
  { symbol: "USDbC", name: "USD Base Coin", address: "0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA", decimals: 6, icon: "/tokens/usdbc.png", kind: "stablecoin" },
  { symbol: "EURC", name: "EURC", address: "0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42", decimals: 6, icon: "/tokens/eurc.png", kind: "stablecoin" },
  { symbol: "USDS", name: "USDS Stablecoin", address: "0x820C137fa70C8691f0e44Dc420a5e53c168921Dc", decimals: 18, icon: "/tokens/usds.png", kind: "stablecoin" },
  { symbol: "GHO", name: "Gho Token", address: "0x6Bb7a212910682DCFdbd5BCBb3e28FB4E8da10Ee", decimals: 18, icon: "/tokens/gho.png", kind: "stablecoin" },
  { symbol: "cbBTC", name: "Coinbase Wrapped BTC", address: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", decimals: 8, icon: "/tokens/cbbtc.webp", kind: "major" },
  { symbol: "AERO", name: "Aerodrome Finance", address: "0x940181a94A35A4569E4529A3CDfB74e38FD98631", decimals: 18, icon: "/tokens/aero.png", kind: "major" },
];

export const TOKEN_ICON_BY_ADDRESS: Record<string, string> = Object.fromEntries(
  CURATED_TOKENS.map((token) => [token.address.toLowerCase(), token.icon])
);

export const TOKEN_ICON_BY_SYMBOL: Record<string, string> = Object.fromEntries(
  CURATED_TOKENS.map((token) => [token.symbol.toLowerCase(), token.icon])
);
