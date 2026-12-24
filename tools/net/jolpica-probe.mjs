#!/usr/bin/env node
/**
 * @doc Data Hub probe: Jolpica `/<year>/driverstandings.json` via the agent proxy; season served, rows, verdict.
 * @skill data-hub
 *
 *   node tools/net/jolpica-probe.mjs [--year 2026] [--json]
 *   node tools/net/jolpica-probe.mjs --page-expr [--clear]     # the live-page twin: an expression for evaluate_script / apex_eval
 *   node tools/net/jolpica-probe.mjs --openf1 [--json]         # OpenF1's latest session and its row counts
 *   node tools/net/jolpica-probe.mjs --openf1 --shape [--json] # live OpenF1 keys vs the committed recording (weekly CI)
 *
 * Re-derives the "TAGGED, mid-season" row of the data-hub skill's season-year triage: the page asks the year from its
 * own clock (`season()` in js/data/api.js), reads `StandingsLists[0]` through `jStandingsList`, and `standingsSeasonOk`
 * refuses a body whose season differs. This reads the same body from here, so `verdict` says which branch you are in:
 *   ok        the asked season, rows present         empty     the list or its DriverStandings is empty (Jan → opener: intended)
 *   mismatch  another season's body under this URL  shape     no MRData.StandingsTable.StandingsLists (feed changed)
 * --page-expr prints (never runs) a page expression that loads the hub (`LazyBundles.live().ensureDataHub`: the global is the factory, live() the instance game.js made) and returns
 * `F1API.season()` and the page clock; --clear also removes every `apex26.api.` cache key (CACHE_PREFIX). A 403/407 or
 * TLS error is the agent proxy (/root/.ccr/README.md), not Jolpica. Exit: 0 ok, 1 empty / mismatch / shape / lockout, 2 bad args,
 * 3 network.
 * --openf1 reads OpenF1's `/sessions?session_key=latest`, then counts that session's rows on the endpoints RESULTS and
 * WATCH & DRIVE read (OPENF1_COUNTS). Verdict: ok · empty (a 0 count: free data not published yet; the hub caches an
 * empty answer 10 min, EMPTY_TTL_MS) · lockout (a 401/403: OpenF1's live window, liveLockout in js/data/tab-utils.js;
 * `live=yes` says the clock is inside it, `live=no` with a 403 points at the proxy) · shape (no session row).
 * --openf1 --shape re-reads the recorded session's bodies (SHAPE_BODIES) and diffs their keys against SHAPE_FIXTURE:
 * verdict drift (a recorded key gone, i.e. a rename like pit_duration → lane_duration, or a key added on a raw body;
 * exit 1), lockout (exit 1), ok.
 * Both --openf1 modes space their reads (OPENF1_GAP_MS) and wait out a 429 (OPENF1_RETRIES per run); one that outlasts
 * the retries is exit 3. `.github/workflows/api-shape-probe.yml` runs it weekly and files one issue on drift.
 */
import { exitIfHelp } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { proxyFetch } from "../lib/proxy-fetch.mjs";

const USAGE = `usage: node tools/net/jolpica-probe.mjs [--year <yyyy>] [--json] | --page-expr [--clear] | --openf1 [--shape] [--json]
  Fetches Jolpica's driver standings for a season and reports the season it served, the row count and a verdict.
  --year <yyyy>  the season to ask (default: this machine's clock year, as the page's season() does)
  --json         the summary as JSON
  --page-expr    print the live-page expression (F1API.season() after ensureDataHub) instead of fetching
  --clear        with --page-expr: the expression also clears the apex26.api.* cache keys
  --openf1       OpenF1 instead: the latest session, its drivers/session_result/laps row counts, ok/empty/lockout/shape
  --shape        with --openf1: diff the live keys of the recorded session against tests/fixtures/openf1-baku-2026-race.json: ok/drift/lockout
  exit: 0 ok, 1 empty/mismatch/shape/lockout/drift, 2 bad args, 3 network/proxy error`;

