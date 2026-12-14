/* tools/net/jolpica-probe.mjs: the Data Hub standings probe. Pins the parse of a Jolpica driverstandings body (a
   trimmed FIXTURE in the real MRData shape) into the season-year triage verdicts ok / empty / mismatch / shape, the URL
   it reads, the live-page expression it prints, and the flags. No network: main runs on a stubbed fetch. */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { standingsUrl, standingsList, summarize, formatSummary, pageExpr, parseArgs, main, JOLPICA } from "../../tools/net/jolpica-probe.mjs";

const body = (season, rows) => ({ MRData: { xmlns: "", series: "f1", limit: "100", offset: "0", total: String(rows.length),
  StandingsTable: { season, round: "21", StandingsLists: season == null ? [] : [{ season, round: "21", DriverStandings: rows }] } } });
const ROWS = [
  { position: "1", points: "390", wins: "7", Driver: { driverId: "norris", code: "NOR", familyName: "Norris" }, Constructors: [{ name: "McLaren" }] },
  { position: "2", points: "366", wins: "6", Driver: { driverId: "piastri", code: "PIA", familyName: "Piastri" }, Constructors: [{ name: "McLaren" }] },
];

test("summarize: the season-year verdicts", () => {
  assert.deepEqual(summarize(body("2026", ROWS), 2026),
    { asked: "2026", season: "2026", round: "21", rows: 2, total: 2, leader: "NOR 390", verdict: "ok" });
  assert.equal(summarize(body("2025", ROWS), "2026").verdict, "mismatch", "another season's body under this URL");
  assert.equal(summarize(body("2026", []), "2026").verdict, "empty");
  assert.equal(summarize(body(null, []), "2026").verdict, "empty", "an empty StandingsLists");
  assert.equal(summarize({ MRData: {} }, "2026").verdict, "shape");
  assert.equal(summarize(null, "2026").verdict, "shape");
});

test("standingsList mirrors jStandingsList; the URL is the hub's", () => {
  assert.equal(standingsList(body("2026", ROWS)).season, "2026");
  assert.equal(standingsList({}), null);
  assert.equal(standingsUrl("2026"), JOLPICA + "/2026/driverstandings.json?limit=100");
});

test("formatSummary names the verdict and its branch", () => {
  assert.equal(formatSummary(summarize(body("2026", ROWS), "2026")), "jolpica 2026: verdict=ok season=2026 round=21 rows=2/2 leader=NOR 390");
  assert.equal(formatSummary(summarize(body("2025", ROWS), "2026")),
    "jolpica 2026: verdict=mismatch season=2025 round=21 rows=2/2 leader=NOR 390  (standingsSeasonOk refuses this body: the page shows the fallback)");
});

/** Runs a page expression in a VM with a stub page: localStorage, LazyBundles, F1API. */
async function runPage(expr) {
  // Object.keys(localStorage) lists the stored keys in a browser: own enumerable props here, methods hidden.
  const ls = { "apex26.api.https://x/2025": "{}", "apex26.api.https://x/2026": "{}", "apex26.lang": "en" };
  Object.defineProperty(ls, "getItem", { value: (k) => (Object.hasOwn(ls, k) ? ls[k] : null) });
  Object.defineProperty(ls, "removeItem", { value: (k) => { delete ls[k]; } });
  let loaded = 0;
  const ctx = vm.createContext({ localStorage: ls, LazyBundles: Object.freeze({ create: () => null, live: () => ({ ensureDataHub: async () => { loaded++; } }) })   /* the page shape: the global is the factory (js/core/lazy-bundles.js), live() its instance; #11189 caught a stub that skipped live() */, F1API: { season: () => "2026" } });
  const r = await vm.runInContext(expr, ctx, { filename: path.join(ROOT, "tools/net/jolpica-probe.mjs") });
  return { r, loaded, left: Object.keys(ls) };
}

test("pageExpr: loads the hub, reads F1API.season(); clears apex26.api.* only with --clear", async () => {
  const plain = await runPage(pageExpr());
  assert.equal(plain.loaded, 1);
  assert.equal(plain.r.season, "2026");
  assert.equal(plain.r.cleared, 0);
  assert.equal(plain.left.length, 3, "nothing removed without --clear");
  const wipe = await runPage(pageExpr({ clear: true }));
  assert.equal(wipe.r.cleared, 2);
  assert.deepEqual(wipe.left, ["apex26.lang"], "only the CACHE_PREFIX keys go");
});

test("parseArgs and main on a stubbed fetch (no network)", async () => {
  assert.equal(parseArgs(["--year", "2025"]).year, "2025");
  assert.throws(() => parseArgs(["--year", "25"]), /season/);
  assert.throws(() => parseArgs(["--clear"]), /--page-expr/);
  assert.throws(() => parseArgs(["--x"]), /unknown/);
  const urls = [], out = [];
  const fetchImpl = async (u) => { urls.push(u); return { status: 200, json: async () => body("2025", ROWS) }; };
  assert.equal(await main(["--year", "2026", "--json"], { fetchImpl, log: (s) => out.push(s), error: () => {} }), 1);
  assert.equal(JSON.parse(out[0]).verdict, "mismatch");
  assert.deepEqual(urls, [JOLPICA + "/2026/driverstandings.json?limit=100"]);
  assert.equal(await main([], { fetchImpl: async () => ({ status: 407 }), log: () => {}, error: () => {} }), 3);
  assert.equal(await main([], { fetchImpl: async () => { throw new Error("TLS"); }, log: () => {}, error: () => {} }), 3);
  let fetched = false;
  assert.equal(await main(["--page-expr"], { fetchImpl: async () => { fetched = true; }, log: () => {}, error: () => {} }), 0);
  assert.equal(fetched, false, "--page-expr never fetches");
});
