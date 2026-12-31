import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

function tsxFiles(dir) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.name.endsWith(".tsx") ? [path] : [];
  });
}
const allTsx = [...tsxFiles("app"), ...tsxFiles("components")];

test("search combobox: expanded/activedescendant, arrows, Enter, Escape dismisses list only", () => {
  const navbar = read("components/layout/navbar.tsx");
  for (const id of ["navbar-search-results", "navbar-mobile-search-results"]) {
    assert.match(navbar, new RegExp('aria-controls="' + id + '"'));
    assert.match(navbar, new RegExp('aria-activedescendant=\\{\\w+SearchOpen && activeOption >= 0 \\? "' + id + '-option-"'));
  }
  assert.match(navbar, /role="combobox"/);
  assert.match(navbar, /aria-expanded=\{desktopSearchOpen\}/);
  assert.match(navbar, /aria-expanded=\{mobileSearchOpen\}/);
  assert.match(navbar, /aria-autocomplete="list"/);
  for (const key of ["ArrowDown", "ArrowUp", "Enter", "Escape"]) {
    assert.match(navbar, new RegExp('event\\.key === "' + key + '"'), key);
  }
  // Escape dismisses the listbox without closing the surrounding menu dialog.
  assert.match(navbar, /setSearchDismissed\(true\)/);
  assert.match(navbar, /event\.stopPropagation\(\);\s*\n\s*setSearchDismissed\(true\)/);
  // Clearing returns focus to the input instead of dropping it to <body>.
  assert.match(navbar, /desktopSearchRef\.current\?\.focus\(\)/);
  assert.match(navbar, /mobileSearchRef\.current\?\.focus\(\)/);
});

test("search options: pattern routes, tokens and collections share one option index space", () => {
  const results = read("components/layout/search-results.tsx");
  assert.match(results, /role="listbox"/);
  assert.match(results, /id=\{id \+ "-option-" \+ index\}/);
  assert.match(results, /aria-selected=\{activeIndex === index\}/);
  assert.match(results, /patternRoutes\.length \+ index/);
  assert.match(results, /patternRoutes\.length \+ tokens\.length \+ index/);
  assert.match(results, /aria-busy=\{loading \|\| undefined\}/);
});

