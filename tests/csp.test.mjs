import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  buildCspPolicy,
  CSP_CONNECT_WSS_HOSTS,
  CSP_ENFORCE,
  CSP_FRAME_HOSTS,
  CSP_REPORT_PATH,
  CSP_SCRIPT_HOSTS,
  cspHeaderName,
  generateNonce,
  isValidNonce,
} from "../lib/csp.ts";
import {
  clientKey,
  combineSignalWithTimeout,
  createRateLimiter,
  createTtlCache,
  rateLimitResponse,
  withAbortTimeout,
} from "../lib/server-guard.ts";
import { fetchPublicJson } from "../lib/market/uri.ts";
import { guardedRead } from "../lib/seo.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

function directives(policy) {
  const map = new Map();
  for (const part of policy.split(";")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length) map.set(tokens[0], tokens.slice(1));
  }
  return map;
}

test("production policy is nonce + strict-dynamic with no unsafe script allowances", () => {
  const nonce = generateNonce();
  const policy = buildCspPolicy({ nonce });
  const d = directives(policy);
  assert.deepEqual(d.get("default-src"), ["'self'"]);
  const script = d.get("script-src");
  assert.ok(script.includes("'self'"));
  assert.ok(script.includes(`'nonce-${nonce}'`));
  assert.ok(script.includes("'strict-dynamic'"));
  assert.ok(!script.includes("'unsafe-eval'"), "production must not allow eval");
  assert.ok(!script.includes("'unsafe-inline'"), "production must not allow inline scripts");
  assert.ok(!policy.includes("'unsafe-eval'"));
  // Enumerated wallet hosts are the strict-dynamic fallback allowlist.
  for (const host of CSP_SCRIPT_HOSTS) assert.ok(script.includes(host), host);
  for (const vendor of ["privy.io", "walletconnect.com", "walletconnect.org", "coinbase.com", "metamask.io"]) {
    assert.ok(script.some((token) => token.includes(vendor)), vendor);
  }
  // Dev-only eval allowance never leaks into the production policy.
  assert.ok(directives(buildCspPolicy({ nonce, dev: true })).get("script-src").includes("'unsafe-eval'"));
});

test("frame/connect/report directives stay enumerated where they must be", () => {
  const d = directives(buildCspPolicy({ nonce: generateNonce() }));
  assert.deepEqual(d.get("frame-src"), ["'self'", ...CSP_FRAME_HOSTS]);
  assert.ok(!d.get("frame-src").includes("https:"), "frames must not be wholesale https:");
  const connect = d.get("connect-src");
  // https: wholesale is deliberate (creator metadata + custom RPC);
  // sockets are enumerated per vendor.
  assert.ok(connect.includes("https:"));
  for (const host of CSP_CONNECT_WSS_HOSTS) assert.ok(connect.includes(host), host);
  assert.ok(!connect.includes("wss:"), "sockets must not be wholesale wss:");
  assert.deepEqual(d.get("object-src"), ["'none'"]);
  assert.deepEqual(d.get("base-uri"), ["'self'"]);
  assert.deepEqual(d.get("frame-ancestors"), ["'self'"]);
  assert.deepEqual(d.get("report-to"), ["csp"]);
  assert.deepEqual(d.get("report-uri"), [CSP_REPORT_PATH]);
  assert.equal(CSP_REPORT_PATH, "/api/csp-report/");
});

test("nonces are fresh, valid, and header-injection proof", () => {
  const a = generateNonce();
  const b = generateNonce();
  assert.notEqual(a, b);
  assert.ok(isValidNonce(a) && isValidNonce(b));
  assert.ok(!isValidNonce("short"));
  assert.ok(!isValidNonce("x".repeat(20) + "; script-src *"));
  assert.throws(() => buildCspPolicy({ nonce: "bad;nonce-value-here" }));
  assert.throws(() => buildCspPolicy({ nonce: "" }));
});

test("Next layer stays report-only; the Worker enforces the full policy", () => {
  // Cached HTML is baked nonce-less, so proxy.ts cannot enforce;
  // worker.ts stamps its nonce into the finished HTML instead.
  // Changing either flag must update lib/csp.ts and this test.
  assert.equal(CSP_ENFORCE, false);
  assert.equal(cspHeaderName(), "Content-Security-Policy-Report-Only");
  assert.equal(cspHeaderName(true), "Content-Security-Policy");
  assert.match(read("lib/csp.ts"), /CSP_WORKER_ENFORCE = true/);
  assert.match(read("worker.ts"), /HTMLRewriter/);
  assert.match(read("wrangler.jsonc"), /"main": "worker\.ts"/);
});

