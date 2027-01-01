// The garage turntable's framing hull is cached across colour-only rebuilds
// (js/garage/setup-camera.js getSetupPreviewMesh). That cache is only correct
// while its SP_HULL_GEOM_FIELDS list names EVERY livery field whose presence
// can move a vertex — so this test does not pin the list, it re-derives it
// from the real Car3D.build and compares.
//
// Why it matters: livePreviewDraft busts _spMeshKey on every distinct colour
// value, and an <input type=color> emits those continuously while dragged. The
// hull is a monotone-chain convex hull over ~19k positions (~16 ms), so before
// the cache the turntable paid it once per frame of a drag to arrive at the same
// silhouette. If a future edit gates geometry on, say, `wing`, the cache would
// hand back a stale silhouette and the car would re-centre wrong — this goes red
// first.
//
// Pure Node: tools/car/parts-sweep.mjs's loadParts runs car3d.js in a VM with no
// browser, so this belongs in `npm run test:tooling`, not the Playwright projects.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import vm from "node:vm";
import { loadParts } from "../../tools/car/parts-sweep.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { ROOT } from "../helpers/root.mjs";


// Every optional livery colour the editor exposes (js/career/custom-team.js CZ_LIV_FIELDS)...
const OPTIONAL = ["stripe", "noseStripe", "accent", "nose", "pod", "wing",
                  "fin", "finArt", "logo", "logo2", "logo3", "halo"];
// ...plus the one non-colour field that shapes the body. Two values so the
// "value change never moves a vertex" premise can be tested for it as well —
// which it deliberately FAILS: a different outline IS a different hull, and
// the field earns its place in SP_HULL_GEOM_FIELDS by presence, like the strips.
const ENUM_GEOM = { finShape: ["swept", "stub"], coverVents: ["gills", "spine"], spineHeight: ["raised", "high"], spineSide: ["number", "logo"], spineLogo: ["logo", "wrap"], bodyStyle: ["needle", "brick"],
  aeroShape: ["style_aero_rift", "style_aero_keel"], floorShape: ["style_floor_tray", "style_floor_ddiff"] };
// ...and the enum that is a COLOUR: the T-cam housing. It must behave like a
// hue — two values, byte-identical positions — or the hull would need it.
const ENUM_PAINT = { tcam: ["black", "yellow"] };

function declaredGeomFields() {
  const src = readFileSync(path.join(ROOT, "js/garage/setup-camera.js"), "utf8");
  const m = /const SP_HULL_GEOM_FIELDS = \[([^\]]*)\]/.exec(src);
  assert.ok(m, "SP_HULL_GEOM_FIELDS not found — getSetupPreviewMesh moved");
  return m[1].split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
}

const M = loadParts();
for (const [key, category] of Object.entries(M.Car3D.PART_STYLE_FIELDS)) {
  ENUM_GEOM[key] = M.Parts.CATALOG.find(c => c.id === category).options.filter(o => o.tag === "STYLE").map(o => o.id);
}
const team = M.Teams.LIST[0];
// Parts.DEFAULTS, the export (there is no Parts.defaults(): the old ternary
// always fell back to {} and the hull was derived on no parts at all).
assert.ok(M.Parts.DEFAULTS && M.Parts.DEFAULTS.aero, "Parts.DEFAULTS is the default build");
const parts = M.Parts.getVisualTiers(M.Parts.DEFAULTS, team);
const BASE = { c1: [0.9, 0.1, 0.1], c2: [1, 1, 1], finish: null };
for (const k of OPTIONAL) BASE[k] = null;

const build = (liv) => M.Car3D.build(liv.c1, liv.c2, {
  livery: liv, teamId: team.id, num: 1, parts,
});
const samePos = (a, b) =>
  a.pos.length === b.pos.length && a.pos.every((v, i) => v === b.pos[i]);
const withField = (k, v) => Object.assign({}, BASE, { [k]: v });
// A field's "on" value: a colour for the paint slots, the first enum for finShape.
const onValue = (k) => ENUM_GEOM[k] ? ENUM_GEOM[k][0] : [0.3, 0.4, 0.5];

