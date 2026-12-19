// BODY styles (livery `bodyStyle`, Car3D.BODY_STYLES / bodyStyleKey): a livery
// can put a concept chassis (or, when ALLOW_TEAM_BODY_SWAP, another team's) on
// any car. Pins that every picker body builds and moves nose/cover/pod anchors,
// that an unknown or "team" value falls back to the team's own, that decal
// anchors key on the SAME body the mesh is built from, that team ids still
// resolve when the picker hides them, that no concept body lowers
// CarBodyGeom's NOSE_DROOP_FLOOR — the flap solver's floor is derived over every
// style, so a deeper droop would move every car's wing — and (#3111) that every
// body is a valid chassis on every engine: pods not inside out, nose joined to
// the tub and clear of the wing, cover under the roll hoop, mirrors unburied.
//
// Run: node --test tests/unit/body-styles.test.mjs   (npm run test:tooling-fast; ~5 s, no browser)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { loadParts } from "../../tools/car/parts-sweep.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { auditMesh } from "../../tools/car/car-fit-audit.mjs";

const M = loadParts();
const R = loadParts({ shade: true });
const sculptIds = ["auralis", "cevora", "vantrel", "orynth"];
const { Car3D, Parts, Teams } = M;
const Liveries = (() => { const ctx = { console, Math, Object, Array, JSON, Number, String, Boolean, Map, Set };
  vm.createContext(ctx); vm.runInContext(fs.readFileSync("js/car/liveries.js", "utf8"), ctx, { filename: absSrc("js/car/liveries.js") });
  return vm.runInContext("Liveries", ctx); })();
const team = Teams.LIST.find((t) => t.id === "ferrari");
const tiers = Parts.getVisualTiers(Parts.getFactorySetup(team), team);
const build = (bodyStyle) => Car3D.buildComplete(team.color, team.color2,
  { livery: { c1: team.color, c2: team.color2, bodyStyle }, teamId: team.id, num: 16, parts: tiers });

test("bodyStyleKey: a known body wins, anything else is the team's own", () => {
  assert.equal(Car3D.bodyStyleKey("ferrari", "needle"), "needle");
  assert.equal(Car3D.bodyStyleKey("ferrari", "mclaren"), "mclaren");
  for (const v of [undefined, null, "", "team", "nope"]) assert.equal(Car3D.bodyStyleKey("ferrari", v), "ferrari", String(v));
  // Picker list is concepts only while ALLOW_TEAM_BODY_SWAP is off; team keys
  // still resolve above for saved liveries.
  assert.equal(Car3D.ALLOW_TEAM_BODY_SWAP, false);
  assert.deepEqual([...Car3D.BODY_STYLE_IDS].sort(), [...Object.keys(Car3D.BODY_STYLES)].sort());
  for (const id of Object.keys(Car3D.TEAM_STYLE)) assert.ok(!Car3D.BODY_STYLE_IDS.includes(id), id);
});

// Two lanes once both named their nose flag `noseCurve` (a boolean and a pow
// exponent), so each lane's paths fired on the other's bodies. Pin the types.
test("nose shape flags keep one type each across every body", () => {
  for (const [id, s] of Object.entries({ ...Car3D.TEAM_STYLE, ...Car3D.BODY_STYLES })) {
    assert.ok(s.noseSculpt === undefined || typeof s.noseSculpt === "boolean", `${id}: noseSculpt is a boolean`);
    assert.ok(s.noseCurve === undefined || (typeof s.noseCurve === "number" && s.noseCurve > 0),
      `${id}: noseCurve is a positive exponent`);
    assert.ok(!(s.noseSculpt && s.noseCurve), `${id}: one curved-nose recipe, not both`);
  }
});

test("every body builds a finite car whose hull differs from the team's own", () => {
  const base = build(undefined);
  const baseNose = Car3D.bodyAnchors(tiers, Car3D.bodyStyleKey(team.id, undefined)).noseAt(2.2);
  const baseCover = Car3D.bodyAnchors(tiers, Car3D.bodyStyleKey(team.id, undefined)).coverAt(-0.55);
  const basePod = Car3D.bodyAnchors(tiers, Car3D.bodyStyleKey(team.id, undefined)).podAt(0.22);
  for (const id of Car3D.BODY_STYLE_IDS) {
    if (id === team.id) continue;
    const d = build(id);
    assert.ok(d.pos.every(Number.isFinite), `${id}: non-finite vertex`);
    let moved = d.pos.length !== base.pos.length ? Infinity : 0;
    for (let i = 0; moved !== Infinity && i < d.pos.length; i++) moved = Math.max(moved, Math.abs(d.pos[i] - base.pos[i]));
    assert.ok(moved >= 0.05, `${id}: hull moved only ${(moved * 1000).toFixed(1)} mm (want ≥50 mm silhouette)`);
    // Global AABB often stays put (front wing / halo pin zmax/ymax). The outline
    // that a player reads is nose / cover / pod anchors — those must move.
    const a = Car3D.bodyAnchors(tiers, Car3D.bodyStyleKey(team.id, id));
    const nose = a.noseAt(2.2), cover = a.coverAt(-0.55), pod = a.podAt(0.22);
    const outline = Math.max(
      Math.abs(nose.top - baseNose.top), Math.abs(nose.side - baseNose.side),
      Math.abs(cover.top - baseCover.top), Math.abs((pod.x || pod.outer) - (basePod.x || basePod.outer)),
      Math.abs((pod.top || pod.outerTop) - (basePod.top || basePod.outerTop)));
    assert.ok(outline >= 0.04, `${id}: nose/cover/pod outline only ${(outline * 1000).toFixed(0)} mm`);
  }
  // Saved team-body liveries still resolve and build even with the picker gated.
  const rb = build("redbull");
  assert.ok(rb.pos.every(Number.isFinite), "redbull body: non-finite");
  assert.equal(Car3D.bodyStyleKey(team.id, "redbull"), "redbull");
});

test("decal anchors follow the body the mesh is built from", () => {
  const own = Car3D.bodyAnchors(tiers, Car3D.bodyStyleKey(team.id, undefined));
  for (const id of Object.keys(Car3D.BODY_STYLES)) {
    const a = Car3D.bodyAnchors(tiers, Car3D.bodyStyleKey(team.id, id));
    assert.notEqual(a.key, own.key, `${id}: anchors key on the team, not the body`);
    assert.notDeepEqual(a.noseAt(2.1), own.noseAt(2.1), `${id}: nose anchor did not move`);
  }
});

test("no concept body lowers the flap solver's nose-droop floor", () => {
  // NOSE_DROOP_FLOOR is derived over every style's noseDroop; concept bodies
  // stay at or above the team worst so it (and every car's wing) is unchanged.
  const worst = (styles) => Math.min(0, ...styles.map((st) => st.noseDroop || 0));
  const teams = Object.values(Car3D.TEAM_STYLE);
  assert.ok(worst(Object.values(Car3D.BODY_STYLES)) >= worst(teams));
});

// ── #3111: every body is a valid chassis on EVERY engine ─────────────────────
// The style offsets are raw metres, so a body tuned on the Ferrari pod (1.06)
// turned inside out on the narrow Honda/Audi/Aston pods. One matrix: every
// style (team + concept) x every team's factory setup AND every catalog engine,
// square and rounded (CarShade) anchors.
const ENGINES = [
  ...Teams.LIST.map((t) => ({ id: "factory:" + t.id, T: Parts.getVisualTiers(Parts.getFactorySetup(t), t) })),
  ...Parts.CATALOG.find((c) => c.id === "engine").options.filter((o) => o.visual)
    .map((o) => ({ id: o.id, T: { engine: o.visualTier, _visual: { engine: o.visual } } })),
];
const BODIES = Object.keys(Car3D.BODY_STYLES), TEAMS = Object.keys(Car3D.TEAM_STYLE);
const Shaded = loadParts({ shade: true }).Car3D;   // round anchors need CarShade (a second realm)
const each = (styles, fn) => { for (const st of styles) for (const e of ENGINES) for (const round of [false, true])
  fn(st, e, (round ? Shaded : Car3D).bodyAnchors(e.T, st, undefined, round), round); };

