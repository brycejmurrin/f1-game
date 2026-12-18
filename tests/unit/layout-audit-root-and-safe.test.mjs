// #8142 / #8149: layout-audit --diff never reads a root-absent cell as clean, and --safe= reaches the CDP override
// and the paint verdicts (not only the CSS tokens).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { diffAudits, diffVerdict, formatDiff } from "../../tools/ui/audit-diff.mjs";
import { paintInsets, judgePaint } from "../../tools/lib/paint-floor.mjs";
import { hudOverlapSamples, hudTouchOverlaps, markAbsentRoot, geometryEmulation, printedDprNote, uiFitDprFromRow, parseArgv, LAYOUT_AUDIT_FLAGS, LAYOUT_AUDIT_HELP } from "../../tools/ui/layout-audit.mjs";
import { judgeTap, smallTapsFloorFor } from "../../tools/ui/tap-floor.mjs";
import { issueCount } from "../../tools/ui/audit-summary.mjs";
import { CliArgError } from "../../tools/lib/cli-args.mjs";
import { SCREENS } from "../../tools/ui/menu-screens.mjs";
import { createLayoutAuditTimings } from "../../tools/ui/layout-audit-timings.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const row = (o = {}) => ({ screen: "hud", viewport: "ios-phone", rootPresent: true, clipped: [], ...o });

test("layout phase receipt keeps a stalled phase distinct from completed work", () => {
  const out = mkTmpDir("layout-timings-");
  const read = () => JSON.parse(readFileSync(path.join(out, "timings-test.json"), "utf8"));
  let now = 1000;
  const logs = [];
  const timings = createLayoutAuditTimings(out, { runId: "test", now: () => now, log: (line) => logs.push(line) });
  const startup = timings.sequence("startup");
  startup.start("static-build");
  now += 35;
  startup.start("server-bind");
  now += 2;
  startup.start("browser-launch");
  assert.deepEqual(read().lastCompleted, { phase: "server-bind", scope: "startup", startedMs: 35, durationMs: 2 });
  assert.deepEqual(read().active, [{ phase: "browser-launch", scope: "startup", startedMs: 37 }]);
  assert.equal(read().phases["browser-launch"], undefined, "stalled startup is not a completed timing");

  now += 120000;
  startup.complete(new Error("browser launcher stalled"));
  const receipt = read();
  assert.equal(receipt.lastCompleted.phase, "server-bind");
  assert.deepEqual(receipt.lastFailure, { phase: "browser-launch", scope: "startup", startedMs: 37, durationMs: 120000, error: "browser launcher stalled" });
  assert.deepEqual(receipt.active, []);
  assert.deepEqual(receipt.phases["browser-launch"], { completed: 0, failed: 1, totalMs: 120000, maxMs: 120000 });

  for (let i = 0; i < 10; i++) {
    const cell = timings.sequence(`viewport/cell-${i}`);
    cell.start("geometry-probe");
    now += 2;
    cell.complete();
  }
  assert.equal(read().phases["geometry-probe"].completed, 10);
  assert.equal(logs.filter((line) => line.includes("geometry-probe")).length, 1, "stderr does not repeat per cell");
});

test("#8142: a rootPresent:false row is reported non-clean, even when the baseline had it too", () => {
  const d = diffAudits({ rows: [row()] }, { rows: [row({ rootPresent: false })] });
  assert.deepEqual(d.absent, ["hud|ios-phone"]);
  assert.equal(diffVerdict(d), "ABSENT");
  assert.ok(formatDiff(d).some((l) => l.startsWith("! hud|ios-phone")));
  const both = diffAudits({ rows: [row({ rootPresent: false })] }, { rows: [row({ rootPresent: false })] });
  assert.notEqual(diffVerdict(both), "ok");
  assert.equal(diffVerdict(diffAudits({ rows: [row()] }, { rows: [row()] })), "ok", "a present root is still clean");
});

