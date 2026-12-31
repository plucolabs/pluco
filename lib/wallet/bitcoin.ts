/**
 * Native Bitcoin primitives for the account's Privy bitcoin-segwit
 * (P2WPKH) wallet.
 *
 * Dependency-free and synchronous (pure TypeScript + Uint8Array) so it
 * runs in the browser and in unit tests. The Privy web SDK exposes no
 * sendTransaction/signPSBT for Bitcoin: it signs raw hashes with
 * useSignRawHash. Everything here computes the BIP143 SegWit v0
 * signature hashes for our own P2WPKH inputs, converts the signature
 * Privy returns to DER (low-S), assembles the final witness and
 * serializes the raw transaction, which is then broadcast through
 * mempool.space.
 *
 * Safety rules enforced before signing:
 * - only mainnet Bitcoin addresses (P2WPKH/P2WSH/P2TR/P2PKH/P2SH);
 * - every input must be P2WPKH owned by THIS wallet's public key
 *   (scriptPubKey == OP_0 <hash160(pubkey)>), from its witness_utxo /
 *   non_witness_utxo in the PSBT;
 * - only SIGHASH_ALL (0x01) inputs;
 * - outputs are never modified, dust outputs are rejected, and the
 *   transaction fee must be positive and bounded;
 * - BIP143 sighashes are verified against the official BIP143 vector in
 *   tests/bitcoin.test.mjs.
 */

// ---------------------------------------------------------------------------
// Constants and bytes
// ---------------------------------------------------------------------------

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const BECH32_CONST = 1;
const BECH32M_CONST = 0x2bc830a3;
const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error("Invalid hex string.");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/** SHA-256 (FIPS 180-4), synchronous, Uint8Array in and out. */
export function sha256(data: Uint8Array): Uint8Array {
  const length = data.length;
  const bitLength = length * 8;
  const paddedLength = Math.ceil((length + 9) / 64) * 64;
  const buffer = new Uint8Array(paddedLength);
  buffer.set(data, 0);
  buffer[length] = 0x80;
  const view = new DataView(buffer.buffer);
  const highBits = Math.floor(bitLength / 0x100000000);
  view.setUint32(paddedLength - 8, highBits, false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);

  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = hash[0], b = hash[1], c = hash[2], d = hash[3];
    let e = hash[4], f = hash[5], g = hash[6], h = hash[7];
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i += 1) outView.setUint32(i * 4, hash[i], false);
  return out;
}

export function hash256(data: Uint8Array): Uint8Array {
  return sha256(sha256(data));
}

// RIPEMD-160 (for HASH160 = RIPEMD160(SHA256(x))).
const RL = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
  7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8,
  3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12,
  1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2,
  4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13,
];
const RR = [
  5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12,
  6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2,
  15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13,
  8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14,
  12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11,
];
const SL = [
  11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8,
  7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12,
  11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5,
  11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12,
  9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6,
];
const SR = [
  8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6,
  9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11,
  9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5,
  15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8,
  8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11,
];

function rotl32(value: number, bits: number): number {
  return (value << bits) | (value >>> (32 - bits));
}

function ripemd160F(j: number, x: number, y: number, z: number): number {
  if (j < 16) return x ^ y ^ z;
  if (j < 32) return (x & y) | (~x & z);
  if (j < 48) return (x | ~y) ^ z;
  if (j < 64) return (x & z) | (y & ~z);
  return x ^ (y | ~z);
}

function ripemd160K(j: number): number {
  if (j < 16) return 0x00000000;
  if (j < 32) return 0x5a827999;
  if (j < 48) return 0x6ed9eba1;
  if (j < 64) return 0x8f1bbcdc;
  return 0xa953fd4e;
}

function ripemd160Kp(j: number): number {
  if (j < 16) return 0x50a28be6;
  if (j < 32) return 0x5c4dd124;
  if (j < 48) return 0x6d703ef3;
  if (j < 64) return 0x7a6d76e9;
  return 0x00000000;
}

/** RIPEMD-160, synchronous, Uint8Array in and out. */
export function ripemd160(data: Uint8Array): Uint8Array {
  const length = data.length;
  const bitLength = length * 8;
  const paddedLength = Math.ceil((length + 9) / 64) * 64;
  const buffer = new Uint8Array(paddedLength);
  buffer.set(data, 0);
  buffer[length] = 0x80;
  const view = new DataView(buffer.buffer);
  // RIPEMD-160 appends the message bit length as a little-endian 64-bit
  // integer: low 32 bits first, then high 32 bits.
  view.setUint32(paddedLength - 8, bitLength >>> 0, true);
  view.setUint32(paddedLength - 4, Math.floor(bitLength / 0x100000000), true);

  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const x = new Uint32Array(16);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) x[i] = view.getUint32(offset + i * 4, true);
    let al = h0, bl = h1, cl = h2, dl = h3, el = h4;
    let ar = h0, br = h1, cr = h2, dr = h3, er = h4;
    for (let j = 0; j < 80; j += 1) {
      const tl = (al + ripemd160F(j, bl, cl, dl) + x[RL[j]] + ripemd160K(j)) >>> 0;
      const tlShifted = (rotl32(tl, SL[j]) + el) >>> 0;
      al = el; el = dl; dl = rotl32(cl, 10); cl = bl; bl = tlShifted;

      const tr = (ar + ripemd160F(79 - j, br, cr, dr) + x[RR[j]] + ripemd160Kp(j)) >>> 0;
      const trShifted = (rotl32(tr, SR[j]) + er) >>> 0;
      ar = er; er = dr; dr = rotl32(cr, 10); cr = br; br = trShifted;
    }
    const t = (h1 + cl + dr) >>> 0;
    h1 = (h2 + dl + er) >>> 0;
    h2 = (h3 + el + ar) >>> 0;
    h3 = (h4 + al + br) >>> 0;
    h4 = (h0 + bl + cr) >>> 0;
    h0 = t;
  }
  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, true);
  outView.setUint32(4, h1, true);
  outView.setUint32(8, h2, true);
  outView.setUint32(12, h3, true);
  outView.setUint32(16, h4, true);
  return out;
}

export function hash160(data: Uint8Array): Uint8Array {
  return ripemd160(sha256(data));
}

// ---------------------------------------------------------------------------
// Addresses: base58check and bech32/bech32m (mainnet only)
// ---------------------------------------------------------------------------

function convertBits(data: number[], from: number, to: number, pad: boolean): number[] | null {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  const maxv = (1 << to) - 1;
  for (const value of data) {
    if (value < 0 || value >> from !== 0) return null;
    acc = (acc << from) | value;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >> bits) & maxv);
    }
  }
  if (pad) {
    if (bits > 0) out.push((acc << (to - bits)) & maxv);
  } else if (bits >= from || ((acc << (to - bits)) & maxv) !== 0) {
    return null;
  }
  return out;
}

function bech32Polymod(values: number[]): number {
  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const value of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i += 1) {
      if ((top >>> i) & 1) chk ^= generators[i];
    }
  }
  return chk >>> 0;
}

function bech32HrpExpand(hrp: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < hrp.length; i += 1) out.push(hrp.charCodeAt(i) >> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i += 1) out.push(hrp.charCodeAt(i) & 31);
  return out;
}

function bech32CreateChecksum(hrp: string, data: number[], encoding: typeof BECH32_CONST | typeof BECH32M_CONST): number[] {
  const values = [...bech32HrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0];
  const mod = bech32Polymod(values) ^ encoding;
  const out: number[] = [];
  for (let i = 0; i < 6; i += 1) out.push((mod >> (5 * (5 - i))) & 31);
  return out;
}