test("dialog hook: topmost-only keys, container trap, focus restore guard", () => {
  const hook = read("components/ui/use-dialog.ts");
  assert.match(hook, /dialogStack/);
  assert.match(hook, /dialogStack\[dialogStack\.length - 1\] !== token/);
  assert.match(hook, /event\.key === "Escape"/);
  assert.match(hook, /event\.key !== "Tab"/);
  // Shift+Tab from the container itself wraps to the last control.
  assert.match(hook, /active === container/);
  // No focusable controls: Tab is swallowed, focus stays on the dialog.
  assert.match(hook, /if \(!items\.length\) \{[\s\S]*?event\.preventDefault\(\);[\s\S]*?container\?\.focus\(\)/);
  assert.match(hook, /previouslyFocused\.focus/);
  assert.match(hook, /focusInsideDialog/);
  assert.match(hook, /setAttribute\("tabindex", "-1"\)/);
  // Every modal surface uses the shared hook, navbar drawers included.
  for (const file of [
    "components/account/walletconnect-modal.tsx",
    "components/market/multi-chain-token-market.tsx",
    "components/market/explore-view.tsx",
    "components/layout/navbar.tsx",
  ]) assert.match(read(file), /useDialog\(/, file + " must use the shared dialog hook");
  const navbar = read("components/layout/navbar.tsx");
  assert.match(navbar, /aria-haspopup="dialog"[\s\S]*?aria-controls="navbar-account-drawer"/);
  assert.match(navbar, /id="navbar-account-drawer"[\s\S]*?role="dialog"[\s\S]*?aria-modal="true"/);
  // Backdrops are mouse-only: never in the tab order.
  assert.equal((navbar.match(/tabIndex=\{-1\}\n\s+onClick=\{\(\) => set(?:Open|MenuOpen)\(false\)\}/g) ?? []).length, 2);
  // Non-modal popovers restore focus on outside-click close, no trap.
  assert.match(read("components/layout/alerts-button.tsx"), /closePanelRef\.current\(focusInside\)/);
  assert.match(read("components/layout/alerts-button.tsx"), /if \(restoreFocus\) buttonRef\.current\?\.focus\(\)/);
  assert.match(read("components/account/wallet-button.tsx"), /focusInside[\s\S]*?openerRef\.current\?\.focus\(\)/);
});

test("every table scroll wrapper is a labelled, keyboard-focusable region", () => {
  let tables = 0;
  for (const file of allTsx) {
    const source = read(file);
    for (const match of source.matchAll(/<table\b/g)) {
      tables += 1;
      const before = source.slice(Math.max(0, match.index - 400), match.index);
      assert.match(
        before,
        /tabIndex=\{0\} role="region" aria-label=/,
        file + " table wrapper must be tabIndex=0 role=region with an aria-label",
      );
    }
  }
  assert.ok(tables >= 4, "expected the known tables, found " + tables);
});

test("decorative lucide icons are aria-hidden at every call site", () => {
  const offenders = [];
  for (const file of allTsx) {
    if (file.endsWith("components/ui/market-icons.tsx")) continue; // spreads aria-hidden via props
    const source = read(file);
    const names = new Set(["Icon", "KindIcon"]);
    for (const match of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"lucide-react"/g)) {
      for (const part of match[1].split(",")) {
        const name = part.trim();
        if (name && !name.startsWith("type ")) names.add(name.split(" as ").pop().trim());
      }
    }
    for (const name of names) {
      for (const match of source.matchAll(new RegExp("<" + name + "\\b[^>]*?/?>", "gs"))) {
        if (!match[0].includes("aria-hidden") && !match[0].includes("aria-label")) {
          offenders.push(file + ": " + match[0].replace(/\s+/g, " ").slice(0, 80));
        }
      }
    }
  }
  assert.deepEqual(offenders, []);
  assert.match(read("components/ui/market-icons.tsx"), /"aria-hidden": true/);
});

test("brand/eth/chain marks are decorative; the unit they carried stays in text", () => {
  const brand = read("components/ui/brand-icons.tsx");
  assert.match(brand, /"aria-hidden": ariaHidden = true/);
  assert.match(brand, /role=\{decorative \? undefined : "img"\}/);
  assert.match(read("components/ui/eth-icon.tsx"), /alt="" aria-hidden="true"/);
  assert.match(read("components/ui/chain-icon.tsx"), /alt=""\s*\n\s*aria-hidden="true"/);
  assert.match(read("components/account/wallet-avatar.tsx"), /aria-hidden="true"/);
  // Prices where the ETH mark alone carried the unit keep an sr-only unit.
  for (const file of ["app/app/page.tsx", "app/app/feed/page.tsx", "app/app/explore/page.tsx"]) {
    assert.match(read(file), /<EthIcon size=\{11\} \/><span className="sr-only">ETH<\/span>/, file);
  }
});

test("form errors: aria-invalid + aria-describedby to a role=alert message", () => {
  const forms = [
    "components/account/embedded-wallet-setup.tsx",
    "components/account/wallet-send.tsx",
    "components/account/bitcoin-send.tsx",
    "components/account/wallet-panel.tsx",
    "components/creator/creator-claim-form.tsx",
    "components/creator/collection-profile-fields.tsx",
    "components/ui/artwork-uploader.tsx",
    "components/market/offer-panel.tsx",
    "components/market/listing-manager.tsx",
    "components/market/multi-chain-token-market.tsx",
    "app/sell/page.tsx",
    "app/mint/page.tsx",
    "app/launch/page.tsx",
  ];
  for (const file of forms) {
    const source = read(file);
    assert.match(source, /aria-invalid=/, file + " must mark the invalid field");
    assert.match(source, /aria-describedby=/, file + " must describe the field by its error");
    assert.match(source, /role=(?:"alert"|\{[^}]*"alert")/, file + " error must announce as an alert");
  }
  // The custom-token error is surfaced inside the picker dialog, not behind it.
  assert.match(read("components/market/multi-chain-token-market.tsx"), /id="custom-token-error" role="alert"/);
});

test("identity: wordmark is always the image asset, black-and-white tokens", () => {
  const logo = read("components/layout/logo.tsx");
  assert.match(logo, /pluco-wordmark-white\.png/);
  assert.match(logo, /aria-label="PLUCO home"/);
  assert.match(read("components/layout/footer.tsx"), /<Logo small \/>/);
  assert.match(read("app/brand/page.tsx"), /pluco-wordmark-white\.png"\)\} alt="PLUCO wordmark"/);
  const globals = read("app/globals.css");
  assert.match(globals, /--ink: #050505/);
  assert.match(globals, /--paper: #f5f5f3/);
  // No typed-text wordmark as a heading anywhere.
  for (const file of allTsx) {
    assert.doesNotMatch(read(file), /<h[12][^>]*>\s*PLUCO\s*<\/h[12]>/, file);
  }
});

test("CSS layers: headings/base in @layer base, components layered, touch floor unlayered", () => {
  const globals = read("app/globals.css");
  const baseStart = globals.indexOf("@layer base {");
  const heading = globals.indexOf("h1, h2, h3, h4 {");
  assert.ok(baseStart >= 0 && heading > baseStart, "h1-h4 must live inside @layer base");
  // No unlayered heading rule before the layer (it would beat mt-*/font-* utilities).
  assert.doesNotMatch(globals.slice(0, baseStart), /h1, h2, h3, h4/);
  assert.match(globals, /@layer components \{[\s\S]*?\.wrap \{/);
  assert.match(globals, /@layer components \{[\s\S]*?\.skip-link \{/);

  const glass = read("app/glass.css");
  assert.match(glass, /@layer components \{[\s\S]*?header \{/);
  assert.match(glass, /@layer components \{[\s\S]*?\.text-gold \{/);
  // The 44px floor stays unlayered so it beats the layered size utilities.
  const floor = glass.indexOf('[class~="h-11"]');
  const layerBefore = glass.lastIndexOf("@layer components {", floor);
  const layerCloseBefore = glass.lastIndexOf("\n}\n", floor);
  assert.ok(floor > 0 && layerCloseBefore > layerBefore, "touch floor must sit outside @layer components");
  assert.match(glass, /min-height: 44px/);
});