test("every body x engine: pod top above bottom, outer edge outboard, undercut in the team envelope", () => {
  const bad = [];
  each([...TEAMS, ...BODIES], (st, e, a, round) => {
    for (const p of a.podStations) {
      const at = `${st}/${e.id}${round ? "/round" : ""} z${p.z}`;
      // Floors: the thinnest grid section at the tail (2 cm wide, ~3 cm tall
      // after the rounded downwash ramp) — no body may go under a team car.
      if (!(p.outer - p.inner >= 0.0195)) bad.push(`${at} width ${(p.outer - p.inner).toFixed(3)}`);
      if (!(p.innerTop - p.innerBottom >= 0.08)) bad.push(`${at} inner height ${(p.innerTop - p.innerBottom).toFixed(3)}`);
      if (!(p.outerTop - p.outerBottom >= (round ? 0.025 : 0.06))) bad.push(`${at} outer height ${(p.outerTop - p.outerBottom).toFixed(3)}`);
      if (!(p.outerBottom >= p.innerBottom - 0.0401)) bad.push(`${at} belly ${(p.outerBottom - p.innerBottom).toFixed(3)} under the inboard edge`);
      // 0.12: the quali-engine grid car's tail belly (z -0.62), the lowest shipped.
      if (!(Math.min(p.innerBottom, p.outerBottom) >= 0.12)) bad.push(`${at} belly under the floor rail`);
    }
  });
  assert.deepEqual(bad.slice(0, 12), [], `${bad.length} invalid pod stations`);
});

test("the pod clamp never binds on a grid car (team stations clear every floor)", () => {
  // Mirror of POD_MIN_W / POD_MIN_H / POD_TOP_MAX in car-body-geom.js
  // clampPodStation: every TEAM_STYLE x engine station must clear them, so the
  // clamp leaves the shipped grid bit-identical and moves only concept bodies.
  const MIN_W = { "0.62": 0.10, "0.5": 0.10, "0.22": 0.12, "-0.38": 0.10, "-0.62": 0.06, "-1.05": 0.04, "-1.48": 0.02 };
  const MIN_H = { "0.62": 0.10, "0.5": 0.10, "0.22": 0.12, "-0.38": 0.12, "-0.62": 0.12, "-1.05": 0.10, "-1.48": 0.08 };
  const bad = [];
  each([undefined, ...TEAMS], (st, e, a, round) => {
    if (round) return;   // the clamp runs before the rounded downwash ramp
    for (const p of a.podStations) {
      const k = String(p.z), at = `${st || "default"}/${e.id} z${k}`;
      if (p.outer - p.inner < MIN_W[k]) bad.push(`${at} width`);
      if (p.innerTop - p.innerBottom < MIN_H[k] || p.outerTop - p.outerBottom < MIN_H[k]) bad.push(`${at} height`);
      if (Math.max(p.innerTop, p.outerTop) > 0.65) bad.push(`${at} top`);
      if (p.outerBottom < p.innerBottom - 0.04 - 1e-9 || p.outerBottom < Math.min(p.innerBottom, 0.13)) bad.push(`${at} belly`);
    }
  });
  assert.deepEqual(bad.slice(0, 12), [], `${bad.length} team stations the clamp would move`);
});

// The test above reads stations clampPodStation has already floored, so it holds whatever the clamp's tables say.
// Behaviour: build the same cars in a realm whose clamp is removed, and require every team x engine station to be
// bit-identical, so a floor raised above a grid car (POD_MIN_W 0.22: 0.12 -> 0.25 binds at 0.209) is red here.
test("the pod clamp is a no-op on every grid car: team stations equal the unclamped build", () => {
  const ctx = { console, Math, Object, Array, Float32Array, Uint16Array, Uint32Array, JSON, Number, String, Boolean, isFinite, isNaN, Map, Set, WeakMap };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/car/parts.js", "js/car/car-geometry.js", "js/car/car-wheels.js",
    "js/car/car-material-shade.js", "js/car/car-materials.js", "js/car/car-body-geom.js", "js/car/car3d.js"]) {
    let src = fs.readFileSync(f, "utf8");
    if (f === "js/car/car-body-geom.js") {
      // a moved call site leaves the clamp in, and the "no concept body moved" check below goes red
      src = src.replace(".map(podShaped(style && style.podShape)).map(clampPodStation);", ".map(podShaped(style && style.podShape));");
    }
    vm.runInContext(src, ctx, { filename: absSrc(f) });
  }
  const Raw = vm.runInContext("Car3D", ctx);
  const bad = [];
  for (const st of [undefined, ...TEAMS]) for (const e of ENGINES) {
    const want = JSON.stringify(Raw.bodyAnchors(e.T, st, undefined, false).podStations);
    if (JSON.stringify(Car3D.bodyAnchors(e.T, st, undefined, false).podStations) !== want) bad.push(`${st || "default"}/${e.id}`);
  }
  assert.deepEqual(bad.slice(0, 12), [], `${bad.length} grid cars the clamp moved`);
  // and the realm really lacks the clamp: a concept body it exists for differs
  assert.ok(BODIES.some((b) => JSON.stringify(Raw.bodyAnchors(ENGINES[0].T, b, undefined, false).podStations)
    !== JSON.stringify(Car3D.bodyAnchors(ENGINES[0].T, b, undefined, false).podStations)), "no concept body moved: the clamp was not removed");
});

test("every body x engine: the pod shoulder stays under the mirror housings", () => {
  const bad = [];
  for (const st of BODIES) {
    const housingBottom = Math.min(...Car3D.mirrorLightAnchors(st, 1).map((m) => m.y)) - 0.0375;
    for (const e of ENGINES) {
      const p = Car3D.bodyAnchors(e.T, st).podAt(0.24);
      const top = Math.max(p.top, p.innerTop);
      if (top > housingBottom - 0.01) bad.push(`${st}/${e.id} pod top ${top.toFixed(3)} vs housing ${housingBottom.toFixed(3)}`);
    }
  }
  assert.deepEqual(bad.slice(0, 12), [], `${bad.length} buried mirrors`);
});

test("every body: the nose meets the tub and clears the front-wing flap ceiling", () => {
  const root = Car3D.CHASSIS.nose[2], tub = Car3D.CHASSIS.monocoque[0];
  // The lowest TEAM nose underside over the NOSE_UNDER window (z 1.96-2.16):
  // the flap solver's ceiling is derived from the team noses, so a concept nose
  // must never hang under it.
  const zs = [1.96, 2.00, 2.05, 2.10, 2.16];
  const floor = zs.map((z) => Math.min(...[undefined, ...TEAMS].map((st) => Car3D.bodyAnchors(null, st).noseAt(z).bottom)));
  for (const st of BODIES) {
    const n = Car3D.bodyAnchors(null, st);
    const last = n.noseAt(-9);   // sampleStations clamps to the root station
    assert.ok(Math.abs(last.z - -9) < 1e-9 && Math.abs(n.noseAt(tub.z).bottom - (root.y - root.h / 2)) < 1e-9
      && Math.abs(n.noseAt(tub.z).top - (root.y + root.h / 2)) < 1e-9, `${st}: nose root is not the chassis root at z ${tub.z}`);
    assert.ok(n.noseAt(tub.z).side * 2 <= tub.w + 1e-9, `${st}: nose root wider than the tub`);
    zs.forEach((z, i) => assert.ok(n.noseAt(z).bottom >= floor[i] - 1e-9,
      `${st}: nose underside ${n.noseAt(z).bottom.toFixed(3)} under the team floor ${floor[i].toFixed(3)} at z ${z}`));
  }
});

test("every body x engine x spine: the engine cover stays under the roll hoop", () => {
  // The hoop crown is 0.968 at z -0.33 and 0.938 at -0.63 (car3d PRINCIPAL ROLL
  // STRUCTURE). A concept body's coverLift may not lift the cover past the team
  // car on the same engine and spine, and on a standard spine stays under 0.93.
  const bad = [];
  for (const sp of ["standard", "raised", "high", "dorsal"]) for (const e of ENGINES) {
    const team = Car3D.bodyAnchors(e.T, undefined, sp).coverAt(-0.55).top;
    for (const st of BODIES) {
      const top = Car3D.bodyAnchors(e.T, st, sp).coverAt(-0.55).top;
      if (top > Math.max(team, 0.92) + 1e-9) bad.push(`${st}/${e.id}/${sp} cover ${top.toFixed(3)} (team ${team.toFixed(3)})`);
    }
  }
  assert.deepEqual(bad.slice(0, 12), [], `${bad.length} covers through the hoop`);
});

