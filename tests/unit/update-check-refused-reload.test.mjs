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

function rig({ safe = true, state = "menu", cover = false, persist, unsaved, reloadedTo = null, now, setTimer = setTimeout } = {}) {
  let navigations = 0, replaced = null, persisted = 0;
  const w = { safe, state, cover };
  const store = new Map(reloadedTo ? [["apex26.shellReloadedTo", String(reloadedTo)]] : []);
  const chip = { hidden: true, textContent: "UPDATE READY · RELOAD", setAttribute() {} };
  const sb = vm.createContext({
    Math, Object, Number, JSON, Promise, RegExp, String, URLSearchParams, setTimeout: setTimer, clearTimeout,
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
    now, guardOk: () => true, fetch: async () => ({ ok: true, json: async () => ({ build: 105 }) }),
    inRace: () => w.state === "race" || w.state === "count", state: () => w.state,
    cover: () => ({ hidden: !w.cover }), chip: () => chip, safe: (asked) => (typeof w.safe === "function" ? w.safe(asked) : w.safe),
    unsaved, persist: () => { persisted++; return persist?.(); },
    location: { pathname: "/f1-game/", search: "", hash: "", replace: (url) => { navigations++; replaced = url; } },
  });
  return { UC, u, w, chip, store, get navigations() { return navigations; }, get replaced() { return replaced; }, get persisted() { return persisted; } };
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

test("only the refusal itself is 'asked': a later, unrelated tap never reloads (review F2)", async () => {
  const seen = [];
  const h = rig();
  // The tap counts only at the moment of the refusal: safe(asked) as platform-session wires it.
  h.w.safe = false;
  h.UC.blocksLazyLoad(); await flush();   // a background refusal under Settings: no tap behind it
  assert.equal(h.replaced, null);
  h.w.safe = (asked) => (seen.push(asked), asked);
  h.u.render(); await flush();            // the follow timer, while the player taps something else
  assert.equal(h.replaced, null, "a render is never 'asked'");
  assert.deepEqual(seen, [false]);
  h.UC.blocksLazyLoad(); await flush();   // the player taps a lazy door: that refusal is asked
  assert.equal(h.replaced, "/f1-game/?b=105");
  assert.equal(seen.at(-1), true);
});

test("opening the Garage during persistence defers automatic reload until it closes", async () => {
  let finish, garageOpen = false;
  const pending = new Promise(resolve => { finish = resolve; });
  const h = rig({ safe: () => !garageOpen, persist: () => pending });
  assert.equal(h.UC.blocksLazyLoad(), true);
  await flush();
  assert.equal(h.persisted, 1);
  garageOpen = true;
  finish();
  await flush();
  assert.equal(h.store.has("apex26.shellReloadedTo"), false);
  assert.equal(h.navigations, 0);
  garageOpen = false;
  h.u.render(); await flush();
  h.u.render(); await flush();
  assert.equal(h.store.get("apex26.shellReloadedTo"), "105");
  assert.equal(h.replaced, "/f1-game/?b=105");
  assert.equal(h.navigations, 1);
});

test("explicit UPDATE READY still works outside automatic reload safety", async () => {
  const h = rig({ safe: false });
  h.u.markReady(105);
  assert.equal(await h.u.apply(), true);
  assert.equal(h.navigations, 1);
});

test("#16044 V2: a garage opened while the tap was still saving stops the reload", async () => {
  let release, held = false;
  const h = rig({ safe: false, unsaved: () => held, persist: () => new Promise((r) => { release = r; }) });
  h.u.markReady(105);
  const tap = h.u.apply(); await flush();
  held = true; release();
  assert.equal(await tap, false);
  assert.equal(h.navigations, 0);
});

test("platform-session's safe(asked): menu state, no friend session or RACE A FRIEND sheet, title or the asking tap", () => {
  // Evaluate the shipped arrow itself against stubs (behaviour, not a source pin).
  const src = read("js/ui/platform-session.js");
  const at = src.indexOf("safe: (asked) =>") + "safe: ".length;
  const end = src.indexOf(",\n", at);
  const s = { state: "menu", net: false, friend: true, top: "overlay", active: false, open: [] };
  const ctx = vm.createContext({
    // s.friend is #vsfriend's `hidden`; the lobby (its DOM owner) answers screenOpen() (dom-ownership).
    G: { get state() { return s.state; }, netPlay: { active: () => s.net }, netLobby: { screenOpen: () => !s.friend } },
    // s.open lists the editors up; each DOM owner answers for its own screen (dom-ownership, #10474).
    MenuSheetGate: { garageOpen: () => s.open.includes("carsetup") },
    TrackDesigner: { isOpen: () => s.open.includes("trackdesigner") },
    UiLayers: { top: () => ({ id: s.top }) },
    navigator: { userActivation: { get isActive() { return s.active; } } },
  });
  const safe = vm.runInContext("(" + src.slice(at, end) + ")", ctx, { filename: absSrc("js/ui/platform-session.js") });
  const cases = [
    [{}, false, true, "the title"],
    [{ state: "race" }, false, false, "mid-race"],
    [{ net: true }, false, false, "a friend session"],
    [{ friend: false }, false, false, "the RACE A FRIEND sheet open"],
    [{ top: "settings" }, false, false, "a dialog, no tap"],
    [{ top: "settings", active: true }, false, false, "a dialog, an unrelated tap (not asked)"],
    [{ top: "settings", active: true }, true, true, "a dialog, the asking tap"],
    // #10474: the asking tap inside an editor reloaded over unsaved work (a livery draft, the open design).
    [{ top: "carsetup", open: ["carsetup"], active: true }, true, false, "the GARAGE, the asking tap"],
    [{ top: "trackdesigner", open: ["trackdesigner"], active: true }, true, false, "the TRACK DESIGNER, the asking tap"],
    [{ top: "learn", open: ["carsetup"], active: true }, true, false, "a sheet over the GARAGE, the asking tap"],
  ];
  for (const [over, asked, want, why] of cases) {
    Object.assign(s, { state: "menu", net: false, friend: true, top: "overlay", active: false, open: [] }, over);
    assert.equal(safe(asked), want, why);
  }
});

// #14172 r3: one reload per tap burst.
function tapRig({ safe = () => true, persist, now } = {}) {
  const h = rig({ safe, persist, now });
  h.u.markReady(105);
  return h;
}

test("a double tap on the chip persists once and reloads once, before and after the navigation starts", async () => {
  const h = tapRig();
  assert.deepEqual(await Promise.all([h.u.apply(), h.u.apply()]), [true, true]);
  assert.equal(await h.u.apply(), true, "a late second tap, while the page is still unloading");
  assert.deepEqual([h.persisted, h.navigations], [1, 1]);
});

test("a tap that joins an automatic reload is honoured even when the page is no longer safe for an automatic one", async () => {
  let ok = true, release;
  const h = tapRig({ safe: () => ok, persist: () => new Promise((r) => { release = r; }) });
  const auto = h.u.apply(false);
  await flush();
  ok = false;
  const tap = h.u.apply();
  release();
  assert.deepEqual(await Promise.all([auto, tap]), [true, true]);
  assert.deepEqual([h.persisted, h.navigations], [1, 1]);
});

test("a refused apply() does not lock the next one out", async () => {
  const h = tapRig();
  h.w.state = "race";
  assert.equal(await h.u.apply(), false);
  h.w.state = "menu";
  assert.equal(await h.u.apply(), true);
  assert.deepEqual([h.persisted, h.navigations], [1, 1]);
});

test("a navigation that died can be retried by a tap once the hold has passed", async () => {
  let clock = 1e6;
  const h = tapRig({ now: () => clock });
  await h.u.apply();
  clock += 9_000;
  await h.u.apply();
  assert.equal(h.navigations, 1, "still held");
  clock += 2_000;
  assert.equal(await h.u.apply(), true);
  assert.deepEqual([h.persisted, h.navigations], [2, 2]);
});

test("a save that never finishes does not hold UPDATE READY: the reload goes ahead after the bounded wait (#15597 B8)", async () => {
  const waits = [];
  const h = rig({ persist: () => new Promise(() => {}), setTimer: (fn, ms) => { waits.push({ fn, ms }); return waits.length; } });
  h.u.markReady(105);
  const tap = h.u.apply();
  await flush();
  assert.equal(h.persisted, 1, "the save was asked for");
  assert.equal(h.replaced, null, "the reload waits for the save first");
  assert.deepEqual(waits.map((w) => w.ms), [1500], "one bounded wait");
  waits[0].fn();
  assert.equal(await tap, true);
  assert.equal(h.replaced, "/f1-game/?b=105");
  assert.equal(h.navigations, 1);
});