test("a HUE change never moves a vertex — only presence can", () => {
  const base = build(BASE);
  const hue = build(Object.assign({}, BASE, { c1: [0.1, 0.2, 0.9], c2: [0.2, 0.9, 0.2] }));
  assert.ok(samePos(base, hue),
    "c1/c2 hue moved geometry — the hull cache's whole premise is gone, not just its field list");
  for (const k of OPTIONAL) {
    const on = build(withField(k, [0.3, 0.4, 0.5]));
    const on2 = build(withField(k, [0.9, 0.1, 0.2]));
    assert.ok(samePos(on, on2), `a hue change of \`${k}\` moved geometry`);
  }
  for (const [k, vals] of Object.entries(ENUM_PAINT)) {
    assert.ok(samePos(base, build(withField(k, vals[0]))) && samePos(base, build(withField(k, vals[1]))),
      `\`${k}\` is a colour pick and must not move a vertex`);
  }
});

test("SP_HULL_GEOM_FIELDS names exactly the fields whose PRESENCE moves a vertex", () => {
  const base = build(BASE);
  const fields = OPTIONAL.concat(Object.keys(ENUM_GEOM));
  const measured = fields.filter((k) => {
    // WRAP moves the flank trim only with a side mark: exercise the supported
    // interaction instead of concluding that an inactive knob is paint-only.
    const liv = k === "spineLogo" ? { ...BASE, spineSide: "logo", spineLogo: "logo" } : BASE;
    const reference = k === "spineLogo" ? build(liv) : base;
    return ENUM_GEOM[k] ? ENUM_GEOM[k].some(v => !samePos(reference, build({ ...liv, [k]: v })))
      : !samePos(reference, build(withField(k, onValue(k))));
  });
  const declared = declaredGeomFields();
  assert.deepEqual(measured.slice().sort(), declared.slice().sort(),
    `js/garage/setup-camera.js SP_HULL_GEOM_FIELDS is [${declared}] but Car3D.build moves geometry for ` +
    `[${measured}]. A field that is MISSING makes the garage turntable re-centre against a ` +
    `stale silhouette; an extra one only costs a needless hull rebuild.`);
});

// ── the auto-fit must not orbit the camera out of the bay ────────────────────
//
// The turntable self-frames by BACKING OFF: spFitD = SP_FIT_HALF_W / (tan18 *
// aspect * (1 - panelFrac)). That diverges as the visible region narrows, and
// the only thing that ever bounded it was SP_DIST_MAX (15) — the MANUAL zoom
// ceiling. js/garage/scene.js says a camera at 15 m "is outside the bay on
// at least one axis nearly always", and that is what the owner reported as "the
// camera is further back and appears to rotate around the outside of the room
// till I zoom thru that wall".
//
// MEASURED in a real browser at the panel widths the sheet actually takes
// (artifacts/garage-900x820-broken.png vs -fixed.png):
//
//   viewport    aspect  panelFrac   before   after (3.15 half-W)  hair (3.10)
//   1440x900     1.60     0.29       9.08     8.54              8.40
//   1280x800     1.60     0.33       9.62     9.05              8.89
//    844x390     2.16     0.498      9.49     8.95              8.79
//    900x820     1.10     0.467     15.00    11.00   was pinned on the clamp
//    390x844     0.46     0          15.00    11.00   was pinned on the clamp
//
// Only the pinned cases move: the cap cannot touch a viewport that was already
// framing correctly, which is the property that makes it safe.
test("the garage auto-fit is capped below the manual zoom ceiling", () => {
  // Run setup-camera.js's own fit and clamp statements (not a regex over their
  // text) over the measured viewports in the table above.
  const src = readFileSync(new URL("../../js/garage/setup-camera.js", import.meta.url), "utf8");
  const stmt = (head) => {
    const at = src.indexOf(head);
    assert.ok(at >= 0, `${head} moved; check this test, not the code`);
    return src.slice(at, src.indexOf(";", at) + 1);
  };
  const consts = [stmt("const SP_FIT_HALF_W ="), stmt("const SP_FIT_DIST_MAX ="), stmt("const SP_EL_MIN =")].join("\n");
  const fitSrc = stmt("const spFitD =");
  const ctx = vm.createContext({ Math, clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) });
  const { k, fit } = vm.runInContext(consts + "\n({ k: { SP_FIT_DIST_MAX, SP_DIST_MAX, SP_DIST_MIN }, " +
    "fit: function (gfx, panelFrac) { " + fnSource(src, "function viewAspect()") + " " + fitSrc + " return spFitD; } })", ctx);
  assert.ok(k.SP_FIT_DIST_MAX < k.SP_DIST_MAX,
    `the AUTO fit ceiling (${k.SP_FIT_DIST_MAX}) must sit below the MANUAL zoom ceiling (${k.SP_DIST_MAX})`);
  const auto = (aspect, pf, stored = 8.5) => {
    const d = fit({ aspect }, pf);
    return { fit: d, dist: ctx.clamp(Math.max(stored, d), k.SP_DIST_MIN, k.SP_DIST_MAX) };
  };
  // The viewports that framed correctly keep their fit (table: 3.10 half-W column).
  for (const [vp, aspect, pf, want] of [["1440x900", 1.60, 0.29, 8.40], ["1280x800", 1.60, 0.33, 8.89], ["844x390", 2.16, 0.498, 8.79]])
    assert.ok(Math.abs(auto(aspect, pf).fit - want) < 0.02, `${vp}: fit ${auto(aspect, pf).fit.toFixed(2)} vs measured ${want}`);
  // The ones that pinned on the 15 m manual clamp now stop at the auto cap.
  for (const [vp, aspect, pf] of [["900x820", 1.10, 0.467], ["390x844", 0.46, 0]]) {
    const r = auto(aspect, pf);
    assert.equal(r.fit, k.SP_FIT_DIST_MAX, `${vp}: the diverging fit is capped`);
    assert.ok(r.dist <= k.SP_FIT_DIST_MAX, `${vp}: the camera stays inside the bay (${r.dist})`);
  }
  // A full-width panel (the fit's divergence) can only pull the camera IN.
  assert.equal(fit({ aspect: 1.6 }, 0.999), k.SP_FIT_DIST_MAX);
});

