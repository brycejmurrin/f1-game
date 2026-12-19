/* daily-grid.test.mjs — the DAILY RESULT GRID text (#13568), in a VM.
 *
 * js/race/daily-grid.js is pure text over a result: sector colours against reference sectors cut from the
 * medal pole, the day number from a fixed epoch, the time hidden unless SHOW TIME is on, and a safe
 * fallback when sector data or splits are missing.
 *
 * Run: node --test tests/unit/daily-grid.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const host = (v) => JSON.parse(JSON.stringify(v));
const MEDALS = [["platinum", 0.99], ["gold", 1.0], ["silver", 1.03], ["bronze", 1.07]];   // Quali.MEDALS
const GRID_SRC = readFileSync(join(ROOT, "js/race/daily-grid.js"), "utf8");
function loadGrid(extra = {}) {
  const ctx = vm.createContext({ ...extra });
  vm.runInContext(GRID_SRC + "\nthis.DailyGrid = DailyGrid;", ctx, { filename: absSrc("js/race/daily-grid.js") });
  if (!("Quali" in extra)) ctx.DailyGrid.useMedals(MEDALS);
  return ctx.DailyGrid;
}

test("reference sectors cut the pole by the circuit's splits, quantised to milliseconds", () => {
  const D = loadGrid();
  assert.deepEqual(host(D.referenceSectorTimes(90, null)), [30, 30, 30]);
  assert.deepEqual(host(D.referenceSectorTimes(100, [0.25, 0.6])), [25, 35, 40]);
  for (const bad of [[0.6, 0.25], [0, 0.5], [0.5], [NaN, 0.5], [0.3, 1]])
    assert.deepEqual(host(D.referenceSectorTimes(90, bad)), [30, 30, 30], "malformed splits fall back to thirds: " + bad);
  assert.equal(D.referenceSectorTimes(0, null), null);
  assert.equal(D.referenceSectorTimes(NaN, null), null);
});

test("sector colours follow the medal ladder: purple at pole pace, green within silver, yellow within bronze, white beyond", () => {
  const D = loadGrid();
  assert.equal(D.sectorColour(30, 30), "purple");
  assert.equal(D.sectorColour(29.5, 30), "purple");
  assert.equal(D.sectorColour(30.001, 30), "green");
  assert.equal(D.sectorColour(30.9, 30), "green");      // 1.03 × 30
  assert.equal(D.sectorColour(30.901, 30), "yellow");
  assert.equal(D.sectorColour(32.1, 30), "yellow");     // 1.07 × 30
  assert.equal(D.sectorColour(32.101, 30), "white");
  assert.equal(D.sectorColour(Infinity, 30), "none");
  assert.equal(D.sectorColour(null, 30), "none");
  assert.equal(D.sectorColour(30, null), "none");
});

test("thresholds fall back to the built-in ladder when no medals are handed in", () => {
  const D = loadGrid({ Quali: undefined });
  assert.equal(D.sectorColour(30.9, 30), "green");
  assert.equal(D.sectorColour(32.2, 30), "white");
});

test("the day number counts whole days from the fixed epoch", () => {
  const D = loadGrid();
  assert.equal(D.dayNumber(D.EPOCH), 1);
  assert.equal(D.dayNumber("2026-01-02"), 2);
  assert.equal(D.dayNumber("2026-03-29"), 88);   // across a DST change: date-only keys are UTC
  assert.equal(D.dayNumber("2027-01-01"), 366);
  assert.equal(D.dayNumber("not-a-day"), null);
});

const base = { day: "2026-01-10", trackName: "Monza", weather: "rain", sectors: [29.9, 30.5, 31.5], pole: 90, splits: null,
  medal: "gold", streak: 4, best: 91.9, fmtTime: (t) => "1:" + (t - 60).toFixed(3) };

test("the grid text: day number, circuit, weather glyph, three squares, medal and streak; time hidden by default", () => {
  const D = loadGrid();
  const t = D.text(base);
  assert.equal(t, "APEX DAILY #10 · MONZA 🌧️\n🟪 🟩 🟨\nGOLD · 🔥4");
});

test("SHOW TIME adds the exact lap time", () => {
  const D = loadGrid();
  assert.equal(D.text({ ...base, showTime: true }), "APEX DAILY #10 · MONZA 🌧️\n🟪 🟩 🟨 · 1:31.900\nGOLD · 🔥4");
  assert.equal(D.text({ ...base, best: undefined, showTime: true }).split("\n")[1], "🟪 🟩 🟨 · NO LAP");
  assert.equal(D.showTime(), false, "the toggle starts off");
  assert.equal(D.showTime(true), true);
});

test("missing sector data or pole falls back to dark squares, never throws", () => {
  const D = loadGrid();
  assert.equal(D.text({ ...base, sectors: null }).split("\n")[1], "⬛ ⬛ ⬛");
  assert.equal(D.text({ ...base, sectors: [29, Infinity] }).split("\n")[1], "🟪 ⬛ ⬛");
  assert.equal(D.text({ ...base, pole: null }).split("\n")[1], "⬛ ⬛ ⬛");
  assert.equal(D.text({ ...base, medal: null, streak: 0, weather: "unknown" }), "APEX DAILY #10 · MONZA\n🟪 🟩 🟨\nNO MEDAL");
});

test("gridText reads the live Daily: share result, session sector bests and the medal pole", () => {
  const D = loadGrid();
  const G = {
    daily: { current: () => ({ day: "2026-01-10", trackName: "Monza" }),
      shareResult: () => ({ day: "2026-01-10", trackName: "Monza", weather: "dry", best: 91, medal: "platinum", streak: 2 }),
      bestLapSectors: () => [29, 31, 40] },
    sectorBests: [1, 1, 1],   // stitched session bests: never the grid's squares
    referencePole: (k) => (k === "medal" ? 90 : 0), track: { def: { name: "Monza", sectors: null } },
    fmtTime: (t) => String(t),
  };
  assert.equal(D.gridText(G, { showTime: false }), "APEX DAILY #10 · MONZA ☀️\n🟪 🟨 ⬜\nGOLD · 🔥2");
  assert.equal(D.gridText(G, { showTime: true }).split("\n")[1], "🟪 🟨 ⬜ · 91");
  const bare = { daily: { current: () => null, shareResult: () => ({}) }, track: { def: { name: "Spa" } } };
  assert.doesNotThrow(() => D.gridText(bare));
});

test("weekly and evening headers keep their own titles", () => {
  const D = loadGrid();
  assert.equal(D.text({ ...base, weekly: true, day: "2026-W02" }).split("\n")[0], "APEX WEEKLY CUP 2026-W02 · MONZA 🌧️");
  assert.equal(D.text({ ...base, evening: true }).split("\n")[0], "APEX EVENING RUN #10 · MONZA 🌧️");
});

test("the built-in ladder colours every sector exactly as the game's Quali.MEDALS does", () => {
  const withQuali = loadGrid(), without = loadGrid({ Quali: undefined });
  for (let t = 29.5; t <= 33; t += 0.0005) assert.equal(without.sectorColour(t, 30), withQuali.sectorColour(t, 30), "t=" + t);
});

function fakeDom() {
  const made = [];
  const el = () => { const e = { attrs: {}, textContent: "", setAttribute(k, v) { this.attrs[k] = v; } }; made.push(e); return e; };
  return { document: { createElement: el }, made };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

test("mount: COPY RESULT GRID copies the grid on desktop; SHOW TIME toggles the time in and out", async () => {
  const dom = fakeDom(), copied = [];
  const D = loadGrid({ document: dom.document, matchMedia: () => ({ matches: false }), setTimeout });
  const clipboard = { write: async (t) => { copied.push(t); return true; } };
  const kids = [], container = { appendChild: (e) => kids.push(e) };
  const G = { daily: { current: () => null, shareResult: () => ({ day: "2026-01-10", trackName: "Monza", weather: "dry", best: 91, medal: "gold", streak: 0 }), bestLapSectors: () => [29, 31, 40] },
    referencePole: () => 90, track: { def: { sectors: null } }, fmtTime: (t) => "T" + t };
  const { button, toggle } = D.mount(container, G, undefined, { medals: MEDALS, clipboard });
  assert.equal(kids.length, 2);
  assert.equal(button.textContent, "COPY RESULT GRID");
  assert.equal(toggle.attrs["aria-pressed"], "false");
  button.onclick(); await flush();
  assert.equal(copied[0], "APEX DAILY #10 · MONZA ☀️\n🟪 🟨 ⬜\nGOLD");
  assert.equal(button.textContent, "COPIED");
  toggle.onclick();
  assert.equal(toggle.attrs["aria-pressed"], "true");
  assert.equal(button.textContent, "COPY RESULT GRID");
  button.onclick(); await flush();
  assert.equal(copied[1].split("\n")[1], "🟪 🟨 ⬜ · T91");
  toggle.onclick();
  assert.equal(D.showTime(), false);
});

test("deliver: the share sheet on touch; a cancelled sheet copies nothing, another share error falls back to the clipboard", async () => {
  const copied = [];
  const clipboard = { write: async (t) => { copied.push(t); return true; } };
  const mk = (share) => loadGrid({ navigator: { share }, matchMedia: () => ({ matches: true }) });
  assert.equal(await mk(async () => {}).deliver("x", clipboard), "shared");
  assert.equal(await mk(async () => { const e = new Error("no"); e.name = "AbortError"; throw e; }).deliver("x", clipboard), "cancelled");
  assert.equal(copied.length, 0);
  assert.equal(await mk(async () => { throw new Error("NotAllowed"); }).deliver("y", clipboard), "copied");
  assert.deepEqual(copied, ["y"]);
  assert.equal(await loadGrid({ matchMedia: () => ({ matches: false }) }).deliver("z"), "failed", "no clipboard, no sheet");
});