test("#8149: a --safe= override beats the owner preset and the stock entry insets (CDP + paint read one box)", () => {
  const entry = ["bryce-standalone", {}, "why", { t: 0, r: 62, b: 21, l: 62 }];
  const owner = { insets: { top: 0, right: 62, bottom: 21, left: 62 } };
  const safe = { l: 0, t: 0, r: 0, b: 0 };
  assert.deepEqual(paintInsets(entry, owner), owner.insets);
  assert.deepEqual(paintInsets(entry, owner, safe), { top: 0, right: 0, bottom: 0, left: 0 });
});

test("layout-audit smallTaps threshold matches max(--tap, --tap-paint) not layout --tap alone", () => {
  const soft = smallTapsFloorFor(63, 74);
  assert.equal(soft, 74);
  assert.deepEqual(judgeTap({ w: 63, h: 63 }, { wcag: 24, comfy: 63 }), { tiny: false, small: false });
  assert.deepEqual(judgeTap({ w: 62, h: 62 }, { wcag: 24, comfy: soft }), { tiny: false, small: true });
});

test("uiFitDprFromRow names descriptor DPR separately from emulated geometry DPR", () => {
  const why = "emulated DPR 2 for the software-GL geometry pass (viewport descriptor is DPR 3, not what this cell used); paint sizes are CSS px and do not use DPR";
  const row = { box: { w: 852, h: 393, dpr: 2 }, emulation: { dpr: 2, descriptor: 3, why } };
  const dpr = uiFitDprFromRow(row);
  assert.deepEqual(dpr, { emulated: 2, descriptor: 3, why, note: printedDprNote(row.box, { emulated: 2, descriptor: 3, why }) });
  assert.equal(uiFitDprFromRow({}), null);
});

test("bryce-standalone prints the emulated DPR 2, and paint stays CSS px", () => {
  const entry = ["bryce-standalone", { deviceScaleFactor: 3, viewport: { width: 852, height: 393 } }, "owner phone",
    { t: 0, r: 59, b: 20, l: 59 }, { nativeDensity: true, bryce: "standalone" }];
  const geo = geometryEmulation(entry, { wantShots: false });
  assert.deepEqual(geo.contextOverride, { deviceScaleFactor: 2 });
  assert.equal(geo.emulated, 2);
  assert.equal(geo.descriptor, 3);
  const box = { w: 852, h: 393, dpr: geo.emulated };
  const note = printedDprNote(box, geo);
  assert.equal(note, "dpr 2 — emulated DPR 2 for the software-GL geometry pass (viewport descriptor is DPR 3, not what this cell used); paint sizes are CSS px and do not use DPR");
  assert.equal(box.dpr, 2);
  assert.equal(box.w, 852);
  assert.equal(box.h, 393);
  const shots = geometryEmulation(entry, { wantShots: true });
  assert.deepEqual(shots.contextOverride, {});
  assert.equal(shots.emulated, 3);
  const shotNote = printedDprNote({ w: 852, h: 393, dpr: shots.emulated }, shots);
  assert.equal(shotNote, "dpr 3 — emulated DPR 3 from the viewport descriptor");
  const mac = geometryEmulation(["desktop-macbook-pro-16-m4", { deviceScaleFactor: 2 }, "retina", undefined, { nativeDensity: true }], { wantShots: false });
  assert.equal(mac.emulated, 2);
  assert.equal(printedDprNote({ w: 1728, h: 1117, dpr: 2 }, mac), "dpr 2 — emulated DPR 2 for the software-GL geometry pass; paint sizes are CSS px and do not use DPR");
});

// #11506 m1: a throw mid-matrix must not leak Chromium and the server or skip the audit.json merge. One source
// pin (the Done-when): the browser and server close calls sit in a `finally` whose `try` covers the matrix loop,
// and the worker turns a viewport's throw into skipped rows instead of rejecting the Promise.all.
const auditSrc = readFileSync(new URL("../../tools/ui/layout-audit.mjs", import.meta.url), "utf8");

