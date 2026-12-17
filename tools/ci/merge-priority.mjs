#!/usr/bin/env node
// @doc Merge priority tiers (red-fix > priority > normal > docs) and the docs|code train lane; pure, no I/O.
//
// WHY (#13306, D-086). Boarding order was one `priority` label, then STARVED cars, then the stable fold order, then
// age: a red fix, a Bryce-priority PR, a normal PR and a docs-only PR competed in one queue, and a prose-only PR
// waited behind code trains whose browser groups it never needed. Bryce, 2026-12-17 ~19:16Z, picked "Tiers + docs
// lane": "Order: red fixes (deploy:red / redFix) > priority > normal > docs-only. Docs/prose-only PRs ride their own
// fast train that skips browser groups, so they never wait behind code trains."
//
// This module only DECIDES. merge-train.mjs (PROTECTED) wires it in an attended follow-up: carCandidates sorts with
// boardOrder and planTrain keeps one lane per train. merge-train imports it statically (orchestrator ruling under
// D-067: code that decides merge order belongs inside the gate), so once wired this file and its imports
// (pages-rearm.mjs, change-kind.mjs, tools/lib/git-run.mjs) join the gate's PROTECTED import closure (#5467).
//
// TWO EXISTING OWNERS, NO NEW COPY. "Docs" is a path BOTH of these call prose (change-kind.mjs §FOUR "PROSE-ONLY"
// OWNERS; never a fifth copy):
//  - pages.yml's push `paths-ignore`, through pages-rearm.mjs PROSE_GLOBS / isProse (ci-pages-train.test.mjs pins it
//    to pages.yml verbatim): merging the car starts no Pages train, the "fast" half of the lane;
//  - CI's own docs test, change-kind.mjs isCiDocs: the car's CI skips the code steps, the "skips browser groups" half.
// pages.yml alone is too wide for a priority: it ignores all of `.claude/**`, so a `.claude/hooks/bash-guard.py` fix
// (real: #13190) would rank last as "docs" and ride a train whose CI still runs the guard suites. isCiDocs sits
// inside isProse today (a test pins that); requiring both keeps the lane honest if either list moves.
import { isProse, PROSE_GLOBS } from "./pages-rearm.mjs";
import { isCiDocs } from "./change-kind.mjs";

export { isProse, isCiDocs, PROSE_GLOBS };

/** One changed path is docs: pages.yml ignores it AND CI skips the code steps for it. Pure. */
export const isDocsPath = (f) => { const p = String(f || "").replace(/^\.\//, ""); return isProse(p) && isCiDocs(p); };

/** Tier names, best first; a tier's number is its index. */
export const TIERS = Object.freeze(["red-fix", "priority", "normal", "docs"]);
export const TIER = Object.freeze(Object.fromEntries(TIERS.map((t, i) => [t, i])));
/** Train lanes. `laneOf` is the grouping hook: a later grouping (by routed test group) adds a lane here. */
export const LANES = Object.freeze(["docs", "code"]);

export const RED_FIX_LABEL = "deploy:red"; // merge-gate FIXER_LABEL (not imported: the gate is PROTECTED and heavy)
export const PRIORITY_LABEL = "priority";
export const REVERT_PREFIX = "revert/"; // revert-red.mjs opens revert/<sha12> with deploy:red
/** A `redFix: true` line in the PR body (the brief's redFix flag, written by the owner of a red-fix PR). */
export const RED_FIX_MARKER = /^[ \t]*(?:[-*][ \t]+)?`?redFix`?[ \t]*:[ \t]*`?true`?[ \t]*$/im;

/** Label names from a pulls/issues row's `labels` (objects or strings). Pure. */
export const labelNames = (labels) => (labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);

/** Every changed path is docs (isDocsPath). An unknown (null) or empty list is NOT: when unsure, the car stays
 *  normal and in the code lane. Pure. */
export function proseOnly(files) {
  return Array.isArray(files) && files.length > 0 && files.every(isDocsPath);
}

/** The PR fields this module reads, from a REST pulls row plus its changed files (null when unread). */
function view(pr) {
  return {
    labels: labelNames(pr?.labels),
    ref: String(pr?.ref ?? pr?.headRef ?? pr?.head?.ref ?? ""), // a merge-train car carries `ref`, a pulls row `head.ref`
    body: String(pr?.body || ""),
    files: Array.isArray(pr?.files) ? pr.files : null,
  };
}

/** The landing tier, 0 best: 0 red-fix (`deploy:red`, a `revert/*` branch or a `redFix: true` body line),
 *  1 priority (`priority` label), 3 docs (every changed path is prose), else 2 normal. The first match wins, so a
 *  prose-only red fix is still tier 0 and a prose-only `priority` PR tier 1. Pure. */
export function tierOf(pr) {
  const v = view(pr);
  if (v.labels.includes(RED_FIX_LABEL) || v.ref.startsWith(REVERT_PREFIX) || RED_FIX_MARKER.test(v.body)) return TIER["red-fix"];
  if (v.labels.includes(PRIORITY_LABEL)) return TIER.priority;
  if (proseOnly(v.files)) return TIER.docs;
  return TIER.normal;
}

/** The train lane: `docs` when every changed path is prose, else `code` (unread files: `code`). Independent of
 *  the tier: a prose-only red fix rides the docs lane, first in it. Pure. */
export const laneOf = (pr) => (proseOnly(view(pr).files) ? "docs" : "code");

/** Boarding comparator over cars `{ pr, tier, starved, pos, created }`: tier (lower first), then STARVED first
 *  (merge-train starvedPrs: the wait bound), then the STABLE FOLD ORDER seat `pos` (Infinity: unseated), then the
 *  oldest `created` (ISO), then the lower PR number. A total order: two distinct PR numbers never compare 0. Pure. */
export function boardOrder(a, b) {
  const seat = (c) => (Number.isFinite(c?.pos) ? c.pos : Infinity);
  const d = seat(a) - seat(b);
  return ((a.tier ?? TIER.normal) - (b.tier ?? TIER.normal))
    || (Number(!!b.starved) - Number(!!a.starved))
    || (Number.isNaN(d) ? 0 : d)
    || String(a.created || "").localeCompare(String(b.created || ""))
    || (a.pr - b.pr);
}

/** Cars in boarding order (a copy), each with its `tier` and `lane` filled from the PR when absent. Pure. */
export function rank(cars) {
  return (cars || []).map((c) => ({ ...c, tier: c.tier ?? tierOf(c), lane: c.lane ?? laneOf(c) })).sort(boardOrder);
}

/** Split ranked cars by lane, order kept: a train never mixes lanes. Pure. */
export function splitLanes(cars) {
  const out = Object.fromEntries(LANES.map((l) => [l, []]));
  for (const c of cars || []) out[c.lane ?? laneOf(c)].push(c);
  return out;
}