/** JOLPICA in js/data/api.js. */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const JOLPICA = "https://api.jolpi.ca/ergast/f1";
export const CACHE_PREFIX = "apex26.api.";
/** OPENF1 in js/data/api.js, and the per-session endpoints --openf1 counts (RESULTS and WATCH & DRIVE read them). */
export const OPENF1 = "https://api.openf1.org/v1";
export const OPENF1_COUNTS = ["drivers", "session_result", "laps"];
export const openf1Url = (what, key) => `${OPENF1}/${what}?session_key=${encodeURIComponent(key)}`;
const LIVE_PAD_MS = 30 * 60 * 1000;

/** OpenF1's free tier is 3 requests/s and 30/min (js/data/api-transport.js): the gap between reads, as MIN_GAP_MS there. */
export const OPENF1_GAP_MS = 400;
/** 429 retries for the WHOLE run, not per read: with RETRY_CAP_MS that bounds the waiting at 4.5 min, inside the
 *  workflow's 10 min job timeout. */
export const OPENF1_RETRIES = 3;
const RETRY_BASE_MS = 20_000, RETRY_CAP_MS = 90_000;
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

/** The wait before 429 retry `attempt` (0-based): `Retry-After` (seconds or an HTTP date) when it parses, else
 *  20 s x 2^attempt (proxy-fetch's curl answer carries no headers); never over RETRY_CAP_MS. Pure. */
export function retryWaitMs(header, attempt, nowMs) {
  const raw = String(header ?? "").trim();
  const asked = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - nowMs;
  return Math.min(RETRY_CAP_MS, Number.isFinite(asked) ? Math.max(OPENF1_GAP_MS, asked) : RETRY_BASE_MS * 2 ** attempt);
}

/** The URL the hub's driverStandings(year) reads (first page; Jolpica pages at limit 100). Pure. */
export const standingsUrl = (year) => `${JOLPICA}/${year}/driverstandings.json?limit=100`;

/** `StandingsLists[0]`, as jStandingsList in js/data/api.js; null when the shape is not there. Pure. */
export function standingsList(json) {
  const lists = json && json.MRData && json.MRData.StandingsTable && json.MRData.StandingsTable.StandingsLists;
  return (Array.isArray(lists) && lists[0]) || null;
}

/** The probe summary of one body for the asked year. Pure. */
export function summarize(json, asked) {
  const want = String(asked);
  const lists = json && json.MRData && json.MRData.StandingsTable && json.MRData.StandingsTable.StandingsLists;
  if (!Array.isArray(lists)) return { asked: want, season: null, round: null, rows: 0, total: null, leader: null, verdict: "shape" };
  const sl = standingsList(json);
  const rows = sl && Array.isArray(sl.DriverStandings) ? sl.DriverStandings : [];
  const lead = rows[0] && rows[0].Driver;
  const total = json.MRData.total == null ? null : Number(json.MRData.total);
  const s = {
    asked: want, season: sl && sl.season != null ? String(sl.season) : null, round: sl && sl.round != null ? String(sl.round) : null,
    rows: rows.length, total, leader: lead ? `${lead.code || lead.familyName || "?"} ${rows[0].points ?? "?"}` : null, verdict: "ok",
  };
  if (!rows.length) s.verdict = "empty";
  else if (s.season && s.season !== want) s.verdict = "mismatch";
  return s;
}

/** The one-line report. Pure. */
export function formatSummary(s) {
  const why = { ok: "", empty: "  (empty: intended Jan → opener; mid-season it is the bug row)",
    mismatch: "  (standingsSeasonOk refuses this body: the page shows the fallback)", shape: "  (no StandingsLists: the feed shape changed)" }[s.verdict];
  return `jolpica ${s.asked}: verdict=${s.verdict} season=${s.season ?? "-"} round=${s.round ?? "-"} rows=${s.rows}` +
    `${s.total != null ? "/" + s.total : ""}${s.leader ? " leader=" + s.leader : ""}${why}`;
}