function bech32Decode(address: string): { hrp: string; data: number[]; encoding: number } | null {
  if (address.length < 8 || address.length > 90) return null;
  if (address !== address.toLowerCase() && address !== address.toUpperCase()) return null;
  const lower = address.toLowerCase();
  const separator = lower.lastIndexOf("1");
  if (separator < 1 || separator + 7 > lower.length) return null;
  const hrp = lower.slice(0, separator);
  const dataPart = lower.slice(separator + 1);
  const data: number[] = [];
  for (const char of dataPart) {
    const value = BECH32_CHARSET.indexOf(char);
    if (value === -1) return null;
    data.push(value);
  }
  if (data.length < 6) return null;
  const payload = data.slice(0, -6);
  const polymod = bech32Polymod([...bech32HrpExpand(hrp), ...data]);
  let encoding: number;
  if (polymod === BECH32_CONST) encoding = BECH32_CONST;
  else if (polymod === BECH32M_CONST) encoding = BECH32M_CONST;
  else return null;
  return { hrp, data: payload, encoding };
}

function bech32Encode(hrp: string, data: number[], encoding: typeof BECH32_CONST | typeof BECH32M_CONST): string {
  const combined = [...data, ...bech32CreateChecksum(hrp, data, encoding)];
  return hrp + "1" + combined.map((value) => BECH32_CHARSET[value]).join("");
}

function base58Decode(text: string): Uint8Array | null {
  if (!text.length) return null;
  let value = 0n;
  for (const char of text) {
    const index = BASE58_ALPHABET.indexOf(char);
    if (index === -1) return null;
    value = value * 58n + BigInt(index);
  }
  const bytes: number[] = [];
  while (value > 0n) {
    bytes.unshift(Number(value & 0xffn));
    value >>= 8n;
  }
  for (let i = 0; i < text.length && text[i] === "1"; i += 1) bytes.unshift(0);
  return Uint8Array.from(bytes);
}

export type DecodedBitcoinAddress = {
  type: BitcoinAddressType;
  /** 20-byte hash (P2PKH/P2SH/P2WPKH) or 32-byte witness program (P2WSH/P2TR). */
  program: Uint8Array;
};

export type BitcoinAddressType = "p2wpkh" | "p2wsh" | "p2tr" | "p2pkh" | "p2sh";

/** Decode a mainnet Bitcoin address; returns null for anything else. */
export function decodeBitcoinAddress(address: string): DecodedBitcoinAddress | null {
  if (typeof address !== "string") return null;
  const trimmed = address.trim();
  if (!trimmed) return null;

  // Witness addresses (bc1...)
  if (/^(bc|BC)1/.test(trimmed)) {
    const decoded = bech32Decode(trimmed);
    if (!decoded || decoded.hrp !== "bc" || decoded.data.length < 1) return null;
    const version = decoded.data[0];
    if (version < 0 || version > 16) return null;
    const programBits = convertBits(decoded.data.slice(1), 5, 8, false);
    if (!programBits || programBits.length < 2 || programBits.length > 40) return null;
    const program = Uint8Array.from(programBits);
    if (version === 0) {
      if (decoded.encoding !== BECH32_CONST) return null;
      if (program.length === 20) return { type: "p2wpkh", program };
      if (program.length === 32) return { type: "p2wsh", program };
      return null;
    }
    if (decoded.encoding !== BECH32M_CONST) return null;
    if (version === 1 && program.length === 32) return { type: "p2tr", program };
    return null;
  }

  // Base58Check (1... / 3...)
  const raw = base58Decode(trimmed);
  if (!raw || raw.length !== 25) return null;
  const payload = raw.slice(0, 21);
  const checksum = raw.slice(21);
  if (!equalBytes(checksum, hash256(payload).slice(0, 4))) return null;
  const version = payload[0];
  const program = payload.slice(1);
  if (version === 0x00) return { type: "p2pkh", program };
  if (version === 0x05) return { type: "p2sh", program };
  return null;
}

export function isValidBitcoinAddress(address: string): boolean {
  return decodeBitcoinAddress(address) !== null;
}

/** scriptPubKey for a mainnet Bitcoin address. Throws with a clear message if invalid. */
export function bitcoinAddressScript(address: string): Uint8Array {
  const decoded = decodeBitcoinAddress(address);
  if (!decoded) {
    throw new Error("Enter a valid mainnet Bitcoin address (bc1…, 1… or 3…). Testnet and unsupported address types are not accepted.");
  }
  switch (decoded.type) {
    case "p2wpkh":
      return concatBytes(Uint8Array.from([0x00, 0x14]), decoded.program);
    case "p2wsh":
      return concatBytes(Uint8Array.from([0x00, 0x20]), decoded.program);
    case "p2tr":
      return concatBytes(Uint8Array.from([0x51, 0x20]), decoded.program);
    case "p2pkh":
      return concatBytes(Uint8Array.from([0x76, 0xa9, 0x14]), decoded.program, Uint8Array.from([0x88, 0xac]));
    case "p2sh":
      return concatBytes(Uint8Array.from([0xa9, 0x14]), decoded.program, Uint8Array.from([0x87]));
  }
}

export function encodeSegwitAddress(version: number, program: Uint8Array, hrp = "bc"): string {
  if (!Number.isInteger(version) || version < 0 || version > 16) throw new Error("Invalid witness version.");
  const bits = convertBits(Array.from(program), 8, 5, true);
  if (!bits) throw new Error("Invalid witness program.");
  const encoding = version === 0 ? BECH32_CONST : BECH32M_CONST;
  return bech32Encode(hrp, [version, ...bits], encoding);
}

/** Minimal dust threshold (sats) for an output script. Unknown scripts return 0 (no check). */
export function dustLimitForScript(script: Uint8Array): bigint {
  if (script.length === 22 && script[0] === 0x00 && script[1] === 0x14) return 294n; // P2WPKH
  if (script.length === 34 && script[0] === 0x00 && script[1] === 0x20) return 330n; // P2WSH
  if (script.length === 34 && script[0] === 0x51 && script[1] === 0x20) return 330n; // P2TR
  if (script.length === 23 && script[0] === 0xa9 && script[1] === 0x14) return 540n; // P2SH
  if (script.length === 25 && script[0] === 0x76 && script[1] === 0xa9) return 546n; // P2PKH
  return 0n;
}

function isOpReturn(script: Uint8Array): boolean {
  return script.length > 0 && script[0] === 0x6a;
}

// ---------------------------------------------------------------------------
// P2WPKH keys and scripts
// ---------------------------------------------------------------------------

