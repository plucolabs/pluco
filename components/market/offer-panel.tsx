"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserProvider, Contract, formatEther, parseEther } from "ethers";
import { formatEth } from "@/lib/market/format";
import { Check, Clock, ExternalLink, HandCoins, History, Loader2, RefreshCw, TriangleAlert, Wallet, X } from "lucide-react";
import { useWallet } from "@/components/account/wallet-provider";
import { trackWalletActivity } from "@/lib/wallet/activity";
import { BASE_MAINNET, loadChainConfig } from "@/lib/chain-config";
import { getBaseProvider, waitForReceipt } from "@/lib/rpc";
import { offerPageOffsets, expiryCountdown, loadUnknownLocks, storeUnknownLock, clearUnknownLock, PROCEEDS_CREDIT_NOTE, saleMathMatches, unknownPaymentTokenReason } from "@/components/creator/batch-c-core";
import { marketplaceVersionFor, saleBreakdown } from "@/lib/market/sale-math";
import { OFFERS_DISABLED_MESSAGE } from "@/lib/market/display-core";
import { assertBaseAndAccount, classifyTxError, isAllowedMarketplace, isZeroAddress } from "@/lib/tx-errors";
import { ensureNftApproval, ensureTokenApproval, estimateGasWei, requireGasBalance, staticCallOrThrow } from "@/lib/market/trade-preflight";
import {
  BASE_USDC_ADDRESS,
  ERC20_ABI,
  UNIFIED_MARKETPLACE_ABI,
  ZERO_ADDRESS,
  decodeOfferTuple,
  formatPaymentAmount,
  isEthPayment,
  parsePaymentAmount,
  paymentTokenInfo,
} from "@/lib/contracts";

const ABI = UNIFIED_MARKETPLACE_ABI;
const NFT_ABI = [
  "function ownerOf(uint256 tokenId) view returns(address)",
  "function getApproved(uint256 tokenId) view returns(address)",
  "function isApprovedForAll(address owner,address operator) view returns(bool)",
  "function approve(address to,uint256 tokenId)",
  "function royaltyInfo(uint256 tokenId,uint256 salePrice) view returns(address receiver,uint256 amount)",
  "function supportsInterface(bytes4 interfaceId) view returns(bool)",
];
const ERC2981_INTERFACE_ID = "0x2a55205a";

type OfferRow = {
  id: bigint;
  bidder: string;
  amount: bigint;
  paymentToken: string;
  expiresAt: bigint;
  active: boolean;
};

type CreditBalance = { address: string; balance: bigint | null; legacy: boolean; paymentToken: string };