test("bodyStyle is a published livery field and the garage's copy list carries it", () => {
  assert.ok(Liveries.FIELDS.includes("bodyStyle"));
  assert.match(fs.readFileSync("js/car/custom-liveries.js", "utf8"), /"bodyStyle"\]/);
  assert.match(fs.readFileSync("js/garage/setup-camera.js", "utf8"), /SP_HULL_GEOM_FIELDS = \[[^\]]*"bodyStyle"/);
});

// User reference: the four independent Blender studies have a broad, short,
// downturned cone and a continuous rounded spine. These checks read emitted
// triangles as well as attachment datums, so a recipe flag alone cannot pass.
const BLENDER_BODIES = ["caldra", "rovik", "senzo", "talven"];
const STUDY_BODIES = [...BLENDER_BODIES, "orvex", "nacrel"];
function skinSection(mesh, range, z) {
  const points = [];
  for (let i = 0; i < mesh.idx.length; i += 3) {
    const ids = mesh.idx.slice(i, i + 3);
    if (!ids.every(v => v >= range.from && v < range.to)) continue;
    const tri = ids.map(v => mesh.pos.slice(v * 3, v * 3 + 3));
    for (let e = 0; e < 3; e++) {
      const a = tri[e], b = tri[(e + 1) % 3];
      if ((z - a[2]) * (z - b[2]) > 0 || Math.abs(b[2] - a[2]) < 1e-9) continue;
      const f = (z - a[2]) / (b[2] - a[2]);
      points.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    }
  }
  assert.ok(points.length, `No emitted skin section at ${z}`);
  return [Math.max(...points.map(p => p[0])) - Math.min(...points.map(p => p[0])), Math.max(...points.map(p => p[1]))];
}
test("six studies have distinct emitted nose/pod/spine silhouettes with common paint", () => {
  for (const smooth of [false, true]) {
    const profiles = STUDY_BODIES.map(bodyStyle => {
      const m = Car3D.build(team.color, team.color2, { smooth, measure: true, noWheels: true, teamId: team.id, livery: { bodyStyle } });
      return [[m.noseSkin, [2.40, 2.20, 1.70]], [m.podSkin, [.22, -.38, -.62, -.90]], [m.coverSkin, [-.80, -1.30, -1.70]]]
        .flatMap(([range, zs]) => zs.flatMap(z => skinSection(m, range, z)));
    });
    for (let a = 0; a < profiles.length; a++) for (let b = a + 1; b < profiles.length; b++)
      assert.ok(Math.max(...profiles[a].map((n, i) => Math.abs(n - profiles[b][i]))) >= .08,
        `${STUDY_BODIES[a]}/${STUDY_BODIES[b]}/${smooth}: no 80 mm silhouette difference`);
  }
});
function verticalHits(mesh, range, x, z) {
  const hits = [], P = mesh.pos;
  for (let i = 0; i < mesh.idx.length; i += 3) {
    const ids = mesh.idx.slice(i, i + 3);
    if (!ids.every((v) => v >= range.from && v < range.to)) continue;
    const [a, b, c] = ids.map((v) => P.slice(v * 3, v * 3 + 3));
    const den = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (Math.abs(den) < 1e-12) continue;
    const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / den;
    const v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / den;
    if (u >= -1e-8 && v >= -1e-8 && u + v <= 1 + 1e-8)
      hits.push(u * a[1] + v * b[1] + (1 - u - v) * c[1]);
  }
  assert.ok(hits.length, `No skin at x${x},z${z}`);
  return hits;
}

test("Blender bodies emit short broad noses with a curved descending crown", () => {
  for (const bodyStyle of BLENDER_BODIES) {
    const m = Car3D.build(team.color, team.color2, { noWheels: true, measure: true, teamId: team.id, livery: { bodyStyle } });
    const chassis = m.parts.find((p) => p.name === "chassis");
    const points = Array.from({ length: chassis.to - chassis.from }, (_, i) => m.pos.slice((i + chassis.from) * 3, (i + chassis.from) * 3 + 3));
    const tipZ = Math.max(...points.map((p) => p[2]));
    assert.ok(tipZ >= 2.44 && tipZ <= 2.56 + 1e-9, `${bodyStyle}: long cone ${tipZ}`);
    const tipWidth = 2 * Math.max(...points.filter((p) => Math.abs(p[2] - tipZ) < 1e-8).map((p) => Math.abs(p[0])));
    assert.ok(tipWidth >= 0.25, `${bodyStyle}: needle tip ${tipWidth}`);
    const z0 = 1.12, z1 = tipZ - 0.02, zm = (z0 + z1) / 2;
    const top = (z) => Math.max(...verticalHits(m, chassis, 0, z));
    assert.ok(top(z0) > top(zm) && top(zm) > top(z1), `${bodyStyle}: crown does not descend`);
    assert.ok(top(zm) - (top(z0) + top(z1)) / 2 > 0.035, `${bodyStyle}: straight wedge instead of a curved crown`);
  }
});

test("Blender noses carry a broad painted shoulder over the front axle", () => {
  const paint = [0.72, 0.66, 0.54];
  for (const smooth of [false, true]) for (const bodyStyle of BLENDER_BODIES) {
    const options = { noWheels: true, measure: true, smooth, teamId: team.id, livery: { bodyStyle } };
    const plain = Car3D.build(team.color, team.color2, options);
    const m = Car3D.build(team.color, team.color2, { ...options, livery: { bodyStyle, nose: paint } });
    // Read the actual roof at both sides of a 320 mm shoulder, rather than
    // accepting a wide bottom edge or a cap at the very end of a thin cone.
    for (const x of [-0.16, 0.16])
      assert.ok(Math.max(...verticalHits(m, m.noseSkin, x, Car3D.AXLES.frontZ)) > 0.43,
        `${bodyStyle}/${smooth}: upper shoulder too narrow`);
    assert.deepEqual(m.pos, plain.pos, "nose colour must not add a straight overlay over the curved skin");
    for (let i = m.noseSkin.from; i < m.noseSkin.to; i++)
      assert.deepEqual(Array.from(m.col.slice(i * 3, i * 3 + 3)), paint, "nose paint must reach every skin station");
  }
});

test("study nose, pod and spine skins are closed, consistently wound and sampled by their anchors", () => {
  for (const round of [false, true]) {
    const X = round ? Shaded : Car3D;
    for (const bodyStyle of STUDY_BODIES) {
      const m = X.build(team.color, team.color2, { noWheels: true, measure: true, smooth: round, teamId: team.id, livery: { bodyStyle } });
      for (const [skin, range] of [["cover", m.coverSkin], ["nose", m.noseSkin], ["pod", m.podSkin]]) {
      assert.ok(range && range.to > range.from, `${bodyStyle}: no emitted ${skin} skin`);
      const edges = new Map(), zs = new Set(); let volume6 = 0, count = 0;
      const key = (p) => p.map((x) => Math.round(x * 1e8)).join(",");
      for (let i = 0; i < m.idx.length; i += 3) {
        const ids = m.idx.slice(i, i + 3);
        if (!ids.every((v) => v >= range.from && v < range.to)) continue;
        const [a, b, c] = ids.map((v) => m.pos.slice(v * 3, v * 3 + 3));
        const cross = [b[1]*c[2]-b[2]*c[1],b[2]*c[0]-b[0]*c[2],b[0]*c[1]-b[1]*c[0]];
        volume6 += a.reduce((n, v, j) => n + v * cross[j], 0); count++;
        const verts = [a, b, c];
        for (let j = 0; j < 3; j++) {
          zs.add(Math.round(verts[j][2] * 1e8));
          const u = key(verts[j]), v = key(verts[(j+1)%3]), k = [u,v].sort().join("|");
          const e = edges.get(k) || { count: 0, direction: 0 }; e.count++; e.direction += u < v ? 1 : -1; edges.set(k,e);
        }
      }
      if (skin === "pod") assert.ok(zs.size >= 9 && zs.size <= 10, `${bodyStyle}/${round}: pod stations or inlet throat missing`);
      else assert.equal(zs.size, 9, `${bodyStyle}/${round}: longitudinal curve missing`);
      if (skin === "cover") assert.equal(count, 284, `${bodyStyle}/${round}: unexpected cover cost`);
      else if (skin === "nose") assert.ok(count >= 68 && count <= 300, `${bodyStyle}/${round}: unexpected nose cost ${count}`);
      // Channel roof edges add 144 triangles to Caldra and 108 to Talven.
      else assert.ok(count <= (["caldra", "talven"].includes(bodyStyle) ? 480 : 400), `${bodyStyle}/${round}: unexpected pod cost ${count}`);
      assert.ok(volume6 > 0, `${bodyStyle}/${round}: inward skin`);
      assert.ok([...edges.values()].every((e) => e.count === 2 && e.direction === 0), `${bodyStyle}/${round}: open or inconsistent skin`);
      const anchors = X.bodyAnchors(null, bodyStyle, undefined, round);
      if (skin === "cover") for (const z of [...zs].sort((a,b) => b-a).filter((_,i) => i%2 === 1).map(z => z/1e8)) {
        const actual = Math.max(...verticalHits(m, range, 0, z));
        assert.ok(Math.abs(actual - anchors.coverAt(z).top) < 1e-8, `${bodyStyle}/${round}: roof datum detached`);
      }
      }
    }
  }
});

