import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const sql = readFileSync(new URL("../supabase/migrations/20261231000100_upload_quota_moderation.sql", import.meta.url), "utf8");

test("circuitry guarantee block is unlayered, last, decisive", () => {
  const block = css.slice(css.lastIndexOf("Circuitry visibility guarantee"));
  assert.ok(block.includes('background-image: url("/brand/alien-glyph-circuitry-v2.webp")'));
  assert.ok(block.includes("filter: brightness(4) contrast(1.15)"));
  assert.ok(block.includes(".circuitry-hero {\n  opacity: 1;"));
  assert.ok(!block.includes("@layer"));
  // guarantee block comes after every layered circuitry rule
  assert.ok(css.lastIndexOf("Circuitry visibility guarantee") > css.indexOf(".circuitry-gate {"));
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
