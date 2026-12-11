// #8113: iOS 26+ Home Screen app short-viewport strip (WebKit 301108 / 301994). The fix lives in ONE token,
// --vp-fill-h: 100% everywhere, and only under an installed display mode (standalone, or fullscreen when
// display_override lists it first) the short viewport plus the top inset, capped by 100lvh. These checks read
// the declarations themselves: a Safari tab, desktop and Android lay out exactly as before, and every full-screen
// layer stays on the token so the strip cannot come back on one of them alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const T = read("css/tokens.css"), C = read("css/components.css");

// Split a stylesheet into the top level and its installed-display `@media` bodies (brace-matched).
function split(css) {
  const re = /@media\s*\(display-mode:\s*standalone\)(?:\s*,\s*\(display-mode:\s*fullscreen\))?\s*\{/g, inner = [];
  let top = "", last = 0, m;
  while ((m = re.exec(css))) {
    let depth = 1, i = re.lastIndex;
    for (; i < css.length && depth; i++) { if (css[i] === "{") depth++; else if (css[i] === "}") depth--; }
    top += css.slice(last, m.index); inner.push(css.slice(re.lastIndex, i - 1)); last = i;
  }
  return { top: top + css.slice(last), standalone: inner.join("\n") };
}
// Every value `prop` takes in rules whose selector list is exactly `sel`, in source order.
function decls(css, sel, prop) {
  const out = [], re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    if (m[1].trim().replace(/\s+/g, " ") !== sel) continue;
    for (const d of m[2].split(";")) {
      const k = d.indexOf(":");
      if (k > 0 && d.slice(0, k).trim() === prop) out.push(d.slice(k + 1).trim().replace(/\s+/g, " "));
    }
  }
  return out;
}

const t = split(T), c = split(C);
const FILL = "min(100lvh, calc(100% + env(safe-area-inset-top, 0px)))";

test("--vp-fill-h is 100% outside standalone: a Safari tab, desktop and Android lay out as before", () => {
  assert.deepEqual(decls(t.top, ":root", "--vp-fill-h"), ["100%"]);
  assert.deepEqual(decls(c.top, ":root .screen", "height"), [], "the shell override never leaves the standalone block");
});

test("standalone: the fill adds the top inset back, capped by the large viewport; layers are top-anchored", () => {
  assert.deepEqual(decls(t.standalone, ":root", "--vp-fill-h"), [FILL]);
  assert.deepEqual(decls(t.standalone, "html", "min-height"), ["var(--vp-fill-h)"]);
  assert.deepEqual(decls(t.standalone, "#game, #fx-droplets", "bottom"), ["auto"]);
  // The title menu and the rotate card are fixed full-screen layers outside .screen (css/title.css, css/overlays.css).
  assert.deepEqual(decls(t.standalone, ":root :is(#overlay, #rotate-device)", "height"), ["var(--vp-fill-h)"]);
  assert.deepEqual(decls(t.standalone, ":root :is(#overlay, #rotate-device)", "bottom"), ["auto"]);
});

test("every full-screen world layer takes its height from the token; html/body keep their scroll lock", () => {
  assert.deepEqual(decls(t.top, "#game", "height"), ["var(--vp-fill-h)"]);
  assert.deepEqual(decls(t.top, "#game", "position"), ["fixed"]);
  assert.deepEqual(decls(t.top, "#fx-droplets", "height"), ["var(--vp-fill-h)"]);
  assert.deepEqual(decls(t.top, "html, body", "overflow"), ["hidden"]);
  assert.deepEqual(decls(t.top, "html, body", "height"), ["100%"]);
});

test("standalone .screen shells reach the screen bottom and keep the home-indicator pad", () => {
  // :root lifts it over dialog.screen { height: 100% } here and in the later-loading css/dialog-platform.css.
  assert.deepEqual(decls(c.standalone, ":root .screen", "height"), ["var(--vp-fill-h)"]);
  assert.deepEqual(decls(c.standalone, ":root .screen", "bottom"), ["auto"]);
  assert.deepEqual(decls(c.standalone, ":root .screen", "padding-bottom"), [], "the bottom pad stays the base rule's");
  assert.deepEqual(decls(c.top, ".screen", "padding-bottom"), ["max(var(--safe-b), var(--kb))"]);
});