/** Validate a compressed secp256k1 public key (33 bytes, 02/03 prefix). */
export function checkedBitcoinPublicKey(publicKeyHex: string): Uint8Array {
  const clean = String(publicKeyHex || "").trim().replace(/^0x/i, "");
  if (!/^(02|03)[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error("The Bitcoin wallet public key is missing or not a compressed secp256k1 key.");
  }
  return hexToBytes(clean);
}

export function p2wpkhScript(publicKeyHex: string): Uint8Array {
  const key = checkedBitcoinPublicKey(publicKeyHex);
  return concatBytes(Uint8Array.from([0x00, 0x14]), hash160(key));
}

/** Native SegWit v0 (P2WPKH) address for a compressed public key. */
export function p2wpkhAddress(publicKeyHex: string): string {
  const key = checkedBitcoinPublicKey(publicKeyHex);
  return encodeSegwitAddress(0, hash160(key));
}

/** True when the public key produces the given P2WPKH address. */
export function bitcoinKeyMatchesAddress(publicKeyHex: string, address: string): boolean {
  try {
    const decoded = decodeBitcoinAddress(address);
    if (!decoded || decoded.type !== "p2wpkh") return false;
    return equalBytes(hash160(checkedBitcoinPublicKey(publicKeyHex)), decoded.program);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Transaction model, serialization and parsing
// ---------------------------------------------------------------------------

export type BtcTxInput = {
  /** Display-order txid (64 hex chars, big-endian as explorers show it). */
  txid: string;
  vout: number;
  sequence: number;
  /** Only non-empty for parsed prevout transactions (nonWitnessUtxo). */
  scriptSig?: Uint8Array;
};

export type BtcTxOutput = {
  value: bigint;
  script: Uint8Array;
};

export type BtcTx = {
  version: number;
  inputs: BtcTxInput[];
  outputs: BtcTxOutput[];
  lockTime: number;
};

export class ByteReader {
  private offset = 0;
  private readonly view: DataView;
  private readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get remaining(): number {
    return this.bytes.length - this.offset;
  }
  readU8(): number {
    if (this.remaining < 1) throw new Error("Unexpected end of transaction data.");
    return this.bytes[this.offset++];
  }
  readU32LE(): number {
    if (this.remaining < 4) throw new Error("Unexpected end of transaction data.");
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }
  readU64LE(): bigint {
    if (this.remaining < 8) throw new Error("Unexpected end of transaction data.");
    const value = this.view.getBigUint64(this.offset, true);
    this.offset += 8;
    return value;
  }
  readBytes(length: number): Uint8Array {
    if (length < 0 || this.remaining < length) throw new Error("Unexpected end of transaction data.");
    const out = this.bytes.slice(this.offset, this.offset + length);
    this.offset += length;
    return out;
  }
  readVarInt(): number {
    const first = this.readU8();
    if (first < 0xfd) return first;
    if (first === 0xfd) {
      const value = this.readU8() | (this.readU8() << 8);
      return value;
    }
    if (first === 0xfe) {
      return this.readU32LE();
    }
    const big = this.readU64LE();
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Variable length is too large.");
    return Number(big);
  }
  readVarBytes(): Uint8Array {
    return this.readBytes(this.readVarInt());
  }
}

function u32LE(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, true);
  return out;
}

function u64LE(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, value, true);
  return out;
}

export function varIntLength(value: number): number {
  if (!Number.isInteger(value) || value < 0) throw new Error("Invalid length.");
  if (value < 0xfd) return 1;
  if (value <= 0xffff) return 3;
  if (value <= 0xffffffff) return 5;
  return 9;
}

export function encodeVarInt(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0) throw new Error("Invalid length.");
  if (value < 0xfd) return Uint8Array.from([value]);
  if (value <= 0xffff) return Uint8Array.from([0xfd, value & 0xff, (value >> 8) & 0xff]);
  if (value <= 0xffffffff) return concatBytes(Uint8Array.from([0xfe]), u32LE(value));
  return concatBytes(Uint8Array.from([0xff]), u64LE(BigInt(value)));
}

function txidToBytes(txid: string): Uint8Array {
  if (!/^[0-9a-fA-F]{64}$/.test(txid)) throw new Error("Invalid transaction id.");
  return hexToBytes(txid).reverse();
}

export function serializeTxLegacy(tx: BtcTx): Uint8Array {
  const chunks: Uint8Array[] = [u32LE(tx.version), encodeVarInt(tx.inputs.length)];
  for (const input of tx.inputs) {
    chunks.push(txidToBytes(input.txid), u32LE(input.vout));
    const scriptSig = input.scriptSig ?? new Uint8Array(0);
    chunks.push(encodeVarInt(scriptSig.length), scriptSig, u32LE(input.sequence));
  }
  chunks.push(encodeVarInt(tx.outputs.length));
  for (const output of tx.outputs) {
    chunks.push(u64LE(output.value), encodeVarInt(output.script.length), output.script);
  }
  chunks.push(u32LE(tx.lockTime));
  return concatBytes(...chunks);
}

/** Legacy serialization without witness is what the txid commits to. */
export function txidOf(tx: BtcTx): string {
  return bytesToHex(hash256(serializeTxLegacy(tx)).reverse());
}

export function serializeTxWithWitness(tx: BtcTx, witnesses: Uint8Array[][]): Uint8Array {
  if (witnesses.length !== tx.inputs.length) throw new Error("Witness count does not match inputs.");
  const chunks: Uint8Array[] = [u32LE(tx.version), Uint8Array.from([0x00, 0x01]), encodeVarInt(tx.inputs.length)];
  for (const input of tx.inputs) {
    const scriptSig = input.scriptSig ?? new Uint8Array(0);
    chunks.push(txidToBytes(input.txid), u32LE(input.vout), encodeVarInt(scriptSig.length), scriptSig, u32LE(input.sequence));
  }
  chunks.push(encodeVarInt(tx.outputs.length));
  for (const output of tx.outputs) {
    chunks.push(u64LE(output.value), encodeVarInt(output.script.length), output.script);
  }
  for (const stack of witnesses) {
    chunks.push(encodeVarInt(stack.length));
    for (const item of stack) chunks.push(encodeVarInt(item.length), item);
  }
  chunks.push(u32LE(tx.lockTime));
  return concatBytes(...chunks);
}

/** Parse a raw transaction (legacy or segwit). Used for PSBT unsigned tx and nonWitnessUtxo. */
export function parseTxBytes(bytes: Uint8Array): BtcTx {
  const reader = new ByteReader(bytes);
  const version = reader.readU32LE();
  let inputCount = reader.readVarInt();
  let segwit = false;
  if (inputCount === 0) {
    const flag = reader.readU8();
    if (flag !== 0x01) throw new Error("Unsupported transaction witness flag.");
    segwit = true;
    inputCount = reader.readVarInt();
  }
  if (inputCount <= 0 || inputCount > 100_000) throw new Error("Invalid transaction input count.");
  const inputs: BtcTxInput[] = [];
  for (let i = 0; i < inputCount; i += 1) {
    const txidBytes = reader.readBytes(32).slice().reverse();
    const txid = bytesToHex(txidBytes);
    const vout = reader.readU32LE();
    const scriptSig = reader.readVarBytes();
    const sequence = reader.readU32LE();
    inputs.push({ txid, vout, sequence, scriptSig });
  }
  const outputCount = reader.readVarInt();
  if (outputCount <= 0 || outputCount > 100_000) throw new Error("Invalid transaction output count.");
  const outputs: BtcTxOutput[] = [];
  for (let i = 0; i < outputCount; i += 1) {
    const value = reader.readU64LE();
    const script = reader.readVarBytes();
    outputs.push({ value, script });
  }
  if (segwit) {
    for (let i = 0; i < inputCount; i += 1) {
      const items = reader.readVarInt();
      for (let j = 0; j < items; j += 1) reader.readVarBytes();
    }
  }
  const lockTime = reader.readU32LE();
  if (reader.remaining !== 0) throw new Error("Trailing bytes after transaction.");
  return { version, inputs, outputs, lockTime };
}

export function parseTxHex(hex: string): BtcTx {
  return parseTxBytes(hexToBytes(hex));
}

// ---------------------------------------------------------------------------
// BIP143 SegWit v0 signature hash (SIGHASH_ALL, plus the other legacy types)
// ---------------------------------------------------------------------------