/** The live-page expression (never run here): load the hub, then the page's season and clock; optionally clear the cache. Pure. */
export function pageExpr({ clear = false } = {}) {
  const wipe = clear
    ? `const cleared = Object.keys(localStorage).filter((k) => k.startsWith(${JSON.stringify(CACHE_PREFIX)})); cleared.forEach((k) => localStorage.removeItem(k)); `
    : "const cleared = []; ";
  return `(async () => { await LazyBundles.live().ensureDataHub(); ${wipe}` +
    `return { season: F1API.season(), clock: new Date().toString(), cleared: cleared.length }; })()`;
}

/** Inside OpenF1's live window (30 min before the start until 30 min after the end)? Pure. */
export function inLiveWindow(session, nowMs) {
  const start = Date.parse(session && session.date_start), end = Date.parse(session && session.date_end);
  return Number.isFinite(start) && Number.isFinite(end) && nowMs >= start - LIVE_PAD_MS && nowMs <= end + LIVE_PAD_MS;
}

/** The --openf1 summary. `session` is the latest session row (null when refused or absent); `counts` maps an endpoint
 *  to its row count, or to `{ status }` when OpenF1 refused it; `refused` is the status when /sessions itself was. Pure. */
export function summarizeOpenf1(session, counts, nowMs, refused = null) {
  const lockout = (v) => v && typeof v === "object" && (v.status === 401 || v.status === 403);
  const s = {
    session: session && session.session_key != null ? String(session.session_key) : null,
    name: (session && session.session_name) || null, location: (session && session.location) || null,
    start: (session && session.date_start) || null, live: !!session && inLiveWindow(session, nowMs),
    counts: Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, typeof v === "number" ? v : `HTTP ${v.status}`])),
    verdict: "ok",
  };
  if (refused === 401 || refused === 403 || Object.values(counts).some(lockout)) s.verdict = "lockout";
  else if (!s.session) s.verdict = "shape";
  else if (Object.values(counts).some((v) => v === 0)) s.verdict = "empty";
  return s;
}

/** The --openf1 one-line report. Pure. */
export function formatOpenf1(s) {
  const why = { ok: "", empty: "  (a 0 count: OpenF1 has not published it yet; the hub caches that empty answer 10 min)",
    lockout: "  (401/403: OpenF1's live window, the LIVE SESSION IN PROGRESS card; live=no with a 403: the agent proxy)",
    shape: "  (no latest session row: the feed shape changed)" }[s.verdict];
  const counts = Object.entries(s.counts).map(([k, v]) => ` ${k}=${v}`).join("");
  return `openf1 latest: verdict=${s.verdict} session=${s.session ?? "-"} ${s.name ?? "-"} ${s.location ?? "-"} ` +
    `${s.start ? s.start.slice(0, 10) : "-"} live=${s.live ? "yes" : "no"}${counts}${why}`;
}

/** --shape: the committed OpenF1 recording and the endpoint each of its bodies came from. `raw` bodies were recorded
 *  with every key (#13167), so a key OpenF1 ADDS there is drift too; the trimmed ones only check their keys survive.
 *  `q` narrows a big endpoint to one driver: the keys are the same on every row. */
export const SHAPE_FIXTURE = "tests/fixtures/openf1-baku-2026-race.json";
export const SHAPE_BODIES = [
  { body: "session", endpoint: "sessions" }, { body: "drivers", endpoint: "drivers" },
  { body: "laps", endpoint: "laps", q: "&driver_number=63", raw: true }, { body: "stints", endpoint: "stints" },
  { body: "pits", endpoint: "pit", raw: true }, { body: "raceControl", endpoint: "race_control" },
  { body: "weather", endpoint: "weather" }, { body: "result", endpoint: "session_result" },
  { body: "positions", endpoint: "position", q: "&driver_number=63" }, { body: "overtakes", endpoint: "overtakes" },
  { body: "teamRadio", endpoint: "team_radio" },
];

