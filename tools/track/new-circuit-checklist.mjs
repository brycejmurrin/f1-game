#!/usr/bin/env node
// new-circuit-checklist.mjs — which of the new-circuit touchpoints (new-track workflow step 2) still lack a row for <id>.
// @doc New-circuit checklist: def + scenery pair, rosters, geojson, flag, golden hash, baselines; --capture-golden.
// @skill new-track
//
//   node tools/track/new-circuit-checklist.mjs mugello                   # one ok|TODO|info row per touchpoint
//   node tools/track/new-circuit-checklist.mjs mugello --json
//   node tools/track/new-circuit-checklist.mjs mugello --capture-golden  # placeholder row, run the def-factory test, write the hash it prints
//
// Why (skill-creator review 2026-12-12, new-track): step 2 of references/workflow.md lists nine places a new circuit
// must touch in the same commit; each was found by the test that failed next. This reads them all: the def and its
// scenery file, `CIRCUITS` (tools/manifest.cjs), `CIRCUIT_MAP` (tools/lib/circuit-features.cjs) and its feature in
// tests/data/f1-circuit-reference.geojson, index.html's "Drive N real circuits", the country's flag in js/ui/flags.js,
// the `hashes` row of tests/data/def-factory-golden.json, the def-file count literal in tests/unit/tyre-model.test.mjs,
// and the audit baselines (an absent row = a cap of 0: info, not a TODO). `--capture-golden` replaces the
// placeholder-run-paste loop (new-track workflow step 2). Exit 0 all ok, 1 a TODO row, 2 usage.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { refuseExtra } from "../lib/one-circuit.cjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const GOLDEN = "tests/data/def-factory-golden.json";
const BASELINES = ["tools/track/clip-baseline.json", "tools/track/coplanar-baseline.json", "tools/track/float-baseline.json",
  "tools/track/props-tris-baseline.json", "tests/data/scenery-audit-baseline.json"];
const USAGE = "usage: node tools/track/new-circuit-checklist.mjs <id> [--json | --capture-golden]\nexit: 0 all ok, 1 a TODO row, 2 usage";

/** True when a baseline object has a row for id at the top level or one level down (scenery-audit's per-kind maps). Pure. */
export const hasRow = (obj, id) => !!obj && (id in obj || Object.values(obj).some((v) => v && typeof v === "object" && id in v));

/** The checklist rows from read facts. Pure. state: ok | TODO | info. */
export function checkRows(f) {
  const row = (item, ok, why, info = false) => ({ item, state: ok ? "ok" : info ? "info" : "TODO", why });
  const country = /\bcountry:\s*["']([^"']+)["']/.exec(f.defText || "")?.[1] || null;
  const featureId = f.map?.[f.id] || null;
  return [
    row("def", f.files.has(`js/circuits/${f.id}.js`), `js/circuits/${f.id}.js`),
    row("scenery", f.files.has(`js/circuits/scenery/${f.id}.js`), `js/circuits/scenery/${f.id}.js (a circuit is a PAIR)`),
    row("CIRCUITS", f.circuits.includes(f.id), f.circuits.at(-1) === f.id ? "last in tools/manifest.cjs CIRCUITS" : f.circuits.includes(f.id) ? "in CIRCUITS (append-only: new ids go LAST)" : "append to CIRCUITS in tools/manifest.cjs, then npm run gen"),
    row("CIRCUIT_MAP", !!featureId, featureId ? `→ ${featureId}` : "add a row in tools/lib/circuit-features.cjs"),
    row("geojson", !!featureId && f.geoIds.includes(featureId), featureId ? `feature ${featureId} in tests/data/f1-circuit-reference.geojson` : "needs the CIRCUIT_MAP row first"),
    row("shell-count", f.shellCount === f.circuits.length, `index.html says ${f.shellCount ?? "?"} circuits, CIRCUITS has ${f.circuits.length} (manifest.json description too)`),
    row("flag", !!country && f.flagsText.includes(`"${country}"`), country ? `"${country}" in js/ui/flags.js CODES` : "no country: in the def"),
    row("golden", typeof f.golden?.[f.id] === "string" && f.golden[f.id] !== "PENDING", `${GOLDEN} hashes.${f.id} (--capture-golden)`),
    row("tyre-count", f.tyreLiteral === f.defCount, `tests/unit/tyre-model.test.mjs literal ${f.tyreLiteral ?? "?"} vs ${f.defCount} def files`),
    row("landmark", f.files.has(`tests/data/landmarks/${f.id}.json`), `tests/data/landmarks/${f.id}.json (hero landmark; optional)`, true),
    row("track-note", f.files.has(`docs/tracks/${f.id}.md`), `docs/tracks/${f.id}.md`, true),
    ...Object.entries(f.baselines).map(([file, obj]) => row(`baseline ${path.basename(file, ".json")}`, hasRow(obj, f.id),
      hasRow(obj, f.id) ? file : `${file}: no row (= cap 0; set it to the measured value)`, true)),
  ];
}

