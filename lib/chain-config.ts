import type { ChainConfig } from "@plucolabs/pluco-types";
import {
  LEGACY_V1,
  resolveContractsConfig,
  type MarketplaceKind,
  type RawContractsConfig,
} from "./contracts.ts";

export type { ChainConfig };

/**
 * ChainConfig plus the unified-contracts fields resolved by
 * lib/contracts.ts (single source). Unified addresses are undefined until
 * the funded mainnet deploy is configured in public/config.json or env;
 * `marketplaceOffersEnabled` here is the *effective* gate (flag on AND a
 * unified marketplace configured), never a fake enabled state.
 */
export type AppChainConfig = ChainConfig & {
  unifiedMarketplace?: string;
  unifiedMarketplaceDeploymentTx?: string;
  unifiedRegistry?: string;
  unifiedFactory?: string;
  usdcEnabled: boolean;
  /** LI.FI integrator fee gate (public/config.json lifiIntegratorFeeEnabled).
   * False until the portal.li.fi "pluco" integration fee wallet is active;
   * quotes with `fee` fail (1011) before that. See lib/wallet/lifi-fee.ts. */
  lifiIntegratorFeeEnabled: boolean;
  marketplaces: { address: string; kind: MarketplaceKind }[];
};

export const BASE_MAINNET = 8453;

export type Network = {
  name: string;
  short: string;
  currency: string;
  explorer: string;
  rpc: string;
};

export function networkFor(_chainId?: number): Network {
  return {
    name: "Base",
    short: "Base",
    currency: "ETH",
    explorer: "https://basescan.org",
        rpc: process.env.NEXT_PUBLIC_BASE_RPC_URL || "https://mainnet.base.org",
  };
}

function envAddress(value: string | undefined, fallback: string): string {
  return value && /^0x[0-9a-fA-F]{40}$/.test(value) && value.toLowerCase() !== "0x0000000000000000000000000000000000000000" ? value : fallback;
}

const FALLBACK_RAW: RawContractsConfig & Partial<ChainConfig> = {
  // Base mainnet only: an env chainId other than 8453 is ignored, not honored.
  chainId: BASE_MAINNET,
  walletConnectProjectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "399fb0ee03b4e2afa8d1682f56a11788",
  privyAppId: process.env.NEXT_PUBLIC_PRIVY_APP_ID || "",
  originals: envAddress(process.env.NEXT_PUBLIC_VECTOLITH_ART_CONTRACT, "0x1f49c091da217f73493a5b517f490865dbabe15d"),
  originalsDeploymentTx: process.env.NEXT_PUBLIC_VECTOLITH_ORIGINALS_DEPLOYMENT_TX || undefined,
  registry: envAddress(process.env.NEXT_PUBLIC_VECTOLITH_REGISTRY, "0x9218b355bb2e69a0f53e072c697e74e1ad63f9ff"),
  marketplace: envAddress(process.env.NEXT_PUBLIC_VECTOLITH_MARKETPLACE, "0x0bbdc74bd7144a32f29196753fd7727995df8e3c"),
  marketplaceDeploymentTx: process.env.NEXT_PUBLIC_VECTOLITH_MARKETPLACE_DEPLOYMENT_TX || undefined,
  creatorAttestation: envAddress(process.env.NEXT_PUBLIC_VECTOLITH_CREATOR_ATTESTATION, "") || undefined,
  unifiedMarketplace: envAddress(process.env.NEXT_PUBLIC_PLUCO_UNIFIED_MARKETPLACE, "") || undefined,
  unifiedRegistry: envAddress(process.env.NEXT_PUBLIC_PLUCO_UNIFIED_REGISTRY, "") || undefined,
  unifiedFactory: envAddress(process.env.NEXT_PUBLIC_PLUCO_UNIFIED_FACTORY, "") || undefined,
  marketplaceOffersEnabled: process.env.NEXT_PUBLIC_PLUCO_OFFERS_ENABLED === "true",
};