/** Every key any row of a body carries (an object body is one row). Pure. */
export function rowKeys(rows) {
  const keys = new Set();
  for (const r of Array.isArray(rows) ? rows : [rows]) if (r && typeof r === "object") for (const k of Object.keys(r)) keys.add(k);
  return keys;
}

/** One body's key diff, recorded → live: `missing` (recorded, gone live: a rename or removal, always drift) and
 *  `added` (live only: drift on a `raw` body). A live answer with no rows is `empty`, never drift. Pure. */
export function keyDiff(recorded, live, { raw = false } = {}) {
  const want = rowKeys(recorded), got = rowKeys(live);
  if (!got.size) return { missing: [], added: [], empty: true, drift: false };
  const missing = [...want].filter((k) => !got.has(k)).sort();
  const added = [...got].filter((k) => !want.has(k)).sort();
  return { missing, added, empty: false, drift: missing.length > 0 || (raw && added.length > 0) };
}

/** The --shape summary over every SHAPE_BODIES diff (`live` maps a body to its rows or `{ status }`). Pure. */
export function summarizeShape(fixture, live) {
  const bodies = {};
  for (const { body, endpoint, raw = false } of SHAPE_BODIES) {
    const l = live[body];
    bodies[body] = l && !Array.isArray(l) && l.status ? { endpoint, status: l.status, drift: false }
      : { endpoint, ...keyDiff(fixture[body], l, { raw }) };
  }
  const vals = Object.values(bodies);
  const verdict = vals.some((b) => b.drift) ? "drift" : vals.some((b) => b.status === 401 || b.status === 403) ? "lockout" : "ok";
  return { session: fixture.session && fixture.session.session_key, verdict, bodies };
}

/** The --shape report: one line, then one per drifting body. Pure. */
export function formatShape(s) {
  const lines = [`openf1 shape vs ${SHAPE_FIXTURE} (session ${s.session}): verdict=${s.verdict}`];
  for (const [body, b] of Object.entries(s.bodies)) {
    if (b.drift) lines.push(`  ${body} (/${b.endpoint}): missing=[${b.missing.join(",")}] added=[${b.added.join(",")}]`);
  }
  return lines.join("\n");
}

async function probeShape(fetchImpl, fixture, wait) {
  const read = openf1Reader(fetchImpl, wait);
  const key = fixture.session.session_key, live = {};
  for (const { body, endpoint, q = "" } of SHAPE_BODIES) live[body] = await read(openf1Url(endpoint, key) + q);
  return summarizeShape(fixture, live);
}

/** One run's OpenF1 reads: openf1Rows, spaced by OPENF1_GAP_MS, on a fetch that retries a 429. The retries are shared by
 *  the run; once they are spent the 429 goes through and openf1Rows throws on it. */
function openf1Reader(fetchImpl, wait) {
  let first = true, retries = 0;
  const patient = async (url, init) => {
    for (;;) {
      const r = await fetchImpl(url, init);
      if (r.status !== 429 || retries >= OPENF1_RETRIES) return r;
      await wait(retryWaitMs(r.headers?.get("retry-after"), retries++, Date.now()));
    }
  };
  return async (url) => {
    if (!first) await wait(OPENF1_GAP_MS);
    first = false;
    return openf1Rows(patient, url);
  };
}

/** Rows of one OpenF1 read: the array, 0 for its 404 "No results found", `{ status }` for a 401/403; throws otherwise. */
async function openf1Rows(fetchImpl, url) {
  const r = await fetchImpl(url, { headers: { Accept: "application/json", "User-Agent": "apex-jolpica-probe" } });
  if (r.status === 401 || r.status === 403) return { status: r.status };
  const j = await r.json().catch(() => null);
  if (r.status === 404 && j && /no results found/i.test(String(j.detail || ""))) return [];
  if (r.status !== 200) throw new Error(`HTTP ${r.status} from ${url}`);
  return Array.isArray(j) ? j : [];
}

