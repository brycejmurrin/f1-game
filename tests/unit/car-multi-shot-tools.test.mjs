/* car-multi-shot-tools.test.mjs — one Chromium, many car/garage angles.
 *
 * render-car used to only allow a single --az custom, and page.screenshot hung
 * under SwiftShader. garage-angles walked presets but ignored soft-present.
 * Pin the multi-shot CLI surface and the soft-capture path (one Chromium).
 *
 * Run: node --test tests/unit/car-multi-shot-tools.test.mjs
 * (also listed in tests/groups.json → tooling-fast / docs/TESTING.md coverage)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import vm from "node:vm";
import { TARGETS, CAM_ALIAS, STATIONS, FIELD_STATIONS } from "../../tools/shot/lib/garage-camera-catalog.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";

import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const code = (p) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
const cameraCatalogCode = () => {
  const cli = code("tools/shot/garage-angles.mjs");
  assert.match(cli, /import \{ TARGETS, CAM_ALIAS, STATIONS, FIELD_STATIONS \} from "\.\/lib\/garage-camera-catalog\.mjs"/,
    "the CLI imports the canonical browser-free camera tables");
  assert.doesNotMatch(cli, /const (?:TARGETS|CAM_ALIAS|STATIONS|FIELD_STATIONS) = \{/,
    "the CLI must not shadow the canonical camera tables");
  return code("tools/shot/lib/garage-camera-catalog.mjs");
};

test("render-car has a spine preset and repeatable --shot customs", () => {
  const src = code("tools/car/render-car.mjs");
  assert.match(src, /spine:\s*\[/, "preset=spine must exist for crown/flank multi-shot");
  assert.match(src, /SHOT_ARGS/, "repeatable --shot=label,az,el,dist in one Chromium");
  assert.match(src, /screenshotPresentedCanvas/, "capture uses shared soft→CDP helper");
  assert.match(src, /preferView:\s*true/, "carview prefers #view soft canvas");
  assert.doesNotMatch(src, /page\.screenshot\(/, "no raw page.screenshot — fonts hang under SwiftShader");
  // #2174: the private findChromium missed chrome-linux64 and system installs;
  // tools/lib/chromium-path.mjs covers every layout incl. the headless shell.
  assert.match(src, /chromiumPath\(\)/, "browser discovery goes through tools/lib/chromium-path.mjs");
  assert.doesNotMatch(src, /function findChromium/, "no private copy of browser discovery");
  assert.match(src, /await mutateCaptureScene\(page,/, "camera changes mark the requested scene");
  assert.match(src, /await awaitCaptureReady\(page,[\s\S]*?await captureCanvas\(dest\)/,
    "capture must await the marked scene before reading its pixels");
  assert.doesNotMatch(src, /waitForTimeout\(/, "a stalled renderer cannot pass through a timed fallback");
});

test("render-car walks a team LIST in one browser, and grids the sheet by team", () => {
  const src = code("tools/car/render-car.mjs");
  // The livery FIELD overrides exist to sweep one design across cars ("does
  // spineLogo=wrap read on every team?"), but --team was singular, so that
  // sweep was still one Chromium boot and one contact sheet PER TEAM.
  assert.match(src, /raw === 'all'/, "--team=all must expand to the whole roster");
  assert.match(src, /ROSTER_IDS/, "the roster comes from js/data/teams.js, never a hard-coded list");
  assert.doesNotMatch(src, /\[\s*'mercedes',\s*'ferrari'/, "no copy of the grid inside the tool");
  assert.match(src, /MULTI_TEAM/, "the walk has to be distinguishable from a single-team run");
  // Team is the OUTER loop and only re-set when it CHANGES: CARVIEW.set({team})
  // rebuilds the car, so re-sending it every shot pays that per camera move.
  assert.match(src, /s\.team !== renderedTeam \? \{ team: s\.team, livery:/,
    "team must be sent only on change, not on every shot");
  assert.match(src, /assertSafePathToken\(t, 'team'\)/, "every id in the list is still a path token");
});

test("garage-angles defaults to spine group and soft-captures via probe helpers", () => {
  const src = code("tools/shot/garage-angles.mjs");
  assert.match(src, /if \(preset && preset\.views != null && !argvHas\("--views"\)\) return preset\.views/,
    "preset views win over multi-team rollup default");
  assert.match(src, /if \(rollupOnly && !argvHas\("--views"\)\) return rollupViewFlag \|\| "side"/,
    "multi-team rollup defaults to one view unless --full-views or a preset");
  assert.match(src, /await awaitCaptureReady\(page, \{ timeoutMs: 60000, pauseRender: true \}\);\s*const shot = await screenshotGameCanvas\(page, png, \{\s*skipAwait: true/,
    "one strict present barrier precedes capture, then the duplicate wait is skipped");
  assert.match(src, /openGarage/, "must reuse openGarage retries, not a one-shot mb-garage click");
  assert.match(src, /settleGarage/, "settle soft-present between presets");
  // The WALK never reloads (openGarage pins the team live); only the --serve /
  // --watch session does, on purpose, to pick up an edited painter.
  const walkBody = src.slice(src.indexOf("async function walk("), src.indexOf("async function serveSession"));
  assert.doesNotMatch(walkBody, /page\.reload\(/, "no second boot — openGarage pins the team live");
  assert.match(src.slice(src.indexOf("async function serveSession")), /page\.reload\(/, "the session reloads to serve the edited tree");
  assert.doesNotMatch(src, /page\.screenshot\(\s*\{\s*path:\s*png/,
    "no raw page.screenshot — that hung under SwiftShader");
});

test("garage-angles --aero walks same-camera corner/straight without stealing the view", () => {
  const src = code("tools/shot/garage-angles.mjs");
  assert.match(src, /"--aero"/, "--aero is an OWN_FLAG, not a livery field");
  assert.match(src, /function parseAero/, "corner/straight aliases");
  assert.match(src, /keepCam:\s*true/, "setSetupAero must not steal wingRear after framing");
  assert.match(src, /aero\$\{cap\(c\.aero\.key\)\}/, "filename encodes the mode");
  const r = spawnSync(process.execPath, [
    "tools/shot/garage-angles.mjs", "--plan", "--json",
    "--views=wingRear", "--aero=corner,straight", "--team=ferrari",
  ], { cwd: ROOT, encoding: "utf8", timeout: 8000 });
  assert.equal(r.status, 0, r.stderr);
  const plan = JSON.parse(r.stdout);
  assert.deepEqual(plan.cams.map((c) => c.key), ["wingRear_aeroCorner", "wingRear_aeroStraight"]);
  assert.equal(plan.cams[0].aero.on, false);
  assert.equal(plan.cams[1].aero.on, true);
  assert.equal(plan.shotCount, 2);
});

test("garage-angles --resume skips a team only when every requested shot passed its check (#15399)", (t) => {
  const dir = mkTmpDir("garage-resume-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const plan = (...extra) => {
    const r = spawnSync(process.execPath, ["tools/shot/garage-angles.mjs", "--plan", "--resume", ...extra, "--views=side,front",
      "--team=ferrari", `--out=${dir}`], { cwd: ROOT, encoding: "utf8", timeout: 8000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).resume;
  };
  const files = ["ferrari-default-side.png", "ferrari-default-front.png"];
  const shoot = (label, ...extra) => assert.deepEqual(plan(...extra).shoot, ["ferrari"], label);
  const { owed } = plan();
  assert.equal(owed.length, 2);
  fs.writeFileSync(path.join(dir, files[0]), "");
  shoot("a lone empty PNG is no finished team");
  for (const f of files) fs.writeFileSync(path.join(dir, f), "png");
  shoot("pictures on disk that never passed do not count");
  const ledger = (n) => fs.writeFileSync(path.join(dir, "resume.json"),
    JSON.stringify({ passed: Object.fromEntries(owed.slice(0, n).map((key, i) => [files[i], key])) }));
  ledger(1);
  assert.deepEqual(plan().owed, [owed[1]], "camera 1 alone is not the team");
  ledger(2);
  assert.deepEqual(plan(), { skip: ["ferrari"], shoot: [], owed: [] }, "every camera passed");
  shoot("a new camera is owed", "--views=side,front,rear");
  shoot("another crop is another picture", "--crop=0,0,0.5,0.5");
  assert.equal(plan("--dpr=1,2").owed.length, 2, "each scale factor is owed");
  fs.rmSync(path.join(dir, files[0]));
  shoot("a deleted picture is owed");

  assert.match(code("tools/shot/garage-angles.mjs"),
    /markShot\(png, null\);[\s\S]*screenshotGameCanvas\(page, png[\s\S]*if \(gate\.ok\)[\s\S]*markShot\(png, capOpts\.key\)[\s\S]*the bay never rendered/,
    "a shot drops its old pass, is taken, and passes only inside the gate");
});

test("garage-angles --help exits 0 without launching Chromium", () => {
  // Regression 2026-10-01: bare --help was silently ignored and ran the
  // default McLaren spine shoot (~2.5 min). Must stay side-effect-free.
  const r = spawnSync(process.execPath, ["tools/shot/garage-angles.mjs", "--help"], {
    cwd: ROOT, encoding: "utf8", timeout: 8000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /--plan/);
  assert.match(r.stdout, /spine/);
  assert.doesNotMatch(r.stdout, /shot |wrote \d+ angle/i);
});

test("settleGarage batches steps in one evaluate", () => {
  const src = code("tools/shot/probe-page.mjs");
  const fn = src.slice(src.indexOf("export async function settleGarage"),
    src.indexOf("export async function settleGarage") + 900);
  assert.match(fn, /for \(let i = 0; i < count; i\+\+\)/, "N steps in one page.evaluate");
  assert.doesNotMatch(fn, /for \(let i = 0; i < frames; i\+\+\)[\s\S]*page\.evaluate\(\(\) => window\.__apex\.step/,
    "must not round-trip once per frame");
});

test("openGarage pins store.team as a numeric index", () => {
  const src = code("tools/shot/probe-page.mjs");
  const fn = src.slice(src.indexOf("function enterGarage"),
    src.indexOf("function enterGarage") + 1800);
  assert.match(fn, /S\.set\("team",\s*idx\)/, "store.team is the roster INDEX");
  assert.doesNotMatch(fn, /S\.set\("team",\s*t\.id\)/, "never write a team id string into store.team");
  assert.match(src, /installProbeInit/, "team pin for #mb-garage is installProbeInit before goto");
});

test("screenshotPresentedCanvas is soft-first then optional timed CDP", () => {
  const src = code("tools/shot/probe-page.mjs");
  assert.match(src, /export async function readSoftCanvasBytes/, "shared soft helper");
  const softFn = src.slice(src.indexOf("export async function readSoftCanvasBytes"),
    src.indexOf("export async function screenshotPresentedCanvas"));
  assert.match(softFn, /getElementById\("game"\)/,
    "Desktop Chrome fallback reads #game after freeze when soft is unarmed");
  const presented = src.slice(src.indexOf("export async function screenshotPresentedCanvas"),
    src.indexOf("export async function screenshotGameCanvas"));
  assert.match(presented, /readSoftCanvasBytes/, "soft path before CDP");
  assert.match(presented, /Page\.captureScreenshot/, "CDP fallback");
  assert.match(presented, /opts\.timeout != null/, "CDP race only when caller sets timeout");
  assert.match(presented, /via:\s*"cdp"/, "via reports capture path");
  assert.doesNotMatch(presented, /page\.screenshot/, "never Playwright screenshot API");
});

test("screenshotGameCanvas prefers #game-soft before freezing for CDP", () => {
  const src = code("tools/shot/probe-page.mjs");
  const fn = src.slice(src.indexOf("export async function screenshotGameCanvas"),
    src.indexOf("export async function screenshotGameCanvas") + 2200);
  const soft = fn.indexOf("readSoftCanvasBytes");
  const freeze = fn.indexOf("headless(true)");
  assert.ok(soft >= 0, "soft overlay path present");
  assert.ok(freeze < 0 || freeze > soft, "page-clip freeze is fallback after soft path");
  assert.match(fn, /forceCdp:\s*true/, "CDP leg skips soft retry after freeze");
});

test("carshot uses native pixels or soft→CDP with a proportional centre crop", () => {
  const src = code("tools/car/carshot.mjs");
  assert.match(src, /screenshotPresentedCanvas/, "shared capture helper");
  assert.match(src, /screenshotNativeCanvas/, "native Three.js reads the presented renderer buffer");
  assert.match(src, /x:\s*width \* 96 \/ 480, y:\s*height \* 40 \/ 270, width:\s*width \* 288 \/ 480, height:\s*height \* 190 \/ 270/,
    "keeps the tiny centre crop proportions when the viewport changes");
  assert.match(src, /if \(!pixels\.meaningful\)/, "black or HUD-only output fails the capture");
  assert.doesNotMatch(src, /page\.screenshot\(/, "no raw page.screenshot");
});

test("garage-angles walks any Liveries.FIELDS axis, not two hard-coded ones", () => {
  // `--spine-logo=wrap` alone used to be a silent no-op: the walk was gated on
  // spineSides.length, so with only a crown named it fell through to the LIVERY
  // branch, shot the team default, tagged the frames `default` and exited 0. A
  // crown design could be signed off "checked in the garage" without ever
  // reaching the car — and the JSON sidecar still recorded the crown, because
  // that is the CONFIG, not what was painted.
  //
  // The fix generalised it rather than adding a second special case: any
  // --name=value that is not one of the tool's OWN flags is a livery field, the
  // axes given are walked as a CARTESIAN PRODUCT, and the field name is checked
  // in-page against Liveries.FIELDS. Two hard-coded axes against a livery system
  // with 33 fields is what left the garage unable to answer a fin, a cover or a
  // tint question at all.
  const src = code("tools/shot/garage-angles.mjs");
  assert.match(src, /OWN_FLAGS/, "the tool's own flags must be an explicit set");
  assert.match(src, /axes\.reduce/, "multiple axes walk their cartesian product");
  assert.doesNotMatch(src, /const designs = spineSides\.length\s*\n?\s*\?/,
    "the spineSide-only gate must not return");
  assert.match(src, /Liveries\.FIELDS/,
    "field names validate against Liveries' own list, not a copy that drifts");
  for (const legacy of ["--spine-side", "--spine-logo"]) {
    assert.ok(src.includes(`flag("${legacy}"`), `${legacy} must keep working as an alias`);
  }
});

test("liveries.js publishes ONE field list and forTeam consumes it", () => {
  // render-car carried a hand-copied 23 of these 33, so crestInk, bandTint2,
  // plateTint, plateInk and the tint rows were unreachable from every shot tool.
  const src = read("js/car/liveries.js");
  assert.match(src, /const FIELDS = \[/, "the whitelist must be a named const");
  assert.match(src, /for \(const k of FIELDS\)/, "forTeam must consume that const");
  assert.match(src, /return \{[^}]*\bFIELDS\b/, "and it must be exported on the global");
  const list = /const FIELDS = \[([\s\S]*?)\];/.exec(src)[1];
  for (const k of ["spineLogo", "spineSide", "finShape", "cover", "sunTint", "plateTint"]) {
    assert.ok(list.includes(`"${k}"`), `FIELDS must still carry ${k}`);
  }
  assert.equal(list.includes('"crestInk"'), false, "crestInk left the paint sheet / FIELDS");
  assert.equal(list.includes('"plateInk"'), false, "plateInk left the paint sheet / FIELDS");
  assert.equal(list.includes('"ridgeTint"'), false, "ridgeTint folded into spineTint");
  assert.equal(list.includes('"airboxTint"'), false, "airboxTint folded into cover");
});

test("garage-angles labels frames and can A/B a ref without touching the tree", () => {
  // A directory of bare frames is unreadable an hour later: three separate
  // compositors got hand-rolled in one session just to tell which car was which.
  // And that session's A/B was done by checking the old file OUT into the
  // working tree, which races anything else running and loses the diff if the
  // run dies — startStaticServer's `route` hook serves the ref's blobs from
  // memory instead, which is the reason that hook exists.
  const src = code("tools/shot/garage-angles.mjs");
  assert.match(src, /function labelPng/, "every frame gets a caption bar burned under it");
  assert.match(src, /function writeSheet/, "a run writes a labelled contact sheet");
  assert.match(src, /startStaticServer\(process\.cwd\(\), \{ route: blobRoute/,
    "--against must serve the ref through the harness route hook");
  assert.doesNotMatch(src, /"checkout"/,
    "--against must never check the ref out into the working tree");
  assert.match(src, /"absent at ref"/,
    "a file missing at the ref must 404, not fall through to the working tree");
});

test("garage-angles reports per-phase timing and reads the loadavg", () => {
  // One total number cannot separate a slow tool from a busy box: the same
  // two-shot walk measured 240.9s and 286.4s on consecutive teams here.
  const src = code("tools/shot/garage-angles.mjs");
  assert.match(src, /ms: \{ settle: settleMs, capture: capMs, gate: gateMs, tries \}/,
    "each shot records settle/capture/gate separately");
  assert.match(src, /loadavg/, "the run must read and report the loadavg");
  assert.match(src, /for \(const teamId of workTeams\)/,
    "teams walk inside ONE browser — boot was being paid per team");
});

test("a preset is a bundle of plain flags, and a named camera is parameters", () => {
  // Presets used to BE the vocabulary: a question they did not ask meant
  // editing the tool, and two survey framings (bay / bayFront) were pushed
  // into production SP_VIEWS just so this tool could name them. Now every
  // preset key is a plain flag and every named camera is an az/el/dist bundle,
  // so a preset is a starting point you can sweep away from.
  const src = code("tools/shot/garage-angles.mjs");
  assert.match(src, /const PRESETS = \{/, "purpose presets like render-car");
  const cameras = cameraCatalogCode();
  assert.match(cameras, /export const CAM_ALIAS = \{/, "named cameras are a canonical table of parameter bundles");
  assert.match(cameras, /bay:\s*"hero:0\.68pi/, "bay = a base view plus an absolute orbit");
  assert.match(cameras, /bayFront:\s*"front:0\.32pi/, "bayFront = the opposite diagonal");
  const aliases = JSON.parse(execFileSync(process.execPath,
    ["tools/shot/garage-angles.mjs", "--plan", "--team=ferrari", "--views=bay,bayFront"],
    { cwd: ROOT, encoding: "utf8" }));
  assert.deepEqual(aliases.cams.map(({ key, view, el, dist }) => ({ key, view, el, dist })),
    [{ key: "bay", view: "hero", el: 0.26, dist: 9.2 }, { key: "bayFront", view: "front", el: 0.28, dist: 9.4 }],
    "the CLI consumes the canonical named-camera parameter bundles");
  assert.ok(Math.abs(aliases.cams[0].az - 0.68 * Math.PI) < 1e-9);
  assert.ok(Math.abs(aliases.cams[1].az - 0.32 * Math.PI) < 1e-9);
  assert.match(src, /function aliasKey/, "a modified named camera gets its own file name");
  for (const f of ["--az-nudge", "--el-nudge", "--logos", "--site"]) {
    assert.ok(src.includes(`"${f}"`), `${f} must be one of the tool's OWN flags`);
  }
  assert.match(src, /clearLogos/, "applyDesign honours logos=default");
  assert.match(src, /delete liv\.logo;/, "logos=default strips the authored mark rows");
  assert.match(src, /argvHas\("--site"\) \|\| argvHas\("--cdn"\)/,
    "--site/--cdn opens github.io; --live is gallery-only");
  assert.match(src, /argvHas\("--plan"\)/, "--plan prints the matrix without booting");
  assert.match(src, /liverySettle/, "livery/design apply uses --settle");
  assert.match(src, /viewSettle/, "camera-only moves use --view-settle");
  assert.match(src, /keepPage: !!againstRef/, "--against reuses the page for pass B");
  assert.match(src, /argvHas\("--live"\)/, "--live writes auto-refresh live.html after each shot");
  assert.doesNotMatch(src, /if \(doLive && !againstRef\)/,
    "--live must not switch gameUrl to the CDN (that is --site)");
});

test("garageFrame takes an absolute camera, not only counted clicks", () => {
  const src = code("js/agent/apex-cam.js");
  const at = src.indexOf("garageFrame(view, opts)");
  assert.ok(at > 0, "garageFrame hook must exist");
  const body = src.slice(at, at + 2800);
  assert.match(body, /azNudge/, "UI left/right click counts");
  assert.match(body, /elNudge/, "UI up/down click counts");
  assert.match(body, /nudgeAz/, "their nudgeAz / nudgeEl aliases keep working");
  assert.match(body, /num\(o\.az\) != null/, "absolute az applied after the preset");
  assert.match(body, /num\(o\.el\) != null/, "absolute el applied after the preset");
  assert.match(body, /o\.dist \/ G\.setupCam\.dist/,
    "absolute dist goes through the game's own zoom clamp");
  assert.match(body, /view !== "free"/, "`free` keeps the camera the last call left");
  assert.match(body, /nudgeSetupCam/, "orbit goes through G.setupCam.nudgeSetupCam");
});

test("every garage camera preset is one a PLAYER can reach", () => {
  // A survey framing is not a game preset. `bay` / `bayFront` were added to
  // SP_VIEWS with no #cs-stack button — production data carrying a shot tool's
  // camera — and with absolute az/el/dist in garageFrame they are parameters
  // (garage-angles CAM_ALIAS). So: everything in SP_VIEWS has a button, and
  // the tool's named cameras are not in SP_VIEWS at all.
  const game = code("js/garage/setup-camera.js");
  const block = /const SP_VIEWS = \{([\s\S]*?)\n\};/.exec(game);
  assert.ok(block, "SP_VIEWS must still be a named const");
  const presets = [...block[1].matchAll(/^\s{2}([A-Za-z]+):\s*\{/gm)].map((m) => m[1]);
  assert.ok(presets.length >= 7, `expected the shipped camera stack, got ${presets.join(",")}`);
  const shell = read("index.html");
  const buttons = new Set([...shell.matchAll(/data-cs-view="([A-Za-z]+)"/g)].map((m) => m[1]));
  for (const p of presets) {
    assert.ok(buttons.has(p), `SP_VIEWS.${p} has no #cs-stack button — a tool camera belongs in CAM_ALIAS`);
  }
  cameraCatalogCode();
  assert.ok(Object.keys(CAM_ALIAS).length, "the canonical tool catalog must own its survey framings");
  for (const name of Object.keys(CAM_ALIAS)) {
    assert.ok(!presets.includes(name), `${name} is a tool camera and must not be in SP_VIEWS`);
  }
});

test("garage-angles multi-team rollup uses __apex fast path from PR #96 port", () => {
  const src = code("tools/shot/garage-angles.mjs");
  assert.match(src, /buildTeamRollup/, "writes all-teams rollup contact sheet");
  assert.match(src, /garageTeam/, "fast path switches teams via store hook");
  assert.match(src, /garageFrame/, "fast path frames via store hook");
  assert.match(src, /argvHas\("--reset"\)/, "--reset clears output dir");
  assert.match(src, /argvHas\("--resume"\)/, "--resume skips finished teams");
  assert.match(src, /argvHas\("--oracle"\)/, "--oracle labels flank occlusion on rollup");
});

test("garage-angles walks CAMERAS as lists — views × az × el × dist × zoom × pan × viewport", () => {
  // Five presets were the whole camera vocabulary: a question the presets did
  // not ask (a 60-degree flank, a phone-landscape canvas, a tighter distance)
  // meant editing the tool. Every camera number is a list now, walked as a
  // product with the named views, and `--cam` names whole cameras; the hook
  // takes absolute az/el/dist so the tool is not limited to counted clicks.
  const src = code("tools/shot/garage-angles.mjs");
  for (const f of ["--az", "--el", "--dist", "--cam", "--viewport", "--crop", "--name", "--design", "--zip", "--base"]) {
    assert.ok(src.includes(`"${f}"`), `${f} must be one of the tool's OWN flags`);
  }
  assert.match(src, /part\.<category>|startsWith\("part\."\)/, "--part.<category> axes fit catalog parts in-page");
  const hook = read("js/agent/apex-cam.js");
  assert.match(hook, /garageFrame\(view, opts\)[\s\S]*?view !== "free"/, "garageFrame's `free` view keeps the current camera");
  // BEHAVIOUR, not just text: --plan builds the matrix without a browser.
  const plan = (args) => JSON.parse(execFileSync("node",
    ["tools/shot/garage-angles.mjs", "--plan", "--team=ferrari", ...args], { cwd: ROOT, encoding: "utf8" }));
  const p = plan(["--views=side", "--az=60deg,90deg", "--el=0.2", "--zoom=6,4", "--pan=2,0;4,0", "--viewport=1280x720,844x390"]);
  assert.equal(p.cams.length, 8, "2 az × 1 el × 2 zoom × 2 pan");
  assert.equal(p.viewports.length, 2);
  assert.equal(p.shotCount, 8 * 2, "one livery × 8 cams × 2 viewports");
  assert.ok(p.cams.every((c) => Math.abs(c.el - 0.2) < 1e-9), "el is applied to every camera");
  assert.ok(p.cams.some((c) => Math.abs(c.az - Math.PI / 3) < 1e-9), "60deg parses to radians");
  const q = plan(["--views=side", "--cam=free:1.2,0.3,7;rear:180deg,0.4"]);
  assert.equal(q.cams.length, 3, "the base view plus two explicit cameras");
  assert.deepEqual(q.cams.map((c) => c.view), ["side", "free", "rear"]);
  assert.equal(q.cams[1].dist, 7);
  const z = plan(["--spineLogo=wrap,saddle", "--part.engine=turbo,stock", "--zip"]);
  assert.deepEqual(z.designs, [{ spineLogo: "wrap", "part.engine": "turbo" }, { spineLogo: "saddle", "part.engine": "stock" }],
    "--zip pairs the axes index-wise");
  const legacy = plan(["--preset=mark", "--logo=#00ffcc"]);
  assert.deepEqual(legacy.cams.map((c) => c.key), ["front_z6_p4x0", "side_z6_p4x0", "rear_z6_p4x0"],
    "a preset is a starting point: its views, zoom and pan survive as camera keys");
  assert.deepEqual(legacy.designs, [{ finBadge: "logo", logo: "#00ffcc" }], "a preset's livery keys stay axes");
  const plain = plan(["--views=side"]);
  assert.deepEqual(plain.cams.map((c) => c.key), ["side"], "no camera axes: the old `<team>-<tag>-<view>` name");
});

test("garage-angles: ranges, targets, lamps, seats, DPR, `all`, base lists and a budget are all axes", () => {
  // The camera vocabulary stopped being presets: every number is a list, a
  // list takes a range, the orbit can LOOK at a named point, the inspection
  // lamp and the driver seat walk like any other axis, and the plan refuses a
  // matrix that will not fit a budget — before a browser boots.
  const src = code("tools/shot/garage-angles.mjs");
  for (const f of ["--target", "--lamp", "--dpr", "--budget", "--baseline", "--oracle"]) {
    assert.ok(src.includes(`"${f}"`) || src.includes(`argvHas("${f}")`), `${f} must be a flag the tool owns`);
  }
  assert.match(cameraCatalogCode(), /export const TARGETS = \{/, "named look-at points are a canonical TOOL table");
  assert.deepEqual(TARGETS.crown, [0, 0.95, -0.55]);
  assert.match(src, /function pixelDiff/, "an A/B is a changed-pixel fraction, not only a pair sheet");
  assert.match(src, /function writeMatrixSheet/, "rows × cameras contact sheet");
  assert.match(src, /oracleHiddenPct\(teamId,/, "occlusion is recorded per SHOT, not only on rollups");
  const hook = read("js/agent/apex-cam.js");
  assert.match(hook, /G\.setupCam\.setSetupAim\(o\.target\.map\(Number\)\)/, "garageFrame aims the orbit at a car-space point");
  assert.match(hook, /GarageScene\.spot\(o\.lamp \|\| null\)/, "garageFrame aims the lamp");
  assert.match(hook, /garageTeam\(id, seatWanted\)/, "garageTeam takes a seat");
  const plan = (args) => JSON.parse(execFileSync("node",
    ["tools/shot/garage-angles.mjs", "--plan", "--team=ferrari", ...args], { cwd: ROOT, encoding: "utf8" }));
  const r = plan(["--views=side", "--az=50deg..130deg:5"]);
  assert.deepEqual(r.cams.map((c) => c.key), ["side_az50", "side_az70", "side_az90", "side_az110", "side_az130"],
    "a range expands to evenly spaced values, inclusive");
  const t = plan(["--views=side", "--target=crown,wall", "--lamp=side,off"]);
  assert.deepEqual(t.cams.map((c) => c.key),
    ["side_atCrown_lampSide", "side_atCrown_lampOff", "side_atWall_lampSide", "side_atWall_lampOff"],
    "targets × lamps multiply into the camera matrix with readable keys");
  assert.deepEqual(t.cams[0].target.at, [0, 0.95, -0.55], "a named target resolves to car-space metres");
  const all = plan(["--views=side", "--spineSide=all"]);
  assert.ok(all.designs.length >= 12 && all.designs.every((d) => d.spineSide), "`all` expands an enum axis to its real list");
  const seats = plan(["--views=side", "--driver=all", "--base=default,rb_white", "--spineLogo=wrap"]);
  assert.deepEqual(seats.designs, [{ driver: "0", spineLogo: "wrap" }, { driver: "1", spineLogo: "wrap" }]);
  assert.equal(seats.shotCount, 4, "2 seats × 2 base liveries × 1 camera");
  const dpr = plan(["--views=side", "--dpr=1,2", "--viewport=1280x720,844x390"]);
  assert.equal(dpr.shotCount, 4, "DPR and viewport are both axes");
  const big = plan(["--team=all", "--views=all", "--az=0..2pi:12", "--budget=10m"]);
  assert.equal(big.overBudget, true, "the plan flags a matrix the budget cannot hold");
  assert.equal(plan(["--views=side", "--budget=10m"]).overBudget, false);
});

test("garage-angles: stations, field→station picking, pairs, flat art, a free camera and a session", () => {
  // A camera bundle keyed to a PART composes with every axis; a design walk
  // with no camera shoots where its fields are visible; a pair is scored in
  // one run with an overlay; the player's orbit floors can be lifted for a
  // dev shot; and the browser can stay open for a design loop.
  const src = code("tools/shot/garage-angles.mjs");
  const cameras = cameraCatalogCode();
  assert.match(cameras, /export const STATIONS = \{/, "stations are a canonical TOOL table");
  assert.match(cameras, /export const FIELD_STATIONS = \{/, "canonical fields know which station shows them");
  assert.deepEqual(FIELD_STATIONS.spineLogo, ["spineTop"]);
  assert.deepEqual(STATIONS.spineTop.target, [0, 0.9, -0.85]);
  for (const f of ["--station", "--pair", "--flat", "--eye", "--look", "--path", "--clamp", "--serve", "--watch"]) {
    assert.ok(src.includes(`"${f}"`) || src.includes(`argvHas("${f}")`), `${f} must be a flag the tool owns`);
  }
  assert.match(src, /async function serveSession/, "--serve is a JSON-lines session on ONE browser");
  assert.match(src, /async function writePairs/, "pairs get a Δ% AND a diff overlay");
  assert.match(src, /async function finishRun/, "the run tail is re-runnable for --watch");
  const hook = read("js/agent/apex-cam.js");
  assert.match(hook, /G\.setupCam\.setSetupFree\(o\.clamp === false\)/, "clamp:false lifts the player's floors for a dev shot");
  assert.match(hook, /el: Math\.asin\(/, "an explicit eye becomes the orbit's own terms");
  const game = read("js/game.js");
  assert.match(game, /get setupCam\(\) \{ return setupCam; \}/, "the façade exposes the setup camera");
  const cam = read("js/garage/setup-camera.js");
  assert.match(cam, /setupPreviewFree = false;   \/\/ a preset is the player's range again/, "a preset restores the player's clamps");
  assert.match(cam, /clamp\(setupPreviewEl \+ dEl, spElMin\(\), SP_EL_MAX\)/, "the nudge path clamps through the free-aware floor");
  assert.match(read("types/game-ctx.d.ts"), /setSetupFree: \(on: boolean\) => void/);
  const plan = (args) => JSON.parse(execFileSync("node",
    ["tools/shot/garage-angles.mjs", "--plan", "--team=ferrari", ...args], { cwd: ROOT, encoding: "utf8" }));
  const st = plan(["--station=spineTop", "--az=150deg,170deg"]);
  assert.deepEqual(st.cams.map((c) => c.key), ["spineTop_az150", "spineTop_az170"], "a station is a base the axes override");
  assert.deepEqual(st.cams[0].target.at, [0, 0.9, -0.85], "the crown station looks at the middle of the cover");
  assert.equal(st.cams[0].lamp, "off");
  assert.equal(st.cams[0].clamp, false, "a station inside the player's 4.6 m floor lifts the clamp for itself");
  const auto = plan(["--spineLogo=wrap,saddle"]);
  assert.deepEqual(auto.cams.map((c) => c.key), ["spineTop"], "a crown design with no camera shoots the crown station, not `side`");
  assert.deepEqual(auto.stationsFrom, [{ station: "spineTop", fields: ["spineLogo"] }]);
  assert.equal(plan(["--views=side", "--spineLogo=wrap"]).stationsFrom, null, "an explicit view wins");
  const pair = plan(["--pair=spineLogo:wrap|saddle|cap"]);
  assert.deepEqual(pair.pair, { field: "spineLogo", values: ["wrap", "saddle", "cap"] });
  assert.equal(pair.designs.length, 3, "a pair is an axis too");
  const eye = plan(["--eye=0,0.3,4.5;1.5,0.6,3", "--look=0,0.35,2", "--clamp=0"]);
  assert.deepEqual(eye.cams.map((c) => c.key), ["eye0x0_3x4_5", "eye1_5x0_6x3"]);
  assert.equal(eye.clamp, false);
  const kf = JSON.stringify([{ view: "side", az: "60deg", el: 0.2, dist: 6, target: "crown" }, { az: "150deg", el: 0.9, dist: 5, target: "crown" }]);
  const pathPlan = plan([`--path=${kf}`, "--path-steps=3"]);
  assert.deepEqual(pathPlan.cams.map((c) => c.key), ["path01", "path02", "path03", "path04"], "n steps per segment plus the last keyframe");
  assert.equal(pathPlan.cams[0].view, "side");
  assert.equal(pathPlan.cams[1].view, "free", "interpolated frames keep the camera and move it");
  assert.ok(Math.abs(pathPlan.cams[2].az - (60 + 60) * Math.PI / 180) < 1e-9, "azimuth interpolates linearly");
  assert.equal(pathPlan.cams[3].clamp, false, "a dolly may leave the player's range");
});

// ---- the CLI surface, EXECUTED (--plan --json boots no browser) ------------------------------------------------
// Replaces the regex pins on tools/shot/garage-angles.mjs that only proved a
// function name or flag spelling was still in the file.
const plan = (...args) => {
  const r = spawnSync(process.execPath, ["tools/shot/garage-angles.mjs", "--plan", "--json", ...args], { cwd: ROOT, encoding: "utf8", timeout: 15000 });
  return { status: r.status, out: r.stdout, err: r.stderr, json: r.status === 0 ? JSON.parse(r.stdout) : null };
};
const rosterIds = () => {
  const cx = vm.createContext({ console, Math, Object, Array, JSON, Number, String, Boolean, Map, Set });
  ensureM4(cx);
  vm.runInContext(read("js/data/teams.js"), cx, { filename: absSrc("js/data/teams.js") });
  return JSON.parse(vm.runInContext("JSON.stringify(Teams.LIST.filter((t) => Teams.isReal(t)).map((t) => t.id))", cx));
};

test("garage-angles plan: no flags is the spine group for one team; --team accepts = and a space", () => {
  const d = plan().json;
  assert.deepEqual(d.views, ["hero", "top", "rear", "side"], "single-team default is the spine group");
  assert.equal(d.multiTeam, false);
  assert.equal(d.rollupOnly, false);
  assert.deepEqual(plan("--team=ferrari").json.teams, ["ferrari"]);
  assert.deepEqual(plan("--team", "ferrari").json.teams, ["ferrari"], "--team value (space) parses like --team=value");
});

test("garage-angles plan: --team=all[+custom] walks the real roster, rolled up, and a junk id is refused", () => {
  const ids = rosterIds();
  const all = plan("--team=all", "--views=side").json;
  assert.deepEqual(all.teams, ids, "all = js/data/teams.js's roster, in order");
  assert.equal(all.multiTeam, true);
  assert.equal(all.rollupOnly, true, "multi-team runs default to the rollup sheet");
  const withCustom = plan("--team=all+custom", "--views=side").json;
  assert.deepEqual(withCustom.teams, [...ids, "custom"], "+custom appends My Team");
  const bad = plan("--team=../x");
  assert.notEqual(bad.status, 0, "a path-traversal team id exits non-zero");
  assert.equal(bad.err + bad.out, "no team \"../x\" — grid: mercedes, ferrari, mclaren, redbull, alpine, racingbulls, haas, williams, audi, astonmartin, cadillac, custom, or all/all+custom\n");
});

test("garage-angles plan: numeric lists expand, a camera key names only what was set, DPR/target/lamp/station are axes", () => {
  assert.deepEqual(plan("--az=0deg..90deg:4", "--views=side").json.cams.map((c) => c.key), ["side_az0", "side_az30", "side_az60", "side_az90"], "a..b:n expands to n samples");
  const one = plan("--az=50deg", "--el=10deg", "--dist=6", "--views=side").json.cams[0];
  assert.equal(one.key, "side_az50_el10_d6");
  assert.ok(Math.abs(one.az - (50 * Math.PI) / 180) < 1e-9 && Math.abs(one.el - (10 * Math.PI) / 180) < 1e-9 && one.dist === 6);
  assert.equal(plan("--views=side").json.cams[0].key, "side", "an old file name survives when nothing extra is set");
  assert.deepEqual(plan("--dpr=1,2", "--views=side").json.dprs, [1, 2]);
  const t = plan("--target=nose", "--views=side").json;
  assert.deepEqual(t.targets, ["nose"]);
  assert.ok("nose" in TARGETS, "the CLI resolves the imported target table");
  assert.equal(t.cams[0].key, "side_atNose");
  assert.deepEqual(plan("--lamp=front", "--views=side").json.lamps, ["front"]);
  const st = plan("--station=fwLow,mirror").json;
  assert.deepEqual(st.stations, ["fwLow", "mirror"]);
  assert.deepEqual(st.cams.map((c) => c.key), ["fwLow", "mirror"]);
  for (const k of ["fwLow", "mirror"]) assert.ok(STATIONS[k], `${k} is in the canonical station table`);
  assert.ok(Object.keys(FIELD_STATIONS).length > 0, "fields know which station shows them");
});

test("garage-angles plan: presets are bundles of plain flags; none and list are first-class", () => {
  const sw = plan("--preset=saddleWall").json;
  assert.equal(sw.preset, "saddleWall");
  assert.deepEqual(sw.views, ["front"]);
  assert.deepEqual(sw.cams.map((c) => c.key), ["bayFront"], "saddleWall is a flag bundle over the bayFront camera");
  assert.deepEqual(sw.axes.map((a) => a.field), ["spineLogo", "spineSide"]);
  assert.equal(plan("--preset=quick").json.fast, true);
  const none = plan("--preset=none", "--views=hero").json;
  assert.equal(none.preset, "none", "--preset=none is a first-class 'no preset'");
  assert.equal(none.fast, false);
  assert.deepEqual(none.axes, []);
  const list = spawnSync(process.execPath, ["tools/shot/garage-angles.mjs", "--preset=list"], { cwd: ROOT, encoding: "utf8", timeout: 15000 });
  assert.equal(list.status, 0, list.stderr);
  for (const name of ["wall", "fin", "flank", "mark", "quick", "sweep", "saddleWall", "closeup"]) assert.match(list.stdout, new RegExp(`^  ${name}: `, "m"), `${name} listed`);
  assert.doesNotMatch(list.stdout, /wrote \d+ angle/i, "listing boots no browser");
});

test("garage camera catalog: bay is a base view plus an absolute orbit, bayFront the opposite diagonal", () => {
  assert.equal(CAM_ALIAS.bay, "hero:0.68pi,0.26,9.2");
  assert.equal(CAM_ALIAS.bayFront, "front:0.32pi,0.28,9.4");
  assert.equal(typeof TARGETS, "object");
  assert.ok(Object.keys(STATIONS).length >= 10 && Object.keys(FIELD_STATIONS).length >= 5);
});


test("garage discovery finds equipment by purpose without opening/resetting output; presets plan bounded distinct subjects", () => {
  const out = "artifacts/camera-discovery-no-write-" + process.pid;
  assert.ok(!fs.existsSync(path.join(ROOT, out)));
  const cli = (...args) => JSON.parse(execFileSync(process.execPath,
    ["tools/shot/garage-angles.mjs", ...args], { cwd: ROOT, encoding: "utf8", timeout: 10000 }));
  const found = cli("--list-cameras=cabinet", "--reset", `--out=${out}`);
  assert.equal(found.browser, false);
  assert.equal(found.readOnly, true);
  assert.deepEqual(found.stations.map(s => s.id), ["toolWall"]);
  assert.ok(!fs.existsSync(path.join(ROOT, out)), "discovery must not reset or create output");
  const workshop = cli("--plan", "--team=mclaren", "--preset=workshop", "--fast", "--budget=180s");
  assert.equal(workshop.shotCount, 4);
  assert.equal(workshop.overBudget, false);
  assert.deepEqual(workshop.cams.map(c => c.key), ["toolWall", "serviceCorner", "safetyStation", "engineerDesk"]);
  // Reconstruct the eye from the plan's actual hook parameters, checking the
  // composition rather than merely matching names or the catalog to itself.
  const eye = c => c.target.at.map((n, i) => n + [Math.sin(c.az) * Math.cos(c.el), Math.sin(c.el), Math.cos(c.az) * Math.cos(c.el)][i] * c.dist);
  for (const c of workshop.cams) {
    assert.equal(c.clamp, false, "equipment inspections may be inside the car orbit floor");
    const e = eye(c);
    assert.ok(Math.abs(e[0]) < 5.4 && Math.abs(e[2]) < 6.4 && e[1] > 0.1 && e[1] < 4.5, "eye stays inside the room");
    assert.ok(Math.abs(c.target.at[0]) > 4, "inspect a wall subject rather than the car centre");
  }
  for (const [preset, expected] of [["workshop", 4], ["room", 2], ["closeup", 14]]) {
    const painted = cli("--plan", "--team=mclaren", `--preset=${preset}`, "--spineLogo=wrap", "--fast");
    assert.equal(painted.shotCount, expected, "a station preset must suppress automatic livery-field stations");
    assert.equal(painted.stationsFrom, null);
  }
  const room = cli("--plan", "--team=mclaren", "--preset=room", "--fast", "--budget=180s");
  assert.equal(room.shotCount, 2);
  assert.ok(eye(room.cams[0])[2] > 4 && eye(room.cams[1])[2] < -4, "room views inspect opposing walls");
  const override = cli("--plan", "--team=mclaren", "--preset=workshop", "--station=toolWall", "--az=-80deg,-50deg");
  assert.equal(override.shotCount, 2, "an explicit station replaces the four-shot preset, then its axes sweep");
  assert.ok(override.cams.every(c => c.station === "toolWall"));
  assert.deepEqual(cli("--list-cameras=no-such-camera").stations, []);
});

test('customization audit plans every part, body and finish without a browser', async () => {
  const { customizationCatalog, planCustomization } = await import('../../tools/car/lib/customization-plan.mjs');
  const M = customizationCatalog();
  const p = planCustomization({ M, bodies: true, finishes: true });
  assert.equal(p.counts.parts, M.Parts.CATALOG.reduce((n, c) => n + c.options.length, 0));
  assert.equal(p.jobs.filter(j => j.kind === 'bodies').length, (M.Car3D.BODY_STYLE_IDS.length + 1) * 2);
  assert.equal(p.jobs.filter(j => j.kind === 'teams').length, M.Teams.LIST.length * 2);
  assert.equal(p.jobs.filter(j => j.kind === 'finishes').length, Object.keys(M.Car3D.FINISH_SURFACE).length + 1);
  for (const j of p.jobs.filter(j => j.kind === 'parts')) {
    const t = M.Teams.LIST.find(t => t.id === j.team);
    assert.equal(M.Parts.resolveSetup(j.state.parts, t).ids[j.category], j.optionId || j.id);
  }
  assert.throws(() => planCustomization({ M, bodyStyle: 'typo' }), /Unknown body/);
  assert.throws(() => planCustomization({ M, finish: 'typo' }), /Unknown finish/);
  assert.throws(() => planCustomization({ M, parts: { aero: 'sig_redbull_concept' } }), /Unavailable/);
});

test('customization plan builds its enums once and its output matches per-row validation (#11507 m5)', async () => {
  const { customizationCatalog, customizationEnums, validateSelections, planCustomization } = await import('../../tools/car/lib/customization-plan.mjs');
  const M = customizationCatalog(), enums = customizationEnums(M);
  const sel = { team: 'ferrari', bodyStyle: 'needle', finish: 'pearl', parts: { aero: 'style_aero_spoon' } };
  assert.equal(validateSelections(M, sel, enums), validateSelections(M, sel), 'passed enums validate like freshly built ones');
  assert.throws(() => validateSelections(M, { finish: 'typo' }, enums), /Unknown finish/);
  // The plan is a pure function of its inputs: a fresh catalog yields the identical plan.
  const opts = { bodies: true, finishes: true };
  assert.deepEqual(JSON.parse(JSON.stringify(planCustomization({ M, ...opts }))),
    JSON.parse(JSON.stringify(planCustomization({ M: customizationCatalog(), ...opts }))));
});

test('customization audit carries fixed body, finish and part selections through category sweeps', async () => {
  const { customizationCatalog, planCustomization } = await import('../../tools/car/lib/customization-plan.mjs');
  const M = customizationCatalog();
  const p = planCustomization({ M, categories: ['wheels'], bodyStyle: 'needle', finish: 'pearl', parts: { aero: 'style_aero_spoon' }, stylesOnly: true });
  assert.ok(p.jobs.length > 0);
  for (const j of p.jobs) {
    assert.equal(j.state.livery.bodyStyle, 'needle');
    assert.equal(j.state.livery.finish, 'pearl');
    assert.equal(j.state.parts.aero, 'style_aero_spoon');
    assert.ok(j.id.startsWith('style_'));
  }
});

test('every cosmetic style field is enumerable, validated and carried by capture plans', async () => {
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, ['tools/shot/garage-angles.mjs', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 30000 }));
  const { customizationCatalog, customizationEnums, planCustomization } = await import('../../tools/car/lib/customization-plan.mjs');
  const M = customizationCatalog(), enums = customizationEnums(M);
  assert.equal(Object.keys(M.Car3D.PART_STYLE_FIELDS).length, M.Parts.CATALOG.length);
  for (const [field, category] of Object.entries(M.Car3D.PART_STYLE_FIELDS)) {
    const ids = Array.from(M.Parts.CATALOG.find(c => c.id === category).options.filter(o => o.tag === 'STYLE'), o => o.id);
    assert.deepEqual(enums[field], ['fitted', ...ids]);
    const p = planCustomization({ M, categories: ['engine'], stylesOnly: true, livery: { [field]: ids[0] } });
    assert.ok(p.jobs.every(j => j.state.livery[field] === ids[0]));
    assert.throws(() => planCustomization({ M, livery: { [field]: 'missing-style' } }), /Unknown/);
  }
  for (const field of ['aeroShape', 'wheelsShape'])   // the whole enum, FITTED included, so a new style cannot go uncounted
    assert.equal(cli('--plan', `--${field}=all`, '--views=hero').shotCount, enums[field].length);
});
