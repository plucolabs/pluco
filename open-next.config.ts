import { defineCloudflareConfig } from "@opennextjs/cloudflare";

/**
 * OpenNext Cloudflare adapter config.
 * Minimal preset: SSR + ISR served by the Worker, no cache bindings required
 * (the adapter falls back to in-memory/disk caching locally and Cloudflare's
 * default cache in production). Add KV/R2/D1 adapters here if the app later
 * needs persistent server-side cache or storage.
 */
export default defineCloudflareConfig({});
