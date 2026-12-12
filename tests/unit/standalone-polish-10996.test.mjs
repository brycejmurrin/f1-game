// #10996 (Gemini R12): three standalone-page and haptics guards.
//   1. CockpitPreview's frame boot returns quietly on a page without the frame shell (#view/#hud/#tip).
//   2. Every standalone HTML page (root *.html, learn/*/index.html) links a rel="icon", so none 404s /favicon.ico.
//   3. InputHaptics.buzz() never calls navigator.vibrate before the page's first user activation.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const root = new URL("../../", import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, root), "utf8");

test("cockpitpreview initFrame on a page without #tip does not throw", () => {
  let boot = null;
  const els = { hud: { hidden: false } };   // index.html?cockpitpreview=1: #hud exists, #view/#tip/#err do not
  const document = {
    getElementById: (id) => els[id] || null, readyState: "loading",
    addEventListener: (type, fn) => { if (type === "DOMContentLoaded") boot = fn; },
  };
  const ctx = vm.createContext({ document, location: { search: "?cockpitpreview=1" } });
  ctx.window = ctx;
  vm.runInContext(read("js/camera/cockpit-preview.js"), ctx, { filename: absSrc("js/camera/cockpit-preview.js") });
  assert.equal(typeof boot, "function", "the ?cockpitpreview=1 page registers its frame boot");
  assert.doesNotThrow(() => boot());
  assert.equal(els.hud.hidden, false, "a page that is not the frame shell is left untouched");
});

test("every standalone HTML page links a rel=icon", () => {
  const pages = fs.readdirSync(root).filter((f) => f.endsWith(".html"));
  for (const dir of fs.readdirSync(new URL("learn/", root), { withFileTypes: true })) {
    if (dir.isDirectory() && fs.existsSync(new URL(`learn/${dir.name}/index.html`, root))) pages.push(`learn/${dir.name}/index.html`);
  }
  assert.equal(pages.filter((p) => p === "index.html" || p.startsWith("learn/")).length > 1, true,
    "the page list found the shell and the lessons");
  const missing = pages.filter((p) => !/<link\s[^>]*rel="icon"[^>]*>/i.test(read(p)));
  assert.deepEqual(missing, []);
  const broken = pages.filter((p) => {
    const href = read(p).match(/<link\s[^>]*rel="icon"[^>]*href="([^"]+)"/i)?.[1];
    return !href || !fs.existsSync(new URL(href, new URL(p, root)));
  });
  assert.deepEqual(broken, [], "each icon href resolves to a file from its page");
});

function haptics(navigator) {
  const ctx = vm.createContext({ navigator });
  vm.runInContext(read("js/input/haptics.js") + ";this.H=InputHaptics", ctx, { filename: absSrc("js/input/haptics.js") });
  return ctx.H;
}

test("buzz() does not vibrate before user activation", () => {
  const calls = [];
  const nav = { maxTouchPoints: 5, vibrate: (ms) => { calls.push(ms); return true; }, userActivation: { hasBeenActive: false } };
  const H = haptics(nav);
  H.buzz(20);
  assert.deepEqual(calls, [], "no vibrate while hasBeenActive is false");
  nav.userActivation.hasBeenActive = true;
  H.buzz(20);
  assert.deepEqual(calls, [20], "vibrates once the page has been activated");
});

test("buzz() still vibrates where userActivation is not exposed", () => {
  const calls = [];
  haptics({ maxTouchPoints: 5, vibrate: (ms) => calls.push(ms) }).buzz(7);
  assert.deepEqual(calls, [7]);
});
