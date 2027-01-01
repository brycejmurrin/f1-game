// custom-tracks — js/editor/custom-tracks.js (CustomTracks) + js/editor/track-themes.js
// (TrackThemes): the registry that turns the player's saved designs
// (apex26.customTracks) into Tracks.LIST entries through TrackDef.fromRaw,
// appended after the 52 shipped circuits with `custom: true`.
//
// Runs the REAL engine (verify-track's TRACK_VM context) plus the two modules
// over a stub GameStore, exactly as the page loads them: store → hash32 →
// tracks → def → themes → registry, sync() at eval.
//
// Run: node --test tests/unit/custom-tracks.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { bootEditor } from "../helpers/editor-vm.mjs";
import { seedStore } from "../helpers/seed-store.mjs";
import { makeStorage, makeStorageFaults } from "../helpers/storage-faults.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { cssRules, ruleFor } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools/track/verify-track.cjs"));
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const MODULES = ["js/core/hash32.js", "js/editor/track-themes.js", "js/editor/custom-tracks.js"];
// VM-realm objects carry the sandbox's prototypes; deepEqual wants ours.
const plain = (o) => JSON.parse(JSON.stringify(o));

/** The engine + the registry over a store seeded with `stored` (short keys). */
function boot(stored = {}, pre) {
  const Tracks = buildContext(undefined, { quiet: true });
  const ctx = Tracks._vmContext;
  const data = Object.assign({}, stored);
  const writes = [];
  const store = {
    get: (k, d) => (k in data ? JSON.parse(JSON.stringify(data[k])) : d),
    set: (k, v) => { data[k] = v; },
    write: (k, v) => { data[k] = v; writes.push(k); return { ok: true, durable: true }; },
    failedKeys: () => [],
    rawDel: (k) => { delete data[k]; },
  };
  ctx.GameStore = { store };
  if (pre) pre(ctx);   // globals the registry reads at eval (e.g. a stub TrackDesignerProps)
  for (const f of MODULES) vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  return { Tracks, ctx, data, writes, C: ctx.CustomTracks, T: ctx.TrackThemes };
}

function ellipse(n = 36, a = 760, b = 480, dx = 0) {
  const pts = [];
  // On the 0.25 m lattice already, so a sub-lattice nudge in a test rounds back onto it.
  const q = (v) => Math.round(v * 4) / 4;
  for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; pts.push([q(a * Math.cos(t) + dx), q(b * Math.sin(t))]); }
  return pts;
}
const design = (extra) => Object.assign({ name: "Test Loop", seed: 7, theme: "parkland", baseHW: 7, pts: ellipse() }, extra);

test("an empty store leaves the shipped roster exactly as it was", () => {
  const { Tracks, C } = boot();
  assert.equal(Tracks.LIST.length, 52);
  assert.equal(Tracks.LIST.filter((t) => t.custom).length, 0);
  assert.equal(Tracks.SEASON.length, 24);
  assert.equal(C.list().length, 0);
  assert.equal(C.sync(), 0);
  assert.equal(Tracks.LIST.length, 52, "sync is idempotent on an empty store");
});

test("stored designs are appended after the 52 as ordinary, buildable circuits", () => {
  const { Tracks, C } = boot({ customTracks: { v: 1, items: [design(), design({ name: "Second", theme: "oasis", pts: ellipse(36, 900, 420) })] } });
  assert.equal(Tracks.LIST.length, 54);
  assert.equal(Tracks.LIST.filter((t) => !t.custom).length, 52, "the pins count the shipped roster");
  assert.equal(Tracks.SEASON.length, 24, "SEASON never sees a custom");
  const [a, b] = Tracks.LIST.slice(52);
  assert.ok(a.custom && b.custom);
  assert.match(a.id, /^custom-[0-9a-f]{8}$/);
  assert.equal(a.name, "TEST LOOP", "names are upper-cased, printable ASCII");
  assert.equal(a.theme, "green"); assert.equal(b.theme, "desert");
  assert.equal(b.flatTerrain, true, "the oasis preset's terrain fields reach the def");
  assert.equal(typeof a.scenery, "function", "an inline closure, so ensureScenery fetches nothing");
  assert.equal(a.startFrac, 0); assert.equal(a.sceneryStartFrac, null); assert.equal(a.sceneryCoordinates, "racing");
  for (const d of [a, b]) {
    const tr = Tracks.buildCenterline(d);
    assert.ok(tr.total > 3500 && tr.total < 4500, `${d.id} lap ${tr.total}`);
    assert.ok(tr.line && tr.curv.length === tr.n, "racing line and curvature bake like any circuit");
  }
  // The same store synced again is the same tail — no duplicates.
  assert.equal(C.sync(), 2);
  assert.equal(Tracks.LIST.length, 54);
});

test("upsert / remove / select round-trip through the store and the roster", () => {
  const { Tracks, C, data, writes } = boot();
  const r = C.upsert(design());
  assert.equal(r.ok, true);
  assert.match(r.id, /^custom-/);
  assert.equal(writes.length, 1);
  assert.equal(data.customTracks.items.length, 1);
  assert.equal(Tracks.LIST.length, 53);
  assert.equal(Tracks.LIST[52].id, r.id);
  // Same content, new label: the id is the content hash, so it refreshes in place.
  const r2 = C.upsert(design({ name: "Renamed" }));
  assert.equal(r2.id, r.id);
  assert.equal(data.customTracks.items.length, 1);
  assert.equal(Tracks.LIST[52].name, "RENAMED");
  // A theme change is a different circuit (game.js rebuilds on a new id).
  const r3 = C.upsert(design({ theme: "alpine" }));
  assert.notEqual(r3.id, r.id);
  assert.equal(Tracks.LIST.length, 54);
  // select writes the stable id and the legacy index.
  assert.equal(C.select(r3.id), 53);
  assert.equal(data.trackId, r3.id); assert.equal(data.track, 53);
  assert.equal(C.select("custom-nope"), -1);
  // remove drops the entry, its TT board, and re-syncs.
  data["ttlb." + r.id] = [{ t: 90 }];
  C.remove(r.id);
  assert.equal(Tracks.LIST.length, 53);
  assert.equal(Tracks.LIST[52].id, r3.id);
  assert.equal(data["ttlb." + r.id], undefined);
  // The cap.
  for (let i = 0; i < 30; i++) C.upsert(design({ pts: ellipse(36, 700 + i * 3, 450) }));
  assert.equal(data.customTracks.items.length, C.LIMITS.items);
  assert.equal(C.upsert(design({ pts: ellipse(36, 999, 450) })).reason, "full");
});

test("stored input is player input: hostile shapes are dropped or repaired, never thrown", () => {
  const items = [
    null, 42, "x", {}, { pts: "no" },
    { pts: [[0, 0], [1, NaN], [2, 2]] },                           // NaN
    { pts: ellipse(3) },                                           // too few
    { pts: ellipse(5000, 2000, 2000) },                            // too many
    { pts: ellipse(36, 20000, 20000) },                            // off the map
    design({ theme: "<script>", name: "<img src=x onerror=1>\u0007​", baseHW: 99, seed: -3.7,
      hwZones: [{ s0: 2.5, s1: -0.1, hw: 1 }, "junk", { s0: 0.1, s1: 0.2, hw: 6, ease: 9 }],
      bankZones: [{ frac: 0.3, angleDeg: 400, widthM: 5 }],
      elevations: [{ s: 0.5, halfM: 1, rise: 1e9 }], bridges: null, turns: [0.1, "x", 7.25] }),
  ];
  const { Tracks, C } = boot({ customTracks: { v: 1, items } });
  assert.equal(Tracks.LIST.length, 53, "exactly the one repairable design survives");
  const d = Tracks.LIST[52];
  assert.equal(d.theme, "green", "unknown theme → the default preset");
  assert.equal(d.name, "<IMG SRC=X ONERROR=1>", "control chars stripped; markup is harmless as textContent (html-sink-lint keeps it out of innerHTML)");
  const it = C.list()[0];
  assert.equal(it.baseHW, 8, "baseHW clamps to 5–8");
  assert.equal(it.seed, (-4) >>> 0, "seed is floored into a u32");
  const g = (v) => Math.round(v * 65535) / 65535;   // the share code's u16 fraction grid
  assert.deepEqual(plain(it.hwZones), [{ s0: g(0.5), s1: g(0.9), hw: 5, ease: 0.025 }, { s0: g(0.1), s1: g(0.2), hw: 6, ease: 0.2 }],
    "fractions wrap onto the u16 grid, hw floors at the registry's 5 m, ease is always stored and clamps, junk rows drop — repair over discard where the geometry is sound");
  assert.deepEqual(plain(it.bankZones), [{ frac: g(0.3), angleDeg: 30, widthM: 20 }], "bank angle and width clamp to their limits");
  assert.deepEqual(plain(it.elevations), [{ s: g(0.5), halfM: 20, rise: 1 }], "a 1e9 m spike over 40 m is held to the 8 % grade cap (halfM / 19.6, on the 0.25 m rise grid)");
  assert.equal(it.bridges, null, "null stays null");
  assert.deepEqual(plain(it.turns), [g(0.1), g(0.25)], "turns wrap to [0,1) on the fraction grid");
  assert.ok(it.lengthM > 3000, "a missing lengthM is recomputed from the chord");
  assert.equal(C.sanitize(null), null);
  assert.equal(C.sanitize({ pts: [[0, 0]] }), null);
  Tracks.buildCenterline(d);   // and it still builds
});

