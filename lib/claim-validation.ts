/**
 * Validation helpers for creator authorship claims.
 *
 * Evidence URIs are creator-supplied (and, in claim history, read back
 * from onchain events), so they get the same treatment as token
 * metadata: https must be a public host (parsePublicHttpsUrl — no http,
 * no credentials, no localhost/private/reserved literals), ipfs:// must
 * carry a real CID, ar:// must carry a real Arweave transaction id, and
 * fetching goes through fetchPublicText (manual redirects, max 3 hops,
 * every hop re-validated, capped streaming read, no credentials).
 */

import { fetchPublicText, ipfsPath, parsePublicHttpsUrl } from "./market/uri.ts";

export const EVIDENCE_URI_PATTERN = /^(https:\/\/|ipfs:\/\/|ar:\/\/)[^\s]{1,504}$/;
export const CONTENT_HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const MAX_EVIDENCE_BYTES = 1_000_000;
export const MAX_STATEMENT_LENGTH = 2000;
export const MAX_EXPIRY_DAYS = 3650;

export type ClaimDraft = {
  collection: string;
  tokenId: string;
  statement: string;
  contentHash: string;
  evidenceURI: string;
  validDays: string;
};

/** Arweave transaction id: 43 base64url characters, optional path/query after it. */
const ARWEAVE_ID_PATTERN = /^[A-Za-z0-9_-]{43}(?:\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*)?(?:\?[^\s#]*)?$/;

/**
 * Resolve an evidence URI to a fetchable gateway URL; anything that is
 * not a public https URL, a real-CID ipfs:// URI, or a well-formed
 * ar:// URI returns "". This is also the sanitizer for rendering
 * onchain evidence URIs as links: unsafe or malformed URIs stay inert.
 */
export function resolveEvidenceUri(uri: string): string {
  if (typeof uri !== "string") return "";
  const trimmed = uri.trim();
  if (!trimmed || trimmed.length > 512 || /\s/.test(trimmed)) return "";
  if (trimmed.startsWith("ipfs://")) {
    const path = ipfsPath(trimmed);
    return path ? "https://gateway.lighthouse.storage/ipfs/" + path : "";
  }
  if (trimmed.startsWith("ar://")) {
    const id = trimmed.slice(5);
    return ARWEAVE_ID_PATTERN.test(id) ? "https://arweave.net/" + id : "";
  }
  const parsed = parsePublicHttpsUrl(trimmed);
  return parsed ? parsed.toString() : "";
}

/** Sanitized href for an (onchain) evidence URI, or null when it must not be linked. */
export function safeEvidenceHref(uri: string): string | null {
  const resolved = resolveEvidenceUri(uri);
  return resolved ? resolved : null;
}

/**
 * Fetch an evidence document through the public-https guard: manual
 * redirects (max 3 hops, every hop re-validated before requesting it)
 * and a capped streaming read. Throws with a user-facing reason when
 * the URI is unsafe/malformed or the document cannot be read within
 * the 1 MB limit.
 */
export async function fetchEvidenceDocument(uri: string): Promise<string> {
  const url = resolveEvidenceUri(uri);
  if (!url) {
    throw new Error(
      "Provide a public HTTPS, IPFS (real content ID) or Arweave evidence URI."
    );
  }
  const body = await fetchPublicText(url, {
    timeoutMs: 15_000,
    maxBytes: MAX_EVIDENCE_BYTES,
  });
  if (body === null) {
    throw new Error(
      "The public evidence document could not be fetched within the 1 MB verification limit. Check the URI and public CORS access."
    );
  }
  return body;
}

export type EvidenceFields = { statement: string; contentHash: string };

/**
 * Parse an evidence document. JSON documents may carry a statement and a
 * contentHash field; any other body is treated as plain text where the whole
 * document is the statement.
 */
export function parseEvidenceDocument(body: string): EvidenceFields {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    if (parsed && typeof parsed === "object") {
      return {
        statement: typeof parsed.statement === "string" ? parsed.statement : body,
        contentHash: typeof parsed.contentHash === "string" ? parsed.contentHash : "",
      };
    }
  } catch {
    // Plain-text evidence documents use their complete text as the statement.
  }
  return { statement: body, contentHash: "" };
}

/**
 * Check that a fetched evidence body matches the claim. Returns an error
 * message, or null when the document is consistent with the draft.
 */
export function mismatchEvidence(body: string, statement: string, contentHash: string): string | null {
  if (body.length > MAX_EVIDENCE_BYTES) return "Evidence document exceeds the 1 MB verification limit.";
  const doc = parseEvidenceDocument(body);
  if (doc.statement.trim() !== statement.trim()) {
    return "The evidence document statement does not match the statement you entered.";
  }
  if (contentHash && doc.contentHash.toLowerCase() !== contentHash.toLowerCase()) {
    return "The evidence document must include a matching contentHash field when an artwork hash is supplied.";
  }
  return null;
}

/** Validate the claim form before wallet signing. Returns an error message, or null when valid. */
export function validateClaimDraft(draft: ClaimDraft): string | null {
  if (!/^0x[0-9a-fA-F]{40}$/.test(draft.collection) || draft.collection.toLowerCase() === ZERO_ADDRESS) {
    return "Enter a valid collection contract address.";
  }
  if (!draft.statement.trim()) return "Describe the authorship claim.";
  if (draft.statement.length > MAX_STATEMENT_LENGTH) return "Keep the authorship statement to 2000 characters or fewer.";
  if (!resolveEvidenceUri(draft.evidenceURI)) {
    return "Provide a public HTTPS, IPFS (real content ID) or Arweave evidence URI (maximum 512 characters).";
  }
  if (draft.contentHash && !CONTENT_HASH_PATTERN.test(draft.contentHash)) {
    return "Content hash must be a 32-byte hex value.";
  }
  if (draft.tokenId && !/^\d+$/.test(draft.tokenId)) return "Token ID must be a non-negative integer.";
  if (draft.tokenId && BigInt(draft.tokenId) >= (BigInt(1) << BigInt(256)) - BigInt(1)) {
    return "Token ID is out of range; leave it blank for a collection-wide claim.";
  }
  const days = Number(draft.validDays);
  if (!Number.isInteger(days) || days < 0 || days > MAX_EXPIRY_DAYS) {
    return "Expiry must be between 0 and " + MAX_EXPIRY_DAYS + " days.";
  }
  return null;
}
