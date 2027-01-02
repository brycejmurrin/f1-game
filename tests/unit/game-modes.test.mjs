/* game-modes.test.mjs — #9562 m1 (#6545 P7): the title-flow door table and the mode-writer pin.
 * Characterization: every TitleFlow door writes the same ordered G.flow / G.session pair, and nothing
 * else among the mode flags, before and after the writes moved into GameModes.enter
 * (js/race/session-entry.js, the eager slot; js/race/session-kind.js stays lazy). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (rel) => fs.readFileSync(absSrc(rel), "utf8");
const MODE_KEYS = new Set(["flow", "session", "practice", "duel", "timeTrial"]);
const tick = () => new Promise((r) => setTimeout(r, 0));

function boot({ share = null } = {}) {
  const writes = [], btns = {};
  const base = {
    flow: "title", session: "none", practice: false, duel: false, timeTrial: false,
    soundOn: false, trackIdx: 0, season: null, announce() {}, buildSelect() {}, scheduleFlybyTrack() {},
    daily: { select() {}, stop() {} }, netLobby: { open() {} },
    els: { overlay: { hidden: false, addEventListener() {} }, select: { hidden: true } },
    $: (id) => btns[id] || (btns[id] = { id, addEventListener() {} }),
  };
  // Every mode-flag write, in order: the flow setter (game.js setFlow) must still run before session.
  const G = new Proxy(base, { set(t, k, v) { if (MODE_KEYS.has(k)) writes.push(`${String(k)}=${v}`); t[k] = v; return true; } });
  const ctx = vm.createContext({
    I18n: { ...i18nStub(), onChange() {} }, Log: { info() {}, warn() {} }, Promise, GameAudio: { uiSelect() {} },
    Screens: { go() {} }, UiLayers: { inRace: () => false, top: () => null },
    GhostShare: { consumeHash: async () => null },
    DailyChallenge: { dayKey: () => "2026-12-08" }, Tracks: { LIST: [{ id: "monza" }] }, Teams: { LIST: [] },
    SeasonCal: { load: () => ({ round: 0 }), trackIndex: () => 0, rounds: () => 1 },
    DeepLink: { create() {}, stageChallenge() {} }, UiExperience: { leavePracticePick() {} },
    window: { addEventListener() {} }, location: { hash: share ? "#share=x" : "" },
    ...(share ? { ShareCode: { consumeHash: async ({ apply }) => apply({}), apply: (d, o) => share(o) } } : {}),
  });
  vm.runInContext(read("js/race/session-entry.js"), ctx, { filename: absSrc("js/race/session-entry.js") });
  vm.runInContext(read("js/ui/title-flow.js").replace(/^const TitleFlow/m, "var TitleFlow"), ctx, { filename: absSrc("js/ui/title-flow.js") });
  const api = ctx.TitleFlow.create(G, { vt: (f) => f(), restoreFreePlaySelection() {}, refreshTitle() {},
    careerUi: { openSlots() {}, openHub() {} }, selectCareer() {}, ensureNet: () => Promise.resolve(true) });
  return { G, api, writes, btns };
}

// Door id → the ordered mode-flag writes it made on the tip f1d469e6 (before GameModes).
const DOORS = {
  "mb-race": ["flow=gp", "session=race"],
  "mb-vs": ["flow=gp", "session=race"],
  "mb-tt": ["flow=gp", "session=tt"],
  "mb-evening": ["flow=gp", "session=tt"],
  "mb-weekly": ["flow=gp", "session=tt"],
  "mb-season": ["flow=season", "session=race"],
  "openCareer": ["flow=career", "session=race"],
  "share:openDaily": ["flow=gp", "session=tt"],
  "share:openTrack": ["flow=gp", "session=tt"],
};

test("each title-flow door writes the same {flow, session} pair, in order, and no other mode flag", async () => {
  const got = {};
  for (const id of Object.keys(DOORS)) {
    if (id.startsWith("share:")) {
      const hook = id.slice(6);
      const h = boot({ share: (o) => o[hook]({}, { day: "2026-12-08", mode: "tt" }) });
      await tick(); await tick();
      got[id] = h.writes;
      continue;
    }
    const h = boot();
    await tick();
    h.writes.length = 0;   // boot-time consumeGhostHash writes nothing; keep only the door's
    if (id === "openCareer") h.api.openCareer();
    else h.btns[id].onclick();
    await tick(); await tick();
    got[id] = h.writes;
  }
  assert.deepEqual(got, DOORS);
});

// Shrink-only pin: direct `G.flow =` / `G.session =` write lines outside the one writer's file.
// 24 on f1d469e6; m1 re-points title-flow's 6 (≤ 18); m2 re-points the other 18 (0, #9562).
const WRITER = "js/race/session-entry.js";
const CEILING = 0;
function directWriteLines() {
  const rows = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith(".js") && rel !== WRITER)
        read(rel).split("\n").forEach((line, i) => { if (/G\.(flow|session) = /.test(line)) rows.push(`${rel}:${i + 1}`); });
    }
  };
  walk("js");
  return rows;
}

test("direct G.flow / G.session write lines outside GameModes only shrink", () => {
  const rows = directWriteLines();
  assert.ok(rows.length <= CEILING, `${rows.length} direct mode-write lines (ceiling ${CEILING}); route new ones through GameModes.enter:\n${rows.join("\n")}`);
});

// m2 entry points: the writes each makes, in order, on a recording G (the shapes the re-pointed sites wrote by hand).
function recorder(extra = {}) {
  const writes = [];
  const base = { flow: "title", session: "none", practice: false, duel: false, timeTrial: false, ...extra };
  const G = new Proxy(base, { set(t, k, v) { if (MODE_KEYS.has(k)) writes.push(`${String(k)}=${v}`); t[k] = v; return true; } });
  return { G, writes };
}
function gameModes(ctxExtra = {}) {
  const ctx = vm.createContext({ ...ctxExtra });
  vm.runInContext(read(WRITER), ctx, { filename: absSrc(WRITER) });
  return ctx.GameModes;
}

test("GameModes.setFlow writes flow only; restore writes the exact {flow, session} pair, flow first", () => {
  const GM = gameModes();
  let r = recorder();
  GM.setFlow(r.G, "gp");
  assert.deepEqual(r.writes, ["flow=gp"]);
  r = recorder();
  GM.restore(r.G, { flow: "career", session: "quali", track: 3, duel: true });   // extra keys ignored
  assert.deepEqual(r.writes, ["flow=career", "session=quali"]);
});

test("GameModes.openPicker builds the picker, shows it over the title, and queues the flyby only when asked", () => {
  const calls = [];
  const GM = gameModes({ Screens: { go: (id, o) => calls.push(`go:${id}:${o.hide.join(",")}`) } });
  const G = { buildSelect: () => calls.push("build"), scheduleFlybyTrack: (b) => calls.push(`flyby:${b}`) };
  GM.openPicker(G, { flyby: true });
  assert.deepEqual(calls, ["build", "go:select:overlay", "flyby:true"]);
  calls.length = 0;
  GM.openPicker(G);
  assert.deepEqual(calls, ["build", "go:select:overlay"]);
  calls.length = 0;
  GM.openPicker({ buildSelect: () => calls.push("build") }, { flyby: true });   // no flyby hook: skipped, as title-menu guarded it
  assert.deepEqual(calls, ["build", "go:select:overlay"]);
});

// m3 (#6545 P9): per-mode results hooks. Mode → the sheet endRace builds and the step RESULTS' next button takes,
// as game.js's inline branches routed them on b40305e2 (before the hooks): endRace tested isQuali() then
// isTimeTrial() and otherwise classified the race; resNext tested isCareer() then isChampionship(), else restarted.
const RESULT_MODES = {
  race: [{ flow: "gp", session: "race" }, { sheet: "race", next: "again" }],
  season: [{ flow: "season", session: "race" }, { sheet: "race", next: "season" }],
  "season-quali": [{ flow: "season", session: "quali" }, { sheet: "quali", next: "season" }],
  career: [{ flow: "career", session: "race" }, { sheet: "race", next: "career" }],
  "career-quali": [{ flow: "career", session: "quali" }, { sheet: "quali", next: "career" }],
  duel: [{ flow: "gp", session: "race", duel: true }, { sheet: "race", next: "again" }],
  daily: [{ flow: "gp", session: "tt", timeTrial: true }, { sheet: "tt", next: "again" }],
  tt: [{ flow: "gp", session: "tt" }, { sheet: "tt", next: "again" }],
  "learn-drill-tt": [{ flow: "gp", session: "tt", practice: true }, { sheet: "tt", next: "again" }],
  "learn-drill-race": [{ flow: "gp", session: "race", practice: true }, { sheet: "race", next: "again" }],
  "vs-friend": [{ flow: "gp", session: "race", netPlay: true }, { sheet: "race", next: "again" }],
};
function routeOf(GM, G) {
  let sheet = null, next = null;
  const built = GM.resultsSheet(G, { quali: () => { sheet = "quali"; }, tt: () => { sheet = "tt"; } });
  sheet = built ? sheet || "own" : "race";   // own: the hook built a sheet of its own; race: endRace classifies
  GM.resultsNext(G, { career: () => { next = "career"; }, season: () => { next = "season"; }, again: () => { next = "again"; } });
  return { sheet, next };
}

test("each mode's results hook builds the same sheet and sends NEXT to the same step as endRace / resNext did", () => {
  const GM = gameModes();
  const got = {};
  for (const [id, [G]] of Object.entries(RESULT_MODES)) got[id] = routeOf(GM, { ...G });
  assert.deepEqual(got, Object.fromEntries(Object.entries(RESULT_MODES).map(([id, [, want]]) => [id, want])));
  assert.equal(GM.resultsHook({ flow: "career", session: "race" }, "next").mode, "career", "results-sheet.js labels RETURN TO CAREER from this mode");
  assert.equal(GM.resultsHook({ flow: "season", session: "race" }, "next").mode, "season");
});

test("a new mode adds its results hook through GameModes.defineResults, with endRace and resNext unchanged", () => {
  const GM = gameModes();
  const calls = [];
  GM.defineResults({ mode: "stub", match: (G) => G.flow === "stub",
    sheet: (G, s) => { calls.push("stub-sheet"); return true; }, next: (G, n) => { calls.push("stub-next"); n.again(); } });
  const r = routeOf(GM, { flow: "stub", session: "race" });
  assert.deepEqual(calls, ["stub-sheet", "stub-next"]);
  assert.deepEqual(r, { sheet: "own", next: "again" }, "the stub built its own sheet (endRace stops), then restarted");
  assert.deepEqual(routeOf(GM, { flow: "gp", session: "race" }), { sheet: "race", next: "again" }, "the catch-all race hook still answers the rest");
  assert.throws(() => GM.defineResults({ mode: "bad" }), /match/);
  assert.throws(() => GM.defineResults({ mode: "race", match: () => true }), /catch-all/, "the catch-all keeps its sheet and next");
});