test("fractional hill lengths keep the saved id through registration and reload", () => {
  const { C, Tracks, data } = boot();
  const raw = design({ elevations: [{ s: 0.5, halfM: 22.2, rise: 60 }],
    bridges: [{ s: 0.8, halfM: 22.2, rise: -60 }] });
  const once = C.sanitize(raw);
  assert.equal(once.elevations[0].halfM, 22);
  assert.equal(once.elevations[0].rise, 1);
  assert.equal(once.bridges[0].rise, -1);
  assert.deepEqual(plain(C.sanitize(once)), plain(once), "canonical geometry is idempotent");
  const saved = C.upsert(raw);
  assert.equal(saved.ok, true);
  assert.equal(saved.id, once.id);
  assert.equal(C.get(saved.id).id, saved.id, "upsert returns the registered id");
  assert.equal(Tracks.LIST[C.select(saved.id)].id, saved.id, "the returned id is raceable");
  const reloaded = boot(plain(data));
  assert.equal(reloaded.C.get(saved.id).id, saved.id, "stored geometry preserves its identity");
  assert.equal(reloaded.C.upsert(raw).id, saved.id);
  assert.equal(reloaded.C.list().length, 1, "re-saving the input never duplicates the circuit");
});

test("non-flat node heights drop legacy cosine elevations (no stack on the built road)", () => {
  const { C, Tracks } = boot();
  const pts = ellipse();
  const heights = pts.map((_, i) => (i === 10 ? 15 : 0));
  const elev = [{ s: 0.25, halfM: 250, rise: 20 }];
  const elevOnly = C.sanitize(design({ pts, elevations: elev }));
  const both = C.sanitize(design({ pts, heights, elevations: elev }));
  assert.ok(elevOnly.elevations && elevOnly.elevations.length === 1, "flat heights keep cosine hills");
  assert.equal(both.elevations, null, "sanitize drops elevations when heights move a node");
  assert.ok(both.heights[10] > 0);
  const range = (tr) => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < tr.n; i++) { lo = Math.min(lo, tr.py[i]); hi = Math.max(hi, tr.py[i]); }
    return hi - lo;
  };
  const rawBoth = C.toRaw(both);
  assert.equal(rawBoth.elevations, null, "toRaw also refuses to stack");
  const hOnly = C.sanitize(design({ pts, heights }));
  const from = (raw) => Tracks.buildCenterline(Tracks._vmContext.TrackDef.fromRaw(raw), { line: false });
  const trH = from(C.toRaw(hOnly));
  const trBoth = from(rawBoth);
  assert.ok(Math.abs(range(trBoth) - range(trH)) < 0.05, "built relief matches heights-only, not heights+cosine");
});

test("hill canonicalization preserves stable legacy geometry and sampled identities", () => {
  const { C } = boot();
  const legacy = design({ elevations: [{ s: 0.5, halfM: 23, rise: 1.25 }],
    bridges: [{ s: 0.8, halfM: 23, rise: -1.25 }] });
  const stable = C.sanitize(legacy);
  assert.equal(stable.id, "custom-d20a0e5d", "pre-fix content id: existing TT/ghost keys still resolve");
  assert.equal(stable.elevations[0].rise, 1.25, "preserve the old nearest-quarter cap");
  assert.equal(stable.bridges[0].rise, -1.25);
  assert.equal(C.sanitize(stable).id, stable.id);
  let seed = 0x51a7;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const samples = [20, 22.2, 23, 24.5, 149.9, 1999.8].flatMap(halfM => [-60, -1.13, 1.13, 60].map(rise => [halfM, rise]));
  for (let i = 0; i < 200; i++) samples.push([20 + random() * 1980, random() * 160 - 80]);
  for (const [halfM, rise] of samples) {
    const once = C.sanitize(design({ elevations: [{ s: 0.5, halfM, rise }] }));
    const bump = once.elevations[0];
    assert.ok(Number.isInteger(bump.rise * 4), "quarter-metre rise");
    assert.equal(C.sanitize(once).id, once.id, `${halfM}/${rise}: repeat sanitization keeps identity`);
  }
});

test("the id is the content: lattice, theme, width, seed and zones — not the name", () => {
  const { C } = boot();
  const a = C.sanitize(design()), b = C.sanitize(design({ name: "Other Name" }));
  assert.equal(a.id, b.id);
  assert.notEqual(C.sanitize(design({ baseHW: 6 })).id, a.id);
  assert.notEqual(C.sanitize(design({ seed: 8 })).id, a.id);
  assert.notEqual(C.sanitize(design({ elevations: [{ s: 0.5, halfM: 100, rise: 3 }] })).id, a.id);
  // 0.25 m lattice: a 0.1 m nudge rounds away and is the same circuit; 0.3 m is not.
  const nudged = design(); nudged.pts = nudged.pts.map(([x, z]) => [x + 0.1, z]);
  const moved = design(); moved.pts = moved.pts.map(([x, z]) => [x + 0.3, z]);
  assert.equal(C.sanitize(nudged).id, a.id);
  assert.notEqual(C.sanitize(moved).id, a.id);
  assert.ok(a.pts.every(([x, z]) => Number.isInteger(x * 4) && Number.isInteger(z * 4)), "stored on the lattice");
});

test("toRaw hands the factory what a circuit file would author", () => {
  const { C, T } = boot();
  const it = C.sanitize(design({ theme: "harbour", hwZones: [{ s0: 0.5, s1: 0.6, hw: 5 }] }));
  const raw = C.toRaw(it);
  assert.equal(raw.id, it.id); assert.equal(raw.custom, true);
  assert.equal(raw.street, true, "harbour is a street circuit");
  assert.deepEqual(plain(raw.pit), { mode: "street" });
  assert.ok(raw.cityStyle && raw.cityStyle.neon.includes("gold"));
  assert.equal(raw.path.pts.length, 36);
  assert.ok(raw.path.len > 3000);
  // applyHwZones keys i/N: the ellipse's control points are evenly spaced in
  // ANGLE, not arc, so 0.5 (the far vertex, by symmetry) is index 18 exactly
  // and 0.6 is wherever the cumulative chord length says — not 21.6.
  assert.equal(raw.hwZones.length, 1);
  assert.ok(Math.abs(raw.hwZones[0].s0 - 18 / 36) < 1e-4, "arc 0.5 → index 18/36: " + raw.hwZones[0].s0);
  assert.ok(Math.abs(raw.hwZones[0].s1 - C.arcToIndexFrac(it.pts, it.hwZones[0].s1)) < 1e-12);
  assert.equal(raw.hwZones[0].hw, 5); assert.equal(raw.hwZones[0].ease, 0.025);
  assert.equal(raw.undulate, true, "saved custom tracks retain their seeded road ripple");
  assert.equal(raw.turns, null, "no turns stored → the engine's curvature peaks");
  assert.equal(typeof raw.scenery, "function");
  for (const id of T.ORDER) {
    const f = T.defFields(id);
    assert.ok(["green", "desert", "street_day", "street_night", "modern"].includes(f.theme), id);
    assert.ok(f.furniture && f.furniture.tree && Array.isArray(f.standSet) && f.standSet.length === 3, id);
  }
  assert.equal(T.get("nope"), T.PRESETS.parkland, "unknown preset → parkland");
});

// The custom tail of the picker, run as behaviour over the real registry (a
// saved design installed by CustomTracks into the engine's Tracks.LIST). The
// other three surfaces that once rode a source regex here are behaviour tests
// beside their modules: the season shelf (setup-screens-state "never offers a
// custom circuit"), the VS FRIEND guest (lobby-settings "a custom LIST index
// without a circuit body is refused") and ensureScenery (lazy-bundles-prefetch
// "inline scenery closure fetches nothing").
test("the picker's filters and tile know a custom circuit (select-screen trackInFilter / trackTile over the real LIST)", () => {
  const ev = bootEditor({ customTracks: { v: 1, items: [design()] } });
  const sel = read("js/ui/select-screen.js");
  const dom = makeDom();
  const sb = { document: dom.document, G: { daily: null }, favList: () => [], Flags: { svg: () => "" }, A11yOpts: undefined, hourOf: () => "day" };
  const filters = /^const trackFilters = .*;$/m.exec(sel);
  assert.ok(filters, "the chip table");
  // SEASON / CLASSICS go through calendarGroup over SeasonCal's id set (W34); no SeasonCal here,
  // so the `classic` flag decides, as calendarGroup's fallback does.
  const calendar = ["const seasonIds = ", "const classicBadge = "].map((h) => {
    const m = new RegExp("^" + h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ".*;$", "m").exec(sel);
    assert.ok(m, h);
    return m[0].replace(/^const/, "var");
  }).join("\n") + "\n" + fnSource(sel, "function calendarIdSet(") + "\n" + fnSource(sel, "function calendarGroup(");
  vm.runInNewContext(filters[0].replace(/^const/, "var") + "\n" + calendar + "\n" + fnSource(sel, "function trackInFilter(") + "\n" + fnSource(sel, "function paintHourBadge(") + "\n" + fnSource(sel, "function trackTile("), sb, { filename: absSrc("js/ui/select-screen.js") });
  assert.ok(sb.trackFilters.some(([id, label]) => id === "custom" && label === "MY CIRCUITS"), "a MY CIRCUITS chip");
  const L = ev.Tracks.LIST, custom = L.filter((t) => t.custom), classic = L.find((t) => t.classic && !t.custom);
  assert.equal(custom.length, 1, "the saved design is on the LIST");
  const ids = (f) => [...L.filter((t) => sb.trackInFilter(t, f, [])).map((t) => t.id)];
  assert.deepEqual(ids("custom"), [custom[0].id], "MY CIRCUITS shows only customs");
  assert.equal(ids("season").includes(custom[0].id), false, "SEASON hides customs…");
  assert.equal(ids("season").includes(classic.id), false, "…and classics");
  assert.ok(ids("all").includes(custom[0].id), "ALL keeps it");
  const tile = sb.trackTile(custom[0], L.indexOf(custom[0]));
  assert.equal(tile.dataset.kind, "custom");
  const badges = [...tile.querySelectorAll(".trb")].map((b) => b.textContent);
  assert.deepEqual(badges, ["CUSTOM"], "the CUSTOM badge, alone");
  assert.ok(ruleFor(cssRules(read("css/race-setup.css")), ".trb-custom"), "…styled");
});