export const SIGHASH_ALL = 0x01;

export function p2wpkhScriptCode(publicKeyHex: string): Uint8Array {
  const key = checkedBitcoinPublicKey(publicKeyHex);
  return concatBytes(Uint8Array.from([0x76, 0xa9, 0x14]), hash160(key), Uint8Array.from([0x88, 0xac]));
}

/**
 * BIP143 signature hash. `scriptCode` is the script WITHOUT any length
 * prefix (for P2WPKH: 76a914<20-byte pubkey hash>88ac).
 */
export function sighashBip143(
  tx: BtcTx,
  inputIndex: number,
  scriptCode: Uint8Array,
  valueSats: bigint,
  sighashType: number = SIGHASH_ALL,
): Uint8Array {
  if (!Number.isInteger(inputIndex) || inputIndex < 0 || inputIndex >= tx.inputs.length) {
    throw new Error("Input index out of range.");
  }
  if (!Number.isInteger(sighashType) || sighashType < 0 || sighashType > 0xff) {
    throw new Error("Invalid sighash type.");
  }
  const anyoneCanPay = (sighashType & 0x80) !== 0;
  const baseType = sighashType & 0x1f;
  if (baseType !== 0x01 && baseType !== 0x02 && baseType !== 0x03) {
    throw new Error("Unsupported sighash type. Only ALL, NONE and SINGLE are defined.");
  }
  const zero32 = new Uint8Array(32);

  let hashPrevouts: Uint8Array = zero32;
  if (!anyoneCanPay) {
    const outs: Uint8Array[] = [];
    for (const input of tx.inputs) outs.push(txidToBytes(input.txid), u32LE(input.vout));
    hashPrevouts = hash256(concatBytes(...outs));
  }
  let hashSequence: Uint8Array = zero32;
  if (!anyoneCanPay && baseType !== 0x03 && baseType !== 0x02) {
    hashSequence = hash256(concatBytes(...tx.inputs.map((input) => u32LE(input.sequence))));
  }
  let hashOutputs: Uint8Array = zero32;
  if (baseType !== 0x03 && baseType !== 0x02) {
    hashOutputs = hash256(concatBytes(...tx.outputs.map((output) => concatBytes(u64LE(output.value), encodeVarInt(output.script.length), output.script))));
  } else if (baseType === 0x03 && inputIndex < tx.outputs.length) {
    const output = tx.outputs[inputIndex];
    hashOutputs = hash256(concatBytes(u64LE(output.value), encodeVarInt(output.script.length), output.script));
  }

  const input = tx.inputs[inputIndex];
  const preimage = concatBytes(
    u32LE(tx.version),
    hashPrevouts,
    hashSequence,
    txidToBytes(input.txid),
    u32LE(input.vout),
    encodeVarInt(scriptCode.length),
    scriptCode,
    u64LE(valueSats),
    u32LE(input.sequence),
    hashOutputs,
    u32LE(tx.lockTime),
    u32LE(sighashType),
  );
  return hash256(preimage);
}

// ---------------------------------------------------------------------------
// ECDSA signature encoding (Privy raw sign -> DER, low-S)
// ---------------------------------------------------------------------------

function minimalDerInteger(value: bigint): Uint8Array {
  if (value <= 0n) throw new Error("Invalid signature value.");
  let hex = value.toString(16);
  if (hex.length % 2 !== 0) hex = "0" + hex;
  let bytes = hexToBytes(hex);
  if ((bytes[0] & 0x80) !== 0) bytes = concatBytes(Uint8Array.from([0x00]), bytes);
  return concatBytes(Uint8Array.from([0x02, bytes.length]), bytes);
}

function derEncodeLowS(r: bigint, s: bigint): Uint8Array {
  if (r <= 0n || r >= SECP256K1_N || s <= 0n || s >= SECP256K1_N) {
    throw new Error("The wallet returned an invalid ECDSA signature.");
  }
  const lowS = s > SECP256K1_N / 2n ? SECP256K1_N - s : s;
  const body = concatBytes(minimalDerInteger(r), minimalDerInteger(lowS));
  return concatBytes(Uint8Array.from([0x30, body.length]), body);
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value;
}

function parseDerSignature(bytes: Uint8Array): { r: bigint; s: bigint } {
  if (bytes.length < 8 || bytes[0] !== 0x30) throw new Error("The wallet returned an invalid signature.");
  if (bytes[1] !== bytes.length - 2) throw new Error("The wallet returned an invalid signature.");
  let offset = 2;
  if (bytes[offset] !== 0x02) throw new Error("The wallet returned an invalid signature.");
  const rLen = bytes[offset + 1];
  offset += 2;
  if (rLen < 1 || offset + rLen >= bytes.length) throw new Error("The wallet returned an invalid signature.");
  const rBytes = bytes.slice(offset, offset + rLen);
  offset += rLen;
  if (bytes[offset] !== 0x02) throw new Error("The wallet returned an invalid signature.");
  const sLen = bytes[offset + 1];
  offset += 2;
  if (sLen < 1 || offset + sLen !== bytes.length) throw new Error("The wallet returned an invalid signature.");
  const sBytes = bytes.slice(offset, offset + sLen);
  if ((rBytes[0] & 0x80) !== 0 || (sBytes[0] & 0x80) !== 0) throw new Error("The wallet returned an invalid signature.");
  return { r: bytesToBigInt(rBytes), s: bytesToBigInt(sBytes) };
}

/**
 * Convert the signature Privy's raw sign returns (0x-prefixed hex: a
 * 64-byte compact r||s, a 65-byte r||s||v, or an already-DER signature)
 * into a strict-DER low-S ECDSA signature (without the sighash byte).
 */
export function normalizeSignatureToDer(signatureHex: string): Uint8Array {
  if (typeof signatureHex !== "string" || !signatureHex.trim()) {
    throw new Error("The wallet returned an empty signature.");
  }
  let bytes: Uint8Array;
  try {
    bytes = hexToBytes(signatureHex.trim());
  } catch {
    throw new Error("The wallet returned an unreadable signature.");
  }
  if (bytes.length >= 2 && bytes[0] === 0x30) {
    const { r, s } = parseDerSignature(bytes);
    return derEncodeLowS(r, s);
  }
  let compact: Uint8Array | null = null;
  if (bytes.length === 64) compact = bytes;
  else if (bytes.length === 65) {
    const last = bytes[64];
    // Recoverable-key convention: v is 0/1 or 27/28; some signers return 27/28/29/30 (compressed).
    if ([0, 1, 27, 28, 29, 30].includes(last)) compact = bytes.slice(0, 64);
  }
  if (!compact) throw new Error("The wallet returned an unsupported signature format.");
  const r = bytesToBigInt(compact.slice(0, 32));
  const s = bytesToBigInt(compact.slice(32, 64));
  return derEncodeLowS(r, s);
}

// ---------------------------------------------------------------------------
// PSBT parsing (BIP174, v0 only) and LI.FI routes
// ---------------------------------------------------------------------------

export type PsbtInputInfo = {
  witnessUtxo: { value: bigint; script: Uint8Array } | null;
  nonWitnessUtxo: BtcTx | null;
  sighashType: number | null;
  hasPartialSig: boolean;
  hasFinalScript: boolean;
};

export type ParsedPsbt = {
  tx: BtcTx;
  inputs: PsbtInputInfo[];
};

