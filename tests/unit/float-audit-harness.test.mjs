// float-audit-harness — tools/track/float-audit.cjs builds through the SHARED
// harness (tools/lib/track-build-vm.cjs). Its private copy stopped its load
// list at "@circuits", so js/track/circuit-elevations.js never ran and every
// circuit with a baked elevation profile was audited against flat-ish terrain:
// Suzuka's centreline spanned 9.42 m there against 40.08 m on the shared
// harness (2026-11-10). This pins the audit to the real terrain.
//
// Run: node --test tests/unit/float-audit-harness.test.mjs   (~5 s)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

test("float-audit's build sees the baked elevation profiles (Suzuka spans > 30 m vertically)", () => {
  const { buildContext } = require("../../tools/track/float-audit.cjs");
  const { Tracks, prims } = buildContext();
  const def = Tracks.LIST.find((d) => d.id === "suzuka");
  const tr = Tracks.buildCenterline(def);
  let lo = Infinity, hi = -Infinity;
  for (let k = 0; k < tr.n; k++) { lo = Math.min(lo, tr.py[k]); hi = Math.max(hi, tr.py[k]); }
  assert.ok(hi - lo > 30, `suzuka vertical range ${(hi - lo).toFixed(2)} m — the baked profile did not load`);
  // …and it still records primitives (the emitter wrappers installed before build-props / tracks.js).
  const from = prims.length;
  Tracks.build(Tracks.LIST.find((d) => d.id === "monza"));
  assert.ok(prims.length - from > 1000, `only ${prims.length - from} primitives recorded`);
});

test("float-audit builds exactly what the shared harness builds (no private load list)", () => {
  // A second VM harness drifts (its load list stopped at "@circuits"): the audit's world must BE the shared one's.
  const audit = require("../../tools/track/float-audit.cjs").buildContext();
  const shared = require("../../tools/lib/track-build-vm.cjs").buildContext({ stackFor: null });
  for (const id of ["suzuka", "spa"]) {
    const a = audit.Tracks.buildCenterline(audit.Tracks.LIST.find((d) => d.id === id));
    const b = shared.Tracks.buildCenterline(shared.Tracks.LIST.find((d) => d.id === id));
    assert.equal(a.n, b.n, `${id} sample count`);
    assert.deepEqual([...a.py], [...b.py], `${id} centreline heights differ from the shared harness's`);
  }
  assert.deepEqual([...audit.Tracks.LIST.map((d) => d.id)].sort(), [...shared.Tracks.LIST.map((d) => d.id)].sort(), "the same roster");
});

// #7935 m5 row 14 (PR 1): the two track VM loaders' load lists and assets defaults are named values in
// tools/lib/vm-sandbox.cjs, so the fold of verify-track into track-build-vm changes recorded data, not hidden code.
test("trackLoadPlan: both orders run the same files and differ only where build-props and circuit-elevations fall", () => {
  const MANIFEST = require("../../tools/manifest.cjs");
  const { trackLoadPlan, BUILD_PROPS_ENTRY, TRACKS_ENTRY } = require("../../tools/lib/vm-sandbox.cjs");
  const circuits = [...MANIFEST.CIRCUITS.map((id) => MANIFEST.circuitPath(id)), ...MANIFEST.LAZY_SCENERY];
  const man = trackLoadPlan(MANIFEST);
  const wrap = trackLoadPlan(MANIFEST, { order: "wrapped" });
  // "manifest" is TRACK_VM as written, "@circuits" expanded in place.
  assert.deepEqual(man.files, MANIFEST.TRACK_VM.flatMap((e) => (e === "@circuits" ? circuits : [e])));
  assert.equal(man.split, man.files.length);
  // "wrapped" is the old track-build-vm order: engine prelude, split, circuits + scenery, build-props, tracks.
  assert.deepEqual(wrap.files.slice(wrap.split), [...circuits, BUILD_PROPS_ENTRY, TRACKS_ENTRY]);
  assert.ok(!wrap.files.slice(0, wrap.split).some((f) => f === BUILD_PROPS_ENTRY || f === TRACKS_ENTRY || circuits.includes(f)));
  // The same file set, each file once.
  assert.deepEqual([...wrap.files].sort(), [...man.files].sort());
  assert.equal(new Set(man.files).size, man.files.length, "no file loads twice");
  // Strip the files that move and the orders agree: the only drift the fold has to decide is these two.
  const ELEV = "js/track/circuit-elevations.js";
  assert.equal(man.files.filter((f) => f === ELEV).length, 1, `${ELEV} is in TRACK_VM once`);
  const still = (l) => l.filter((f) => f !== BUILD_PROPS_ENTRY && f !== ELEV);
  assert.deepEqual(still(wrap.files), still(man.files));
  assert.throws(() => trackLoadPlan(MANIFEST, { order: "readdir" }), /unknown order/);
});