test("sanitize: bank angle in [-30, 30], hwZone width ≥ the 5 m floor, ease always stored and > 0", () => {
  const { C } = boot();
  const banks = C.sanitize(design({ bankZones: [{ frac: 0.1, angleDeg: 0, widthM: 100 }, { frac: 0.2, angleDeg: -12, widthM: 100 }, { frac: 0.3, angleDeg: 45, widthM: 100 }, { frac: 0.4, angleDeg: 12.3, widthM: 100 }] })).bankZones;
  assert.deepEqual(plain(banks.map((z) => z.angleDeg)), [0, -12, 30, 12.25]);
  const hz = C.sanitize(design({ hwZones: [{ s0: 0.1, s1: 0.2, hw: 2 }, { s0: 0.3, s1: 0.4, hw: 6, ease: 0 }, { s0: 0.5, s1: 0.6, hw: 6.5, ease: 0.04 }] })).hwZones;
  assert.deepEqual(plain(hz.map((z) => [z.hw, z.ease])), [[5, 0.025], [6, 0.005], [6.5, 0.04]], "hw floors at LIMITS.hwMin; a zero ease (a step) floors at 0.005; absent → the engine's 0.025");
  // The id must not depend on whether the author wrote the default ease: the
  // share code always carries one, so the receiver's id has to match.
  assert.equal(C.sanitize(design({ hwZones: [{ s0: 0.2, s1: 0.3, hw: 6 }] })).id, C.sanitize(design({ hwZones: [{ s0: 0.2, s1: 0.3, hw: 6, ease: 0.025 }] })).id);
});

test("sanitize keeps a full-lap hw zone as 0→1 (frac must not collapse it to a zero-width notch)", () => {
  const { C, Tracks } = boot();
  const full = C.sanitize(design({ baseHW: 7, hwZones: [{ s0: 0, s1: 1, hw: 5, ease: 0.01 }] }));
  assert.ok(full && full.hwZones && full.hwZones.length === 1);
  assert.deepEqual(plain(full.hwZones[0]), { s0: 0, s1: 1, hw: 5, ease: 0.01 });
  // Zero-width after the lattice is dropped, not stored as a start-line notch.
  assert.equal(C.sanitize(design({ hwZones: [{ s0: 0.4, s1: 0.4, hw: 5 }] })).hwZones, null);
  // #11028 G428: s1 past 1 from imported JSON wraps (frac) to a short window, never a full-lap narrowing.
  const over = C.sanitize(design({ hwZones: [{ s0: 0, s1: 1.25, hw: 5 }] })).hwZones;
  assert.equal(over.length, 1);
  assert.ok(Math.abs(over[0].s0) < 1e-12 && Math.abs(over[0].s1 - 0.25) < 1e-4, "s1 1.25 → 0.25: " + JSON.stringify(over[0]));
  // Built road is narrowed for the whole lap (TrackDef.applyHwZones 0→1 contract).
  C.upsert(full);
  const def = Tracks.LIST.find((t) => t.id === full.id);
  assert.ok(def);
  const tr = Tracks.buildCenterline(def, { line: false });
  const mid = tr.hw[Math.floor(tr.n / 2)], nearStart = tr.hw[0];
  assert.ok(mid < 6 && nearStart < 6, "full-lap zone narrows mid-lap and start: mid=" + mid + " start=" + nearStart);
});

test("sanitize refuses a loop the engine cannot build: coincident / sub-8 m points, a polygon under 1 km", () => {
  const { C, Tracks } = boot({ customTracks: { v: 1, items: [{ name: "dot", pts: Array.from({ length: 8 }, () => [5, 5]) }, design()] } });
  assert.equal(Tracks.LIST.length, 53, "8 coincident points never register as a raceable circuit");
  assert.equal(C.sanitize({ pts: Array.from({ length: 8 }, () => [5, 5]) }), null);
  const close = ellipse(); close[4] = [close[3][0] + 7.75, close[3][1]];
  assert.equal(C.sanitize(design({ pts: close })), null, "two consecutive points 7.75 m apart");
  assert.equal(C.sanitize(design({ pts: ellipse(36, 120, 80) })), null, "a ~630 m polygon");
  assert.ok(C.sanitize(design({ pts: ellipse(36, 200, 120) })), "a ~1.0 km polygon is a (red) design, not garbage");
  // The designer's own autosave is a work in progress: it restores loosely.
  assert.ok(C.sanitize(design({ pts: close }), { loose: true }), "opts.loose keeps a red draft");
  assert.ok(C.sanitize(design({ pts: ellipse(36, 120, 80) }), { loose: true }));
});

test("remove() / a replacing upsert re-resolve the selection by id and rewrite both stored keys", () => {
  const { Tracks, C, data } = boot();
  const G = { trackIdx: 0 };
  C.create(G, {});
  const a = C.upsert(design({ pts: ellipse(36, 700, 450) })).id;
  const b = C.upsert(design({ pts: ellipse(36, 720, 450) })).id;
  const c = C.upsert(design({ pts: ellipse(36, 740, 450) })).id;
  G.trackIdx = C.select(b);
  assert.equal(G.trackIdx, 53);
  C.remove(b);
  assert.equal(G.trackIdx, 0, "the removed selection falls back to index 0, not its successor");
  assert.equal(data.trackId, Tracks.LIST[0].id); assert.equal(data.track, 0);
  G.trackIdx = C.select(c);
  assert.equal(G.trackIdx, 53);
  C.remove(a);
  assert.equal(Tracks.LIST[G.trackIdx].id, c, "a custom ahead of it went: the selection follows its id down one slot");
  assert.equal(G.trackIdx, 52); assert.equal(data.trackId, c); assert.equal(data.track, 52);
  // Without the façade (before game.js hands it over) the stored id is the selection.
  const s2 = boot();
  const x = s2.C.upsert(design({ pts: ellipse(36, 700, 450) })).id, y = s2.C.upsert(design({ pts: ellipse(36, 720, 450) })).id;
  s2.C.select(y);
  s2.C.remove(x);
  assert.equal(s2.data.trackId, y); assert.equal(s2.data.track, 52);
  // EDIT → SAVE after a geometry change replaces the circuit it came from.
  data["ttlb." + c] = [{ t: 80 }];
  const before = C.list().length;
  const r = C.upsert(design({ pts: ellipse(36, 760, 455) }), { replace: c });
  assert.equal(r.ok, true); assert.equal(r.replaced, c); assert.notEqual(r.id, c);
  assert.equal(C.list().length, before, "replaced in place, not duplicated");
  assert.equal(C.get(c), null);
  assert.equal(data["ttlb." + c], undefined, "the old geometry's board goes with it");
  assert.equal(Tracks.LIST[G.trackIdx].id, r.id, "the selection follows the edit");
  assert.equal(data.trackId, r.id);
  // …and a full library still accepts the replacing save.
  for (let i = 0; C.list().length < C.LIMITS.items; i++) C.upsert(design({ pts: ellipse(36, 800 + i * 3, 450) }));
  assert.equal(C.upsert(design({ pts: ellipse(36, 999, 450) })).reason, "full");
  const r2 = C.upsert(design({ pts: ellipse(36, 999, 450) }), { replace: r.id });
  assert.equal(r2.ok, true, "replacing needs no free slot");
  assert.equal(C.list().length, C.LIMITS.items);
});

test("a scenery-only edit keeps the board and the star under the new id; a new road keeps only the star (#16388 P3)", () => {
  const { C, data } = boot();
  const a = C.upsert(design({ bankZones: [{ frac: 0.2, angleDeg: 8, widthM: 100 }] })).id;
  const rec = (id) => ({ v: 2, classes: [JSON.stringify({ circuit: id, layout: [1, 9, 9] })], laps: [{ t: 80, c: 0 }] });
  data["ttlb." + a] = rec(a); data.favTracks = ["monza", a, "spa"];
  const edit = (id, extra) => C.upsert(Object.assign({}, plain(C.get(id)), extra), { replace: id }).id;
  let id = a;
  for (const extra of [{ look: { time: "dusk" } }, { theme: "alpine" }, { seed: 99 }, { berms: false }]) {
    const next = edit(id, extra), why = JSON.stringify(extra);
    assert.notEqual(next, id, why);
    assert.deepEqual(data["ttlb." + next], rec(next), why + ": the lap, filed in the new circuit's own class");
    assert.equal(data["ttlb." + id], undefined, why);
    assert.deepEqual(plain(data.favTracks), ["monza", next, "spa"], why);
    id = next;
  }
  // Another width, kerb or wall line is another lap: the board goes, the star stays.
  for (const extra of [{ baseHW: 6 }, { kerbStyle: "sausage" }, { theme: "harbour" }]) {
    data["ttlb." + id] = rec(id);
    const next = edit(id, extra), why = JSON.stringify(extra);
    assert.deepEqual([data["ttlb." + id], data["ttlb." + next]], [undefined, undefined], why);
    assert.deepEqual(plain(data.favTracks), ["monza", next, "spa"], why);
    id = next;
  }
});