test("layout-audit closes browser and server in a finally covering the matrix loop", () => {
  const guarded = /\ntry \{\n {2}await Promise\.all\([^\n]*worker\(\)\)\);\n\} finally \{\n(?: {2}[^\n]*\n)*? {2}await browser\.close\(\)[^\n]*\n {2}await server\.close\(\)[^\n]*\n\}\nasync function worker\(\) \{\n(?: {2,}[^\n]*\n)*? {4}try \{ await sweepViewport\([^\n]*catch \(e\) \{ recordFailedViewport\(job, e\); \}\n/;
  assert.match(auditSrc, guarded);
  const after = auditSrc.slice(auditSrc.search(guarded));
  assert.equal((after.match(/(browser|server)\.close\(\)/g) || []).length, 2, "no second, unguarded teardown after the matrix");
  assert.ok(after.indexOf('"audit.json"') > 0, "the audit.json merge follows the guarded matrix");
});

test("an absent root takes precedence over skips and cannot serve as a clean baseline", () => {
  const absent = row({ rootPresent: false });
  const skipped = row({ skipped: "timeout" });
  const diff = (a, b) => diffAudits({ rows: [a] }, { rows: [b] });
  assert.equal(diffVerdict(diff(skipped, absent)), "ABSENT");
  assert.equal(diffVerdict(diff(row(), { ...absent, skipped: "hidden" })), "ABSENT");
  const recovered = diff(absent, row({ clipped: [{ el: "button" }] }));
  assert.deepEqual(recovered.skipped, ["hud|ios-phone"]);
  assert.equal(recovered.compared, 0);
  assert.deepEqual(recovered.added, []);
});

test("a partial audit indexes refreshed cells once and keeps other themes and scales", async () => {
  const { mergeAuditRows } = await import("../../tools/ui/layout-audit.mjs");
  let reads = 0;
  const rows = Array.from({ length: 100 }, (_, i) => ({
    get screen() { reads++; return "screen" + i; }, viewport: "phone@109", theme: "dark",
  }));
  const prior = rows.map(r => ({ screen: r.screen, viewport: r.viewport }));
  const light = { ...prior[0], theme: "light" };
  const absent = { ...prior[1], viewport: "phone@100", rootPresent: false };
  reads = 0;
  const merged = mergeAuditRows([...prior, light, absent], rows);
  assert.equal(reads, rows.length);
  assert.deepEqual(merged, [light, absent, ...rows]);
  assert.equal(absent.skipped, "Screen root missing or hidden");
});

test("layout reports mark hidden roots unmeasured and retain specific failures", () => {
  const absent = markAbsentRoot(row({ rootPresent: false }));
  assert.equal(absent.skipped, "Screen root missing or hidden");
  assert.equal(absent.rootPresent, false);
  assert.equal(markAbsentRoot(row({ rootPresent: false, skipped: "timeout" })).skipped, "timeout");
  assert.equal(markAbsentRoot(row()).skipped, undefined);
  assert.equal(markAbsentRoot({}).skipped, undefined);
});

// Skill audit 2026-12-14: an unknown flag fell through to the FULL geometry matrix (63 screens x 17 viewports,
// ~1 h of Chromium). parseArgv now refuses it before any launch; the CLI prints the message and exits 1.
const firstLine = (fn) => {
  try { fn(); } catch (e) { return [e instanceof CliArgError, String(e.message).split("\n")[0]]; }
  return [false, "no throw"];
};

test("layout-audit refuses an unknown or misspelled flag instead of running the full matrix", () => {
  assert.deepEqual(firstLine(() => parseArgv(["--plan"])), [true, "unknown flag --plan"]);
  assert.deepEqual(firstLine(() => parseArgv(["--screens=title", "--scales=80,100"])),
    [true, "unknown flag --scales — did you mean --screen or --screens or --scale?"]);
  assert.deepEqual(firstLine(() => parseArgv(["--viewport-s=bryce-standalone"])),
    [true, "unknown flag --viewport-s — did you mean --viewport or --viewports?"]);
});

test("layout-audit still parses the argv shapes its callers send", () => {
  // apex_ui_fit's argv (tools/mcp/apex-extras.mjs) and SKILL.md step 3.
  const fit = parseArgv(["--screens=title", "--viewports=bryce-standalone", "--jobs=1", "--json", "--scale=130"]);
  assert.deepEqual([fit.screens.map((s) => s.id), fit.viewports.map((v) => v[0]), fit.jobs, fit.json, fit.scales],
    [["title"], ["bryce-standalone"], 1, true, [130]]);
  const step3 = parseArgv(["--viewports=bryce-standalone", "--screens=*", "--shots", "--dom"]);
  assert.deepEqual([step3.wantShots, step3.wantDom, step3.viewports.length], [true, true, 1]);
  // --diff takes its file as the next token; -h is the short help.
  assert.deepEqual([parseArgv(["--diff", "a.json"]).diff, parseArgv(["-h"]).help], ["a.json", true]);
});

test("every layout-audit flag in --help is accepted and every accepted flag is in --help", () => {
  const inHelp = [...new Set(LAYOUT_AUDIT_HELP.match(/--[a-z][a-z-]*/g))].sort();
  assert.deepEqual(inHelp, [...LAYOUT_AUDIT_FLAGS].sort());
});

// survey-ui-matrix setup.md §Enumerate: a root in index.html that no SCREENS row opens is a screen nobody measures.
// Replaces the skill's four greps + hand mapping (DOM ids differ from SCREENS ids: #track-detail vs trackdetail).
test("every index.html dialog and .screen root is a layout-audit SCREENS root", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  const ids = (re) => [...html.matchAll(re)].map((m) => "#" + m[1]);
  const shellRoots = [...ids(/<dialog[^>]*\bid="([^"]+)"/g),
    ...ids(/<div[^>]*\bid="([^"]+)"[^>]*class="[^"]*\bscreen\b/g), ...ids(/<div[^>]*class="[^"]*\bscreen\b[^"]*"[^>]*\bid="([^"]+)"/g)];
  assert.equal(shellRoots.length >= 20, true, `the index.html scan found ${shellRoots.length} roots; the regexes drifted`);
  const measured = new Set(SCREENS.map((s) => s.root));
  assert.deepEqual(shellRoots.filter((r) => !measured.has(r)), []);
});

test("HUD audit flags a visible readout over a touch button even when the button still receives taps", () => {
  const up = { key: "shift-up", role: "ctrl", visible: true, x: 71, y: 136, r: 174, b: 239 };
  const rel = { key: "rel", role: "hud", visible: true, x: 55, y: 188, r: 118, b: 210 };
  const overlaps = (extra) => hudTouchOverlaps([up, { ...rel, ...extra }]);
  const bad = row({ hudOverlap: overlaps({}) });
  assert.deepEqual(bad.hudOverlap, ["rel+shift-up"]);
  assert.equal(issueCount(bad), 1);
  const clean = { rows: [row({ hudOverlap: [] })] };
  assert.equal(diffAudits(clean, { rows: [bad] }).added[0].finding, "hudOverlap: rel+shift-up");
  for (const key of ["pausebtn", "btn-cam", "hud-mirror-chip"]) {
    const active = [{ ...up, key }, { ...rel, key: "gap+time" }];
    const pair = "gap+time+" + key;
    assert.deepEqual(hudOverlapSamples(active, active), { hudOverlap: [pair], hudOverlapTransient: [] });
    const brief = { rows: [row(hudOverlapSamples([], active))] };
    const diff = diffAudits(clean, brief);
    assert.equal(diffVerdict(diff), "NEW");
    assert.equal(formatDiff(diff)[0], `+ hud|ios-phone  hudOverlap: ${pair} (one of two samples)`);
  }
  const legacy = { rows: [row()] };
  for (const diff of [diffAudits(legacy, { rows: [bad] }), diffAudits({ rows: [bad] }, legacy)]) {
    assert.equal(diffVerdict(diff), "UNMEASURED");
    assert.equal(diff.added.length + diff.removed.length, 0);
    assert.equal(diff.unmeasured[0].finding, "hudOverlap: rel+shift-up");
  }
  for (const exempt of [{ visible: false }, { fadedByAncestor: true }, { contains: ["shift-up"] },
    { x: 173, y: 71, r: 236, b: 93 }, { role: "ctrl", key: "btn-brake" }]) {
    assert.deepEqual(overlaps(exempt), []);
  }
});
