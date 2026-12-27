"use client";

/**
 * Creator Studio, OpenSea-Studio-style: every collection this wallet
 * registered, with live stats (items, floor, listed, recent sales/volume),
 * create-item entry points, and per-collection settings — profile
 * (logo/banner/description/links via registry metadataURI), registry
 * visibility, primary sale state and EIP-2981 royalty.
 *
 * All writes are wallet transactions against the existing contracts;
 * unsupported calls fail honestly in the notice area.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { BrowserProvider, Contract, formatEther, JsonRpcProvider } from "ethers";
import { ArrowDownToLine, ArrowUpRight, Eye, EyeOff, Images, Loader2, Pause, Play, Plus, RefreshCw, Save, Settings2 } from "lucide-react";
import { useWallet } from "@/components/account/wallet-provider";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { BASE_MAINNET, isAddress, loadChainConfig } from "@/lib/chain-config";
import { BASE_RPC_URL } from "@/lib/rpc";
import { shortAddress } from "@/lib/onchain";
import { readCollectionMetadata, type CollectionMetadata } from "@/lib/collection-metadata";
import { useCatalog } from "@/lib/market/use-catalog";
import { useActivityStats, statsFor } from "@/lib/market/use-activity-stats";
import { compact, formatEth } from "@/lib/market/format";
import { EthIcon } from "@/components/ui/eth-icon";
import {
  CollectionProfileFields,
  EMPTY_PROFILE_FORM,
  publishCollectionProfile,
  type CollectionProfileForm,
} from "@/components/creator/collection-profile-fields";
import { cn } from "@/lib/cn";

type StudioCollection = {
  address: string;
  name: string;
  symbol: string;
  category: string;
  metadataURI: string;
  active: boolean;
  owner: string;
  minted: number | null;
  supply: number | null;
  price: string | null;
  saleOpen: boolean | null;
  royaltyPercent: number | null;
  meta: CollectionMetadata | null;
};

const REGISTRY_ABI = [
  "function collectionsByArtist(address artist) view returns(address[])",
  "function get(address collection) view returns((address collection, address artist, string name, string category, string metadataURI, uint64 registeredAt, bool active))",
  "function setMetadataURI(address collection, string metadataURI)",
  "function setActive(address collection, bool active)",
];
const COLLECTION_READ = [
  "function owner() view returns(address)",
  "function name() view returns(string)",
  "function symbol() view returns(string)",
  "function totalMinted() view returns(uint256)",
  "function totalSupply() view returns(uint256)",
  "function maxSupply() view returns(uint256)",
  "function MAX_SUPPLY() view returns(uint256)",
  "function mintPrice() view returns(uint256)",
  "function saleOpen() view returns(bool)",
  "function royaltyInfo(uint256 tokenId, uint256 salePrice) view returns(address receiver, uint256 amount)",
];
const COLLECTION_WRITE = [
  "function setSaleOpen(bool open)",
  "function setDefaultRoyalty(address receiver, uint96 feeNumerator)",
];
const MARKET_READ = ["function credits(address account) view returns(uint256)", "function withdraw()"];

function errorMessage(error: unknown, fallback: string): string {
  const code = (error as { code?: number }).code;
  if (code === 4001) return "Transaction cancelled in wallet.";
  return error instanceof Error ? error.message : fallback;
}

export function CreatorStudio() {
  const { account, provider, switchChain, onBase } = useWallet();
  const { catalog, error: catalogError } = useCatalog();
  const activityStats = useActivityStats();
  const [collections, setCollections] = useState<StudioCollection[]>([]);
  const [credit, setCredit] = useState("0");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [txHash, setTxHash] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [profileForm, setProfileForm] = useState<CollectionProfileForm>(EMPTY_PROFILE_FORM);
  const [royaltyInput, setRoyaltyInput] = useState("");
  const [royaltyReceiver, setRoyaltyReceiver] = useState("");

  const refreshGeneration = useRef(0);
  const refresh = useCallback(async (preserveNotice = false) => {
    const generation = ++refreshGeneration.current;
    if (!account) {
      setCollections([]);
      setCredit("0");
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const config = await loadChainConfig();
      if (config.chainId !== BASE_MAINNET || !config.registry || !config.marketplace) {
        throw new Error("PLUCO's Base registry or marketplace is not configured.");
      }
      const read = new JsonRpcProvider(BASE_RPC_URL, BASE_MAINNET, { staticNetwork: true });
      const registry = new Contract(config.registry, REGISTRY_ABI, read);
      const addresses = (await registry.collectionsByArtist(account)) as string[];
      const rows = await Promise.all(
        addresses.map(async (address) => {
          const collection = new Contract(address, COLLECTION_READ, read);
          const [registered, owner, name, symbol, minted, supply, price, sale, royalty] = await Promise.all([
            registry.get(address).catch(() => null),
            collection.owner().catch(() => ""),
            collection.name().catch(() => "Unknown collection"),
            collection.symbol().catch(() => ""),
            collection.totalMinted().catch(() => collection.totalSupply().catch(() => null)),
            collection.maxSupply().catch(() => collection.MAX_SUPPLY().catch(() => null)),
            collection.mintPrice().catch(() => null),
            collection.saleOpen().catch(() => null),
            collection.royaltyInfo(0, BigInt(10_000)).catch(() => null),
          ]);
          const metadataURI = registered ? String(registered[4] ?? "") : "";
          const meta = metadataURI ? await readCollectionMetadata(metadataURI) : null;
          return {
            address,
            name: meta?.name || String(name),
            symbol: String(symbol),
            category: registered ? String(registered[3] ?? "") : "",
            metadataURI,
            active: registered ? Boolean(registered[6]) : true,
            owner: String(owner),
            minted: minted === null ? null : Number(minted),
            supply: supply === null ? null : Number(supply),
            price: price === null ? null : formatEther(price as bigint),
            saleOpen: sale === null ? null : Boolean(sale),
            royaltyPercent: royalty ? Number((royalty as [string, bigint])[1]) / 100 : null,
            meta,
          } satisfies StudioCollection;
        })
      );
      const market = new Contract(config.marketplace, MARKET_READ, read);
      const balance = await market.credits(account).catch(() => BigInt(0));
      if (generation !== refreshGeneration.current) return;
      setCollections(rows);
      setCredit(formatEther(balance as bigint));
    } catch (error) {
      if (generation !== refreshGeneration.current) return;
      // A background refresh after a confirmed transaction must not replace
      // the success message with a read error.
      if (!preserveNotice) setNotice(errorMessage(error, "Could not load your creator studio."));
    } finally {
      if (generation === refreshGeneration.current) setLoading(false);
    }
  }, [account]);

  useEffect(() => {
    queueMicrotask(() => void refresh());
  }, [refresh]);

  const totals = useMemo(() => {
    let items = 0;
    let listed = 0;
    let sales = 0;
    let volume = 0;
    for (const row of collections) {
      items += row.minted ?? 0;
      const summary = catalog?.collections.find((entry) => entry.key === row.address.toLowerCase());
      listed += summary?.listedCount ?? 0;
      const stats = statsFor(activityStats, row.address);
      sales += stats?.sales ?? 0;
      volume += stats?.volumeEth ?? 0;
    }
    return { items, listed, sales, volume };
  }, [collections, catalog, activityStats]);

  async function signerContract(address: string, abi: string[]) {
    if (!provider || !account) throw new Error("Connect the wallet that owns this collection.");
    await switchChain(BASE_MAINNET);
    const wallet = new BrowserProvider(provider as never);
    const signer = await wallet.getSigner();
    if ((await signer.getAddress()).toLowerCase() !== account.toLowerCase()) {
      throw new Error("The wallet account changed. Reconnect the wallet that owns this collection.");
    }
    return new Contract(address, abi, signer);
  }

  async function runTx(label: string, action: () => Promise<{ hash: string; wait: () => Promise<{ status: number } | null> }>, done: string) {
    setBusy(label);
    setNotice("");
    setTxHash("");
    try {
      const tx = await action();
      setTxHash(tx.hash);
      setNotice("Transaction submitted. Waiting for Base confirmation…");
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) throw new Error("Transaction did not confirm.");
      setNotice(done);
      await refresh(true);
    } catch (error) {
      setNotice(errorMessage(error, "Transaction failed."));
    } finally {
      setBusy("");
    }
  }

  function openEditor(row: StudioCollection) {
    if (editing === row.address) {
      setEditing(null);
      return;
    }
    setEditing(row.address);
    setProfileForm({
      description: row.meta?.description ?? "",
      website: row.meta?.website ?? "",
      twitter: row.meta?.twitter ? row.meta.twitter.replace(/^https:\/\/(www\.)?(x|twitter)\.com\//i, "") : "",
      discord: row.meta?.discord ?? "",
      logoFile: null,
      bannerFile: null,
      coverImage: row.meta?.coverImage ?? null,
      bannerImage: row.meta?.bannerImage ?? null,
    });
    setRoyaltyInput(row.royaltyPercent === null ? "" : String(row.royaltyPercent));
    setRoyaltyReceiver(account ?? "");
  }

  async function saveProfile(row: StudioCollection) {
    setBusy("profile-" + row.address);
    setNotice("");
    setTxHash("");
    try {
      setNotice("Publishing collection profile…");
      const uri = await publishCollectionProfile(row.name, profileForm);
      const config = await loadChainConfig();
      const registry = await signerContract(config.registry, REGISTRY_ABI);
      await registry.setMetadataURI.staticCall(row.address, uri);
      const tx = await registry.setMetadataURI(row.address, uri);
      setTxHash(tx.hash);
      setNotice("Profile published. Confirming the registry update on Base…");
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) throw new Error("Registry update did not confirm.");
      setNotice("Collection profile updated. The collection page now shows the new logo, banner and links.");
      await refresh(true);
    } catch (error) {
      setNotice(errorMessage(error, "Could not update the collection profile."));
    } finally {
      setBusy("");
    }
  }

  async function saveRoyalty(row: StudioCollection) {
    if (!/^\d+(\.\d{1,2})?$/.test(royaltyInput.trim())) {
      setNotice("Enter a royalty percentage between 0% and 20% (up to two decimals).");
      return;
    }
    const percent = Number(royaltyInput);
    if (!Number.isFinite(percent) || percent < 0 || percent > 20) {
      setNotice("Royalty must be between 0% and 20%.");
      return;
    }
    if (!isAddress(royaltyReceiver.trim())) {
      setNotice("Royalty receiver must be a valid address.");
      return;
    }
    await runTx(
      "royalty-" + row.address,
      async () => {
        const collection = await signerContract(row.address, COLLECTION_WRITE);
        const bps = BigInt(Math.round(percent * 100));
        await collection.setDefaultRoyalty.staticCall(royaltyReceiver.trim(), bps);
        return collection.setDefaultRoyalty(royaltyReceiver.trim(), bps);
      },
      "Royalty updated to " + percent + "% for future resales."
    );
  }

  if (!account) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-8 sm:p-10">
        <p className="eyebrow">Creator studio</p>
        <h1 className="mt-3 text-3xl">Your work, in one place.</h1>
        <p className="mt-3 max-w-xl text-sm leading-6 text-mute">
          Connect the wallet you use to register collections to create collections and items,
          edit collection settings, and withdraw marketplace proceeds.
        </p>
        <div className="mt-6 max-w-[420px]">
          <WalletButtons />
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href="/launch" className="btn-secondary"><Plus size={14} aria-hidden="true" /> Create a collection</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
        <div>
          <p className="eyebrow">Creator studio</p>
          <h1 className="mt-3 text-3xl sm:text-4xl">Your studio</h1>
          <p className="mt-2 font-mono text-xs text-mute">
            {shortAddress(account)} · {onBase ? "Base mainnet" : "Switch to Base to transact"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/launch" className="btn"><Plus size={14} /> New collection</Link>
          <Link href="/mint" className="btn-secondary"><Plus size={14} aria-hidden="true" /> Create item</Link>
          <button type="button" onClick={() => void refresh()} disabled={loading} className="btn-secondary disabled:opacity-50">
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} aria-hidden="true" /> Refresh
          </button>
        </div>
      </header>

      {notice ? (
        <p role="status" className="break-all rounded-2xl border border-line bg-surface p-4 text-sm">
          {notice}
          {txHash ? (
            <a className="link-underline ml-2 inline-flex items-center gap-1" href={"https://basescan.org/tx/" + txHash} target="_blank" rel="noreferrer">
              View transaction <ArrowUpRight size={13} aria-hidden="true" />
            </a>
          ) : null}
        </p>
      ) : null}
      {catalogError ? (
        <p role="status" className="text-[12px] leading-5 text-faint">
          Marketplace listing totals could not be read, so “Listed now” may be incomplete. Collection settings below still read directly from Base.
        </p>
      ) : null}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5" aria-label="Studio totals">
        {[
          { label: "Collections", value: compact(collections.length) },
          { label: "Items minted", value: compact(totals.items) },
          { label: "Listed now", value: compact(totals.listed) },
          {
            label: "Recent sales",
            value: activityStats.available ? compact(totals.sales) : "—",
            hint: activityStats.available ? formatEth(totals.volume) + " ETH volume" : "activity unavailable",
          },
          {
            label: "Proceeds to withdraw",
            value: Number(credit).toLocaleString(undefined, { maximumFractionDigits: 6 }) + " ETH",
          },
        ].map((stat) => (
          <div key={stat.label} className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
            <p className="text-[11px] text-faint">{stat.label}</p>
            <p className="num mt-1.5 text-[22px] font-semibold tracking-tight">{stat.value}</p>
            {stat.hint ? <p className="num mt-0.5 text-[11px] text-faint">{stat.hint}</p> : null}
          </div>
        ))}
      </section>

      <section className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="eyebrow">Earnings</p>
            <h2 className="mt-2 text-xl">Marketplace proceeds</h2>
            <p className="mt-1 text-xs leading-5 text-mute">
              Sale proceeds are credited by the marketplace contract and can be withdrawn to this wallet.
            </p>
          </div>
          <button
            type="button"
            disabled={busy !== "" || Number(credit) <= 0}
            onClick={() =>
              void runTx(
                "withdraw",
                async () => {
                  const config = await loadChainConfig();
                  const market = await signerContract(config.marketplace, MARKET_READ);
                  const amount = (await market.credits(account)) as bigint;
                  if (amount <= BigInt(0)) throw new Error("There are no marketplace proceeds to withdraw.");
                  await market.withdraw.staticCall();
                  return market.withdraw();
                },
                "Marketplace proceeds withdrawn to your connected wallet."
              )
            }
            className="btn disabled:opacity-40"
          >
            {busy === "withdraw" ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <ArrowDownToLine size={14} aria-hidden="true" />}
            {busy === "withdraw" ? "Withdrawing…" : "Withdraw proceeds"}
          </button>
        </div>
      </section>

      <section>
        <div className="mb-4 flex items-end justify-between">
          <div>
            <p className="eyebrow">Your collections</p>
            <h2 className="mt-2 text-xl">Collection management</h2>
          </div>
          <span className="text-xs text-faint">{collections.length} registered</span>
        </div>

        {loading ? (
          <p className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-6 text-sm text-mute" role="status">
            <Loader2 size={14} className="animate-spin" /> Reading your collections from Base…
          </p>
        ) : collections.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line-strong p-8 text-center">
            <span className="mx-auto grid h-11 w-11 place-items-center rounded-full border border-line bg-surface">
              <Images size={18} aria-hidden="true" />
            </span>
            <h3 className="mt-3 text-lg">No registered collections found.</h3>
            <p className="mx-auto mt-2 max-w-[460px] text-sm leading-6 text-mute">
              Collections registered by this wallet appear here with stats and settings. Create
              your first collection to get started.
            </p>
            <Link href="/launch" className="btn mt-5 inline-flex"><Plus size={14} aria-hidden="true" /> Create a collection</Link>
          </div>
        ) : (
          <div className="space-y-4">
            {collections.map((row) => {
              const summary = catalog?.collections.find((entry) => entry.key === row.address.toLowerCase());
              const stats = statsFor(activityStats, row.address);
              const cover =
                row.meta?.coverImage ??
                (catalog?.items ?? []).find((i) => i.collectionKey === row.address.toLowerCase() && i.image)?.image ??
                null;
              const isOwner = row.owner.toLowerCase() === account.toLowerCase();
              const isEditing = editing === row.address;
              return (
                <article key={row.address} className="overflow-hidden rounded-2xl border border-line bg-surface">
                  {row.meta?.bannerImage ? (
                    <div className="h-24 overflow-hidden bg-surface-2 sm:h-32">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={row.meta.bannerImage} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
                    </div>
                  ) : null}
                  <div className="p-5 sm:p-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex min-w-0 items-start gap-4">
                        <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl border border-line bg-surface-2 text-[18px] font-semibold uppercase text-paper">
                          {cover ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={cover} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
                          ) : (
                            row.name.slice(0, 1)
                          )}
                        </span>
                        <div className="min-w-0">
                          <h3 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                            <Link href={"/collections/" + row.address + "/"} className="hover:underline">{row.name}</Link>
                            <span className={cn("rounded-full border px-2 py-0.5 text-[10.5px] font-medium", row.active ? "border-emerald-500/30 text-emerald-300" : "border-line text-mute")}>
                              {row.active ? "Listed in registry" : "Delisted"}
                            </span>
                            {row.saleOpen !== null ? (
                              <span className={cn("rounded-full border px-2 py-0.5 text-[10.5px] font-medium", row.saleOpen ? "border-emerald-500/30 text-emerald-300" : "border-line text-mute")}>
                                {row.saleOpen ? "Sale open" : "Sale paused"}
                              </span>
                            ) : null}
                          </h3>
                          <p className="mt-1 font-mono text-xs text-faint">
                            {shortAddress(row.address)}
                            {row.symbol ? " · " + row.symbol : ""}
                            {row.category ? " · " + row.category : ""}
                          </p>
                          {row.meta?.description ? (
                            <p className="mt-2 line-clamp-2 max-w-[560px] text-[12.5px] leading-5 text-mute">{row.meta.description}</p>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={"/mint?collection=" + row.address} className="btn-secondary"><Plus size={13} /> Create item</Link>
                        <button
                          type="button"
                          aria-expanded={isEditing}
                          onClick={() => openEditor(row)}
                          className={cn("btn-secondary", isEditing && "border-paper text-paper")}
                        >
                          <Settings2 size={13} /> Settings
                        </button>
                        <Link href={"/collections/" + row.address + "/"} className="btn-secondary">
                          View <ArrowUpRight size={13} />
                        </Link>
                      </div>
                    </div>

                    <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-line pt-4 text-center sm:grid-cols-3 lg:grid-cols-6">
                      {[
                        { label: "Items", value: row.minted === null ? "—" : compact(row.minted) + (row.supply ? " / " + compact(row.supply) : "") },
                        { label: "Floor", value: summary?.floorEth == null ? "—" : formatEth(summary.floorEth) + " ETH" },
                        { label: "Listed", value: summary ? compact(summary.listedCount) : "—" },
                        { label: "Recent sales", value: stats === null ? "—" : compact(stats.sales) },
                        { label: "Recent volume", value: stats === null ? "—" : formatEth(stats.volumeEth) + " ETH" },
                        { label: "Royalty", value: row.royaltyPercent === null ? "—" : row.royaltyPercent + "%" },
                      ].map((stat) => (
                        <div key={stat.label}>
                          <dt className="text-[10px] uppercase tracking-[.1em] text-faint">{stat.label}</dt>
                          <dd className="num mt-1 flex items-center justify-center gap-1 text-[13px] font-semibold text-paper">
                            {stat.label === "Floor" && summary?.floorEth != null ? <EthIcon size={9} className="text-accent-2" /> : null}
                            {stat.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <p className="mt-3 text-[11.5px] text-faint">
                      {row.price === null ? "No primary mint price on this contract." : "Primary mint price " + row.price + " ETH (fixed at deploy)."}
                      {" "}Supply and price cannot be changed after deployment.
                    </p>

                    {isEditing ? (
                      <div className="mt-5 space-y-6 border-t border-line pt-5">
                        <div>
                          <h4 className="text-[14px] font-semibold">Collection profile</h4>
                          <p className="mt-1 text-[12px] leading-5 text-mute">
                            Logo, banner, description and links on the collection page. Saving
                            publishes new metadata and updates the registry in one wallet transaction.
                          </p>
                          <div className="mt-4">
                            <CollectionProfileFields value={profileForm} onChange={setProfileForm} />
                          </div>
                          <button
                            type="button"
                            disabled={busy !== ""}
                            onClick={() => void saveProfile(row)}
                            className="btn mt-4 disabled:opacity-40"
                          >
                            {busy === "profile-" + row.address ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Save size={13} aria-hidden="true" />}
                            {busy === "profile-" + row.address ? "Saving…" : "Save profile"}
                          </button>
                        </div>

                        <div className="grid gap-6 lg:grid-cols-2">
                          <div>
                            <h4 className="text-[14px] font-semibold">Visibility &amp; sale</h4>
                            <p className="mt-1 text-[12px] leading-5 text-mute">
                              Registry visibility controls whether the collection appears in PLUCO
                              discovery. Sale state controls primary minting where the contract supports it.
                            </p>
                            <div className="mt-3 flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={busy !== ""}
                                onClick={() =>
                                  void runTx(
                                    "active-" + row.address,
                                    async () => {
                                      const config = await loadChainConfig();
                                      const registry = await signerContract(config.registry, REGISTRY_ABI);
                                      await registry.setActive.staticCall(row.address, !row.active);
                                      return registry.setActive(row.address, !row.active);
                                    },
                                    row.active ? "Collection delisted from the registry." : "Collection relisted in the registry."
                                  )
                                }
                                className="btn-secondary disabled:opacity-40"
                              >
                                {busy === "active-" + row.address ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : row.active ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}
                                {busy === "active-" + row.address ? "Confirming…" : row.active ? "Delist collection" : "Relist collection"}
                              </button>
                              {isOwner && row.saleOpen !== null ? (
                                <button
                                  type="button"
                                  disabled={busy !== ""}
                                  onClick={() =>
                                    void runTx(
                                      "sale-" + row.address,
                                      async () => {
                                        const collection = await signerContract(row.address, COLLECTION_WRITE);
                                        await collection.setSaleOpen.staticCall(!row.saleOpen);
                                        return collection.setSaleOpen(!row.saleOpen);
                                      },
                                      row.saleOpen ? "Primary sale paused." : "Primary sale opened."
                                    )
                                  }
                                  className="btn-secondary disabled:opacity-40"
                                >
                                  {busy === "sale-" + row.address ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : row.saleOpen ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
                                  {busy === "sale-" + row.address ? "Confirming…" : row.saleOpen ? "Pause primary sale" : "Open primary sale"}
                                </button>
                              ) : null}
                            </div>
                            {!isOwner ? (
                              <p className="mt-2 text-[11.5px] text-faint">
                                This wallet registered the collection but is not its current owner; sale and royalty controls need the owner wallet.
                              </p>
                            ) : null}
                          </div>

                          <div>
                            <h4 className="text-[14px] font-semibold">Creator royalties</h4>
                            <p className="mt-1 text-[12px] leading-5 text-mute">
                              EIP-2981 royalty on resales, currently{" "}
                              {row.royaltyPercent === null ? "unavailable" : row.royaltyPercent + "%"}.
                              Marketplaces decide whether to honor it.
                            </p>
                            <div className="mt-3 grid gap-3 sm:grid-cols-[120px_1fr]">
                              <label className="block">
                                <span className="text-xs text-body">Royalty %</span>
                                <input
                                  value={royaltyInput}
                                  disabled={!isOwner}
                                  onChange={(event) => setRoyaltyInput(event.target.value)}
                                  inputMode="decimal"
                                  placeholder="7.5"
                                  className="focus-ring mt-2 w-full rounded-lg border border-line bg-ink px-3 py-2 text-sm text-paper"
                                />
                              </label>
                              <label className="block">
                                <span className="text-xs text-body">Receiver</span>
                                <input
                                  value={royaltyReceiver}
                                  disabled={!isOwner}
                                  onChange={(event) => setRoyaltyReceiver(event.target.value)}
                                  placeholder="0x…"
                                  className="focus-ring mt-2 w-full rounded-lg border border-line bg-ink px-3 py-2 font-mono text-xs text-paper"
                                />
                              </label>
                            </div>
                            <button
                              type="button"
                              disabled={busy !== "" || !isOwner}
                              onClick={() => void saveRoyalty(row)}
                              className="btn-secondary mt-3 disabled:opacity-40"
                            >
                              {busy === "royalty-" + row.address ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Save size={13} aria-hidden="true" />}
                              {busy === "royalty-" + row.address ? "Confirming…" : "Save royalty"}
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

    </div>
  );
}