test("thin study pods keep the accent flash above the sponsor board", () => {
  const accent = [0.123,0.456,0.789];
  for (const bodyStyle of STUDY_BODIES) {
    const m = Car3D.build(team.color,team.color2,{noWheels:true,measure:true,livery:{bodyStyle,accent}});
    const sec = m.parts.find(p=>p.name==="livery"), a = Car3D.bodyAnchors(null,bodyStyle);
    let count = 0;
    for (let v=sec.from;v<sec.to;v++) {
      const i=v*3,[x,y,z]=m.pos.slice(i,i+3);
      if (Math.abs(x)<0.35 || z<-.026 || z>.426 || !accent.every((c,k)=>Math.abs(c-m.col[i+k])<1e-8)) continue;
      const p=a.podAt(z);count++;
      assert.ok(y>=p.bottom+(p.top-p.bottom)*.82,`${bodyStyle}: flash overlaps sponsor band`);
    }
    assert.ok(count>0,`${bodyStyle}: flash missing`);
  }
});

test("Blender noses retain seated wing mounts and suspension roots", () => {
  const t=Teams.LIST.find(t=>t.id==="mercedes"), parts=Parts.getVisualTiers(Parts.getFactorySetup(t),t);
  for (const bodyStyle of STUDY_BODIES) {
    const m=Car3D.buildComplete([.8,.1,.1],[.1,.2,.85],{teamId:t.id,num:44,parts,measure:true,livery:{bodyStyle}});
    const {rows}=auditMesh(m,["GAP","PENETRATION"]);
    assert.deepEqual(rows.filter(r=>r.fail && r.a==="frontWing" && ["chassis","aeroFlaps"].includes(r.b)),[],`${bodyStyle}: main wing attachment`);
    assert.deepEqual(rows.filter(r=>r.fail && r.check==="PENETRATION" && r.a==="suspension" && r.b==="chassis"),[],`${bodyStyle}: suspension roots buried in the nose`);
    if (bodyStyle === "senzo") assert.deepEqual(rows.filter(r=>r.fail && r.check==="PENETRATION" && r.a==="bodyDetail" && r.b==="sidepods"),[],"Senzo must not stack the supplier duct inside its triangular inlet");
  }
});

test("Caldra bathtub and Talven waterslide are recessed emitted roofs with different widths and depths", () => {
  for (const smooth of [false, true]) for (const [bodyStyle, minimumDepth, shoulderU] of [
    ["caldra", .035, .91], ["talven", .070, .78],
  ]) {
    const X = smooth ? Shaded : Car3D;
    const m = X.build(team.color, team.color2, { noWheels: true, measure: true, smooth, teamId: team.id, livery: { bodyStyle } });
    const p = X.bodyAnchors(null, bodyStyle, undefined, smooth).podAt(-.38);
    const roof = u => Math.max(...verticalHits(m, m.podSkin, p.inner + (p.x - p.inner) * u, -.38));
    const datum = u => p.innerTop + (p.top - p.innerTop) * u;
    assert.ok(datum(.50) - roof(.50) > minimumDepth, `${bodyStyle}/${smooth}: roof is flat instead of recessed`);
    assert.ok(roof(shoulderU) > roof(.50) + .015, `${bodyStyle}/${smooth}: outer roof shoulder lost`);
    if (bodyStyle === "caldra") assert.ok(datum(.75) - roof(.75) > .03, "Caldra needs a broad hollow");
    else assert.ok(datum(.30) - roof(.30) < .07, "Talven must keep its narrower channel");
  }
});

const expansionIds = ["hammerhead", "swan", "manta", "wasp", "scorpion", "blade"];

test("expanded bodies have independent, recognizable profile relationships", () => {
  const at = (id, spine) => Car3D.bodyAnchors(tiers, id, spine);
  for (const id of expansionIds) assert.ok(Car3D.BODY_STYLE_IDS.includes(id), id);
  const hammer = at("hammerhead"), tip = hammer.noseAt(2.26), neck = hammer.noseAt(1.7552);
  assert.ok(tip.side > neck.side * 1.5, "hammerhead shovel is wider than its neck");
  assert.ok(tip.top - tip.bottom < 0.05, "hammerhead shovel stays thin");
  assert.ok(at("swan").noseAt(2.78).bottom > 0.39, "swan bridge clears the low nose line");
  const manta = at("manta");
  assert.ok(manta.podAt(0.62).x > manta.podAt(-0.62).x * 2, "manta sweeps into a pinched waist");
  const wasp = at("wasp");
  assert.ok(wasp.podAt(-0.62).x > wasp.podAt(0.62).x * 1.5, "wasp swells aft of its inlet");
  assert.ok(wasp.podAt(-0.62).top > wasp.podAt(0.62).top + 0.10, "wasp has high aft shoulders");
  for (const spine of ["standard", "dorsal"]) {
    const scorpion = at("scorpion", spine);
    assert.ok(scorpion.coverAt(-2).top > scorpion.coverAt(-0.55).top + 0.04,
      `scorpion tail rises with ${spine} cover`);
  }
  const blade = at("blade").noseAt(2.0);
  assert.ok(blade.top - blade.bottom > blade.side * 3.5, "blade nose is tall and thin");
});

test("expanded profiles retain canonical station order, positive sections and bounded mesh streams", () => {
  const reference = JSON.stringify(Car3D.AXLES);
  const accountingBytes = (d) => [d.pos, d.nrm, d.col, d.mat, d.idx]
    .reduce((n, stream) => n + stream.length * 4, 0);
  const legacyIds = [undefined, "needle", "brick", "anteater", "arched", "wedge", "barge"];
  const budgetModes = [["flat", Car3D], ["rounded", R.Car3D]].map(([name, X]) => {
    const opts = (id) => ({ livery: { c1: team.color, c2: team.color2, bodyStyle: id },
      teamId: team.id, num: 16, parts: tiers });
    const body = (id) => X.build(team.color, team.color2, { ...opts(id), noWheels: true });
    const complete = (id) => X.buildComplete(team.color, team.color2, opts(id));
    const ceiling = { bodyTriangles: 0, bodyBytes: 0, completeTriangles: 0, completeBytes: 0 };
    for (const id of legacyIds) {
      const b = body(id), c = complete(id);
      ceiling.bodyTriangles = Math.max(ceiling.bodyTriangles, b.idx.length / 3);
      ceiling.bodyBytes = Math.max(ceiling.bodyBytes, accountingBytes(b));
      ceiling.completeTriangles = Math.max(ceiling.completeTriangles, c.idx.length / 3);
      ceiling.completeBytes = Math.max(ceiling.completeBytes, accountingBytes(c));
    }
    return { name, body, complete, ceiling };
  });
  for (const id of expansionIds) {
    const a = Car3D.bodyAnchors(tiers, id);
    assert.equal(a.podStations.length, 7, `${id}: reuses the seven pod rings`);
    for (let i = 0; i < a.podStations.length; i++) {
      const p = a.podStations[i];
      if (i) assert.ok(a.podStations[i - 1].z > p.z, `${id}: ordered pod stations`);
      assert.ok(p.outer > p.inner && p.outerTop > p.outerBottom && p.innerTop > p.innerBottom,
        `${id}: positive pod section at ${p.z}`);
    }
    // Both regular and rounded builders sample the same cover crown (sculpted or linear).
    const crowns = [false, true].map((round) => {
      const b = (round ? R.Car3D : Car3D).bodyAnchors(tiers, id, "dorsal", round);
      const f = b.coverAt(-0.55), r = b.coverAt(-2);
      assert.ok(f.top > f.bottom && r.top > r.bottom, `${id}: positive cover sections`);
      return [-0.55, -0.9, -1.275, -1.7, -2].map((z) => b.coverAt(z).top);
    });
    crowns[0].forEach((top, i) => assert.ok(Math.abs(top - crowns[1][i]) < 1e-12, `${id}: one cover crown in both builders`));
    // Flat near bodies retain the declared fixed budget. Rounded meshes must fit
    // the existing rounded maximum under identical parts, including complete cars.
    for (const { name, body, complete, ceiling } of budgetModes) {
      const d = body(id), c = complete(id), label = `${id}/${name}`;
      const bodyTriangles = name === "flat" ? 12000 : ceiling.bodyTriangles;
      const bodyBytes = name === "flat" ? 1.75 * 1024 * 1024
        : ceiling.bodyBytes;
      assert.ok(d.idx.length / 3 <= bodyTriangles, `${label}: exceeds ${bodyTriangles} body triangles`);
      assert.ok(accountingBytes(d) <= bodyBytes, `${label}: exceeds ${bodyBytes} body accounting bytes`);
      assert.ok(c.idx.length / 3 <= ceiling.completeTriangles, `${label}: exceeds existing complete triangle maximum`);
      assert.ok(accountingBytes(c) <= ceiling.completeBytes, `${label}: exceeds existing complete byte maximum`);
    }
    assert.equal(JSON.stringify(Car3D.AXLES), reference, `${id}: leaves physics datums alone`);
  }
});


