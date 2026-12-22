#!/usr/bin/env node
// audit-circuit.cjs — ONE circuit's offline health: every per-circuit audit
// against its baseline, in one call, no browser.
// @doc Per-circuit audits (verify/float/clip/coplanar/props/ground/groundAt) vs baselines, one call; `--json`, `--checks`.
// @skill survey-track
//
//   node tools/track/audit-circuit.cjs <trackId>                      # every check, a line each, exit 1 on any FAIL
//   node tools/track/audit-circuit.cjs <trackId> --json               # {id, ok, ms, checks: {name: {ok, ms, summary, ...}}}
//   node tools/track/audit-circuit.cjs <trackId> --checks verify,float  # a subset (the names below)
//
// WHY: new-track, scenery-dress and survey-track each copy the same five-command
// block with different subsets and timings, and the round-2 skill drive
// (docs/notes/SKILL-TOOLING-PROPOSALS-2026-10-05.md §3) ran all of them in
// 10.6 s — one call, one verdict, and `apex_track_audit {checks}` wraps it.
//
// The checks and what "ok" means (each is the audit's own single-track mode):
//   verify    tools/track/verify-track.cjs <id> --quiet     builds road/terrain/props/gate in a VM; a THROW fails
//   float     tools/track/float-audit.cjs <id> --json       unsupported floating clusters ≤ tools/track/float-baseline.json cap (count vs cap, not the exit code)
//   clip      tools/track/clip-audit.cjs <id>               severe prop-vs-prop spots ≤ tools/track/clip-baseline.json
//   coplanar  tools/track/coplanar-audit.cjs <id>           same-facing coplanar spots ≤ tools/track/coplanar-baseline.json
//   props     tools/track/props-tris.cjs <id> --json        the hidden-face compaction is render-identical
//   ground    tools/track/ground-audit.cjs <id> --json      buried / unsupported / flatCoplanar ≤ tests/data/scenery-audit-baseline.json
//             Footprint advisories are retained in JSON and shown as WARN;
//             they do not change the existing baseline verdict or exit code.
//   groundAt  (in process: verify-track's VM build)         api.groundAt calls whose EVERY sample fell off the
//             ribbon (modelDiagnostics.groundFallback, #7333) ≤ tests/data/ground-fallback-baseline.json.
//             The loud form of the silent `gy != null ? gy : a.c[1]` fallback (#7332 row 3): a prop that
//             took its fallback stands at the caller's guess, not the ground. A count under the cap is a
//             WARN ("lower the baseline"); the fleet test tests/unit/ground-fallback-baseline.test.mjs
//             fails it, so the baseline can only fall.
// A failed row whose child audit crashed, was killed or never started says so: the
// summary names the exit status / signal / spawn error and the last stderr lines,
// and `child: {status, signal, error, stderr}` carries them in --json (#14405).
// A circuit missing from a baseline reads as cap 0 for every check (clip /
// coplanar / float / ground / groundAt) — same as each audit's own --gate mode.

"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { parseArgs } = require("node:util");

const ROOT = path.resolve(__dirname, "../..");
const ORDER = ["verify", "float", "clip", "coplanar", "props", "ground", "groundAt"];
const FALLBACK_BASELINE = "tests/data/ground-fallback-baseline.json";
const USAGE = "usage: node tools/track/audit-circuit.cjs <trackId> [--json] [--checks " + ORDER.join(",") + "]";

function readJson(rel, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8")); } catch (_) { return fallback; }
}
/** Run node with `argv` and keep everything that says how the child ended. */
function runNode(argv) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, argv, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 });
  return { status: r.status, signal: r.signal || null, stdout: r.stdout || "", stderr: r.stderr || "", ms: Date.now() - t0, error: r.error ? String(r.error.message) : null };
}
// Checks call it through module.exports so a test can hand them a dead child.
function run(rel, args) { return runNode([path.join(ROOT, rel), ...args]); }

const STDERR_LINES = 3, STDERR_CHARS = 200;
// The last stderr lines that carry a message. An uncaught throw ends in stack
// frames and "Node.js vX", which would push the error itself out of the tail.
function stderrTail(text) {
  return (text || "").split("\n").map((l) => l.trim())
    .filter((l) => l && !/^at .*(:\d+\)?|<anonymous>\)?)$/.test(l) && !/^\^+$/.test(l) && !/^Node\.js v\d/.test(l))
    .slice(-STDERR_LINES).map((l) => l.slice(0, STDERR_CHARS));
}
/** `row`, plus why its child died: a spawn error, a signal, an exit status outside `expected`, or no result
 *  (`parsed` false). A passing row and an ordinary cap failure come back untouched; `ok` never changes. */
