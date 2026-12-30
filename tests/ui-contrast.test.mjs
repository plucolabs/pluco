import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// WCAG 2.2 AA contrast guard for the PLUCO palette and the Liquid Glass
// material: text on a glass surface must stay >= 4.5:1 even when the content
// behind the lens is pure white. Computed from the real CSS custom properties
// so a brighter glass fill or a paler text token fails the build.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const globals = readFileSync(join(root, "app/globals.css"), "utf8");
const glass = readFileSync(join(root, "app/glass.css"), "utf8");

const channel = (value) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const blend = (top, alpha, base) => top.map((value, i) => alpha * value + (1 - alpha) * base[i]);
const hex = (value) => {
  const raw = value.replace("#", "");
  const full = raw.length === 3 ? [...raw].map((c) => c + c).join("") : raw;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
};

const INK = (() => {
  const value = /--ink:\s*(#[0-9a-fA-F]{3,6})/.exec(globals);
  assert.ok(value, "app/globals.css must define --ink");
  return hex(value[1]);
})();
const token = (name) => {
  const value = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,6})`).exec(globals);
  assert.ok(value, `app/globals.css must define --${name}`);
  return hex(value[1]);
};
const WHITE = [255, 255, 255];

test("palette text tokens meet AA on the dark surfaces", () => {
  const surface = token("surface");
  const surface2 = token("surface-2");
  const paper = token("paper");
  const body = token("body");
  const mute = token("mute");
  const faint = token("faint");
  for (const [label, fg, bg] of [
    ["paper on ink", paper, INK],
    ["paper on surface", paper, surface],
    ["body on surface-2", body, surface2],
    ["mute on surface-2", mute, surface2],
    ["faint on ink", faint, INK],
    ["ink on paper (primary button)", INK, paper],
  ]) {
    const ratio = contrast(fg, bg);
    assert.ok(ratio >= 4.5, `${label} is ${ratio.toFixed(2)}:1, below 4.5:1`);
  }
});

test("glass body keeps paper, body and mute text AA over a white backdrop", () => {
  const fill = /--glass-fill:\s*([\s\S]*?);/.exec(glass);
  assert.ok(fill, "app/glass.css must define --glass-fill");
  const rgba = [...fill[1].matchAll(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/g)].map((m) => ({
    color: [Number(m[1]), Number(m[2]), Number(m[3])],
    alpha: Number(m[4]),
  }));
  assert.ok(rgba.length >= 4, "expected a specular highlight plus two body stops in --glass-fill");
  const [highlight, , top, bottom] = rgba;

  const paper = token("paper");
  const body = token("body");
  const mute = token("mute");
  const faint = token("faint");

  for (const [label, backdrop] of [["white", WHITE], ["ink", INK]]) {
    for (const [stopName, stop] of [["top", top], ["bottom", bottom]]) {
      let surface = blend(stop.color, stop.alpha, backdrop);
      if (label === "white" && stopName === "top") surface = blend(highlight.color, highlight.alpha, surface);
      for (const [textLabel, text] of [["paper", paper], ["body", body], ["mute", mute]]) {
        const ratio = contrast(text, surface);
        assert.ok(ratio >= 4.5, `glass ${stopName} over ${label}: ${textLabel} is ${ratio.toFixed(2)}:1, below 4.5:1`);
      }
      if (label === "ink") {
        const ratio = contrast(faint, surface);
        assert.ok(ratio >= 4.5, `glass ${stopName} over ink: faint is ${ratio.toFixed(2)}:1, below 4.5:1`);
      }
    }
  }
});

test("header and footer glass keep body text AA over a white backdrop", () => {
  const body = token("body");
  for (const element of ["header", "footer"]) {
    const rule = new RegExp(`${element}\\s*\\{[^}]*background:\\s*rgba\\((\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([\\d.]+)\\)`).exec(glass);
    assert.ok(rule, `app/glass.css must set ${element} background`);
    const surface = blend([Number(rule[1]), Number(rule[2]), Number(rule[3])], Number(rule[4]), WHITE);
    const ratio = contrast(body, surface);
    assert.ok(ratio >= 4.5, `${element} over white: body text is ${ratio.toFixed(2)}:1, below 4.5:1`);
  }
});

test("secondary button fill keeps paper text AA over a white backdrop", () => {
  const rule = [...glass.matchAll(/\.btn-secondary\s*\{([\s\S]*?)\}/g)]
    .map((m) => [...m[1].matchAll(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/g)])
    .find((stops) => stops.length >= 2);
  assert.ok(rule, "app/glass.css must define the two-stop .btn-secondary fill");
  const stops = rule;
  const paper = token("paper");
  for (const stop of stops) {
    const surface = blend([Number(stop[1]), Number(stop[2]), Number(stop[3])], Number(stop[4]), WHITE);
    const ratio = contrast(paper, surface);
    assert.ok(ratio >= 4.5, `.btn-secondary stop over white: paper is ${ratio.toFixed(2)}:1, below 4.5:1`);
  }
});


test("input placeholders use an AA-contrast token on every input backdrop", () => {
  // Inputs sit on --surface, --surface-2, --ink, and transparent-over-glass;
  // the lightest of those is the glass top stop over a pure-white backdrop,
  // where --faint measures 3.30:1 (below AA). Placeholders must use a token
  // that clears 4.5:1 on all of them.
  const sources = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(tsx|ts)$/.test(name)) sources.push(full);
    }
  };
  walk(join(root, "app"));
  walk(join(root, "components"));

  const used = new Set();
  for (const file of sources) {
    for (const match of readFileSync(file, "utf8").matchAll(/placeholder:text-([a-z0-9-]+)/g)) used.add(match[1]);
  }
  assert.ok(used.size > 0, "expected placeholder:text-* utilities in app/ and components/");
  assert.ok(!used.has("faint"), "placeholder:text-faint fails AA on glass inputs; use placeholder:text-mute");

  const fill = /--glass-fill:\s*([\s\S]*?);/.exec(glass);
  const rgba = [...fill[1].matchAll(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/g)].map((m) => ({
    color: [Number(m[1]), Number(m[2]), Number(m[3])],
    alpha: Number(m[4]),
  }));
  const [highlight, , top] = rgba;
  let glassTopOverWhite = blend(top.color, top.alpha, WHITE);
  glassTopOverWhite = blend(highlight.color, highlight.alpha, glassTopOverWhite);

  const surfaces = [
    ["surface", token("surface")],
    ["surface-2", token("surface-2")],
    ["ink", INK],
    ["glass over white", glassTopOverWhite],
  ];
  for (const name of used) {
    const fg = token(name);
    for (const [label, bg] of surfaces) {
      const ratio = contrast(fg, bg);
      assert.ok(ratio >= 4.5, `placeholder:text-${name} on ${label} is ${ratio.toFixed(2)}:1, below 4.5:1`);
    }
  }
});