export function OfferPanel({ collection, tokenId }: { collection: string; tokenId: number }) {
  const { account, provider, switchChain } = useWallet();
  // null = not read yet (loading), distinct from false = offers disabled.
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<"ETH" | "USDC">("ETH");
  const [rows, setRows] = useState<OfferRow[]>([]);
  const [owner, setOwner] = useState<string | null>(null);
  const [feeBps, setFeeBps] = useState<bigint | null>(null);
  const [creditBalances, setCreditBalances] = useState<CreditBalance[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [txHash, setTxHash] = useState("");
  const [clock, setClock] = useState(0);
  const [pendingAccept, setPendingAccept] = useState<{ id: bigint; bidder: string; amount: bigint; paymentToken: string; feeWei: bigint; royaltyWei: bigint; netWei: bigint; expiresAt: bigint } | null>(null);
  const [pendingMake, setPendingMake] = useState<{ amount: bigint; paymentToken: string; expiresAt: bigint; balance: bigint | null; gasWei: bigint | null } | null>(null);
  const [offersTruncated, setOffersTruncated] = useState(false);
  const lockScope = "offers:" + collection.toLowerCase() + ":" + tokenId;
  const [unknownOutcome, setUnknownOutcome] = useState<string | null>(null);
  const inFlight = useRef(false);
  // Generation guard: only the newest refresh may write state. A slow
  // refresh for a previous item/account (or an earlier manual refresh)
  // resolving late must never overwrite the current panel.
  const refreshGeneration = useRef(0);
  const identity = collection.toLowerCase() + ":" + tokenId + ":" + (account?.toLowerCase() ?? "");
  const lastIdentity = useRef(identity);

  useEffect(() => {
    const sync = window.setTimeout(() => setClock(Date.now()), 0);
    const timer = window.setInterval(() => setClock(Date.now()), 30_000);
    return () => {
      window.clearTimeout(sync);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let live = true;
    const locks = loadUnknownLocks(lockScope);
    if (!locks.length) return () => { live = false; };
    const lock = locks[locks.length - 1];
    queueMicrotask(() => { if (live) setUnknownOutcome(lock.hash); });
    void getBaseProvider().getTransactionReceipt(lock.hash).then((receipt) => {
      if (!receipt) return;
      clearUnknownLock(lockScope);
      if (!live) return;
      setUnknownOutcome(null);
      setStatus(receipt.status === 1
        ? "Your earlier offer transaction (" + lock.action + ") confirmed on Base, so offer actions are unlocked."
        : "Your earlier offer transaction (" + lock.action + ") reverted, so offer actions are unlocked.");
    }).catch(() => { /* keep locked */ });
    return () => { live = false; };
  }, [lockScope]);

  const refresh = useCallback(async () => {
    const generation = ++refreshGeneration.current;
    const isCurrent = () => refreshGeneration.current === generation;
    if (lastIdentity.current !== identity) {
      // Item or account changed: never show the previous item/account's data.
      lastIdentity.current = identity;
      setRows([]);
      setOwner(null);
      setCreditBalances([]);
      setStatus("");
      setTxHash("");
      setPendingAccept(null);
      setPendingMake(null);
    }
    setLoading(true);
    try {
      const config = await loadChainConfig();
      if (!isCurrent()) return;
      setEnabled(config.marketplaceOffersEnabled === true);
      const readProvider = getBaseProvider();
      const unifiedAddress = config.unifiedMarketplace ?? config.marketplace;
      const read = new Contract(unifiedAddress, [...ABI], readProvider);
      const nft = new Contract(collection, NFT_ABI, readProvider);
      const creditAddresses = [...new Set([config.marketplace, config.legacyMarketplace, config.unifiedMarketplace].filter(Boolean))] as string[];
      const creditPlan: { address: string; paymentToken: string }[] = [
        ...creditAddresses.map((address) => ({ address, paymentToken: ZERO_ADDRESS })),
        // USDC pull credits exist only on the unified marketplace.
        ...(config.unifiedMarketplace
          ? [{ address: config.unifiedMarketplace, paymentToken: BASE_USDC_ADDRESS }]
          : []),
      ];
      const [balances, currentOwner, currentFee] = await Promise.all([
        Promise.all(creditPlan.map(async ({ address, paymentToken }): Promise<CreditBalance> => ({
          address,
          paymentToken,
          // A failed credit read is unknown (—), never zero.
          balance: account
            ? await (isEthPayment(paymentToken)
                ? new Contract(address, [...ABI], readProvider).credits(account)
                : new Contract(address, [...ABI], readProvider).tokenCredits(paymentToken, account))
                .then((value: bigint) => BigInt(value))
                .catch(() => null)
            : BigInt(0),
          legacy: Boolean(config.legacyMarketplace && address.toLowerCase() === config.legacyMarketplace.toLowerCase()),
        }))),
        nft.ownerOf(BigInt(tokenId)).then(String).catch(() => null),
        read.feeBps().then((value: bigint) => BigInt(value)).catch(() => null),
      ]);
      if (!isCurrent()) return;
      setCreditBalances(balances);
      setOwner(currentOwner);
      setFeeBps(currentFee);
      if (config.marketplaceOffersEnabled !== true) {
        setRows([]);
        setLoadError("");
        return;
      }
      const total = BigInt(await read.getOfferCount(collection, BigInt(tokenId)));
      // Read beyond the newest 50: page the whole book (bounded at 1,000
      // ids) so the best and your own older offers are not hidden.
      if (!isCurrent()) return;
      const plan = offerPageOffsets(total, 50, 20);
      setOffersTruncated(plan.truncated);
      const pages = await Promise.all(plan.offsets.map((offset) =>
        read.getOffers(collection, BigInt(tokenId), offset, 50) as Promise<bigint[]>));
      const ids: bigint[] = pages.flat();
      const values = await Promise.all(ids.map(async (id) => {
        const decoded = decodeOfferTuple(await read.offers(id));
        if (!decoded) throw new Error("An offer row could not be decoded from Base.");
        return {
          id,
          bidder: decoded.bidder,
          amount: decoded.amount,
          paymentToken: decoded.paymentToken,
          expiresAt: decoded.expiresAt,
          active: decoded.active,
        };
      }));
      if (!isCurrent()) return;
      const now = BigInt(Math.floor(Date.now() / 1000));
      setRows(values
        .filter((row) => row.active)
        .sort((a, b) => {
          const aExpired = a.expiresAt <= now;
          const bExpired = b.expiresAt <= now;
          if (aExpired !== bExpired) return aExpired ? 1 : -1;
          const aEth = isEthPayment(a.paymentToken); const bEth = isEthPayment(b.paymentToken);
          if (aEth !== bEth) return aEth ? -1 : 1;
          if (a.paymentToken.toLowerCase() !== b.paymentToken.toLowerCase()) return 0;
          return a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : 0;
        }));
      setLoadError("");
    } catch (error) {
      if (!isCurrent()) return;
      // Surfaced, with stale rows kept but labelled — not silently swallowed.
      setLoadError(error instanceof Error ? error.message : "Offers could not be loaded from Base.");
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [collection, tokenId, account, identity]);

  useEffect(() => { queueMicrotask(() => { void refresh(); }); }, [refresh]);

  const isOwner = Boolean(account && owner && account.toLowerCase() === owner.toLowerCase());
  const ownerKnown = owner !== null;

  /** Fresh-read an offer + fee/royalty and stage an exact confirm step. */
  const prepareAccept = useCallback(async (offerId: bigint) => {
    if (inFlight.current || unknownOutcome !== null) return;
    setBusy(true); setStatus("");
    try {
      const config = await loadChainConfig();
      if (!config.marketplaceOffersEnabled || !config.unifiedMarketplace || config.chainId !== BASE_MAINNET) {
        throw new Error("The unified onchain offer system is not enabled for this deployment.");
      }
      const read = new Contract(config.unifiedMarketplace, [...ABI], getBaseProvider());
      const nft = new Contract(collection, NFT_ABI, getBaseProvider());
      const [row, currentOwner, feeNow, supportsRoyalty] = await Promise.all([
        read.offers(offerId),
        nft.ownerOf(BigInt(tokenId)).then(String),
        read.feeBps().then((value: bigint) => BigInt(value)).catch(() => null),
        nft.supportsInterface(ERC2981_INTERFACE_ID).then(Boolean).catch(() => null),
      ]);
      const decoded = decodeOfferTuple(row);
      if (!decoded) throw new Error("This offer could not be decoded from Base. Nothing was sent.");
      const bidder = decoded.bidder;
      const amountWei = decoded.amount;
      const expiresAt = decoded.expiresAt;
      if (!decoded.active) throw new Error("This offer is no longer active on Base. Nothing was sent.");
      if (decoded.collection.toLowerCase() !== collection.toLowerCase() || decoded.tokenId !== BigInt(tokenId)) {
        throw new Error("This offer no longer matches the item shown. Nothing was sent.");
      }
      if (expiresAt <= BigInt(Math.floor(Date.now() / 1000))) throw new Error("This offer has expired. Nothing was sent.");
      if (isZeroAddress(bidder) || amountWei <= 0n) throw new Error("This offer has an invalid bidder or amount. Nothing was sent.");
      if (!account || currentOwner.toLowerCase() !== account.toLowerCase()) throw new Error("Only the current NFT owner can accept this offer.");
      if (bidder.toLowerCase() === account.toLowerCase()) throw new Error("You cannot accept your own offer.");
      const unknownToken = unknownPaymentTokenReason(
        paymentTokenInfo(decoded.paymentToken).symbol, decoded.paymentToken);
      if (unknownToken) throw new Error(unknownToken);
      if (feeNow === null) throw new Error("The marketplace fee could not be read from Base, so the exact net cannot be shown. Accept blocked — retry in a moment.");
      if (supportsRoyalty === null) throw new Error("Whether this collection supports EIP-2981 royalties could not be read, so the exact net cannot be shown. Accept blocked — retry in a moment.");
      let royaltyWei = 0n;
      if (supportsRoyalty) {
        const royalty = await nft.royaltyInfo(BigInt(tokenId), amountWei).catch(() => null);
        if (!royalty) throw new Error("The creator royalty could not be read from Base, so the exact net cannot be shown. Accept blocked — retry in a moment.");
        royaltyWei = isZeroAddress(String(royalty[0])) ? 0n : BigInt(royalty[1]);
      }
      const math = saleBreakdown(marketplaceVersionFor(config.marketplace, config), amountWei, feeNow, royaltyWei);
      if (math.wouldRevert || math.sellerWei === null) {
        throw new Error("Accepting would revert: the creator royalty on this offer exceeds the amount minus the marketplace fee. Lower the royalty or decline this offer.");
      }
      setPendingAccept({ id: offerId, bidder, amount: amountWei, paymentToken: decoded.paymentToken, feeWei: math.feeWei, royaltyWei: math.royaltyWei, netWei: math.sellerWei, expiresAt });
    } catch (error) {
      setStatus(classifyTxError(error, "Could not verify this offer on Base.").message);
      void refresh();
    } finally { setBusy(false); }
  }, [account, collection, tokenId, refresh, unknownOutcome]);

  /** Stage exact escrow confirmation: amount, expiry, balance + gas. */
  const prepareMake = useCallback(async () => {
    if (!account || inFlight.current || unknownOutcome !== null) return;
    const paymentToken = currency === "USDC" ? BASE_USDC_ADDRESS : ZERO_ADDRESS;
    let value: bigint;
    try { value = parsePaymentAmount(amount.trim(), paymentToken); } catch { setStatus("Enter a valid " + currency + " offer amount."); return; }
    if (value <= 0n) { setStatus("Enter an offer greater than zero."); return; }
    setBusy(true); setStatus("");
    try {
      const config = await loadChainConfig();
      if (!config.marketplaceOffersEnabled || !config.unifiedMarketplace) throw new Error("The unified onchain offer system is not enabled for this deployment.");
      const read = getBaseProvider();
      const market = new Contract(config.unifiedMarketplace, [...ABI], read);
      const nft = new Contract(collection, NFT_ABI, read);
      const currentOwner = String(await nft.ownerOf(BigInt(tokenId)));
      if (currentOwner.toLowerCase() === account.toLowerCase()) throw new Error("You own this item, so you cannot make an offer on it yourself.");
      const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60);
      const ethOffer = isEthPayment(paymentToken);
      const [balance, gasWei] = await Promise.all([
        ethOffer
          ? read.getBalance(account).then((v) => BigInt(v)).catch(() => null)
          : new Contract(paymentToken, [...ERC20_ABI], read).balanceOf(account).then((v: bigint) => BigInt(v)).catch(() => null),
        (async () => {
          try {
            const makeFn = ethOffer
              ? market.getFunction("makeOffer(address,uint256,uint64)")
              : market.getFunction("makeOffer(address,uint256,uint256,address,uint64)");
            const gas = BigInt(ethOffer
              ? await makeFn.estimateGas(collection, BigInt(tokenId), expiresAt, { value, from: account })
              : await makeFn.estimateGas(collection, BigInt(tokenId), value, paymentToken, expiresAt, { from: account }));
            const feeData = await read.getFeeData();
            const price = feeData.gasPrice ?? feeData.maxFeePerGas;
            return price ? gas * BigInt(price) : null;
          } catch { return null; }
        })(),
      ]);
      const needed = ethOffer ? value + (gasWei ?? 0n) : value;
      if (balance !== null && balance < needed) {
        throw new Error("This wallet holds " + formatPaymentAmount(balance, paymentToken) + " on Base, less than the " + formatPaymentAmount(value, paymentToken) + " escrow" + (ethOffer ? (gasWei ? " plus about " + formatEther(gasWei) + " ETH gas" : " plus gas") : " (gas is separate, in ETH)") + ". Nothing was sent.");
      }
      setPendingMake({ amount: value, paymentToken, expiresAt, balance, gasWei });
    } catch (error) {
      setStatus(classifyTxError(error, "Could not verify this offer on Base.").message);
    } finally { setBusy(false); }
  }, [account, amount, currency, collection, tokenId, unknownOutcome]);

  const act = useCallback(async (action: "make" | "cancel" | "expire" | "accept" | "withdraw", offerId?: bigint, settlementAddress?: string, withdrawToken?: string) => {
    if (!provider || !account) { setStatus("Connect a wallet to continue."); return; }
    if (inFlight.current) return; // synchronous double-submit guard
    if (unknownOutcome !== null) {
      setStatus("A previous transaction was submitted, outcome unknown — check BaseScan and unlock below before sending another.");
      return;
    }
    inFlight.current = true;
    setBusy(true); setStatus(""); setTxHash("");
    let sentHash = "";
    try {
      const config = await loadChainConfig();
      if ((action !== "withdraw" && (!config.marketplaceOffersEnabled || !config.unifiedMarketplace)) || config.chainId !== BASE_MAINNET) {
        throw new Error("The unified onchain offer system is not enabled for this deployment.");
      }
      const settlement = action === "withdraw" && settlementAddress ? settlementAddress : (config.unifiedMarketplace ?? config.marketplace);
      if (!isAllowedMarketplace(settlement, config)) {
        throw new Error("Settlement contract " + settlement + " is not the configured PLUCO marketplace. Nothing was sent.");
      }
      await switchChain(BASE_MAINNET);
      const wallet = new BrowserProvider(provider as never);
      const signer = await wallet.getSigner();
      const assertNow = async () => {
        const [network, address] = await Promise.all([wallet.getNetwork(), signer.getAddress()]);
        assertBaseAndAccount(network.chainId, address, account);
      };
      await assertNow();
      const market = new Contract(settlement, [...ABI], signer);
      const readMarket = new Contract(settlement, [...ABI], getBaseProvider());
      let tx;
      if (action === "make") {
        if (!pendingMake) throw new Error("Review the exact escrow amount, expiry, balance and gas first, then confirm the offer.");
        const value = pendingMake.amount;
        const nft = new Contract(collection, NFT_ABI, signer);
        const currentOwner = String(await nft.ownerOf(BigInt(tokenId)));
        if (currentOwner.toLowerCase() === account.toLowerCase()) {
          throw new Error("You own this item, so you cannot make an offer on it yourself.");
        }
        if (pendingMake.expiresAt <= BigInt(Math.floor(Date.now() / 1000))) {
          setPendingMake(null);
          throw new Error("The reviewed expiry has passed. Review a fresh offer and confirm again — nothing was sent.");
        }
        const expiry = pendingMake.expiresAt;
        if (isEthPayment(pendingMake.paymentToken)) {
          const makeFn = market.getFunction("makeOffer(address,uint256,uint64)");
          // Fresh balance at signing time (the staged review may be
          // stale): escrow value plus estimated gas, exact wei.
          const [ethBalance, gasWei] = await Promise.all([
            getBaseProvider().getBalance(account),
            estimateGasWei(
              () => makeFn.estimateGas(collection, BigInt(tokenId), expiry, { value }),
              () => getBaseProvider().getFeeData()
            ),
          ]);
          if (ethBalance < value) {
            throw new Error("Insufficient balance: this offer escrows " + formatEther(value) + " ETH plus gas, and your wallet holds " + formatEther(ethBalance) + " ETH on Base. Nothing was sent.");
          }
          requireGasBalance(ethBalance - value, gasWei, (wei) => formatEther(wei), "escrow this offer");
          await staticCallOrThrow("Make offer", () =>
            makeFn.staticCall(collection, BigInt(tokenId), expiry, { value }));
          await assertNow();
          tx = await makeFn(collection, BigInt(tokenId), expiry, { value });
        } else {
          const ethBalance = await getBaseProvider().getBalance(account);
          requireGasBalance(ethBalance, null, (wei) => formatEther(wei), "approve and escrow this offer");
          const token = new Contract(pendingMake.paymentToken, [...ERC20_ABI], signer);
          await ensureTokenApproval({
            token: token as never,
            account,
            spender: settlement,
            amount: value,
            amountText: formatPaymentAmount(value, pendingMake.paymentToken),
            formatAmount: (v) => formatPaymentAmount(v, pendingMake.paymentToken),
            purpose: "offer",
            assertNow,
            waitReceipt: (approvalTx, label) => waitForReceipt(approvalTx as never, label),
            onNotice: setStatus,
            onSubmitted: (hash) => { sentHash = hash; setTxHash(hash); trackWalletActivity(account, "approval", "Approve payment token for offer on Base", hash); },
          });
          if (expiry <= BigInt(Math.floor(Date.now() / 1000))) {
            setPendingMake(null);
            throw new Error("The reviewed expiry passed while approval confirmed. The token approval remains until spent or revoked — review a fresh offer and confirm again.");
          }
          const makeFn = market.getFunction("makeOffer(address,uint256,uint256,address,uint64)");
          await staticCallOrThrow("Make offer", () =>
            makeFn.staticCall(collection, BigInt(tokenId), value, pendingMake.paymentToken, expiry));
          const [gasBalance, gasWei] = await Promise.all([
            getBaseProvider().getBalance(account),
            estimateGasWei(
              () => makeFn.estimateGas(collection, BigInt(tokenId), value, pendingMake.paymentToken, expiry),
              () => getBaseProvider().getFeeData()
            ),
          ]);
          requireGasBalance(gasBalance, gasWei, (wei) => formatEther(wei), "escrow this offer");
          await assertNow();
          tx = await makeFn(collection, BigInt(tokenId), value, pendingMake.paymentToken, expiry);
        }
      } else if (action === "cancel" || action === "expire") {
        const decoded = decodeOfferTuple(await readMarket.offers(offerId));
        if (!decoded || !decoded.active) throw new Error("This offer is no longer active on Base. Nothing was sent.");
        if (action === "cancel" && decoded.bidder.toLowerCase() !== account.toLowerCase()) {
          throw new Error("Only the bidder can cancel this offer. Nothing was sent.");
        }
        if (action === "expire" && decoded.expiresAt > BigInt(Math.floor(Date.now() / 1000))) {
          throw new Error("This offer has not expired yet. Nothing was sent.");
        }
        requireGasBalance(await getBaseProvider().getBalance(account), null, (wei) => formatEther(wei), action + " this offer");
        if (action === "cancel") {
          await staticCallOrThrow("Cancel offer", () => market.cancelOffer.staticCall(offerId));
          await assertNow();
          tx = await market.cancelOffer(offerId);
        } else {
          await staticCallOrThrow("Expire offer", () => market.expireOffer.staticCall(offerId));
          await assertNow();
          tx = await market.expireOffer(offerId);
        }
      } else if (action === "withdraw") {
        const token = withdrawToken ?? ZERO_ADDRESS;
        const credit = BigInt(isEthPayment(token)
          ? await market.credits(account)
          : await market.tokenCredits(token, account));
        if (credit <= 0n) throw new Error("No withdrawable " + formatPaymentAmount(0n, token).replace(/^0 /, "") + " credit on this marketplace. Nothing was sent.");
        const withdrawFn = isEthPayment(token)
          ? market.getFunction("withdraw()")
          : market.getFunction("withdraw(address)");
        requireGasBalance(await getBaseProvider().getBalance(account), null, (wei) => formatEther(wei), "withdraw this credit");
        await staticCallOrThrow("Withdraw", () =>
          isEthPayment(token) ? withdrawFn.staticCall() : withdrawFn.staticCall(token));
        await assertNow();
        tx = isEthPayment(token) ? await withdrawFn() : await withdrawFn(token);
      } else {
        // Accept: fresh-read everything BEFORE any approval, and require the
        // exact confirm step staged by prepareAccept to still match chain.
        if (!pendingAccept || pendingAccept.id !== offerId) {
          throw new Error("Review the exact offer amount, fee, royalty and net first, then confirm acceptance.");
        }
        const nft = new Contract(collection, NFT_ABI, signer);
        const [row, currentOwner, feeNow, supportsRoyalty] = await Promise.all([
          readMarket.offers(offerId),
          nft.ownerOf(BigInt(tokenId)).then(String),
          readMarket.feeBps().then((value: bigint) => BigInt(value)).catch(() => null),
          nft.supportsInterface(ERC2981_INTERFACE_ID).then(Boolean).catch(() => null),
        ]);
        const decoded = decodeOfferTuple(row);
        if (!decoded) throw new Error("This offer could not be decoded from Base. Nothing was sent.");
        const bidder = decoded.bidder;
        const amountWei = decoded.amount;
        const expiresAt = decoded.expiresAt;
        if (!decoded.active) throw new Error("This offer is no longer active on Base. Nothing was sent.");
        if (decoded.collection.toLowerCase() !== collection.toLowerCase() || decoded.tokenId !== BigInt(tokenId)) {
          throw new Error("This offer no longer matches the item shown. Nothing was sent.");
        }
        if (expiresAt <= BigInt(Math.floor(Date.now() / 1000))) throw new Error("This offer has expired. Nothing was sent.");
        if (isZeroAddress(bidder) || amountWei <= 0n) throw new Error("This offer has an invalid bidder or amount. Nothing was sent.");
        if (currentOwner.toLowerCase() !== account.toLowerCase()) throw new Error("Only the current NFT owner can accept this offer.");
        if (bidder.toLowerCase() !== pendingAccept.bidder.toLowerCase() || amountWei !== pendingAccept.amount || expiresAt !== pendingAccept.expiresAt || decoded.paymentToken.toLowerCase() !== pendingAccept.paymentToken.toLowerCase()) {
          setPendingAccept(null);
          throw new Error("The offer changed since you reviewed it (bidder, amount or expiry). Nothing was sent — review the fresh offer and confirm again.");
        }
        if (feeNow === null || supportsRoyalty === null) {
          throw new Error("Fee or royalty support could not be re-read from Base, so the exact net cannot be verified. Accept blocked — retry in a moment.");
        }
        let royaltyWei = 0n;
        if (supportsRoyalty) {
          const royalty = await nft.royaltyInfo(BigInt(tokenId), amountWei).catch(() => null);
          if (!royalty) throw new Error("The creator royalty could not be re-read from Base. Accept blocked — retry in a moment.");
          royaltyWei = isZeroAddress(String(royalty[0])) ? 0n : BigInt(royalty[1]);
        }
        const math = saleBreakdown(marketplaceVersionFor(config.marketplace, config), amountWei, feeNow, royaltyWei);
        if (math.wouldRevert || math.sellerWei === null) {
          throw new Error("Accepting would revert: the creator royalty on this offer exceeds the amount minus the marketplace fee. Lower the royalty or decline this offer.");
        }
        const unknownToken = unknownPaymentTokenReason(
          paymentTokenInfo(decoded.paymentToken).symbol, decoded.paymentToken);
        if (unknownToken) throw new Error(unknownToken);
        if (!saleMathMatches(math, {
          feeWei: pendingAccept.feeWei, royaltyWei: pendingAccept.royaltyWei,
          sellerWei: pendingAccept.netWei, wouldRevert: false,
        })) {
          setPendingAccept(null);
          throw new Error("The fee/royalty/net changed since you reviewed it. Nothing was sent — review the fresh breakdown and confirm again.");
        }
        requireGasBalance(await getBaseProvider().getBalance(account), null, (wei) => formatEther(wei), "approve and accept this offer");
        const approval = await ensureNftApproval({
          nft: nft as never,
          tokenId: BigInt(tokenId),
          owner: account,
          operator: settlement,
          purpose: "acceptance",
          assertNow,
          waitReceipt: (approvalTx, label) => waitForReceipt(approvalTx as never, label),
          onNotice: (message) => setStatus("Accepting first approves the marketplace for this token. " + message),
          onSubmitted: (hash) => {
            sentHash = hash;
            trackWalletActivity(account, "approval", "Approve marketplace for offer acceptance on Base", hash);
            setTxHash(hash);
            setStatus("NFT approval submitted. Waiting for confirmation…");
          },
        });
        {
          // After approval (which can take minutes to confirm), re-read
          // EVERYTHING the confirm step promised: offer fields AND
          // fee/royalty/net. A fee or royalty change during approval
          // must abort, not settle at a net the seller never reviewed.
          const [afterRow, feeAfter, supportsAfter] = await Promise.all([
            readMarket.offers(offerId),
            readMarket.feeBps().then((value: bigint) => BigInt(value)).catch(() => null),
            nft.supportsInterface(ERC2981_INTERFACE_ID).then(Boolean).catch(() => null),
          ]);
          const after = decodeOfferTuple(afterRow);
          const approvalNote = approval.approvedNow
            ? " The marketplace approval for this token remains until the token transfers or you revoke it from the item page."
            : "";
          if (!after || !after.active || after.expiresAt <= BigInt(Math.floor(Date.now() / 1000))) {
            throw new Error("The offer is no longer active after approval." + approvalNote);
          }
          if (after.bidder.toLowerCase() !== pendingAccept.bidder.toLowerCase() ||
              after.amount !== pendingAccept.amount ||
              after.expiresAt !== pendingAccept.expiresAt ||
              after.paymentToken.toLowerCase() !== pendingAccept.paymentToken.toLowerCase() ||
              after.collection.toLowerCase() !== collection.toLowerCase() ||
              after.tokenId !== BigInt(tokenId)) {
            setPendingAccept(null);
            throw new Error("The offer changed after approval (bidder, amount, expiry or payment token). Accept aborted — review the fresh offer and confirm again." + approvalNote);
          }
          if (feeAfter === null || supportsAfter === null) {
            throw new Error("Fee or royalty support could not be re-read after approval, so the exact net cannot be verified. Accept blocked — retry in a moment." + approvalNote);
          }
          let royaltyAfter = 0n;
          if (supportsAfter) {
            const royalty = await nft.royaltyInfo(BigInt(tokenId), after.amount).catch(() => null);
            if (!royalty) throw new Error("The creator royalty could not be re-read after approval. Accept blocked — retry in a moment." + approvalNote);
            royaltyAfter = isZeroAddress(String(royalty[0])) ? 0n : BigInt(royalty[1]);
          }
          const mathAfter = saleBreakdown(
            marketplaceVersionFor(config.marketplace, config), after.amount, feeAfter, royaltyAfter);
          if (!saleMathMatches(mathAfter, {
            feeWei: pendingAccept.feeWei, royaltyWei: pendingAccept.royaltyWei,
            sellerWei: pendingAccept.netWei, wouldRevert: false,
          })) {
            setPendingAccept(null);
            throw new Error("The fee/royalty/net changed after approval. Accept aborted — review the fresh breakdown and confirm again." + approvalNote);
          }
        }
        await staticCallOrThrow("Accept offer", () => market.acceptOffer.staticCall(offerId));
        const [acceptBalance, acceptGasWei] = await Promise.all([
          getBaseProvider().getBalance(account),
          estimateGasWei(() => market.acceptOffer.estimateGas(offerId), () => getBaseProvider().getFeeData()),
        ]);
        requireGasBalance(acceptBalance, acceptGasWei, (wei) => formatEther(wei), "accept this offer");
        await assertNow();
        tx = await market.acceptOffer(offerId);
      }
      sentHash = tx.hash;
      setTxHash(tx.hash);
      trackWalletActivity(account, "offer", "Offer " + action + " on Base", tx.hash);
      setStatus("Transaction submitted. Waiting for Base confirmation…");
      const receipt = await waitForReceipt(tx);
      if (!receipt || receipt.status !== 1) throw new Error("Transaction did not confirm successfully.");
      setStatus(action === "make" ? "Offer escrowed on Base. Cancelling or expiry credits it back to your withdrawable balance; withdraw it from here." : action === "accept" ? "Offer accepted and NFT transferred. Your net proceeds are credited on the marketplace contract — withdraw them with the Withdraw button above. The royalty is likewise credited to the royalty receiver." : action === "cancel" ? "Offer cancelled. Escrow is available to withdraw." : action === "expire" ? "Expired offer released. Escrow is available to withdraw." : "Credit withdrawn to your wallet.");
      if (action === "make") { setAmount(""); setPendingMake(null); }
      if (action === "accept") setPendingAccept(null);
      await refresh();
    } catch (error) {
      const classified = classifyTxError(error, "Offer action failed. Check BaseScan before retrying.");
      if (classified.kind === "receipt-timeout") {
        const hash = classified.txHash ?? sentHash;
        setUnknownOutcome(hash);
        if (hash) storeUnknownLock({ hash, action, scope: lockScope });
      }
      setStatus(classified.message);
    } finally { inFlight.current = false; setBusy(false); }
  }, [provider, account, collection, tokenId, switchChain, refresh, pendingAccept, pendingMake, unknownOutcome, lockScope]);


  const creditRows = account ? creditBalances.filter((entry) => entry.balance === null || entry.balance > 0n) : [];
  const creditsBlock = creditRows.length ? (
    <>
      <p className="mt-3 text-[11px] leading-5 text-faint">{PROCEEDS_CREDIT_NOTE}</p>
      {creditRows.map((entry) => (
        <div key={entry.address + ":" + entry.paymentToken} className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
          <div>
            <p className="flex items-center gap-1.5 text-[10px] text-faint"><Wallet size={14} aria-hidden="true" />{entry.legacy ? "Previous marketplace balance" : "Marketplace balance"}</p>
            <p className="num text-[13px] text-paper">{entry.balance === null ? "— unknown (read failed)" : formatPaymentAmount(entry.balance, entry.paymentToken)}</p>
          </div>
          <button type="button" onClick={() => void act("withdraw", undefined, entry.address, entry.paymentToken)}
            disabled={busy || entry.balance === null || entry.balance <= 0n} className="btn-secondary text-[11px] disabled:opacity-40">
            <Wallet size={14} aria-hidden="true" />Withdraw {isEthPayment(entry.paymentToken) ? "ETH" : "USDC"}
          </button>
        </div>
      ))}
    </>
  ) : null;
  const confirmBlock = pendingAccept ? (
    <div role="alert" className="mt-3 border border-line-strong bg-ink/40 p-3 text-[12px] leading-6 text-body">
      <p className="font-medium text-paper">Confirm acceptance — exact amounts</p>
      <dl className="num mt-1 space-y-0.5 break-all">
        <div className="flex justify-between gap-3"><dt>Offer amount</dt><dd className="text-paper">{formatPaymentAmount(pendingAccept.amount, pendingAccept.paymentToken)}</dd></div>
        <div className="flex justify-between gap-3"><dt>Marketplace fee</dt><dd>−{formatPaymentAmount(pendingAccept.feeWei, pendingAccept.paymentToken)}</dd></div>
        <div className="flex justify-between gap-3"><dt>Creator royalty</dt><dd>−{formatPaymentAmount(pendingAccept.royaltyWei, pendingAccept.paymentToken)}</dd></div>
        <div className="flex justify-between gap-3 border-t border-line pt-1"><dt className="text-paper">You receive (credited, withdrawable)</dt><dd className="font-semibold text-paper">{formatPaymentAmount(pendingAccept.netWei, pendingAccept.paymentToken)}</dd></div>
      </dl>
      <p className="mt-1 break-all text-[11px] leading-5 text-faint">Bidder {pendingAccept.bidder} · expires {new Date(Number(pendingAccept.expiresAt) * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ({expiryCountdown(pendingAccept.expiresAt, clock)}). Accepting transfers the NFT to the bidder and may first approve the marketplace for this token (that approval persists until transfer or revoke). Gas is separate. The offer is re-read fresh before signing; any change aborts.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={busy || unknownOutcome !== null} onClick={() => void act("accept", pendingAccept.id)} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[11px] text-paper disabled:opacity-50"><Check size={14} aria-hidden="true" />Confirm accept for exactly {formatPaymentAmount(pendingAccept.amount, pendingAccept.paymentToken)}</button>
        <button type="button" disabled={busy} onClick={() => setPendingAccept(null)} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line px-3.5 text-[11px] text-mute disabled:opacity-50"><X size={14} aria-hidden="true" />Cancel</button>
      </div>
    </div>
  ) : null;
  const makeConfirmBlock = pendingMake ? (
    <div role="alert" className="mt-3 border border-line-strong bg-ink/40 p-3 text-[12px] leading-6 text-body">
      <p className="font-medium text-paper">Confirm offer escrow — exact amounts</p>
      <dl className="num mt-1 space-y-0.5">
        <div className="flex justify-between gap-3"><dt>Escrowed from your wallet</dt><dd className="text-paper">{formatPaymentAmount(pendingMake.amount, pendingMake.paymentToken)}</dd></div>
        <div className="flex justify-between gap-3"><dt>Expires</dt><dd className="text-paper">{new Date(Number(pendingMake.expiresAt) * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ({expiryCountdown(pendingMake.expiresAt, clock)})</dd></div>
        <div className="flex justify-between gap-3"><dt>Wallet balance on Base</dt><dd className="text-paper">{pendingMake.balance === null ? "unknown — read failed" : formatPaymentAmount(pendingMake.balance, pendingMake.paymentToken)}</dd></div>
        <div className="flex justify-between gap-3"><dt>Estimated gas (separate)</dt><dd className="text-paper">{pendingMake.gasWei === null ? "unknown — estimate failed" : "≈ " + formatEther(pendingMake.gasWei) + " ETH"}</dd></div>
      </dl>
      <p className="mt-1 text-[11px] leading-5 text-faint">
        Exactly {formatPaymentAmount(pendingMake.amount, pendingMake.paymentToken)} leaves your wallet into marketplace escrow.
        You can cancel any time before acceptance; cancelling (or expiry release) credits the
        escrow back to your withdrawable marketplace balance, which you then withdraw — it is
        not returned automatically. If accepted, fee and royalty come out of the seller&apos;s
        proceeds, not on top of your offer.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={busy || unknownOutcome !== null} onClick={() => void act("make")}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[11px] text-paper disabled:opacity-50">
          <Check size={14} aria-hidden="true" />Confirm escrow of exactly {formatPaymentAmount(pendingMake.amount, pendingMake.paymentToken)}
        </button>
        <button type="button" disabled={busy} onClick={() => setPendingMake(null)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line px-3.5 text-[11px] text-mute disabled:opacity-50">
          <X size={14} aria-hidden="true" />Cancel
        </button>
      </div>
    </div>
  ) : null;
  const unknownBlock = unknownOutcome !== null ? (
    <p role="alert" className="mt-3 break-all text-[11px] leading-5 text-gold">
      Transaction submitted, outcome unknown — check BaseScan before retrying. Offer actions stay locked until you confirm you checked.
      {unknownOutcome ? <a href={"https://basescan.org/tx/" + unknownOutcome} target="_blank" rel="noreferrer" className="ml-1 inline-flex items-center gap-1 underline">View transaction<ExternalLink size={14} aria-hidden="true" /></a> : null}
      <button type="button" onClick={() => { clearUnknownLock(lockScope); setUnknownOutcome(null); }} className="ml-2 inline-flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper">I checked BaseScan — unlock</button>
    </p>
  ) : null;
  const statusIsAmountError = /offer amount|offer greater than zero/i.test(status);
  const statusIsError = statusIsAmountError ||
    /could not|failed|rejected|unknown|connect a wallet|previous transaction/i.test(status);
  const statusBlock = status ? (
    <p id="offer-status" role={statusIsError ? "alert" : "status"} className="mt-3 break-all text-[11px] leading-5 text-mute">
      {busy ? <Loader2 size={14} aria-hidden="true" className="mr-1 inline animate-spin" /> : null}
      {status}
      {txHash ? <a href={"https://basescan.org/tx/" + txHash} target="_blank" rel="noreferrer" className="ml-1 inline-flex items-center gap-1 underline">View transaction<ExternalLink size={14} aria-hidden="true" /></a> : null}
    </p>
  ) : null;
  const loadErrorBlock = loadError ? (
    <div role="alert" className="mt-3 border border-line bg-ink/40 p-3 text-[12px] leading-5 text-gold">
      <p className="flex items-start gap-1.5"><TriangleAlert size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
        <span>Offers could not be refreshed from Base: {loadError}{rows.length ? " The offers below may be stale." : ""}</span>
      </p>
      <button type="button" onClick={() => void refresh()} disabled={loading} className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line px-3.5 text-[11px] text-paper disabled:opacity-50">
        <RefreshCw size={12} aria-hidden="true" className={loading ? "animate-spin" : ""} /> Retry
      </button>
    </div>
  ) : null;

  if (enabled === null) {
    return (
      <section id="make-offer" className="mt-4 scroll-mt-24 rounded-2xl border border-line bg-surface p-4" aria-label="Onchain offers">
        <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[.14em] text-faint"><HandCoins size={14} aria-hidden="true" />Onchain offers</p>
        {loadError ? loadErrorBlock : (
          <p role="status" className="mt-3 flex items-center gap-2 text-[12px] text-mute">
            <Loader2 size={14} aria-hidden="true" className="animate-spin" /> Loading offers from Base…
          </p>
        )}
        {creditsBlock}
        {confirmBlock}{makeConfirmBlock}{unknownBlock}{statusBlock}
      </section>
    );
  }

  if (!enabled) return (
    <section id="make-offer" className="mt-4 scroll-mt-24 rounded-2xl border border-line bg-surface p-4">
      <p className="flex items-center gap-1.5 text-[11px] text-faint"><HandCoins size={14} aria-hidden="true" />Offers</p>
      <p className="mt-2 flex items-start gap-2 text-[12px] leading-5 text-mute"><Clock size={14} aria-hidden="true" className="mt-0.5 shrink-0" /><span>{OFFERS_DISABLED_MESSAGE} No browser-local offers are represented as bids.</span></p>
      {loadErrorBlock}
      {creditsBlock}
      {confirmBlock}{makeConfirmBlock}{unknownBlock}{statusBlock}
    </section>
  );

  const nowSeconds = BigInt(Math.floor(clock / 1000));
  const liveRows = rows.filter((row) => row.expiresAt > nowSeconds);
  const expiryDate = new Date((clock || 0) + 7 * 24 * 60 * 60 * 1000);

  return (
    <section id="make-offer" className="mt-4 scroll-mt-24 rounded-2xl border border-line bg-surface p-4" aria-label="Onchain offers">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[.14em] text-faint"><HandCoins size={14} aria-hidden="true" />Onchain offers</p>
        <button type="button" onClick={() => void refresh()} disabled={busy || loading} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line px-3.5 text-[11px] text-mute disabled:opacity-50">
          <RefreshCw size={14} aria-hidden="true" className={loading ? "animate-spin" : ""} />{loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>
      {loadErrorBlock}
      {creditsBlock}
      {account ? (
        isOwner ? (
          <p className="mt-3 border border-line bg-ink/40 p-3 text-[12px] leading-5 text-mute">
            You own this item, so you cannot make an offer on it yourself. You can accept a live offer below;
            accepting may first ask you to approve the marketplace for this token (that approval persists until
            the token transfers or you revoke it), and the marketplace fee
            {feeBps !== null ? " (" + Number(feeBps) / 100 + "%)" : ""} plus any EIP-2981 royalty are deducted
            from the offer amount before the rest is credited to you.
          </p>
        ) : (
          <>
            <div className="mt-3 flex gap-2">
              <select value={currency} disabled={busy} aria-label="Offer currency"
                onChange={(event) => { setCurrency(event.target.value as "ETH" | "USDC"); setPendingMake(null); }}
                className="h-11 shrink-0 rounded-lg border border-line bg-ink px-2 py-2 text-[12px] text-paper disabled:opacity-50">
                <option value="ETH">ETH</option>
                <option value="USDC">USDC</option>
              </select>
              <input value={amount} disabled={busy} aria-invalid={statusIsAmountError || undefined} aria-describedby={statusIsAmountError ? "offer-status" : undefined} onChange={(event) => { setAmount(event.target.value); setPendingMake(null); }} inputMode="decimal"
                placeholder={"Offer in " + currency} aria-label={"Offer amount in " + currency}
                className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper disabled:opacity-50" />
              <button type="button" onClick={() => void prepareMake()} disabled={busy || !amount.trim() || unknownOutcome !== null} className="btn-secondary text-[11px] disabled:opacity-40">
                {busy ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <HandCoins size={14} aria-hidden="true" />}Make offer
              </button>
            </div>
            {rows.some((row) => account && row.bidder.toLowerCase() === account.toLowerCase() && row.expiresAt > nowSeconds) ? (
              <p role="alert" className="mt-2 flex items-start gap-1.5 text-[11px] leading-5 text-gold">
                <TriangleAlert size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
                You already have a live offer on this item. Making another escrows more funds — cancel the existing
                offer first unless you intend to have two live offers.
              </p>
            ) : null}
            <p className="mt-2 text-[11px] leading-5 text-faint">
              Your {currency} is escrowed by the marketplace contract until {expiryDate.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} (7 days),
              unless the owner accepts sooner or you cancel. After expiry anyone can release the escrow back to
              your withdrawable balance. If accepted, the marketplace fee
              {feeBps !== null ? " (" + Number(feeBps) / 100 + "%)" : ""} and any EIP-2981 royalty come out of
              the seller’s proceeds, not on top of your offer. Gas is separate.
              {!ownerKnown ? " The current owner could not be read, so ownership is re-checked before signing." : ""}
            </p>
          </>
        )
      ) : <p className="mt-2 flex items-center gap-2 text-[12px] text-mute"><Wallet size={14} aria-hidden="true" />Connect a wallet to make or manage offers.</p>}
      <div className="mt-3 divide-y divide-line">
        {rows.map((row) => {
          const mine = account?.toLowerCase() === row.bidder.toLowerCase();
          const expired = row.expiresAt <= nowSeconds;
          return (
            <div key={row.id.toString()} className={"flex items-center justify-between gap-3 py-3 " + (expired ? "opacity-60" : "")}>
              <div className="min-w-0">
                <p className="num text-[13px] text-paper">
                  {formatPaymentAmount(row.amount, row.paymentToken)}
                  {expired ? <span className="ml-2 rounded-full border border-line px-1.5 py-0.5 text-[9.5px] uppercase tracking-wide text-gold">Expired</span> : null}
                </p>
                <p className="flex items-center gap-1 truncate font-mono text-[10px] text-faint">
                  <Wallet size={14} aria-hidden="true" className="shrink-0" />{row.bidder.slice(0, 6)}…{row.bidder.slice(-4)}
                  {" · "}<Clock size={14} aria-hidden="true" className="shrink-0" />
                  {expired ? "expired " : "expires "}{new Date(Number(row.expiresAt) * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  {expired ? "" : " (" + expiryCountdown(row.expiresAt, clock) + ")"}
                  {mine ? " · your offer" : ""}
                </p>
              </div>
              {expired
                ? <button type="button" onClick={() => void act("expire", row.id)} disabled={busy || !account} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[11px] text-paper disabled:opacity-50"><History size={14} aria-hidden="true" />Release expired escrow</button>
                : mine
                  ? <button type="button" onClick={() => void act("cancel", row.id)} disabled={busy} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[11px] text-paper disabled:opacity-50"><X size={14} aria-hidden="true" />Cancel</button>
                  : isOwner
                    ? <button type="button" onClick={() => void prepareAccept(row.id)} disabled={busy || unknownOutcome !== null || paymentTokenInfo(row.paymentToken).symbol === null} title={unknownPaymentTokenReason(paymentTokenInfo(row.paymentToken).symbol, row.paymentToken) ?? undefined} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[11px] text-paper disabled:opacity-50"><Check size={14} aria-hidden="true" />{paymentTokenInfo(row.paymentToken).symbol === null ? "Unknown token — blocked" : "Accept"}</button>
                    : account
                      ? <span className="text-[10.5px] text-faint">Only the owner can accept</span>
                      : null}
            </div>
          );
        })}
        {rows.length ? <p className="py-2 text-[10.5px] leading-4 text-faint">{offersTruncated
          ? "This item has more than 1,000 offers; the first 1,000 offer ids were scanned, so an older offer beyond that may not be shown."
          : "All offers for this item were read from the onchain offer book (paged beyond the newest 50)."}</p> : null}
        {!rows.length && !loading && !loadError ? (
          <p className="flex items-center gap-2 py-3 text-[12px] text-mute"><HandCoins size={14} aria-hidden="true" />No active onchain offers for this item.</p>
        ) : null}
        {rows.length > 0 && liveRows.length === 0 ? (
          <p className="py-3 text-[12px] text-mute">No live offers — the offers above have expired and their escrow can be released.</p>
        ) : null}
        {loading && !rows.length ? (
          <p role="status" className="flex items-center gap-2 py-3 text-[12px] text-mute"><Loader2 size={13} aria-hidden="true" className="animate-spin" /> Loading offers…</p>
        ) : null}
      </div>
      {confirmBlock}{makeConfirmBlock}{unknownBlock}{statusBlock}
    </section>
  );
}
