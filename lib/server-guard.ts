/**
 * Server-side guards shared by API routes and server metadata reads:
 * a token-bucket rate limiter, an AbortController timeout wrapper, and
 * a bounded TTL cache with negative caching + in-flight dedupe.
 *
 * No Next.js imports and no ambient state beyond what callers create,
 * so tests/csp.test.mjs can exercise every piece directly. State is
 * per-isolate (Cloudflare Worker / Node process): these guards bound
 * abuse and upstream load per instance; they are not a distributed
 * quota and must not be presented as one.
 */

// ---------------------------------------------------------------------------
// Token-bucket rate limiter
// ---------------------------------------------------------------------------

export type RateLimitDecision = {
  allowed: boolean;
  /** Whole tokens left after this decision. */
  remaining: number;
  /** Milliseconds until one token is available again (0 when allowed). */
  retryAfterMs: number;
};

/** Bucket key for clients with no trustworthy IP (see clientKey). */
export const SHARED_CLIENT_KEY = "shared";

export type RateLimiterOptions = {
  /** Burst size: tokens a fresh key starts with. */
  capacity: number;
  /**
   * Burst size for the shared unidentified bucket. Defaults to 10x
   * capacity: every unidentified client shares that one bucket, so a
   * per-client-sized limit would let one abuser (or one busy NAT)
   * starve everyone else; the higher aggregate cap still bounds total
   * unidentified traffic. Set equal to capacity to disable.
   */
  sharedCapacity?: number;
  /** Sustained rate: tokens refilled per second. */
  refillPerSecond: number;
  /** Hard cap on tracked keys; oldest keys are evicted beyond it. */
  maxKeys?: number;
  /** Clock override for tests. */
  now?: () => number;
};

export type RateLimiter = {
  consume(key: string, cost?: number): RateLimitDecision;
  /** Tracked key count (bounded by maxKeys). */
  size(): number;
};

export function createRateLimiter({
  capacity,
  refillPerSecond,
  maxKeys = 10_000,
  now = Date.now,
  sharedCapacity = capacity * 10,
}: RateLimiterOptions): RateLimiter {
  if (!(capacity >= 1) || !(refillPerSecond > 0) || !(maxKeys >= 1)) {
    throw new Error("Invalid rate limiter options");
  }
  const buckets = new Map<string, { tokens: number; updatedAt: number }>();
  return {
    consume(key: string, cost = 1): RateLimitDecision {
      const at = now();
      const keyCapacity = key === SHARED_CLIENT_KEY ? sharedCapacity : capacity;
      const keyRefill = key === SHARED_CLIENT_KEY
        ? refillPerSecond * (sharedCapacity / capacity)
        : refillPerSecond;
      let bucket = buckets.get(key);
      if (!bucket) {
        // Bound memory: evict oldest-inserted keys before growing.
        while (buckets.size >= maxKeys) {
          const oldest = buckets.keys().next().value;
          if (oldest === undefined) break;
          buckets.delete(oldest);
        }
        bucket = { tokens: keyCapacity, updatedAt: at };
        buckets.set(key, bucket);
      } else {
        // Refresh insertion order so eviction drops truly stale keys.
        buckets.delete(key);
        buckets.set(key, bucket);
        const elapsedSeconds = Math.max(0, at - bucket.updatedAt) / 1000;
        bucket.tokens = Math.min(keyCapacity, bucket.tokens + elapsedSeconds * keyRefill);
        bucket.updatedAt = at;
      }
      if (bucket.tokens >= cost) {
        bucket.tokens -= cost;
        return { allowed: true, remaining: Math.floor(bucket.tokens), retryAfterMs: 0 };
      }
      const deficit = cost - bucket.tokens;
      return {
        allowed: false,
        remaining: Math.floor(bucket.tokens),
        retryAfterMs: Math.ceil((deficit / keyRefill) * 1000),
      };
    },
    size: () => buckets.size,
  };
}

const CLIENT_KEY_PATTERN = /^[A-Za-z0-9.:_-]{1,64}$/;

export type ClientKeyOptions = {
  /**
   * Trust x-forwarded-for / x-real-ip first hops. Only set this (or
   * PLUCO_TRUST_FORWARDED_FOR=1 in the server environment) when the
   * deployment sits behind a proxy that strips/overwrites those
   * headers; a client can otherwise spoof a fresh bucket per request
   * and rate limiting is decorative. Never derive this from a request
   * header.
   */
  trustForwardedFor?: boolean;
};