test("expanded pod sections stay open across every team's available engine and extreme recipes", () => {
  const engineCat = Parts.CATALOG.find((c) => c.id === "engine");
  const extreme = [
    { podWidth: 0.72, shoulderHeight: 0.76, undercut: 1.38, coke: 1.38, tailWidth: 0.70, coverHeight: 0.78 },
    { podWidth: 1.28, shoulderHeight: 1.28, undercut: 0.72, coke: 0.72, tailWidth: 1.30, coverHeight: 1.28 },
  ];
  for (const t of Teams.LIST) {
    const factory = Parts.getFactorySetup(t);
    const cases = [["factory", Parts.getVisualTiers(factory, t)]];
    for (const e of engineCat.options.filter((o) => Parts.isOptionAvailable(o, t)))
      cases.push([e.id, Parts.getVisualTiers({ ...factory, engine: e.id }, t)]);
    for (let i = 0; i < extreme.length; i++) cases.push([`extreme-${i}`, {
      ...cases[0][1], _visual: { ...cases[0][1]._visual, engine: {
        in: 1, inlet: 1, outlet: 1, ...extreme[i],
      } },
    }]);
    for (const [engineId, parts] of cases) for (const id of expansionIds) for (const round of [false, true]) {
      const a = (round ? R.Car3D : Car3D).bodyAnchors(parts, id, "dorsal", round);
      const label = `${t.id}/${engineId}/${id}/${round ? "round" : "flat"}`;
      for (const p of a.podStations) {
        assert.ok(p.outer - p.inner >= 0.08 - 1e-12, `${label}: open span at ${p.z}`);
        assert.ok(p.outerTop > p.outerBottom && p.innerTop > p.innerBottom,
          `${label}: positive height at ${p.z}`);
      }
      const inlet = a.podAt(0.62);
      assert.ok(inlet.x - inlet.inner >= 0.08 - 1e-12, `${label}: positive inlet mouth`);
    }
  }
});


// Recover connected central supports from the emitted front-wing triangles.
// This deliberately observes mesh output rather than restating the mount recipe.
function emittedNoseSupports(mesh) {
  let from = 0;
  for (const p of mesh.parts) { if (p.name === "frontWing") break; from += p.vertices; }
  const count = mesh.parts.find((p) => p.name === "frontWing").vertices;
  const verts = new Map(), groups = [];
  const point = (i) => mesh.pos.slice(i * 3, i * 3 + 3);
  for (let i = from; i < from + count; i += 3) {
    const tri = [point(i), point(i + 1), point(i + 2)];
    if (!tri.every((p) => Math.abs(p[0]) < 0.20 && p[2] > 2 && p[2] < 2.75)
        || !tri.some((p) => p[1] > 0.18)) continue;
    const keys = tri.map((p) => p.join(","));
    let group = groups.find((g) => keys.some((k) => g.has(k)));
    if (!group) { group = new Set(); groups.push(group); }
    for (const other of groups.slice()) if (other !== group && keys.some((k) => other.has(k))) {
      for (const k of other) group.add(k); groups.splice(groups.indexOf(other), 1);
    }
    keys.forEach((k, j) => { group.add(k); verts.set(k, tri[j]); });
  }
  return groups.map((g) => [...g].map((k) => verts.get(k)))
    .filter((g) => Math.min(...g.map((p) => p[1])) < 0.12 && Math.max(...g.map((p) => p[1])) > 0.20);
}

function insideSection(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a[1] > point[1]) !== (b[1] > point[1])
        && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

test("expanded wing supports penetrate the nose while retaining their lower wing mounts", () => {
  for (const t of Teams.LIST.filter((t) => ["ferrari", "mercedes", "astonmartin"].includes(t.id))) {
    const parts = Parts.getVisualTiers(Parts.getFactorySetup(t), t);
    for (const id of expansionIds) for (const [name, X] of [["flat", M], ["rounded", R]]) {
      const mesh = X.Car3D.build(t.color, t.color2, { noWheels: true, measure: true,
        teamId: t.id, parts, livery: { c1: t.color, c2: t.color2, bodyStyle: id } });
      const label = `${t.id}/${id}/${name}`, supports = emittedNoseSupports(mesh);
      assert.equal(supports.length, 2, `${label}: both emitted supports were found`);
      const anchors = X.Car3D.bodyAnchors(parts, id, undefined, name === "rounded");
      for (const support of supports) {
        const side = support.reduce((n, p) => n + p[0], 0) < 0 ? -1 : 1;
        // The lower ring is the one on the main plane: shipped long arms root at
        // (0.09, 0.085, 2.54), curved-nose arms tuck inboard on the same chord.
        support.sort((a, b) => a[1] - b[1] || b[2] - a[2]);
        const half = support.length / 2;
        assert.equal(half, name === "rounded" ? 10 : 4, `${label}: unchanged ring topology`);
        const centre = (pts) => pts.reduce((p, q) => p.map((v, i) => v + q[i] / pts.length), [0, 0, 0]);
        const lower = centre(support.slice(0, half)), upper = centre(support.slice(half));
        assert.ok(Math.abs(lower[1] - 0.085) < 1e-9 && lower[2] >= 2.42 - 1e-9 && lower[2] <= 2.54 + 1e-9
          && lower[0] * side > 0 && Math.abs(lower[0]) <= 0.09 + 1e-9, `${label}: lower root on the main-plane chord`);
        const n = anchors.noseAt(upper[2]);
        const hull = name === "rounded" ? X.CarShade.ring({ z: upper[2], w: n.side * 2,
          h: n.top - n.bottom, y: (n.top + n.bottom) / 2, t: n.topSide / n.side })
          : [[-n.side, n.bottom], [n.side, n.bottom], [n.topSide, n.top], [-n.topSide, n.top]];
        assert.ok(insideSection(upper, hull), `${label}: emitted upper cap penetrates actual nose section`);
        assert.ok(support.slice(half).every((p) => p[2] <= Car3D.CHASSIS.nose[0].z + Car3D.BODY_STYLES[id].noseTipZ),
          `${label}: entire upper cap stays behind the nose tip`);
      }
    }
  }
});


const DETAIL_INK = [0.137, 0.419, 0.683];
function detailPoints(mesh, color, keep) {
  const points = [];
  for (let i = 0; i < mesh.pos.length; i += 3) if (color.every((v, j) => mesh.col[i + j] === v)) {
    const p = mesh.pos.slice(i, i + 3); if (keep(p)) points.push(p);
  }
  return points;
}

