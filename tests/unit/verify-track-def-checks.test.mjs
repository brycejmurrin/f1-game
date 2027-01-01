// verify-track-def-checks — tools/track/verify-track.cjs is the documented local
// floor for a circuit edit (AGENTS.md rule 3), so it must refuse circuit DATA
// the build itself never trips on. Each bad input below reported plain OK
// before 2026-11-10: a figure-8 centreline crossing itself at grade,
// duplicated / out-of-order turns, an apex at frac 1.7, and a lengthKm 20 %
// off the built lap. The guard also builds with the baked asset
// pack, as tools/lib/track-build-vm.cjs and a browser do.
//
// Run: node --test tests/unit/verify-track-def-checks.test.mjs   (~15 s)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { nodeRun } from "../helpers/node-run.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const require = createRequire(import.meta.url);
const VT = require("../../tools/track/verify-track.cjs");
const Tracks = VT.buildContext(null, { quiet: true, assets: true });
const def = (id) => Tracks.LIST.find((d) => d.id === id);
const withDef = (id, patch) => Object.assign({}, def(id), patch);

test("the real defs pass the data checks (monza, suzuka with its bridge, spa within its baseline)", () => {
  for (const id of ["monza", "suzuka", "spa", "albert_park"]) assert.doesNotThrow(() => VT.defChecks(Tracks, def(id)), id);
});

test("turns: a duplicate, an out-of-order apex and a fraction outside [0,1] fail", () => {
  const t = def("monza").turns;
  assert.throws(() => VT.defChecks(Tracks, withDef("monza", { turns: [t[0], t[0], ...t.slice(1)] })), /duplicates turns\[0\]/);
  assert.throws(() => VT.defChecks(Tracks, withDef("monza", { turns: [t[1], t[0], ...t.slice(2)] })), /before turns\[0\].*lap order/);
  assert.throws(() => VT.defChecks(Tracks, withDef("monza", { turns: [...t.slice(0, -1), 1.7] })), /= 1\.7 is not a lap fraction in \[0,1\]/);
  assert.throws(() => VT.defChecks(Tracks, withDef("monza", { turns: [-0.1, ...t] })), /not a lap fraction/);
});

test("lengthKm: 20 % off the built centreline fails; the tolerance holds the measured fleet spread", () => {
  const m = def("monza");
  assert.throws(() => VT.defChecks(Tracks, withDef("monza", { lengthKm: m.lengthKm * 1.2 })), /lengthKm .* % off the built centreline/);
  assert.throws(() => VT.defChecks(Tracks, withDef("monza", { lengthKm: m.lengthKm * 0.8 })), /off the built centreline/);
  assert.ok(VT.LENGTH_TOL <= 0.05, "a few percent, not a blanket pass");
});

test("lengthKm must be a positive finite number before distance tolerance runs", () => {
  const noBuild = { buildCenterline: () => assert.fail("invalid length must fail before building the centreline") };
  for (const lengthKm of [String(def("monza").lengthKm), "5.793 km", undefined, null, NaN, Infinity, 0, -1]) {
    assert.throws(() => VT.defChecks(noBuild, withDef("monza", { lengthKm })),
      /monza: lengthKm must be a positive finite number/, String(lengthKm));
  }
});

// A flat figure-8 centreline on anderstorp's def: the build, the mesh checks and
// the required-model check all pass it (measured on the pre-fix tool); only the
// editor's road rules see the road crossing itself at grade.
const fig8 = (n = 120, a = 900, b = 420) => Array.from({ length: n }, (_, i) => {
  const t = i / n * 2 * Math.PI;
  return [+(a * Math.sin(t)).toFixed(2), 0, +(b * Math.sin(2 * t)).toFixed(2), 7, 0];
});
test("road rules: a centreline crossing itself at grade fails the full verifyDef", () => {
  const bad = withDef("anderstorp", { points: fig8(), turns: null, elevations: [], bridges: [] });
  bad.lengthKm = Tracks.buildCenterline(bad).total / 1000;
  assert.throws(() => VT.verifyDef(Tracks, bad, { quiet: true }),
    /TrackValidate\.judge\) read RED: crossing — The road crosses itself at grade/);
});

test("the judge baseline is shrink-only data: known circuits, known codes, nothing a fixed circuit still carries", () => {
  const base = require("../../tools/track/verify-track-baseline.json").judgeReds;
  const ids = new Set(Tracks.LIST.map((d) => d.id));
  for (const [id, codes] of Object.entries(base)) {
    assert.ok(ids.has(id), `${id} is not a circuit`);
    for (const c of codes) assert.ok(["start", "grade"].includes(c), `${id}: ${c} — only the real-world start/grade reds are baselined`);
  }
  // Without its entry Silverstone's start is a failure; an entry a circuit no longer earns is one too.
  assert.throws(() => VT.defChecks(Tracks, def("silverstone"), { judgeReds: {} }), /read RED: start/);
  assert.throws(() => VT.defChecks(Tracks, def("monza"), { judgeReds: { monza: ["start"] } }), /no longer reads RED — drop it \(shrink-only\)/);
  assert.ok(!base.monza, "monza carries no exception");
});