test("proxy stamps the nonce on request and response; config sets no duplicate CSP", () => {
  const proxy = read("proxy.ts");
  assert.match(proxy, /generateNonce\(\)/);
  assert.match(proxy, /requestHeaders\.set\("x-nonce", nonce\)/);
  assert.match(proxy, /requestHeaders\.set\("Content-Security-Policy", policy\)/);
  assert.match(proxy, /cspResponseHeaders\(policy\)/);
  assert.match(proxy, /Reporting-Endpoints/);
  assert.match(proxy, /_next\/static/);
  assert.match(proxy, /api\(\?:/);
  const config = read("next.config.ts");
  assert.doesNotMatch(config, /key: "Content-Security-Policy/);
  assert.doesNotMatch(config, /unsafe-eval/);
});

test("token bucket bursts, refills, and reports retry delay", () => {
  let now = 1_000_000;
  const limiter = createRateLimiter({ capacity: 3, refillPerSecond: 1, now: () => now });
  assert.equal(limiter.consume("a").allowed, true);
  assert.equal(limiter.consume("a").remaining, 1);
  assert.equal(limiter.consume("a").allowed, true);
  const denied = limiter.consume("a");
  assert.equal(denied.allowed, false);
  assert.equal(denied.retryAfterMs, 1000);
  // Other keys are unaffected; refill is time-based, capped at capacity.
  assert.equal(limiter.consume("b").allowed, true);
  now += 10_000;
  assert.equal(limiter.consume("a").remaining, 2);
  const response = rateLimitResponse(denied);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "1");
  assert.equal(rateLimitResponse({ allowed: true, remaining: 1, retryAfterMs: 0 }), null);
});

test("token bucket key map is bounded", () => {
  const limiter = createRateLimiter({ capacity: 1, refillPerSecond: 1, maxKeys: 5 });
  for (let i = 0; i < 50; i += 1) limiter.consume("key-" + i);
  assert.ok(limiter.size() <= 5);
});

test("clientKey prefers the edge IP and rejects hostile header shapes", () => {
  const headers = new Headers({
    "cf-connecting-ip": "203.0.113.7",
    "x-forwarded-for": "198.51.100.1, 10.0.0.1",
  });
  assert.equal(clientKey(headers), "203.0.113.7");
  // Bare x-forwarded-for is client-spoofable: shared bucket, not a
  // fresh per-request key (see batch-b regression for trust rules).
  assert.equal(clientKey(new Headers({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" })), "shared");
  assert.equal(
    clientKey(new Headers({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" }), { trustForwardedFor: true }),
    "198.51.100.1"
  );
  assert.equal(clientKey(new Headers({ "x-forwarded-for": "x".repeat(200) })), "shared");
  assert.equal(clientKey(new Headers({ "cf-connecting-ip": "a b;c" })), "shared");
  assert.equal(clientKey(new Headers()), "shared");
});

test("withAbortTimeout actually aborts cooperative work at the deadline", async () => {
  let aborted = false;
  const result = await withAbortTimeout(10, (signal) =>
    new Promise((resolve) => {
      signal.addEventListener("abort", () => {
        aborted = true;
        resolve("late");
      });
    })
  );
  assert.equal(result, null);
  assert.equal(aborted, true);
  assert.equal(await withAbortTimeout(1000, async () => 42), 42);
  assert.equal(
    await withAbortTimeout(1000, async () => {
      throw new Error("upstream down");
    }),
    null
  );
});

test("combineSignalWithTimeout aborts on caller signal or timeout", async () => {
  const caller = new AbortController();
  const combined = combineSignalWithTimeout(caller.signal, 60_000);
  caller.abort();
  assert.equal(combined.signal.aborted, true);
  combined.cleanup();
  const timed = combineSignalWithTimeout(undefined, 5);
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(timed.signal.aborted, true);
  timed.cleanup();
});

test("TTL cache serves positives longer than negatives and dedupes in-flight", async () => {
  let now = 0;
  let loads = 0;
  const cache = createTtlCache({
    positiveTtlMs: 60_000,
    negativeTtlMs: 30_000,
    isNegative: (value) => value === null,
    maxEntries: 3,
    now: () => now,
  });
  const loadGood = async () => {
    loads += 1;
    return "good";
  };
  assert.equal(await cache.getOrLoad("k", loadGood), "good");
  now = 45_000;
  assert.equal(await cache.getOrLoad("k", loadGood), "good");
  assert.equal(loads, 1, "positive entry still fresh at 45s");
  now = 61_000;
  assert.equal(await cache.getOrLoad("k", loadGood), "good");
  assert.equal(loads, 2, "positive entry expired after 60s");

  let negativeLoads = 0;
  const loadNull = async () => {
    negativeLoads += 1;
    return null;
  };
  now = 100_000;
  assert.equal(await cache.getOrLoad("missing", loadNull), null);
  now = 120_000;
  assert.equal(await cache.getOrLoad("missing", loadNull), null);
  assert.equal(negativeLoads, 1, "negative entry still fresh at 20s");
  now = 131_000;
  assert.equal(await cache.getOrLoad("missing", loadNull), null);
  assert.equal(negativeLoads, 2, "negative entry expired after 30s");

  // Concurrent loads for one key share a single upstream read.
  let concurrent = 0;
  const slow = async () => {
    concurrent += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return "slow";
  };
  const [one, two] = await Promise.all([
    cache.getOrLoad("slow", slow),
    cache.getOrLoad("slow", slow),
  ]);
  assert.equal(one, "slow");
  assert.equal(two, "slow");
  assert.equal(concurrent, 1);
  assert.ok(cache.size() <= 3);
});

test("guardedRead passes a deadline signal that fires", async () => {
  let sawAbort = false;
  const result = await guardedRead(
    (signal) =>
      new Promise((resolve) => {
        signal.addEventListener("abort", () => {
          sawAbort = true;
          resolve("late");
        });
      }),
    10
  );
  assert.equal(result, null);
  assert.equal(sawAbort, true);
  // Promise form still works for signal-less callers (sitemap).
  assert.equal(await guardedRead(Promise.resolve("ok"), 1000), "ok");
});

test("an aborted signal stops metadata fetches before any request", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const controller = new AbortController();
    controller.abort();
    assert.equal(
      await fetchPublicJson("https://example.com/meta.json", { signal: controller.signal }),
      null
    );
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test("collection/item metadata routes carry ISR + negative cache + abort wiring", () => {
  for (const path of ["app/collections/[address]/page.tsx", "app/items/[id]/page.tsx"]) {
    const page = read(path);
    assert.match(page, /export const revalidate = 60;/, path);
    // Without force-static + generateStaticParams the no-store
    // metadata fetches make the route dynamic and revalidate is
    // silently ignored (verified against a production build).
    assert.match(page, /export const dynamic = "force-static";/, path);
    assert.match(page, /export function generateStaticParams/, path);
    assert.match(page, /createTtlCache/, path);
    assert.match(page, /negativeTtlMs: 30_000/, path);
    assert.match(page, /guardedRead\(/, path);
  }
  assert.match(read("app/collections/[address]/page.tsx"), /readCollectionMetadata\(contractUri, data\?\.metadataURI, \{ signal \}\)/);
  assert.match(read("app/items/[id]/page.tsx"), /loadItemById\(id, signal\)/);
});

test("csp-report route rate-limits before reading the body and still answers 204", async () => {
  const route = read("app/api/csp-report/route.ts");
  assert.match(route, /createRateLimiter/);
  assert.ok(
    route.indexOf("reportLimiter.consume") < route.indexOf("readBodyCapped(request)"),
    "limiter must run before the body read"
  );
  const { POST } = await import("../app/api/csp-report/route.ts");
  const body = JSON.stringify([
    { type: "csp-violation", body: { effectiveDirective: "script-src", disposition: "report" } },
  ]);
  // Burst capacity is 30: a 40-report flood from one client is dropped
  // past the bucket, every response still 204 (no oracle).
  for (let i = 0; i < 40; i += 1) {
    const response = await POST(
      new Request("https://example.com/api/csp-report/", {
        method: "POST",
        headers: { "cf-connecting-ip": "203.0.113.99", "content-type": "application/reports+json" },
        body,
      })
    );
    assert.equal(response.status, 204);
  }
});
