"use client";

/**
 * Direct wallet-app SDK connectors (no aggregator modal):
 * - Coinbase Wallet via @coinbase/wallet-sdk
 * - MetaMask via @metamask/connect-evm (the maintained successor to the
 *   deprecated @metamask/sdk)
 * - Every other wallet app via the WalletConnect protocol provider
 *   (@walletconnect/universal-provider) with pluco's own QR / deeplink modal
 *   (the ethereum-provider QR modal is aggregator code, so it is not used).
 *
 * Each connector is dynamically imported on click/restore only and adapts its
 * SDK provider to the app's InjectedProvider EIP-1193 interface, so all
 * downstream ethers flows work unchanged.
 */

import {
  accountList,
  adaptProvider,
  BASE_CHAIN_ID,
  connectInjected,
  readChainId,
  type InjectedProvider,
  type RawSdkProvider,
} from "./injected-wallet";

export { adaptProvider };

export type WalletAppId = "coinbase" | "metamask" | "walletconnect";

export type WalletAppSession = {
  id: WalletAppId;
  name: string;
  rdns: string;
  address: string;
  chainId: number;
  provider: InjectedProvider;
  disconnect: () => Promise<void>;
};

const APP_NAME = "PLUCO";

function appLogoUrl(): string {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
  return window.location.origin + basePath + "/brand/pluco-wordmark-white.png";
}

function baseRpcUrl(): string {
  return process.env.NEXT_PUBLIC_BASE_RPC_URL || "https://mainnet.base.org";
}

async function sessionFrom(
  id: WalletAppId,
  name: string,
  rdns: string,
  provider: InjectedProvider,
  disconnect: () => Promise<void>,
  known?: { address: string; chainId: number },
): Promise<WalletAppSession> {
  const address = known?.address ?? accountList(await provider.request({ method: "eth_accounts" }))[0];
  if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new Error(name + " did not provide an account.");
  }
  const chainId = known?.chainId ?? await readChainId(provider);
  return { id, name, rdns, address, chainId, provider, disconnect };
}

// --- Coinbase Wallet -------------------------------------------------------

let coinbaseProvider: InjectedProvider | null = null;
let coinbaseDisconnect: (() => Promise<void>) | null = null;

async function getCoinbaseProvider(): Promise<InjectedProvider> {
  if (!coinbaseProvider) {
    const { createCoinbaseWalletSDK } = await import("@coinbase/wallet-sdk");
    const sdk = createCoinbaseWalletSDK({
      appName: APP_NAME,
      appLogoUrl: appLogoUrl(),
      appChainIds: [BASE_CHAIN_ID],
      preference: { options: "all" },
    });
    const raw = sdk.getProvider();
    coinbaseProvider = adaptProvider(raw as RawSdkProvider);
    coinbaseDisconnect = async () => {
      await raw.disconnect();
      coinbaseProvider = null;
      coinbaseDisconnect = null;
    };
  }
  return coinbaseProvider;
}

export async function connectCoinbase(restore = false): Promise<WalletAppSession | null> {
  const provider = await getCoinbaseProvider();
  const session = await connectInjected(provider, restore);
  if (!session) return null;
  return sessionFrom("coinbase", "Coinbase Wallet", "coinbase", provider,
    () => coinbaseDisconnect?.() ?? Promise.resolve(),
    { address: session.account, chainId: session.chainId });
}

// --- MetaMask --------------------------------------------------------------

type MetaMaskClient = Awaited<ReturnType<typeof import("@metamask/connect-evm").createEVMClient>>;
let metamaskClient: MetaMaskClient | null = null;
let metamaskClientPromise: Promise<MetaMaskClient> | null = null;

async function getMetaMaskClient(): Promise<MetaMaskClient> {
  if (metamaskClient) return metamaskClient;
  metamaskClientPromise ??= (async () => {
    const { createEVMClient } = await import("@metamask/connect-evm");
    const client = await createEVMClient({
      dapp: { name: APP_NAME, url: window.location.origin, iconUrl: appLogoUrl() },
      api: {
        supportedNetworks: {
          "0x2105": baseRpcUrl(),
          "0x1": "https://ethereum-rpc.publicnode.com",
        },
      },
      analytics: { enabled: false },
    });
    metamaskClient = client;
    return client;
  })();
  try {
    return await metamaskClientPromise;
  } catch (error) {
    metamaskClientPromise = null;
    throw error;
  }
}

export async function connectMetaMask(restore = false): Promise<WalletAppSession | null> {
  const client = await getMetaMaskClient();
  const provider = adaptProvider(client.getProvider() as RawSdkProvider);
  const disconnect = async () => { await client.disconnect(); };
  if (restore) {
    // Session recovery happens inside createEVMClient; never prompt on restore.
    const address = client.selectedAccount ?? client.accounts[0];
    if (!address || client.status !== "connected") return null;
    return sessionFrom("metamask", "MetaMask", "metamask", provider, disconnect,
      { address, chainId: client.selectedChainId ? Number(BigInt(client.selectedChainId)) : await readChainId(provider) });
  }
  const { accounts, chainId } = await client.connect({ chainIds: ["0x2105"] });
  const address = accountList(accounts)[0];
  if (!address) throw new Error("MetaMask did not provide an account.");
  return sessionFrom("metamask", "MetaMask", "metamask", provider, disconnect,
    { address, chainId: Number(BigInt(chainId)) });
}

