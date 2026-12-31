import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  buildCspPolicy,
  CSP_FRAME_HOSTS,
  CSP_WORKER_ENFORCE,
  enforcedCspHeaders,
  generateNonce,
  isHtmlDocumentResponse,
} from "../lib/csp.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("worker CSP enforcement is on and scoped to HTML documents only", () => {
  assert.equal(CSP_WORKER_ENFORCE, true);
  assert.equal(isHtmlDocumentResponse("GET", 200, "text/html; charset=utf-8"), true);
  assert.equal(isHtmlDocumentResponse("HEAD", 200, "text/html"), true);
  assert.equal(isHtmlDocumentResponse("GET", 404, "text/html"), true);
  assert.equal(isHtmlDocumentResponse("GET", 500, "text/html"), true);
  // RSC payloads, API JSON, assets and redirects pass through untouched.
  assert.equal(isHtmlDocumentResponse("GET", 200, "text/x-component"), false);
  assert.equal(isHtmlDocumentResponse("GET", 200, "application/json"), false);
  assert.equal(isHtmlDocumentResponse("POST", 200, "text/html"), false);
  assert.equal(isHtmlDocumentResponse("GET", 308, "text/html"), false);
  assert.equal(isHtmlDocumentResponse("GET", 304, "text/html"), false);
  assert.equal(isHtmlDocumentResponse("GET", 200, null), false);
});

test("enforced headers replace report-only with the full nonce policy", () => {
  const nonce = generateNonce();
  const upstream = new Headers({
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": "object-src 'none'",
    "content-security-policy-report-only": "default-src 'self'",
    "content-length": "1234",
    etag: '"abc"',
    "cache-control": "s-maxage=31536000",
  });
  const headers = enforcedCspHeaders(upstream, nonce);
  assert.equal(headers.get("content-security-policy-report-only"), null);
  assert.equal(headers.get("content-security-policy"), buildCspPolicy({ nonce }));
  assert.match(headers.get("content-security-policy"), new RegExp(`'nonce-${nonce.replace(/[+/=]/g, "\\$&")}'`));
  assert.match(headers.get("content-security-policy"), /'strict-dynamic'/);
  assert.doesNotMatch(headers.get("content-security-policy"), /unsafe-eval|unsafe-inline'[^;]*script/);
  assert.equal(headers.get("reporting-endpoints"), 'csp="/api/csp-report/"');
  // Body changes under HTMLRewriter: stale length/etag must go,
  // caching and content type must survive.
  assert.equal(headers.get("content-length"), null);
  assert.equal(headers.get("etag"), null);
  assert.equal(headers.get("cache-control"), "s-maxage=31536000");
  assert.equal(headers.get("content-type"), "text/html; charset=utf-8");
  // Upstream headers object is not mutated.
  assert.equal(upstream.get("content-length"), "1234");
});

test("frame hosts cover the wallet/auth vendors in the SDK bundles", () => {
  for (const host of [
    "https://auth.privy.io",
    "https://accounts.google.com",
    "https://appleid.apple.com",
    "https://cdn.apple-cloudkit.com",
    "https://*.stripe.com",
    "https://*.coinbase.com",
    "https://*.metamask.io",
    "https://*.walletconnect.com",
  ]) {
    assert.ok(CSP_FRAME_HOSTS.includes(host), host);
  }
  const policy = buildCspPolicy({ nonce: generateNonce() });
  assert.match(policy, /form-action 'self' https:\/\/auth\.privy\.io https:\/\/accounts\.google\.com https:\/\/appleid\.apple\.com/);
  assert.match(policy, /wss:\/\/\*\.privy\.systems/);
  assert.match(policy, /script-src-attr 'none'/);
  assert.match(policy, /upgrade-insecure-requests/);
});

test("worker entry wraps OpenNext and stamps every script tag", () => {
  const worker = read("worker.ts");
  assert.match(worker, /from "\.\/\.open-next\/worker\.js"/);
  assert.match(worker, /isHtmlDocumentResponse\(/);
  assert.match(worker, /\.on\("script"/);
  assert.match(worker, /setAttribute\("nonce", nonce\)/);
  assert.match(worker, /enforcedCspHeaders\(response\.headers, nonce\)/);
  // Non-HTML responses return byte-for-byte.
  assert.match(worker, /return response;/);
  assert.match(read("wrangler.jsonc"), /"main": "worker\.ts"/);
  // The build command still generates .open-next/worker.js first.
  assert.match(read("wrangler.jsonc"), /ensure-open-next\.mjs/);
});

test("csp-report logs blocked origin only, never path or query", () => {
  const route = read("app/api/csp-report/route.ts");
  assert.match(route, /safeBlockedOrigin/);
  assert.match(route, /return url\.origin;/);
  assert.doesNotMatch(route, /blockedURL[^)]*console/);
});

test("artwork images default to lazy/async/no-referrer, heroes eager", () => {
  const gateway = read("components/ui/gateway-img.tsx");
  const defaults = gateway.indexOf('loading="lazy"');
  const rest = gateway.indexOf("      {...rest}");
  assert.ok(defaults !== -1 && rest !== -1 && defaults < rest, "caller props must override defaults");
  assert.match(gateway, /decoding="async"/);
  assert.match(gateway, /referrerPolicy="no-referrer"/);
  assert.match(read("components/market/item-detail.tsx"), /loading="eager" fetchPriority="high"/);
  assert.match(read("components/market/collection-detail.tsx"), /loading="eager" fetchPriority="high"/);
});

test("root layout carries WebSite/Organization JSON-LD with real URLs", () => {
  const layout = read("app/layout.tsx");
  assert.match(layout, /"@type": "WebSite"/);
  assert.match(layout, /"@type": "Organization"/);
  assert.match(layout, /serializeJsonLd\(SITE_JSON_LD\)/);
  assert.match(layout, /absoluteUrl\("\/brand\/pluco-badge\.png"\)/);
});

test("LI.FI integrator fee stays 0.5% and circuitry stays visible", () => {
  assert.match(read("lib/wallet/lifi-fee.ts"), /LIFI_INTEGRATOR_FEE = 0\.005/);
  const globals = read("app/globals.css") + read("app/glass.css");
  assert.match(globals, /alien-glyph-circuitry/);
});
