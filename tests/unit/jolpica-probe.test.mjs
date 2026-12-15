/* tools/net/jolpica-probe.mjs: the Data Hub standings probe (and its --openf1 mode). Pins the parse of a Jolpica driverstandings body (a
   trimmed FIXTURE in the real MRData shape) into the season-year triage verdicts ok / empty / mismatch / shape, the URL
   it reads, the live-page expression it prints, and the flags. No network: main runs on a stubbed fetch. */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { standingsUrl, standingsList, summarize, formatSummary, pageExpr, parseArgs, main, JOLPICA,
  OPENF1, OPENF1_COUNTS, openf1Url, inLiveWindow, summarizeOpenf1, formatOpenf1 } from "../../tools/net/jolpica-probe.mjs";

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

// --openf1: the real `/sessions?session_key=latest` row (2026 Abu Dhabi race, read 2026-12-14) and OpenF1's 404 body
// for an empty answer; a 401 is the live-window refusal (liveLockout in js/data/tab-utils.js).
const SESSION = { session_key: 11436, session_type: "Race", session_name: "Race", date_start: "2026-12-06T13:00:00+00:00",
  date_end: "2026-12-06T15:00:00+00:00", meeting_key: 1302, circuit_key: 70, circuit_short_name: "Yas Marina Circuit",
  country_key: 21, country_code: "UAE", country_name: "United Arab Emirates", location: "Yas Marina", gmt_offset: "04:00:00",
  year: 2026, is_cancelled: false };
const AFTER = Date.parse("2026-12-14T12:00:00Z");
const res = (status, body) => ({ status, json: async () => body });
/** A stub OpenF1: `/sessions` answers SESSION, each counted endpoint answers `per[what]` (a row count, or a Response). */
function openf1Stub(per, sessions = res(200, [SESSION])) {
  const urls = [];
  const fetchImpl = async (u) => {
    urls.push(u);
    if (u === OPENF1 + "/sessions?session_key=latest") return sessions;
    const what = u.slice(OPENF1.length + 1, u.indexOf("?"));
    const v = per[what];
    return typeof v === "number" ? (v ? res(200, Array.from({ length: v }, (_, i) => ({ driver_number: i + 1 }))) : res(404, { detail: "No results found." })) : v;
  };
  return { urls, fetchImpl };
}

test("--openf1: the live window and the verdicts ok / empty / lockout / shape", () => {
  assert.equal(inLiveWindow(SESSION, Date.parse("2026-12-06T12:31:00Z")), true, "30 min before the start");
  assert.equal(inLiveWindow(SESSION, Date.parse("2026-12-06T15:29:00Z")), true, "30 min after the end");
  assert.equal(inLiveWindow(SESSION, Date.parse("2026-12-06T15:31:00Z")), false);
  assert.equal(inLiveWindow({}, AFTER), false);
  assert.deepEqual(summarizeOpenf1(SESSION, { drivers: 22, session_result: 22, laps: 1157 }, AFTER),
    { session: "11436", name: "Race", location: "Yas Marina", start: "2026-12-06T13:00:00+00:00", live: false,
      counts: { drivers: 22, session_result: 22, laps: 1157 }, verdict: "ok" });
  assert.equal(summarizeOpenf1(SESSION, { drivers: 22, session_result: 0, laps: 0 }, AFTER).verdict, "empty");
  assert.equal(summarizeOpenf1(SESSION, { drivers: { status: 401 } }, AFTER).verdict, "lockout");
  assert.equal(summarizeOpenf1(null, {}, AFTER, 403).verdict, "lockout", "/sessions itself refused");
  assert.equal(summarizeOpenf1(null, {}, AFTER).verdict, "shape");
  assert.equal(formatOpenf1(summarizeOpenf1(SESSION, { drivers: 22, session_result: 22, laps: 1157 }, AFTER)),
    "openf1 latest: verdict=ok session=11436 Race Yas Marina 2026-12-06 live=no drivers=22 session_result=22 laps=1157");
  assert.equal(formatOpenf1(summarizeOpenf1(SESSION, { drivers: { status: 401 } }, Date.parse("2026-12-06T14:00:00Z"))),
    "openf1 latest: verdict=lockout session=11436 Race Yas Marina 2026-12-06 live=yes drivers=HTTP 401" +
    "  (401/403: OpenF1's live window, the LIVE SESSION IN PROGRESS card; live=no with a 403: the agent proxy)");
});

test("--openf1 main on a stubbed fetch: URLs, the 404 empty body, refusals, exit codes", async () => {
  assert.equal(parseArgs(["--openf1"]).openf1, true);
  assert.throws(() => parseArgs(["--openf1", "--year", "2025"]), /--openf1/);
  assert.throws(() => parseArgs(["--openf1", "--page-expr"]), /--openf1/);
  const ok = openf1Stub({ drivers: 22, session_result: 22, laps: 1157 });
  const out = [];
  assert.equal(await main(["--openf1", "--json"], { fetchImpl: ok.fetchImpl, log: (s) => out.push(s), error: () => {}, now: () => AFTER }), 0);
  assert.deepEqual(JSON.parse(out[0]).counts, { drivers: 22, session_result: 22, laps: 1157 });
  assert.deepEqual(ok.urls, [OPENF1 + "/sessions?session_key=latest", ...OPENF1_COUNTS.map((w) => openf1Url(w, 11436))]);
  assert.equal(openf1Url("laps", 11436), "https://api.openf1.org/v1/laps?session_key=11436");
  const empty = openf1Stub({ drivers: 22, session_result: 0, laps: 0 }), eOut = [];
  assert.equal(await main(["--openf1", "--json"], { fetchImpl: empty.fetchImpl, log: (s) => eOut.push(s), error: () => {}, now: () => AFTER }), 1);
  assert.equal(JSON.parse(eOut[0]).verdict, "empty");
  const locked = openf1Stub({}, res(401, { detail: "live" })), lOut = [];
  assert.equal(await main(["--openf1", "--json"], { fetchImpl: locked.fetchImpl, log: (s) => lOut.push(s), error: () => {}, now: () => AFTER }), 1);
  assert.equal(JSON.parse(lOut[0]).verdict, "lockout");
  assert.equal(locked.urls.length, 1, "a refused /sessions stops there");
  const broken = openf1Stub({ drivers: res(500, null) });
  assert.equal(await main(["--openf1"], { fetchImpl: broken.fetchImpl, log: () => {}, error: () => {}, now: () => AFTER }), 3);
});