function parseWitnessUtxo(bytes: Uint8Array): { value: bigint; script: Uint8Array } {
  const reader = new ByteReader(bytes);
  const value = reader.readU64LE();
  const script = reader.readVarBytes();
  if (reader.remaining !== 0) throw new Error("Invalid witness UTXO in Bitcoin transaction.");
  return { value, script };
}

/** Parse a BIP174 PSBT (hex, optional 0x prefix). Rejects v2, duplicate keys and trailing bytes. */
export function parsePsbt(psbtHex: string): ParsedPsbt {
  let bytes: Uint8Array;
  try {
    bytes = hexToBytes(String(psbtHex || "").trim());
  } catch {
    throw new Error("The Bitcoin transaction data is not valid hex.");
  }
  if (bytes.length < 10 || bytes[0] !== 0x70 || bytes[1] !== 0x73 || bytes[2] !== 0x62 || bytes[3] !== 0x74 || bytes[4] !== 0xff) {
    throw new Error("The Bitcoin transaction data is not a PSBT.");
  }
  const reader = new ByteReader(bytes);
  reader.readBytes(5);

  let unsignedTx: BtcTx | null = null;
  const globalKeys = new Set<string>();
  let version = 0;
  // Global map
  for (;;) {
    const keyLen = reader.readVarInt();
    if (keyLen === 0) break;
    const key = reader.readBytes(keyLen);
    const value = reader.readVarBytes();
    const keyType = key[0];
    const keyHex = bytesToHex(key);
    if (globalKeys.has(keyHex)) throw new Error("The Bitcoin transaction has duplicate PSBT keys.");
    globalKeys.add(keyHex);
    if (keyType === 0x00) {
      if (key.length !== 1) throw new Error("Invalid PSBT unsigned transaction key.");
      if (unsignedTx) throw new Error("The Bitcoin transaction has more than one unsigned transaction.");
      unsignedTx = parseTxBytes(value);
    } else if (keyType === 0xfb) {
      if (key.length !== 1 || value.length !== 4) throw new Error("Invalid PSBT version.");
      version = new ByteReader(value).readU32LE();
    }
  }
  if (version !== 0) throw new Error("Only PSBT version 0 is supported.");
  if (!unsignedTx) throw new Error("The Bitcoin transaction has no unsigned transaction.");
  for (const input of unsignedTx.inputs) {
    if (input.scriptSig && input.scriptSig.length > 0) {
      throw new Error("The Bitcoin transaction already has script signatures; it cannot be prepared here.");
    }
  }

  const inputs: PsbtInputInfo[] = [];
  for (let i = 0; i < unsignedTx.inputs.length; i += 1) {
    const info: PsbtInputInfo = {
      witnessUtxo: null,
      nonWitnessUtxo: null,
      sighashType: null,
      hasPartialSig: false,
      hasFinalScript: false,
    };
    const seen = new Set<string>();
    for (;;) {
      const keyLen = reader.readVarInt();
      if (keyLen === 0) break;
      const key = reader.readBytes(keyLen);
      const value = reader.readVarBytes();
      const keyType = key[0];
      const keyHex = bytesToHex(key);
      if (seen.has(keyHex)) throw new Error("The Bitcoin transaction has duplicate PSBT input keys.");
      seen.add(keyHex);
      if (keyType === 0x00) {
        if (key.length !== 1) throw new Error("Invalid PSBT previous transaction key.");
        info.nonWitnessUtxo = parseTxBytes(value);
      } else if (keyType === 0x01) {
        if (key.length !== 1) throw new Error("Invalid PSBT witness UTXO key.");
        info.witnessUtxo = parseWitnessUtxo(value);
      } else if (keyType === 0x03) {
        if (key.length !== 1 || value.length !== 4) throw new Error("Invalid PSBT sighash type.");
        info.sighashType = new ByteReader(value).readU32LE();
      } else if (keyType === 0x02) {
        info.hasPartialSig = true;
      } else if (keyType === 0x07 || keyType === 0x08) {
        info.hasFinalScript = true;
      }
    }
    inputs.push(info);
  }

  // Output maps (skipped, but consumed to validate structure).
  for (let i = 0; i < unsignedTx.outputs.length; i += 1) {
    const seen = new Set<string>();
    for (;;) {
      const keyLen = reader.readVarInt();
      if (keyLen === 0) break;
      const key = reader.readBytes(keyLen);
      reader.readVarBytes();
      const keyHex = bytesToHex(key);
      if (seen.has(keyHex)) throw new Error("The Bitcoin transaction has duplicate PSBT output keys.");
      seen.add(keyHex);
    }
  }
  if (reader.remaining !== 0) throw new Error("Unexpected trailing data after the PSBT.");
  return { tx: unsignedTx, inputs };
}

export type BitcoinPsbtOutput = {
  valueSats: bigint;
  /** Full scriptPubKey hex, so the review can show exactly where sats go. */
  scriptHex: string;
  /** Output pays this wallet's own P2WPKH script (change). */
  isChange: boolean;
  isOpReturn: boolean;
};

export type BitcoinPsbtSummary = {
  inputCount: number;
  totalInSats: bigint;
  totalOutSats: bigint;
  feeSats: bigint;
  /** Sum of outputs paying this wallet back (change). */
  changeSats: bigint;
  /** What actually leaves the wallet: totalInSats - changeSats. */
  netDebitSats: bigint;
  outputs: BitcoinPsbtOutput[];
};

const MAX_BITCOIN_CONSENSUS_SATS = 21_000_000n * 100_000_000n;
/** A route or send must never burn more than this in miner fees (0.001 BTC) in this wallet. */
export const MAX_BITCOIN_FEE_SATS = 100_000n;

function outputScriptDustCheck(script: Uint8Array, value: bigint): void {
  if (isOpReturn(script)) return;
  const dust = dustLimitForScript(script);
  if (dust > 0n && value < dust) {
    throw new Error("The Bitcoin transaction contains an output below the dust limit, so it would be rejected by the network.");
  }
}

/**
 * Validate a PSBT created for this wallet's P2WPKH key: every input
 * must be owned by this wallet, SIGHASH_ALL only, outputs sane and fee
 * positive and bounded. Returns the fee summary. Never modifies it.
 */