// --- WalletConnect (all other wallet apps) ---------------------------------

type WalletConnectProvider = Awaited<ReturnType<typeof import("@walletconnect/universal-provider").UniversalProvider.init>>;
let walletConnectProvider: WalletConnectProvider | null = null;
let walletConnectPromise: Promise<WalletConnectProvider> | null = null;

async function getWalletConnectProvider(projectId: string): Promise<WalletConnectProvider> {
  if (!projectId) throw new Error("WalletConnect is not configured.");
  if (walletConnectProvider) return walletConnectProvider;
  walletConnectPromise ??= (async () => {
    const { UniversalProvider } = await import("@walletconnect/universal-provider");
    const provider = await UniversalProvider.init({
      projectId,
      metadata: {
        name: APP_NAME,
        description: "Discover, collect and trade digital art on Base.",
        url: window.location.origin,
        icons: [appLogoUrl()],
      },
    });
    walletConnectProvider = provider;
    return provider;
  })();
  try {
    return await walletConnectPromise;
  } catch (error) {
    walletConnectPromise = null;
    throw error;
  }
}

function walletConnectAccounts(raw: WalletConnectProvider): string[] {
  const accounts = raw.session?.namespaces?.eip155?.accounts ?? [];
  return accounts.map((account) => account.split(":").pop() ?? "").filter(Boolean);
}

export type DisplayUriHandler = (uri: string, abort: () => void) => void;

export async function connectWalletConnect(
  projectId: string,
  restore = false,
  onDisplayUri?: DisplayUriHandler,
): Promise<WalletAppSession | null> {
  const raw = await getWalletConnectProvider(projectId);
  const provider = adaptProvider(raw as RawSdkProvider);
  const disconnect = async () => {
    try {
      await raw.disconnect();
    } finally {
      // A disconnected WalletConnect provider cannot be reused for a new pairing.
      if (walletConnectProvider === raw) {
        walletConnectProvider = null;
        walletConnectPromise = null;
      }
    }
  };
  if (restore) {
    if (!raw.session || !walletConnectAccounts(raw).length) return null;
    raw.setDefaultChain("eip155:" + BASE_CHAIN_ID, baseRpcUrl());
    return sessionFrom("walletconnect", "WalletConnect", "walletconnect", provider, disconnect,
      { address: walletConnectAccounts(raw)[0], chainId: await readChainId(provider).catch(() => BASE_CHAIN_ID) });
  }
  if (!raw.session || !walletConnectAccounts(raw).length) {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const onUri = (uri: string) => {
        onDisplayUri?.(uri, () => {
          if (settled) return;
          settled = true;
          raw.abortPairingAttempt();
          reject(Object.assign(new Error("Wallet connection cancelled."), { code: 4001 }));
        });
      };
      raw.on("display_uri", onUri);
      raw.connect({
        optionalNamespaces: {
          eip155: {
            chains: ["eip155:" + BASE_CHAIN_ID, "eip155:1"],
            methods: [
              "eth_sendTransaction", "eth_signTransaction", "eth_sign",
              "personal_sign", "eth_signTypedData", "eth_signTypedData_v4",
              "wallet_switchEthereumChain", "wallet_addEthereumChain",
            ],
            events: ["chainChanged", "accountsChanged"],
            rpcMap: { ["eip155:" + BASE_CHAIN_ID]: baseRpcUrl() },
          },
        },
      }).then(() => {
        raw.removeListener("display_uri", onUri);
        if (!settled) { settled = true; resolve(); }
      }).catch((error: unknown) => {
        raw.removeListener("display_uri", onUri);
        if (!settled) { settled = true; reject(error); }
      });
    });
  }
  raw.setDefaultChain("eip155:" + BASE_CHAIN_ID, baseRpcUrl());
  const address = accountList(walletConnectAccounts(raw))[0];
  if (!address) throw new Error("WalletConnect did not provide an account.");
  return sessionFrom("walletconnect", "WalletConnect", "walletconnect", provider, disconnect,
    { address, chainId: await readChainId(provider).catch(() => BASE_CHAIN_ID) });
}

export async function connectWalletApp(
  id: WalletAppId,
  walletConnectProjectId: string,
  restore = false,
  onDisplayUri?: DisplayUriHandler,
): Promise<WalletAppSession | null> {
  if (id === "coinbase") return connectCoinbase(restore);
  if (id === "metamask") return connectMetaMask(restore);
  return connectWalletConnect(walletConnectProjectId, restore, onDisplayUri);
}