/** The registry over the real store and both real ghost modules, on one localStorage Map. */
function bootRuns(disk) {
  let full = false;   // true = every write is refused; a string = only keys holding it
  const s = boot({}, (ctx) => {
    const storage = makeStorage(disk), set = storage.setItem;
    storage.setItem = (k, v) => { if (full === true || (full && k.includes(full))) throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); set(k, v); };
    ctx.localStorage = storage;
    for (const f of ["js/career/save-migrate.js", "js/core/store.js", "js/car/ghost.js", "js/car/input-ghost.js"]) vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  });
  return Object.assign(s, { fill: (v) => { full = v; } });
}

test("a time-of-day edit moves the real ghosts, board and picture, once the save is on disk (#16388 P3)", () => {
  const disk = new Map(), s = bootRuns(disk), { C, ctx } = s, { Ghost, InputGhost, GameStore } = ctx;
  const cls = (id) => JSON.stringify({ circuit: id, tod: "default" });
  const a = C.upsert(design()).id, n = 40, row = (v) => Array(n).fill(v), up = Array.from({ length: n }, (_, i) => i);
  // A lap on each store: the pose ghost recorded through its module (still unwritten), the input tape on disk.
  Ghost.setTrack(a, cls(a)); Ghost.startLap(); for (const i of up) Ghost.record(i / 10, i * 5, 0);
  assert.equal(Ghost.finishLap(80), true);
  GameStore.store.write("inputGhost.v1", { ["v2:" + a + ":" + cls(a)]: { time: 80, seed: 1, dt: 1 / 60, physRev: "x", build: 0, steer: row(0), flags: row(1), track: a, context: cls(a) },
    "monza": { time: 70, seed: 1, dt: 1 / 60, physRev: "x", build: 0, steer: row(0), flags: row(1) } });
  GameStore.ttBoardAdd(a, { t: 80, context: cls(a) });
  disk.set("apex26.trackPhoto." + a, "data:image/jpeg;base64,ZmFrZQ==");
  const edit = (from, time) => C.upsert(Object.assign({}, plain(C.get(from)), { look: { time } }), { replace: from });
  // Storage full: the old circuit is still the one on disk, so its records stay with it.
  s.fill(true);
  const r = edit(a, "night"), b = r.id;
  assert.equal(r.durable, false);
  assert.ok(disk.has("apex26.trackPhoto." + a)); assert.ok(disk.has("apex26.ttlb." + a));
  s.fill(false);
  C.upsert(Object.assign({}, plain(C.get(b)), { name: "RENAMED" }));
  const found = (id, mods) => {
    mods.Ghost.setTrack(id, cls(id)); mods.InputGhost.setTrack(id, cls(id));
    return [mods.Ghost.bestTime(), mods.InputGhost.bestTime(), mods.GameStore.ttBoard(id, cls(id)).map((e) => e.t).join(), disk.has("apex26.trackPhoto." + id)];
  };
  assert.deepEqual(found(b, ctx), [80, 80, "80", true], "in this visit");
  assert.deepEqual(found(b, bootRuns(disk).ctx), [80, 80, "80", true], "and after a reload");
  assert.deepEqual(found(a, ctx), [Infinity, Infinity, "", false], "nothing is left under the old id");
  assert.equal(JSON.parse(disk.get("apex26.inputGhost.v1")).monza.time, 70, "another circuit's tape is untouched");
  // The same road saved twice: the edit lands on the other copy, and one board holds both circuits' laps.
  const twin = C.upsert(Object.assign({}, plain(C.get(b)), { look: { time: "dusk" } })).id;
  GameStore.ttBoardAdd(twin, { t: 78, context: cls(twin) });
  disk.set("apex26.trackPhoto." + twin, "data:image/jpeg;base64,dHdpbg==");
  assert.equal(edit(b, "dusk").id, twin);
  assert.deepEqual(found(twin, ctx), [80, 80, "78,80", true]);
  assert.equal(disk.get("apex26.trackPhoto." + twin), "data:image/jpeg;base64,dHdpbg==", "the copy keeps its own picture");
  // Only the board's new key is refused: the old board stays on disk.
  s.fill("ttlb.");
  const c = edit(twin, "day").id;
  s.fill(false);
  assert.ok(disk.has("apex26.ttlb." + twin) && !disk.has("apex26.ttlb." + c), "a board that cannot be written is not deleted");
  assert.equal(edit(c, "dusk").id, twin);
  // A new road still starts clean.
  const road = C.upsert(Object.assign({}, plain(C.get(twin)), { pts: ellipse(36, 700, 450) }), { replace: twin }).id;
  assert.deepEqual(found(road, ctx), [Infinity, Infinity, "", false]);
  assert.deepEqual(found(twin, ctx), [Infinity, Infinity, "", false]);
});

test("toRaw maps hwZone ARC fractions to INDEX fractions exactly on unequal spacing", () => {
  const { C } = boot();
  // A 1000 × 500 rectangle (perimeter 3000 m) with its control points bunched
  // on the first side: equal-spacing algebra would be badly wrong here.
  const pts = [[0, 0], [50, 0], [100, 0], [1000, 0], [1000, 250], [1000, 500], [500, 500], [0, 500]];
  const f = (a) => C.arcToIndexFrac(pts, a);
  assert.equal(f(0), 0);
  assert.ok(Math.abs(f(1000 / 3000) - 3 / 8) < 1e-12, "the corner at 1000 m is control 3");
  assert.ok(Math.abs(f(0.5) - 5 / 8) < 1e-12, "1500 m is control 5");
  assert.ok(Math.abs(f(550 / 3000) - 2.5 / 8) < 1e-12, "halfway along the 900 m segment 2 → 3");
  assert.ok(Math.abs(f(2750 / 3000) - 7.5 / 8) < 1e-12, "halfway along the closing chord");
  const it = C.sanitize({ name: "rect", pts, hwZones: [{ s0: 1 / 3, s1: 0.5, hw: 6 }] });
  assert.ok(it, "the rectangle is a storable loop");
  const z = C.toRaw(it).hwZones[0];
  assert.ok(Math.abs(z.s0 - 3 / 8) < 1e-4 && Math.abs(z.s1 - 5 / 8) < 1e-4, JSON.stringify(z));
});

test("TIME OF DAY: AUTO keeps the preset; NIGHT lights a day preset; DAY / DUSK un-light a night one (street presets swap city); TREES FEW thins the roadside", () => {
  const { T, C } = boot();
  const withLook = (theme, look) => T.defFields(theme, { theme, look, lengthM: 3400 });
  for (const id of T.ORDER) assert.deepEqual(plain(withLook(id, undefined)), plain(T.defFields(id, { theme: id, lengthM: 3400 })), id + ": no look = the preset");
  // NIGHT on a day preset: night flag, a dark sky, and a lamp where the theme had none.
  const pn = withLook("parkland", { time: "night" });
  assert.equal(pn.night, true);
  assert.notEqual(pn.furniture.lamp, "none", "lamps at night");
  assert.ok(pn.pal.zenith[2] < 0.2, "a night sky");
  assert.equal(withLook("savanna", { time: "night" }).pal.zenith[0], T.defFields("desertnight").pal.zenith[0], "desert presets take the warm night");
  // DAY / DUSK on a night preset.
  const md = withLook("marina", { time: "day" });
  assert.equal(md.night, false); assert.equal(md.theme, "street_day", "a street preset by day gets the day city");
  assert.ok(md.dressingExclusions === undefined, "a 3.4 km lap is under the day city's budget length");
  assert.ok(T.defFields("marina", { theme: "marina", look: { time: "day" }, lengthM: 7000 }).dressingExclusions, "…and a 7 km one thins it like harbour");
  assert.equal(withLook("harbour", { time: "night" }).theme, "street_night");
  const dusk = withLook("desertnight", { time: "dusk" });
  assert.equal(dusk.night, false);
  assert.ok(dusk.pal.sunDir[1] < 0.3, "a low sun");
  assert.equal(withLook("parkland", { time: "day" }).night, false, "DAY on a day preset changes nothing");
  assert.deepEqual(plain(withLook("parkland", { time: "day" })), plain(withLook("parkland", undefined)));
  // TREES FEW → sparse roadside planting.
  assert.equal(withLook("parkland", { trees: "few" }).furniture.sparse, true);
  // Every preset × time builds a palette the factory accepts.
  for (const id of T.ORDER) for (const time of T.LOOK.time) {
    const f = withLook(id, { time });
    assert.ok(["green", "desert", "street_day", "street_night", "modern"].includes(f.theme), id + "/" + time);
    assert.ok(f.pal && Array.isArray(f.pal.grass) && f.pal.grass.every(Number.isFinite), id + "/" + time + " grass");
  }
  // The stored record keeps a look only when it is off default, and the id follows it.
  assert.equal(C.sanitize(design({ look: { time: "auto", trees: "normal", crowd: "normal" } })).look, undefined);
  assert.notEqual(C.sanitize(design({ look: { crowd: "packed" } })).id, C.sanitize(design()).id);
});

test("remove() and a replacing upsert clear the circuit's pose ghost and input ghost with its board", () => {
  const { ctx, C } = boot();
  const cleared = [];
  ctx.Ghost = { clear: (id) => cleared.push("pose:" + id) };
  ctx.InputGhost = { clear: (id) => cleared.push("input:" + id) };
  const a = C.upsert(design({ pts: ellipse(36, 700, 450) })).id;
  const b = C.upsert(design({ pts: ellipse(36, 720, 450) })).id;
  assert.deepEqual(cleared, [], "a plain save clears nothing");
  C.remove(a);
  assert.deepEqual(cleared, ["pose:" + a, "input:" + a], "remove clears both ghosts");
  cleared.length = 0;
  const r = C.upsert(design({ pts: ellipse(36, 760, 455) }), { replace: b });
  assert.equal(r.replaced, b);
  assert.deepEqual(cleared, ["pose:" + b, "input:" + b], "a replacing save clears the OLD geometry's ghosts");
  // A throwing ghost store never blocks the delete; the registry also loads without either module.
  ctx.Ghost = { clear: () => { throw new Error("storage full"); } };
  assert.equal(C.remove(r.id).ok, true);
  delete ctx.Ghost; delete ctx.InputGhost;
  const c = C.upsert(design({ pts: ellipse(36, 780, 450) })).id;
  assert.equal(C.remove(c).ok, true, "no Ghost / InputGhost loaded: nothing to clear");
});