/** The `<id>: <hash> != golden …` line of the def-factory test output → hash | null. Pure. */
export function goldenHash(output, id) {
  const m = new RegExp(`(?:^|\\W)${id.replace(/[^a-z0-9_]/g, "")}: (\\S+) != golden`).exec(String(output || ""));
  return m ? m[1] : null;
}

function facts(id) {
  const has = (p) => fs.existsSync(path.join(ROOT, p));
  const read = (p) => (has(p) ? fs.readFileSync(path.join(ROOT, p), "utf8") : "");
  const json = (p) => { try { return JSON.parse(read(p)); } catch { return null; } };
  const files = new Set([`js/circuits/${id}.js`, `js/circuits/scenery/${id}.js`, `tests/data/landmarks/${id}.json`, `docs/tracks/${id}.md`].filter(has));
  const geo = json("tests/data/f1-circuit-reference.geojson");
  return {
    id, files, circuits: require(path.join(ROOT, "tools/manifest.cjs")).CIRCUITS,
    map: require(path.join(ROOT, "tools/lib/circuit-features.cjs")).CIRCUIT_MAP,
    geoIds: (geo?.features || []).map((x) => x.properties?.id),
    defText: read(`js/circuits/${id}.js`), flagsText: read("js/ui/flags.js"),
    shellCount: Number(/Drive (\d+) real circuits/.exec(read("index.html"))?.[1]) || null,
    golden: json(GOLDEN)?.hashes || {},
    tyreLiteral: Number(/files\.length,\s*(\d+),\s*"circuit def file count"/.exec(read("tests/unit/tyre-model.test.mjs"))?.[1]) || null,
    defCount: fs.readdirSync(path.join(ROOT, "js/circuits")).filter((x) => x.endsWith(".js")).length,
    baselines: Object.fromEntries(BASELINES.map((b) => [b, json(b)])),
  };
}

/** The golden file's text with hashes.<id> set to `value`, every other byte kept: a JSON.stringify round trip
 *  de-escapes the \u2014 / \u00e9 in its _doc and churns the whole file (#11189 live run). An absent row is inserted
 *  in key order. Throws on a hashes block it cannot read. Pure. */
export function setGoldenRow(raw, id, value) {
  const head = raw.indexOf('"hashes": {\n'), from = head + '"hashes": {\n'.length, to = raw.indexOf("\n  }", from);
  if (head < 0 || to < 0) throw new Error(`${GOLDEN}: no "hashes": { … } block`);
  const rows = raw.slice(from, to).split("\n").map((l) => /^\s*"([a-z0-9_]+)": "([^"]*)",?$/.exec(l));
  if (rows.some((m) => !m)) throw new Error(`${GOLDEN}: a hashes row is not "<id>": "<hash>"`);
  const kv = new Map(rows.map((m) => [m[1], m[2]]));
  kv.set(id, value);
  const keys = [...kv.keys()].sort();
  return raw.slice(0, from) + keys.map((k, i) => `    "${k}": "${kv.get(k)}"${i < keys.length - 1 ? "," : ""}`).join("\n") + raw.slice(to);
}

function captureGolden(id) {
  const file = path.join(ROOT, GOLDEN), data = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!(id in data.hashes)) fs.writeFileSync(file, setGoldenRow(fs.readFileSync(file, "utf8"), id, "PENDING"));
  const r = spawnSync(process.execPath, ["--test", "tests/unit/track-def-factory.test.mjs"], { cwd: ROOT, encoding: "utf8", timeout: 280_000 });
  const hash = goldenHash(`${r.stdout}\n${r.stderr}`, id);
  if (!hash) { console.log(`= capture-golden: no "${id}: <hash> != golden" line (exit ${r.status}); ${data.hashes[id] === undefined || data.hashes[id] === "PENDING" ? "placeholder left in " + GOLDEN : "row unchanged"}`); return 1; }
  fs.writeFileSync(file, setGoldenRow(fs.readFileSync(file, "utf8"), id, hash));
  console.log(`= capture-golden ${id}: ${hash} written to ${GOLDEN} (note why in its _doc)`);
  return 0;
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); process.exit(0); }
  refuseExtra("new-circuit-checklist", argv, { all: false });
  const id = argv.find((a) => !a.startsWith("--"));
  if (!id || !/^[a-z0-9_]+$/.test(id) || argv.some((a) => a.startsWith("--") && !["--json", "--capture-golden"].includes(a))) { console.error(USAGE); process.exit(2); }
  if (argv.includes("--capture-golden")) process.exit(captureGolden(id));
  const rows = checkRows(facts(id)), todo = rows.filter((r) => r.state === "TODO");
  if (argv.includes("--json")) console.log(JSON.stringify({ id, ok: !todo.length, rows }, null, 1));
  else { rows.forEach((r) => console.log(`${r.state.padEnd(4)} ${r.item}: ${r.why}`)); console.log(`= new-circuit-checklist ${id}: ${todo.length ? `${todo.length} TODO` : "ok"}`); }
  process.exit(todo.length ? 1 : 0);
}
