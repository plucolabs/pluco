import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Guards the public metadata contract: every pageMetadata() call carries a
// search-sized title and description, points its canonical at its own route
// with the trailing slash the Worker serves, and no two pages share a title
// or description. Sitemap static routes must resolve to real pages.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appDir = join(root, "app");

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(tsx|ts)$/.test(name)) out.push(full);
  }
  return out;
}

function stringField(body, key) {
  const match = new RegExp(key + ":\\s*\\n?\\s*\"([^\"]*)\"").exec(body);
  return match ? match[1] : null;
}

const entries = [];
for (const file of walk(appDir)) {
  const text = readFileSync(file, "utf8");
  for (const match of text.matchAll(/pageMetadata\(\{([\s\S]*?)\}\)/g)) {
    const body = match[1];
    const description = stringField(body, "description");
    if (!description) continue;
    entries.push({
      file: relative(root, file).replaceAll("\\", "/"),
      title: stringField(body, "title") ?? "",
      description,
      path: stringField(body, "path") ?? "",
    });
  }
}

test("every pageMetadata title and description fits search result limits", () => {
  assert.ok(entries.length >= 25, `expected the app's metadata entries, found ${entries.length}`);
  for (const entry of entries) {
    assert.ok(entry.title.length > 0 && entry.title.length <= 60, `${entry.file}: title is ${entry.title.length} chars`);
    assert.ok(entry.description.length >= 25, `${entry.file}: description is too short`);
    assert.ok(entry.description.length <= 160, `${entry.file}: description is ${entry.description.length} chars (max 160)`);
  }
});

test("canonical paths match the route file and keep the trailing slash", () => {
  for (const entry of entries) {
    assert.ok(entry.path.startsWith("/") && entry.path.endsWith("/"), `${entry.file}: canonical ${entry.path} must start and end with "/"`);
    const segments = dirname(entry.file).split("/");
    const route = segments.slice(1).filter((part) => !part.includes("[")).join("/");
    const expected = route ? `/${route}/` : "/";
    assert.equal(entry.path, expected, `${entry.file}: canonical ${entry.path} should be ${expected}`);
  }
});

test("titles and descriptions are unique across routes", () => {
  const titles = new Map();
  const descriptions = new Map();
  for (const entry of entries) {
    assert.ok(!titles.has(entry.title), `duplicate title "${entry.title}" in ${entry.file} and ${titles.get(entry.title)}`);
    titles.set(entry.title, entry.file);
    assert.ok(!descriptions.has(entry.description), `duplicate description in ${entry.file} and ${descriptions.get(entry.description)}`);
    descriptions.set(entry.description, entry.file);
  }
});

test("every static sitemap route resolves to a real page", () => {
  const sitemap = readFileSync(join(appDir, "sitemap.ts"), "utf8");
  const start = sitemap.indexOf("const routes");
  const block = sitemap.slice(start, sitemap.indexOf("];", start));
  const paths = [...block.matchAll(/path:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(paths.length >= 15, `expected the static route list, found ${paths.length}`);
  for (const path of paths) {
    const page = path === "/" ? join(appDir, "page.tsx") : join(appDir, path.replace(/^\//, ""), "page.tsx");
    assert.ok(statSync(page).isFile(), `sitemap route ${path} has no page at ${relative(root, page)}`);
  }
});


test("root layout reuses OG_IMAGE and keeps its Twitter title on the default title", () => {
  const layout = readFileSync(join(appDir, "layout.tsx"), "utf8");
  assert.match(layout, /import \{[^}]*\bOG_IMAGE\b[^}]*\} from "@\/lib\/seo"/, "app/layout.tsx should import OG_IMAGE from lib/seo");
  assert.match(layout, /openGraph:\s*\{[\s\S]*?images:\s*\[OG_IMAGE\]/, "openGraph should reuse OG_IMAGE");
  assert.match(layout, /twitter:\s*\{[\s\S]*?images:\s*\[OG_IMAGE\.url\]/, "twitter should reuse OG_IMAGE.url");
  const defaultTitle = /default:\s*"([^"]+)"/.exec(layout);
  assert.ok(defaultTitle, "layout should set a default title");
  const twitter = /twitter:\s*\{([\s\S]*?)\n  \}/.exec(layout);
  assert.ok(twitter, "layout should set twitter metadata");
  const twitterTitle = /title:\s*"([^"]+)"/.exec(twitter[1]);
  assert.ok(twitterTitle, "twitter metadata should set a title");
  assert.equal(twitterTitle[1], defaultTitle[1]);
});