function trustedForwardedFor(options?: ClientKeyOptions): boolean {
  if (options?.trustForwardedFor !== undefined) return options.trustForwardedFor;
  try {
    return typeof process !== "undefined" &&
      process.env?.PLUCO_TRUST_FORWARDED_FOR === "1";
  } catch {
    return false;
  }
}

/**
 * Rate-limit key for a request.
 *
 * Trust rules (a spoofable header must never mint a fresh bucket):
 * - cf-connecting-ip: set by the Cloudflare edge, not the client --
 *   trusted as-is (shape-checked).
 * - x-forwarded-for with a cf-ray header (the request really came
 *   through Cloudflare) but no cf-connecting-ip: only the LAST hop is
 *   trusted -- Cloudflare appends the real client IP there; earlier
 *   hops are whatever the client claimed.
 * - x-forwarded-for / x-real-ip first hops: trusted only with the
 *   trusted-proxy flag above.
 * - Otherwise the shared bucket: all unidentified clients share one
 *   key, which createRateLimiter gives a higher aggregate limit (see
 *   sharedCapacity) so the shared bucket bounds total unidentified
 *   traffic without one client starving the rest at a per-client cap.
 *   The trade-off is documented, not hidden: behind an untrusted
 *   proxy with no cf headers, per-client limiting is unavailable
 *   until PLUCO_TRUST_FORWARDED_FOR=1 is set for that deployment.
 */
export function clientKey(headers: Headers, options?: ClientKeyOptions): string {
  const clean = (value: string | null | undefined) => {
    const trimmed = value?.trim();
    return trimmed && CLIENT_KEY_PATTERN.test(trimmed) ? trimmed : null;
  };
  const cfIp = clean(headers.get("cf-connecting-ip"));
  if (cfIp) return cfIp;
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded && headers.get("cf-ray")) {
    const hops = forwarded.split(",");
    const last = clean(hops[hops.length - 1]);
    if (last) return last;
  }
  if (trustedForwardedFor(options)) {
    const first = clean(forwarded?.split(",")[0]) ?? clean(headers.get("x-real-ip"));
    if (first) return first;
  }
  return SHARED_CLIENT_KEY;
}

/**
 * 429 response for a denied decision, or null when allowed. Callers
 * whose contract forbids an error surface (the CSP report sink must
 * always answer 204) use limiter.consume() directly and drop the work
 * silently instead of returning this.
 */
export function rateLimitResponse(decision: RateLimitDecision): Response | null {
  if (decision.allowed) return null;
  const retryAfterSeconds = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
  return new Response(JSON.stringify({ error: "rate_limited" }), {
    status: 429,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Retry-After": String(retryAfterSeconds),
      "X-RateLimit-Remaining": String(decision.remaining),
    },
  });
}

// ---------------------------------------------------------------------------
// AbortController timeout
// ---------------------------------------------------------------------------

/**
 * Run `fn` with an AbortSignal that fires after `ms`. Cooperative
 * work (fetch) is actually cancelled, not merely raced; uncooperative
 * work still loses the race and resolves to null, so a hung upstream
 * can never stall the caller. Any failure also resolves to null —
 * this is for guarded reads where null is the honest fallback.
 */
export async function withAbortTimeout<T>(
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      fn(controller.signal),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(null);
        }, ms);
      }),
    ]);
    // An abort listener may resolve the work synchronously during
    // abort(), winning the race with a late value; the deadline wins.
    return controller.signal.aborted ? null : result;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Combine an optional caller signal with a timeout signal for fetch:
 * aborting either aborts the request. Returns the signal plus a
 * cleanup that detaches listeners/timers once the fetch settles.
 */