test("expanded cover stripes stay on the crown instead of bridging to the roll structure", () => {
  for (const id of expansionIds) for (const [name, X] of [["flat", M], ["rounded", R]]) {
    const mesh = X.Car3D.build(team.color, team.color2, { noWheels: true, teamId: team.id, parts: tiers,
      livery: { c1: team.color, c2: team.color2, bodyStyle: id, stripe: DETAIL_INK, spineHeight: "dorsal" } });
    const anchors = X.Car3D.bodyAnchors(tiers, id, "dorsal", name === "rounded");
    // The ridge run from -0.64 to the tail; a sculpted cover lofts it on its own stations.
    // z -0.67 is the end of the separate spine band over the roll structure, not the cover.
    const points = detailPoints(mesh, DETAIL_INK, (p) => p[2] >= -1.95 - 1e-9 && p[2] <= -0.64 + 1e-9
      && Math.abs(p[2] + 0.67) > 1e-9);
    assert.ok(points.length >= 48, `${id}/${name}: cover stripe run emitted`);
    for (const p of points) {
      const c = anchors.coverAt(p[2]), profile = X.Car3D.coverProfile(c);
      assert.ok(Math.abs(p[0]) < profile.pts[profile.pts.length - 1][0], `${id}/${name}: stripe fits flat crown`);
      const gap = p[1] - X.Car3D.coverSurfaceY(c, p[0]);
      assert.ok(gap >= -0.016 && gap <= 0.006, `${id}/${name}: stripe touches cover skin (${gap})`);
    }
  }
});

test("scorpion cover clears actual factory T-wings and their supports bridge the gap", () => {
  let checked = 0;
  for (const t of Teams.LIST) {
    const parts = Parts.getVisualTiers(Parts.getFactorySetup(t), t);
    if (!parts._visual.aero.tvane) continue;
    for (const spineHeight of ["standard", "dorsal"]) for (const [name, X] of [["flat", M], ["rounded", R]]) {
      const mesh = X.Car3D.build(t.color, t.color2, { noWheels: true, teamId: t.id, parts,
        livery: { c1: t.color, c2: t.color2, bodyStyle: "scorpion", rearWing: DETAIL_INK, spineHeight } });
      const anchors = X.Car3D.bodyAnchors(parts, "scorpion", spineHeight, name === "rounded");
      const wing = detailPoints(mesh, DETAIL_INK, (p) => p[2] > -2.05 && p[2] < -1.92 && Math.abs(p[0]) <= 0.171);
      const label = `${t.id}/${spineHeight}/${name}`;
      assert.ok(wing.length > 0, `${label}: actual factory T-wing emitted`);
      for (const p of wing.filter((p) => p[2] >= -2)) {
        const skin = X.Car3D.coverSurfaceY(anchors.coverAt(p[2]), p[0]);
        assert.ok(p[1] > skin + 0.002, `${label}: foil clears cover (${p[1] - skin})`);
      }
      const stem = detailPoints(mesh, [0.05, 0.05, 0.05], (p) => Math.abs(Math.abs(p[0]) - 0.015) < 1e-9
        && [-1.9925, -1.9675].some((z) => Math.abs(z - p[2]) < 1e-9));
      assert.ok(stem.length > 0, `${label}: support emitted`);
      const floor = Math.min(...stem.map((p) => p[1])), top = Math.max(...stem.map((p) => p[1]));
      const skin = X.Car3D.coverSurfaceY(anchors.coverAt(-1.98), 0);
      assert.ok(floor < skin && floor > skin - 0.020, `${label}: support root touches cover`);
      assert.ok(top >= Math.min(...wing.map((p) => p[1])) && top <= Math.max(...wing.map((p) => p[1])),
        `${label}: support reaches foil`);
      checked++;
    }
  }
  assert.ok(checked >= 4, "at least one actual factory T-wing checked in both modes and cover heights");
});


test("expanded nose roots meet the chassis nose root without moving their tip or mid sections", () => {
  // #3111 tip rule (Bryce 2026-10-20): every concept nose roots on CHASSIS.nose[2], where the tub starts.
  const root0 = Car3D.CHASSIS.nose[2];
  for (const t of Teams.LIST) {
    const parts = Parts.getVisualTiers(Parts.getFactorySetup(t), t);
    for (const id of expansionIds) for (const [name, X] of [["flat", M], ["rounded", R]]) {
      const a = X.Car3D.bodyAnchors(parts, id, "dorsal", name === "rounded"), root = a.noseAt(root0.z);
      const label = `${t.id}/${id}/${name}`;
      assert.equal(root.side, root0.w / 2, `${label}: nose root width seam`);
      assert.equal(root.topSide, root0.w * root0.t / 2, `${label}: nose root crown seam`);
      assert.equal(root.top, root0.y + root0.h / 2, `${label}: nose root upper seam`);
      assert.equal(root.bottom, root0.y - root0.h / 2, `${label}: nose root underside seam`);
      const forward = a.noseAt(root0.z + 0.0001);
      assert.ok(Math.abs(forward.top - root.top) < 0.0001 && Math.abs(forward.bottom - root.bottom) < 0.0001,
        `${label}: continuous nose immediately ahead of the root`);
    }
  }
  const wasp = Car3D.bodyAnchors(tiers, "wasp").noseAt(2.2016);
  // B·H13 (2026-10-20) widened the nose in plan (side 0.11115 -> 0.15858) and kept its height.
  assert.ok(Math.abs(wasp.side - 0.15858) < 1e-6 && Math.abs(wasp.top - 0.38185) < 1e-6,
    "Wasp keeps its shaped mid-nose when cover lift is zero");
});

test("Wasp airbox and principal hoop remain below the fixed hoop crowns", () => {
  const engineCat = Parts.CATALOG.find((c) => c.id === "engine");
  assert.equal(Car3D.BODY_STYLES.wasp.coverLift, 0, "Wasp adds no extra crown lift to inherited spines");
  const cases = engineCat.options.map((engine) => {
    const t = Teams.LIST.find((t) => Parts.isOptionAvailable(engine, t));
    assert.ok(t, `${engine.id}: a compatible team exists`);
    return [t, { ...Parts.getFactorySetup(t), engine: engine.id }];
  });
  for (const [t, setup] of cases) for (const [name, X] of [["flat", M], ["rounded", R]]) {
    const parts = Parts.getVisualTiers(setup, t);
    assert.equal(parts._ids.engine, setup.engine, `${setup.engine}: probe uses the requested engine`);
    const mesh = X.Car3D.build(t.color, t.color2, { noWheels: true, teamId: t.id, parts,
      livery: { c1: t.color, c2: t.color2, bodyStyle: "wasp", cover: DETAIL_INK } });
    for (const [z, cap] of [[-0.33, 0.968], [-0.63, 0.938]]) {
      const points = detailPoints(mesh, DETAIL_INK, (p) => p[2] === z);
      assert.ok(points.length >= 8, `${t.id}/${setup.engine}/${name}: principal hoop ring emitted`);
      assert.ok(points.every((p) => p[1] <= cap + 1e-9), `${t.id}/${setup.engine}/${name}: fixed hoop crown at ${z}`);
    }
  }
});


