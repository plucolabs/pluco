/**
 * Deploy public/brand/pluco-logo-tile.png: the black rounded tile
 * with the white wordmark, visible on light and dark email clients
 * (Privy email-code branding). It is the same artwork as
 * pluco-tile-dark.png; generated at build time so the deployed PNG
 * always matches the committed tile.
 */
import { copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
copyFileSync(
  join(root, "public/brand/pluco-tile-dark.png"),
  join(root, "public/brand/pluco-logo-tile.png"),
);
