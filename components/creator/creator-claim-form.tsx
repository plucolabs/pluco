"use client";

import { useEffect, useState } from "react";
import { BrowserProvider, Contract, isAddress, keccak256, toUtf8Bytes, ZeroHash } from "ethers";
import { ExternalLink, Loader2, PenLine } from "lucide-react";
import { useWallet } from "@/components/account/wallet-provider";
import { trackWalletActivity } from "@/lib/wallet/activity";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { waitForReceipt } from "@/lib/rpc";
import { loadChainConfig, BASE_MAINNET } from "@/lib/chain-config";
import { fetchEvidenceDocument, mismatchEvidence, validateClaimDraft } from "@/lib/claim-validation";

const ABI = [
  "function nonces(address creator) view returns (uint256)",
  "function attest((address collection,uint256 tokenId,address creator,bytes32 statementHash,bytes32 contentHash,string evidenceURI,uint256 nonce,uint64 deadline,uint64 validUntil) authorization,bytes signature) returns (bytes32)",
  "event CreatorClaimed(bytes32 indexed claimId,address indexed collection,uint256 indexed tokenId,address creator,bytes32 statementHash,bytes32 contentHash,uint64 validUntil,uint256 nonce,string evidenceURI)",
];

const DOMAIN = { name: "PLUCO Creator Attestation", version: "1", chainId: BASE_MAINNET };
const TYPES = {
  CreatorClaim: [
    { name: "collection", type: "address" },
    { name: "tokenId", type: "uint256" },
    { name: "creator", type: "address" },
    { name: "statementHash", type: "bytes32" },
    { name: "contentHash", type: "bytes32" },
    { name: "evidenceURI", type: "string" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
    { name: "validUntil", type: "uint64" },
  ],
};

async function verifyEvidenceDocument(uri: string, statement: string, contentHash: string): Promise<void> {
  // Public-https guard + capped streaming read (manual redirects, every
  // hop re-validated); ipfs/ar shapes are validated before any fetch.
  const body = await fetchEvidenceDocument(uri);
  const mismatch = mismatchEvidence(body, statement, contentHash);
  if (mismatch) throw new Error(mismatch);
}

const COLLECTION_WIDE = (BigInt(1) << BigInt(256)) - BigInt(1);

/** Which field a claim message belongs to, for aria-invalid/describedby.
 * Progress/success and wallet-level messages return null. */
function messageField(message: string): string | null {
  if (/collection contract/i.test(message)) return "claim-collection";
  if (/token id/i.test(message)) return "claim-token-id";
  if (/expiry/i.test(message)) return "claim-expiry";
  if (/statement|authorship claim\./i.test(message)) return "claim-statement";
  if (/evidence/i.test(message)) return "claim-evidence";
  if (/content hash|contentHash/i.test(message)) return "claim-content-hash";
  return null;
}

function messageIsError(message: string): boolean {
  return messageField(message) !== null ||
    /failed|rejected|not available|account changed|connect a wallet|not confirmed/i.test(message);
}

export function CreatorClaimForm() {
  const { account, provider, chainId, switchChain } = useWallet();
  const [collection, setCollection] = useState("");
  const [tokenId, setTokenId] = useState("");
  const [statement, setStatement] = useState("");
  const [contentHash, setContentHash] = useState("");
  const [evidenceURI, setEvidenceURI] = useState("");
  const [validDays, setValidDays] = useState("0");
  const [busy, setBusy] = useState(false);
  // null = config not read yet; false = attestation not configured.
  const [configured, setConfigured] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void loadChainConfig()
      .then((config) => { if (live) setConfigured(Boolean(config.creatorAttestation)); })
      .catch(() => { if (live) setConfigured(false); });
    return () => { live = false; };
  }, []);
  const [message, setMessage] = useState("");
  const [txHash, setTxHash] = useState("");

  async function submit() {
    setMessage("");
    setTxHash("");
    if (!account || !provider) { setMessage("Connect a wallet before submitting a creator claim."); return; }
    if (!isAddress(collection) || collection.toLowerCase() === "0x0000000000000000000000000000000000000000") { setMessage("Enter a valid non-zero collection contract address."); return; }
    const invalid = validateClaimDraft({ collection, tokenId, statement, contentHash, evidenceURI, validDays });
    if (invalid) { setMessage(invalid); return; }
    const days = Number(validDays);

    setBusy(true);
    try {
      // Config first: never fetch evidence or ask for a signature when the
      // attestation contract is not configured.
      const config = await loadChainConfig();
      if (!config.creatorAttestation) {
        setConfigured(false);
        throw new Error("Creator attestation is not deployed or configured on Base, so claims are not available yet. No evidence was fetched and no signature or transaction was sent.");
      }
      setMessage("Verifying the public evidence document…");
      await verifyEvidenceDocument(evidenceURI, statement, contentHash);
      if (chainId !== BASE_MAINNET) await switchChain(BASE_MAINNET);
      const wallet = new BrowserProvider(provider as never);
      const signer = await wallet.getSigner();
      const creator = await signer.getAddress();
      if (creator.toLowerCase() !== account.toLowerCase()) {
        throw new Error("The wallet account changed. Reconnect the wallet making this claim.");
      }
      const contract = new Contract(config.creatorAttestation, ABI, signer);
      const nonce = await contract.nonces(creator) as bigint;
      const now = Math.floor(Date.now() / 1000);
      const authorization = {
        collection,
        tokenId: tokenId ? BigInt(tokenId) : COLLECTION_WIDE,
        creator,
        statementHash: keccak256(toUtf8Bytes(statement.trim())),
        contentHash: contentHash || ZeroHash,
        evidenceURI,
        nonce,
        deadline: BigInt(now + 15 * 60),
        validUntil: days === 0 ? BigInt(0) : BigInt(now + days * 86400),
      };
      const domain = { ...DOMAIN, verifyingContract: config.creatorAttestation };
      const signature = await signer.signTypedData(domain, TYPES, authorization);
      await contract.attest.staticCall(authorization, signature);
      const tx = await contract.attest(authorization, signature);
      setTxHash(String(tx.hash));
      trackWalletActivity(account, "claim", "Submit creator claim on Base", String(tx.hash));
      setMessage("Claim transaction submitted. Waiting for Base confirmation…");
      const receipt = await waitForReceipt(tx);
      if (!receipt || receipt.status !== 1) throw new Error("The claim transaction was not confirmed successfully.");
      setMessage("Creator claim confirmed on Base. This is a signed authorship claim, not independent proof of authorship.");
    } catch (error) {
      const code = (error as { code?: number } | null)?.code;
      setMessage(code === 4001 ? "The wallet request was rejected." : error instanceof Error ? error.message : "Creator claim failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="border border-line bg-surface p-6 sm:p-8">
      <div className="max-w-2xl">
        <p className="eyebrow">Creator attestation</p>
        <h2 className="mt-3 text-2xl font-semibold">Make an authorship claim.</h2>
        <p className="mt-3 text-sm leading-6 text-body">
          Your wallet signs a scoped statement and an evidence-document URI. A collection-wide claim applies to the collection; entering a token ID limits it to that existing ERC-721 token. A signature proves wallet authorization, not legal identity, copyright ownership or that the claim is true.
        </p>
      </div>

      {!account ? (
        <div className="mt-8 max-w-[420px]">
          <p className="mb-3 text-sm text-body">Connect the wallet making this claim to sign and submit it.</p>
          <WalletButtons />
        </div>
      ) : null}

      {configured === false ? (
        <p role="alert" className="mt-6 border border-line bg-ink/40 p-4 text-sm leading-6 text-gold">
          Claims are not available yet: the creator-attestation contract is not deployed or
          configured on Base. The form below is disabled — no evidence is fetched and nothing
          can be signed or submitted until a reviewed contract address is configured.
        </p>
      ) : configured === null ? (
        <p role="status" className="mt-6 text-sm text-mute">Checking whether creator attestation is configured…</p>
      ) : null}
      <form
        className="mt-8 grid gap-5 sm:grid-cols-2"
        onSubmit={(event) => { event.preventDefault(); void submit(); }}
      >
        <fieldset disabled={configured !== true || busy} className="contents">
        <label className="grid gap-2 text-sm sm:col-span-2">
          <span>Collection contract</span>
          <input id="claim-collection" aria-invalid={messageField(message) === "claim-collection" || undefined} aria-describedby={messageField(message) === "claim-collection" ? "claim-message" : undefined} value={collection} onChange={(event) => setCollection(event.target.value)} placeholder="0x…" spellCheck={false} className="min-w-0 border border-line bg-[#0b0b0b] px-4 py-3 font-mono text-xs outline-none focus:border-line-strong" />
        </label>
        <label className="grid gap-2 text-sm">
          <span>Token ID <span className="text-faint">(optional; blank means collection-wide)</span></span>
          <input id="claim-token-id" aria-invalid={messageField(message) === "claim-token-id" || undefined} aria-describedby={messageField(message) === "claim-token-id" ? "claim-message" : undefined} value={tokenId} onChange={(event) => setTokenId(event.target.value)} inputMode="numeric" placeholder="Leave blank for collection-wide" className="min-w-0 border border-line bg-[#0b0b0b] px-4 py-3 text-sm outline-none focus:border-line-strong" />
        </label>
        <label className="grid gap-2 text-sm">
          <span>Claim expiry</span>
          <select id="claim-expiry" aria-invalid={messageField(message) === "claim-expiry" || undefined} aria-describedby={messageField(message) === "claim-expiry" ? "claim-message" : undefined} value={validDays} onChange={(event) => setValidDays(event.target.value)} className="border border-line bg-[#0b0b0b] px-4 py-3 text-sm outline-none focus:border-line-strong">
            <option value="0">No expiry</option><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option>
          </select>
        </label>
        <label className="grid gap-2 text-sm sm:col-span-2">
          <span>Authorship statement</span>
          <textarea id="claim-statement" aria-invalid={messageField(message) === "claim-statement" || undefined} aria-describedby={messageField(message) === "claim-statement" ? "claim-message" : undefined} value={statement} onChange={(event) => setStatement(event.target.value)} rows={4} maxLength={2000} placeholder="I created the artwork in this collection…" className="resize-y border border-line bg-[#0b0b0b] px-4 py-3 text-sm leading-6 outline-none focus:border-line-strong" />
          <span className="text-right text-[11px] text-faint">{statement.length}/2000</span>
        </label>
        <label className="grid gap-2 text-sm sm:col-span-2">
          <span>Evidence document URI <span className="text-faint">(required: HTTPS, IPFS or Arweave)</span></span>
          <span className="text-[11px] leading-5 text-faint">The public document must contain the exact statement text. If you enter an artwork hash, include the same value in its JSON contentHash field. PLUCO checks this before asking your wallet to sign.</span>
          <input id="claim-evidence" aria-invalid={messageField(message) === "claim-evidence" || undefined} aria-describedby={messageField(message) === "claim-evidence" ? "claim-message" : undefined} value={evidenceURI} onChange={(event) => setEvidenceURI(event.target.value)} placeholder="ipfs://… or https://…" spellCheck={false} maxLength={512} className="min-w-0 border border-line bg-[#0b0b0b] px-4 py-3 font-mono text-xs outline-none focus:border-line-strong" />
        </label>
        <label className="grid gap-2 text-sm sm:col-span-2">
          <span>Artwork content hash <span className="text-faint">(optional SHA-256 / bytes32)</span></span>
          <input id="claim-content-hash" aria-invalid={messageField(message) === "claim-content-hash" || undefined} aria-describedby={messageField(message) === "claim-content-hash" ? "claim-message" : undefined} value={contentHash} onChange={(event) => setContentHash(event.target.value)} placeholder="0x followed by 64 hex characters" spellCheck={false} className="min-w-0 border border-line bg-[#0b0b0b] px-4 py-3 font-mono text-xs outline-none focus:border-line-strong" />
        </label>
        </fieldset>
      </form>

      <div className="mt-6 border border-line bg-[#0b0b0b] p-4 text-xs leading-5 text-mute">
        Connected wallet: <span className="break-all font-mono text-paper">{account ?? "Not connected"}</span>
        <br />Network: {chainId === BASE_MAINNET ? "Base mainnet" : chainId ? "Switch to Base before signing" : "Not connected"}
        <br />Claims are public and permanent transaction history. Do not put private information in the statement.
      </div>
      <button type="button" disabled={busy || !account || configured !== true} onClick={() => void submit()} className="mt-6 inline-flex min-h-11 items-center gap-2 border border-paper bg-paper px-5 py-3 text-sm font-medium text-black disabled:cursor-not-allowed disabled:opacity-50">
        {configured !== true ? "Claims not available yet" : busy ? <><Loader2 size={15} className="animate-spin" aria-hidden="true" /> Processing…</> : <><PenLine size={15} aria-hidden="true" /> Sign and submit claim</>}
      </button>
      {!account ? <p className="mt-2 text-xs text-faint">Connect a wallet above before signing.</p> : null}
      {message ? <p id="claim-message" role={messageIsError(message) ? "alert" : "status"} className="mt-4 break-words text-sm leading-6 text-body">{message}</p> : null}
      {txHash ? <a href={"https://basescan.org/tx/" + txHash} target="_blank" rel="noreferrer" className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm underline underline-offset-4">View transaction <ExternalLink size={13} aria-hidden="true" /></a> : null}
    </section>
  );
}