test("sanitize refuses a loop thousands of km long before anything walks it (6.2)", () => {
  // A 5-point star on a 10 km box: each chord ~19 km, ~2,000 km of perimeter in 200 points.
  const star = [];
  for (let i = 0; i < 200; i++) star.push(i % 2 ? [-9990, 9990 - (i % 7)] : [9990, -9990 + (i % 5)]);
  const { C } = boot();
  const t0 = performance.now();
  assert.equal(C.sanitize(design({ pts: star })), null, "strict");
  assert.equal(C.sanitize(design({ pts: star }), { loose: true }), null, "an autosaved draft of it is refused too");
  assert.ok(performance.now() - t0 < 500, "O(points): no centreline is built to decide");
  // The ceiling sits well above a sound design (lenMax 7 km) and below the freeze.
  assert.ok(C.sanitize(design({ pts: ellipse(36, 2000, 1400) })), "a ~11 km polygon is a (red) design, not garbage");
  assert.equal(C.sanitize(design({ pts: ellipse(36, 3000, 2000) })), null, "~16 km: over the strict ceiling");
  assert.ok(C.sanitize(design({ pts: ellipse(36, 3000, 2000) }), { loose: true }), "…but a loose WIP draft may run to the loose one");
  const stored = boot({ customTracks: { v: 1, items: [design({ pts: star }), design()] } });
  assert.equal(stored.Tracks.LIST.filter((t) => t.custom).length, 1, "the stored giant never registers; the sound design does");
});

test("a record's lengthM is kept only when it is near the polygon's; otherwise derived (6.5)", () => {
  const { C } = boot();
  const honest = C.sanitize(design());
  const poly = honest.lengthM;   // no lengthM on the record: the polygon's perimeter
  assert.ok(poly > 3500 && poly < 4500);
  // The designer saves the BUILT lap, a few per cent off the polygon: that value stays.
  const built = Math.round(poly * 0.96);
  assert.equal(C.sanitize(design({ lengthM: built })).lengthM, built, "a sane saved value is kept");
  assert.equal(C.sanitize(design({ lengthM: Math.round(poly * 0.75) })).lengthM, Math.round(poly * 0.75), "…down to 0.75x");
  assert.equal(C.sanitize(design({ lengthM: Math.round(poly * 1.24) })).lengthM, Math.round(poly * 1.24), "…and up to ~1.25x");
  for (const lie of [1, 49, 50000, -5, NaN, "9", Math.round(poly * 0.7), Math.round(poly * 1.3)]) {
    const it = C.sanitize(design({ lengthM: lie }));
    assert.equal(it.lengthM, poly, "an imported lengthM of " + lie + " is replaced by the polygon's");
    assert.equal(C.toRaw(it).lengthKm, Math.round(poly / 100) / 10, "…so the lap count preset sees a real length");
  }
  assert.equal(C.sanitize(design({ lengthM: 1 })).id, honest.id, "and it was never part of the content id");
});

test("a stored record today's sanitize rejects is held byte for byte through every writer (#6871 R1)", () => {
  // Accepted by some past validation, refused now (a polygon under the 1 km floor).
  const rejected = { name: "Old Short", seed: 3, theme: "parkland", baseHW: 7, pts: ellipse(36, 60, 40), created: 1, updated: 2, futureField: { keep: [1, "two"] } };
  const good = design({ name: "Kept" });
  const { C, data } = boot({ customTracks: { v: 1, items: [good, rejected] } });
  assert.equal(C.sanitize(rejected), null, "precondition: today's sanitize refuses it");
  const before = JSON.stringify(rejected);
  assert.equal(C.list().length, 1, "hidden from the list");
  assert.equal(C.heldCount(), 1, "but counted as held for repair");
  const heldBytes = () => plain(data.customTracks.items.filter((x) => x.name === "Old Short").map((x) => JSON.stringify(x)));
  const r = C.upsert(design({ name: "Another", seed: 11, pts: ellipse(36, 900, 420) }));
  assert.equal(r.ok, true);
  assert.deepEqual(heldBytes(), [before], "upsert of another circuit keeps the rejected record, byte for byte");
  C.remove(C.list().find((x) => x.name === "KEPT").id);
  assert.deepEqual(heldBytes(), [before], "remove keeps it");
  const imp = C.importCollection({ format: C.COLLECTION_FORMAT, v: 1, items: [design({ name: "Imported", seed: 21, pts: ellipse(36, 820, 500) })] });
  assert.equal(imp.ok, true);
  assert.deepEqual(heldBytes(), [before], "a collection import keeps it");
  assert.deepEqual(plain(C.list().map((x) => x.name)), ["ANOTHER", "IMPORTED"], "valid circuits are written ahead of the held one");
  // Bare junk was never a design: not held.
  const j = boot({ customTracks: { v: 1, items: [null, 42, "x", good] } });
  j.C.upsert(design({ name: "Two", seed: 12, pts: ellipse(36, 900, 420) }));
  assert.equal(j.data.customTracks.items.length, 2);
});

test("one throwing stored record is skipped, not fatal, at eval and on sync (6.6a)", () => {
  // A stub props sanitiser that throws on one record's props: load() isolates it.
  const bad = design({ name: "Bad", seed: 99, props: "boom" });
  const pre = (ctx) => { ctx.TrackDesignerProps = { sanitize(p) { if (p === "boom") throw new Error("props exploded"); return null; } }; };
  const { Tracks } = boot({ customTracks: { v: 1, items: [design({ name: "First" }), bad, design({ name: "Third", seed: 8, pts: ellipse(36, 900, 420) })] } }, pre);
  assert.deepEqual(plain(Tracks.LIST.filter((t) => t.custom).map((t) => t.name)), ["FIRST", "THIRD"], "the good records load");
  // And a record that sanitises but cannot BUILD (toRaw / fromRaw throws) is skipped by sync().
  const { Tracks: T2, ctx, data, C: C2 } = boot({ customTracks: { v: 1, items: [design({ name: "One" }), design({ name: "Two", seed: 5, pts: ellipse(36, 900, 420) })] } });
  assert.equal(T2.LIST.filter((t) => t.custom).length, 2);
  // TrackThemes is frozen, but the registry reads the GLOBAL at call time: swap in a wrapper.
  const real = ctx.TrackThemes;
  let armed = true;
  ctx.TrackThemes = Object.assign({}, real, { sceneryFor(it) { if (armed && it.name === "ONE") throw new Error("scenery exploded"); return real.sceneryFor(it); } });
  assert.equal(C2.sync(), 1, "sync reports what registered");
  assert.deepEqual(plain(T2.LIST.filter((t) => t.custom).map((t) => t.name)), ["TWO"]);
  armed = false;
  assert.equal(C2.sync(), 2, "the skipped record stayed in storage and loads once it can");
  assert.equal(data.customTracks.items.length, 2);
});

test("collection backup merges once, keeps local duplicate labels, and preserves selection", () => {
  const { C, ctx, writes, Tracks } = boot();
  const saved = C.upsert(design({ name: "LOCAL" }));
  const G = { trackIdx: Tracks.LIST.findIndex((t) => t.id === saved.id) }; C.create(G, {});
  const envelope = C.exportCollection();
  assert.equal(envelope.format, "apex26.tracks"); assert.equal(envelope.v, 1);
  envelope.items[0].name = "IMPORTED LABEL";
  envelope.items.push(design({ seed: 8 }), design({ seed: 8, name: "DUPLICATE" }));
  const before = writes.length, result = C.importCollection(envelope);
  assert.deepEqual(plain(result), { ok: true, added: 1, skipped: 2, durable: true });
  assert.equal(writes.length, before + 1, "all new circuits land in one write");
  assert.equal(C.get(saved.id).name, "LOCAL");
  assert.equal(Tracks.LIST[G.trackIdx].id, saved.id);
  assert.equal(C.list().length, 2);
  const second = C.importCollection(C.exportCollection());
  assert.equal(second.added, 0); assert.equal(second.skipped, 2);
  assert.equal(writes.length, before + 1, "an unchanged collection performs no write");
  ctx.GameStore.store.write = () => ({ ok: true, durable: false });
  assert.equal(C.importCollection({ format: C.COLLECTION_FORMAT, v: 1, items: [design({ seed: 9 })] }).durable, false);
});

for (const entry of ["backup", "designer"]) {
  test(`${entry} duplicate-only import retries a session-only circuit and survives reload`, async () => {
    const disk = makeStorageFaults({ quotaBytes: 0 });
    const withDisk = (ctx) => { ctx.localStorage = disk.storage; seedStore(ctx); };
    const { C } = boot({}, withDisk);
    const env = { format: C.COLLECTION_FORMAT, v: 1, items: [design()] };
    const apply = async (file) => entry === "backup" ? C.importCollection(file)
      : C.commitCollectionPreflight(await C.preflightCollection(file, null, { yieldTask: async () => {} }));
    const first = await apply(env);
    assert.equal(first.added, 1);
    assert.equal(first.durable, false);
    assert.equal(C.list().length, 1);
    const refused = await apply(env);
    assert.equal(refused.durable, false, "a session-only duplicate still needs a write");
    assert.equal(disk.storage.getItem("apex26.customTracks"), null);
    disk.set({ quotaBytes: Infinity });
    const empty = await apply({ ...env, items: [] });
    assert.equal(empty.skipped, 0);
    assert.equal(disk.storage.getItem("apex26.customTracks"), null, "an empty import must not flush a library");
    assert.deepEqual(plain(await apply(env)), { ok: true, added: 0, skipped: 1, durable: true, retried: true });
    assert.equal(boot({}, withDisk).C.list()[0].id, C.list()[0].id);
    const puts = () => disk.events.filter((e) => e.op === "setItem" && e.key === "apex26.customTracks").length;
    const before = puts();
    assert.deepEqual(plain(await apply(env)), { ok: true, added: 0, skipped: 1, durable: true });
    assert.equal(puts(), before, "a durable duplicate remains a no-op");
  });
}