function finalize(raw: RawContractsConfig & Partial<ChainConfig>): AppChainConfig {
  const resolved = resolveContractsConfig(raw);
  const tx = (value: unknown) =>
    typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value) ? value : undefined;
  return {
    chainId: BASE_MAINNET,
    walletConnectProjectId: raw.walletConnectProjectId || FALLBACK_RAW.walletConnectProjectId || "",
    privyAppId: raw.privyAppId || "",
    originals: resolved.originals,
    originalsDeploymentTx: tx(raw.originalsDeploymentTx),
    registry: resolved.registry,
    marketplace: resolved.marketplace,
    legacyMarketplace: resolved.legacyMarketplace ?? undefined,
    legacyMarketplaceDeploymentTx: tx((raw as Record<string, unknown>).legacyMarketplaceDeploymentTx),
    marketplaceDeploymentTx: tx(raw.marketplaceDeploymentTx),
    marketplaceOffersEnabled: resolved.offersEnabled,
    creatorAttestation: resolved.unifiedCreatorAttestation ?? undefined,
    creatorAttestationDeploymentBlock:
      Number.isSafeInteger(raw.creatorAttestationDeploymentBlock) &&
      Number(raw.creatorAttestationDeploymentBlock) >= 0
        ? Number(raw.creatorAttestationDeploymentBlock)
        : undefined,
    storefront: resolved.unifiedStorefront ?? undefined,
    unifiedMarketplace: resolved.unifiedMarketplace ?? undefined,
    unifiedMarketplaceDeploymentTx: tx((raw as Record<string, unknown>).unifiedMarketplaceDeploymentTx),
    unifiedRegistry: resolved.unifiedRegistry ?? undefined,
    unifiedFactory: resolved.unifiedFactory ?? undefined,
    usdcEnabled: resolved.usdcEnabled,
    lifiIntegratorFeeEnabled:
      (raw as Record<string, unknown>).lifiIntegratorFeeEnabled === true ||
      process.env.NEXT_PUBLIC_PLUCO_LIFI_FEE_ENABLED === "true",
    marketplaces: resolved.marketplaces,
  };
}

const FALLBACK: AppChainConfig = finalize({
  ...FALLBACK_RAW,
  marketplace: FALLBACK_RAW.marketplace ?? LEGACY_V1.marketplace,
});

/**
 * Distinguishable sentinel for "config.json could not be loaded":
 * loadChainConfig resolves to this exact fallback object on failure
 * (never a fresh copy), so identity distinguishes a load failure from
 * a real config whose values happen to match the defaults. Callers
 * that must not act on guessed config (the swap quote fee gate) check
 * isChainConfigFallback and block instead of treating the fallback's
 * fee gate as authoritative. Caching behaviour is unchanged.
 */
export const CHAIN_CONFIG_FALLBACK: AppChainConfig = FALLBACK;

export function isChainConfigFallback(config: AppChainConfig): boolean {
  return config === CHAIN_CONFIG_FALLBACK;
}

let cachedSuccess: AppChainConfig | null = null;
let cachedSuccessAt = 0;
let inFlight: Promise<AppChainConfig> | null = null;
let lastFailureAt = 0;
/** Normal callers reuse the fallback briefly; intent/connect retries force. */
export const CHAIN_CONFIG_FAILURE_COOLDOWN_MS = 30_000;
/**
 * Server-side success TTL. A browser tab keeps its config for the page
 * session (below), but a long-lived Worker isolate must not pin the
 * config it first read forever: contract-address / fee-gate changes in
 * public/config.json reach server renders (SEO, sitemap) within a
 * minute, matching the ISR window those renders already use.
 */
export const CHAIN_CONFIG_SERVER_TTL_MS = 60_000;

/** True when a cached success may still be served. Client: session-long. */
export function chainConfigCacheFresh(
  cachedAt: number,
  now: number,
  isServer: boolean
): boolean {
  if (!cachedAt) return false;
  if (!isServer) return true;
  return now - cachedAt < CHAIN_CONFIG_SERVER_TTL_MS;
}

/**
 * Where config.json is fetched from. Browser: same-origin relative
 * path. Server: the deployment's own origin when one is configured
 * (PLUCO_SITE_ORIGIN, e.g. a preview/custom-domain deployment reading
 * ITS config instead of production's), else the canonical production
 * origin. Only https origins are honored (http only for localhost
 * preview), and only the origin part is used -- a configured value
 * can never redirect the fetch to an arbitrary path or host with
 * credentials. This module is shared with the client bundle, so the
 * Workers ASSETS binding is not reachable from here; an origin fetch
 * with the 60s server TTL above is the same-origin route available.
 */
export function chainConfigUrl(basePath: string, isServer: boolean): string {
  if (!isServer) return basePath + "/config.json";
  const configured = process.env.PLUCO_SITE_ORIGIN?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      const localHttp =
        url.protocol === "http:" &&
        (url.hostname === "localhost" || url.hostname === "127.0.0.1");
      if ((url.protocol === "https:" || localHttp) && !url.username && !url.password) {
        return url.origin + basePath + "/config.json";
      }
    } catch {
      // Malformed configured origin: fall through to canonical.
    }
  }
  return "https://pluco.vectolith.workers.dev" + basePath + "/config.json";
}