test("low concept floor fences clear the emitted tray with every engine and lowest available suspension", () => {
  const engineCat = Parts.CATALOG.find((c) => c.id === "engine");
  const suspensionCat = Parts.CATALOG.find((c) => c.id === "suspension");
  const cases = engineCat.options.map((engine) => {
    const t = Teams.LIST.find((t) => Parts.isOptionAvailable(engine, t));
    assert.ok(t, `${engine.id}: compatible team`);
    const suspension = suspensionCat.options.filter((o) => Parts.isOptionAvailable(o, t))
      .reduce((lowest, o) => (o.visual.ride || 0) < (lowest.visual.ride || 0) ? o : lowest);
    const parts = Parts.getVisualTiers({ ...Parts.getFactorySetup(t), engine: engine.id, suspension: suspension.id }, t);
    assert.equal(parts._ids.engine, engine.id, "probe uses the requested engine");
    return { label: engine.id, t, parts };
  });
  const base = Parts.getVisualTiers(Parts.getFactorySetup(team), team);
  cases.push({ label: "synthetic-positive-clearance", t: team, parts: { ...base,
    _visual: { ...base._visual, suspension: { ...base._visual.suspension, ride: -0.10 } } } });
  for (const { label, t, parts } of cases) for (const id of ["hammerhead", "manta"])
    for (const [name, X] of [["flat", M], ["rounded", R]]) {
      const mesh = X.Car3D.build(t.color, t.color2, { noWheels: true, measure: true, teamId: t.id, parts,
        livery: { c1: t.color, c2: t.color2, bodyStyle: id } });
      const chassis = mesh.parts.find((p) => p.name === "chassis");
      let trayBottom = Infinity;
      for (let i = 1; i < chassis.vertices * 3; i += 3) trayBottom = Math.min(trayBottom, mesh.pos[i]);
      // The edge rail is one loft along floorEdgeAt (13 rings, z 0.78 to -1.58): at each ring
      // the outermost carbon on each side is the rail's outer face. It must exist inside the
      // 1900 mm car and clear both the emitted tray and the road.
      for (let r = 0; r < 13; r++) for (const side of [-1, 1]) {
        const z = 0.78 - r * 2.36 / 12, carbon = [];
        for (let i = 0; i < mesh.mat.length; i++) if (mesh.mat[i] === X.Car3D.SURFACES.carbon) {
          const p = mesh.pos.slice(i * 3, i * 3 + 3);
          if (Math.abs(p[2] - z) < 1e-9 && p[0] * side > 0) carbon.push(p);
        }
        const tag = `${label}/${id}/${name}/${z.toFixed(3)}/${side}`;
        assert.ok(carbon.length >= 2, `${tag}: rail ring emitted`);
        const outer = Math.max(...carbon.map((p) => Math.abs(p[0])));
        const rail = carbon.filter((p) => outer - Math.abs(p[0]) < 1e-9);
        assert.ok(rail.length >= 2 && outer <= 0.95, `${tag}: rail outer face inside the car`);
        assert.ok(rail.every((p) => p[1] >= trayBottom - 1e-9 && p[1] >= 0), `${tag}: rail clears tray and road`);
      }
    }
});

test("renamed sculpted bodies and matching aero options expose unique new IDs", () => {
  const aero = Parts.CATALOG.find(c => c.id === "aero");
  const medium = aero.options.find(o => o.id === "medium");
  for (const id of sculptIds) {
    assert.ok(Car3D.BODY_STYLE_IDS.includes(id));
    assert.equal(Car3D.bodyStyleKey(team.id, id), id);
    const opt = aero.options.find(o => o.id === "style_aero_" + id);
    assert.equal(opt.label, id[0].toUpperCase() + id.slice(1) + " Contour");
    for (const key of ["cost", ...Parts.STAT_KEYS.map(k => k.key)]) assert.equal(opt[key], medium[key], `${id}/${key}`);
    assert.equal(opt.equivalent, "medium");
  }
});

test("Auralis, Cevora, Vantrel and Orynth have distinct post-clamp silhouettes", () => {
  const at = (id) => Car3D.bodyAnchors(tiers, id);
  const auralis = at("auralis"), cevora = at("cevora"), vantrel = at("vantrel"), orynth = at("orynth");
  const riftRing = auralis.podRing(0.22, 1), riftPod = auralis.podAt(0.22);
  // Sparse complete rings: roof(0.5) is index 5 (dense used 6 among three roof samples).
  assert.ok(riftRing[5][1] < (riftPod.innerTop + riftPod.top) / 2 - 0.04, "auralis has a real transverse roof channel");
  assert.ok(cevora.podAt(0.22).x < vantrel.podAt(0.22).x - 0.20, "cevora leaves much more floor exposed than vantrel");
  assert.ok(cevora.podAt(0.22).bottom > vantrel.podAt(0.22).bottom + 0.08, "cevora pods sit higher");
  assert.ok(vantrel.noseAt(2.95).side > cevora.noseAt(2.95).side * 1.5, "vantrel tip is broader while keeping the reference's tapered nose");
  assert.ok(orynth.podAt(-0.62).top > orynth.podAt(0.22).top + 0.06, "orynth roof swells aft");
  for (const X of [M, R]) {
    const hashes = new Set();
    for (const id of ["auralis", "cevora", "vantrel", "orynth"]) {
      const mesh = X.Car3D.build(team.color, team.color2, { teamId: team.id, parts: tiers,
        livery: { c1: team.color, c2: team.color2, bodyStyle: id } });
      assert.ok(mesh.pos.every(Number.isFinite), `${id}: finite mesh`);
      hashes.add(JSON.stringify(mesh.pos));
    }
    assert.equal(hashes.size, 4, "all four geometry streams differ in both shading modes");
  }
});

test("sculpted pods keep mirrored, positive closed sections and sampled detail stops", () => {
  for (const X of [M, R]) for (const id of ["auralis", "cevora", "vantrel", "orynth"]) {
    const a = X.Car3D.bodyAnchors(tiers, id, undefined, X === R);
    assert.ok(X.Car3D.BODY_STYLES[id].noseTipZ <= 0.12, `${id}: nose ends within the front-wing leading edge`);
    // #3417: complete pod-sculpts share CONCEPT_SCULPT sparse station density (7 rings, no thirds).
    assert.equal(a.podStops.length, 7, `${id}: sparse longitudinal pod rings`);
    const cover = a.coverAt(-0.85), profile = X.Car3D.coverProfile(cover);
    assert.ok(cover.xb < cover.x * 0.60, `${id}: haunched cover has a recessed foot`);
    assert.ok(profile.d >= (cover.top - cover.bottom) * 0.30, `${id}: rounded shoulder replaces the tall slab`);
    const measured = X.Car3D.build(team.color, team.color2, { livery: { bodyStyle: id }, parts: tiers, measure: true });
    assert.ok(!measured.parts.some(p => p.name === "sponsorBoard"), `${id}: clean wing has no separate number-board block`);
    for (const p of a.podStops) {
      const right = a.podRing(p.z, 1), left = a.podRing(p.z, -1).slice().reverse();
      assert.equal(right.length, 7);
      right.forEach((v, i) => {
        assert.ok(v.every(Number.isFinite));
        assert.ok(Math.abs(v[0] + left[i][0]) < 1e-12 && v[1] === left[i][1] && v[2] === left[i][2]);
        assert.ok(v[1] >= Math.min(p.innerBottom, p.outerBottom) - 1e-9);
      });
      const skin = a.podAt(p.z);
      assert.ok(Math.abs(skin.x - p.outer) < 1e-12 && Math.abs(skin.top - p.outerTop) < 1e-12);
      assert.ok(right[5][1] > Math.min(p.innerBottom, p.outerBottom) + 0.02, "channel never cuts through belly");
      assert.ok(right[2][0] < right[3][0] && right[4][0] < right[3][0], "flank rolls into its shoulder instead of a vertical slab");
      for (const f of [0.19, 0.32, 0.65, 0.80, 0.88]) {
        const point = a.podFlank(p.z, f);
        assert.ok(point.every(Number.isFinite));
        assert.ok(point[0] <= p.outer && point[0] >= p.inner);
        assert.ok(Math.abs(point[1] - (skin.bottom + (skin.top - skin.bottom) * f)) < 1e-12,
          "detail and decal samples share the rolled skin");
      }
    }
  }
});

test("reference study smooth rings curve off their chords and Orynth belly recovers aft", () => {
  const a = R.Car3D.bodyAnchors(tiers, "orynth", undefined, true);
  const p = a.podStations[2], q = a.podStations[3], z = p.z + (q.z - p.z) / 3;
  // Sparse loft omits third-point mesh rings; queried samples still use smoothstep (not the linear chord).
  const sample = a.podAt(z);
  assert.ok(Math.abs(sample.x - (p.outer + (q.outer - p.outer) / 3)) > 0.002, "queried sample departs from the straight chord");
  assert.equal(a.podRing(z, 1)[3][0], sample.x, "emitted skin uses the sampled shoulder");
  for (const X of [M, R]) {
    const body = X.Car3D.bodyAnchors(tiers, "orynth", undefined, X === R);
    assert.ok(body.podAt(-0.62).bottom > body.podAt(-1.05).bottom + 0.04, "scallop recovers before the tail");
    const auralis = X.Car3D.bodyAnchors(tiers, "auralis", undefined, X === R), ring = auralis.podRing(-0.38, 1);
    assert.ok(ring[3][0] - ring[2][0] > 0.10, "Auralis waist is genuine concave body geometry");
  }
});