export function combineSignalWithTimeout(
  signal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

// ---------------------------------------------------------------------------
// Bounded TTL cache with negative caching + in-flight dedupe
// ---------------------------------------------------------------------------

export type TtlCacheOptions<T> = {
  /** How long a usable value is served without re-loading. */
  positiveTtlMs: number;
  /**
   * How long a negative value (isNegative) is served. Shorter than the
   * positive TTL: a transient upstream failure or a not-yet-registered
   * collection must recover quickly, but repeat hits inside the window
   * must not re-hammer the upstream.
   */
  negativeTtlMs: number;
  isNegative: (value: T) => boolean;
  /** Hard cap on entries; oldest entries are evicted beyond it. */
  maxEntries?: number;
  now?: () => number;
};

export type TtlCache<T> = {
  getOrLoad(key: string, load: () => Promise<T>): Promise<T>;
  size(): number;
};

export function createTtlCache<T>({
  positiveTtlMs,
  negativeTtlMs,
  isNegative,
  maxEntries = 500,
  now = Date.now,
}: TtlCacheOptions<T>): TtlCache<T> {
  if (!(positiveTtlMs > 0) || !(negativeTtlMs > 0) || !(maxEntries >= 1)) {
    throw new Error("Invalid TTL cache options");
  }
  const entries = new Map<string, { value: T; expiresAt: number }>();
  const inFlight = new Map<string, Promise<T>>();
  return {
    async getOrLoad(key: string, load: () => Promise<T>): Promise<T> {
      const hit = entries.get(key);
      if (hit && hit.expiresAt > now()) {
        // Refresh insertion order for oldest-first eviction.
        entries.delete(key);
        entries.set(key, hit);
        return hit.value;
      }
      if (hit) entries.delete(key);
      const pending = inFlight.get(key);
      if (pending) return pending;
      const promise = (async () => {
        const value = await load();
        while (entries.size >= maxEntries) {
          const oldest = entries.keys().next().value;
          if (oldest === undefined) break;
          entries.delete(oldest);
        }
        entries.set(key, {
          value,
          expiresAt: now() + (isNegative(value) ? negativeTtlMs : positiveTtlMs),
        });
        return value;
      })();
      inFlight.set(key, promise);
      try {
        return await promise;
      } finally {
        inFlight.delete(key);
      }
    },
    size: () => entries.size,
  };
}

// ---------------------------------------------------------------------------
// Global concurrency cap (SEO/metadata reads)
// ---------------------------------------------------------------------------

export type ConcurrencyCap = {
  /**
   * Run fn when a slot is free, queueing FIFO beyond maxConcurrent.
   * Rejects when the queue is full (maxQueue) or the optional signal
   * aborts while queued -- queued work whose deadline already fired
   * must not start. Callers that treat failure as "unknown" catch and
   * fall back; the cap never runs work past its bound.
   */
  run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T>;
  active(): number;
  queued(): number;
};

/**
 * Per-isolate semaphore bounding how many upstream reads run at once
 * across ALL requests in this isolate. Per-request bounded maps do not
 * compose: N concurrent SEO metadata renders each fetching 8 creator
 * hosts is 8N sockets to arbitrary hosts. One shared cap (wired into
 * the metadata fetch path in lib/market/uri.ts, which the SEO
 * collection/item reads go through) bounds the aggregate.
 */
export function createConcurrencyCap(
  maxConcurrent: number,
  maxQueue = 128
): ConcurrencyCap {
  if (!(maxConcurrent >= 1) || !(maxQueue >= 0)) {
    throw new Error("Invalid concurrency cap options");
  }
  let activeCount = 0;
  const queue: Array<{
    start: () => void;
    reject: (err: Error) => void;
    signal?: AbortSignal;
    onAbort?: () => void;
  }> = [];
  const pump = () => {
    while (activeCount < maxConcurrent && queue.length) {
      const next = queue.shift()!;
      if (next.signal && next.onAbort) {
        next.signal.removeEventListener("abort", next.onAbort);
      }
      if (next.signal?.aborted) {
        next.reject(new Error("Aborted while queued"));
        continue;
      }
      activeCount += 1;
      next.start();
    }
  };
  return {
    run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
      if (signal?.aborted) return Promise.reject(new Error("Aborted before start"));
      return new Promise<T>((resolve, reject) => {
        const entry = {
          signal,
          onAbort: undefined as (() => void) | undefined,
          reject,
          start: () => {
            // Promise.resolve().then(fn): a synchronous throw in fn
            // must reject and free the slot, not leak it.
            Promise.resolve().then(fn).then(resolve, reject).finally(() => {
              activeCount -= 1;
              pump();
            });
          },
        };
        if (activeCount < maxConcurrent && queue.length === 0) {
          activeCount += 1;
          entry.start();
          return;
        }
        if (queue.length >= maxQueue) {
          reject(new Error("Concurrency cap queue full"));
          return;
        }
        if (signal) {
          entry.onAbort = () => {
            const index = queue.indexOf(entry);
            if (index >= 0) queue.splice(index, 1);
            reject(new Error("Aborted while queued"));
          };
          signal.addEventListener("abort", entry.onAbort, { once: true });
        }
        queue.push(entry);
      });
    },
    active: () => activeCount,
    queued: () => queue.length,
  };
}
