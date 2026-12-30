// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// pick-unit-slices — path → nine-slice node matrix (fail-safe → all).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import {
  SLICES, NODE_SLICES, SLICE_COST_P50_SEC, SLICE_SCRIPTS, pick, costs, testFileOwners, ciOutputs, characterizationCircuits,
  planHosts,
} from "../../tools/ci/pick-unit-slices.mjs";
import { ALWAYS_ON_TOPICAL } from "../../tools/ci/lib/node-floor.mjs";
import { ROOT } from "../helpers/root.mjs";

function runJson(...args) {
  return JSON.parse(
  execFileSync("node", ["tools/ci/pick-unit-slices.mjs", "--json", ...args],
    { cwd: ROOT, encoding: "utf8" }));
}

test("SLICES / NODE_SLICES match the ci.yml matrix", () => {
  assert.deepEqual(SLICES, [
    "guards", "vm-a1", "vm-a2", "vm-b1", "vm-b2", "vm-b3", "page-a", "page-b", "slow", "driving-model",
  ]);
  assert.deepEqual(NODE_SLICES, ["vm-a1", "vm-a2", "vm-b1", "vm-b2", "vm-b3", "page-a", "page-b", "slow"]);
  const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /include: \$\{\{ fromJSON\(needs\.node-slices\.outputs\.slices\) \}\}/);   // #9559: the node-slices job plans it
});

test("a scenery-only circuit file skips the physics-heavy slices", () => {
  const r = pick(["js/circuits/scenery/dijon.js"]);
  const sel = new Set(r.slices.keys());
  assert.ok(sel.has("guards"));
  assert.ok(sel.has("vm-a1"), "elevation twin shard 1");
  assert.ok(sel.has("vm-a2"), "elevation twin shard 2");
  assert.ok(!sel.has("vm-b1"));
  assert.ok(!sel.has("vm-b2"));
  assert.ok(!sel.has("page-a") && !sel.has("page-b"), "no ADAPTED spec builds dijon");
  assert.ok(!sel.has("slow"));
  // #5241 G3: monaco scenery used to pin "no page" too, but the browser plan routes logging.spec.js (it loads
  // monaco) and drops it as VM-covered, so without page-a it ran nowhere. Only page-a, and node-plan filters it
  // to that one spec (APEX_VM_PAGE_ONLY).
  // #13156: the VM characterization twin races monaco too, so monaco's vm-b selection follows that copy's circuits
  // (characterizationCircuits("vm")), read from the router, never a hardcoded set; the browser copy does not race it.
  assert.ok(!characterizationCircuits().has("dijon"), "premise: no characterization copy races dijon");
  const monaco = new Set(pick(["js/circuits/scenery/monaco.js"]).slices.keys());
  assert.ok(monaco.has("page-a") && !monaco.has("page-b"), [...monaco].join(","));
  const vmRacesMonaco = characterizationCircuits("vm").has("monaco");
  for (const s of testFileOwners().get("tests/unit/physics-characterization-vm.test.mjs")) {
    assert.equal(monaco.has(s), vmRacesMonaco, `monaco ${s} follows the VM twin's circuits: ${[...monaco]}`);
  }
  for (const s of ["vm-b1", "vm-b2"]) {
    if (!testFileOwners().get("tests/unit/physics-characterization-vm.test.mjs").has(s)) assert.ok(!monaco.has(s), `monaco ${s}: ${[...monaco]}`);
  }
  assert.equal(monaco.has("driving-model"), characterizationCircuits("spec").has("monaco"), [...monaco].join(","));
  const c = costs(r.slices);
  assert.ok(c.saved_sec > 0);
});

test("js/game.js keeps vm-b shards, page-a, page-b, slow and driving-model", () => {
  const r = pick(["js/game.js"]);
  const sel = new Set(r.slices.keys());
  assert.ok(sel.has("vm-b1"));
  assert.ok(sel.has("vm-b2"));
  assert.ok(sel.has("page-a") && sel.has("page-b"));
  assert.ok(sel.has("slow"));
  assert.ok(sel.has("driving-model"));
});

test("a physics-baseline-only diff selects the characterization job (#3037)", () => {
  const sel = new Set(pick(["tests/data/physics-baseline.json"]).slices.keys());
  assert.ok(sel.has("driving-model"), "the browser characterization must run on the head that moves its baseline");
  assert.ok(sel.has("guards"));
  assert.ok(!new Set(pick(["tests/data/ratchets.json"]).slices.keys()).has("driving-model"),
    "other tests/data files stay guards-only");
});

test("the raced circuit, the track engine and car parts run BOTH physics characterization copies (2026-11-10)", () => {
  // Premise: a monza.js / tracks.js diff ran neither copy and parts.js skipped
  // driving-model, though both copies race Monza on those parts.
  const vmSlices = [...testFileOwners().get("tests/unit/physics-characterization-vm.test.mjs")];
  assert.ok(vmSlices.length, "the VM twin is in some node slice's group");
  const raced = [...characterizationCircuits()];
  assert.ok(new Set(raced).has("monza"), `circuitsOf reads the raced circuit from the two copies: ${raced}`);
  for (const f of ["js/circuits/monza.js", "js/circuits/scenery/monza.js", "js/track/tracks.js",
    "js/track/core/spline.js", "js/car/parts.js"]) {
    const sel = new Set(pick([f]).slices.keys());
    assert.ok(sel.has("driving-model"), `${f}: driving-model (browser copy) — ${[...sel]}`);
    for (const s of vmSlices) assert.ok(sel.has(s), `${f}: ${s} (VM copy) — ${[...sel]}`);
  }
  // Each copy follows the circuits IT races (#13156): a circuit only the VM twin races owes the VM slices and not the
  // browser driving-model job; the sets are read from the router, so a new raced circuit is covered here unedited.
  const vmRaced = characterizationCircuits("vm"), specRaced = characterizationCircuits("spec");
  for (const id of new Set([...vmRaced, ...specRaced])) {
    for (const f of [`js/circuits/${id}.js`, `js/circuits/scenery/${id}.js`]) {
      const sel = new Set(pick([f]).slices.keys());
      assert.equal(sel.has("driving-model"), specRaced.has(id), `${f}: driving-model iff the browser spec races ${id} — ${[...sel]}`);
      for (const s of vmSlices) assert.equal(sel.has(s), vmRaced.has(id), `${f}: ${s} iff the VM twin races ${id} — ${[...sel]}`);
    }
  }
  assert.ok([...vmRaced].some((id) => !specRaced.has(id)), `the VM twin races a circuit the browser spec does not: ${[...vmRaced]}`);
  // A circuit the characterization does not race keeps its narrow selection.
  assert.ok(!characterizationCircuits().has("dijon"), "premise: dijon is raced by neither copy");
  const other = new Set(pick(["js/circuits/scenery/dijon.js"]).slices.keys());
  assert.ok(!other.has("driving-model"), [...other].join(","));
  for (const s of vmSlices) assert.ok(!other.has(s), `dijon ${s}: ${[...other]}`);
});

