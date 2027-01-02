#!/usr/bin/env node
// survey-packet.mjs — a survey-track packet for one circuit: the evidence.json scaffold and the filled delegation prompt.
// @doc Survey-track packet: scaffolds scratch/survey-track/<id>/evidence.json and prints the track-surveyor prompt.
// @skill survey-track
//
//   node tools/track/survey-packet.mjs spa --init                       # writes scratch/survey-track/spa/evidence.json (never overwrites)
//   node tools/track/survey-packet.mjs spa --baseline                   # fills its VM baseline fields (Node VM, no browser)
//   node tools/track/survey-packet.mjs spa --prompt --year 2025 --goal "T1 radius (ref-01); Eau Rouge grade (ref-02)"
//
// Why (skill-creator review 2026-12-12, survey-track): each run copied references/evidence-template.json by hand and
// filled references/delegation.md's `<…>` fields (id, year, Start SHA, the ABSOLUTE main-checkout paths a worktree
// child needs because scratch/ is gitignored). This does both from the skill's own two files, so the template stays
// the one source. Start SHA = HEAD; main checkout = the parent of `git rev-parse --git-common-dir`. Exit 0, 1 refused, 2 usage.
// --prompt refuses a tree with uncommitted tracked changes (skill audit 2026-12-14): the surveyor's worktree starts
// at HEAD and merge-surveyor's scope check diffs `<Start SHA>..<branch>`, so a prompt printed before the
// prerequisite commit carries a stale base and the check REJECTs the parent's own prerequisite files.
// --baseline (same audit): the template's baseline block had no command behind any field; this fills the ones the
// Node VM measures (apex-eval --vm trackInfo) and names the rest as not CLI-measured.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { operands, refuseExtra } from "../lib/one-circuit.cjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const REF = ".claude/skills/survey-track/references";
const USAGE = "usage: node tools/track/survey-packet.mjs <id> (--init | --baseline | --prompt [--year <y/layout>] [--goal <text>])";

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

/** `git status --porcelain --untracked-files=no` text → the changed tracked paths (a rename reports its new path). Pure. */
export const dirtyPaths = (porcelain) => porcelain.split("\n").filter((l) => l.length > 3)
  .map((l) => l.slice(3).split(" -> ").pop());

/** The VM expression --baseline evaluates (`a` = __apex): built length, corner count, start/sectors, 60-sample profile. */
export const BASELINE_EXPR = "(()=>{const t=a.trackInfo({what:'all'});return {total:a.info().total,cornerCount:t.cornerCount," +
  "startFrac:t.track.startFrac,sectors:t.sectors,profile:t.profile.map((p)=>[p.y,p.widthM])}})()";

/** Baseline fields no CLI measures yet: the parent records them from a browser capture (or leaves them null). */
export const NOT_CLI = ["gradeWindows", "requiredLandmarks", "vmFusedVertices", "vmFusedTriangles", "liveCanonicalVertices",
  "liveBatches", "liveInstances", "glassVertices", "waterVertices", "assetBytes"];
const METHOD = "survey-packet --baseline";
const r1 = (x) => Math.round(x * 10) / 10;

