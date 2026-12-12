#!/usr/bin/env node
// survey-packet.mjs — a survey-track packet for one circuit: the evidence.json scaffold and the filled delegation prompt.
// @doc Survey-track packet: scaffolds scratch/survey-track/<id>/evidence.json and prints the track-surveyor prompt.
// @skill survey-track
//
//   node tools/track/survey-packet.mjs spa --init                       # writes scratch/survey-track/spa/evidence.json (never overwrites)
//   node tools/track/survey-packet.mjs spa --prompt --year 2025 --goal "T1 radius (ref-01); Eau Rouge grade (ref-02)"
//
// Why (skill-creator review 2026-12-12, survey-track): each run copied references/evidence-template.json by hand and
// filled references/delegation.md's `<…>` fields (id, year, Start SHA, the ABSOLUTE main-checkout paths a worktree
// child needs because scratch/ is gitignored). This does both from the skill's own two files, so the template stays
// the one source. Start SHA = HEAD; main checkout = the parent of `git rev-parse --git-common-dir`. Exit 0, 1 refused, 2 usage.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const REF = ".claude/skills/survey-track/references";
const USAGE = "usage: node tools/track/survey-packet.mjs <id> (--init | --prompt [--year <y/layout>] [--goal <text>])";

/** The template object + id/sha → the scaffold (template untouched). Pure. */
export function scaffold(template, { id, sha }) {
  return { ...structuredClone(template), circuit: id, startingSha: sha };
}

/** delegation.md text + fields → the fenced prompt with every known `<…>` filled. Pure. */
export function fillPrompt(md, { id, year = null, sha, main, goal = null }) {
  const m = /```\n([\s\S]*?)\n```/.exec(md);
  if (!m) throw new Error("delegation.md has no fenced prompt");
  let t = m[1].replaceAll("<id>", id).replaceAll("<sha>", sha).replaceAll("<main-checkout>", main);
  if (year) t = t.replaceAll("<year/layout>", year);
  if (goal) t = t.replace(/<3-5 observable improvements[^>]*>/, goal);
  return t;
}

/** Placeholders still unfilled in a prompt. Pure. */
export const unfilled = (t) => [...new Set(t.match(/<[a-z0-9][^<>\n]{0,60}>/gi) || [])];

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); process.exit(0); }
  const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const id = argv.find((a, i) => !a.startsWith("--") && !["--year", "--goal"].includes(argv[i - 1]));
  if (!id || !/^[a-z0-9_]+$/.test(id) || argv.includes("--init") === argv.includes("--prompt")) { console.error(USAGE); process.exit(2); }
  if (!fs.existsSync(path.join(ROOT, "js/circuits", `${id}.js`))) { console.error(`survey-packet: no js/circuits/${id}.js (a new circuit → skill new-track)`); process.exit(1); }
  const git = (...a) => (spawnSync("git", a, { cwd: ROOT, encoding: "utf8" }).stdout || "").trim();
  const sha = git("rev-parse", "HEAD"), main = path.dirname(path.resolve(ROOT, git("rev-parse", "--git-common-dir")));
  if (argv.includes("--init")) {
    const out = path.join(ROOT, "scratch/survey-track", id, "evidence.json");
    if (fs.existsSync(out)) { console.error(`survey-packet: ${path.relative(ROOT, out)} exists; not overwritten`); process.exit(1); }
    const template = JSON.parse(fs.readFileSync(path.join(ROOT, REF, "evidence-template.json"), "utf8"));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(scaffold(template, { id, sha }), null, 2) + "\n");
    console.log(`= survey-packet wrote ${path.relative(ROOT, out)} (circuit ${id}, start ${sha.slice(0, 8)})`);
  } else {
    const t = fillPrompt(fs.readFileSync(path.join(ROOT, REF, "delegation.md"), "utf8"), { id, year: val("--year"), sha, main, goal: val("--goal") });
    console.log(t);
    const left = unfilled(t);
    if (left.length) console.error(`= survey-packet still to fill: ${left.join(" ")}`);
  }
}
