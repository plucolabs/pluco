import type { Interface } from "ethers";

type ReceiptLog = {
  address?: string;
  topics?: string[];
  data?: string;
};

type MintReceipt = {
  status?: string;
  logs?: ReceiptLog[];
};

type RpcProvider = {
  request(args: { method: string; params?: readonly unknown[] | object }): Promise<unknown>;
};

/**
 * Verify a mint from its receipt alone — historical proof, not current
 * state. The receipt must show a Transfer from the zero address to the
 * recipient on this contract (the mint itself), tied to the metadata URI
 * by the ArtMinted event when the contract emits one. Current ownerOf /
 * tokenURI are deliberately NOT required: the token may since have been
 * transferred or burned, and requiring present ownership would leave a
 * confirmed mint's pending record blocked forever. `provider` is kept
 * for call-site compatibility and is not read.
 */
export async function verifyMintReceipt({
  receipt,
  contractInterface,
  contract,
  recipient,
  metadataUri,
}: {
  receipt: MintReceipt;
  contractInterface: Interface;
  contract: string;
  recipient: string;
  metadataUri: string;
  provider?: RpcProvider;
}): Promise<string> {
  if (receipt.status !== "0x1") {
    throw new Error("The mint transaction did not succeed.");
  }

  const expectedContract = contract.toLowerCase();
  const expectedRecipient = recipient.toLowerCase();
  const mintEvents: Array<{ tokenId: bigint; uri: string }> = [];
  const mintTransfers: Array<{ tokenId: bigint }> = [];

  for (const log of receipt.logs ?? []) {
    if (log.address?.toLowerCase() !== expectedContract || !log.topics || !log.data) continue;
    try {
      const parsed = contractInterface.parseLog({ topics: log.topics, data: log.data });
      if (!parsed) continue;
      if (parsed.name === "ArtMinted") {
        mintEvents.push({ tokenId: BigInt(parsed.args.tokenId), uri: String(parsed.args.uri) });
      }
      if (
        parsed.name === "Transfer" &&
        String(parsed.args.from).toLowerCase() === "0x0000000000000000000000000000000000000000" &&
        String(parsed.args.to).toLowerCase() === expectedRecipient
      ) {
        mintTransfers.push({ tokenId: BigInt(parsed.args.tokenId) });
      }
    } catch {
      // Ignore unrelated logs emitted by other contracts or interfaces.
    }
  }

  const mint = mintEvents.find((event) => event.uri === metadataUri);
  if (mint) {
    const proven = mintTransfers.some((event) => event.tokenId === mint.tokenId);
    if (!proven || mintEvents.filter((event) => event.tokenId === mint.tokenId).length !== 1) {
      throw new Error("The confirmed receipt does not prove that the expected artwork token was minted to this wallet.");
    }
    return mint.tokenId.toString();
  }
  // Contracts without ArtMinted (generic owner-only mint): a single
  // historical Transfer-from-zero to this wallet in our own mint
  // transaction's receipt is the proof. More than one is ambiguous.
  if (mintEvents.length === 0 && mintTransfers.length === 1) {
    return mintTransfers[0].tokenId.toString();
  }
  throw new Error("The confirmed receipt does not contain the expected PLUCO artwork mint event.");
}