test("an unknown path fail-safes to every slice", () => {
  const r = pick(["totally/unknown/path.xyz"]);
  assert.equal(r.reason, "fail-safe");
  assert.deepEqual([...r.slices.keys()].sort(), [...SLICES].sort());
});

// Lens 11 N5 (2026-12-03): these paths had no RULES row, so one of them alone spun all nine slices (30 of 237 merged
// PRs, 21 of 51 trains; js/roster.js, a generated file, in 27 of them).
const ROUTED_2026_12 = {
  // fixture path (joined: not a reference for the docs lint or the pin index) -> the literal its readers name
  [["js", "roster.js"].join("/")]: ["js", "roster.js"].join("/"),
  [["js", "editor", "stamps.js"].join("/")]: ["js", "editor", ""].join("/"),
  [["js", "learn-drills", "registry.js"].join("/")]: ["js", "learn-drills", ""].join("/"),
  [["js", "workers", "bitmap-decode-worker.js"].join("/")]: ["js", "workers", ""].join("/"),
  [["js", "overlay", "feed.js"].join("/")]: ["js", "overlay", ""].join("/"),
  [["js", "share", "share-card.js"].join("/")]: ["js", "share", ""].join("/"),
  [["controller", "html"].join(".")]: ["controller", "html"].join("."),
  [[".githooks", "pre-commit"].join("/")]: [".githooks", ""].join("/"),
  [[".github", "labels.json"].join("/")]: [".github", "labels.json"].join("/"),
};

test("lens 11 N5: the newly routed paths no longer fail-safe, and each route covers every slice whose tests read the path", () => {
  const owners = testFileOwners();
  const unit = fs.readdirSync(path.join(ROOT, "tests/unit")).filter((f) => /\.test\.mjs$/.test(f)).map((f) => `tests/unit/${f}`);
  const text = new Map(unit.map((f) => [f, fs.readFileSync(path.join(ROOT, f), "utf8")]));
  const helperDir = path.join(ROOT, "tests/helpers");
  const helpers = fs.readdirSync(helperDir).filter((f) => /\.(mjs|cjs|js)$/.test(f));
  for (const [file, literal] of Object.entries(ROUTED_2026_12)) {
    const r = pick([file], { dropped: [] });
    assert.equal(r.reason, "matched", `${file} is routed`);
    assert.deepEqual(r.unmatched, []);
    const routed = new Set(r.slices.keys());
    assert.equal(routed.has("guards"), true, `${file} keeps the structural slice`);
    assert.equal(routed.size < SLICES.length, true, `${file} no longer spins every slice`);
    // The readers: unit tests naming the path, or loading a tests/helpers module that names it.
    const viaHelper = helpers.filter((h) => fs.readFileSync(path.join(helperDir, h), "utf8").includes(literal));
    const missing = [];
    for (const f of unit) {
      const src = text.get(f);
      if (!src.includes(literal) && !viaHelper.some((h) => src.includes(h))) continue;
      for (const slice of owners.get(f) || []) if (!routed.has(slice)) missing.push(`${f} runs on ${slice}`);
    }
    assert.deepEqual(missing, [], `${file}: a slice whose tests read ${literal} is not on its route`);
  }
});