test("collection import preflights invalid entries, validator failures and capacity without partial writes", () => {
  const { C, writes } = boot();
  const envelope = (items) => ({ format: C.COLLECTION_FORMAT, v: 1, items });
  assert.equal(C.importCollection({ ...envelope([]), v: 2 }).reason, "format");
  assert.equal(C.importCollection(envelope([design(), { pts: [] }])).index, 1);
  assert.equal(C.importCollection(envelope([design()]), () => ({ ok: false })).reason, "invalid");
  assert.equal(C.importCollection(envelope([design({ pts: ellipse(36, 9000, 9000) })])).reason, "invalid");
  assert.equal(writes.length, 0); assert.equal(C.list().length, 0);
  const full = Array.from({ length: C.LIMITS.items }, (_, seed) => design({ seed }));
  assert.equal(C.importCollection(envelope(full)).added, C.LIMITS.items);
  const before = writes.length;
  assert.equal(C.importCollection(envelope([design({ seed: 90 }), design({ seed: 91 })])).reason, "full");
  assert.equal(C.importCollection(envelope(full.concat(design({ seed: 99 })))).reason, "full");
  assert.equal(writes.length, before); assert.equal(C.list().length, C.LIMITS.items);
});

test("collection import refuses distinct geometry with a colliding content hash", () => {
  const { C, ctx, writes } = boot();
  ctx.Hash32 = { fnv1a: () => 7 };
  const result = C.importCollection({ format: C.COLLECTION_FORMAT, v: 1, items: [design(), design({ baseHW: 6 })] });
  assert.equal(result.reason, "collision"); assert.equal(result.index, 1);
  assert.equal(writes.length, 0); assert.equal(C.list().length, 0);
});

test("sanitize refuses a loop thousands of km long (13-F1): strict above loopMax, loose above loopMaxLoose", () => {
  const { C } = boot();
  const star = (R) => {   // 40 points zig-zagging corner to corner at radius R
    const pts = [];
    for (let i = 0; i < 40; i++) pts.push(i % 2 ? [-R + (i % 7) * 100, R - i * 10] : [R - (i % 5) * 100, -R + i * 10]);
    return pts;
  };
  assert.ok(C.LIMITS.loopMax > 7000 && C.LIMITS.loopMaxLoose >= C.LIMITS.loopMax, "the ceiling clears the 7 km lap cap");
  assert.equal(C.sanitize(design({ pts: star(9000) })), null, "a ~990 km zig-zag is refused");
  assert.equal(C.sanitize(design({ pts: star(9000) }), { loose: true }), null, "…also for the preview build");
  assert.ok(C.sanitize(design({ pts: star(9000) }), { draft: true }), "the player's own draft is handed back whole (#15374 A10)");
  assert.ok(C.sanitize(design()), "a sound 4 km circuit still passes");
  // A loop sized to land between 14 km and 20 km: scale an ellipse by perimeter.
  const e = (k) => ellipse(36, 760 * k, 480 * k);
  const per = (pts) => pts.reduce((s, p, i) => s + Math.hypot(pts[(i + 1) % pts.length][0] - p[0], pts[(i + 1) % pts.length][1] - p[1]), 0);
  let k = 1; while (per(e(k)) < 16000) k += 0.25;
  assert.ok(per(e(k)) > C.LIMITS.loopMax && per(e(k)) < C.LIMITS.loopMaxLoose);
  assert.equal(C.sanitize(design({ pts: e(k) })), null, "over loopMax: refused for storage");
  assert.ok(C.sanitize(design({ pts: e(k) }), { loose: true }), "…but a red work in progress builds");
});

// 3-F1 (round-3 hunt): every LAZY_EDITOR file opens with a script-level `const`.
// A retry after a partial failure re-injected the files that had already run,
// each threw "Identifier … has already been declared" and index.html raised the
// red JS-error overlay over the designer. The retry must inject only what failed.
test("a TRACK DESIGNER retry after a partial load failure injects only the files that failed (3-F1)", async () => {
  const { ctx, C } = boot();
  const { LAZY_EDITOR, LAZY_EDITOR_EDGES } = require(path.join(ROOT, "tools/manifest.cjs"));
  const FAIL = "js/editor/codec.js";
  const evaluated = new Set(), redeclared = [], attempts = [];
  let attempt = 0;
  ctx.ApexRoster = { LAZY_EDITOR, LAZY_EDITOR_EDGES, DEFERRED_EDGES: [] };
  ctx.window = ctx.window || ctx;
  ctx.window.__APEX_BUILD = 1;
  ctx.document = {
    createElement: () => ({ dataset: {}, remove() {} }),
    head: { appendChild(el) {
      if (el.rel === "preload") return;   // ScriptLoader.preload: a fetch hint, not an inject
      const src = el.src.replace(/\?v=.*$/, "");
      attempts[attempt].push(src);
      setTimeout(() => {
        if (attempt === 1 && src === FAIL) { el.onerror(); return; }   // one dropped request
        if (evaluated.has(src)) redeclared.push(src);                  // == SyntaxError: already declared
        evaluated.add(src);
        el.onload();
      }, 0);
    } },
  };
  vm.runInContext(read("js/core/script-loader.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/script-loader.js") });
  const api = C.create({ soundOn: false }, { load: ctx.ScriptLoader.create().load });
  attempt = 1; attempts[1] = [];
  assert.equal(await api.ensureEditor(), false, "the first tap fails on the dropped file");
  assert.ok(attempts[1].includes("js/editor/shape.js") && evaluated.has("js/editor/shape.js"), "shape.js ran on the first attempt");
  attempt = 2; attempts[2] = [];
  assert.equal(await api.ensureEditor(), true, "the retry tap opens the designer");
  assert.ok(attempts[2].includes(FAIL), "the file that failed is asked for again");
  assert.ok(!attempts[2].includes("js/editor/shape.js"), "a file that already ran is not re-injected");
  assert.deepEqual(redeclared, [], "no file was evaluated twice (no 'already declared' overlay)");
  assert.equal(evaluated.size, LAZY_EDITOR.length, "every file ran exactly once in the end");
});

test("a rejected editor load is not cached: the next ensureEditor retries", async () => {
  const { ctx, C } = boot(); let calls = 0;
  ctx.ApexRoster = { LAZY_EDITOR: ["js/editor/shape.js"], LAZY_EDITOR_EDGES: [] };
  const api = C.create({ soundOn: false }, { load: () => (++calls === 1 ? Promise.reject(new Error("net")) : Promise.resolve(false)) });
  await assert.rejects(api.ensureEditor(), /net/);
  assert.equal(await api.ensureEditor(), false);
  assert.equal(calls, 2, "the second call asked the loader again");
});

// #11791 A1: a throw from TrackDesigner.init (inside the load's onOk) cached a
// rejected _editorLoad, so every later tap returned it and never retried.
test("a TrackDesigner.init throw is not cached: the next ensureEditor retries and succeeds (#11791 A1)", async () => {
  const { ctx, C } = boot(); let calls = 0, inits = 0;
  ctx.ApexRoster = { LAZY_EDITOR: ["js/editor/shape.js"], LAZY_EDITOR_EDGES: [] };
  ctx.TrackDesigner = { init() { if (++inits === 1) throw new Error("init boom"); }, open() {} };
  const door = {};
  const api = C.create({ soundOn: false }, { door, load: () => { calls++; return Promise.resolve(true); } });
  await assert.rejects(api.ensureEditor(), /init boom/);
  assert.equal(await api.ensureEditor(), true, "the second call retries and succeeds");
  assert.equal(calls, 2, "the loader was asked again");
  assert.equal(inits, 2, "init ran again");
  // The door's chain catches a failure instead of leaving an unhandled rejection.
  const b = boot(), door2 = {}, opened = [];
  b.ctx.ApexRoster = { LAZY_EDITOR: ["js/editor/shape.js"], LAZY_EDITOR_EDGES: [] };
  b.ctx.TrackDesigner = { init() { throw new Error("door boom"); }, open: () => opened.push(1) };
  b.C.create({ soundOn: false }, { door: door2, load: () => Promise.resolve(true) });
  await assert.doesNotReject(Promise.resolve(door2.onclick()));
  assert.deepEqual(opened, [], "a failed init does not open the designer");
});

test("overlapping share-link decodes only open and strip the latest fragment", async () => {
  const b = boot(); const pending = new Map(), opened = [], stripped = [];
  b.ctx.ApexRoster = { LAZY_EDITOR: ["editor"], LAZY_EDITOR_EDGES: [] };
  b.ctx.TrackDesigner = { init() {}, open: (opts) => opened.push(opts.design.name) };
  b.ctx.TrackCodec = { fromHash: (hash) => hash.slice(7), decode: (code) => new Promise((resolve) => pending.set(code, resolve)), withoutTrack: () => "" };
  b.ctx.location = { hash: "", pathname: "/", search: "" };
  b.ctx.history = { replaceState: (...args) => stripped.push(args) };
  b.C.create({}, { load: async () => true });
  b.ctx.location.hash = "#track=A"; const first = b.C.consumeTrackHash(); await Promise.resolve(); await Promise.resolve();
  b.ctx.location.hash = "#track=B"; const second = b.C.consumeTrackHash(); await Promise.resolve(); await Promise.resolve();
  pending.get("B")({ ok: true, design: { name: "B" } }); assert.equal(await second, true);
  pending.get("A")({ ok: true, design: { name: "A" } }); assert.equal(await first, false);
  assert.deepEqual(opened, ["B"]); assert.equal(stripped.length, 1);
});

