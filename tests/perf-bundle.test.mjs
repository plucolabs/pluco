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

test("root-layout components and upload surfaces load lib/supabase on demand", () => {
  for (const file of [
    "components/account/account-gate.tsx",
    "components/layout/navbar.tsx",
    "components/account/wallet-button.tsx",
    "components/ui/artwork-uploader.tsx",
    "components/creator/collection-profile-fields.tsx",
  ]) {
    const source = readFileSync(join(root, file), "utf8");
    assert.ok(
      !staticImport(source, "@/lib/supabase"),
      `${file} statically imports @/lib/supabase; use import("@/lib/supabase") so supabase-js is an async chunk`,
    );
    assert.match(source, /import\("@\/lib\/supabase"\)/, `${file} must load @/lib/supabase with a dynamic import()`);
  }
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
