#!/usr/bin/env node
/**
 * @doc Data Hub probe: Jolpica `/<year>/driverstandings.json` via the agent proxy; season served, rows, verdict.
 * @skill data-hub
 *
 *   node tools/net/jolpica-probe.mjs [--year 2026] [--json]
 *   node tools/net/jolpica-probe.mjs --page-expr [--clear]     # the live-page twin: an expression for evaluate_script / apex_eval
 *
 * Re-derives the "TAGGED, mid-season" row of the data-hub skill's season-year triage: the page asks the year from its
 * own clock (`season()` in js/data/api.js), reads `StandingsLists[0]` through `jStandingsList`, and `standingsSeasonOk`
 * refuses a body whose season differs. This reads the same body from here, so `verdict` says which branch you are in:
 *   ok        the asked season, rows present         empty     the list or its DriverStandings is empty (Jan → opener: intended)
 *   mismatch  another season's body under this URL  shape     no MRData.StandingsTable.StandingsLists (feed changed)
 * --page-expr prints (never runs) a page expression that loads the hub (`LazyBundles.live().ensureDataHub`: the global is the factory, live() the instance game.js made) and returns
 * `F1API.season()` and the page clock; --clear also removes every `apex26.api.` cache key (CACHE_PREFIX). A 403/407 or
 * TLS error is the agent proxy (/root/.ccr/README.md), not Jolpica. Exit: 0 ok, 1 empty / mismatch / shape, 2 bad args, 3 network.
 */
import { exitIfHelp } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";
import { proxyFetch } from "../lib/proxy-fetch.mjs";

const USAGE = `usage: node tools/net/jolpica-probe.mjs [--year <yyyy>] [--json] | --page-expr [--clear]
  Fetches Jolpica's driver standings for a season and reports the season it served, the row count and a verdict.
  --year <yyyy>  the season to ask (default: this machine's clock year, as the page's season() does)
  --json         the summary as JSON
  --page-expr    print the live-page expression (F1API.season() after ensureDataHub) instead of fetching
  --clear        with --page-expr: the expression also clears the apex26.api.* cache keys
  exit: 0 ok, 1 empty/mismatch/shape, 2 bad args, 3 network/proxy error`;

/** JOLPICA in js/data/api.js. */
export const JOLPICA = "https://api.jolpi.ca/ergast/f1";
export const CACHE_PREFIX = "apex26.api.";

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

export function parseArgs(argv) {
  const o = { year: String(new Date().getFullYear()), json: false, pageExpr: false, clear: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--json") o.json = true;
    else if (k === "--page-expr") o.pageExpr = true;
    else if (k === "--clear") o.clear = true;
    else if (k === "--year") {
      const v = argv[++i];
      if (!/^\d{4}$/.test(String(v)) || Number(v) < 1950) throw new Error(`--year takes a season like 2026, got ${JSON.stringify(v ?? "")}`);
      o.year = v;
    } else throw new Error(`unknown argument ${k}`);
  }
  if (o.clear && !o.pageExpr) throw new Error("--clear goes with --page-expr");
  return o;
}

export async function main(argv, { fetchImpl = proxyFetch, log = console.log, error = console.error } = {}) {
  let o;
  try { o = parseArgs(argv); } catch (e) { error(`${e.message}\n${USAGE}`); return 2; }
  if (o.pageExpr) { log(pageExpr({ clear: o.clear })); return 0; }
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
