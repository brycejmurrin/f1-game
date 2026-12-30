#!/usr/bin/env node
/**
 * @doc One `= rate_limit` line: REST core / search / graphql remaining for the calling token.
 * @section runner
 *
 * #13184 D5: the REST quota ran out on 2026-12-16 (10- and 15-minute routines) and the search quota blocked a groomer
 * (#12978), and no record showed how close the fleet ran before that. `gh api rate_limit` costs no quota, so a
 * standing watcher (the orchestrator, the PR sentinel) prints this line once an hour and the next retro reads the
 * hourly `PR CI relay` sweep's annotation (that one reads the Actions GITHUB_TOKEN's own bucket).
 *
 *   node tools/ci/rate-limit.mjs              # one `= rate_limit …` line for the token gh uses
 *   node tools/ci/rate-limit.mjs --json       # the same reading as data
 *   node tools/ci/rate-limit.mjs --annotate   # Actions: also a `::notice title=rate_limit::` annotation
 *
 * Exit 0 on a reading (LOW is informational), 1 when gh cannot read rate_limit, 2 on an unknown argument.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { exitIfHelp } from "../lib/cli-args.mjs";

/** A bucket below this share of its limit reads LOW. */
export const LOW_SHARE = 0.1;
const BUCKETS = ["core", "search", "graphql"];

/** HH:MM in Pacific time (AGENTS.md: times are Pacific). Pure. */
export function pacific(ms) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
}

/** The `gh api rate_limit` payload reduced to the buckets that run out. Pure; null on a malformed payload. */
export function reading(payload, now = Date.now()) {
  const res = payload?.resources;
  if (!res || typeof res !== "object") return null;
  const out = { at: new Date(now).toISOString() };
  for (const b of BUCKETS) {
    const r = res[b];
    if (!r || !Number.isFinite(r.limit) || !Number.isFinite(r.remaining)) continue;
    out[b] = { remaining: r.remaining, limit: r.limit, used: Number.isFinite(r.used) ? r.used : r.limit - r.remaining,
      reset: Number.isFinite(r.reset) ? new Date(r.reset * 1000).toISOString() : null };
  }
  return out.core ? out : null;
}

/** The buckets at or below LOW_SHARE of their limit. Pure. */
export function lowBuckets(r) {
  return BUCKETS.filter((b) => r?.[b] && r[b].limit > 0 && r[b].remaining <= r[b].limit * LOW_SHARE);
}

/** `= rate_limit <ok|LOW> core 10586/15000 (resets 02:10 PT) search 30/30 graphql 4980/5000 at 01:40 PT`. Pure. */
export function line(r) {
  const low = lowBuckets(r);
  const parts = BUCKETS.filter((b) => r[b]).map((b) => {
    const { remaining, limit, reset } = r[b];
    return `${b} ${remaining}/${limit}${b === "core" && reset ? ` (resets ${pacific(Date.parse(reset))} PT)` : ""}`;
  });
  return `= rate_limit ${low.length ? `LOW(${low.join(",")})` : "ok"} ${parts.join(" ")} at ${pacific(Date.parse(r.at))} PT`;
}

function readGh(run = spawnSync) {
  const r = run("gh", ["api", "rate_limit"], { encoding: "utf8" });
  if (r.status !== 0) return null;
  try { return JSON.parse(r.stdout); } catch { return null; }
}

export function main(argv = process.argv.slice(2), { gh = readGh, now = Date.now(), log = (s) => console.log(s), err = (s) => console.error(s) } = {}) {
  const unknown = argv.find((a) => a !== "--json" && a !== "--annotate");
  if (unknown !== undefined) { err(`rate-limit: unknown arg: ${unknown}`); return 2; }
  const r = reading(gh(), now);
  if (!r) { log("= rate_limit unknown — gh could not read rate_limit"); return 1; }
  const text = line(r);
  if (argv.includes("--json")) log(JSON.stringify({ ...r, low: lowBuckets(r) }));
  else log(text);
  if (argv.includes("--annotate")) log(`::notice title=rate_limit::${text.replace(/^= /, "")}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  exitIfHelp(process.argv.slice(2), fs.readFileSync(fileURLToPath(import.meta.url), "utf8").match(/\/\*\*([\s\S]*?)\*\//)[1].replace(/^ \* ?/gm, ""));
  process.exitCode = main();
}