// N4 (2026-12-19): the lens 11 N5 method above, over every js/ directory, for the always-on riders (ALWAYS_ON_TOPICAL:
// they run whenever their row is on the matrix, so the row IS their route). The scoped scripts are node-plan's call,
// held by the invariant test below. Before, 18 js/ directories had a rider reading them on a row their rule did not
// spin (js/race/ alone: 63 vm-a1 readers). EXEMPT: a reader that names the path only as a URL string, never its source.
const READER_EXEMPT = {
  // boot-script-repair-overlay / boot-trail / service-worker / settings-open-perf use circuit URLs as fixtures.
  "js/circuits/": ["slow"],
};
test("N4: every js/ directory's route carries each rider row whose files read it", () => {
  const groups = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8")).groups;
  const riderRows = new Map();
  for (const script of ALWAYS_ON_TOPICAL) {
    for (const f of groups[script]?.files || []) {
      const rows = Object.keys(SLICE_SCRIPTS).filter((s) => SLICE_SCRIPTS[s].includes(script));
      riderRows.set(f, [...new Set([...(riderRows.get(f) || []), ...rows])]);
    }
  }
  assert.ok(riderRows.size > 100, `premise: the riders own ${riderRows.size} files`);
  const helperDir = path.join(ROOT, "tests/helpers");
  const helpers = fs.readdirSync(helperDir).filter((f) => /\.(mjs|cjs|js)$/.test(f));
  const dirs = fs.readdirSync(path.join(ROOT, "js"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  const missing = [];
  let probed = 0;
  for (const d of dirs) {
    const literal = `js/${d}/`;
    const first = fs.readdirSync(path.join(ROOT, "js", d), { recursive: true }).find((f) => String(f).endsWith(".js"));
    if (!first) continue;
    probed++;
    const routed = new Set(pick([`${literal}${first}`], { dropped: [], guardsDropped: [] }).slices.keys());
    const viaHelper = helpers.filter((h) => fs.readFileSync(path.join(helperDir, h), "utf8").includes(literal));
    for (const [f, rows] of riderRows) {
      const src = fs.readFileSync(path.join(ROOT, f), "utf8");
      if (!src.includes(literal) && !viaHelper.some((h) => src.includes(h))) continue;
      for (const row of rows) {
        if (routed.has(row) || (READER_EXEMPT[literal] || []).includes(row)) continue;
        missing.push(`${literal} → ${row} (${f})`);
      }
    }
  }
  assert.ok(probed >= 20, `premise: ${probed} js/ directories probed`);
  assert.deepEqual(missing, [], "a rider row reads a js/ directory its rule does not spin");
});

test("N4: every script node-plan runs has its runner on the matrix (the invariant)", async () => {
  const { plan } = await import("../../tools/ci/node-plan.mjs");
  // planHosts: SLICE_SCRIPTS inverted; an unknown script fails safe to every node row.
  assert.deepEqual(planHosts(["test:game-vm-a", "test:node-slow"]).get("test:game-vm-a"), ["vm-a1", "vm-a2"]);
  assert.deepEqual(planHosts(["test:node-slow"]).get("test:node-slow"), ["slow"]);
  assert.deepEqual(planHosts(["test:no-such-script"]).get("test:no-such-script"), NODE_SLICES);
  const hostOf = (script) => planHosts([script]).get(script);
  // One file per js/ directory, plus the measured holes (2026-12-19: 278 of 765 js/ files; js/render/ ran node-slow's
  // and game-vm-b's scripts nowhere, dijon scenery its vm-b2 builder, js/physics/ game-vm-a).
  const probes = ["js/render/gfx.js", "js/circuits/scenery/dijon.js", "js/circuits/monza.js", "js/physics/aero-zones.js",
    "js/lighting/presets.js", "js/data/hub.js"].filter((f) => fs.existsSync(path.join(ROOT, f)));
  for (const d of fs.readdirSync(path.join(ROOT, "js"), { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const first = fs.readdirSync(path.join(ROOT, "js", d.name), { recursive: true }).find((f) => String(f).endsWith(".js"));
    if (first) probes.push(`js/${d.name}/${first}`);
  }
  assert.ok(probes.length >= 25, `premise: ${probes.length} probes`);
  const holes = [];
  for (const f of probes) {
    const p = plan([f], "", undefined, { dropped: [], diffs: {} });
    if (p.all) continue;   // node-plan's own fail-safe: main() leaves it to the path rules
    const sel = new Set(pick([f], { dropped: [], guardsDropped: [], planRun: p.run }).slices.keys());
    for (const script of p.run) if (!hostOf(script).some((s) => sel.has(s))) holes.push(`${f}: ${script}`);
  }
  assert.deepEqual(holes, []);
  // And the CLI wires it: a js/render/ edit spins the row hosting node-slow, which the path rule alone never did.
  const out = runJson("js/render/gfx.js");
  const why = Object.fromEntries(out.slices.map((x) => [x.slice, x.because]));
  // The plan's reason is appended last: an exact value, not a pattern.
  assert.equal((why.slow || "").split("; ").at(-1), "node-plan runs test:node-slow", JSON.stringify(why));
});

test("lens 11 N5: what was left unrouted still spins every slice, alone or beside a routed path", () => {
  // package.json decides what every slice runs (the generated scripts); vendor/, the standalone page trees and an
  // unknown .github file have readers on several slices or none this tool can see: they keep the fail-safe.
  const still = [["package", "json"].join("."), ["vendor", "three-0.187.0", "MANIFEST.json"].join("/"),
    ["learn", "vsc", "lab.js"].join("/"), ["mobile", "capacitor.config.json"].join("/"),
    [".github", "gpu-census-request.json"].join("/"), ["js", "brand-new-dir", "x.js"].join("/")];
  for (const f of still) {
    for (const files of [[f], [f, ...Object.keys(ROUTED_2026_12)]]) {
      const r = pick(files, { dropped: [] });
      assert.equal(r.reason, "fail-safe", `${files.join(" + ")}`);
      assert.deepEqual(r.unmatched, [f]);
      assert.deepEqual([...r.slices.keys()].sort(), [...SLICES].sort());
    }
  }
});

test("REPLAY: scenery + phone-pad-netplay-vm keeps the historically failing vm-b2 slice", () => {
  // 2026-09-29: scenery-only plan skipped packed vm-b, then a later push edited a
  // test-file ownership. Must not skip the slice that owns the failing file.
  const r = pick([
    "js/circuits/scenery/monaco.js",
    "tests/unit/phone-pad-netplay-vm.test.mjs",
  ]);
  assert.ok(r.slices.has("vm-b2"), "owns phone-pad-netplay-vm → vm-b2 (must not skip)");
  assert.ok(r.slices.has("vm-a1"), "scenery still needs elevation twin");
  assert.ok(r.slices.has("vm-a2"));
  const out = runJson(
    "js/circuits/scenery/monaco.js",
    "tests/unit/phone-pad-netplay-vm.test.mjs",
  );
  assert.ok(out.slices.some((row) => row.slice === "vm-b2"));
});

test("testFileOwners places elevation-tracks-vm in both vm-a shards", () => {
  const owners = testFileOwners();
  const set = owners.get("tests/unit/elevation-tracks-vm.test.mjs");
  assert.ok(set?.has("vm-a1"));
  assert.ok(set?.has("vm-a2"));
});

test("--json shape is stable for the CI consumer", () => {
  const r = runJson("js/circuits/scenery/monaco.js");
  assert.ok(Array.isArray(r.files) && Array.isArray(r.slices) && Array.isArray(r.skipped));
  assert.equal(typeof r.any_node, "string");
  assert.equal(typeof r.driving, "string");
  for (const s of r.slices) {
    assert.equal(typeof s.slice, "string");
    assert.equal(typeof s.because, "string");
  }
});

test("editing a tooling-fast-only unit file does not fail-safe to all slices", () => {
  // pick a file known to be tooling-fast-only if present; otherwise skip-ish assert
  const r = pick(["tests/unit/ci-verdict.test.mjs"]);
  // ci-verdict is typically tooling-fast / guards — not every node slice
  const sel = new Set(r.slices.keys());
  assert.ok(sel.has("guards"));
  assert.ok(sel.size < SLICES.length, "must not fail-safe to all");
});

test("a brand-new unit file selects guards only, not every slice", () => {
  // Build the path at runtime so docs-integrity does not treat it as a
  // dangling source comment pointing at a missing file.
  const ghost = ["tests", "unit", "ghost-unlisted-" + "pickonly.test.mjs"].join("/");
  const r = pick([ghost]);
  assert.deepEqual([...r.slices.keys()], ["guards"]);
});

// gap-ci-scripts F1: a tooling or fixture edit puts the guards shards in FULL scope, which runs the floor only, so
// the topical test that names the edited file (what `tooling-fast --changed` selects for it) must run on its slice.
test("a guards-full edit schedules the slice owning each test that pins the edited file (gap-ci-scripts F1)", () => {
  const owners = testFileOwners();
  for (const [file, test] of [
    ["tools/gen/settings-defaults.mjs", "tests/unit/settings-defaults.test.mjs"],
    ["tools/gen/voicepack.mjs", "tests/unit/voice-pack.test.mjs"],
    ["tools/ci/bump-cache.mjs", "tests/unit/offline-precache-check.test.mjs"],
    ["tests/unit/fixtures/announcer-script-pin.json", "tests/unit/announcer.test.mjs"],
  ]) {
    const want = [...(owners.get(test) || [])];
    assert.ok(want.length, `${test} is owned by a node slice`);
    const sel = new Set(pick([file], { dropped: [] }).slices.keys());
    assert.ok(want.some((s) => sel.has(s)), `${file}: ${test} runs on ${want.join("/")}, scheduled ${[...sel].join(",")}`);
  }
  // A changed-scope diff is unchanged: guards runs its pins itself, so no slice is added for them (the js/render/
  // reader routes, N4, are the only slices beside guards).
  const tlx = ["js/render/three/tlx.js"];
  assert.deepEqual([...pick(tlx, { dropped: [] }).slices.keys()], [...pick(tlx, { dropped: [], guardsDropped: [] }).slices.keys()]);
});

test("SLICE_COST_P50_SEC covers every slice", () => {
  for (const s of SLICES) assert.ok(SLICE_COST_P50_SEC[s] > 0, s);
});

test("--costs exposes the per-slice planning estimates", () => {
  const out = execFileSync(process.execPath, ["tools/ci/pick-unit-slices.mjs", "--all", "--costs"], {
    cwd: ROOT, encoding: "utf8",
  });
  assert.ok(out.includes(`vm-b1\tselected\tp50=${SLICE_COST_P50_SEC["vm-b1"]}s`), `vm-b1 row carries its table p50: ${out}`);
  assert.match(out, /selected=\d+s all=\d+s saved=0s/);
});

test("--all selects every slice for schedule/dispatch", () => {
  const r = pick([]); // empty via --all path in CLI
  const out = runJson("--all");
  assert.deepEqual(out.matrix.map((x) => x.slice), NODE_SLICES);
  assert.equal(out.any_node, "true");
});

test("--github-output writes any_node / driving / slices", () => {
  const dir = mkTmpDir("pick-unit-");
  const ghOut = path.join(dir, "github_output");
  fs.writeFileSync(ghOut, "");
  execFileSync(
    "node",
    [
      "tools/ci/pick-unit-slices.mjs", "--github-output",
      "js/circuits/scenery/dijon.js",   // #5241: monaco scenery now owes page-a (logging.spec.js loads monaco)
    ],
    { cwd: ROOT, encoding: "utf8", env: { ...cleanEnv(), GITHUB_OUTPUT: ghOut } },
  );
  const text = fs.readFileSync(ghOut, "utf8");
  assert.match(text, /^any_node=true$/m);
  assert.match(text, /^driving=false$/m);
  // Without --needed-only (a deploy push / the train) every NODE_SLICE is
  // listed so the Pages reuse check saw expanded rows (and, until
  // 2026-10-15, so the six then-required names reported); scenery needs
  // only vm-a1/vm-a2 (needed=true), the rest needed=false (a circuit no ADAPTED spec builds, #5241), except vm-b2:
  // node-plan runs test:game-vm-b2 for dijon (race-settings-vm builds it), and the CLI spins every script's runner (N4).
  const slicesLine = text.split("\n").find((l) => l.startsWith("slices="));
  assert.ok(slicesLine, "slices= line");
  const matrix = JSON.parse(slicesLine.slice("slices=".length));
  assert.deepEqual(matrix.map((x) => x.slice), NODE_SLICES);
  assert.deepEqual(
    Object.fromEntries(matrix.map((x) => [x.slice, x.needed])),
    {
      "vm-a1": "true", "vm-a2": "true",
      "vm-b1": "false", "vm-b2": "true", "vm-b3": "false",
      "page-a": "false", "page-b": "false", slow: "false",
    },
  );

  // Unset-env path: stdout carries the same lines.
  const local = execFileSync(
    "node",
    [
    "tools/ci/pick-unit-slices.mjs", "--github-output",
    "js/circuits/scenery/monaco.js",
    ],
    { cwd: ROOT, encoding: "utf8", env: { ...cleanEnv(), GITHUB_OUTPUT: "" } },
  );
  const localSlices = local.split("\n").find((l) => l.startsWith("slices="));
  assert.ok(localSlices);
  assert.deepEqual(
    JSON.parse(localSlices.slice("slices=".length)).map((x) => x.slice),
    NODE_SLICES,
  );
});

test("an ADAPTED spec edit schedules the page slice; a plain spec edit does not (2026-10-05)", () => {
  // vm-page runs the ADAPTED specs as themselves and select-specs counts them
  // VM-covered, so without `page` an edit to one ran nowhere on the PR.
  const adapted = new Set(pick(["tests/specs/logging.spec.js"]).slices.keys());
  assert.ok(adapted.has("page-a") && adapted.has("page-b") && adapted.has("guards"), [...adapted].join(","));
  const plain = new Set(pick(["tests/specs/hud-mirror.spec.js"]).slices.keys());
  assert.deepEqual([...plain], ["guards"]);
});

test("L9: the SOURCE an ADAPTED spec asserts schedules the page slice (2026-10-09)", () => {
  // select-specs drops the browser copy as VM-covered; vm-page is the only
  // place it runs. Before this, a cota / pit-lane / space.js diff ran it nowhere.
  const slices = (f) => new Set(pick([f]).slices.keys());
  for (const f of ["js/circuits/cota.js", "js/circuits/imola.js", "js/circuits/albert_park.js",
    "js/circuits/scenery/cota.js", "js/race/pit-lane.js", "js/race/race-control.js", "js/track/core/space.js"])
    assert.ok(slices(f).has("page-a") && slices(f).has("page-b"), `${f} must schedule page: ${[...slices(f)].join(",")}`);
  // Circuits and scenery no ADAPTED spec reads keep the cheap plan. (Until #5241 monaco scenery was pinned here; but
  // logging.spec.js loads monaco and the browser plan drops it as VM-covered, so it now owes page-a — see above.)
  assert.ok(!slices("js/circuits/dijon.js").has("page-a") && !slices("js/circuits/dijon.js").has("page-b"));
  assert.ok(!slices("js/circuits/scenery/dijon.js").has("page-a") && !slices("js/circuits/scenery/dijon.js").has("page-b"));
});

test("15-F1: every other source an ADAPTED spec reads schedules the page slice (2026-10-10)", () => {
  // #1288 listed three files; node-plan said "vm-page planned" for these while
  // the page matrix row was needed:"false", so logging / projection / physics-fixes /
  // autopilot / agent-drive-bench / pit-lane ran nowhere on a PR touching only them.
  const slices = (f) => new Set(pick([f]).slices.keys());
  for (const f of ["js/core/log.js", "js/track/core/spline.js", "js/track/core/pit.js", "js/track/core/line.js",
    "js/physics/tyre-model.js", "js/physics/player-forces.js", "js/physics/consts.js", "js/agent/agentview.js"])
    assert.ok(slices(f).has("page-a") && slices(f).has("page-b"), `${f} must schedule page: ${[...slices(f)].join(",")}`);
  // An engine file no ADAPTED spec reads BY NAME used to keep the cheap plan here. #5241 G3: the browser plan routes
  // mesh.js to groups whose ADAPTED specs (logging, autopilot, *-foundation, physics-fixes, pit-lane, race-control)
  // it then drops as VM-covered — every one of them builds a track, so mesh.js is under test in each. The path rule
  // stays off; the dropped-twin hosts put page-a and page-b on the matrix, and node-plan runs only those specs.
  const rulesOnly = pick(["js/track/core/mesh.js"], { dropped: [] }).slices;
  assert.ok(!rulesOnly.has("page-a") && !rulesOnly.has("page-b"), "the path rule alone still leaves mesh.js off the page slices");
  assert.ok(slices("js/track/core/mesh.js").has("page-a") && slices("js/track/core/mesh.js").has("page-b"));
});

test("a track-engine diff runs every vm-b twin, car-fields-lifetimes-vm's shard included (train #13799, 2026-12-18)", () => {
  // Premise: js/track/ routed to guards + vm-a only, so a surface.js/mesh.js PR never ran the vm-b3 car-fields twin
  // and the train caught its red instead.
  const owners = testFileOwners();
  const carFields = [...(owners.get("tests/unit/car-fields-lifetimes-vm.test.mjs") || [])];
  assert.ok(carFields.length, "car-fields-lifetimes-vm has a slice");
  for (const f of ["js/track/core/surface.js", "js/track/core/mesh.js", "js/track/tracks.js"]) {
    const s = new Set(pick([f], { dropped: [] }).slices.keys());
    for (const sl of ["vm-b1", "vm-b2", "vm-b3", ...carFields]) assert.ok(s.has(sl), `${f} must schedule ${sl}: ${[...s].join(",")}`);
  }
});

test("--needed-only (a pull request) lists only the needed rows; a deploy push keeps every slice name", () => {
  const scenery = pick(["js/circuits/scenery/dijon.js"]);   // #5241: a circuit no ADAPTED spec builds
  const draft = ciOutputs(scenery, { neededOnly: true });
  assert.deepEqual(draft.slices.map((r) => r.slice), ["vm-a1", "vm-a2"], "a scenery diff on a pull request runs the two elevation shards only");
  assert.ok(draft.slices.every((r) => r.needed === "true"));
  assert.equal(ciOutputs(scenery).slices.length, NODE_SLICES.length, "a deploy push / the train still emits every row (the reuse check wants expanded rows)");
  const docs = ciOutputs(pick(["docs/TESTING.md"]), { neededOnly: true });
  assert.deepEqual(docs.slices, [], "nothing needed → an empty matrix; ci.yml's node-suites `if:` skips the job on any_node=false");
  assert.equal(docs.any_node, "false");
  const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /NEEDED_ONLY: \$\{\{ github\.event_name == 'pull_request' \}\}/,
    "ci.yml asks for needed rows only on every pull request (CI is the one required check since 2026-10-15)");
  assert.match(ci, /needs\.node-slices\.outputs\.any_node == 'true' \|\| github\.event_name != 'pull_request'/,
    "node-suites skips at the job level only on a pull request with nothing needed");
});

test("SLICE_SCRIPTS mirrors ci.yml's case arms script for script (2026-10-15)", () => {
  // Until 2026-10-15 this table listed the ten riders under vm-b2 while ci.yml
  // ran them on vm-b1: a js/audio diff selected a runner that never ran
  // audio-unit, and nothing said so. Parse the step's `<slice>)` … `;;` arms
  // and compare the `npm run test:*` lines with the table, both ways.
  const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  const at = ci.indexOf("- name: Pure-node unit suites");
  assert.ok(at > 0, "the step exists");
  const step = ci.slice(at).split(/\n      - name: /)[0];
  const arms = {};
  const re = /^\s+(vm-a1|vm-a2|vm-b1|vm-b2|vm-b3|page-a|page-b|slow)\)\n([\s\S]*?)\n\s+;;/gm;
  for (const m of step.matchAll(re)) {
    arms[m[1]] = [...m[2].matchAll(/^\s+npm run (test:[\w-]+)\s*$/gm)].map((x) => x[1]).sort();
  }
  assert.deepEqual(Object.keys(arms).sort(), [...NODE_SLICES].sort(), "one case arm per node slice");
  for (const s of NODE_SLICES) assert.deepEqual(arms[s], [...SLICE_SCRIPTS[s]].sort(), `${s}: ci.yml arm vs SLICE_SCRIPTS`);
  // The ten former `fast`-slice riders ride the three LIGHT rows, never a game-vm-b half.
  for (const script of ["test:net-unit", "test:audio-unit", "test:state-unit", "test:desktop-unit",
    "test:garage-unit", "test:steering-unit", "test:mcp", "test:service-worker", "test:lifecycle-unit", "test:agent-contract"]) {
    const rows = NODE_SLICES.filter((s) => SLICE_SCRIPTS[s].includes(script));
    assert.equal(rows.length, 1, `${script} has one row: ${rows}`);
    assert.ok(["vm-a1", "vm-a2", "slow"].includes(rows[0]), `${script} rides a light row, not ${rows[0]}`);
  }
});

test("a rider's source path selects the row that runs the rider (2026-10-15)", () => {
  const slices = (f) => new Set(pick([f]).slices.keys());
  const owners = testFileOwners();
  // audio-unit rides vm-a1: a js/audio edit must spin vm-a1 and needs no game-vm-b half.
  assert.ok(slices("js/audio/announcer.js").has("vm-a1"));
  // ...and no game-vm-b half by PATH. #5241 G3: the browser plan routes the boot group and drops agent-determinism,
  // dev-tools and persistence as VM-covered; their twins live in game-vm-b2, so vm-b2 is on the matrix for them.
  assert.ok(!slices("js/audio/announcer.js").has("vm-b1"));
  assert.ok(!pick(["js/audio/announcer.js"], { dropped: [] }).slices.has("vm-b2"), "no path rule spins vm-b2 for js/audio");
  assert.match([...pick(["js/audio/announcer.js"]).slices.get("vm-b2")].join(" | "), /VM twin of tests\/specs\/(agent-determinism|dev-tools|persistence)\.spec\.js/);
  assert.ok(owners.get("tests/unit/net-roster.test.mjs")?.has("vm-a1"), "net-unit → vm-a1");
  assert.ok(owners.get("tests/unit/helmets.test.mjs")?.has("vm-a2"), "garage-unit → vm-a2");
  assert.ok(owners.get("tests/unit/key-binds.test.mjs")?.has("slow"), "steering-unit → slow");
  assert.ok(owners.get("tests/unit/service-worker.test.mjs")?.has("slow"), "service-worker → slow");
  // Rider rows with VM twins beside them keep both.
  const net = slices("js/net/handshake.js");
  assert.ok(net.has("vm-a1") && net.has("vm-b1") && net.has("vm-b2"), [...net].join(","));
  const input = slices("js/input/bindings.js");
  assert.ok(input.has("slow") && input.has("vm-b1"), [...input].join(","));
  const xr = slices("js/xr/xr-boot.js");
  assert.ok(xr.has("slow") && !xr.has("vm-b1"), [...xr].join(","));
});

// ---- #5241 G3 / G4: the 20 merged PRs before e808230 (tests/data/gate-sample-2026-11-09.json) ----
import { select } from "../../tools/ci/select-specs.mjs";
import { plan as nodePlan, SCOPED } from "../../tools/ci/node-plan.mjs";
import { guardsRanFiles } from "../../tools/ci/tooling-fast-select.mjs";
import { twinHosts, droppedTwins } from "../../tools/ci/pick-unit-slices.mjs";
const SAMPLE = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/gate-sample-2026-11-09.json"), "utf8"));

test("#5241 G3: on every sampled PR each twin the browser plan dropped has its host slice on the matrix", () => {
  assert.equal(SAMPLE.length, 20);
  let holesBefore = 0;
  for (const { pr, files } of SAMPLE) {
    const present = files.filter((f) => fs.existsSync(path.join(ROOT, f)));
    const dropped = droppedTwins(present);
    const hosts = twinHosts(dropped);
    const before = new Set(pick(present, { dropped: [] }).slices.keys());   // the path RULES alone: the old behaviour
    const after = new Set(pick(present).slices.keys());
    if (hosts.some((h) => !(h.slices || []).some((s) => before.has(s)))) holesBefore++;
    for (const h of hosts) {
      assert.ok(h.slices, `#${pr}: ${h.spec} has a twin in a known slice`);
      assert.ok(h.slices.every((s) => after.has(s)), `#${pr}: ${h.spec} was dropped from the browser plan but ${h.slices} is not on the node matrix`);
    }
  }
  assert.ok(holesBefore >= 11, `the path rules alone left a dropped twin unhosted on ${holesBefore} of 20 (the hunt measured 11)`);
});

test("#5241 G3: node-plan runs the script hosting a dropped twin, and a partition forced only for it runs only it", () => {
  const p = nodePlan(["js/ui/hud.js"], "", undefined, {});
  assert.equal(p.reason, "matched");
  assert.ok(p.run.includes("test:vm-page-a"), "logging.spec.js (boot group, ADAPTED, page-a) ran nowhere on a js/ui diff");
  assert.deepEqual(p.vmPageOnly, ["tests/specs/logging.spec.js"], "page-a is not paid whole for one dropped spec");
  for (const h of twinHosts(droppedTwins(["js/ui/hud.js"]))) for (const sc of h.scripts) {
    if (/^test:(game-vm|vm-page)/.test(sc)) assert.ok(p.run.includes(sc), `${sc} hosts the twin of ${h.spec} and the plan skips it`);
  }
  const routed = nodePlan(["js/physics/aero-zones.js"], "", undefined, {});
  assert.ok(routed.vmPageOnly.includes("tests/specs/physics-fixes.spec.js") && routed.vmPageOnly.includes("tests/specs/logging.spec.js"),
    "a routed partition keeps its whole roster in the filter beside a forced one");
  assert.deepEqual(nodePlan(["js/ui/hud.js"], "", undefined, { dropped: [] }).vmPageOnly, [], "no dropped twin, no filter");
});

test("#5241 G3: the adapted runner honours APEX_VM_PAGE_ONLY and refuses a name that is not ADAPTED", () => {
  // Executed, not text-scanned: the child must refuse the name (a source regex here would pass on a dead branch).
  let threw = "";
  try {
    execFileSync("node", ["--test", "tests/unit/adapted-specs.test.mjs"], { cwd: ROOT, encoding: "utf8", stdio: "pipe",
      // NODE_TEST_CONTEXT must be ABSENT, not empty: node --test inside a test file otherwise skips the file and exits 0.
      env: { ...Object.fromEntries(Object.entries(cleanEnv()).filter(([k]) => k !== "NODE_TEST_CONTEXT")),
        APEX_VM_PAGE_ONLY: ["tests/specs/not-a", "spec.spec.js"].join("-") } });
  } catch (e) { threw = `${e.stdout || ""}${e.stderr || ""}`; }
  assert.match(threw, /not an ADAPTED spec/);
});

test("#5241 G4: js/fx and sw.js route to the spec that exercises them (#5181, #5187, #5188)", () => {
  const ran = (r) => [...r.selected, ...r.oversize, ...(r.overflow || []), ...(r.spill || []), ...(r.overBudgetRun || [])].map((x) => x.file);
  assert.ok(ran(select(undefined, undefined, { files: ["js/fx/skidmarks.js"] })).includes("tests/specs/tlx-probes.spec.js"));
  const sw = select(undefined, undefined, { files: ["sw.js"] });
  assert.ok(ran(sw).includes("tests/specs/perf-sw-cache-hit.spec.js"));
  assert.ok(sw.shards.length > 0, "a sw.js-only diff had an empty browser plan");
  for (const n of [5181, 5187, 5188]) {
    const row = SAMPLE.find((x) => x.pr === n);
    const got = ran(select(undefined, undefined, { files: row.files.filter((f) => fs.existsSync(path.join(ROOT, f))) }));
    assert.ok(got.includes(n === 5181 ? "tests/specs/tlx-probes.spec.js" : "tests/specs/perf-sw-cache-hit.spec.js"), `#${n}`);
  }
});

test("F4 of #3117: the slow guests run on exactly one row whenever slow is scheduled (2026-11-24)", async () => {
  const { PAGE_A_GUESTS, guestsOnPageA } = await import("../../tools/ci/pick-unit-slices.mjs");
  const rows = (o) => Object.entries(o).map(([slice, needed]) => ({ slice, needed }));
  // slow stays their home row (routing, the npm lines, gateNodeSuites); page-a hosts only when both are scheduled.
  assert.deepEqual(PAGE_A_GUESTS.filter((g) => SLICE_SCRIPTS.slow.includes(g)), ["test:mcp", "test:service-worker"]);
  assert.deepEqual([
    rows({ "page-a": "true", slow: "true" }), rows({ slow: "true" }), rows({ "page-a": "false", slow: "true" }),
    rows({ "page-a": "true" }), rows({ "page-a": "true", slow: "false" }), [], undefined,
  ].map(guestsOnPageA), [true, false, false, false, false, false, false]);
  // Behaviour, not a source pin: run the step's own shell for every row with npm and run-group stubbed, against the
  // matrices a PR can produce, and read which row ran each guest.
  const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  const step = ci.slice(ci.indexOf("- name: Pure-node unit suites")).split(/\n      - name: /)[0];
  const body = step.slice(step.indexOf("run: |\n") + 7).split("\n");
  const script = body.slice(0, body.findIndex((l) => l && !l.startsWith(" ".repeat(10)))).map((l) => l.slice(10)).join("\n");
  const tmp = fs.mkdtempSync(path.join(ROOT, "artifacts", "f4-guests-"));
  try {
    fs.mkdirSync(path.join(tmp, "tools/ci"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "bin"));
    fs.writeFileSync(path.join(tmp, "tools/ci/pick-unit-slices.mjs"), `export * from ${JSON.stringify(path.join(ROOT, "tools/ci/pick-unit-slices.mjs"))};\n`);
    fs.writeFileSync(path.join(tmp, "tools/ci/run-group.mjs"), "console.log('RAN ' + process.argv.slice(2).join(' '));\n");
    fs.writeFileSync(path.join(tmp, "bin/npm"), "#!/bin/sh\necho \"RAN $2\"\n", { mode: 0o755 });
    fs.writeFileSync(path.join(tmp, "node-plan.sh"), "planned() { return 0; }\n");
    fs.writeFileSync(path.join(tmp, "step.sh"), script);
    const ran = (matrix, skipTf = "") => Object.fromEntries(matrix.map(({ slice }) => [slice, execFileSync("bash", ["-e", "step.sh"], {
      cwd: tmp, encoding: "utf8",
      env: { ...cleanEnv(), PATH: `${path.join(tmp, "bin")}:${process.env.PATH}`, RUNNER_TEMP: tmp, SLICE: slice, NEEDED: "true",
        SLICE_ROWS: JSON.stringify(matrix), NODE_PLAN_SKIP_TF: skipTf },
    }).split("\n").filter((l) => PAGE_A_GUESTS.some((g) => l.startsWith(`RAN ${g}`)))]));
    const both = rows({ "page-a": "true", slow: "true" });
    assert.deepEqual([ran(both), ran(both, "1"), ran(rows({ slow: "true" }))], [
      { "page-a": ["RAN test:mcp", "RAN test:service-worker"], slow: [] },
      { "page-a": ["RAN test:mcp --skip-tf", "RAN test:service-worker --skip-tf"], slow: [] },
      { slow: ["RAN test:mcp", "RAN test:service-worker"] },
    ]);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// #15407: a tool-only diff ran `guards` alone, so the VM and slow tests importing the tool first ran in the nightly.
// Importers that live only in ci.yml's sweeps jobs, which this node matrix does not schedule.
const SWEEPS_ONLY = { "tests/unit/parts-visual-distinctness.test.mjs": "test:sweeps-parts", "tests/unit/lod-census.test.mjs": "test:sweeps" };

test("#15407: every test importing a check/car/perf/shot tool runs when that tool alone changes", () => {
  const groups = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8")).groups;
  const byTool = new Map();
  for (const name of fs.readdirSync(path.join(ROOT, "tests/unit")).filter((f) => /\.test\.(mjs|cjs|js)$/.test(f))) {
    const src = fs.readFileSync(path.join(ROOT, "tests/unit", name), "utf8");
    for (const [, tool] of src.matchAll(/(?:from\s*|import\s*\(?\s*|require\(\s*)["']\.\.\/\.\.\/(tools\/(?:check|car|perf|shot)\/[^"']+)["']/g)) {
      byTool.set(tool, (byTool.get(tool) || new Set()).add(`tests/unit/${name}`));
    }
  }
  assert.ok(byTool.size > 50, `the walk found ${byTool.size} tools`);
  const holes = [], sweeps = new Set();
  for (const [tool, tests] of byTool) {
    const p = nodePlan([tool], "", undefined, { event: "pull_request" });
    const { slices } = pick([tool], { planRun: p.all ? [] : p.run });
    const ran = new Set(guardsRanFiles([tool], "pull_request").files);
    for (const t of tests) {
      if (ran.has(t)) continue;
      if (SWEEPS_ONLY[t]) { assert.ok(groups[SWEEPS_ONLY[t]].files.includes(t), t); sweeps.add(t); continue; }
      // Both halves: a runner on the matrix whose arm holds the script, and a plan that does not skip the script.
      const runs = [...slices.keys()].some((s) => SLICE_SCRIPTS[s].some((sc) => groups[sc]?.files?.includes(t)
        && (!(sc in SCOPED) || p.run.includes(sc))));
      if (!runs) holes.push(`${tool} → ${t}`);
    }
  }
  assert.deepEqual(holes, []);
  assert.deepEqual([...sweeps].sort(), Object.keys(SWEEPS_ONLY).sort(), "a SWEEPS_ONLY row no import needs is stale");
});

test("#15407: a changed tool spins only the slices that own its importing tests", () => {
  const at = (tool) => {
    const p = nodePlan([tool]);
    // pick() reaches the slice from its own list, not only through node-plan's `run`.
    return { run: p.run, slices: [...pick([tool], { planRun: [] }).slices.keys()].sort() };
  };
  assert.deepEqual(at("tools/check/player-dyn.mjs"), { run: ["test:game-vm-b1"], slices: ["guards", "vm-b1"] });
  assert.deepEqual(at("tools/perf/vm-alloc-census.mjs"), { run: ["test:game-vm-b3"], slices: ["guards", "vm-b3"] });
  assert.deepEqual(at("tools/check/ratchets.mjs"), { run: [], slices: ["guards"] });
});

// Hunt #7147 findings 2 and 3.
test("a changed tests/unit helper selects the slices of the tests that load it", async () => {
  const { pick, helperConsumers } = await import("../../tools/ci/pick-unit-slices.mjs");
  const users = helperConsumers("tests/unit/fake-audio-vm.cjs");
  assert.ok(users.length > 0, "fake-audio-vm.cjs has consumers");
  const got = pick(["tests/unit/fake-audio-vm.cjs"], { dropped: [] }).slices;
  assert.ok(got.has("vm-a1"), "audio-unit consumers run on vm-a1");
  assert.ok(got.size > 1, "more than guards alone");
});

test("a helper nobody loads selects every slice", async () => {
  const { pick, SLICES } = await import("../../tools/ci/pick-unit-slices.mjs");
  const got = pick(["tests/unit/" + "orphan-helper.cjs"], { dropped: [], helperConsumers: () => [] }).slices;
  assert.deepEqual([...got.keys()].sort(), [...SLICES].sort());
});

test("changedFiles refuses when no deploy merge-base resolves (never HEAD)", async () => {
  const { changedFiles } = await import("../../tools/ci/pick-unit-slices.mjs");
  assert.throws(() => changedFiles([], { resolveBase: () => null }), /no deploy base/);
  const seen = [];
  const got = changedFiles([], { resolveBase: () => ({ sha: "abc" }), changedWithUntracked: (b) => { seen.push(b); return ["x.js"]; } });
  assert.deepEqual(got, ["x.js"]);
  assert.deepEqual(seen, ["abc"]);
});

// #15439: a changed circuit meets its limits on the draft, not first on the ready run or in the train.
test("#15439: a draft runs the limit suites for its changed circuits, and nothing without a circuit or engine change", async () => {
  const { draftCircuitPlan } = await import("../../tools/ci/pick-unit-slices.mjs");
  const { DRAFT_CIRCUIT_SUITES } = await import("../../tools/ci/geometry-paths.mjs");
  const plan = (...files) => {
    const p = draftCircuitPlan(files);
    return [p.circuits.join(), p.suites.map((s) => s.replace(/^tests\/unit\/|\.test\.mjs$/g, "")).join()];
  };
  assert.deepEqual(plan("js/circuits/scenery/spa.js"), ["spa", "props-tri-ratchet,lod-census,props-hi-detail,track-detail"], "facade-surface and the road guard build no spa");
  assert.deepEqual(plan("js/circuits/monza.js"), ["monza", "props-tri-ratchet,lod-census,baked-model-road-guard,props-hi-detail,track-detail"]);
  assert.deepEqual(plan("js/circuits/scenery/monaco.js"), ["monaco", "props-tri-ratchet,lod-census,facade-surface,props-hi-detail,track-detail"]);
  // A mixed diff still names its circuits (#15327 also edited tests).
  assert.equal(plan("js/circuits/jeddah.js", "js/ui/hud.js", "tests/unit/flyby-shots.test.mjs")[0], "jeddah");
  // The engine moves every circuit (#15324 redded track-detail's monza pin with no circuit file changed): the fixed pins only.
  assert.deepEqual(plan("js/track/scenery/structures.js"), ["", "baked-model-road-guard,facade-surface,props-hi-detail,track-detail"]);
  for (const files of [["js/ui/hud.js"], ["docs/TESTING.md"], ["tools/ci/pick-unit-slices.mjs"], ["tools/track/props-tris.cjs"], []])
    assert.deepEqual(plan(...files), ["", ""], `${files} changes no circuit`);
  // A deleted circuit has nothing to build, and APEX_CIRCUITS naming only it makes the audit CLIs throw.
  assert.deepEqual(draftCircuitPlan(["js/circuits/spa.js"], undefined, { roster: ["monza"] }), { circuits: [], suites: [] });
  // run-group refuses a name outside its group.
  const sweeps = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8")).groups["test:sweeps"].files;
  assert.deepEqual([...DRAFT_CIRCUIT_SUITES.scoped, ...DRAFT_CIRCUIT_SUITES.fixed].filter((f) => !sweeps.includes(f)), []);
});

test("#15439: the CLI prints the draft plan as job outputs", () => {
  const out = execFileSync("node", ["tools/ci/pick-unit-slices.mjs", "--draft-circuits", "js/circuits/spa.js"], { cwd: ROOT, encoding: "utf8" });
  assert.deepEqual(out.split("\n").map((l) => l.split(",")[0]), ["circuit_suites=tests/unit/props-tri-ratchet.test.mjs", "circuit_ids=spa", ""]);
});