// The framing the camera USED, not the one the zoom stored. Without this the
// defect above is unobservable: garageCam() reported setupPreviewDist (8.5)
// while the camera sat at the 15 m clamp, so no hook and no test could see it.
test("__apex.garageCam reports the effective distance, not just the stored zoom", () => {
  const apex = readFileSync(new URL("../../js/agent/apex-cam.js", import.meta.url), "utf8");
  // Bound the slice at the NEXT hook rather than by a character budget: this
  // block carries its own explanation, so a fixed window silently ran past the
  // end of it (or, with a shorter one, stopped before the fields).
  const at = apex.indexOf("garageCam:");
  assert.ok(at > 0, "garageCam moved; check this test, not the code");
  const nextHook = apex.indexOf("garageAero", at);
  const block = [apex.slice(at, nextHook > at ? nextHook : at + 1400)];
  for (const field of ["effDist", "fitD", "panelFrac"]) {
    assert.match(block[0], new RegExp(`\\b${field}\\b`),
      `garageCam must expose ${field} — the auto path is the one that can misframe`);
  }
  // fitD is the fit BEFORE the clamp, so a test can see the fit diverge rather
  // than only its clamped symptom. It must not be the same source as effDist.
  const game = readFileSync(new URL("../../js/garage/setup-camera.js", import.meta.url), "utf8");
  assert.match(game, /_spEffDist = spDist; _spEffFit = homeFit \? homeFit\.dist : spFitD;/,
    "the effective distance and the raw fit must be published from the render path");
});

