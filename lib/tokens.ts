/**
 * Curated Base token list for trading and portfolio balances.
 *
 * Every address/decimals pair was verified two ways on 2026-12-27 (majors added same day):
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
  { symbol: "ETH", name: "Ether", address: NATIVE_ETH, decimals: 18, icon: "/tokens/eth.webp", kind: "native" },
  { symbol: "WETH", name: "Wrapped Ether", address: "0x4200000000000000000000000000000000000006", decimals: 18, icon: "/tokens/eth.webp", kind: "wrapped" },
  { symbol: "cbETH", name: "Coinbase Wrapped Staked ETH", address: "0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22", decimals: 18, icon: "/tokens/cbeth.webp", kind: "wrapped" },
  { symbol: "wstETH", name: "Wrapped liquid staked Ether 2.0", address: "0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452", decimals: 18, icon: "/tokens/wsteth.webp", kind: "wrapped" },
  { symbol: "weETH", name: "Wrapped eETH", address: "0x04C0599Ae5A44757c0af6F9eC3b93da8976c150A", decimals: 18, icon: "/tokens/weeth.webp", kind: "wrapped" },
  { symbol: "USDC", name: "USD Coin", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6, icon: "/tokens/usdc.webp", kind: "stablecoin" },
  { symbol: "USDT", name: "Tether USD", address: "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2", decimals: 6, icon: "/tokens/usdt.webp", kind: "stablecoin" },
  { symbol: "DAI", name: "Dai Stablecoin", address: "0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb", decimals: 18, icon: "/tokens/dai.webp", kind: "stablecoin" },
  { symbol: "USDbC", name: "USD Base Coin", address: "0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA", decimals: 6, icon: "/tokens/usdbc.webp", kind: "stablecoin" },
  { symbol: "EURC", name: "EURC", address: "0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42", decimals: 6, icon: "/tokens/eurc.webp", kind: "stablecoin" },
  { symbol: "USDS", name: "USDS Stablecoin", address: "0x820C137fa70C8691f0e44Dc420a5e53c168921Dc", decimals: 18, icon: "/tokens/usds.webp", kind: "stablecoin" },
  { symbol: "GHO", name: "Gho Token", address: "0x6Bb7a212910682DCFdbd5BCBb3e28FB4E8da10Ee", decimals: 18, icon: "/tokens/gho.webp", kind: "stablecoin" },
  { symbol: "cbBTC", name: "Coinbase Wrapped BTC", address: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", decimals: 8, icon: "/tokens/cbbtc.webp", kind: "major" },
  { symbol: "AERO", name: "Aerodrome Finance", address: "0x940181a94A35A4569E4529A3CDfB74e38FD98631", decimals: 18, icon: "/tokens/aero.webp", kind: "major" },
  { symbol: "VIRTUAL", name: "Virtuals Protocol", address: "0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b", decimals: 18, icon: "/tokens/virtual.webp", kind: "major" },
  { symbol: "DEGEN", name: "Degen", address: "0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed", decimals: 18, icon: "/tokens/degen.webp", kind: "major" },
  { symbol: "BRETT", name: "Brett", address: "0x532f27101965dd16442E59d40670FaF5eBB142E4", decimals: 18, icon: "/tokens/brett.webp", kind: "major" },
  { symbol: "MORPHO", name: "Morpho", address: "0xBAa5CC21fd487B8Fcc2F632f3F4E8D37262a0842", decimals: 18, icon: "/tokens/morpho.webp", kind: "major" },
  { symbol: "AAVE", name: "Aave", address: "0x63706e401c06ac8513145b7687A14804d17f814b", decimals: 18, icon: "/tokens/aave.webp", kind: "major" },
  { symbol: "LINK", name: "ChainLink Token", address: "0x88Fb150BDc53A65fe94Dea0c9BA0a6dAf8C6e196", decimals: 18, icon: "/tokens/link.webp", kind: "major" },
  { symbol: "UNI", name: "Uniswap", address: "0xc3De830EA07524a0761646a6a4e4be0e114a3C83", decimals: 18, icon: "/tokens/uni.webp", kind: "major" },
  { symbol: "COMP", name: "Compound", address: "0x9e1028F5F1D5eDE59748FFceE5532509976840E0", decimals: 18, icon: "/tokens/comp.webp", kind: "major" },
  { symbol: "CRV", name: "Curve DAO", address: "0x8Ee73c484A26e0A5df2Ee2a4960B789967dd0415", decimals: 18, icon: "/tokens/crv.webp", kind: "major" },
  { symbol: "ENA", name: "ENA", address: "0x58538e6A46E07434d7E7375Bc268D3cb839C0133", decimals: 18, icon: "/tokens/ena.webp", kind: "major" },
  { symbol: "PENDLE", name: "Pendle", address: "0xA99F6e6785Da0F5d6fB42495Fe424BCE029Eeb3E", decimals: 18, icon: "/tokens/pendle.webp", kind: "major" },
  { symbol: "WELL", name: "Moonwell", address: "0xA88594D404727625A9437C3f886C7643872296AE", decimals: 18, icon: "/tokens/well.webp", kind: "major" },
  { symbol: "SEAM", name: "Seamless", address: "0x1C7a460413dD4e964f96D8dFC56E7223cE88CD85", decimals: 18, icon: "/tokens/seam.webp", kind: "major" },
  { symbol: "WBTC", name: "Wrapped BTC", address: "0x0555E30da8f98308EdB960aa94C0Db47230d2B9c", decimals: 8, icon: "/tokens/wbtc.webp", kind: "major" },
  { symbol: "SOL", name: "Base Bridged SOL (Base)", address: "0x311935Cd80B76769bF2ecC9D8Ab7635b2139cf82", decimals: 9, icon: "/tokens/sol.webp", kind: "major" },
  { symbol: "INJ", name: "Injective", address: "0xB783f2D2e031a7C4aA48AedaC4c58bE85BfA04d3", decimals: 18, icon: "/tokens/inj.webp", kind: "major" },
  { symbol: "ICP", name: "Internet Computer", address: "0x00f3C42833C3170159af4E92dbb451Fb3F708917", decimals: 8, icon: "/tokens/icp.webp", kind: "major" },
  { symbol: "CHZ", name: "Chiliz", address: "0x70c8392DE9b39a1E48d12A70Af6FF4Be25D6D0A2", decimals: 18, icon: "/tokens/chz.webp", kind: "major" },
  { symbol: "CAKE", name: "PancakeSwap", address: "0x3055913c90Fcc1A6CE9a358911721eEb942013A1", decimals: 18, icon: "/tokens/cake.webp", kind: "major" },
  { symbol: "CLANKER", name: "tokenbot", address: "0x1bc0c42215582d5A085795f4baDbaC3ff36d1Bcb", decimals: 18, icon: "/tokens/clanker.webp", kind: "major" },
  { symbol: "ZORA", name: "Zora", address: "0x1111111111166b7FE7bd91427724B487980aFc69", decimals: 18, icon: "/tokens/zora.webp", kind: "major" },
  { symbol: "KAITO", name: "Kaito", address: "0x98d0baa52b2D063E780DE12F615f963Fe8537553", decimals: 18, icon: "/tokens/kaito.webp", kind: "major" },
  { symbol: "KEYCAT", name: "Keyboard Cat (Base)", address: "0x9a26F5433671751C3276a065f57e5a02D2817973", decimals: 18, icon: "/tokens/keycat.webp", kind: "major" },
  { symbol: "HIGHER", name: "higher", address: "0x0578d8A44db98B23BF096A382e016e29a5Ce0ffe", decimals: 18, icon: "/tokens/higher.webp", kind: "major" },
  { symbol: "AIXBT", name: "aixbt by Virtuals", address: "0x4F9Fd6Be4a90f2620860d680c0d4d5Fb53d1A825", decimals: 18, icon: "/tokens/aixbt.webp", kind: "major" },
  { symbol: "VVV", name: "Venice Token", address: "0xacfE6019Ed1A7Dc6f7B508C02d1b04ec88cC21bf", decimals: 18, icon: "/tokens/vvv.webp", kind: "major" },
  { symbol: "FAI", name: "Freysa AI", address: "0xb33Ff54b9F7242EF1593d2C9Bcd8f9df46c77935", decimals: 18, icon: "/tokens/fai.webp", kind: "major" },
  { symbol: "LUNA", name: "Luna by Virtuals", address: "0x55cD6469F597452B5A7536e2CD98fDE4c1247ee4", decimals: 18, icon: "/tokens/luna.webp", kind: "major" },
  { symbol: "cbXRP", name: "Coinbase Wrapped XRP", address: "0xcb585250f852C6c6bf90434AB21A00f02833a4af", decimals: 6, icon: "/tokens/cbxrp.webp", kind: "major" },
  { symbol: "cbADA", name: "Coinbase Wrapped ADA", address: "0xcbADA732173e39521CDBE8bf59a6Dc85A9fc7b8c", decimals: 6, icon: "/tokens/cbada.webp", kind: "major" },
  { symbol: "cbLTC", name: "Coinbase Wrapped LTC", address: "0xcb17C9Db87B595717C857a08468793f5bAb6445F", decimals: 8, icon: "/tokens/cbltc.webp", kind: "major" },
  { symbol: "W", name: "Wormhole Token", address: "0xB0fFa8000886e57F86dd5264b9582b2Ad87b2b91", decimals: 18, icon: "/tokens/w.webp", kind: "major" },
  { symbol: "sUSDe", name: "sUSDe", address: "0x211Cc4DD073734dA055fbF44a2b4667d5E5fE5d2", decimals: 18, icon: "/tokens/susde.webp", kind: "stablecoin" },
  { symbol: "USDe", name: "USDe", address: "0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34", decimals: 18, icon: "/tokens/usde.webp", kind: "stablecoin" },
  { symbol: "LUSD", name: "Liquity USD", address: "0x368181499736d0c0CC614DBB145E2EC1AC86b8c6", decimals: 18, icon: "/tokens/lusd.webp", kind: "stablecoin" },
  { symbol: "BOLD", name: "BOLD Stablecoin", address: "0x03569CC076654F82679C4BA2124D64774781B01D", decimals: 18, icon: "/tokens/bold.webp", kind: "stablecoin" },
];

export const TOKEN_ICON_BY_ADDRESS: Record<string, string> = Object.fromEntries(
  CURATED_TOKENS.map((token) => [token.address.toLowerCase(), token.icon])
);

export const TOKEN_ICON_BY_SYMBOL: Record<string, string> = Object.fromEntries(
  CURATED_TOKENS.map((token) => [token.symbol.toLowerCase(), token.icon])
);

/** Data-page slug for a curated token, e.g. /trade/virtual/ */
export function tokenSlug(token: CuratedToken): string {
  return token.symbol.toLowerCase();
}
export function tokenBySlug(slug: string): CuratedToken | undefined {
  return CURATED_TOKENS.find((t) => tokenSlug(t) === slug.toLowerCase());
}
export function tokenPagePath(token: CuratedToken): string {
  return "/trade/" + tokenSlug(token) + "/";
}