/** An evidence.json baseline block + the BASELINE_EXPR result + HEAD → the filled block (input untouched). Pure. */
export function baselineFrom(baseline, vm, sha) {
  const ys = vm.profile.map((p) => p[0]), ws = vm.profile.map((p) => p[1]);
  const note = `${METHOD} @${sha.slice(0, 8)}: apex-eval --vm trackInfo — built centreline length; cornerCount from ` +
    `def.turns, else curvature peaks; elevation and width over ${vm.profile.length} centreline samples; def startFrac ` +
    `and sector fracs. Not CLI-measured: ${NOT_CLI.join(", ")} (live ones: parent, browser capture).`;
  return {
    ...structuredClone(baseline),
    measurementMethods: [...(baseline.measurementMethods || []).filter((m) => !String(m).startsWith(METHOD)), note],
    builtLengthM: r1(vm.total),
    cornerCount: vm.cornerCount,
    widthRangeM: [Math.min(...ws), Math.max(...ws)],
    elevationRangeM: [r1(Math.min(...ys)), r1(Math.max(...ys))],
    startSectorOffsets: { startFrac: vm.startFrac, sectorFracs: vm.sectors ? vm.sectors.slice(0, 2).map((s) => s.toFrac) : null },
  };
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); process.exit(0); }
  const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const values = ["--year", "--goal"];
  refuseExtra("survey-packet", argv, { values, all: false });
  const id = operands(argv, values)[0];
  const modes = ["--init", "--prompt", "--baseline"].filter((f) => argv.includes(f));
  if (!id || !/^[a-z0-9_]+$/.test(id) || modes.length !== 1) { console.error(USAGE); process.exit(2); }
  if (!fs.existsSync(path.join(ROOT, "js/circuits", `${id}.js`))) { console.error(`survey-packet: no js/circuits/${id}.js (a new circuit → skill new-track)`); process.exit(1); }
  const git = (...a) => (spawnSync("git", a, { cwd: ROOT, encoding: "utf8" }).stdout || "").trim();
  const sha = git("rev-parse", "HEAD"), main = path.dirname(path.resolve(ROOT, git("rev-parse", "--git-common-dir")));
  const out = path.join(ROOT, "scratch/survey-track", id, "evidence.json");
  if (modes[0] === "--init") {
    if (fs.existsSync(out)) { console.error(`survey-packet: ${path.relative(ROOT, out)} exists; not overwritten`); process.exit(1); }
    const template = JSON.parse(fs.readFileSync(path.join(ROOT, REF, "evidence-template.json"), "utf8"));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(scaffold(template, { id, sha }), null, 2) + "\n");
    console.log(`= survey-packet wrote ${path.relative(ROOT, out)} (circuit ${id}, start ${sha.slice(0, 8)})`);
  } else if (modes[0] === "--baseline") {
    if (!fs.existsSync(out)) { console.error(`survey-packet: no ${path.relative(ROOT, out)}; run --init first`); process.exit(1); }
    const r = spawnSync(process.execPath, [path.join(ROOT, "tools/shot/apex-eval.mjs"), id, BASELINE_EXPR, "--vm", "--raw"],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    let vm = null;
    try { vm = JSON.parse(r.stdout); } catch { /* reported below */ }
    if (r.status !== 0 || !vm || !Array.isArray(vm.profile)) {
      console.error(`survey-packet: apex-eval --vm failed (exit ${r.status}): ${(r.stderr || r.stdout || "").trim().slice(-400)}`);
      process.exit(1);
    }
    const ev = JSON.parse(fs.readFileSync(out, "utf8"));
    ev.baseline = baselineFrom(ev.baseline || {}, vm, sha);
    fs.writeFileSync(out, JSON.stringify(ev, null, 2) + "\n");
    const b = ev.baseline;
    console.log(`= survey-packet baseline ${id}: ${b.builtLengthM} m, ${b.cornerCount} corners, width ${b.widthRangeM.join("–")} m, ` +
      `elevation ${b.elevationRangeM.join("–")} m → ${path.relative(ROOT, out)}`);
  } else {
    const dirty = dirtyPaths(spawnSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: ROOT, encoding: "utf8" }).stdout || "");
    if (dirty.length) {
      console.error(`survey-packet: ${dirty.length} uncommitted tracked change(s) (${dirty.slice(0, 3).join(", ")}${dirty.length > 3 ? ", …" : ""}). ` +
        "Commit the prerequisites first: the prompt's Start SHA is HEAD, the surveyor's worktree base and merge-surveyor's scope base.");
      process.exit(1);
    }
    const t = fillPrompt(fs.readFileSync(path.join(ROOT, REF, "delegation.md"), "utf8"), { id, year: val("--year"), sha, main, goal: val("--goal") });
    console.log(t);
    const left = unfilled(t);
    if (left.length) console.error(`= survey-packet still to fill: ${left.join(" ")}`);
  }
}