export function validatePsbtForP2wpkh(psbtHex: string, address: string, publicKeyHex: string, feeCapSats: bigint = MAX_BITCOIN_FEE_SATS): BitcoinPsbtSummary & { psbt: ParsedPsbt; scriptCode: Uint8Array } {
  if (!bitcoinKeyMatchesAddress(publicKeyHex, address)) {
    throw new Error("This Bitcoin address does not match the wallet's signing key, so the transaction cannot be signed here.");
  }
  const script = p2wpkhScript(publicKeyHex);
  const scriptCode = p2wpkhScriptCode(publicKeyHex);
  const psbt = parsePsbt(psbtHex);
  if (psbt.tx.inputs.length === 0 || psbt.tx.outputs.length === 0) {
    throw new Error("The Bitcoin transaction is empty.");
  }
  if (psbt.tx.inputs.length > MAX_BITCOIN_INPUTS) {
    throw new Error(
      "This Bitcoin transaction spends " + psbt.tx.inputs.length + " inputs, above this wallet's " +
      MAX_BITCOIN_INPUTS + "-input safety limit (its UTXOs could not all be locked). Nothing was signed.",
    );
  }
  let totalIn = 0n;
  for (let i = 0; i < psbt.tx.inputs.length; i += 1) {
    const txIn = psbt.tx.inputs[i];
    const info = psbt.inputs[i];
    if (!info) throw new Error("The Bitcoin transaction is missing input data.");
    let utxo = info.witnessUtxo;
    if (!utxo && info.nonWitnessUtxo) {
      const prev = info.nonWitnessUtxo;
      if (prev.inputs.length === 0 || txIn.vout >= prev.outputs.length) {
        throw new Error("The Bitcoin transaction references an output that does not exist in its previous transaction.");
      }
      const prevTxid = txidOf(prev);
      if (prevTxid.toLowerCase() !== txIn.txid.toLowerCase()) {
        throw new Error("The Bitcoin transaction's previous transaction does not match its outpoint.");
      }
      utxo = { value: prev.outputs[txIn.vout].value, script: prev.outputs[txIn.vout].script };
    }
    if (!utxo) throw new Error("The Bitcoin transaction is missing the previous output for an input, so its value cannot be verified.");
    if (!equalBytes(utxo.script, script)) {
      throw new Error("This Bitcoin transaction spends from a different Bitcoin address, so it cannot be signed by this wallet.");
    }
    if (utxo.value <= 0n || utxo.value > MAX_BITCOIN_CONSENSUS_SATS) {
      throw new Error("The Bitcoin transaction has an invalid input value.");
    }
    if (info.sighashType !== null && info.sighashType !== SIGHASH_ALL) {
      throw new Error("Only SIGHASH_ALL Bitcoin transactions can be signed in this wallet.");
    }
    const exists = psbt.tx.inputs.findIndex((other, index) =>
      index !== i && other.txid.toLowerCase() === txIn.txid.toLowerCase() && other.vout === txIn.vout);
    if (exists !== -1) throw new Error("The Bitcoin transaction spends the same output twice.");
    totalIn += utxo.value;
  }
  let totalOut = 0n;
  let changeSats = 0n;
  const outputs: BitcoinPsbtOutput[] = [];
  for (const output of psbt.tx.outputs) {
    if (output.value < 0n || output.value > MAX_BITCOIN_CONSENSUS_SATS) {
      throw new Error("The Bitcoin transaction has an invalid output value.");
    }
    outputScriptDustCheck(output.script, output.value);
    totalOut += output.value;
    const isChange = equalBytes(output.script, script);
    if (isChange) changeSats += output.value;
    outputs.push({
      valueSats: output.value,
      scriptHex: bytesToHex(output.script),
      isChange,
      isOpReturn: isOpReturn(output.script),
    });
  }
  if (totalOut > totalIn) throw new Error("The Bitcoin transaction spends more than its inputs provide.");
  const feeSats = totalIn - totalOut;
  if (feeSats <= 0n) throw new Error("The Bitcoin transaction has no miner fee and would not be relayed.");
  if (feeSats > feeCapSats) {
    throw new Error("The Bitcoin network fee in this transaction looks unreasonably high, so it was blocked before signing.");
  }
  return {
    psbt,
    scriptCode,
    inputCount: psbt.tx.inputs.length,
    totalInSats: totalIn,
    totalOutSats: totalOut,
    feeSats,
    changeSats,
    netDebitSats: totalIn - changeSats,
    outputs,
  };
}

/**
 * Validate a LI.FI Bitcoin-source quote's PSBT for this wallet AND bind
 * it to the quoted amount.
 *
 * LI.FI semantics (verified against a real BTC -> Base quote PSBT in
 * tests/bitcoin.test.mjs): action.fromAmount is the sats the route
 * consumes — the non-change outputs (bridge deposit + any route-fee
 * output; the OP_RETURN memo carries 0) sum to exactly fromAmount,
 * change returns to this wallet, and the miner fee is on top. So the
 * net debit must satisfy:
 *
 *   totalIn - changeToSelf == fromAmount + feeSats
 *
 * Anything else — a PSBT that quietly pays extra sats to a third party,
 * shrinks the change, or adds an output — is rejected before signing,
 * however plausible its fee looks. There is deliberately no unbound
 * variant: every LI.FI PSBT validation names the quoted fromAmount.
 */
export function validateLifiBitcoinPsbt(
  psbtHex: string,
  address: string,
  publicKeyHex: string,
  expectedFromAmountSats: bigint,
): BitcoinPsbtSummary & { fromAmountSats: bigint } {
  if (typeof expectedFromAmountSats !== "bigint" || expectedFromAmountSats <= 0n) {
    throw new Error("The Bitcoin quote amount is missing, so the transaction cannot be bound to the quote. Nothing was signed.");
  }
  const validated = validatePsbtForP2wpkh(psbtHex, address, publicKeyHex);
  const expectedNetDebit = expectedFromAmountSats + validated.feeSats;
  if (validated.netDebitSats !== expectedNetDebit) {
    throw new Error(
      "The Bitcoin transaction would debit " + validated.netDebitSats.toString() +
      " sats (inputs " + validated.totalInSats.toString() + " minus change back to you " +
      validated.changeSats.toString() + "), but the quote is " +
      expectedFromAmountSats.toString() + " sats plus a " + validated.feeSats.toString() +
      " sat network fee (" + expectedNetDebit.toString() + " sats total). " +
      "It does not match the quote, so it was blocked before signing."
    );
  }
  return {
    inputCount: validated.inputCount,
    totalInSats: validated.totalInSats,
    totalOutSats: validated.totalOutSats,
    feeSats: validated.feeSats,
    changeSats: validated.changeSats,
    netDebitSats: validated.netDebitSats,
    outputs: validated.outputs,
    fromAmountSats: expectedFromAmountSats,
  };
}

export type BitcoinSigner = (hashHex: string) => Promise<string>;

async function signValidatedPsbt(
  validated: ReturnType<typeof validatePsbtForP2wpkh>,
  publicKeyHex: string,
  signHash: BitcoinSigner,
): Promise<{ txHex: string; txid: string; feeSats: bigint; totalInSats: bigint; totalOutSats: bigint; inputCount: number }> {
  const pubkey = checkedBitcoinPublicKey(publicKeyHex);
  const { psbt, scriptCode } = validated;
  const witnesses: Uint8Array[][] = [];
  const amounts: bigint[] = [];
  for (let i = 0; i < psbt.tx.inputs.length; i += 1) {
    const info = psbt.inputs[i];
    let value = info.witnessUtxo?.value ?? null;
    if (value === null && info.nonWitnessUtxo) {
      value = info.nonWitnessUtxo.outputs[psbt.tx.inputs[i].vout].value;
    }
    if (value === null) throw new Error("The Bitcoin transaction is missing an input value.");
    amounts.push(value);
  }
  for (let i = 0; i < psbt.tx.inputs.length; i += 1) {
    const sighash = sighashBip143(psbt.tx, i, scriptCode, amounts[i], SIGHASH_ALL);
    const signatureHex = await signHash("0x" + bytesToHex(sighash));
    const der = normalizeSignatureToDer(signatureHex);
    const withType = concatBytes(der, Uint8Array.from([SIGHASH_ALL]));
    witnesses.push([withType, pubkey]);
  }
  const txHex = bytesToHex(serializeTxWithWitness(psbt.tx, witnesses));
  return {
    txHex,
    txid: txidOf(psbt.tx),
    feeSats: validated.feeSats,
    totalInSats: validated.totalInSats,
    totalOutSats: validated.totalOutSats,
    inputCount: validated.inputCount,
  };
}

/**
 * Sign every P2WPKH input of a LI.FI PSBT and return the raw signed
 * transaction. The PSBT is re-validated AND re-bound to the quoted
 * fromAmount here, at signing time, so a PSBT swapped in after review
 * cannot drain more than fromAmount + fee.
 */