/**
 * Load public/config.json. A successful load is cached for the page
 * session in the browser and for CHAIN_CONFIG_SERVER_TTL_MS on the
 * server; a FAILURE is never cached forever — it returns the fallback
 * for now and the next call after a short cooldown (or any call with
 * `{ retry: true }`, used on sign-in intent/connect) fetches again, so
 * a transient config outage cannot permanently hide the Privy app id
 * or WalletConnect project id until reload. An expired server cache
 * whose refresh fails keeps serving the last good config (and retries
 * after the failure cooldown) rather than dropping to the fallback.
 */
export function loadChainConfig(options: { retry?: boolean } = {}): Promise<AppChainConfig> {
  const isServer = typeof window === "undefined";
  if (cachedSuccess && chainConfigCacheFresh(cachedSuccessAt, Date.now(), isServer)) {
    return Promise.resolve(cachedSuccess);
  }
  if (inFlight) return inFlight;
  if (!options.retry && lastFailureAt && Date.now() - lastFailureAt < CHAIN_CONFIG_FAILURE_COOLDOWN_MS) {
    return Promise.resolve(cachedSuccess ?? FALLBACK);
  }

  inFlight = (async () => {
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
    const configUrl = chainConfigUrl(basePath, isServer);
    try {
      const res = await fetch(configUrl, { cache: "no-store", signal: AbortSignal.timeout(5_000) });
      if (!res.ok) throw new Error("config.json responded " + res.status);
      const file = (await res.json()) as Partial<ChainConfig> & RawContractsConfig & Record<string, unknown>;
      const config = finalize({
        ...FALLBACK_RAW,
        ...file,
        // Env unified addresses apply only when the file leaves them unset.
        unifiedMarketplace: file.unifiedMarketplace ?? FALLBACK_RAW.unifiedMarketplace,
        unifiedRegistry: file.unifiedRegistry ?? FALLBACK_RAW.unifiedRegistry,
        unifiedFactory: file.unifiedFactory ?? FALLBACK_RAW.unifiedFactory,
        marketplaceOffersEnabled:
          file.marketplaceOffersEnabled === true || FALLBACK_RAW.marketplaceOffersEnabled === true,
        walletConnectProjectId:
          typeof file.walletConnectProjectId === "string" && file.walletConnectProjectId.trim()
            ? file.walletConnectProjectId
            : FALLBACK_RAW.walletConnectProjectId,
        privyAppId:
          typeof file.privyAppId === "string" && file.privyAppId.trim()
            ? file.privyAppId
            : FALLBACK_RAW.privyAppId,
      });
      cachedSuccess = config;
      cachedSuccessAt = Date.now();
      lastFailureAt = 0;
      return config;
    } catch {
      lastFailureAt = Date.now();
      // Stale-but-real beats the compiled-in fallback on refresh failure.
      return cachedSuccess ?? FALLBACK;
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}

export function isAddress(value: string | undefined | null): boolean {
  return Boolean(value && /^0x[0-9a-fA-F]{40}$/.test(value));
}

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/** Valid address and not the zero address (never a real contract). */
export function isNonZeroAddress(value: string | undefined | null): boolean {
  return isAddress(value) && value!.toLowerCase() !== ZERO_ADDRESS;
}

export function short(addr: string): string {
  return addr.slice(0, 6) + "…" + addr.slice(-4);
}

export function formatEth(wei: bigint): string {
  const whole = wei / BigInt(1e18);
  const rest = (wei % BigInt(1e18)).toString().padStart(18, "0").replace(/0+$/, "");
  return rest ? whole.toString() + "." + rest : whole.toString();
}

export function parseEth(value: string): bigint {
  const clean = value.trim();
  if (!/^(?:\d+(?:\.\d{0,18})?|\.\d{1,18})$/.test(clean)) {
    throw new Error("Enter an ETH amount with at most 18 decimal places.");
  }
  const [whole, frac = ""] = clean.split(".");
  const padded = (frac + "0".repeat(18)).slice(0, 18);
  const wei = BigInt((whole || "0") + padded);
  if (wei >= (BigInt(1) << BigInt(256))) throw new Error("ETH amount exceeds the contract limit.");
  return wei;
}

export function isTokenId(value: string): boolean {
  return /^\d+$/.test(value) && BigInt(value) < (BigInt(1) << BigInt(256));
}