test("share-link decode that finishes mid-race keeps the fragment for a later title return", async () => {
  const b = boot(); const pending = new Map(), opened = [], stripped = [];
  let racing = false;
  b.ctx.ApexRoster = { LAZY_EDITOR: ["editor"], LAZY_EDITOR_EDGES: [] };
  b.ctx.UiLayers = { inRace: () => racing };
  b.ctx.TrackDesigner = { init() {}, open: (opts) => opened.push(opts.design.name) };
  b.ctx.TrackCodec = {
    fromHash: (hash) => hash.slice(7),
    decode: (code) => new Promise((resolve) => pending.set(code, resolve)),
    withoutTrack: () => "",
  };
  b.ctx.location = { hash: "#track=SAME", pathname: "/", search: "" };
  b.ctx.history = { replaceState: (...args) => stripped.push(args) };
  b.C.create({}, { load: async () => true });
  const hold = b.C.consumeTrackHash();
  await new Promise((r) => setTimeout(r, 0));   // the editor load and the decode start
  racing = true;
  pending.get("SAME")({ ok: true, id: "SAME", design: { name: "SAME" } });
  assert.equal(await hold, null, "deferred while a race owns the layer");
  assert.deepEqual(opened, [], "designer must not open over a live race");
  assert.equal(stripped.length, 0, "fragment stays for quitToMenu re-consume");
  assert.equal(b.ctx.location.hash, "#track=SAME");
  racing = false;
  const again = b.C.consumeTrackHash();
  await Promise.resolve(); await Promise.resolve();
  pending.get("SAME")({ ok: true, id: "SAME", design: { name: "SAME" } });
  assert.equal(await again, true);
  assert.deepEqual(opened, ["SAME"]);
});

// #5881: a #track= link that does not decode (truncated by a chat app, or
// garbage) is stripped AND said aloud, not stripped in silence.
test("a share link that fails to decode is stripped and announced", async () => {
  for (const [hash, decoded] of [["#track=APXT1trunc", { ok: false, reason: "checksum" }], ["#track=%E0%A4%A", null]]) {
    const b = boot(); const said = [], stripped = [], opened = [];
    b.ctx.ApexRoster = { LAZY_EDITOR: ["editor"], LAZY_EDITOR_EDGES: [] };
    b.ctx.TrackDesigner = { init() {}, open: (opts) => opened.push(opts) };
    b.ctx.TrackCodec = {
      fromHash: (h) => { if (!decoded) throw new URIError("malformed"); return h.slice(7); },
      decode: async () => decoded,
      withoutTrack: () => "",
    };
    b.ctx.location = { hash, pathname: "/", search: "" };
    b.ctx.history = { replaceState: (...args) => stripped.push(args) };
    b.C.create({ announce: (msg) => { said.push(msg); } }, { load: async () => true });
    assert.equal(await b.C.consumeTrackHash(), false, hash + ": refused");
    assert.equal(stripped.length, 1, hash + ": the fragment is stripped");
    assert.deepEqual(opened, [], hash + ": the designer stays shut");
    assert.deepEqual(said, ["THAT TRACK LINK IS INCOMPLETE OR CORRUPT"], hash + ": the player is told");
  }
});


test("yielded collection review cancels with zero writes and records named add/duplicate/errors", async () => {
  const { C, writes } = boot(); C.upsert(design()); const before = writes.length;
  const env = { format: C.COLLECTION_FORMAT, v: 1, items: [design(), design({ name: "New", seed: 17 }), { name: "Broken", pts: [] }] };
  const progress = [];
  const review = await C.preflightCollection(env, null, { yieldTask: async () => {}, onProgress: (p) => progress.push(plain(p)) });
  assert.equal(review.ok, false); assert.equal(review.reason, "invalid");
  assert.deepEqual(plain(review.records).map((r) => [r.name, r.status]), [["TEST LOOP", "duplicate"], ["NEW", "add"], ["BROKEN", "error"]]);
  assert.equal(progress.length, 3); assert.equal(writes.length, before);
  let alive = true, slices = 0;
  const canceled = await C.preflightCollection(env, null, { valid: () => alive, yieldTask: async () => { if (++slices === 2) alive = false; } });
  assert.equal(canceled.reason, "canceled"); assert.equal(writes.length, before);
});

test("collection review owns immutable prepared input and refuses stale or canceled approval", async () => {
  const { C, writes } = boot(); const env = { format: C.COLLECTION_FORMAT, v: 1, items: [design({ name: "Approved", seed: 12 })] };
  const plan = await C.preflightCollection(env, null, { yieldTask: async () => {} });
  assert.equal(plan.ok, true); assert.equal(writes.length, 0);
  env.items[0].name = "Changed"; plan.records[0].name = "Tampered"; plan.added = 20;
  const result = C.commitCollectionPreflight(plan);
  assert.equal(result.ok, true); assert.equal(result.added, 1); assert.equal(C.list()[0].name, "APPROVED");
  assert.equal(writes.length, 1); assert.equal(C.commitCollectionPreflight(plan).ok, false, "one-shot approval");
  const next = await C.preflightCollection({ ...env, items: [design({ seed: 13 })] }, null, { yieldTask: async () => {} });
  C.upsert(design({ seed: 14 })); const before = writes.length;
  assert.equal(C.commitCollectionPreflight(next).reason, "changed"); assert.equal(writes.length, before);
  const canceled = await C.preflightCollection({ ...env, items: [design({ seed: 15 })] }, null, { yieldTask: async () => {} });
  C.cancelCollectionPreflight(canceled);
  assert.equal(C.commitCollectionPreflight(canceled).ok, false); assert.equal(writes.length, before);
});

// #2192: upsert({replace}) dropped the old circuit's board and ghosts even when the
// store refused the write (quota): after a reload the old design was back with its
// lap records gone for good. The drop now waits for a durable write.
test("an edit under a full quota keeps the old circuit's board and ghosts until a durable write (#2192)", () => {
  const cleared = [];
  const s = boot({}, (ctx) => {
    ctx.Ghost = { clear: (id) => cleared.push("ghost:" + id) };
    ctx.InputGhost = { clear: (id) => cleared.push("input:" + id) };
  });
  const { C, data, ctx } = s;
  const old = C.upsert(design({ pts: ellipse(36, 700, 450) })).id;
  data["ttlb." + old] = [{ t: 80 }];
  data["trackPhoto." + old] = "still";
  const durableWrite = ctx.GameStore.store.write;
  ctx.GameStore.store.write = (k, v) => { data[k] = v; return { ok: true, durable: false, reason: "quota" }; };
  const r = C.upsert(design({ pts: ellipse(36, 760, 455) }), { replace: old });
  assert.equal(r.ok, true); assert.equal(r.durable, false);
  assert.deepEqual(data["ttlb." + old], [{ t: 80 }], "the board survives a refused write");
  assert.deepEqual(cleared, [], "no ghost is cleared on a refused write");
  assert.equal(data["trackPhoto." + old], "still");
  // remove() under the same refusal keeps them too.
  const other = C.upsert(design({ pts: ellipse(36, 720, 450) })).id;
  data["ttlb." + other] = [{ t: 81 }];
  data["trackPhoto." + other] = "other";
  C.remove(other);
  assert.deepEqual(data["ttlb." + other], [{ t: 81 }]);
  assert.equal(data["trackPhoto." + other], "other");
  // The next durable write carries the edit to disk, and only then do they go.
  ctx.GameStore.store.write = durableWrite;
  C.upsert(design({ pts: ellipse(36, 740, 450) }));
  assert.equal(data["ttlb." + old], undefined, "dropped once the replacing design is durable");
  assert.equal(data["ttlb." + other], undefined);
  assert.equal(data["trackPhoto." + old], undefined);
  assert.equal(data["trackPhoto." + other], undefined);
  assert.deepEqual(cleared.sort(), ["ghost:" + old, "ghost:" + other, "input:" + old, "input:" + other].sort());
});


test("CustomTracks export surface omits unused isCustom (#7317 row 10)", () => {
  const { C } = boot();
  assert.equal("isCustom" in C, false);
});

const DOOR_FAIL = "COULD NOT OPEN — TAP TO RETRY";
const DOOR_ARIA = "Track designer — build and race your own circuits";
/** #mb-designer as the shell ships it: an icon, then the label text node. */
function titleDoor() {
  const label = { nodeType: 3, nodeValue: "TRACK DESIGNER" }, attrs = { "aria-label": DOOR_ARIA };
  return { label, attrs, childNodes: [{ nodeType: 1 }, label],
    getAttribute: (k) => attrs[k], setAttribute: (k, v) => { attrs[k] = v; } };
}
/** A title with a camera saved; `loads` are the editor loader's answers, one per tap. */
function titleBoot(loads, camera = "chase") {
  const b = boot({ camera }), log = { card: [], spoken: [], opened: 0, loads: 0 }, door = titleDoor(), listeners = new Map();
  b.ctx.document = {
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
  };
  b.ctx.ApexRoster = { LAZY_EDITOR: ["editor"], LAZY_EDITOR_EDGES: [] };
  const title = { id: "overlay" };   // one stable object: UiLayers.top() answers the real element
  b.ctx.UiLayers = { top: () => title, inRace: () => false };
  b.ctx.LiveRegion = { say: (text) => log.spoken.push(text) };
  b.ctx.TrackDesigner = { init() {}, open: () => { log.opened++; } };
  b.C.create({ camera, announce: (text) => { log.card.push(text); } }, { door, load: () => loads[log.loads++]() });
  return { b, log, door, emit: (type, event) => listeners.get(type)({ type, ...event }) };
}