export async function signPsbtP2wpkh(input: {
  psbtHex: string;
  address: string;
  publicKey: string;
  expectedFromAmountSats: bigint;
  signHash: BitcoinSigner;
}): Promise<{ txHex: string; txid: string; feeSats: bigint; totalInSats: bigint; totalOutSats: bigint; inputCount: number }> {
  // Binding check first (throws on any net-debit mismatch), then the
  // full structural validation that produces the signing material.
  validateLifiBitcoinPsbt(input.psbtHex, input.address, input.publicKey, input.expectedFromAmountSats);
  const validated = validatePsbtForP2wpkh(input.psbtHex, input.address, input.publicKey);
  return signValidatedPsbt(validated, input.publicKey, input.signHash);
}

// ---------------------------------------------------------------------------
// Direct BTC send planning (UTXO -> unsigned tx)
// ---------------------------------------------------------------------------

/** How long a reviewed BTC send stays signable before re-review. */
export const BITCOIN_REVIEW_TTL_MS = 120_000;

/** True when a review taken at `reviewedAtMs` is too old to sign. */
export function bitcoinReviewExpired(reviewedAtMs: number, nowMs: number): boolean {
  return !Number.isFinite(reviewedAtMs) || reviewedAtMs <= 0 || nowMs - reviewedAtMs > BITCOIN_REVIEW_TTL_MS;
}

/**
 * True when the live fee rate has drifted materially from the reviewed
 * plan's rate: >25% higher (tx would likely stall) or <50% (user would
 * overpay ~2x). Either way the exact reviewed fee no longer matches
 * the network, so signing must stop and re-review. Non-positive or
 * non-finite rates fail closed (drifted).
 */
export function bitcoinFeeDrifted(plannedRate: number, currentRate: number): boolean {
  if (!Number.isFinite(plannedRate) || plannedRate <= 0) return true;
  if (!Number.isFinite(currentRate) || currentRate <= 0) return true;
  return currentRate > plannedRate * 1.25 || currentRate < plannedRate * 0.5;
}

export type BitcoinFeeRates = {
  /** sat/vB */
  fastest: number;
  halfHour: number;
  hour: number;
};

export type BitcoinUtxo = {
  txid: string;
  vout: number;
  value: bigint;
  confirmed: boolean;
};

/** Parse mempool.space /api/v1/fees/recommended. Clamps tiny gaps to >= 1 sat/vB. */
export function parseFeeEstimates(json: unknown): BitcoinFeeRates {
  const record = json && typeof json === "object" ? (json as Record<string, unknown>) : null;
  if (!record) throw new Error("Unexpected Bitcoin fee response.");
  const read = (value: unknown, label: string): number => {
    const num = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(num) || num <= 0) throw new Error("Unexpected Bitcoin fee estimate for " + label + ".");
    return Math.max(1, Math.min(2000, Math.round(num)));
  };
  return {
    fastest: read(record.fastestFee, "fastest"),
    halfHour: read(record.halfHourFee, "half hour"),
    hour: read(record.hourFee, "hour"),
  };
}

/** Parse mempool.space /api/address/<address>/utxo. */
export function parseMempoolUtxos(json: unknown): BitcoinUtxo[] {
  if (!Array.isArray(json)) throw new Error("Unexpected Bitcoin UTXO response.");
  const out: BitcoinUtxo[] = [];
  for (const item of json) {
    const record = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    if (!record) throw new Error("Unexpected Bitcoin UTXO entry.");
    const txid = typeof record.txid === "string" ? record.txid.toLowerCase() : "";
    const vout = record.vout;
    const value = record.value;
    const status = record.status && typeof record.status === "object" ? (record.status as Record<string, unknown>) : null;
    if (!/^[0-9a-f]{64}$/.test(txid) || typeof vout !== "number" || !Number.isInteger(vout) || vout < 0 ||
        typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
      throw new Error("Unexpected Bitcoin UTXO entry.");
    }
    out.push({ txid, vout, value: BigInt(value), confirmed: status?.confirmed === true });
  }
  return out;
}

/** Hard input cap: UTXO locks persist at most this many outpoints, so
 * a transaction spending more could not be fully locked against a
 * double-spend plan. Sends/PSBTs above it are rejected pre-signing. */
export const MAX_BITCOIN_INPUTS = 200;

/** Parse a BTC decimal string ("0.0012") into satoshis without floats. */
export function parseBtcToSats(input: string): bigint {
  // Strict: commas are rejected, never stripped — "1,5" must not
  // silently become 15 BTC (or "0,001" become 1 BTC).
  const clean = String(input ?? "").trim();
  if (!/^\d+(\.\d{1,8})?$/.test(clean)) {
    throw new Error("Enter a BTC amount with up to 8 decimal places.");
  }
  const [whole, frac = ""] = clean.split(".");
  return BigInt(whole) * 100_000_000n + BigInt((frac + "00000000").slice(0, 8));
}

/** Format satoshis as an exact BTC decimal string (no float rounding). */
export function formatBtcSats(sats: bigint): string {
  const negative = sats < 0n;
  const digits = (negative ? -sats : sats).toString().padStart(9, "0");
  const whole = digits.slice(0, -8);
  const frac = digits.slice(-8).replace(/0+$/, "");
  return (negative ? "-" : "") + whole + (frac ? "." + frac : "");
}

/**
 * Virtual size estimate for a P2WPKH-input transaction with these
 * output scripts, assuming up to a 73-byte signature per input
 * (72-byte DER + sighash byte). Slightly conservative: the real tx is
 * at most this size, so the fee covers the target fee rate.
 */
export function estimateP2wpkhVsize(inputCount: number, outputScripts: readonly Uint8Array[]): number {
  if (!Number.isInteger(inputCount) || inputCount < 1 || inputCount > 10_000) throw new Error("Invalid input count.");
  const baseSize = 4 + varIntLength(inputCount) + inputCount * 41 + varIntLength(outputScripts.length) +
    outputScripts.reduce((sum, script) => sum + 8 + varIntLength(script.length) + script.length, 0) + 4;
  const witnessSize = 2 + inputCount * 109; // marker+flag + per input: count + siglen(1) + sig(73) + keylen(1) + key(33)
  return Math.ceil((baseSize * 4 + witnessSize) / 4);
}

export type BitcoinSendPlan = {
  tx: BtcTx;
  /** Value for each input, in tx order. */
  inputValues: bigint[];
  scriptCode: Uint8Array;
  amountSats: bigint;
  feeSats: bigint;
  changeSats: bigint;
  /** Estimated virtual size the fee was computed from. */
  vsize: number;
  feeRate: number;
  outputs: BtcTxOutput[];
};

function p2wpkhScriptCodeFromScript(scriptPubKey: Uint8Array): Uint8Array {
  if (scriptPubKey.length === 22 && scriptPubKey[0] === 0x00 && scriptPubKey[1] === 0x14) {
    return concatBytes(Uint8Array.from([0x76, 0xa9, 0x14]), scriptPubKey.slice(2, 22), Uint8Array.from([0x88, 0xac]));
  }
  throw new Error("This wallet's Bitcoin address is not a native SegWit (P2WPKH) address.");
}

/**
 * Build an unsigned P2WPKH send transaction from confirmed UTXOs:
 * largest-first coin selection, change back to the wallet when it is
 * above dust, otherwise the remainder is left to the miner (only when
 * that is at least the target fee). Throws with a clear reason on
 * insufficient funds, dust or invalid parameters.
 */
