/* devicefarm-syslog.test.mjs — the iOS syslog reader behind docs/notes/IPHONE-MEMORY-2026-10-24.md.
 *
 * The fixture is a trimmed copy of a real Device Farm `auto` syslog (iPhone 18 Pro Max, 2026-10-23): the format is
 * WebKit's own "Memory usage info dump" plus runningboardd's per-extension memory limits. Lines are interleaved
 * with unrelated daemons exactly as the device prints them. A dump is split over lines and other processes' lines
 * land in between, so the reader must key fields by the WebContent pid.
 *
 * Run: node --test tests/unit/devicefarm-syslog.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { newState, feed, summarise, table } from "../../tools/perf/devicefarm-syslog.mjs";

const H = "Oct 22 19:57:3";
const FIXTURE = [
  `Oct 22 19:53:49 G074GP9N3T runningboardd(RunningBoard)[36] <Notice>: [extension<com.apple.WebKit.WebContent[config:6E69CA09]((null):606)>[uuid:A1]:608] Memory Limits: active 2048 inactive 2048`,
  `Oct 22 19:53:49 G074GP9N3T runningboardd(RunningBoard)[36] <Notice>: [extension<com.apple.WebKit.WebContent[config:6E69CA09]((null):606)>[uuid:A1]:608] set Memory Limits to Hard Active (2048)`,
  `Oct 22 19:53:49 G074GP9N3T runningboardd(RunningBoard)[36] <Notice>: [extension<com.apple.WebKit.GPU[config:6E69CA09]((null):606)>[uuid:B2]:609] Memory Limits: active 600 inactive 400`,
  `Oct 22 19:53:49 G074GP9N3T runningboardd(RunningBoard)[36] <Notice>: [extension<com.apple.WebKit.GPU[config:6E69CA09]((null):606)>[uuid:B2]:609] set Memory Limits to Soft Active (600)`,
  `Oct 22 19:53:49 G074GP9N3T runningboardd(RunningBoard)[36] <Notice>: [app<com.apple.mobilesafari(FEEDEEEE-DDDD)>:597] Memory Limits: active 3376 inactive 3376`,
  // a blank page: under the 100 MB game-page cut
  `Oct 22 19:53:49 G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[611]: Memory usage info dump at MainFrameLoadCompleted:`,
  `Oct 22 19:53:49 G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[611]:   phys_footprint_mb: 11`,
  `Oct 22 19:53:49 G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[611]:   resident_size_mb: 42`,
  // the game page: other daemons print between the dump's lines
  `${H}2 G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[608]: Memory usage info dump at MainFrameLoadStarted:`,
  `${H}2 G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[608]:   document_count: 5`,
  `${H}2 G074GP9N3T cfprefsd(CoreFoundation)[113] <Error>: Couldn't open <private> due to No such file or directory`,
  `${H}2 G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[608]:   javascript_gc_heap_capacity_mb: 365`,
  `${H}2 G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[608]:   internal_mb: 444`,
  `${H}2 G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[608]:   compressed_mb: 0`,
  `${H}2 G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[608]:   phys_footprint_mb: 682`,
  `${H}2 G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[608]:   resident_size_mb: 1050`,
  `${H}2 G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[608]:   virtual_size_mb: 472634`,
  // not a memory kill: the idle-demotion notice, a priority update and a clean exit
  `${H}3 G074GP9N3T kernel[0] <Notice>: memorystatus: memorystatus_perform_idle_demotion() timed out stuck process 627 [crash_mover], moving to idle band`,
  `${H}3 G074GP9N3T runningboardd(RunningBoard)[36] <Notice>: [extension<com.apple.WebKit.WebContent[config:6E69CA09]((null):606)>[uuid:A1]:608] termination reported by launchd (0, 0, 0)`,
  // a memory kill, a harness SIGKILL of Safari and a buffer failure
  `${H}4 G074GP9N3T kernel[0] <Notice>: memorystatus: killing_top_process pid 608 [com.apple.WebKit.WebContent] jetsam reason per-process-limit`,
  `${H}4 G074GP9N3T runningboardd(RunningBoard)[36] <Notice>: [extension<com.apple.WebKit.GPU[config:6E69CA09]((null):606)>[uuid:B2]:609] termination reported by launchd (2, 9, 9)`,
  `${H}5 G074GP9N3T SpringBoard(FrontBoard)[37] <Notice>: [app<com.apple.mobilesafari>:597] Process exited: <RBSProcessExitContext| specific, status:<RBSProcessExitStatus| domain:signal(2) code:SIGKILL(9)>>.`,
  `${H}6 G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[608]: GPUDevice.createBuffer: Unable to create buffer`,
  `${H}6 G074GP9N3T runningboardd(RunningBoard)[36] <Notice>: Ignoring jetsam update because this process is not memory-managed`,
];

function run(lines, opts) { const st = newState(opts); for (const l of lines) feed(st, l); return st; }

test("a dump split across lines is assembled by pid and ends at resident_size_mb", () => {
  const st = run(FIXTURE);
  assert.equal(st.dumps.length, 2);
  const d = st.dumps[1];
  assert.deepEqual([d.pid, d.at, d.document_count, d.javascript_gc_heap_capacity_mb, d.internal_mb, d.phys_footprint_mb, d.resident_size_mb],
    [608, "MainFrameLoadStarted", 5, 365, 444, 682, 1050]);
});

test("device local time becomes UTC (default PDT, UTC-7)", () => {
  const st = run(FIXTURE);
  assert.equal(st.dumps[1].t, "2026-10-23T02:57:32Z");
  assert.equal(run(FIXTURE, { utcOffset: -8 }).dumps[1].t, "2026-10-23T03:57:32Z");
});

test("limits carry hard/soft and the Safari app limit is kept apart", () => {
  const s = summarise(run(FIXTURE));
  assert.deepEqual(s.limits.webContent, { activeMb: 2048, inactiveMb: 2048, kind: "hard" });
  assert.deepEqual(s.limits.gpu, { activeMb: 600, inactiveMb: 400, kind: "soft" });
  assert.equal(s.limits.safariApp.activeMb, 3376);
});

test("peak is taken over game-page processes only and is read against the WebContent limit", () => {
  const s = summarise(run(FIXTURE));
  assert.equal(s.dumps, 1);
  assert.equal(s.peakDump.phys_footprint_mb, 682);
  assert.equal(s.headroomMb, 2048 - 682);
  assert.equal(s.peakPctOfWebContentLimit, 33.3);
});

test("only a named memory kill counts as one; idle demotion, priority updates and a Safari SIGKILL do not", () => {
  const s = summarise(run(FIXTURE));
  assert.equal(s.kills.length, 1);
  assert.match(s.kills[0].text, /killing_top_process/);
  assert.equal(s.sigkillExits.length, 1);
  assert.deepEqual(s.abnormalTerminations.map((e) => [e.proc, e.status]), [["GPU", [2, 9, 9]]]);
});

test("buffer failures are collected and the table prints the peak line", () => {
  const st = run(FIXTURE);
  assert.equal(summarise(st).bufferFailures.length, 1);
  assert.match(table(st), /peak sampled footprint 682 MB .* 33\.3% of the WebContent limit, headroom 1366 MB/);
});

test("a stream with no dumps still summarises", () => {
  const s = summarise(run(["Oct 22 19:53:49 G074GP9N3T kernel[0] <Notice>: hello"]));
  assert.equal(s.peakDump, null);
  assert.equal(s.limits.webContent, null);
});

const WC_LIMIT = (pid, active) =>
  `Oct 22 20:00:00 G074GP9N3T runningboardd(RunningBoard)[36] <Notice>: [extension<com.apple.WebKit.WebContent[config:6E69CA09]((null):606)>[uuid:A1]:${pid}] Memory Limits: active ${active} inactive ${active}`;
const GAME_DUMP = (pid, fp, sec = "01") => [
  `Oct 22 20:00:${sec} G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[${pid}]: Memory usage info dump at MainFrameLoadStarted:`,
  `Oct 22 20:00:${sec} G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[${pid}]:   phys_footprint_mb: ${fp}`,
  `Oct 22 20:00:${sec} G074GP9N3T MobileSafari(WebKit)[606] <Notice>: WebContent[${pid}]:   resident_size_mb: ${fp + 100}`,
];

test("peak binds to the same WebContent pid limit, not an earlier process", () => {
  const lines = [WC_LIMIT(700, 2048), WC_LIMIT(701, 1024), ...GAME_DUMP(701, 768)];
  const s = summarise(run(lines));
  assert.equal(s.peakDump.pid, 701);
  assert.equal(s.peakPctOfWebContentLimit, 75);
  assert.equal(s.headroomMb, 256);
});

test("a limit line after the dump in the same second does not retroactively change the peak", () => {
  const lines = [
    WC_LIMIT(702, 1024),
    ...GAME_DUMP(702, 500, "05"),
    WC_LIMIT(702, 2048).replace("20:00:00", "20:00:05"),
  ];
  const s = summarise(run(lines));
  assert.equal(s.peakPctOfWebContentLimit, 48.8);
  assert.equal(s.headroomMb, 524);
});

test("terminated WebContent pid drops its limit before a later dump on another pid", () => {
  const term = `Oct 22 20:00:02 G074GP9N3T runningboardd(RunningBoard)[36] <Notice>: [extension<com.apple.WebKit.WebContent[config:6E69CA09]((null):606)>[uuid:A1]:703] termination reported by launchd (0, 0, 0)`;
  const lines = [WC_LIMIT(703, 4096), WC_LIMIT(704, 1024), term, ...GAME_DUMP(704, 600, "03")];
  const s = summarise(run(lines));
  assert.equal(s.peakDump.pid, 704);
  assert.equal(s.peakPctOfWebContentLimit, 58.6);
});

test("no limit or zero active limit yields unknown peak percentage and headroom", () => {
  const lines = [...GAME_DUMP(705, 400), WC_LIMIT(705, 0)];
  const s = summarise(run(lines));
  assert.equal(s.peakDump.phys_footprint_mb, 400);
  assert.equal(s.peakPctOfWebContentLimit, null);
  assert.equal(s.headroomMb, null);
});

// tools/perf/devicefarm-method.mjs — pure harness helpers (#3676 items 4 and 5).
import { appendUnit, tierMoved } from "../../tools/perf/devicefarm-method.mjs";

test("appendUnit counts the sessions a unit had before this one", () => {
  const db = {};
  assert.equal(appendUnit(db, "U1", { out: "a" }), 0);
  assert.equal(appendUnit(db, "U1", { out: "b" }), 1);
  assert.equal(appendUnit(db, "U2", { out: "c" }), 0);
  assert.deepEqual(db.U1.map((e) => e.out), ["a", "b"]);
});

test("tierMoved only flags a changed autoTier between two reads", () => {
  assert.equal(tierMoved({ autoTier: 2 }, { autoTier: 2 }), false);
  assert.equal(tierMoved({ autoTier: 2 }, { autoTier: 1 }), true);
  assert.equal(tierMoved(null, { autoTier: 1 }), false);
  assert.equal(tierMoved({ autoTier: 1 }, undefined), false);
});

// Local execution of the shipped Device Farm scripts; no AWS, Safari or GPU.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeRun } from "../helpers/node-run.mjs";
import vm from "node:vm";
import { fnSource } from "../helpers/fn-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadingProbeReady } from "../../tools/shot/loading-probe.mjs";
const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const FARM = read("tools/perf/devicefarm-iphone.mjs");
const between = (from, to) => FARM.slice(FARM.indexOf(from), FARM.indexOf(to, FARM.indexOf(from)));
function entryHarness(extra = {}) {
  return vm.runInNewContext(between("const KICK_API =", "const ENTRY_MENU =") +
    between("const ENTRY =", "async function waitReady(") + fnSource(FARM, "async function timedEntry(") +
    ";({ KICK_API, KICK_MENU, ENTRY, timedEntry })", { loadingProbeReady, log() {}, ...extra },
  { filename: "vm-snippet:devicefarm-entry-harness" });
}
function pollHarness(poll) {
  let now = 1000, calls = 0;
  const h = entryHarness({ Date: { now: () => now }, sleep: async (ms) => { now += ms; },
    exec: async () => ++calls === 1 ? 7 : poll(calls - 1) });
  return { h, calls: () => calls };
}
const closedEntry = { race: { ok: true }, ready: true, winT0: 8, armed: false, windowMs: 40, api: "webgpu" };

for (const race of [{ err: "circuit unavailable" }, { ok: false }]) {
  test(`Device Farm rejects a failed closed entry (${JSON.stringify(race)})`, async () => {
    const { h } = pollHarness(() => ({ ...closedEntry, race }));
    await assert.rejects(h.timedEntry({}, "entry", "kick"), /race start failed/);
  });
}

test("Device Farm waits for a new closed profile and visible readiness together", async () => {
  const polls = [
    { ...closedEntry, winT0: 7 },
    { ...closedEntry, ready: false },
    { ...closedEntry, armed: true },
    closedEntry,
  ];
  const { h, calls } = pollHarness((n) => polls[n - 1]);
  assert.equal(await h.timedEntry({}, "entry", "kick"), closedEntry);
  assert.equal(calls(), 5);
});

for (const errors of [false, true]) {
  test(`Device Farm times out with an error instead of emitting a timing row (poll errors=${errors})`, async () => {
    const { h, calls } = pollHarness(() => {
      if (errors) throw new Error("endpoint unavailable");
      return { ...closedEntry, ready: false };
    });
    await assert.rejects(h.timedEntry({}, "entry", "kick"), /timed out waiting for visible race readiness/);
    assert.ok(calls() <= 92, "poll errors cannot bypass the deadline");
  });
}

test("Device Farm ENTRY uses the shared presented-frame, cover and loss readiness contract", () => {
  const { ENTRY } = entryHarness();
  for (const [state, hidden, marks, ready] of [
    ["menu", true, ["present:ready", "handoff:lower"], false],
    ["count", false, ["present:ready", "handoff:lower"], false],
    ["count", true, ["present:ready"], false],
    ["count", true, ["present:ready", "handoff:lower", "handoff:lower-lost"], false],
    ["count", true, ["present:ready", "handoff:lower"], true],
    ["race", true, ["present:ready", "handoff:lower"], true],
  ]) {
    const snapshot = { marks: marks.map((n) => ({ n })), armed: false, winT0: 8 };
    const page = { document: { getElementById: () => ({ hidden }) }, performance: { now: () => 2000 },
      RaceEntryProfile: { snapshot: () => snapshot, stageTable: () => ({ windowMs: 40, stages: [] }) },
      __apex: { info: () => ({ state }), raceEntryProfile: () => snapshot } };
    page.window = page;
    assert.equal(vm.runInNewContext("(function(){" + ENTRY + "})()", page,
      { filename: "vm-snippet:devicefarm-entry-readiness" }).ready, ready);
  }
});

test("Device Farm rejects actual SessionEntry/Profile failure after the profile closes", async () => {
  let now = 1000, h;
  const page = vm.createContext({ performance: { now: () => now }, document: { getElementById: () => ({ hidden: true }) } });
  page.window = page;
  for (const file of ["js/race/session-entry.js", "js/perf/race-entry-profile.js"]) {
    vm.runInContext(read(file), page, { filename: absSrc(file) });
  }
  const { S, P } = vm.runInContext("({ S: SessionEntry.create(), P: RaceEntryProfile })", page);
  const settled = vm.runInContext(fnSource(read("js/agent/apex.js"), "function settled(") + ";settled", page,
    { filename: "vm-snippet:apex-settled-entry" });
  page.__apex = { info: () => ({ state: "menu" }), raceEntryProfile: () => P.snapshot(),
    race: () => settled(P.runSession(S, "entry", async () => { now += 10; },
      async () => { now += 10; return false; }, () => true, () => {}), { track: "monza" }) };
  const exec = async (_base, _sid, script) => vm.runInContext("(function(){" + script + "})()", page,
    { filename: "vm-snippet:devicefarm-page-entry" });
  h = entryHarness({ exec, Date: { now: () => now }, sleep: async (ms) => {
    now += ms; for (let i = 0; i < 20; i++) await Promise.resolve();
  } });
  await assert.rejects(h.timedEntry({}, "entry", h.KICK_API("monza", "day")), /did not reach the grid/);
  assert.equal(P.snapshot().armed, false);
  assert.ok(P.stageTable().windowMs > 0, "the failed profile is closed and has positive duration");
});

test("Device Farm menu kickoff records a timeout as failure when no race starts", async () => {
  let now = 1000;
  const { KICK_MENU } = entryHarness();
  const el = { hidden: false, click() {} };
  const page = { performance: { now: () => now }, setTimeout: (fn, ms) => { now += ms; queueMicrotask(fn); },
    document: { getElementById: (id) => id === "rs-time-sel" ? null : el, querySelector: () => el },
    Tracks: { LIST: [{ id: "monza" }] }, __apex: { info: () => ({ state: "menu" }), menuPrep: () => ({}) } };
  page.window = page;
  vm.runInNewContext("(function(){" + KICK_MENU("monza", "default", 0, true) + "})()", page,
    { filename: "vm-snippet:devicefarm-menu-timeout" });
  await new Promise(setImmediate);
  assert.equal(page.__dfRace.err, "Error: race never left the menu");
  assert.equal(page.__dfRace.ok, undefined);
});

// #16442 member 3: --test <id> reaches the page in both modes, and a wrong id stops before a device is booked.
test("devicefarm --test: the id is checked first and passed through to BENCHMARK, by run and by auto (#16442)", () => {
  for (const mode of ["run", "auto"]) {
    const r = nodeRun("tools/perf/devicefarm-iphone.mjs", [mode, "--test", "paths; rm"], { APEX_AWS_CLI: "/bin/false" });
    assert.deepEqual([r.status, /not a BENCHMARK test. One of: paths, .*compare/.test(r.stderr)], [1, true], r.stderr);
  }
  const HOST = read("tools/perf/devicefarm-host.mjs"), at = (rel) => ({ filename: absSrc(rel) });
  for (const [rel, src] of [["tools/perf/devicefarm-iphone.mjs", FARM], ["tools/perf/devicefarm-host.mjs", HOST]]) {
    const script = vm.runInNewContext(src.slice(src.indexOf("const BENCH = (id, n)"), src.indexOf("`;", src.indexOf("const BENCH = (id, n)")) + 2) + ";BENCH", {}, at(rel));
    const ran = [], saved = { legs: [1, 2, 3].map((i) => ({ path: "p" + i })) };
    const page = (id, n) => { const js = "(function(){" + script(id, n) + "})()"; return vm.runInNewContext(js, { BenchRun: { KEY: "k", TESTS: [{ id: "paths" }, { id: "compare" }], run: (t) => { ran.push(t); return true; } },
      GameStore: { store: { raw: () => JSON.stringify(saved), rawSet() {} } } }, at(rel)); };
    assert.deepEqual([page("compare", 0).legs.length, page("compare", 2).legs.length, page("livery", 0).ok], [3, 2, false]);
    assert.deepEqual(ran, ["compare", "compare"], "a build without the test runs nothing");
  }
  const from = FARM.indexOf("const SPEC = ("), spec = vm.runInNewContext(FARM.slice(from, FARM.indexOf("\n`;", from) + 3) + ";SPEC", {}, at("tools/perf/devicefarm-iphone.mjs"));
  assert.ok(spec({ legs: 7, test: "compare", perf: "none", url: "u" }).includes("APEX_LEGS=7 APEX_TEST=compare "));
  // The package carries the host script alone: run from an empty folder it must still start (#16442).
  const dir = mkdtempSync(join(tmpdir(), "apex-df-"));
  try { writeFileSync(join(dir, "devicefarm-host.mjs"), HOST); assert.equal(nodeRun(join(dir, "devicefarm-host.mjs"), ["--help"]).status, 0); } finally { rmSync(dir, { recursive: true, force: true }); }
});
