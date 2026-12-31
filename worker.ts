/**
 * Cloudflare Worker entry (wrangler.jsonc "main").
 *
 * Wraps the OpenNext-generated worker (.open-next/worker.js, built
 * by `opennextjs-cloudflare build`; scripts/ensure-open-next.mjs
 * builds it first when a deploy arrives without one) for exactly
 * one job: full CSP enforcement.
 *
 * Why here and not in Next: a nonce minted per request in proxy.ts
 * only matches scripts on dynamically rendered pages. Statically
 * prerendered and ISR-cached HTML is baked nonce-less, so enforcing
 * the nonce/'strict-dynamic' policy at the Next layer would block
 * Next's own bootstrap scripts on every cached page. This wrapper
 * receives the finished HTML -- static, ISR or dynamic -- stamps a
 * fresh nonce onto every <script> tag with HTMLRewriter, and sets
 * the enforcing policy for that same nonce (lib/csp.ts), removing
 * Next's Report-Only header. OpenNext's internal ISR cache is
 * untouched: the rewrite runs per response, after the cached HTML
 * is served, so every response still gets its own unpredictable
 * nonce and static/ISR caching keeps working.
 *
 * Everything that is not an HTML document (API routes, RSC
 * payloads, static assets, redirects) passes through byte-for-byte
 * with its original headers.
 */
import {
  enforcedCspHeaders,
  generateNonce,
  isHtmlDocumentResponse,
} from "./lib/csp";

// The generated OpenNext worker has no type declarations and only
// exists after a build; describe the one surface used here.
// @ts-expect-error -- generated at build time, no types shipped
import openNextWorker from "./.open-next/worker.js";

type WorkerHandler = {
  fetch: (
    request: Request,
    env: unknown,
    ctx: unknown
  ) => Promise<Response>;
};

// HTMLRewriter is a Workers runtime global with no DOM lib type.
declare const HTMLRewriter: new () => {
  on: (
    selector: string,
    handler: { element: (element: { setAttribute: (name: string, value: string) => void }) => void }
  ) => { transform: (response: Response) => Response };
};

const handler = openNextWorker as WorkerHandler;

// Re-export OpenNext's Durable Object classes so adding its queue /
// tag-cache / bucket-purge bindings in wrangler.jsonc later keeps
// working through this wrapper (none are bound today).
// @ts-expect-error -- generated at build time, no types shipped
export { BucketCachePurge, DOQueueHandler, DOShardedTagCache } from "./.open-next/worker.js";

const worker = {
  async fetch(request: Request, env: unknown, ctx: unknown): Promise<Response> {
    const response = await handler.fetch(request, env, ctx);
    if (
      !isHtmlDocumentResponse(
        request.method,
        response.status,
        response.headers.get("content-type")
      ) ||
      typeof HTMLRewriter === "undefined"
    ) {
      return response;
    }
    const nonce = generateNonce();
    const headers = enforcedCspHeaders(response.headers, nonce);
    if (request.method === "HEAD" || response.body === null) {
      return new Response(null, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }
    const rewritten = new HTMLRewriter()
      .on("script", {
        element(element) {
          element.setAttribute("nonce", nonce);
        },
      })
      .transform(response);
    return new Response(rewritten.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};

export default worker;