test("ASSETS_DEFAULT records each loader's asset-pack default; installAssets adds the pack only when asked", () => {
  const { ASSETS_DEFAULT, installAssets } = require("../../tools/lib/vm-sandbox.cjs");
  assert.deepEqual({ ...ASSETS_DEFAULT }, { verifyTrack: false, trackBuildVm: true });
  assert.ok(Object.isFrozen(ASSETS_DEFAULT));
  assert.equal(installAssets({}, false).Assets, undefined);
  const on = installAssets({}, true);
  assert.ok(on.Assets && typeof on.Assets === "object", "the pack is installed");
  // track-build-vm keeps its default (pack ON) and its opt-out.
  const tbv = require("../../tools/lib/track-build-vm.cjs");
  assert.ok(tbv.buildContext({ stackFor: null }).sandbox.Assets, "track-build-vm loads the pack by default");
  assert.equal(tbv.buildContext({ stackFor: null, assets: false }).sandbox.Assets, undefined, "assets:false opts out");
});

// #7935 m5 row 14 (PR 2): verify-track's buildContext runs trackLoadPlan(manifest, { order: "manifest" }) — the
// list its inline TRACK_VM loop ran (sha256 a03c9cd2…, 157 files at 08ce2d00) — and takes ASSETS_DEFAULT.verifyTrack.
test("verify-track runs exactly the manifest-order plan and keeps its assets default (pack off unless asked)", () => {
  const MANIFEST = require("../../tools/manifest.cjs");
  const sb = require("../../tools/lib/vm-sandbox.cjs");
  // PR 3: verify-track builds THROUGH track-build-vm, which binds makeRunFile at require — reload both.
  const paths = ["../../tools/track/verify-track.cjs", "../../tools/lib/track-build-vm.cjs"].map((p) => require.resolve(p));
  const orig = sb.makeRunFile, seen = [];
  sb.makeRunFile = (ctx, root, o) => { const run = orig(ctx, root, o); return (p) => { seen.push(p); return run(p); }; };
  for (const p of paths) delete require.cache[p];
  let vt;
  try { vt = require(paths[0]); } finally { sb.makeRunFile = orig; }
  const off = vt.buildContext(null, { quiet: true });
  assert.deepEqual(seen, sb.trackLoadPlan(MANIFEST, { order: "manifest" }).files);
  assert.equal(off._vmContext.Assets, undefined, "ASSETS_DEFAULT.verifyTrack: no pack by default");
  assert.equal(off._vmContext.__prims, undefined, "instrument: false — no emitter wrappers on the guard's context");
  assert.ok(vt.buildContext(null, { quiet: true, assets: true })._vmContext.Assets, "assets:true installs the pack");
  for (const p of paths) delete require.cache[p];
});

// #2501: --json is one JSON document; the text-only reports refuse it.
test("float-audit refuses --json with its text-only --foliage, --clip and --why reports", async () => {
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const path = (await import("node:path")).default;
  const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "tools", "track", "float-audit.cjs");
  for (const mode of ["--foliage", "--clip", "--why"]) {
    const r = spawnSync(process.execPath, [cli, "monza", "--json", mode], { encoding: "utf8", timeout: 20000 });
    assert.equal(r.status, 2, mode + " " + r.stderr);
    assert.equal(r.stdout, "", mode + ": nothing on stdout");
    assert.match(r.stderr, new RegExp(mode + " is a text report"));
  }
});
