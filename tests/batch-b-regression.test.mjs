import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  mintFeeBlockReason,
  repriceBlockReason,
  saleMathMatches,
  unknownPaymentTokenReason,
  validatedNextPath,
  verifySha256Pin,
} from "../components/creator/batch-c-core.ts";
import { buildEnforcingCspSubset, cspResponseHeaders } from "../lib/csp.ts";
import {
  clientKey,
  createConcurrencyCap,
  createRateLimiter,
  SHARED_CLIENT_KEY,
} from "../lib/server-guard.ts";
import { parsePublicHttpsUrl } from "../lib/market/uri.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

// 1. Open redirect: dot-segment normalization must not manufacture //.
test("validatedNextPath rejects normalized protocol-relative paths", () => {
  for (const bad of [
    "/..//evil.com",
    "/../..//evil.com",
    "/./..//evil.com",
    "/%2e%2e//evil.com",
    "/%2E%2E//evil.com",
    "/..%2f..//evil.com",
    "//evil.com",
    "/\\evil.com",
  ]) {
    assert.equal(validatedNextPath(bad), "/", bad);
    assert.equal(validatedNextPath(bad, "/studio"), "/studio", bad);
  }
  assert.equal(validatedNextPath("/launch/"), "/launch/");
  assert.equal(validatedNextPath("/a//b"), "/a//b"); // same-site, single leading slash
  assert.equal(validatedNextPath("/collections/0xabc?x=1"), "/collections/0xabc?x=1");
});

// 2. UPDATE quota/moderation migration.
test("update-quota migration: same checks, reset trigger, advisory lock, idempotent", () => {
  const sql = read("supabase/migrations/20261231000200_upload_update_quota_moderation.sql");
  assert.match(sql, /STATUS: NOT APPLIED/);
  // Advisory lock per uid inside the quota core, before counting.
  assert.match(sql, /pg_advisory_xact_lock\(\s*hashtextextended\('pluco-upload:' \|\| uid_text, 0\)/);
  assert.ok(sql.indexOf("pg_advisory_xact_lock") < sql.indexOf("into total_count"));
  // Replaced size excluded from byte sums.
  assert.match(sql, /filter \(where exclude_name is null or name <> exclude_name\)/);
  assert.match(sql, /total_count <= 500/);
  assert.match(sql, /day_count <= 60/);
  // UPDATE policy carries quota + MIME + extension, like INSERT.
  const updatePolicy = sql.slice(sql.indexOf('"PLUCO users replace their own artwork"'));
  assert.match(updatePolicy, /for update to authenticated/);
  assert.match(updatePolicy, /image\/jpeg.*image\/png.*image\/webp.*image\/gif.*application\/json/s);
  assert.match(updatePolicy, /\\\.\(jpg\|jpeg\|png\|webp\|gif\|json\)\$/);
  assert.match(updatePolicy, /pluco_upload_quota_ok\(coalesce\(\(metadata ->> 'size'\)::bigint, 0\), name\)/);
  // AFTER UPDATE moderation reset to pending.
  assert.match(sql, /create trigger pluco_upload_moderation_reset\s*\nafter update on storage\.objects/);
  assert.match(sql, /set status = 'pending',\s*\n\s*reason = null,\s*\n\s*reviewed_at = null/);
  // Self-contained + idempotent: creates its dependencies, drop-if-exists
  // before every policy/trigger creation.
  assert.match(sql, /insert into storage\.buckets/);
  assert.match(sql, /create table if not exists public\.pluco_upload_moderation/);
  assert.match(sql, /create or replace function public\.pluco_is_wallet_account\(\)/);
  for (const m of sql.matchAll(/create policy "([^"]+)"/g)) {
    assert.ok(sql.includes(`drop policy if exists "${m[1]}"`), m[1]);
  }
  for (const m of sql.matchAll(/create trigger (\w+)/g)) {
    assert.ok(sql.includes(`drop trigger if exists ${m[1]}`), m[1]);
  }
});

