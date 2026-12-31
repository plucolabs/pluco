/**
 * User-imported custom tokens for the account wallet, stored locally
 * per account (one account's imports never show under another). A
 * custom token is chain-aware: the same contract address on two chains
 * is two different tokens. Imports are validated onchain before they
 * are saved (see the wallet page); this module only owns the stored
 * shape, parsing and bounds. Custom tokens are always unverified: no
 * remote logo is ever shown for them.
 */

import { isSupportedEvmChainId } from "../chains.ts";
import {
  MAX_TOKEN_NAME_LENGTH,
  MAX_TOKEN_SYMBOL_LENGTH,
  sanitizeTokenText,
} from "./trader-safety.ts";

export type CustomToken = {
  chainId: number;
  address: string;
  symbol: string;
  name: string;
  decimals: number;
};

export const MAX_CUSTOM_TOKENS = 50;
const KEY_PREFIX = "pluco.custom-tokens.v1.";

export function customTokenKey(chainId: number, address: string): string {
  return chainId + ":" + address.toLowerCase();
}

function storageKey(account: string): string | null {
  const normalized = account.trim().toLowerCase();
  return /^0x[a-f0-9]{40}$/.test(normalized) ? KEY_PREFIX + normalized : null;
}

export function parseCustomTokens(json: unknown): CustomToken[] {
  if (!Array.isArray(json)) return [];
  const seen = new Set<string>();
  const out: CustomToken[] = [];
  for (const raw of json) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const chainId = row.chainId;
    const address = row.address;
    const symbol = row.symbol;
    const name = row.name;
    const decimals = row.decimals;
    if (typeof chainId !== "number" || !isSupportedEvmChainId(chainId)) continue;
    if (typeof address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(address)) continue;
    if (address.toLowerCase() === "0x0000000000000000000000000000000000000000") continue;
    if (typeof symbol !== "string" || !symbol.trim() || symbol.length > 32) continue;
    if (typeof decimals !== "number" || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) continue;
    // Stored symbol/name came from a token contract: sanitize on every
    // read so control/bidi spoofing never reaches a confirmation surface.
    const cleanSymbol = sanitizeTokenText(symbol, MAX_TOKEN_SYMBOL_LENGTH);
    if (!cleanSymbol) continue;
    const cleanName = sanitizeTokenText(name, MAX_TOKEN_NAME_LENGTH);
    const key = customTokenKey(chainId, address);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      chainId,
      address,
      symbol: cleanSymbol,
      name: cleanName || cleanSymbol,
      decimals,
    });
    if (out.length >= MAX_CUSTOM_TOKENS) break;
  }
  return out;
}

export function loadCustomTokens(account: string): CustomToken[] {
  const key = storageKey(account);
  if (!key) return [];
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? parseCustomTokens(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function saveCustomTokens(account: string, tokens: CustomToken[]): CustomToken[] {
  const parsed = parseCustomTokens(tokens);
  const key = storageKey(account);
  if (key) {
    try {
      window.localStorage.setItem(key, JSON.stringify(parsed));
    } catch {
      // Storage unavailable: the import still shows for this session.
    }
  }
  return parsed;
}

/** Add one validated token; returns the new list, or null at the cap. */
export function addCustomToken(list: CustomToken[], token: CustomToken): CustomToken[] | null {
  const key = customTokenKey(token.chainId, token.address);
  if (list.some((row) => customTokenKey(row.chainId, row.address) === key)) return list;
  if (list.length >= MAX_CUSTOM_TOKENS) return null;
  return parseCustomTokens([...list, token]);
}

export function removeCustomToken(list: CustomToken[], chainId: number, address: string): CustomToken[] {
  const key = customTokenKey(chainId, address);
  return list.filter((row) => customTokenKey(row.chainId, row.address) !== key);
}