test("the guard builds with the baked asset pack (more prop verts than a pack-less build)", () => {
  const withPack = VT.verifyTrack("monza", { quiet: true });
  const bare = VT.verifyTrack("monza", { quiet: true, assets: false });
  assert.ok(withPack.props > bare.props, `pack ${withPack.props} vs bare ${bare.props}`);
});

test("the prop vertex count includes the pit garage rooms (#14598)", () => {
  const r = VT.verifyTrack("monza", { quiet: true });
  const propMesh = r.track.meshes.props ? r.track.meshes.props.verts : 0;
  const bayMesh = r.track.meshes.bays ? r.track.meshes.bays.verts : 0;
  assert.ok(bayMesh > 0, "monza ships a rooms mesh");
  assert.equal(r.props, propMesh + bayMesh, `reported ${r.props} vs props ${propMesh} + bays ${bayMesh}`);
  assert.ok(r.props <= 1100000, `monza props+bays ${r.props} stays under the fleet cap`);
});

test("the CLI can use the native VM global without changing imported contexts or hiding stub swaps", () => {
  const vm = require("node:vm");
  const ordinary = Tracks._vmContext;
  const ctx = VT.buildContext(null, { quiet: true, assets: true, nativeGlobal: true })._vmContext;
  assert.equal(vm.runInContext("globalThis", ordinary) === ordinary, false);
  assert.equal(vm.runInContext("globalThis", ctx) === ctx, !!vm.constants?.DONT_CONTEXTIFY);
  assert.equal(vm.runInContext("window === globalThis && Math === window.Math", ctx), true);
  const original = ctx.Math;
  const stub = Object.create(original);
  ctx.Math = stub;
  assert.equal(vm.runInContext("Math", ctx), stub);
  assert.equal(ordinary.Math, original);
});

test("--custom handles missing/bad files before VM boot and accepts bare share-code and envelope files", async () => {
  const script = path.resolve(import.meta.dirname, "../../tools/track/verify-track.cjs");
  const dir = mkTmpDir("vt-custom-");
  const run = (arg) => nodeRun(script, ["--custom", arg, "--quiet"], {}, { timeout: 60000 });
  try {
    const missingPath = path.join(dir, "nope.apextrack.json");
    const missing = run(missingPath);
    assert.equal(missing.status, 1);
    const missingHead = `FAIL --custom: cannot read ${missingPath} (`;
    assert.equal(missing.stderr.slice(0, missingHead.length), missingHead);
    assert.equal(missing.stderr.trimEnd().split("\n").length, 1);

    const badJson = path.join(dir, "bad.json");
    fs.writeFileSync(badJson, "{not json");
    const rBad = run(badJson);
    assert.equal(rBad.status, 1);
    const badHead = `FAIL --custom: invalid JSON in ${badJson} (`;
    assert.equal(rBad.stderr.slice(0, badHead.length), badHead);
    assert.equal(rBad.stderr.trimEnd().split("\n").length, 1);

    for (const [name, body] of [["obj.json", "{}"], ["null.json", "null"]]) {
      const f = path.join(dir, name);
      fs.writeFileSync(f, body);
      const r = run(f);
      assert.equal(r.status, 1, name);
      assert.equal(r.stderr, "FAIL --custom: unrecognized track file format\n", name);
    }

    const ctx = VT.customContext(Tracks);
    const g = ctx.TrackRandom.generateValid(11, (pts) => ctx.TrackValidate.check({ theme: "harbour", baseHW: 7, seed: 11, pts }).red === 0, 12);
    assert.ok(g.ok);
    const design = { name: "HARBOUR 11", theme: "harbour", baseHW: 7, seed: 11, pts: g.pts };
    const code = await ctx.TrackCodec.encode(design);
    const codeFile = path.join(dir, "code.txt");
    fs.writeFileSync(codeFile, code + "\n");
    const rCode = run(codeFile);
    assert.equal(rCode.status, 0, rCode.stderr);

    const envFile = path.join(dir, "design.apextrack.json");
    fs.writeFileSync(envFile, JSON.stringify(ctx.TrackCodec.fileEnvelope(design, code)));
    const rEnv = run(envFile);
    assert.equal(rEnv.status, 0, rEnv.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
