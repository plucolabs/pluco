// Wrangler runs this before deploying or previewing the Worker (wrangler.jsonc -> build.command),
// including `npx wrangler preview`, which Cloudflare Workers Builds runs for non-production
// branches. Those preview builds can arrive after a plain `next build`, so `.open-next/worker.js`
// does not exist yet and the deploy fails with "entry-point file ... was not found". Build the
// OpenNext Worker here when it is missing; when the production flow has already built it
// (`npm run build:workers`), do nothing.
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const worker = join(root, ".open-next", "worker.js");

if (process.env.PLUCO_OPEN_NEXT_BUILDING || process.env.WRANGLER_COMMAND === "types") process.exit(0);
if (existsSync(worker)) {
  console.log("[ensure-open-next] .open-next/worker.js found; using the existing OpenNext build.");
  process.exit(0);
}
console.log("[ensure-open-next] .open-next/worker.js not found; running `opennextjs-cloudflare build`.");
execSync("npx opennextjs-cloudflare build", {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, PLUCO_OPEN_NEXT_BUILDING: "1" },
});
