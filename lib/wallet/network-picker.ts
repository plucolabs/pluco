/**
 * Token-first network selection for Send / Receive.
 *
 * A token only exists on some networks (BTC only on Bitcoin, AERO
 * only on Base, …), so the network picker must offer ONLY the
 * networks where the selected token is available — never every
 * network for any token. Availability comes from the curated,
 * verified per-chain token lists.
 */

import {
  BITCOIN_CHAIN_ID,
  DEFAULT_EVM_CHAIN_ID,
  CHAIN_TOKENS,
  EVM_CHAINS,
  chainKeyForId,
  chainNameForId,
  type ChainKey,
} from "../chains.ts";

export type NetworkOption = {
  chainId: number;
  name: string;
  chainKey: ChainKey;
};

export type ReceiveTokenOption = {
  symbol: string;
  name: string;
  logo: string;
  /** Networks where this token is available, Ethereum first, Bitcoin last. */
  networks: NetworkOption[];
};

function sortNetworks(networks: NetworkOption[]): NetworkOption[] {
  const rank = (id: number) => id === DEFAULT_EVM_CHAIN_ID ? 0 : id === 8453 ? 1 : id === BITCOIN_CHAIN_ID ? 99 : 2;
  return [...networks].sort((a, b) => rank(a.chainId) - rank(b.chainId));
}

function networkOption(chainId: number): NetworkOption | null {
  const chainKey = chainKeyForId(chainId);
  if (!chainKey) return null;
  return { chainId, name: chainNameForId(chainId), chainKey };
}

/** Every receivable token with only its available networks. */
export function receiveTokenOptions(): ReceiveTokenOption[] {
  const bySymbol = new Map<string, ReceiveTokenOption>();
  const chainIds = [...EVM_CHAINS.map((chain) => chain.chainId), BITCOIN_CHAIN_ID];
  for (const chainId of chainIds) {
    const network = networkOption(chainId);
    if (!network) continue;
    for (const token of CHAIN_TOKENS[chainId] ?? []) {
      const existing = bySymbol.get(token.symbol);
      if (existing) {
        if (!existing.networks.some((n) => n.chainId === chainId)) {
          existing.networks.push(network);
        }
      } else {
        bySymbol.set(token.symbol, {
          symbol: token.symbol,
          name: token.name,
          logo: token.logo,
          networks: [network],
        });
      }
    }
  }
  for (const token of bySymbol.values()) token.networks = sortNetworks(token.networks);
  return [...bySymbol.values()].sort((a, b) =>
    a.symbol === "ETH" ? -1 : b.symbol === "ETH" ? 1 : a.symbol.localeCompare(b.symbol));
}

/** Networks where a token symbol is available (curated lists). */
export function networksForToken(symbol: string): NetworkOption[] {
  return receiveTokenOptions().find((token) => token.symbol === symbol)?.networks ?? [];
}

/**
 * Networks a held send asset can actually be sent on: only chains
 * where the user holds that symbol. A token held on Base alone must
 * not offer Ethereum, etc.
 */
export function sendNetworksForSymbol(
  assets: readonly { symbol: string; chainId: number }[],
  symbol: string,
): NetworkOption[] {
  const seen = new Set<number>();
  const networks: NetworkOption[] = [];
  for (const asset of assets) {
    if (asset.symbol !== symbol || seen.has(asset.chainId)) continue;
    const network = networkOption(asset.chainId);
    if (!network) continue;
    seen.add(asset.chainId);
    networks.push(network);
  }
  return sortNetworks(networks);
}
