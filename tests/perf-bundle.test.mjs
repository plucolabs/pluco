import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Initial-bundle guard. Navbar and AccountGate render in the root layout on
// every page, and WalletButton sits in the header — anything they import at
// module scope ships in the shared JS for every route. The Supabase client
// (@supabase/supabase-js, with auth/realtime/postgrest/storage) and the
// embedded-wallet module (ethers) are heavy browser SDKs only some actions
// need, so they must load with dynamic import() inside the effect or
// handler that uses them, never statically.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else if (/\.(tsx|ts)$/.test(name)) files.push(full);
  }
  return files;
}

function staticImport(source, specifier) {
  const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp("^\\s*import\\s+(?!type\\b)[^;]*from\\s+[\"']" + escaped + "[\"']", "m");
  return pattern.test(source);
}

test("no component or route statically imports the Supabase client library", () => {
  const files = [...walk(join(root, "components")), ...walk(join(root, "app"))];
  assert.ok(files.length > 50, "expected app/ and components/ sources");
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    assert.ok(
      !staticImport(source, "@supabase/supabase-js"),
      `${file} statically imports @supabase/supabase-js; load the client on demand`,
    );
  }
  const supabaseModule = readFileSync(join(root, "lib/supabase.ts"), "utf8");
  assert.match(supabaseModule, /from "@supabase\/supabase-js"/, "lib/supabase.ts owns the single @supabase/supabase-js import");
});

test("the account surfaces use the one wallet account, not a separate Supabase login", () => {
  const gate = readFileSync(join(root, "components/account/account-gate.tsx"), "utf8");
  assert.match(gate, /useWallet\(\)/, "AccountGate reads the connected wallet account");
  assert.ok(!/lib\/supabase/.test(gate), "AccountGate must not check a Supabase session: the wallet is the account");
  assert.ok(
    !/type="password"|signInWithPassword|signUp\(|resetPasswordForEmail/.test(gate),
    "AccountGate must not offer a separate email/password account",
  );
  assert.ok(!/PLUCO creator account|Create creator account|Sign in to creator account/i.test(gate), "there is no separate creator account sign-up or sign-in");
  for (const file of ["components/layout/navbar.tsx", "components/account/wallet-button.tsx"]) {
    const source = readFileSync(join(root, file), "utf8");
    assert.ok(!/lib\/supabase/.test(source), `${file} must not show a separate Supabase account session`);
    assert.ok(!/Sign out of PLUCO account/.test(source), `${file} must not offer a second account sign-out`);
  }
  for (const file of ["components/account/wallet-buttons.tsx", "components/account/privy-bridge.tsx"]) {
    const source = readFileSync(join(root, file), "utf8");
    assert.ok(!/PLUCO creator account|not your PLUCO creator account/i.test(source), `${file} must not describe a separate creator account`);
  }
});

test("upload surfaces link the wallet's Supabase session on demand", () => {
  for (const file of [
    "components/ui/artwork-uploader.tsx",
    "components/creator/collection-profile-fields.tsx",
  ]) {
    const source = readFileSync(join(root, file), "utf8");
    assert.ok(
      !staticImport(source, "@/lib/supabase"),
      `${file} statically imports @/lib/supabase; go through the wallet session bridge`,
    );
    assert.match(source, /from "@\/lib\/wallet-session"/, `${file} must use the wallet session bridge`);
  }
  const session = readFileSync(join(root, "lib/wallet-session.ts"), "utf8");
  assert.ok(!staticImport(session, "@supabase/supabase-js"), "wallet-session must not statically import supabase-js");
  assert.match(session, /import\("@\/lib\/supabase"\)/, "wallet-session loads supabase-js on demand");
  assert.match(session, /import\("ethers"\)/, "wallet-session loads ethers on demand");
  assert.match(session, /signInWithWeb3/, "wallet-session signs in to Supabase with the wallet (Sign-In with Ethereum)");
});

test("root-layout components keep ethers out of the shared bundle", () => {
  for (const file of [
    "components/account/account-gate.tsx",
    "components/layout/navbar.tsx",
    "components/layout/footer.tsx",
    "components/layout/site-footer.tsx",
    "components/account/wallet-button.tsx",
    "components/account/wallet-buttons.tsx",
    "components/account/wallet-provider.tsx",
    "components/account/walletconnect-modal.tsx",
  ]) {
    const source = readFileSync(join(root, file), "utf8");
    assert.ok(!/from\s+["']ethers["']/.test(source), `${file} must not statically import ethers`);
    assert.ok(
      !staticImport(source, "@/lib/wallet/embedded-wallet"),
      `${file} must not statically import the embedded wallet (it pulls ethers)`,
    );
  }
  const walletButton = readFileSync(join(root, "components/account/wallet-button.tsx"), "utf8");
  assert.match(walletButton, /import\("@\/lib\/wallet\/embedded-wallet"\)/, "WalletButton should load the embedded wallet on demand");
});
