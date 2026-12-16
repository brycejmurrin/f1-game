// camtune-reset-all-arm — the camera tuner's RESET ALL arms in-page (#11855):
// the first click arms "RESET ALL? …" with the track / car profile counts and
// calls neither CamTune.resetAll nor window.confirm; a second click inside the
// 20 s window resets once; past the window it re-arms instead.
//
// Real js/ui/dom.js + js/camera/offsets.js + js/camera/tuner-panel.js in a node
// VM (the VM/DOM harness of lighting-tuner-reset-weather: seedLog, loadDom, loadJs).
//
// Run: node --test tests/unit/camtune-reset-all-arm.test.mjs  (npm run test:tooling-fast)
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { camModesStub } from "../helpers/camera-modes.mjs";
import gameVm from "../../tools/lib/game-vm.cjs";

const { loadJs } = gameVm;

function boot() {
  let now = 0, seq = 0;
  const q = new Map();
  const clock = {
    setTimeout: (fn, ms) => { q.set(++seq, { fn, at: now + (Number(ms) || 0) }); return seq; },
    clearTimeout: (id) => { q.delete(id); },
    advance(ms) {
      now += ms;
      for (const [id, t] of [...q].sort((a, b) => a[1].at - b[1].at)) if (t.at <= now) { q.delete(id); t.fn(); }
    },
  };
  const dom = makeDom();
  const disk = new Map([["trackId", "monza"], ["team", 1]]);
  const store = { get: (k, d) => (disk.has(k) ? disk.get(k) : d), set: (k, v) => { disk.set(k, JSON.parse(JSON.stringify(v))); return true; } };
  const mk = dom.document.createElement;
  dom.document.createElement = (tag) => { const e = mk(tag); if (tag === "select") e.options = e.children; return e; };
  dom.byId("ct-help-on").checked = false;
  dom.byId("camtune-inner");
  const confirms = [];
  const G = { $: (id) => dom.byId(id), els: { pmsettings: dom.byId("pmsettings") }, store, camMode: 0, track: { def: { id: "spa" } }, teamIdx: 0, paused: false,
    player: null, snapGameCam() {} };
  const sb = { Math, JSON, Object, Array, String, Number, console, document: dom.document,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, performance: { now: () => now },
    confirm: (msg) => { confirms.push(msg); return true; },
    GameStore: { store }, Teams: { LIST: [{ id: "mclaren" }, { id: "ferrari" }] },
    M4: { clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v) }, ApexClipboard: { write: () => ({ then: () => {} }) } };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedLog(ctx);
  loadDom(ctx);
  loadJs(ctx, "js/track/core/space.js", { constToVar: true });
  loadJs(ctx, "js/camera/offsets.js", { constToVar: true });
  ctx.CamTune.bindContext(() => ({ track: G.track.def.id, car: sb.Teams.LIST[G.teamIdx].id }));
  // CamTune is frozen: spy through a wrapper the panel resolves at call time.
  const real = ctx.CamTune, resets = [], copies = [];
  ctx.CamTune = Object.assign(Object.create(null), real, { resetAll: (...a) => { resets.push(a); return real.resetAll(...a); },
    applyToAllModes: (...a) => { copies.push(a); return real.applyToAllModes(...a); } });
  ctx.CamModes = camModesStub([{ id: "chase", label: "CHASE" }, { id: "cockpit", label: "COCKPIT" }]);
  loadJs(ctx, "js/camera/tuner-panel.js", { constToVar: true, tail: "\n;globalThis.__panel = CamTunerEditor;" });
  ctx.__panel.create(G).buildCamTunePanel();
  return { clock, confirms, resets, copies, btn: dom.byId("ct-reset-all"), close: dom.byId("ct-close"),
    open: dom.byId("pm-camtune"), allBtn: dom.byId("ct-copy-all-btn") };
}

test("RESET ALL: the first click arms with the profile counts, no confirm, no reset", () => {
  const h = boot();
  assert.equal(h.btn.textContent, "RESET ALL PROFILES");
  h.btn.click();
  assert.equal(h.resets.length, 0, "the first click does not reset");
  assert.equal(h.confirms.length, 0, "window.confirm is never called");
  assert.equal(h.btn.textContent, "RESET ALL? +0 TRACK +0 CAR");
  assert.ok(h.btn.classList.contains("on"));
  assert.equal(h.btn.getAttribute("aria-label"), "Confirm: reset all camera profiles, including 0 track profiles and 0 car profiles. Press again");
});

test("RESET ALL: the second click inside the window resets once and restores the label", () => {
  const h = boot();
  h.btn.click();
  h.clock.advance(19_999);
  h.btn.click();
  assert.equal(h.resets.length, 1, "resetAll runs once");
  assert.equal(h.confirms.length, 0);
  assert.equal(h.btn.textContent, "RESET ALL PROFILES");
  assert.ok(!h.btn.classList.contains("on"));
  h.btn.click();
  assert.equal(h.resets.length, 1, "the next click arms again rather than resetting");
});

test("RESET ALL: past the 20 s window the arm lapses and a click re-arms", () => {
  const h = boot();
  h.btn.click();
  h.clock.advance(20_000);
  assert.equal(h.btn.textContent, "RESET ALL PROFILES", "disarmed at 20000 ms");
  assert.ok(!h.btn.classList.contains("on"));
  h.btn.click();
  assert.equal(h.resets.length, 0, "a click after expiry arms instead of resetting");
  assert.equal(h.btn.textContent, "RESET ALL? +0 TRACK +0 CAR");
});

test("RESET ALL: closing the panel disarms, so a reopen needs two clicks again", () => {
  const h = boot();
  h.btn.click();
  h.close.click();
  assert.equal(h.btn.textContent, "RESET ALL PROFILES", "close puts the label back");
  assert.ok(!h.btn.classList.contains("on"));
  h.btn.click();
  assert.equal(h.resets.length, 0, "the first click after a close arms, never resets");
});

// #12558 T1: HERE → ALL's arm lived in buildTools and close never dropped it; the panel is built once,
// so a reopen inside 20 s took one click to overwrite every mode.
test("HERE → ALL: closing the panel disarms, so a reopen needs two clicks again", () => {
  const h = boot();
  assert.equal(h.allBtn.textContent, "HERE → ALL");
  h.allBtn.click();
  assert.equal(h.allBtn.textContent, "COPY TO ALL?", "the first click arms");
  h.close.click();
  h.open.click();
  h.clock.advance(1_000);
  assert.equal(h.allBtn.textContent, "HERE → ALL", "close puts the label back");
  h.allBtn.click();
  assert.equal(h.copies.length, 0, "the first click after a close arms, never copies");
  h.allBtn.click();
  assert.equal(h.copies.length, 1, "the confirming second click copies once");
});

test("HERE → ALL: closing during the COPIED flash restores the label", () => {
  const h = boot();
  h.allBtn.click();
  h.allBtn.click();
  assert.equal(h.copies.length, 1);
  assert.match(h.allBtn.textContent, /^COPIED \d+ ✓$/);
  h.close.click();
  assert.equal(h.allBtn.textContent, "HERE → ALL", "close drops the flash timer and puts the label back");
  h.clock.advance(2_000);
  assert.equal(h.allBtn.textContent, "HERE → ALL");
});