// A livery PICK reuses the hull when the new livery gates the same geometry (B·H32, 2026-10-21):
// partsVisualKey ends "|L:<livery id>", and keyed on that every first visit to a livery re-ran
// framingHull over ~19k points (~260 ms of a phone-throttled pick at CPU x4).
test("the hull key ignores the livery id and keeps every input that can move a vertex", () => {
  const ctx = vm.createContext({ PhysicsConsts: { X_OPEN_RATE: 1, X_CLOSE_RATE: 1 } });
  vm.runInContext(readFileSync(path.join(ROOT, "js/garage/setup-camera.js"), "utf8"), ctx, { filename: absSrc("js/garage/setup-camera.js") });
  const { hullKeyOf } = vm.runInContext("SetupCamera", ctx);
  assert.equal(typeof hullKeyOf, "function", "SetupCamera.hullKeyOf is the hull's cache key");
  const parts = "aero_a|floor_b|engine_c";
  const red = { c1: [1, 0, 0], stripe: [1, 1, 1] }, blue = { c1: [0, 0, 1], stripe: [0, 1, 0] };
  const k = (teamId, liveryId, seat, liv) => hullKeyOf(teamId, parts + "|L:" + liveryId, seat, liv);
  assert.equal(k("ferrari", "rb_matte", "16", red), k("ferrari", "rb_holo", "16", blue), "two liveries, same geometry: one hull");
  assert.equal(k("ferrari", "a|L:b:c", "16", red), k("ferrari", "x", "16", red), "an imported id holding the separator is still dropped");
  assert.notEqual(k("ferrari", "x", "16", red), k("mclaren", "x", "16", red), "team");
  assert.notEqual(k("ferrari", "x", "16", red), k("ferrari", "x", "55", red), "seat");
  assert.notEqual(hullKeyOf("ferrari", "aero_a|L:x", "16", red), hullKeyOf("ferrari", "aero_b|L:x", "16", red), "parts");
  assert.notEqual(k("ferrari", "x", "16", red), k("ferrari", "x", "16", { c1: [1, 0, 0] }), "a geometry-gating field");
  assert.notEqual(k("ferrari", "x", "16", { finShape: "swept" }), k("ferrari", "x", "16", { finShape: "stub" }), "an enum outline");
  const src = readFileSync(path.join(ROOT, "js/garage/setup-camera.js"), "utf8");
  assert.match(src, /const hullKey = hullKeyOf\(/, "getSetupPreviewMesh keys the hull through hullKeyOf");
});

// previewKey runs 2x per Home frame; its partsVisualKey resolves the whole setup.
// Executes the real previewKey/spMeshBust with a counting resolver (perf hunt 9).
test("previewKey resolves the setup once across unchanged frames; a store write or a bust recomputes", () => {
  const source = readFileSync(path.join(ROOT, "js/garage/setup-camera.js"), "utf8");
  const team = { id: "haas", engine: "ferrari", drivers: [{ num: 20, code: "MAG" }] };
  let resolves = 0, parts = { aero: "medium", engine: "stock" };
  const store = { rev: 1 };
  const G = { teamIdx: 0, driverIdx: 0, livDraftOverride: null, getLiveryId: () => "default" };
  const Parts = { legalityKey: () => "" };
  const partsVisualKey = (id) => { resolves++; return Object.values(parts).join("|") + "|L:" + G.getLiveryId(id); };
  const make = new Function("Teams", "G", "garageSeat", "seatTag", "partsVisualKey", "Parts", "GameStore", "Career", "getTeamParts", "GarageScene", "performance", "deps",
    "let _spMeshKey = '', _flapBustAt = 0, departureWheels = null; const _pk = { now: [], was: [], val: null };\n"
    + fnSource(source, "function previewKey()") + "\n" + fnSource(source, "function spMeshBust()") + "\nreturn { previewKey, spMeshBust };");
  const cam = make({ LIST: [team] }, G, () => team.drivers[0], (t, seat) => String(seat && seat.num), partsVisualKey, Parts,
    { store }, { inCareer: () => false, data: () => null }, () => parts, { dropPreviewMeshes() {} }, { now: () => 0 }, { classOn: () => true });
  let key = "";
  for (let i = 0; i < 60; i++) key = cam.previewKey();
  assert.ok(resolves <= 1, `60 frames resolved the setup ${resolves} times`);
  assert.equal(key, "haas:medium|stock|L:default:20");
  store.rev++;   // a GameStore write (store.set) bumps the revision
  cam.previewKey();
  assert.equal(resolves, 2, "a store write recomputes");
  let reads = 0;
  const counted = make({ LIST: [team] }, G, () => team.drivers[0], (t, seat) => String(seat && seat.num), partsVisualKey, Parts,
    { store }, { inCareer: () => false, data: () => null }, () => { reads++; return parts; }, { dropPreviewMeshes() {} }, { now: () => 0 }, { classOn: () => true });
  for (let i = 0; i < 60; i++) counted.previewKey();
  assert.equal(reads, 0, "held frames never re-read the team parts (getTeamParts returns a fresh spread)");
  parts = { ...parts, aero: "high" };
  store.rev++;   // every parts write is a store.set (or a new career c.fitted + save): the stamp misses
  assert.equal(cam.previewKey(), "haas:high|stock|L:default:20", "a parts write recomputes");
  const n = resolves;
  cam.spMeshBust(); cam.previewKey();
  assert.equal(resolves, n + 1, "spMeshBust clears the memo");
});
