#!/usr/bin/env node
// route-subset.mjs — write the routing-prompt subset for the skills a change moved (agent-config step 4).
// @doc Routing A/B subset: copies named skills' phone.json rows + their near neighbours into scratch/route-prompts.json.
// @skill agent-config
//
//   node tools/check/route-subset.mjs slim-bloat gardener        # writes scratch/route-prompts.json, prints the skill list
//   node tools/check/route-subset.mjs slim-bloat --out scratch/x.json --dry-run   # print the JSON, write nothing
//
// Why (skill-creator review 2026-12-12, agent-config): step 4 told the agent to copy the moved skills' rows "and their
// `near` neighbours'" by hand before `python3 tools/check/skill-routing-eval.py --prompts …`. This does that copy:
// every named skill's row, plus the row of every skill a named row's `near` expects, plus every row whose `near`
// expects a named skill (a moved description can steal those prompts). Same `{"skills": …}` shape as phone.json.
// Exit 0 written, 1 an unknown skill name, 2 usage.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PHONE = "tests/data/skill-routing/phone.json";
const USAGE = "usage: node tools/check/route-subset.mjs <skill>… [--out scratch/route-prompts.json] [--dry-run]\n" +
  `  copies the named rows of ${PHONE} plus their near neighbours (both directions)\n` +
  "exit: 0 written, 1 unknown skill, 2 usage";

/** phone.json data + named skills → { prompts: {_comment, skills}, picked, unknown }. Pure. */
export function subset(phone, names) {
  const rows = phone.skills || {};
  const unknown = names.filter((n) => !(n in rows));
  const picked = new Set(names.filter((n) => n in rows));
  for (const n of [...picked]) for (const nr of rows[n].near || []) if (nr.expect in rows) picked.add(nr.expect);
  for (const [k, row] of Object.entries(rows)) if ((row.near || []).some((nr) => names.includes(nr.expect))) picked.add(k);
  const skills = Object.fromEntries([...picked].sort().map((k) => [k, rows[k]]));
  return { prompts: { _comment: `Subset of ${PHONE} for: ${names.join(", ")} (tools/check/route-subset.mjs)`, skills }, picked: Object.keys(skills), unknown };
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); process.exit(0); }
  const oi = argv.indexOf("--out"), out = oi >= 0 ? argv[oi + 1] : "scratch/route-prompts.json";
  const names = argv.filter((a, i) => !a.startsWith("--") && (oi < 0 || i !== oi + 1));
  if (!names.length || !out || argv.some((a) => a.startsWith("--") && !["--out", "--dry-run"].includes(a))) { console.error(USAGE); process.exit(2); }
  const r = subset(JSON.parse(fs.readFileSync(path.join(ROOT, PHONE), "utf8")), names);
  if (r.unknown.length) { console.error(`route-subset: no ${PHONE} row for ${r.unknown.join(", ")}`); process.exit(1); }
  const json = JSON.stringify(r.prompts, null, 1) + "\n";
  if (argv.includes("--dry-run")) { console.log(json); process.exit(0); }
  const abs = path.resolve(ROOT, out);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, json);
  console.log(`= route-subset ${r.picked.length} skills → ${out}: ${r.picked.join(" ")}`);
}