function withChildCause(tool, r, parsed, row, expected = [0]) {
  if (row.ok) return row;
  const why = [];
  if (r.error) why.push(`spawn error: ${r.error}`);
  if (r.signal) why.push(`killed by ${r.signal}`);
  if (r.status != null && (!parsed || !expected.includes(r.status))) why.push(`exit ${r.status}`);
  if (!why.length && parsed) return row;
  const stderr = stderrTail(r.stderr);
  return { ...row, child: { status: r.status, signal: r.signal || null, error: r.error || null, stderr },
    summary: `${row.summary} — ${tool} ${why.join(", ") || "ended with no status"}; stderr: ${stderr.join(" | ") || "(empty)"}` };
}
function lastJson(text) {
  // The audits print their JSON last; anything before it is progress.
  const i = Math.max(text.lastIndexOf("\n{"), text.lastIndexOf("\n["), text.startsWith("{") || text.startsWith("[") ? 0 : -1);
  if (i < 0) return null;
  try { return JSON.parse(text.slice(i).trim()); } catch (_) { return null; }
}

// float-audit exits 1 on ANY floater (its own gate is "none"), so the exit code
// cannot be the verdict for a circuit whose cap is non-zero: madrid, donington
// and mexico (cap 2, measured 2) printed float:FAIL forever. The verdict is the
// count against the cap; a real tool failure (spawn error, usage exit 2, a
// crash with no JSON) still fails.
function floatOk(r, n, cap) {
  return !r.error && (r.status === 0 || r.status === 1) && n != null && n <= cap;
}

// groundAt fallbacks: the count against the circuit's cap (missing => 0).
// Over the cap fails; under it passes with a warning to lower the baseline.
function fallbackVerdict(n, cap) {
  if (!Number.isInteger(n)) return { ok: false, warnings: 0, summary: "no modelDiagnostics.groundFallback from the build" };
  const over = n > cap, slack = n < cap;
  return { ok: !over, warnings: slack ? 1 : 0,
    summary: `${n} groundAt fallback(s), baseline ${cap}` +
      (over ? " — a foot fell off the ribbon: fix its x/z or give it an explicit fallback (docs/SCENERY-API.md §Grounding)"
        : slack ? ` — lower ${FALLBACK_BASELINE} to ${n}` : "") };
}
/** One circuit's ground-audit row ({id, counts, ids, advisory}) and the spawn result behind it. */
function measureGround(id) {
  const r = module.exports.run("tools/track/ground-audit.cjs", [id, "--json"]);
  const j = lastJson(r.stdout);
  return { r, row: Array.isArray(j) ? j.find((x) => x && x.id === id) || null : null };
}
let _vmTracks = null;
/** modelDiagnostics.groundFallback of one circuit, built in verify-track's VM with the baked asset pack, as the
 *  CLI guard and the browser build it (shared across calls; a fresh context gives the same counts). */
function measureFallback(id) {
  if (!_vmTracks) _vmTracks = require("./verify-track.cjs").buildContext(null, { quiet: true, assets: true });
  const def = _vmTracks.LIST.find((d) => d.id === id);
  if (!def) throw new Error(`no such track: ${id}`);
  const d = _vmTracks.build(def, {}).modelDiagnostics;
  return d ? d.groundFallback : null;
}

