#!/usr/bin/env node
// p0-census.mjs — which eager scripts does the TITLE actually run? (#6609 step 3, batch #7918 member 2)
// @doc P0 census (#7918): eager js/ files the title never runs, from a VM boot under V8 coverage; shrink-only list.
//
// Boots tools/lib/game-vm.cjs to the menu with Profiler.startPreciseCoverage, then for each script the boot loaded
// counts the functions that ran beyond the file's root and its outermost wrapper (an IIFE module's body). A file with
// none is DEFINITION-ONLY at the title: its bytes are paid at P0 but nothing in it ran before the first input. The
// list is a candidate set, not a verdict (a file may be needed by a bundle's first use): member 6 moves what is safe.
//
//   node tools/perf/p0-census.mjs [--json] [--write]
//   --write  rewrite tests/data/p0-census.json (shrink-only: refuses to add a file)
import fs from "node:fs";
import path from "node:path";
import inspector from "node:inspector";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { exitIfHelp } from "../lib/cli-args.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const USAGE = `usage: node tools/perf/p0-census.mjs [--json] [--write]
  VM boot to the title under V8 coverage; prints the eager files the title never ran a function of.
  --json   the list as JSON
  --write  rewrite tests/data/p0-census.json (shrink-only)`;
export const DATA = path.join(ROOT, "tests/data/p0-census.json");

function post(session, method, params) {
  return new Promise((res, rej) => session.post(method, params || {}, (e, r) => (e ? rej(e) : res(r))));
}

/** Pure: V8 coverage rows -> { file: { bytes, ran } } for files under js/. `ran` = functions with count > 0 beyond the
 *  script root and the outermost function that wraps the module (the first function nested at the root level). */
export function summarize(coverage, root = ROOT) {
  const out = {};
  for (const sc of coverage) {
    if (!sc.url) continue;
    let p = sc.url.startsWith("file:") ? fileURLToPath(sc.url) : sc.url;
    if (!p.startsWith(root + path.sep)) continue;
    const rel = path.relative(root, p).split(path.sep).join("/");
    if (!/^js\//.test(rel)) continue;
    const fns = sc.functions || [];
    // Functions the module's own body ran. Skip the root (first, spans the file) and one wrapper level.
    const ran = fns.filter((f, i) => i > 0 && f.ranges[0].count > 0).length;
    out[rel] = { ran, fns: fns.length };
  }
  return out;
}

export async function census() {
  const session = new inspector.Session();
  session.connect();
  await post(session, "Profiler.enable");
  await post(session, "Profiler.startPreciseCoverage", { callCount: true, detailed: false });
  const { createGame } = require("../lib/game-vm.cjs");
  const g = await createGame({ storage: { trackId: "monza" } });
  const eager = new Set(require("../manifest.cjs").FULL);
  const scripts = g.record.scripts.filter((s) => s && !s.error && eager.has(s.file)).map((s) => s.file);
  const { result } = await post(session, "Profiler.takePreciseCoverage");
  const cov = summarize(result);
  g.close();
  await post(session, "Profiler.stopPreciseCoverage");
  session.disconnect();
  const rows = scripts.filter((f) => /^js\//.test(f)).map((f) => ({
    file: f, bytes: fs.statSync(path.join(ROOT, f)).size, ran: cov[f] ? cov[f].ran : 0, fns: cov[f] ? cov[f].fns : 0,
  }));
  // Data-only files (no functions beyond the root and a wrapper) are skipped: nothing to run. The wrapper (an IIFE module body or the top-level script) is the one function a loaded file always runs; a file whose
  // `ran` is at most that has no function the title called.
  const definitionOnly = rows.filter((r) => r.fns > 2 && r.ran <= 1).map((r) => r.file).sort();
  return { rows, definitionOnly };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  exitIfHelp(process.argv.slice(2), USAGE);
  const { rows, definitionOnly } = await census();
  const prior = fs.existsSync(DATA) ? JSON.parse(fs.readFileSync(DATA, "utf8")) : null;
  if (process.argv.includes("--write")) {
    const base = prior ? new Set(prior.files) : null;
    const added = base ? definitionOnly.filter((f) => !base.has(f)) : [];
    if (added.length) { console.error("p0-census: shrink-only; would add " + added.join(", ")); process.exit(1); }
    const files = base ? definitionOnly.filter((f) => base.has(f)) : definitionOnly;
    const bytes = files.reduce((a, f) => a + fs.statSync(path.join(ROOT, f)).size, 0);
    fs.writeFileSync(DATA, JSON.stringify({ _comment: "P0 census (tools/perf/p0-census.mjs): eager js/ files the title never ran a function of (definition-only). SHRINK-ONLY: a file may leave (it moved to a lazy group or the title now uses it), none may join. This is the move list for #6609 step 7 (batch #7918 member 6). Regenerate: node tools/perf/p0-census.mjs --write.", bytes, files }, null, 2) + "\n");
    console.log(`p0-census: wrote ${files.length} files, ${bytes} bytes`);
  } else if (process.argv.includes("--json")) console.log(JSON.stringify({ scripts: rows.length, definitionOnly }, null, 2));
  else console.log(`= p0-census ${JSON.stringify({ scripts: rows.length, definitionOnly: definitionOnly.length })}`);
  process.exit(0);
}