async function probeOpenf1(fetchImpl, now, wait) {
  const read = openf1Reader(fetchImpl, wait);
  const list = await read(`${OPENF1}/sessions?session_key=latest`);
  if (!Array.isArray(list)) return summarizeOpenf1(null, {}, now, list.status);
  const session = list[0] || null;
  const counts = {};
  if (session && session.session_key != null) {
    for (const what of OPENF1_COUNTS) {
      const rows = await read(openf1Url(what, session.session_key));
      counts[what] = Array.isArray(rows) ? rows.length : rows;
    }
  }
  return summarizeOpenf1(session, counts, now);
}

export function parseArgs(argv) {
  const o = { year: String(new Date().getFullYear()), json: false, pageExpr: false, clear: false, openf1: false, shape: false };
  let yearSet = false;
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--json") o.json = true;
    else if (k === "--openf1") o.openf1 = true;
    else if (k === "--shape") o.shape = true;
    else if (k === "--page-expr") o.pageExpr = true;
    else if (k === "--clear") o.clear = true;
    else if (k === "--year") {
      const v = argv[++i];
      if (!/^\d{4}$/.test(String(v)) || Number(v) < 1950) throw new Error(`--year takes a season like 2026, got ${JSON.stringify(v ?? "")}`);
      o.year = v;
      yearSet = true;
    } else throw new Error(`unknown argument ${k}`);
  }
  if (o.shape && !o.openf1) throw new Error("--shape goes with --openf1");
  if (o.clear && !o.pageExpr) throw new Error("--clear goes with --page-expr");
  if (o.openf1 && (o.pageExpr || yearSet)) throw new Error("--openf1 reads the latest session: no --year or --page-expr");
  return o;
}

export async function main(argv, { fetchImpl = proxyFetch, log = console.log, error = console.error, now = Date.now,
  fixture = null, wait = sleep } = {}) {
  let o;
  try { o = parseArgs(argv); } catch (e) { error(`${e.message}\n${USAGE}`); return 2; }
  if (o.pageExpr) { log(pageExpr({ clear: o.clear })); return 0; }
  if (o.shape) {
    const fx = fixture || JSON.parse(fs.readFileSync(path.join(ROOT, SHAPE_FIXTURE), "utf8"));
    let s;
    try { s = await probeShape(fetchImpl, fx, wait); } catch (e) { error(`fetch failed: ${String(e && e.message).slice(0, 200)}`); return 3; }
    log(o.json ? JSON.stringify(s) : formatShape(s));
    return s.verdict === "ok" ? 0 : 1;
  }
  if (o.openf1) {
    let s;
    try { s = await probeOpenf1(fetchImpl, now(), wait); } catch (e) { error(`fetch failed: ${String(e && e.message).slice(0, 200)}`); return 3; }
    log(o.json ? JSON.stringify(s) : formatOpenf1(s));
    return s.verdict === "ok" ? 0 : 1;
  }
  let json;
  try {
    const r = await fetchImpl(standingsUrl(o.year), { headers: { Accept: "application/json", "User-Agent": "apex-jolpica-probe" } });
    if (r.status !== 200) { error(`HTTP ${r.status} from ${standingsUrl(o.year)} (403/407: the agent proxy)`); return 3; }
    json = await r.json();
  } catch (e) { error(`fetch failed: ${String(e && e.message).slice(0, 200)}`); return 3; }
  const s = summarize(json, o.year);
  log(o.json ? JSON.stringify(s) : formatSummary(s));
  return s.verdict === "ok" ? 0 : 1;
}

if (isMain(import.meta.url)) {
  exitIfHelp(process.argv.slice(2), USAGE);
  process.exitCode = await main(process.argv.slice(2));
}
