#!/usr/bin/env node
// tools/perf/cpuprofile-summary.mjs — self time by file and by function (url:line:column) and inclusive time by function
// for a V8 .cpuprofile (DevTools / CDP Profiler.stop; the race-entry timer that wrote them left 2026-11-10, git keeps it). Self time =
// samples attributed to the node itself; inclusive = the node and its descendants, each function counted once per
// sample. B·H14 2026-10-21 (docs/notes/RACE-ENTRY-TOOLING-RESEARCH-2026-10-21.md, I5 is the diff of two of these).
// @doc Summarise a .cpuprofile: self ms by file, top-N self and inclusive ms by function url:line:column.
//
//   node tools/perf/cpuprofile-summary.mjs <file.cpuprofile> [top=40]
import { exitIfHelp } from "../lib/cli-args.mjs";
exitIfHelp(process.argv[1]?.endsWith("/cpuprofile-summary.mjs") ? process.argv.slice(2) : [], "Usage: node tools/perf/cpuprofile-summary.mjs [options]\nSummarise a .cpuprofile: self ms by file, top-N self and inclusive ms by function url:line:column.\n--help prints this and exits 0.");
import { attributeCpu } from "./query.mjs";
import { readFileSync } from "node:fs";
const file = process.argv[2];
if (!file) { console.error("usage: node tools/perf/cpuprofile-summary.mjs <file.cpuprofile> [top=40]"); process.exit(2); }
const p = JSON.parse(readFileSync(file, "utf8"));
const top = +(process.argv[3] || 40);
if (!Array.isArray(p?.timeDeltas) || p.timeDeltas.length !== p.samples?.length || !p.timeDeltas.every(Number.isFinite)) {
  console.error("invalid CPU profile: expected one finite time delta per sample");
  process.exit(1);
}
const { byId, selfById, locations, self: byFn, tot: incl } = attributeCpu(p, p.timeDeltas);
const total = [...selfById.values()].reduce((a, b) => a + b, 0);
const byFile = new Map();
for (const [id, us] of selfById) {
  const url = byId.get(id).callFrame.url || "(native)";
  byFile.set(url, (byFile.get(url) || 0) + us);
}
// Two evaluated scripts can have the same URL, line, column and function.
const labels = new Map(), repeated = new Set(), seen = new Set();
for (const [key, { fn, loc }] of locations) {
  const text = `${fn} ${loc}`;
  if (seen.has(text)) repeated.add(text);
  seen.add(text);
  labels.set(key, text);
}
const label = (key) => {
  const text = labels.get(key);
  return repeated.has(text) ? `${text} [script ${locations.get(key).scriptId ?? "?"}]` : text;
};
const ms = (us) => (us / 1000).toFixed(0).padStart(6);
console.log(`total sampled ${ms(total)} ms over ${p.samples.length} samples`);
console.log("\n== self time by file");
for (const [f, us] of [...byFile].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`${ms(us)} ms  ${f}`);
console.log(`\n== self time by function (top ${top})`);
for (const [k, us] of [...byFn].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`${ms(us)} ms  ${label(k)}`);
console.log(`\n== inclusive time by function (top ${top}, (root)/(program)/(idle)/(garbage collector) excluded)`);
for (const [k, us] of [...incl].filter(([k]) => !/^\((root|program|idle|garbage collector)\)/.test(locations.get(k).fn)).sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`${ms(us)} ms  ${label(k)}`);