export function planBitcoinSend(input: {
  utxos: readonly BitcoinUtxo[];
  recipientScript: Uint8Array;
  changeScript: Uint8Array;
  amountSats: bigint;
  feeRate: number;
  /** "txid:vout" outpoints locked by a broadcast/unknown spend; never re-planned. */
  lockedOutpoints?: ReadonlySet<string>;
}): BitcoinSendPlan {
  const { utxos, recipientScript, changeScript, amountSats } = input;
  const feeRate = Math.round(input.feeRate);
  if (!Number.isFinite(feeRate) || feeRate < 1 || feeRate > 2000) {
    throw new Error("Bitcoin fee rate is out of range. Refresh the fee estimate and try again.");
  }
  if (amountSats <= 0n) throw new Error("Enter a BTC amount greater than zero.");
  const recipientDust = dustLimitForScript(recipientScript);
  const changeDust = dustLimitForScript(changeScript);
  if (recipientDust > 0n && amountSats < recipientDust) {
    throw new Error("The amount is below the Bitcoin dust limit (" + recipientDust.toString() + " sats) for this address type.");
  }

  const seen = new Set<string>();
  const spendable = utxos
    .filter((utxo) => utxo.confirmed && utxo.value > 0n)
    .filter((utxo) => !input.lockedOutpoints?.has(utxo.txid.toLowerCase() + ":" + utxo.vout))
    .filter((utxo) => {
      const key = utxo.txid.toLowerCase() + ":" + utxo.vout;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice()
    .sort((a, b) => (a.value === b.value ? 0 : a.value > b.value ? -1 : 1));

  if (!spendable.length) {
    throw new Error(input.lockedOutpoints?.size
      ? "No unlocked confirmed Bitcoin balance is available to send — coins from a pending broadcast are locked until it confirms. Wait for a confirmation or receive BTC first."
      : "No confirmed Bitcoin balance is available to send. Wait for a confirmation or receive BTC first.");
  }
  const totalAvailable = spendable.reduce((sum, utxo) => sum + utxo.value, 0n);
  const selected: BitcoinUtxo[] = [];
  let total = 0n;
  for (const utxo of spendable) {
    selected.push(utxo);
    if (selected.length > MAX_BITCOIN_INPUTS) {
      throw new Error(
        "This send would need more than " + MAX_BITCOIN_INPUTS +
        " Bitcoin inputs, above this wallet's safety limit. Consolidate small UTXOs first (send a smaller amount or receive a larger UTXO) — nothing was sent.",
      );
    }
    total += utxo.value;
    const withChangeVsize = estimateP2wpkhVsize(selected.length, [recipientScript, changeScript]);
    const withChangeFee = BigInt(withChangeVsize * feeRate);
    const change = total - amountSats - withChangeFee;
    if (change >= changeDust && change > 0n) {
      // Fee cap applies to the with-change branch too (the no-change
      // branch below already had it): a fee-rate spike must never plan
      // a send that burns more than MAX_BITCOIN_FEE_SATS in miner fees.
      // Adding inputs only grows the fee, so this cannot fix itself.
      if (withChangeFee > MAX_BITCOIN_FEE_SATS) {
        throw new Error(
          "The Bitcoin network fee at this speed would be " + withChangeFee.toString() +
          " sats, above this wallet's " + MAX_BITCOIN_FEE_SATS.toString() +
          "-sat safety cap, so the send was blocked before signing. Choose a slower fee speed or try again when fees fall. Nothing was sent.",
        );
      }
      return buildPlan({
        selected,
        recipientScript,
        changeScript,
        amountSats,
        feeSats: withChangeFee,
        changeSats: change,
        vsize: withChangeVsize,
        feeRate,
      });
    }
    const noChangeVsize = estimateP2wpkhVsize(selected.length, [recipientScript]);
    const minFee = BigInt(noChangeVsize * feeRate);
    if (total >= amountSats + minFee) {
      // Remainder is below what a change output costs: leave it as fee.
      const feeSats = total - amountSats;
      if (feeSats > MAX_BITCOIN_FEE_SATS) continue;
      return buildPlan({
        selected,
        recipientScript,
        changeScript,
        amountSats,
        feeSats,
        changeSats: 0n,
        vsize: noChangeVsize,
        feeRate,
      });
    }
  }
  throw new Error(
    "Insufficient confirmed Bitcoin balance: sending " + formatBtcSats(amountSats) + " BTC plus the network fee needs more than the " +
    formatBtcSats(totalAvailable) + " BTC available. Nothing was sent.",
  );
}

function buildPlan(input: {
  selected: BitcoinUtxo[];
  recipientScript: Uint8Array;
  changeScript: Uint8Array;
  amountSats: bigint;
  feeSats: bigint;
  changeSats: bigint;
  vsize: number;
  feeRate: number;
}): BitcoinSendPlan {
  const outputs: BtcTxOutput[] = [{ value: input.amountSats, script: input.recipientScript }];
  if (input.changeSats > 0n) outputs.push({ value: input.changeSats, script: input.changeScript });
  const tx: BtcTx = {
    version: 2,
    inputs: input.selected.map((utxo) => ({ txid: utxo.txid, vout: utxo.vout, sequence: 0xfffffffd })),
    outputs,
    lockTime: 0,
  };
  const inputValues = input.selected.map((utxo) => utxo.value);
  return {
    tx,
    inputValues,
    scriptCode: p2wpkhScriptCodeFromScript(input.changeScript),
    amountSats: input.amountSats,
    feeSats: input.feeSats,
    changeSats: input.changeSats,
    vsize: input.vsize,
    feeRate: input.feeRate,
    outputs,
  };
}

/** Sign a planned send transaction with the wallet's P2WPKH key. */
export async function signBitcoinSendPlan(plan: BitcoinSendPlan, publicKeyHex: string, signHash: BitcoinSigner): Promise<{ txHex: string; txid: string }> {
  // Re-check the fee cap at signing time, whichever branch planned it.
  if (plan.feeSats <= 0n || plan.feeSats > MAX_BITCOIN_FEE_SATS) {
    throw new Error("The Bitcoin network fee in this transaction looks unreasonably high, so it was blocked before signing. Nothing was sent.");
  }
  const pubkey = checkedBitcoinPublicKey(publicKeyHex);
  const expectedScript = p2wpkhScript(publicKeyHex);
  if (plan.outputs.length !== 2 && plan.outputs.length !== 1) throw new Error("Invalid Bitcoin send plan.");
  if (plan.outputs.length === 2 && !equalBytes(plan.outputs[1].script, expectedScript)) {
    throw new Error("The change output does not belong to this Bitcoin wallet.");
  }
  if (plan.outputs.length === 1 && !equalBytes(plan.scriptCode, p2wpkhScriptCodeFromScript(expectedScript))) {
    throw new Error("The transaction does not spend from this Bitcoin wallet.");
  }
  if (plan.inputValues.length !== plan.tx.inputs.length) throw new Error("Invalid Bitcoin send plan.");
  const witnesses: Uint8Array[][] = [];
  for (let i = 0; i < plan.tx.inputs.length; i += 1) {
    const sighash = sighashBip143(plan.tx, i, plan.scriptCode, plan.inputValues[i], SIGHASH_ALL);
    const signatureHex = await signHash("0x" + bytesToHex(sighash));
    const der = normalizeSignatureToDer(signatureHex);
    witnesses.push([concatBytes(der, Uint8Array.from([SIGHASH_ALL])), pubkey]);
  }
  return { txHex: bytesToHex(serializeTxWithWitness(plan.tx, witnesses)), txid: txidOf(plan.tx) };
}