test("complete concepts emit shaped cover rings, deep ducts and full finite car assemblies", () => {
  for (const X of [M, R]) for (const id of sculptIds) {
    const a = X.Car3D.bodyAnchors(tiers, id, undefined, X === R), recipe = X.Car3D.BODY_STYLES[id].podSculpt;
    assert.equal(a.coverStops.length, 5, `${id}: sparse longitudinal cover mesh (#3417)`);
    const f = a.coverAt(-0.55), r = a.coverAt(-2), m = a.coverAt(-1.275);
    assert.ok(Math.abs(m.top - (f.top + r.top) / 2) > 0.01, `${id}: authored crown is not a straight end-to-end loft`);
    assert.ok(recipe.ductDepth >= 0.10 && recipe.exitDepth >= 0.04, `${id}: real recessed duct dimensions`);
    const setup = { ...Parts.getFactorySetup(team), aero: `style_aero_${id}` };
    const parts = X.Parts.getVisualTiers(setup, team);
    const mesh = X.Car3D.buildComplete(team.color, team.color2, { teamId: team.id, parts,
      noDriver: true, livery: { bodyStyle: id }, measure: true });
    for (const key of ["pos", "nrm", "col", "mat", "idx"]) assert.ok(mesh[key].every(Number.isFinite), `${id}/${key}`);
    assert.ok(mesh.idx.length / 3 < 24000, `${id}: complete mesh stays bounded`);
    for (const name of ["hood", "sidepods", "engineCover", "frontWing", "rearAssembly", "chassis"])
      assert.ok(mesh.parts.some(p => p.name === name && p.vertices > 0), `${id}: ${name} is real emitted geometry`);
  }
});

test("complete concept cover skins are welded, closed and outward in both LODs", () => {
  const ink = [0.213, 0.517, 0.811], key = p => p.map(v => v.toFixed(7)).join(",");
  for (const X of [M, R]) for (const id of sculptIds) {
    const mesh = X.Car3D.build(team.color, team.color2, { teamId: team.id, parts: tiers,
      noWheels: true, livery: { bodyStyle: id, cover: ink }, measure: true });
    const tris = [], links = new Map();
    for (let i = 0; i < mesh.idx.length; i += 3) {
      const ids = Array.from(mesh.idx.slice(i, i + 3));
      if (!ids.every(v => ink.every((c, k) => mesh.col[v * 3 + k] === c))) continue;
      const tri = ids.map(v => Array.from(mesh.pos.slice(v * 3, v * 3 + 3)));
      const n = tris.push(tri) - 1;
      for (const p of tri) { const k = key(p); if (!links.has(k)) links.set(k, []); links.get(k).push(n); }
    }
    const seen = new Set(), groups = [];
    for (let i = 0; i < tris.length; i++) {
      if (seen.has(i)) continue;
      const stack = [i], group = []; seen.add(i);
      while (stack.length) { const n = stack.pop(); group.push(tris[n]);
        for (const p of tris[n]) for (const j of links.get(key(p))) if (!seen.has(j)) { seen.add(j); stack.push(j); }
      }
      groups.push(group);
    }
    const shell = groups.find(g => { const z = g.flat().map(p => p[2]);
      return Math.abs(Math.max(...z) + 0.55) < 1e-7 && Math.abs(Math.min(...z) + 2) < 1e-7 && g.length >= 128; });
    assert.ok(shell, `${id}: closed longitudinal cover shell is emitted`);
    const edges = new Map(); let volume = 0;
    for (const [a, b, c] of shell) {
      for (const [p, q] of [[a, b], [b, c], [c, a]]) { const k = key(p) + ">" + key(q); edges.set(k, (edges.get(k) || 0) + 1); }
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
    for (const [edge, count] of edges) { const [a, b] = edge.split(">");
      assert.equal(count, 1, `${id}: duplicate directed edge`); assert.equal(edges.get(b + ">" + a), 1, `${id}: open edge`); }
    assert.ok(volume > 0, `${id}: outward signed volume`);
  }
});

test("complete cover artwork keeps continuous UVs at shared longitudinal rings", () => {
  for (const X of [M, R]) for (const id of sculptIds) {
    const d = X.CarMesh.carDecalData(2, tiers, false, team.id, "none", "standard", id);
    const region = X.LiveryTex.REGIONS.crest, size = X.LiveryTex.SIZE;
    for (let v = 0; v < d.pos.length / 3; v++) {
      const z = d.pos[v * 3 + 2];
      if (Math.abs(d.nrm[v * 3 + 2] - 0.06) > 1e-8 || z < -1.279 || z > -0.62) continue;
      assert.ok(d.uv[v * 2] >= region.x / size - 1e-8 && d.uv[v * 2] <= (region.x + region.w) / size + 1e-8,
        `${id}: bulged cover must not sample outside crest atlas region`);
    }
    // Sparse coverStops interior rings that stay continuous (-1.28 already tears on dense too).
    for (const z of [-0.90, -1.70]) {
      const front = [], rear = [];
      for (let v = 0; v < d.pos.length / 3; v += 4) {
        if (Math.abs(d.nrm[v * 3 + 2] - 0.06) > 1e-8) continue;
        for (let k = 0; k < 4; k++) if (Math.abs(d.pos[(v + k) * 3 + 2] - z) < 1e-8)
          (k < 2 ? front : rear).push(d.uv[(v + k) * 2].toFixed(8));
      }
      assert.ok(front.length && rear.length, `${id}/${z}: artwork spans both sides of the shared ring`);
      assert.deepEqual(front.sort(), rear.sort(), `${id}/${z}: no texture tear across cover sections`);
    }
  }
});

test("reference noses are short, broad and curved downward; spines have rounded crown sections", () => {
  for(const X of [M,R]) for(const id of sculptIds) {
    const a=X.Car3D.bodyAnchors(tiers,id,undefined,X===R);
    assert.equal(a.noseStops.length,9,`${id}: curved nose is emitted in sections`);
    const tip=a.noseAt(a.noseStops[0]);
    assert.ok(tip.z<=2.48 && tip.side*2>=0.14,`${id}: shorter broad tip, not a long pencil`);
    assert.ok(tip.top<0.30,`${id}: crown curves down to a low tip`);
    const frontSlope=(a.noseAt(2.24).top-a.noseAt(2.34).top)/0.10;
    const rearSlope=(a.noseAt(1.20).top-a.noseAt(1.30).top)/0.10;
    assert.ok(frontSlope>rearSlope+0.08,`${id}: front slope steepens into the drooping tip`);
    const profile=X.Car3D.coverProfile(a.coverAt(-0.90));
    assert.equal(profile.pts.length,10,`${id}: rounded crown geometry in both detail levels`);
    assert.ok(profile.pts[4][1]>profile.shoulder && profile.pts[4][1]<profile.top);
    const d=X.CarMesh.carDecalData(2,tiers,false,team.id,"none","standard",id);
    const label=[];
    for(let v=0;v<d.pos.length/3;v++) if(Math.abs(d.nrm[v*3+2]-0.05)<1e-8 && d.pos[v*3+2]>=1.72 && d.pos[v*3+2]<=2.10) {
      label.push(v);
      assert.ok(Math.abs(d.pos[v*3+1]-a.noseAt(d.pos[v*3+2]).top-0.020)<1e-8,`${id}: number follows nose skin`);
    }
    assert.ok(label.length>4,`${id}: number drape spans the new curved nose sections`);
    assert.equal(X.Car3D.BODY_STYLES[id].wingStyle.canard,0,`${id}: clean front-wing surface`);
    const ink=[0.219,0.487,0.813],m=X.Car3D.build(team.color,team.color2,{parts:tiers,teamId:team.id,noWheels:true,livery:{bodyStyle:id,noseStripe:ink}});
    let painted=0;
    for(let v=0;v<m.pos.length/3;v++) if(ink.every((c,k)=>m.col[v*3+k]===c)) {
      painted++;
      assert.ok(Math.abs(m.pos[v*3+1]-a.noseAt(m.pos[v*3+2]).top)<0.025,`${id}: optional stripe follows curved skin`);
    }
    assert.ok(painted>48,`${id}: optional stripe uses multiple sections`);
    const whiteSupport=[];
    for(let v=0;v<m.pos.length/3;v++) if(Math.abs(m.pos[v*3])<0.14 && m.pos[v*3+1]<0.16 && m.pos[v*3+2]>2.42
      && team.color.every((c,k)=>m.col[v*3+k]===c)) whiteSupport.push(v);
    assert.equal(whiteSupport.length,0,`${id}: no painted support horn ahead of the short nose`);
  }
});
