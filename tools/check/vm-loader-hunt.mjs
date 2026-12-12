#!/usr/bin/env node
// vm-loader-hunt.mjs — after `X is not defined` in a unit test: which VM loaders load the file you edited, and do they stub X?
// @doc VM loader hunt: tests/helpers + tests/unit files that name a js/ file, and whether each mentions the missing global.
// @skill check-changes
//
//   node tools/check/vm-loader-hunt.mjs js/race/pit-lane.js                 # every loader/test that names the file
//   node tools/check/vm-loader-hunt.mjs js/race/pit-lane.js --name PitLane  # plus: does each already name PitLane?
//   node tools/check/vm-loader-hunt.mjs js/race/pit-lane.js --json
//
// Why (skill-creator review 2026-12-12, check-changes; references/triage.md "X is not defined"): a unit test that
// loads production files into a VM sandbox carries a hand-written stub list, so a new global or a moved function
// breaks the list, not the code. The recipe was `rg -l "<changed file>" tests/helpers tests/unit` and a read of each
// hit. This lists helpers first (the shared loaders), then tests, each with `stub=yes|no` for --name. Adding the name
// is still the brief's call (OWNED loader only). Read-only. Exit 0, 2 usage.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIRS = ["tests/helpers", "tests/unit"];
const USAGE = "usage: node tools/check/vm-loader-hunt.mjs <changed js file> [--name <Global>] [--json]";

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** [{ file, text }] + target path (+ missing name) → hits, helpers first. A hit names the repo path or its
 *  directory-relative tail (`race/pit-lane.js`), so `path.join(ROOT, "js", "race/pit-lane.js")` loaders match. Pure. */
export function findLoaders(sources, target, name = null) {
  const rel = target.replace(/^\.\//, ""), tail = rel.replace(/^js\//, "");
  const re = new RegExp(`(?:^|[^A-Za-z0-9_./-])(?:${esc(rel)}|${esc(tail)})\\b`);
  const nameRe = name ? new RegExp(`\\b${esc(name)}\\b`) : null;
  return sources.filter((s) => re.test(s.text))
    .map((s) => ({ file: s.file, helper: s.file.startsWith("tests/helpers/"), stub: nameRe ? nameRe.test(s.text) : null }))
    .sort((a, b) => Number(b.helper) - Number(a.helper) || a.file.localeCompare(b.file));
}

function walk(dir) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(`${dir}/${d.name}`)
    : /\.(mjs|cjs|js)$/.test(d.name) ? [{ file: `${dir}/${d.name}`, text: fs.readFileSync(path.join(abs, d.name), "utf8") }] : []);
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); process.exit(0); }
  const ni = argv.indexOf("--name"), name = ni >= 0 ? argv[ni + 1] : null;
  const target = argv.find((a, i) => !a.startsWith("--") && (ni < 0 || i !== ni + 1));
  if (!target || (ni >= 0 && !/^[A-Za-z_$][\w$]*$/.test(name || ""))) { console.error(USAGE); process.exit(2); }
  const hits = findLoaders(DIRS.flatMap(walk), target, name);
  if (argv.includes("--json")) console.log(JSON.stringify({ target, name, hits }, null, 1));
  else {
    for (const h of hits) console.log(`${h.helper ? "helper" : "test  "} ${h.file}${name ? ` stub=${h.stub ? "yes" : "no"}` : ""}`);
    console.log(`= vm-loader-hunt ${hits.length} file(s) name ${target}${name ? `; ${hits.filter((h) => !h.stub).length} lack ${name}` : ""}`);
  }
}
