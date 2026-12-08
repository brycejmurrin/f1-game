/* update-check-refused-reload.test.mjs — a lazy door refused by a stale-build tab reloads at the next safe point
 * (#9174 LEARN: TRY IN THE CAR started nothing; #9270 ARRANGE HUD opened nothing).
 *
 * After a deploy goes live while the Home Screen app is open, UpdateCheck.blocksLazyLoad() refuses every lazy
 * load (a ?v=<booted> file would be answered by the new build). The only reload door was #update-chip, and it
 * stands down under every modal dialog (Settings, the LEARN sheet) and the race-entry cover (css/overlays.css,
 * UpdateCheck busy()), so the tap did nothing and each retry was refused again. A refusal now reloads the first
 * moment o.safe() holds, once per build, never mid-race or under the cover.
 *
 * Run: node --test tests/unit/update-check-refused-reload.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (rel) => readFileSync(new URL("../../" + rel, import.meta.url), "utf8");
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function rig({ safe = true, state = "menu", cover = false, reloadedTo = null } = {}) {
  let replaced = null, persisted = 0;
  const w = { safe, state, cover };
  const store = new Map(reloadedTo ? [["apex26.shellReloadedTo", String(reloadedTo)]] : []);
  const chip = { hidden: true, textContent: "UPDATE READY · RELOAD", setAttribute() {} };
  const sb = vm.createContext({
    Math, Object, Number, JSON, Promise, RegExp, String, URLSearchParams, setTimeout, clearTimeout,
    setInterval: () => 1, clearInterval() {},
    Log: { info() {}, warn() {} }, LiveRegion: { say() {} },
    sessionStorage: { setItem: (k, v) => store.set(k, v), getItem: (k) => store.get(k) ?? null },
    document: { hidden: false, querySelector: () => ({ content: "100" }) },
    // A newer worker controls the tab: the deploy went live while the app was open.
    navigator: { serviceWorker: { controller: { scriptURL: "https://x.test/sw.js?v=105" } } },
  });
  vm.runInContext(read("js/ui/update-check.js"), sb, { filename: absSrc("js/ui/update-check.js") });
  const UC = vm.runInContext("UpdateCheck", sb);
  const u = UC.create({
    guardOk: () => true, fetch: async () => ({ ok: true, json: async () => ({ build: 105 }) }),
    inRace: () => w.state === "race" || w.state === "count", state: () => w.state,
    cover: () => ({ hidden: !w.cover }), chip: () => chip, safe: () => w.safe,
    persist: () => { persisted++; },
    location: { pathname: "/f1-game/", search: "", hash: "", replace: (url) => { replaced = url; } },
  });
  return { UC, u, w, chip, get replaced() { return replaced; }, get persisted() { return persisted; } };
}

test("a door refused at a safe point (the tap in Settings, the LEARN sheet) reloads into the live build", async () => {
  const h = rig();
  // ARRANGE HUD / LEARN: ScriptLoader asks prepareLazyLoad → allowed() → blocksLazyLoad().
  assert.equal(h.UC.blocksLazyLoad(), true, "the stale tab refuses the lazy file");
  await flush();
  assert.equal(h.replaced, "/f1-game/?b=105", "the refused tap reloads (the chip is hidden under the dialog)");
  assert.equal(h.persisted, 1, "after the store flush");
});

test("TRY IN THE CAR: refused under the race-entry cover, it reloads once the start fails back to the title", async () => {
  const h = rig({ state: "loading", cover: true });
  assert.equal(h.UC.blocksLazyLoad(), true);
  await flush();
  assert.equal(h.replaced, null, "never under the cover");
  h.w.state = "menu"; h.w.cover = false; h.u.render();   // quitToMenu: the cover's hidden flip re-renders
  await flush();
  assert.equal(h.replaced, "/f1-game/?b=105");
});

test("never mid-race, never when safe() says no; a later safe moment still reloads", async () => {
  const h = rig({ state: "race" });
  h.UC.blocksLazyLoad(); await flush();
  assert.equal(h.replaced, null, "mid-race");
  h.w.state = "menu"; h.w.safe = false; h.u.render(); await flush();
  assert.equal(h.replaced, null, "a friend session, or a dialog with no tap behind the refusal");
  h.w.safe = true; h.u.render(); await flush();
  assert.equal(h.replaced, "/f1-game/?b=105", "back on the title");
});

test("no refusal, no reload: a pending update alone only shows the chip", async () => {
  const h = rig();
  h.u.markReady(105); h.u.render(); await flush();
  assert.equal(h.chip.hidden, false);
  assert.equal(h.replaced, null);
  assert.equal(h.UC.blocksLazyLoad({ quiet: true }), true, "a quiet ask (a stepped track build) is not a door");
  await flush();
  assert.equal(h.replaced, null);
});

test("once per build: a shell that came back old after reloading to this build keeps only the chip", async () => {
  const h = rig({ reloadedTo: 105 });
  h.UC.blocksLazyLoad(); await flush();
  assert.equal(h.replaced, null, "no reload loop");
  assert.equal(h.chip.textContent, "UPDATE READY · RELOAD TO CONTINUE", "the refusal still explains itself");
});

test("platform-session wires safe(): the title or the asking tap, menu state only, no friend session", () => {
  const src = read("js/ui/platform-session.js");
  const line = src.split("\n").find((l) => /^\s*safe:/.test(l)) || "";
  assert.match(line, /G\.state === "menu"/);
  assert.match(line, /G\.netPlay\.active\(\)/);
  assert.match(line, /UiLayers\.top\(\)\?\.id === "overlay"/);
  assert.match(line, /userActivation/);
});
