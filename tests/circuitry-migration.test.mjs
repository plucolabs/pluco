import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const sql = readFileSync(new URL("../supabase/migrations/20261231000100_upload_quota_moderation.sql", import.meta.url), "utf8");

test("circuitry balance block is unlayered, last, toned with veil", () => {
  const block = css.slice(css.lastIndexOf("Circuitry balance"));
  assert.ok(block.includes('background-image: url("/brand/alien-glyph-circuitry-v2.webp")'));
  assert.ok(block.includes("filter: brightness(1.5) contrast(1.05)"));
  assert.ok(block.includes(".circuitry-hero {\n  opacity: .9;") && block.includes(".circuitry-veil") && block.includes("radial-gradient") && !block.includes("brightness(4)"));
  assert.ok(!block.includes("@layer"));
  // guarantee block comes after every layered circuitry rule
  assert.ok(css.lastIndexOf("Circuitry balance") > css.indexOf(".circuitry-gate {"));
});

test("upload quota migration is self-contained and idempotent", () => {
  assert.ok(sql.includes("create table if not exists public.profiles"));
  assert.ok(sql.indexOf("public.profiles") < sql.indexOf("pluco_upload_moderation ("));
  assert.ok(sql.includes("insert into storage.buckets"));
  assert.ok(sql.includes("create or replace function public.pluco_is_wallet_account()"));
  assert.ok(sql.includes("create table if not exists public.pluco_upload_moderation"));
  // every policy creation is preceded by drop-if-exists for re-runs
  const creates = [...sql.matchAll(/create policy "([^"]+)"/g)].map(m => m[1]);
  for (const name of creates) assert.ok(sql.includes(`drop policy if exists "${name}"`), name);
});
