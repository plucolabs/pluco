import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bitcoinAddressScript,
  bitcoinKeyMatchesAddress,
  concatBytes,
  decodeBitcoinAddress,
  encodeVarInt,
  estimateP2wpkhVsize,
  formatBtcSats,
  hash160,
  isValidBitcoinAddress,
  normalizeSignatureToDer,
  p2wpkhAddress,
  p2wpkhScript,
  p2wpkhScriptCode,
  parseBtcToSats,
  parseFeeEstimates,
  parseMempoolUtxos,
  parsePsbt,
  parseTxBytes,
  parseTxHex,
  planBitcoinSend,
  ripemd160,
  serializeTxLegacy,
  sha256,
  sighashBip143,
  signBitcoinSendPlan,
  signPsbtP2wpkh,
  txidOf,
  validateLifiBitcoinPsbt,
  bytesToHex,
  hexToBytes,
} from "../lib/wallet/bitcoin.ts";

const hex = (bytes) => bytesToHex(bytes);
const utf8 = (text) => new TextEncoder().encode(text);

// Official BIP143 native P2WPKH test vector.
const BIP143_PUBKEY = "025476c2e83188368da1ff3e292e7acafcdb3566bb0ad253f62fc70f07aeee6357";
const BIP143_UNSIGNED_TX = "0100000002fff7f7881a8099afa6940d42d1e7f6362bec38171ea3edf433541db4e4ad969f0000000000eeffffffef51e1b804cc89d182d279655c3aa89e815b1b309fe287d9b2b55d57b90ec68a0100000000ffffffff02202cb206000000001976a9148280b37df378db99f66f85c95a783a76ac7a6d5988ac9093510d000000001976a9143bde42dbee7e4dbe6a21b2d50ce2f0167faa815988ac11000000";
const BIP143_SIGHASH = "c37af31116d1b27caf68aae9e3ac82f1477929014d5b917657d0eb49478cb670";
const BIP143_SIGNATURE_HEX = "304402203609e17b84f6a7d30c80bfa610b5b4542f32a8a0d5447a12fb1366d7f01cc44a0220573a954c4518331561406f90300e8f3358f51928d43c212a8caed02de67eebee01";

// Real LI.FI BTC -> Base USDC quote PSBT (read 2026-12-30, read-only quote).
const LIFI_BTC_PSBT = "70736274ff0100bc0200000001ae951d89232bcefbb06651f6d1cfa79e58d3e7639e50084516d5595c8af8fae30200000000fdffffff043e9c070000000000225120f9ba507bc8114718a0e16d70a22059162f24a7996ac4d1db1f26330c91c761de0000000000000000176a15323137666434333b3d7c6c69666982b01c4d8bcbc8b931050000000000160014db426b8ba3f986442d9f30ed6fbf2047202b080de2040000000000001600149ab105ce5f65cc9d3e51e4b2403eef1831eb5bfd000000000001011f9dd60c0000000000160014db426b8ba3f986442d9f30ed6fbf2047202b080d0000000000";
const LIFI_BTC_ADDRESS = "bc1qmdpxhzarlxrygtvlxrkkl0eqguszkzqdgg4py5";