const CHECKS = {
  verify(id) {
    const r = module.exports.run("tools/track/verify-track.cjs", [id, "--quiet"]);
    const line = (r.stdout + r.stderr).trim().split("\n").filter(Boolean).pop() || "";
    // Exit 1 is verify-track's own verdict only beside its "FAIL <id>: ..." line; an uncaught throw exits 1 too.
    const parsed = r.status === 0 || /^FAIL\b/m.test(r.stderr);
    return withChildCause("verify-track", r, parsed, { ok: r.status === 0, ms: r.ms,
      summary: parsed ? line.slice(0, 200) : "no verdict line from verify-track" }, [0, 1]);
  },
  float(id) {
    const r = module.exports.run("tools/track/float-audit.cjs", [id, "--json"]);
    const j = lastJson(r.stdout), cap = readJson("tools/track/float-baseline.json", {})[id] || 0;
    const n = j && Array.isArray(j.floating) ? j.floating.length : null;
    return withChildCause("float-audit", r, n != null, { ok: floatOk(r, n, cap), ms: r.ms, floating: n, cap,
      summary: n == null ? "no JSON from float-audit" : `${n} unsupported floating cluster(s), cap ${cap}` }, [0, 1]);
  },
  clip(id) {
    const r = module.exports.run("tools/track/clip-audit.cjs", [id]);
    const m = /(\d+) severe spot\(s\)/.exec(r.stdout), cap = readJson("tools/track/clip-baseline.json", {})[id] || 0;
    const n = m ? Number(m[1]) : null;
    return withChildCause("clip-audit", r, n != null, { ok: r.status === 0 && n != null && n <= cap, ms: r.ms, severe: n, cap,
      summary: n == null ? "no severe-spot line from clip-audit" : `${n} severe spot(s), baseline ${cap}` });
  },
  coplanar(id) {
    const r = module.exports.run("tools/track/coplanar-audit.cjs", [id]);
    const m = /(\d+) spot\(s\)/.exec(r.stdout), cap = readJson("tools/track/coplanar-baseline.json", {})[id] || 0;
    const n = m ? Number(m[1]) : null;
    return withChildCause("coplanar-audit", r, n != null, { ok: r.status === 0 && n != null && n <= cap, ms: r.ms, spots: n, cap,
      summary: n == null ? "no spot line from coplanar-audit" : `${n} same-facing coplanar spot(s), baseline ${cap}` });
  },
  props(id) {
    const r = module.exports.run("tools/track/props-tris.cjs", [id, "--json"]);
    const j = lastJson(r.stdout), row = Array.isArray(j) ? j.find((x) => x && x.id === id) : j;
    const identical = row ? row.identical === true : null;
    return withChildCause("props-tris", r, !!row, { ok: r.status === 0 && identical === true, ms: r.ms, tris: row ? row.tris : null, identical,
      summary: row ? `${row.tris} tris after compaction, identical=${row.identical}` : "no JSON from props-tris" }, [0, 1]);
  },
  ground(id) {
    // Through module.exports so a test can stub the audit (tests/unit/audit-circuit.test.mjs).
    const { r, row } = module.exports.measureGround(id);
    const base = readJson("tests/data/scenery-audit-baseline.json", {});
    // ground-audit.cjs --gate's own verdict: each count against its cap (absent
    // circuit => cap 0), then each flagged id against the named rows, so one
    // offender fixed and another added fails even at a flat count.
    const over = row && row.counts
      ? require("./ground-audit.cjs").overBaseline([row], base).map((o) => o.slice(id.length + 1))
      : [];
    const findings = row && row.advisory ? row.advisory.footprintSupport : [];
    const warnings = findings.length;
    // Keep the one-call health/API response bounded. The detailed ground CLI
    // retains every sample of every finding, which can be hundreds per circuit.
    const advisory = row && row.advisory ? Object.assign({}, row.advisory, {
      footprintSupport: findings.slice(0, 3).map(({ samples, shots, ...finding }) => finding),
      total: warnings, omitted: Math.max(0, warnings - 3),
      detailCommand: `node tools/track/ground-audit.cjs ${row.id} --why --json`,
    }) : null;
    return withChildCause("ground-audit", r, !!row, { ok: r.status === 0 && !!row && !over.length, ms: r.ms, counts: row ? row.counts : null, over, advisory, warnings,
      summary: row ? (over.length ? over.join(", ") : Object.entries(row.counts).map(([k, v]) => `${k} ${v}`).join(", ") + " (within baseline)") +
        `; footprint warnings ${warnings}, unjudged samples ${advisory ? advisory.unknownSamples : "?"} (advisory)` : "no JSON from ground-audit" });
  },
  groundAt(id) {
    const t0 = Date.now();
    const cap = readJson(FALLBACK_BASELINE, {})[id] || 0;
    let n = null, error = null;
    // Through module.exports so a test can stub the build (tests/unit/audit-circuit.test.mjs).
    try { n = module.exports.measureFallback(id); } catch (e) { error = String(e && e.message || e); }
    const v = fallbackVerdict(n, cap);
    return { ok: v.ok, ms: Date.now() - t0, fallbacks: n, cap, warnings: v.warnings,
      summary: error ? `build threw: ${error.slice(0, 160)}` : v.summary };
  },
};

function main(argv) {
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); return argv.length ? 0 : 2; }
  // https://nodejs.org/api/util.html#utilparseargsconfig
  // Validate before launching an audit: an empty/typo'd selection must never
  // produce the vacuous success { ok: true, checks: {} }.
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: {
      json: { type: "boolean" }, checks: { type: "string" },
    } });
  } catch (e) { console.error(`audit-circuit: ${e.message}\n${USAGE}`); return 2; }
  const [id] = parsed.positionals;
  const json = parsed.values.json;
  const want = parsed.values.checks === undefined ? ORDER
    : parsed.values.checks.split(",").map((s) => s.trim()).filter(Boolean);
  const unknown = want.filter((c) => !Object.hasOwn(CHECKS, c));
  if (parsed.positionals.length !== 1 || !want.length || unknown.length) {
    console.error(unknown.length ? `audit-circuit: unknown check ${unknown.join(", ")} — one of ${ORDER.join(", ")}` : USAGE);
    return 2;
  }
  const t0 = Date.now(), checks = {};
  for (const name of ORDER) if (want.includes(name)) checks[name] = CHECKS[name](id);
  const ok = Object.values(checks).every((c) => c.ok);
  const out = { id, ok, ms: Date.now() - t0, checks };
  if (json) console.log(JSON.stringify(out, null, 1));
  else {
    for (const [name, c] of Object.entries(checks)) console.log(`${!c.ok ? "FAIL" : c.warnings ? "WARN" : "ok  "} ${name.padEnd(9)} ${String(c.ms).padStart(5)} ms  ${c.summary}`);
    console.log(`= audit-circuit ${id}: ${ok ? "ok" : "FAIL"} (${Object.keys(checks).length} checks, ${out.ms} ms)`);
  }
  return ok ? 0 : 1;
}

module.exports = { main, run, runNode, CHECKS, ORDER, floatOk, fallbackVerdict, measureFallback, measureGround, FALLBACK_BASELINE };
if (require.main === module) process.exit(main(process.argv.slice(2)));
