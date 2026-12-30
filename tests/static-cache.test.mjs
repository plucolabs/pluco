import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Guards the static-asset delivery budget on Cloudflare Workers:
// - hashed build output must be served immutable for a year (Workers default
//   is max-age=0, must-revalidate, which revalidates every chunk per visit);
// - the shared social card must exist and stay small for crawler fetches.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const headers = readFileSync(join(root, "public/_headers"), "utf8");

test("hashed Next.js build assets are cached immutable for a year", () => {
  const rule = /^\/_next\/static\/\*\s*\n((?:[ \t]+.+\n?)+)/m.exec(headers);
  assert.ok(rule, "public/_headers must have a /_next/static/* rule");
  const cache = /Cache-Control:\s*(.+)/i.exec(rule[1]);
  assert.ok(cache, "the /_next/static/* rule must set Cache-Control");
  assert.match(cache[1], /max-age=31536000/);
  assert.match(cache[1], /immutable/);
});

test("runtime config and contract artifacts stay uncached", () => {
  for (const path of ["/config.json", "/contracts/*"]) {
    const rule = new RegExp("^" + path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\n((?:[ \\t]+.+\\n?)+)", "m").exec(headers);
    assert.ok(rule, `public/_headers must keep the ${path} rule`);
    assert.match(rule[1], /Cache-Control:\s*no-store/i, `${path} must not be cached`);
  }
});

test("the social card referenced by the metadata exists and stays under budget", () => {
  const seo = readFileSync(join(root, "lib/seo.ts"), "utf8");
  const match = /url:\s*asset\("(\/og\/[^"]+)"\)/.exec(seo);
  assert.ok(match, "lib/seo.ts must point OG_IMAGE at an /og/ file");
  const file = join(root, "public", match[1].replace(/^\//, ""));
  assert.ok(existsSync(file), `missing social card ${match[1]}`);
  const bytes = statSync(file).size;
  assert.match(match[1], /\.(jpg|jpeg|webp)$/i, "the social card should be a compressed image (jpg/webp)");
  assert.ok(bytes > 0 && bytes <= 250 * 1024, `social card is ${Math.round(bytes / 1024)} KB, over the 250 KB guard`);
});
