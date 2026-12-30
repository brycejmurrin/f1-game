/* light-store-cond-layer.test.mjs — the conditional shipped layer ("*|<tod>"
 * in window.LightPresets) is the quality-ladder rung for condition-scoped
 * defaults (the ULTRA-night per-chunk lamps flip ships through it). Its
 * resolver reads NO preset id, no mobile flag and no backend capability
 * (profiles.js condLayer), so this suite pins exactly when the layer resolves:
 * the "*|<tod>" key matches the resolved time-of-day — at every quality preset,
 * on mobile and on every backend — and that a preset flip (GfxQuality.set, the
 * real module) re-applies it live.
 * And, just as load-bearing: player layers come LATER, so a player edit —
 * including an explicit 0 — always wins, while dragging TO the layer's own
 * value stores nothing (put() dedups against base(), which includes the
 * layer). Same vm idiom as light-store-copy.test.mjs.
 *
 * Run: node --test tests/unit/light-store-cond-layer.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";


const DEFS = [
  { id: "perChunkLights", def: 0, min: 0, max: 1 },
  { id: "lampLevel", def: 0.2, min: 0, max: 1 },
];
const TRACKS = [
  { id: "vegas", night: true },
  { id: "monza", night: false },
];

function loadStore({ presets = {}, tod = "night", track = "vegas",
                     gfx = { hasPerChunkLights: true, isMobile: false } } = {}) {
  const stored = {};
  const G = {
    store: {
      get: (k, d) => (stored[k] === undefined || stored[k] === null ? d : stored[k]),
      set: (k, v) => { stored[k] = JSON.parse(JSON.stringify(v)); },
    },
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    get track() { return { def: TRACKS.find((t) => t.id === track) }; },
    get raceTimeOfDay() { return tod; },
    get raceWeather() { return "dry"; },
    get state() { return "race"; },
    get gfx() { return gfx; },
    applyRaceSettings: () => {},
    wxArc: { isWetRoad: () => false, isWetAt: () => false, seedDrizzle: () => {} },
  };
  const ctx = vm.createContext({
    window: { LightPresets: presets },
    LightTune: { TUNE_DEFS: DEFS, LT: {} },
    Math, JSON, Object, Array, Number, isFinite, console,
  });
  seedLog(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/lighting/profiles.js"), "utf8"), ctx,
    { filename: absSrc("js/lighting/profiles.js") });
  const store = vm.runInContext("LightStore", ctx).create(G);
  const LT = vm.runInContext("LightTune.LT", ctx);
  store.apply();
  // The REAL preset module (not a stub): its set() calls LightStore.reapply().
  vm.runInContext(readFileSync(join(ROOT, "js/perf/quality-preset.js"), "utf8"), ctx,
    { filename: absSrc("js/perf/quality-preset.js") });
  const GfxQuality = vm.runInContext("GfxQuality", ctx);
  return { store, LT, stored, GfxQuality, gfx };
}

const NIGHT_LAYER = { "*|night": { perChunkLights: 0.3 } };

test("the *|night layer resolves on ULTRA with a capable backend at night", () => {
  const h = loadStore({ presets: NIGHT_LAYER });
  assert.equal(h.LT.perChunkLights, 0.3);
  assert.equal(h.LT.lampLevel, 0.2, "knobs the layer does not name keep their defaults");
});

test("'default' time-of-day resolves through track.def.night before matching the key", () => {
  const night = loadStore({ presets: NIGHT_LAYER, tod: "default", track: "vegas" });
  assert.equal(night.LT.perChunkLights, 0.3, "default on a night circuit is night");
  const day = loadStore({ presets: NIGHT_LAYER, tod: "default", track: "monza" });
  assert.equal(day.LT.perChunkLights, 0, "default on a day circuit is day — no layer");
});

test("EVERY preset gets the layer, and a live GfxQuality.set -> LightStore.reapply keeps it", () => {
  // It used to be ULTRA-only, which shipped the rung to almost nobody: HIGH is
  // the same PerfGov tier 0 AND the desktop default preset, and nothing
  // measured ever separated the two. What bounds the cost now is the resolved
  // gate in game.js, which sheds on the governor's MEASURED tier instead of on
  // which preset the player picked. The resolver reads no preset at all.
  const h = loadStore({ presets: NIGHT_LAYER });
  for (const preset of ["low", "medium", "high", "ultra"]) {
    h.store.set("perChunkLights", 0.7); h.store.reset();   // leave LT off the layer value
    assert.equal(h.GfxQuality.set(preset, { noReload: true }), true);
    assert.equal(h.LT.perChunkLights, 0.3, preset + " must resolve the layer via the live reapply");
  }
});

test("no backend or device gate: every gfx (and none) resolves the layer", () => {
  // The isMobile exclusion was never measured (docs/LIGHTING-TUNER-SLIDERS.md
  // says so outright) and meant a phone read 0 at every preset and every hour.
  // The hasPerChunkLights gate was dead: GLX, TLX and WGX all publish true, so
  // the resolver no longer reads gfx at all (game.js still sheds the cost).
  for (const gfx of [{ hasPerChunkLights: true, isMobile: true }, { hasPerChunkLights: false, isMobile: false },
    { hasPerChunkLights: undefined, isMobile: false }, null]) {
    const h = loadStore({ presets: NIGHT_LAYER, gfx });
    assert.equal(h.LT.perChunkLights, 0.3, JSON.stringify(gfx));
  }
  assert.doesNotMatch(readFileSync(join(ROOT, "js/lighting/profiles.js"), "utf8"), /hasPerChunkLights/,
    "the resolver must not grow a backend gate back");
});

test("a player edit always wins — an explicit 0 beats the layer and persists sparsely", () => {
  const h = loadStore({ presets: NIGHT_LAYER });
  assert.equal(h.LT.perChunkLights, 0.3);
  h.store.set("perChunkLights", 0);
  assert.equal(h.LT.perChunkLights, 0, "the explicit 0 override wins over the shipped layer");
  h.store.apply();
  assert.equal(h.LT.perChunkLights, 0, "and survives a re-apply");
});

test("dragging TO the layer's own value stores nothing (base() includes the layer)", () => {
  const h = loadStore({ presets: NIGHT_LAYER });
  h.store.set("perChunkLights", 0.3);
  const prof = JSON.parse(JSON.stringify(h.store.profiles));
  const stampedKeys = Object.values(prof).flatMap((p) => Object.keys(p));
  assert.ok(!stampedKeys.includes("perChunkLights"),
    "an edit equal to the resolved base must not stamp an override");
});

test("the day key never fires at night and vice versa", () => {
  const h = loadStore({ presets: { "*|day": { perChunkLights: 0.9 } }, tod: "night" });
  assert.equal(h.LT.perChunkLights, 0);
});

test("garage lamps resolve the selected circuit and preserve the active race profile", () => {
  const { store, LT } = loadStore({ presets: { "monza|night|rain": { lampLevel: .43 } } });
  const selection = { trackId: "monza", tod: "default", night: true, weather: "storm" };
  assert.equal(store.garageLamps(selection, {}).lampLevel, .43);
  store.profiles = { "monza|night|rain": {lampLevel: 0} };
  assert.equal(store.garageLamps(selection, {}).lampLevel, 0);
  assert.equal(LT.lampLevel, .2);
});

// #7927 m7c: ONE profile-key builder. key(), garageLamps() and copyToTracks()
// all call LightStore.profileKey; this table pins it to every shipped preset key
// and to the two hand-built forms it replaced (the "default" and storm folds).
test("profileKey: storm grades share rain storage and other preset keys round-trip", () => {
  const ctx = vm.createContext({ window: {}, LightTune: { TUNE_DEFS: DEFS, LT: {} }, Math, JSON, Object, Array, Number, isFinite, console });
  seedLog(ctx);
  for (const rel of ["js/lighting/presets.js", "js/lighting/profiles.js"])
    vm.runInContext(readFileSync(join(ROOT, rel), "utf8"), ctx, { filename: absSrc(rel) });
  const profileKey = vm.runInContext("LightStore.profileKey", ctx);
  const presets = vm.runInContext("window.LightPresets", ctx);
  const shipped = Object.keys(presets).filter((k) => k.split("|").length === 3);
  assert.ok(shipped.length > 100, `shipped per-track presets: ${shipped.length}`);
  const tods = new Set(), weathers = new Set(["storm"]);
  for (const k of shipped) {
    const [id, tod, w] = k.split("|");
    tods.add(tod); weathers.add(w);
    const slot = w === "storm" ? id + "|" + tod + "|rain" : k;
    assert.ok(presets[slot], "missing storage profile for " + k);
    assert.equal(profileKey(id, tod, false, w), slot);
    assert.equal(profileKey(id, tod, true, w), slot);
  }
  const oldKey = (id, tod, night, w) =>
    id + "|" + (tod === "default" ? (night ? "night" : "day") : tod) + "|" + (w === "storm" ? "rain" : w);
  for (const tod of [...tods, "default"]) for (const w of weathers) for (const night of [false, true])
    assert.equal(profileKey("monza", tod, night, w), oldKey("monza", tod, night, w), `${tod}|${w}|${night}`);
  assert.equal(profileKey("vegas", "default", true, "storm"), "vegas|night|rain");
  assert.equal(profileKey("monza", "default", false, "dry"), "monza|day|dry");
});