test("sha256 and ripemd160 match standard vectors", () => {
  assert.equal(hex(sha256(utf8("abc"))), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(hex(sha256(utf8(""))), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(hex(ripemd160(utf8("abc"))), "8eb208f7e05d987a9b044a8e98c6b087f15a0bfc");
  assert.equal(hex(ripemd160(utf8(""))), "9c1185a5c5e9fc54612808977ee8f548b2258d31");
  assert.equal(hex(hash160(hexToBytes(BIP143_PUBKEY))), "1d0f172a0ecb48aee1be1f2687d2963ae33f71a1");
});

test("mainnet Bitcoin addresses decode to the right scriptPubKey", () => {
  assert.equal(hex(bitcoinAddressScript("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4")), "0014751e76e8199196d454941c45d1b3a323f1433bd6");
  assert.equal(hex(bitcoinAddressScript("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa")), "76a91462e907b15cbf27d5425399ebf6f0fb50ebb88f1888ac");
  assert.equal(hex(bitcoinAddressScript("3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy")), "a914b472a266d0bd89c13706a4132ccfb16f7c3b9fcb87");
  assert.equal(decodeBitcoinAddress("bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr")?.type, "p2tr");
  assert.equal(hex(bitcoinAddressScript("bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr")), "5120a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c");
  assert.equal(hex(bitcoinAddressScript(LIFI_BTC_ADDRESS)), "0014db426b8ba3f986442d9f30ed6fbf2047202b080d");
});

test("invalid, testnet, mixed-case and unsupported addresses are rejected", () => {
  assert.equal(isValidBitcoinAddress("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4"), true);
  assert.equal(isValidBitcoinAddress("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5"), false); // bad checksum
  assert.equal(isValidBitcoinAddress("tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx"), false); // testnet
  assert.equal(isValidBitcoinAddress("bc1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4"), false); // mixed case
  assert.equal(isValidBitcoinAddress("BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4"), true); // all uppercase is valid
  assert.equal(isValidBitcoinAddress("2MzQwSSnBHWHqSAqtTVQ6v47XtaisrJa1Vc"), false); // testnet P2SH
  assert.equal(isValidBitcoinAddress(""), false);
  assert.equal(isValidBitcoinAddress("not-an-address"), false);
  assert.throws(() => bitcoinAddressScript("tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx"), /valid mainnet Bitcoin address/);
});

test("P2WPKH key -> script and address round-trip", () => {
  assert.equal(hex(p2wpkhScript(BIP143_PUBKEY)), "00141d0f172a0ecb48aee1be1f2687d2963ae33f71a1");
  const address = p2wpkhAddress(BIP143_PUBKEY);
  assert.equal(bitcoinKeyMatchesAddress(BIP143_PUBKEY, address), true);
  assert.equal(bitcoinKeyMatchesAddress(BIP143_PUBKEY, "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4"), false);
  assert.equal(bitcoinKeyMatchesAddress("not-a-key", address), false);
  assert.throws(() => p2wpkhAddress("04" + "11".repeat(64)), /compressed secp256k1/);
});

test("BIP143 native P2WPKH sighash matches the official vector", () => {
  const tx = parseTxHex(BIP143_UNSIGNED_TX);
  const scriptCode = hexToBytes("76a9141d0f172a0ecb48aee1be1f2687d2963ae33f71a188ac");
  const sighash = sighashBip143(tx, 1, scriptCode, 600000000n, 1);
  assert.equal(hex(sighash), BIP143_SIGHASH);
  assert.equal(hex(serializeTxLegacy(tx)), BIP143_UNSIGNED_TX);
  assert.equal(tx.inputs.length, 2);
  assert.equal(tx.outputs[0].value, 112340000n);
});

test("Privy signatures convert to strict DER and low-S", () => {
  const der = hexToBytes(BIP143_SIGNATURE_HEX.slice(0, -2));
  const r = BIP143_SIGNATURE_HEX.slice(8, 72);
  const s = BIP143_SIGNATURE_HEX.slice(76, 140);
  assert.equal(hex(normalizeSignatureToDer("0x" + r + s + "01")), hex(der));
  assert.equal(hex(normalizeSignatureToDer("0x" + r + s + "1b")), hex(der));
  assert.equal(hex(normalizeSignatureToDer("0x" + r + s)), hex(der));
  assert.equal(hex(normalizeSignatureToDer("0x" + hex(der))), hex(der));
  const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const sBig = BigInt("0x" + s);
  const highS = (N - sBig).toString(16).padStart(64, "0");
  assert.equal(hex(normalizeSignatureToDer("0x" + r + highS)), hex(der));
  assert.throws(() => normalizeSignatureToDer("0x1234"), /unsupported signature format/);
});

test("send planning selects UTXOs, charges the target fee rate and returns change", () => {
  const recipient = bitcoinAddressScript("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
  const change = p2wpkhScript(BIP143_PUBKEY);
  const utxos = [{ txid: "11".repeat(32), vout: 0, value: 100000n, confirmed: true }];
  const plan = planBitcoinSend({ utxos, recipientScript: recipient, changeScript: change, amountSats: 50000n, feeRate: 2 });
  assert.equal(plan.feeSats, BigInt(plan.vsize * 2));
  assert.equal(plan.changeSats, 100000n - 50000n - plan.feeSats);
  assert.equal(plan.tx.outputs.length, 2);
  assert.equal(plan.tx.outputs[0].value, 50000n);
  assert.equal(plan.tx.outputs[1].value, plan.changeSats);
  assert.equal(plan.tx.inputs.length, 1);
  assert.equal(plan.inputValues[0], 100000n);
});

test("send planning reports dust, insufficient balance and accumulates UTXOs", () => {
  const recipient = bitcoinAddressScript("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
  const change = p2wpkhScript(BIP143_PUBKEY);
  const utxos = [
    { txid: "22".repeat(32), vout: 0, value: 30000n, confirmed: true },
    { txid: "33".repeat(32), vout: 1, value: 40000n, confirmed: true },
    { txid: "44".repeat(32), vout: 0, value: 900000n, confirmed: false },
  ];
  assert.throws(
    () => planBitcoinSend({ utxos, recipientScript: recipient, changeScript: change, amountSats: 100n, feeRate: 1 }),
    /dust limit/,
  );
  assert.throws(
    () => planBitcoinSend({ utxos, recipientScript: recipient, changeScript: change, amountSats: 69900n, feeRate: 1 }),
    /Insufficient confirmed Bitcoin balance/,
  );
  const plan = planBitcoinSend({ utxos, recipientScript: recipient, changeScript: change, amountSats: 60000n, feeRate: 1 });
  assert.equal(plan.tx.inputs.length, 2);
  assert.ok(plan.feeSats >= BigInt(plan.vsize));
  assert.equal(plan.changeSats, 70000n - 60000n - plan.feeSats);
});

test("send planning drops a dust change output into the fee", () => {
  const recipient = bitcoinAddressScript("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
  const change = p2wpkhScript(BIP143_PUBKEY);
  const utxos = [{ txid: "55".repeat(32), vout: 0, value: 50000n, confirmed: true }];
  const plan = planBitcoinSend({ utxos, recipientScript: recipient, changeScript: change, amountSats: 49800n, feeRate: 1 });
  assert.equal(plan.tx.outputs.length, 1);
  assert.equal(plan.changeSats, 0n);
  assert.equal(plan.feeSats, 200n);
  assert.ok(plan.feeSats >= BigInt(plan.vsize));
});

test("a signed send transaction is bounded by the estimated vsize and hashes correctly", async () => {
  const recipient = bitcoinAddressScript("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
  const plan = planBitcoinSend({
    utxos: [{ txid: "66".repeat(32), vout: 0, value: 100000n, confirmed: true }],
    recipientScript: recipient,
    changeScript: p2wpkhScript(BIP143_PUBKEY),
    amountSats: 50000n,
    feeRate: 3,
  });
  const compact = (rHex, sHex) => Uint8Array.from([...hexToBytes(rHex.padStart(64, "0")), ...hexToBytes(sHex.padStart(64, "0"))]);
  const maxSig = bytesToHex(compact("80" + "11".repeat(31), "80" + "22".repeat(31)));
  const hashes = [];
  const signed = await signBitcoinSendPlan(plan, BIP143_PUBKEY, async (hash) => {
    hashes.push(hash);
    return "0x" + maxSig + "01";
  });
  assert.equal(hashes.length, 1);
  assert.equal(hashes[0], "0x" + hex(sighashBip143(plan.tx, 0, p2wpkhScriptCode(BIP143_PUBKEY), 100000n, 1)));
  assert.equal(signed.txid, txidOf(plan.tx));
  const raw = hexToBytes(signed.txHex);
  const base = serializeTxLegacy(plan.tx).length;
  const witnessBytes = raw.length - base - 2; // minus segwit marker+flag
  const actualVsize = Math.ceil((base * 4 + witnessBytes + 2) / 4);
  assert.ok(actualVsize <= plan.vsize, `actual ${actualVsize} > planned ${plan.vsize}`);
  const parsed = parseTxBytes(raw);
  assert.equal(parsed.inputs.length, 1);
  assert.equal(parsed.outputs.length, 2);
  assert.equal(parsed.outputs[0].value, 50000n);
  assert.equal(parsed.outputs[0].script.length, 22);
});

test("real LI.FI Bitcoin PSBT parses with its fee and outputs intact", () => {
  const parsed = parsePsbt(LIFI_BTC_PSBT);
  assert.equal(parsed.tx.inputs.length, 1);
  assert.equal(parsed.tx.outputs.length, 4);
  assert.equal(parsed.inputs[0].witnessUtxo?.value, 841373n);
  assert.equal(hex(parsed.inputs[0].witnessUtxo?.script ?? new Uint8Array()), "0014db426b8ba3f986442d9f30ed6fbf2047202b080d");
  assert.equal(parsed.tx.outputs[0].value, 498750n);
  assert.equal(parsed.tx.outputs[1].value, 0n);
  assert.equal(parsed.tx.outputs[1].script[0], 0x6a);
  const totalOut = parsed.tx.outputs.reduce((sum, out) => sum + out.value, 0n);
  assert.equal(841373n - totalOut, 964n);
});

function buildPsbt(tx, inputInfo) {
  const chunks = [Uint8Array.from([0x70, 0x73, 0x62, 0x74, 0xff])];
  const kv = (key, value) => concatBytes(encodeVarInt(key.length), key, encodeVarInt(value.length), value);
  chunks.push(kv(Uint8Array.from([0x00]), serializeTxLegacy(tx)));
  chunks.push(Uint8Array.from([0x00]));
  for (const info of inputInfo) {
    if (info.witnessUtxo) {
      const value = new Uint8Array(8);
      new DataView(value.buffer).setBigUint64(0, info.witnessUtxo.value, true);
      const utxo = concatBytes(value, encodeVarInt(info.witnessUtxo.script.length), info.witnessUtxo.script);
      chunks.push(kv(Uint8Array.from([0x01]), utxo));
    }
    if (info.sighashType !== undefined) {
      const v = new Uint8Array(4);
      new DataView(v.buffer).setUint32(0, info.sighashType, true);
      chunks.push(kv(Uint8Array.from([0x03]), v));
    }
    chunks.push(Uint8Array.from([0x00]));
  }
  for (let i = 0; i < tx.outputs.length; i += 1) chunks.push(Uint8Array.from([0x00]));
  return hex(concatBytes(...chunks));
}

test("PSBT for this wallet validates and signs with BIP143 hashes", async () => {
  const address = p2wpkhAddress(BIP143_PUBKEY);
  const script = p2wpkhScript(BIP143_PUBKEY);
  const tx = {
    version: 2,
    inputs: [{ txid: "aa".repeat(32), vout: 1, sequence: 0xfffffffd }],
    outputs: [
      { value: 49837n, script: bitcoinAddressScript("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4") },
      { value: 10000n, script: script },
    ],
    lockTime: 0,
  };
  const psbt = buildPsbt(tx, [{ witnessUtxo: { value: 60000n, script } }]);
  const summary = validateLifiBitcoinPsbt(psbt, address, BIP143_PUBKEY, 49837n);
  assert.equal(summary.inputCount, 1);
  assert.equal(summary.totalInSats, 60000n);
  assert.equal(summary.feeSats, 163n);
  assert.equal(summary.changeSats, 10000n);
  assert.equal(summary.netDebitSats, 49837n + 163n);
  assert.equal(summary.outputs.length, 2);
  assert.equal(summary.outputs[1].isChange, true);
  const seen = [];
  const signed = await signPsbtP2wpkh({
    psbtHex: "0x" + psbt,
    address,
    publicKey: BIP143_PUBKEY,
    expectedFromAmountSats: 49837n,
    signHash: async (hash) => {
      seen.push(hash);
      return "0x" + "11".repeat(64) + "01";
    },
  });
  assert.deepEqual(seen, ["0x" + hex(sighashBip143(tx, 0, p2wpkhScriptCode(BIP143_PUBKEY), 60000n, 1))]);
  assert.equal(signed.txid, txidOf(tx));
  assert.equal(signed.feeSats, 163n);
  const parsed = parseTxBytes(hexToBytes(signed.txHex));
  assert.equal(parsed.outputs.length, 2);
  assert.equal(parsed.outputs[0].value, 49837n);
});

test("PSBT validation refuses other addresses, high fees, other sighash types and bad structure", () => {
  const address = p2wpkhAddress(BIP143_PUBKEY);
  const script = p2wpkhScript(BIP143_PUBKEY);
  const otherScript = bitcoinAddressScript("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
  const tx = {
    version: 2,
    inputs: [{ txid: "bb".repeat(32), vout: 0, sequence: 0xfffffffd }],
    outputs: [{ value: 49000n, script: otherScript }],
    lockTime: 0,
  };
  const foreign = buildPsbt(tx, [{ witnessUtxo: { value: 50000n, script: otherScript } }]);
  assert.throws(() => validateLifiBitcoinPsbt(foreign, address, BIP143_PUBKEY, 49000n), /different Bitcoin address/);
  assert.throws(() => validateLifiBitcoinPsbt(foreign, "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", BIP143_PUBKEY, 49000n), /does not match the wallet's signing key/);

  const highFeeTx = { ...tx, outputs: [{ value: 350000n, script: otherScript }] };
  const highFee = buildPsbt(highFeeTx, [{ witnessUtxo: { value: 500000n, script } }]);
  assert.throws(() => validateLifiBitcoinPsbt(highFee, address, BIP143_PUBKEY, 350000n), /unreasonably high/);

  const wrongSigHash = buildPsbt(tx, [{ witnessUtxo: { value: 50000n, script }, sighashType: 2 }]);
  assert.throws(() => validateLifiBitcoinPsbt(wrongSigHash, address, BIP143_PUBKEY, 49000n), /SIGHASH_ALL/);

  assert.throws(() => parsePsbt("deadbeef"), /not a PSBT/);
  assert.throws(() => parsePsbt(LIFI_BTC_PSBT.slice(0, -20)), /Unexpected end|PSBT/);
});

test("BTC amount and mempool.space response parsing", () => {
  assert.equal(parseBtcToSats("0.001"), 100000n);
  assert.equal(parseBtcToSats("1.23456789"), 123456789n);
  assert.equal(parseBtcToSats("0.00000001"), 1n);
  assert.equal(formatBtcSats(123456789n), "1.23456789");
  assert.equal(formatBtcSats(1000n), "0.00001");
  assert.throws(() => parseBtcToSats("0.000000001"), /8 decimal/);
  assert.throws(() => parseBtcToSats("-1"), /BTC amount/);

  assert.deepEqual(parseFeeEstimates({ fastestFee: 2.4, halfHourFee: 1, hourFee: 1 }), { fastest: 2, halfHour: 1, hour: 1 });
  assert.throws(() => parseFeeEstimates({}), /Unexpected Bitcoin fee/);

  const utxos = parseMempoolUtxos([
    { txid: "AB".repeat(32), vout: 0, status: { confirmed: true }, value: 1153 },
    { txid: "cd".repeat(32), vout: 2, status: { confirmed: false }, value: 841373 },
  ]);
  assert.equal(utxos.length, 2);
  assert.equal(utxos[0].txid, "ab".repeat(32));
  assert.equal(utxos[0].confirmed, true);
  assert.equal(utxos[1].confirmed, false);
  assert.equal(utxos[1].value, 841373n);
  assert.throws(() => parseMempoolUtxos({}), /Unexpected Bitcoin UTXO/);

  const vsize = estimateP2wpkhVsize(1, [bitcoinAddressScript("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4")]);
  assert.equal(vsize, 110);
});

test("LI.FI PSBT net debit is bound to fromAmount + fee (drain attempts rejected)", async () => {
  const address = p2wpkhAddress(BIP143_PUBKEY);
  const script = p2wpkhScript(BIP143_PUBKEY);
  const otherScript = bitcoinAddressScript("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
  const baseTx = {
    version: 2,
    inputs: [{ txid: "cc".repeat(32), vout: 0, sequence: 0xfffffffd }],
    outputs: [
      { value: 49837n, script: otherScript },
      { value: 10000n, script },
    ],
    lockTime: 0,
  };
  const input = [{ witnessUtxo: { value: 60000n, script } }];
  const honest = buildPsbt(baseTx, input);
  const summary = validateLifiBitcoinPsbt(honest, address, BIP143_PUBKEY, 49837n);
  assert.equal(summary.netDebitSats, summary.fromAmountSats + summary.feeSats);

  // Drain 1: change shrunk, extra sats to the third party, fee unchanged.
  const shrunkChange = buildPsbt({
    ...baseTx,
    outputs: [
      { value: 54837n, script: otherScript },
      { value: 5000n, script },
    ],
  }, input);
  assert.throws(
    () => validateLifiBitcoinPsbt(shrunkChange, address, BIP143_PUBKEY, 49837n),
    /does not match the quote/,
  );

  // Drain 2: an extra third-party output appears, change untouched,
  // fee still plausible (input raised to cover it).
  const extraOutput = buildPsbt({
    ...baseTx,
    outputs: [
      { value: 49837n, script: otherScript },
      { value: 20000n, script: otherScript },
      { value: 10000n, script },
    ],
  }, [{ witnessUtxo: { value: 80000n, script } }]);
  assert.throws(
    () => validateLifiBitcoinPsbt(extraOutput, address, BIP143_PUBKEY, 49837n),
    /does not match the quote/,
  );

  // Drain 3: no change at all — everything leaves the wallet.
  const noChange = buildPsbt({
    ...baseTx,
    outputs: [{ value: 59837n, script: otherScript }],
  }, input);
  assert.throws(
    () => validateLifiBitcoinPsbt(noChange, address, BIP143_PUBKEY, 49837n),
    /does not match the quote/,
  );

  // Signing re-binds: a drain PSBT never reaches the signer.
  let signCalls = 0;
  await assert.rejects(
    signPsbtP2wpkh({
      psbtHex: shrunkChange,
      address,
      publicKey: BIP143_PUBKEY,
      expectedFromAmountSats: 49837n,
      signHash: async () => { signCalls += 1; return "0x" + "11".repeat(64) + "01"; },
    }),
    /does not match the quote/,
  );
  assert.equal(signCalls, 0);

  // No quoted amount, no validation.
  assert.throws(() => validateLifiBitcoinPsbt(honest, address, BIP143_PUBKEY, 0n), /quote amount is missing/);
});

test("real LI.FI PSBT binds to its 500000-sat quote plus fee", () => {
  // Outputs: 498750 bridge + 0 OP_RETURN + 340409 change + 1250 route fee;
  // input 841373, miner fee 964. Net debit 500964 = 500000 + 964.
  const parsed = parsePsbt(LIFI_BTC_PSBT);
  const change = parsed.tx.outputs[2];
  assert.equal(change.value, 340409n);
  assert.equal(841373n - change.value, 500000n + 964n);
});