// 3. Oversized tokenId excluded + labelled, never rounded.
test("oversized tokenId listings are excluded and labelled", () => {
  const onchain = read("lib/onchain.ts");
  assert.match(onchain, /export function isSafeTokenId/);
  assert.match(onchain, /tokenId <= BigInt\(Number\.MAX_SAFE_INTEGER\)/);
  assert.match(onchain, /OVERSIZED_TOKEN_ID_LABEL/);
  assert.match(onchain, /if \(!isSafeTokenId\(row\.tokenId\)\) \{\s*\n\s*oversizedTokenIds \+= 1;\s*\n\s*return \[\];/);
  assert.match(onchain, /notes\.push\(oversizedTokenIds \+ " " \+ OVERSIZED_TOKEN_ID_LABEL\)/);
  const catalog = read("lib/market/catalog.ts");
  assert.match(catalog, /if \(!isSafeTokenId\(tokenIdBig\)\)/);
  assert.ok(
    catalog.indexOf("isSafeTokenId(tokenIdBig)") < catalog.indexOf("const tokenId = Number(tokenIdBig)"),
    "guard must precede Number() conversion"
  );
});

// 4. Unknown payment token blocks buy/accept honestly.
test("unknown payment token reason blocks, known symbols pass", () => {
  assert.equal(unknownPaymentTokenReason("ETH"), null);
  assert.equal(unknownPaymentTokenReason("USDC"), null);
  assert.match(unknownPaymentTokenReason(null, "0xabc"), /unknown payment token \(0xabc\)/);
  assert.match(unknownPaymentTokenReason(undefined), /Blocked — nothing was sent/);
  for (const path of [
    "components/market/item-detail.tsx",
    "components/market/offer-panel.tsx",
    "components/marketing/live-listings.tsx",
    "components/market/listing-manager.tsx",
  ]) {
    assert.match(read(path), /unknownPaymentTokenReason\(/, path);
  }
  assert.match(read("components/market/item-detail.tsx"), /Unknown payment token — buying blocked/);
  assert.match(read("components/market/offer-panel.tsx"), /Unknown token — blocked/);
});

// 5/6. Fresh fee/royalty at signing; post-approval re-match.
test("reprice block reason: unknown and would-revert both block", () => {
  assert.match(repriceBlockReason(null), /could not be re-read/);
  assert.match(
    repriceBlockReason({ feeWei: 1n, royaltyWei: 9n, sellerWei: null, wouldRevert: true }),
    /sale would revert/
  );
  assert.equal(
    repriceBlockReason({ feeWei: 1n, royaltyWei: 1n, sellerWei: 8n, wouldRevert: false }),
    null
  );
  const manager = read("components/market/listing-manager.tsx");
  assert.match(manager, /Fresh fee\/royalty at signing time/);
  assert.match(manager, /repriceBlockReason\(freshMath\)/);
  const live = read("components/marketing/live-listings.tsx");
  assert.match(live, /Fresh fee\/royalty at signing time/);
  assert.match(live, /repriceBlockReason\(freshMath\)/);
});

test("saleMathMatches is exact; offer-accept and sell re-match after approval", () => {
  const math = { feeWei: 25n, royaltyWei: 75n, sellerWei: 900n, wouldRevert: false };
  assert.equal(saleMathMatches(math, { ...math }), true);
  assert.equal(saleMathMatches(math, { ...math, feeWei: 26n }), false);
  assert.equal(saleMathMatches(math, { ...math, sellerWei: null }), false);
  const offer = read("components/market/offer-panel.tsx");
  const afterApproval = offer.slice(offer.indexOf("After approval (which can take minutes"));
  assert.match(afterApproval, /readMarket\.feeBps\(\)/);
  assert.match(afterApproval, /royaltyInfo\(BigInt\(tokenId\), after\.amount\)/);
  assert.match(afterApproval, /saleMathMatches\(mathAfter/);
  assert.match(afterApproval, /changed after approval/);
  const sell = read("app/sell/page.tsx");
  assert.match(sell, /const mathAfterApproval = await readSigningMath\(\)/);
  assert.match(sell, /saleMathMatches\(mathAfterApproval, signingMath\)/);
  assert.match(sell, /saleMathMatches\(signingMath, saleMath\)/);
});

// 7. IPv6 transition addresses + global metadata concurrency cap.
test("NAT64, 6to4-private and Teredo hosts are rejected", () => {
  for (const bad of [
    "https://[64:ff9b::7f00:1]/x", // NAT64 -> 127.0.0.1
    "https://[64:ff9b::808:808]/x", // NAT64 -> public: still translation prefix
    "https://[64:ff9b:1::1]/x", // local-use NAT64
    "https://[2002:7f00:1::]/x", // 6to4 -> 127.0.0.1
    "https://[2002:a00:1::]/x", // 6to4 -> 10.0.0.1
    "https://[2002:c0a8:101::]/x", // 6to4 -> 192.168.1.1
    "https://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/x", // Teredo
    "https://[2001:0000::1]/x", // Teredo, zero-padded spelling
  ]) {
    assert.equal(parsePublicHttpsUrl(bad), null, bad);
  }
  for (const good of [
    "https://[2002:808:808::]/x", // 6to4 -> public 8.8.8.8
    "https://[2001:4860:4860::8888]/x",
    "https://[2606:4700:4700::1111]/x",
  ]) {
    assert.ok(parsePublicHttpsUrl(good), good);
  }
});

test("concurrency cap bounds aggregate work, queues FIFO, drops aborted", async () => {
  const cap = createConcurrencyCap(2, 2);
  let running = 0;
  let peak = 0;
  const job = (ms) => async () => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, ms));
    running -= 1;
    return ms;
  };
  const results = await Promise.all([
    cap.run(job(20)), cap.run(job(20)), cap.run(job(5)), cap.run(job(5)),
  ]);
  assert.deepEqual(results, [20, 20, 5, 5]);
  assert.equal(peak, 2);
  assert.equal(cap.active(), 0);
  // Queue overflow rejects instead of growing without bound.
  const cap2 = createConcurrencyCap(1, 1);
  const slow = cap2.run(job(30));
  const queued = cap2.run(job(1));
  await assert.rejects(cap2.run(job(1)), /queue full/);
  await Promise.all([slow, queued]);
  // Aborted while queued: never starts.
  const cap3 = createConcurrencyCap(1, 4);
  let started = false;
  const first = cap3.run(job(20));
  const controller = new AbortController();
  const second = cap3.run(async () => { started = true; }, controller.signal);
  controller.abort();
  await assert.rejects(second, /Aborted while queued/);
  await first;
  assert.equal(started, false);
  // Wired into the metadata fetch path SEO reads go through.
  const uri = read("lib/market/uri.ts");
  assert.match(uri, /createConcurrencyCap\(METADATA_FETCH_CONCURRENCY, 256\)/);
  assert.match(uri, /metadataFetchCap\.run\(/);
});

// 8. Artifact SHA-256 pin verification.
test("verifySha256Pin accepts only the pinned bytes", async () => {
  const bytes = new TextEncoder().encode('{"abi":[]}');
  const pin = createHash("sha256").update(bytes).digest("hex");
  assert.equal(await verifySha256Pin(bytes, pin), true);
  assert.equal(await verifySha256Pin(new TextEncoder().encode('{"abi":[1]}'), pin), false);
  assert.equal(await verifySha256Pin(bytes, "not-a-pin"), false);
  for (const path of ["app/launch/page.tsx", "app/mint/page.tsx"]) {
    const page = read(path);
    assert.match(page, /verifySha256Pin\(bytes, COLLECTION_ARTIFACT\.sha256\)/, path);
    assert.ok(
      page.indexOf("verifySha256Pin") < page.indexOf("JSON.parse(new TextDecoder().decode(bytes))"),
      path + ": verify before parse"
    );
  }
});

// 9. Launch persisted treasury/feeBps forced to defaults.
test("launch forces treasury/fee defaults, stale warning removed", () => {
  const launch = read("app/launch/page.tsx");
  assert.match(launch, /setTreasury\(TREASURY_DEFAULT\); setFeeBps\("250"\);/);
  assert.doesNotMatch(launch, /v\("treasury"/);
  assert.doesNotMatch(launch, /v\("feeBps"/);
  assert.doesNotMatch(launch, /Treasury changed from the PLUCO default/);
  assert.doesNotMatch(launch, /Change only if mint fees should go elsewhere/);
});

// 10. Mint feeBps bigint, >10000 / zero-treasury blocks.
test("mintFeeBlockReason: bigint fee over 100% and zero treasury block", () => {
  const treasury = "0x1111111111111111111111111111111111111111";
  assert.equal(mintFeeBlockReason(null, null), null);
  assert.equal(mintFeeBlockReason(250n, treasury), null);
  assert.equal(mintFeeBlockReason(0n, "0x0000000000000000000000000000000000000000"), null);
  assert.match(mintFeeBlockReason(10_001n, treasury), /over 100%/);
  assert.match(mintFeeBlockReason(2n ** 90n, treasury), /over 100%/);
  assert.match(
    mintFeeBlockReason(250n, "0x0000000000000000000000000000000000000000"),
    /zero address.*burned/
  );
  const mint = read("app/mint/page.tsx");
  assert.match(mint, /feeBps: bigint \| null/);
  assert.doesNotMatch(mint, /Number\(BigInt\(feeProbe\.value\)\)/);
  assert.match(mint, /mintFeeBlockReason\(freshFee, freshTreasury\)/);
});

// 11. Enforcing CSP subset + known-extension proxy matcher.
test("enforcing CSP subset rides alongside report-only full policy", () => {
  assert.equal(
    buildEnforcingCspSubset(),
    "script-src-attr 'none'; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
  );
  const headers = cspResponseHeaders("full-policy", false);
  assert.deepEqual(headers, [
    ["Content-Security-Policy-Report-Only", "full-policy"],
    ["Content-Security-Policy", buildEnforcingCspSubset()],
  ]);
  assert.deepEqual(cspResponseHeaders("full-policy", true), [
    ["Content-Security-Policy", "full-policy"],
  ]);
  const proxy = read("proxy.ts");
  assert.match(proxy, /cspResponseHeaders\(policy\)/);
  // Known static extensions only, anchored: dotted document routes
  // still get CSP; real static files are excluded.
  assert.doesNotMatch(proxy, /\.\*\\\\\.\.\*/);
  const source = JSON.parse('"' + /source:\s*\n?\s*"([^"]+)"/.exec(proxy)[1] + '"');
  const matcher = new RegExp("^" + source + "$");
  assert.equal(matcher.test("/collections/0xabc.def/"), true);
  assert.equal(matcher.test("/a.b/c"), true);
  assert.equal(matcher.test("/brand/logo.webp"), false);
  assert.equal(matcher.test("/config.json"), false);
  assert.equal(matcher.test("/api/csp-report/"), false);
  assert.equal(matcher.test("/launch/"), true);
});

// 12. clientKey trust rules + shared bucket higher limit.
test("clientKey trusts XFF only with cf header or trusted flag", () => {
  // cf-connecting-ip wins.
  assert.equal(
    clientKey(new Headers({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "1.2.3.4" })),
    "203.0.113.7"
  );
  // Bare XFF is spoofable: shared bucket.
  assert.equal(
    clientKey(new Headers({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" })),
    SHARED_CLIENT_KEY
  );
  assert.equal(clientKey(new Headers({ "x-real-ip": "198.51.100.1" })), SHARED_CLIENT_KEY);
  assert.equal(clientKey(new Headers()), SHARED_CLIENT_KEY);
  // cf-ray present: only the last (Cloudflare-appended) hop is trusted.
  assert.equal(
    clientKey(new Headers({
      "cf-ray": "abc123-IAD",
      "x-forwarded-for": "6.6.6.6, 198.51.100.9",
    })),
    "198.51.100.9"
  );
  // Trusted-proxy flag: first hop / x-real-ip.
  assert.equal(
    clientKey(
      new Headers({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" }),
      { trustForwardedFor: true }
    ),
    "198.51.100.1"
  );
  assert.equal(
    clientKey(new Headers({ "x-real-ip": "198.51.100.2" }), { trustForwardedFor: true }),
    "198.51.100.2"
  );
  // Hostile shapes never become keys.
  assert.equal(
    clientKey(new Headers({ "cf-connecting-ip": "a b;c" })),
    SHARED_CLIENT_KEY
  );
});

test("shared bucket gets a higher aggregate limit than one client", () => {
  const limiter = createRateLimiter({ capacity: 3, refillPerSecond: 1, now: () => 0 });
  for (let i = 0; i < 3; i += 1) assert.equal(limiter.consume("1.2.3.4").allowed, true);
  assert.equal(limiter.consume("1.2.3.4").allowed, false);
  // Shared bucket: 10x burst by default.
  for (let i = 0; i < 30; i += 1) {
    assert.equal(limiter.consume(SHARED_CLIENT_KEY).allowed, true, "shared " + i);
  }
  assert.equal(limiter.consume(SHARED_CLIENT_KEY).allowed, false);
});
