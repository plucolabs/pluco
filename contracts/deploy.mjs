// Deploy VectolithOriginals. Usage:
//   RPC_URL=... PRIVATE_KEY=0x... node deploy.mjs [--supply 100] [--price 0.005] [--per-wallet 3]   (Base mainnet)
// Price is in the chain's native currency (ETH on Base). Everything is overridable by env.
import fs from "node:fs";
import path from "node:path";
import { JsonRpcProvider, Wallet, ContractFactory, getAddress, parseEther } from "ethers";

const root = path.dirname(new URL(import.meta.url).pathname);
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf("--" + name);
  return i === -1 ? fallback : args[i + 1];
};

// Base mainnet is the only target.
const NETWORKS = {
  base: { chainId: 8453, rpc: "https://mainnet.base.org", explorer: "https://basescan.org" },
};

const networkName = arg("network", process.env.NETWORK || "base");
const net = NETWORKS[networkName];
if (!net) throw new Error("unknown network " + networkName);

const privateKey = process.env.PRIVATE_KEY;
if (!privateKey) throw new Error("set PRIVATE_KEY (a throwaway deployer key, never commit it)");
const rpc = process.env.RPC_URL || net.rpc;

function boundedInt(name, raw, min, max) {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(name + " must be an integer between " + min + " and " + max + " (got " + raw + ")");
  }
  return value;
}

const supply = boundedInt("supply", arg("supply", process.env.MAX_SUPPLY || 100), 1, 100_000);
// No default mint price: an accidental deploy must never list the
// collection at a guessed price (the old default was 25 ETH). The price
// is required explicitly, and anything above 1 ETH needs a second,
// deliberate opt-in so a decimal slip cannot ship.
const priceArg = arg("price", process.env.MINT_PRICE);
if (priceArg === undefined || priceArg === "") {
  throw new Error("set the mint price explicitly: --price <ETH> or MINT_PRICE=<ETH> (there is no default)");
}
let price;
try {
  price = parseEther(String(priceArg));
} catch {
  throw new Error("mint price is not a valid ETH amount: " + priceArg);
}
if (price < 0n) throw new Error("mint price cannot be negative");
if (price > parseEther("1") && process.env.ALLOW_HIGH_MINT_PRICE !== "1") {
  throw new Error(
    "mint price " + priceArg + " ETH is above 1 ETH; re-run with ALLOW_HIGH_MINT_PRICE=1 if that is really intended"
  );
}
const perWallet = boundedInt("per-wallet", arg("per-wallet", process.env.MAX_PER_WALLET || 3), 1, supply);
// Fees are paid in native ETH on Base to the VECTOLITH treasury.
const TREASURY = "0xcaEC37D3AdcE9a141BF5d78895cb3074Fae77AD9";
let treasury;
try {
  treasury = getAddress(process.env.TREASURY || TREASURY);
} catch {
  throw new Error("TREASURY is not a valid address: " + process.env.TREASURY);
}
const feeBps = boundedInt("fee", arg("fee", process.env.PLATFORM_FEE_BPS || 500), 0, 1000); // 5% of primary mints to VECTOLITH; capped at 10%

const { abi, bytecode } = JSON.parse(fs.readFileSync(path.join(root, "artifacts", "VectolithOriginals.json"), "utf8"));

const provider = new JsonRpcProvider(rpc, net.chainId);
// Never deploy against the wrong chain because RPC_URL pointed elsewhere.
const actualChainId = Number((await provider.getNetwork()).chainId);
if (actualChainId !== net.chainId) {
  throw new Error("RPC_URL is chain " + actualChainId + ", expected Base mainnet (" + net.chainId + "); aborting");
}
const wallet = new Wallet(privateKey, provider);
console.log("deployer:", wallet.address, "balance:", (await provider.getBalance(wallet.address)).toString());
console.log("network:", networkName, "supply:", supply, "price:", price.toString(), "per wallet:", perWallet);

const factory = new ContractFactory(abi, bytecode, wallet);
const contract = await factory.deploy(
  "VECTOLITH Originals",
  "VECTOLITH",
  supply,
  price,
  perWallet,
  wallet.address,
  wallet.address,
  treasury,
  feeBps
);
await contract.waitForDeployment();
const address = await contract.getAddress();
console.log("deployed:", address);
console.log("explorer:", net.explorer + "/address/" + address);
console.log("next step: set NEXT_PUBLIC_VECTOLITH_ART_CONTRACT=" + address);
