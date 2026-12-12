#!/usr/bin/env node
// carve-gate.mjs — the Gardener's "quiet queue + no collisions" check before a carve, in one GET-only call.
// @doc Gardener carve gate: deploy tip green, ≤10 ready/land PRs, no other Gardener PR, open-PR file overlap.
// @skill gardener
//
//   node tools/ci/carve-gate.mjs js/game.js js/race/pit-lane.js     # `= carve-gate go|wait …` plus one line per failing row
//   node tools/ci/carve-gate.mjs js/game.js --ignore-pr 11200  # skip your own PR in the counts and the overlap
//   node tools/ci/carve-gate.mjs js/game.js --json             # { ok, rows: [{ row, ok, why }], collisions: [{ pr, path }] }
//
// Why (skill-creator review 2026-12-12, gardener): the CARVE gate (skill gardener "Quiet queue" and "No collisions")
// was re-derived from three reads every time: open `deploy:red` issues, the Pages run on the deploy tip, pr-board's
// ready/land count, and each open PR's files. This reads them once. The overlap is tools/ci/path-overlap.mjs's
// collectOverlap (open-PR diffs only, advisory, never a reservation). A Gardener PR is one labelled
// `source:gardener` or titled `gardener…`/`carve…`. Read-only. Exit 0 go, 1 wait, 2 usage, 3 a read failed.
import { api, DEPLOY } from "./github-api.mjs";
import { collectOverlap } from "./path-overlap.mjs";
import { isMain } from "../lib/is-main.mjs";

export const MAX_QUEUE = 10;
const USAGE = "usage: node tools/ci/carve-gate.mjs <file>… [--ignore-pr <n>] [--json]\n" +
  "  go = deploy tip green, ≤10 ready or land PRs, no other Gardener PR, no open PR touches <file>\n" +
  "exit: 0 go, 1 wait, 2 usage, 3 a read failed";

const labels = (pr) => (pr.labels || []).map((l) => (typeof l === "string" ? l : l.name));
export const isGardenerPr = (pr) => labels(pr).includes("source:gardener") || /^\s*(?:gardener|carve)\b/i.test(pr.title || "");

/** The gate rows from already-read facts. Pure.
 *  @param {{ deployRed: number[], pages: {conclusion?:string, head_sha?:string}|null, tipSha: string|null,
 *    prs: object[], collisions: {pr:number, path:string}[], ignorePr?: number|null, maxQueue?: number }} f */
export function carveRows({ deployRed, pages, tipSha, prs, collisions, ignorePr = null, maxQueue = MAX_QUEUE }) {
  const open = prs.filter((p) => p.number !== ignorePr);
  const queued = open.filter((p) => !p.draft || labels(p).includes("land"));
  const gardeners = open.filter(isGardenerPr);
  const pagesOk = !!pages && pages.conclusion === "success" && !!tipSha && pages.head_sha === tipSha;
  return [
    { row: "deploy-red", ok: deployRed.length === 0, why: deployRed.length ? `open deploy:red ${deployRed.map((n) => `#${n}`).join(" ")}` : "none open" },
    { row: "pages-tip", ok: pagesOk, why: !pages ? "no Pages run read" : pages.head_sha !== tipSha
      ? `newest Pages run is on ${String(pages.head_sha).slice(0, 8)}, tip ${String(tipSha).slice(0, 8)}` : `${pages.conclusion || pages.status} on ${String(tipSha).slice(0, 8)}` },
    { row: "queue", ok: queued.length <= maxQueue, why: `${queued.length} ready or land PRs (max ${maxQueue})` },
    { row: "gardener", ok: gardeners.length === 0, why: gardeners.length ? `open Gardener PR ${gardeners.map((p) => `#${p.number}`).join(" ")}` : "none open" },
    { row: "collisions", ok: collisions.length === 0, why: collisions.length
      ? collisions.slice(0, 8).map((c) => `#${c.pr} ${c.path}`).join(", ") + (collisions.length > 8 ? ` … +${collisions.length - 8}` : "") : "no open PR touches these files" },
  ];
}

export function renderRows(rows) {
  const bad = rows.filter((r) => !r.ok);
  return [`= carve-gate ${bad.length ? "wait" : "go"}: ${rows.map((r) => `${r.row}=${r.ok ? "ok" : "NO"}`).join(" ")}`,
    ...rows.map((r) => `  ${r.ok ? "ok" : "NO"} ${r.row}: ${r.why}`)];
}

function pages(request, base) {
  const out = [];
  for (let p = 1; p <= 3; p++) {
    const r = request(`${base}${base.includes("?") ? "&" : "?"}per_page=100&page=${p}`);
    if (r.error) return { error: r.error };
    const rows = Array.isArray(r.json) ? r.json : [];
    out.push(...rows);
    if (rows.length < 100) break;
  }
  return { json: out };
}

export function main(argv, { request = api, log = console.log } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  const ii = argv.indexOf("--ignore-pr"), ignorePr = ii >= 0 ? Number(argv[ii + 1]) : null;
  const files = argv.filter((a, i) => !a.startsWith("--") && (ii < 0 || i !== ii + 1));
  if (!files.length || (ii >= 0 && !(ignorePr > 0)) || argv.some((a) => a.startsWith("--") && !["--json", "--ignore-pr"].includes(a))) { log(USAGE); return 2; }
  const red = pages(request, "issues?state=open&labels=deploy%3Ared");
  const tip = request(`branches/${encodeURIComponent(DEPLOY)}`);
  const run = request(`actions/workflows/pages.yml/runs?branch=${encodeURIComponent(DEPLOY)}&per_page=1`);
  const prs = pages(request, `pulls?state=open&base=${encodeURIComponent(DEPLOY)}`);
  const errors = [red.error, tip.error, run.error, prs.error].filter(Boolean);
  if (errors.length) { log(`= carve-gate unknown: ${errors.join("; ")}`); return 3; }
  const ov = collectOverlap({ owned: files, ignorePr }, { request });
  const rows = carveRows({ deployRed: red.json.filter((i) => !i.pull_request).map((i) => i.number), pages: run.json?.workflow_runs?.[0] || null,
    tipSha: tip.json?.commit?.sha || null, prs: prs.json, collisions: ov.overlaps.map((o) => ({ pr: o.pr, path: o.other })), ignorePr });
  if (!ov.complete) rows.push({ row: "overlap-read", ok: false, why: `incomplete: ${ov.issues.slice(0, 2).join("; ")}` });
  if (argv.includes("--json")) log(JSON.stringify({ ok: rows.every((r) => r.ok), rows, collisions: ov.overlaps }, null, 1));
  else renderRows(rows).forEach((l) => log(l));
  return rows.every((r) => r.ok) ? 0 : 1;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