test("a failed TRACK DESIGNER load is told on the title door, any saved camera, and a tap retries (#16203 U1)", async () => {
  const fails = { "load answers false": () => Promise.resolve(false), "load rejects": () => Promise.reject(new Error("net")) };
  for (const camera of ["chase", "cinematic"]) for (const [how, fail] of Object.entries(fails)) {
    const at = camera + ", " + how;
    const { log, door } = titleBoot([fail, fail, () => Promise.resolve(true)], camera);
    for (let tap = 1; tap <= 2; tap++) {
      await door.onclick();
      assert.equal(door.label.nodeValue, DOOR_FAIL, at);
      assert.match(door.attrs["aria-label"], /could not open.*retry/i, at);
      assert.equal(log.spoken.length, tap, at + ": a screen reader hears each failure");
    }
    assert.deepEqual(log.card, [], at + ": the race card is under the title, so it is not used");
    assert.equal(log.opened, 0, at);
    const third = door.onclick();
    assert.equal(door.label.nodeValue, "TRACK DESIGNER", at + ": the tap puts the label back");
    assert.equal(door.attrs["aria-label"], DOOR_ARIA, at);
    await third;
    assert.equal(log.loads, 3, at);
    assert.equal(log.opened, 1, at);
    assert.equal(door.label.nodeValue, "TRACK DESIGNER", at);
  }
});

test("a later editor load by another route clears the title door's failure (#16203 U1)", async () => {
  const { b, door } = titleBoot([() => Promise.resolve(false), () => Promise.resolve(true)]);
  await door.onclick();
  assert.equal(door.label.nodeValue, DOOR_FAIL);
  await b.C.ensureEditor();
  assert.equal(door.label.nodeValue, "TRACK DESIGNER");
});

test("a cancelled TRACK DESIGNER load that then fails says nothing (#16203 U1)", async () => {
  for (const end of ["false", "rejects"]) for (const how of ["escape", "other click", "other layer", "replaced layer"]) {
    let settle;
    const { b, log, door, emit } = titleBoot([() => new Promise((resolve, reject) => {
      settle = () => (end === "rejects" ? reject(new Error("net")) : resolve(false));
    })]);
    const tap = door.onclick();
    if (how === "escape") emit("keydown", { key: "Escape" });
    if (how === "other click") emit("click", { target: {} });
    if (how === "other layer") b.ctx.UiLayers.top = () => ({ id: "pmsettings" });
    // Same id, another element: the title this load was asked from is gone.
    if (how === "replaced layer") b.ctx.UiLayers.top = () => ({ id: "overlay" });
    settle();
    await tap;
    assert.equal(door.label.nodeValue, "TRACK DESIGNER", how + ", " + end);
    assert.equal(door.attrs["aria-label"], DOOR_ARIA, how);
    assert.deepEqual([log.card, log.spoken, log.opened], [[], [], 0], how);
  }
});

test("delayed title designer respects newer navigation, race ownership and repeated taps", async () => {
  for (const action of ["none", "settings", "settings-return", "escape", "race", "repeat", "failed"]) {
    const b = boot(), listeners = new Map(), opened = [];
    let release, owner = { id: "mainmenu" }, racing = false;
    const title = owner, door = {};
    b.ctx.document = {
      addEventListener(type, fn) { const set = listeners.get(type) || new Set(); set.add(fn); listeners.set(type, set); },
      removeEventListener(type, fn) { listeners.get(type).delete(fn); },
    };
    const emit = (type, event) => { for (const fn of listeners.get(type) || []) fn({ type, ...event }); };
    b.ctx.ApexRoster = { LAZY_EDITOR: ["editor"] };
    b.ctx.UiLayers = { top: () => owner, inRace: () => racing };
    b.ctx.TrackDesigner = { init() {}, open: () => opened.push("designer") };
    b.C.create({}, { door, load: () => new Promise((resolve) => { release = resolve; }) });
    const first = door.onclick();
    let second;
    if (action === "settings") owner = { id: "settings" };
    if (action === "settings-return") { emit("click", { target: {} }); owner = title; }
    if (action === "escape") emit("keydown", { key: "Escape" });
    if (action === "race") racing = true;
    if (action === "repeat") { emit("click", { target: door }); second = door.onclick(); }
    release(action !== "failed");
    await Promise.all([first, second]);
    assert.equal(opened.length, ["none", "repeat"].includes(action) ? 1 : 0, action);
    assert.ok([...listeners.values()].every((set) => set.size === 0), "temporary navigation listeners are released: " + action);
  }
});

// #8338 row 8 — the control-polygon length. sync() at eval runs before the
// lazy editor bundle, so this boot (no TrackShape) must still measure a stored
// loop. With the bundle loaded, the same perimeter is TrackShape.polyLen.
test("control-polygon length is the closed loop while TrackShape is still lazy (#8338 row 8)", () => {
  const { C, ctx } = boot();
  assert.equal(typeof ctx.TrackShape, "undefined", "registry eval: the editor bundle has not loaded");
  const it = C.sanitize(design());
  let L = 0;
  for (let i = 0; i < it.pts.length; i++) {
    const a = it.pts[i], b = it.pts[(i + 1) % it.pts.length];
    L += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  assert.equal(it.lengthM, Math.round(L), "an unclaimed lengthM is the closed control polygon");
});

test("control-polygon length matches TrackShape.polyLen once the editor bundle is loaded (#8338 row 8)", () => {
  const { C, S } = bootEditor();
  const it = C.sanitize(design());
  assert.equal(it.lengthM, Math.round(S.polyLen(it.pts, true)));
});

test("CustomTracks.q is the one 0.25 m lattice, exported beside LIMITS (#8338 row 5)", () => {
  const { C } = boot();
  const keys = Object.keys(C);
  assert.equal(keys[keys.indexOf("LIMITS") + 1], "q");
  for (const v of [0, 0.1, 0.125, 0.13, -0.13, 1.2, 7.9, -10000.2]) assert.equal(C.q(v), Math.round(v * 4) / 4);
});

test("sanitize caps node-height grade: a 0/60 m zigzag on 8 m chords cannot reach the engine as a wall (#12607 A1)", () => {
  const { C } = boot();
  // 200 nodes on a circle with ~8.3 m chords (lattice rounding keeps every chord ≥ the 8 m spacing).
  const q = (v) => Math.round(v * 4) / 4, R = 265, pts = [];
  for (let i = 0; i < 200; i++) { const t = (i / 200) * Math.PI * 2; pts.push([q(R * Math.cos(t)), q(R * Math.sin(t))]); }
  const heights = pts.map((_, i) => (i % 2 ? 60 : 0));
  const it = C.sanitize(design({ pts, heights }));
  assert.ok(it, "the loop itself is legal");
  let worst = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = it.pts[i], b = it.pts[(i + 1) % pts.length];
    worst = Math.max(worst, Math.abs(it.heights[(i + 1) % pts.length] - it.heights[i]) / Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  assert.ok(worst <= C.LIMITS.gradeMax, "steepest chord " + worst + " is under the cap");
  // Idempotent: the capped record sanitizes to the same heights and id (share code round trip).
  const again = C.sanitize(plain(it));
  assert.deepEqual(plain(again.heights), plain(it.heights));
  assert.equal(again.id, it.id);
  // A loose draft / validator preview keeps the authored wall, so the CHECKS list can show it red.
  assert.deepEqual(plain(C.sanitize(design({ pts, heights }), { loose: true }).heights), heights);
  // Capped or not, authored node heights still drop stacked cosine elevations.
  const mixed = C.sanitize(design({ pts, heights, elevations: [{ s: 0.5, halfM: 400, rise: 10 }] }));
  assert.equal(mixed.elevations, null);
});

test("a sharp but validator-legal step (6 m on one 8 m chord, 15 % over 40 m) is kept as authored (#12607 A1)", () => {
  const { C } = boot();
  const q = (v) => Math.round(v * 4) / 4, R = 265, pts = [];
  for (let i = 0; i < 200; i++) { const t = (i / 200) * Math.PI * 2; pts.push([q(R * Math.cos(t)), q(R * Math.sin(t))]); }
  const heights = pts.map((_, i) => (i >= 50 && i < 150 ? 2.5 : 0));   // 2.5 m on ~8.3 m: ~30 %
  const it = C.sanitize(design({ pts, heights }));
  assert.deepEqual(plain(it.heights), heights);
});

test("a legal designed hill keeps its heights and its content id under the grade cap (#12607 A1)", () => {
  const { C } = boot();
  const q = (v) => Math.round(v * 4) / 4, pts = ellipse();
  const heights = pts.map((_, i) => q(12 * Math.sin((i / pts.length) * Math.PI * 2)));
  const it = C.sanitize(design({ heights }));
  assert.deepEqual(plain(it.heights), heights);
  assert.equal(it.id, "custom-c7b75e96", "pinned from the tree before the cap (af341bf9)");
});

test("sanitize refuses non-number points: [null, null] and [\"\", \"1\"] are not the origin (#12607 A2)", () => {
  const { C } = boot();
  for (const bad of [[null, null], ["", "1"], ["5", "5"], [true, 0]]) {
    const pts = ellipse(); pts[3] = bad;
    assert.equal(C.sanitize(design({ pts })), null, JSON.stringify(bad));
  }
  assert.ok(C.sanitize(design()), "a numeric design still sanitizes");
});
