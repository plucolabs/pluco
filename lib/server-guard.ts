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

export type RateLimiterOptions = {
  /** Burst size: tokens a fresh key starts with. */
  capacity: number;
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
}: RateLimiterOptions): RateLimiter {
  if (!(capacity >= 1) || !(refillPerSecond > 0) || !(maxKeys >= 1)) {
    throw new Error("Invalid rate limiter options");
  }
  const buckets = new Map<string, { tokens: number; updatedAt: number }>();
  return {
    consume(key: string, cost = 1): RateLimitDecision {
      const at = now();
      let bucket = buckets.get(key);
      if (!bucket) {
        // Bound memory: evict oldest-inserted keys before growing.
        while (buckets.size >= maxKeys) {
          const oldest = buckets.keys().next().value;
          if (oldest === undefined) break;
          buckets.delete(oldest);
        }
        bucket = { tokens: capacity, updatedAt: at };
        buckets.set(key, bucket);
      } else {
        // Refresh insertion order so eviction drops truly stale keys.
        buckets.delete(key);
        buckets.set(key, bucket);
        const elapsedSeconds = Math.max(0, at - bucket.updatedAt) / 1000;
        bucket.tokens = Math.min(capacity, bucket.tokens + elapsedSeconds * refillPerSecond);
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
        retryAfterMs: Math.ceil((deficit / refillPerSecond) * 1000),
      };
    },
    size: () => buckets.size,
  };
}

const CLIENT_KEY_PATTERN = /^[A-Za-z0-9.:_-]{1,64}$/;

/**
 * Rate-limit key for a request: Cloudflare's cf-connecting-ip first
 * (set by the edge, not the client), then the first x-forwarded-for
 * hop, then x-real-ip. Values are shape-checked and length-capped so
 * a hostile header cannot grow bucket keys without bound; anything
 * unusable shares the single "unknown" bucket rather than bypassing.
 */
export function clientKey(headers: Headers): string {
  const candidates = [
    headers.get("cf-connecting-ip"),
    headers.get("x-forwarded-for")?.split(",")[0],
    headers.get("x-real-ip"),
  ];
  for (const candidate of candidates) {
    const value = candidate?.trim();
    if (value && CLIENT_KEY_PATTERN.test(value)) return value;
  }
  return "unknown";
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
