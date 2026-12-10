#!/usr/bin/env node
/**
 * @doc Selected-specs gate verdict: failed or cancelled shards require a successful rerun.
 * @section runner
 *
 * Clean sibling JUnit is useful diagnostics, but cannot prove that every
 * planned leg ran: checkout/install can fail before a started marker exists.
 * Failure/cancellation therefore stays red even with clean available JUnit.
 * Started shards without JUnit and artifact download errors get explicit
 * diagnostics. Successful or genuinely empty plans retain the normal rules.
 *
 *   node tools/ci/selected-gate-verdict.mjs [--junit-root DIR] [--junit-in DIR] [--started-in DIR]
 *     reads DOWNLOAD_FAILED (the artifact download steps' outcome) and SELECT / SELECTED / GUARDS / DROPPED / CALLED / DRAFT / EVENT / REUSED / REUSED_RUN / DEFERRED
 *     / GROUP_ACCEPT / GROUP_RUNS / GROUP_WHY (dropped-group-runs.mjs: a separate run covered the dropped specs, #5480) from env
 *     and SHARDS (the select job's `shards` plan JSON: every spec it names must have a junit testcase, #5403; a REUSED
 *     verdict inherits that check: reuse-draft-selected.mjs requires the draft run's own verdict job, which applied it to
 *     the same plan, to have passed)
 *     (DRAFT=true: a dropped spec warns instead of redding — the draft plan is the 5-min budget, 2026-11-03)
 *   node tools/ci/selected-gate-verdict.mjs --tally <leg> [--junit-in DIR]
 *     a selected shard's own last step: prints ONE `apex-selected-tally` notice (its testcase count and tested specs)
 *
 * LOST FILE ≠ RAN NOTHING (#5802). A shard whose JOB concluded success but whose junit artifact is missing or 404s
 * is an infrastructure miss: the workflow retries the download once, then this file reads the shard's own tally
 * annotation (check-run annotations of this run attempt's jobs, GITHUB_TOKEN). Only a green job with EXACTLY one tally
 * of at least one testcase stands in for its junit (recoverLostJunit); a tally of 0 tests is the shard that ran
 * nothing (#5334) and stays red, as does a shard with no tally, two tallies, or a job that did not succeed.
 *
 * EVERY PLANNED LEG, READ STRICTLY (#9709). The plan is checked per row, not as a union of files, so one leg of a split
 * spec cannot vouch for its sibling; a tally stands in only for the leg it names, from a job of this attempt, claimed
 * by one job. A junit with a cut-off testcase is unreadable, never a counted testcase. A planned spec whose testcases
 * were all skipped passes with a warning: the skip-only policy waits on the CI owner.
 */
import { ghApiText } from "../lib/gh-cli.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { failedSpecsUnder, unattributedFailuresFrom } from "./junit-failed.mjs";
import { testcases, isSpecFile } from "../lib/junit.mjs";

const JUNIT_PREFIX = "spec-timings-junit-selected-";

/** ONE STRICT READ OF A JUNIT FILE (#9709). Only complete `<testcase>` elements count, and a file with an opening tag
 *  that never closed (an upload cut off mid-write), or a `<testsuites>` root with no close, is unreadable: it proves
 *  nothing, so it counts no testcase and names no spec. `executed` holds the specs with at least one case that was not
 *  skipped (collection evidence vs execution evidence; the verdict only warns on a skip-only spec, see judgeSpecs). Pure. */
export function readJunit(xml) {
  // CDATA (Playwright's <system-out> logs) is text: a logged "<testcase" inside it is not a tag. An unclosed CDATA is
  // left in place, and the missing root close below marks that cut-off file unreadable.
  const s = String(xml || "").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  const opened = (s.match(/<testcase\b/g) || []).length;
  const cases = [...testcases(s)];
  const malformed = cases.length !== opened || cases.some((c) => /<testcase\b/.test(c.body))
    || (/<testsuites\b/.test(s) && !/<\/testsuites>\s*$/.test(s));
  if (malformed) return { readable: false, tests: 0, specs: [], executed: [] };
  const specs = new Set(), executed = new Set();
  for (const c of cases) {
    if (!isSpecFile(c.spec)) continue;
    specs.add(c.spec);
    if (!c.skipped) executed.add(c.spec);
  }
  return { readable: true, tests: cases.length, specs: [...specs].sort(), executed: [...executed].sort() };
}

/** Every junit.xml under `root` (any depth), read strictly. */
function readJunitTree(root) {
  const out = [];
  const stack = root ? [root] : [];
  while (stack.length) {
    const d = stack.pop();
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) stack.push(f);
      else if (e.name === "junit.xml") out.push(readJunit(fs.readFileSync(f, "utf8")));
    }
  }
  return out;
}

/** A shard id (an artifact suffix `<matrix.name>-<job-index>`, a flat marker's `<matrix.name>`, or a tally's leg) to
 *  the plan row name it belongs to; null when it names no planned leg. The exact name wins over the stripped one. */
export function planLegOf(id, names) {
  const s = String(id || "");
  if (names.has(s)) return s;
  const bare = s.replace(/-\d+$/, "");
  return bare !== s && names.has(bare) ? bare : null;
}
/** The shard tally annotation's title (one per selected job, written by its last step from its own junit). */
export const TALLY_TITLE = "apex-selected-tally";
/** The `selected` matrix job's name; its jobs are "<this> (<matrix values>)", prefixed "<caller> / " when called. */
export const SELECTED_JOB = "Selected specs (change-aware gate)";
const STARTED_PREFIX = "selected-started-";

/** Shard evidence from the two downloaded artifact roots (download-artifact
 *  v8 puts each artifact in a folder named after it): which shards reached
 *  their run step, and which of those left a junit with at least one testcase. */
export function shardEvidence(junitIn, startedIn) {
  const names = (root, prefix) => {
    try { return fs.readdirSync(root).filter((d) => d.startsWith(prefix)).map((d) => d.slice(prefix.length)); } catch { return []; }
  };
  // ONE matched artifact is extracted FLAT into the root (no `<artifact-name>/` folder): a single-shard draft leaves
  // started-in/marker.txt (its content is the shard name) and junit-in/test-results-*/junit.xml. Read that layout as
  // the one shard, or every single-shard plan reads "no shard left a run-step marker" (#5282, run 42767850104).
  let started = names(startedIn, STARTED_PREFIX);
  let flatShard = "";
  if (started.length === 0) {
    try { flatShard = fs.readFileSync(path.join(startedIn, "marker.txt"), "utf8").trim(); } catch { /* no flat marker */ }
    if (flatShard) started = [flatShard];
  }
  const junitDirs = names(junitIn, JUNIT_PREFIX).map((shard) => [shard, path.join(junitIn, JUNIT_PREFIX + shard)]);
  if (junitDirs.length === 0 && flatShard) junitDirs.push([flatShard, junitIn]);
  const junit = [], unreadable = [];
  /** @type {Record<string, string[]>} each shard's own tested specs (any outcome), for the per-leg check (#9709) */
  const legRan = {};
  for (const [shard, dir] of junitDirs) {
    const files = readJunitTree(dir);
    // A shard with ANY unreadable junit is unreadable as a whole: its readable siblings cannot say what the cut-off
    // file held, and a lost-upload tally may not stand in for evidence that arrived broken.
    if (files.some((r) => !r.readable)) { unreadable.push(shard); continue; }
    if (files.reduce((n, r) => n + r.tests, 0) > 0) junit.push(shard);
    legRan[shard] = [...new Set(files.flatMap((r) => r.specs))].sort();
  }
  return unreadable.length ? { started, junit, unreadable: unreadable.sort(), legRan } : { started, junit, legRan };
}

/** The specs the select job PLANNED: the union of every `shards` row's space-separated `specs`. `null` when no plan
 *  was handed in (pure callers, an older workflow); `{ error }` when one was handed in and cannot be read, which the
 *  verdict fails closed on rather than reading as "nothing planned" (#5403).
 *  The selector excludes roster specs that collect zero tests for a scoped circuit.
 *  Every file that remains in the plan needs evidence, including in circuit-scoped rows.
 *  `legs` keeps each row apart (#9709): a split spec (`--shard 1/2`, `2/2`) is one file in the union but two legs, and
 *  each leg needs its own evidence, so a sibling leg naming the same file cannot stand in for a leg that left nothing. */
export function plannedSpecs(shardsJson) {
  const raw = String(shardsJson ?? "").trim();
  if (!raw) return null;
  let rows;
  try { rows = JSON.parse(raw); } catch (e) { return { error: `the plan (SHARDS) is not JSON: ${e.message}` }; }
  if (!Array.isArray(rows)) return { error: "the plan (SHARDS) is not a list of shard rows" };
  const out = new Set();
  const legs = [];
  for (const r of rows) {
    if (!r || typeof r.specs !== "string") return { error: "a plan row (SHARDS) has no `specs` string" };
    if (typeof r.name !== "string" || !r.name) return { error: "a plan row (SHARDS) has no `name`" };
    if (legs.some((l) => l.name === r.name)) return { error: `two plan rows (SHARDS) share the name ${JSON.stringify(r.name)}` };
    const specs = [];
    for (const s of r.specs.split(/\s+/)) if (s) { const x = s.replace(/^\.\//, ""); out.add(x); specs.push(x); }
    legs.push({ name: r.name, specs: [...new Set(specs)].sort() });
  }
  return { specs: [...out].sort(), legs };
}

/** Every spec with at least one complete <testcase> in any READABLE junit.xml under `root` (all shards, any layout). */
export function ranSpecsUnder(root) {
  return [...new Set(readJunitTree(root).flatMap((r) => r.specs))].sort();
}

/** Specs with at least one complete, non-skipped <testcase> in any readable junit.xml under `root`. */
export function executedSpecsUnder(root) {
  return [...new Set(readJunitTree(root).flatMap((r) => r.executed))].sort();
}

/** A shard's own tally from its reporter folders (root/test-results-N/junit.xml): testcases and tested specs. A cut-off
 *  junit makes the tally 0 tests (#9709): the shard's own word cannot be stronger than the verdict's read of the file. */
export function tallyUnder(root) {
  let dirs = [];
  try { dirs = fs.readdirSync(root).filter((d) => d.startsWith("test-results-")); } catch { /* none */ }
  const reads = [];
  for (const d of dirs) {
    let xml = "";
    try { xml = fs.readFileSync(path.join(root, d, "junit.xml"), "utf8"); } catch { continue; }
    reads.push(readJunit(xml));
  }
  if (reads.some((r) => !r.readable)) return { tests: 0, specs: [] };
  return { tests: reads.reduce((n, r) => n + r.tests, 0), specs: [...new Set(reads.flatMap((r) => r.specs))].sort() };
}

/** The planned legs (#9709) with no evidence of their own: no started marker, no junit with a testcase, or a junit that
 *  does not name every spec of that row. `ev.legRan` (per-shard tested specs) is optional for pure callers; without it
 *  only marker + junit identity is checked. Returns [{ name, why }]. Pure. */
export function legGaps(ev) {
  const legs = ev?.planned?.legs;
  if (!Array.isArray(legs) || ev.planned.error) return [];
  const names = new Set(legs.map((l) => l.name));
  const started = new Set(), junit = new Set();
  /** @type {Map<string, Set<string>>} */
  const ran = new Map();
  for (const id of ev.started || []) { const n = planLegOf(id, names); if (n) started.add(n); }
  for (const id of ev.junit || []) { const n = planLegOf(id, names); if (n) junit.add(n); }
  for (const [id, specs] of Object.entries(ev.legRan || {})) {
    const n = planLegOf(id, names);
    if (!n) continue;
    if (!ran.has(n)) ran.set(n, new Set());
    for (const s of specs) ran.get(n).add(s);
  }
  const out = [];
  for (const l of legs) {
    if (!started.has(l.name) && !junit.has(l.name)) out.push({ name: l.name, why: "no run-step marker and no junit" });
    else if (!started.has(l.name)) out.push({ name: l.name, why: "no run-step marker" });
    else if (!junit.has(l.name)) out.push({ name: l.name, why: "no junit with a testcase" });
    else if (ev.legRan) {
      const miss = l.specs.filter((s) => !ran.get(l.name)?.has(s));
      if (miss.length) out.push({ name: l.name, why: `no testcase for ${miss.join(", ")}` });
    }
  }
  return out;
}

/** The workflow command a shard prints: `::notice title=apex-selected-tally::{json}` (% CR LF escaped). Pure. */
export function tallyLine(leg, { tests, specs }) {
  const msg = JSON.stringify({ leg: String(leg), tests, specs });
  return `::notice title=${TALLY_TITLE}::${msg.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`;
}

/** An annotation message back to { leg, tests, specs }; null when it is not a well-formed tally. Pure. */
export function parseTally(message) {
  let j;
  try { j = JSON.parse(String(message || "")); } catch { return null; }
  if (!j || typeof j.leg !== "string" || !j.leg || !Number.isInteger(j.tests) || j.tests < 0 || !Array.isArray(j.specs)) return null;
  if (!j.specs.every((x) => typeof x === "string")) return null;
  return { leg: j.leg, tests: j.tests, specs: j.specs };
}

/** Does a green matrix's evidence have a gap a lost artifact could explain (download failed, a started shard with no
 *  junit, no marker at all, or a planned spec with no testcase)? Pure. */
export function evidenceGap(ev) {
  if (!ev) return false;
  if (ev.downloadFailed || ev.started.length === 0 || ev.started.some((n) => !ev.junit.includes(n))) return true;
  if (ev.planned && !ev.planned.error) {
    const ran = new Set(ev.ran || []);
    if ((ev.planned.specs || []).some((x) => !ran.has(x))) return true;
    return legGaps(ev).length > 0;
  }
  return false;
}

/**
 * THE SHARD'S OWN WORD FOR A LOST FILE (#5802). Pure. `jobs`: this run attempt's jobs as
 * [{ name, conclusion, notes: [{ title, message }] | null }] (null = the lookup failed: nothing is recovered);
 * `planRows`: the plan's shard count, or null when unknown.
 * A selected job counts only if it concluded `success` and carries EXACTLY one well-formed tally with tests > 0 and a
 * named spec; that tally then stands in for its leg's lost marker, junit and ran specs. A failed download is cleared
 * only when every planned shard is such a job (job count === planRows). Every other check in judgeSpecs still runs
 * on the result, so a zero-test shard (its tally says 0), an untallied one and a missing planned spec stay red.
 * @returns {{ evidence: object, recovered: string[], zero: string[] }}
 */
export function recoverLostJunit(ev, jobs, { planRows = null, attempt = null } = {}) {
  if (!ev || !Array.isArray(jobs)) return { evidence: ev, recovered: [], zero: [] };
  // BOUND TO THE EXACT JOB AND ATTEMPT (#9709). The jobs come from THIS attempt's listing (liveShardJobs); a "re-run
  // failed jobs" attempt carries its green legs over from an earlier attempt, so a record of this attempt or an earlier
  // one counts and one from a later attempt never does. When the plan's legs are known a tally must name a planned leg,
  // claimed by exactly ONE job: two jobs claiming one leg cancel each other, so a sibling never stands in for it.
  const shardJobs = jobs.filter((j) => String(j?.name || "").includes(SELECTED_JOB)
    && (attempt == null || j.attempt == null || Number(j.attempt) <= Number(attempt)));
  const legs = ev.planned && !ev.planned.error && Array.isArray(ev.planned.legs) ? ev.planned.legs : null;
  const names = legs ? new Set(legs.map((l) => l.name)) : null;
  const keyOf = (leg) => (names ? planLegOf(leg, names) : leg);
  const usable = new Map(), claims = new Map();
  const zero = [];
  for (const j of shardJobs) {
    const tallies = (j.notes || []).filter((n) => n && n.title === TALLY_TITLE).map((n) => parseTally(n.message));
    if (j.conclusion !== "success" || tallies.length !== 1 || !tallies[0]) continue;
    const t = tallies[0];
    const key = keyOf(t.leg);
    if (!key) continue;
    claims.set(key, (claims.get(key) || 0) + 1);
    if (t.tests > 0 && t.specs.length > 0) usable.set(key, t);
    else zero.push(t.leg);
  }
  for (const [key, n] of claims) if (n > 1) usable.delete(key);
  // A shard whose junit ARRIVED but is unreadable is not a lost upload: its own tally (read from the same file) never
  // stands in for it.
  const broken = new Set((ev.unreadable || []).map((id) => keyOf(id)).filter(Boolean));
  for (const key of broken) usable.delete(key);
  const all = Number.isInteger(planRows) && planRows > 0 && shardJobs.length === planRows && usable.size === planRows;
  if (ev.downloadFailed && !all) return { evidence: ev, recovered: [], zero };
  const started = new Set(ev.started), junit = new Set(ev.junit), ran = new Set(ev.ran || []);
  const legRan = ev.legRan ? { ...ev.legRan } : null;
  const recovered = [];
  for (const [, t] of usable) {
    const leg = t.leg;
    const lacks = legRan ? t.specs.some((x) => !(legRan[leg] || []).includes(x)) : t.specs.some((x) => !ran.has(x));
    if (!junit.has(leg) || !started.has(leg) || lacks) recovered.push(leg);
    started.add(leg); junit.add(leg);
    for (const x of t.specs) ran.add(x);
    if (legRan) legRan[leg] = [...new Set([...(legRan[leg] || []), ...t.specs])].sort();
  }
  return {
    evidence: { ...ev, downloadFailed: false, started: [...started].sort(), junit: [...junit].sort(), ran: [...ran].sort(),
      ...(legRan ? { legRan } : {}), recovered: recovered.sort() },
    recovered: recovered.sort(), zero,
  };
}

/**
 * @param {{
 *   select: string,
 *   selected: string,
 *   guards: string,
 *   dropped?: string,
 *   unrepresented?: string,
 *   called?: string,
 *   draft?: string,
 *   event?: string,
 *   reused?: string, reusedRun?: string,
 *   groupAccept?: string, groupRuns?: string, groupWhy?: string,
 *   failedSpecs?: string[],
 *   evidence?: { started: string[], junit: string[], downloadFailed?: boolean,
 *     planned?: { specs?: string[], error?: string } | null, ran?: string[] },
 * }} input
 * @returns {{ ok: boolean, reason: string, infraRetry: boolean, failedSpecs: string[] }}
 */
export function selectedGateVerdict(input) {
  const v = selectedGateVerdictCore(input);
  // Groups the runner fan-out left out (every spec in the group over budget): never silent, never a verdict of their own.
  const groups = String(input.unrepresented || "").trim().split(/\s+/).filter(Boolean);
  if (groups.length) v.reason += ` — not run on this PR: ${groups.join(", ")}, nightly rota covers them`;
  // COLLECTION IS NOT EXECUTION (#9709): a planned spec whose every readable testcase was skipped proved no test body.
  // The policy for intentionally skipped tests is the CI owner's call, so this names them and never changes the verdict.
  const ev = input.evidence;
  if (v.ok && String(input.selected || "") === "success" && ev?.planned?.specs && Array.isArray(ev.collected) && Array.isArray(ev.executed)) {
    const collected = new Set(ev.collected), exec = new Set(ev.executed);
    const skipOnly = ev.planned.specs.filter((s) => collected.has(s) && !exec.has(s));
    if (skipOnly.length) {
      const w = `${skipOnly.length} planned spec(s) ran only skipped testcases (collected, no test body executed): ${skipOnly.slice(0, 8).join(", ")}${skipOnly.length > 8 ? ` (+${skipOnly.length - 8} more)` : ""}`;
      v.warn = v.warn ? `${v.warn}; ${w}` : w;
    }
  }
  return v;
}
function selectedGateVerdictCore(input) {
  // A red `Structural guards` is reported by its own check and keeps `CI` red
  // (ci-verdict needs guards), so this check judges only the change-aware specs
  // and no longer repeats it (2026-10-16 CI jobs review: 9 of 9 guards-red runs
  // painted four red rows for one cause). It never turns a spec failure green.
  const guards = String(input.guards || "");
  const v = judgeSpecs(input);
  if (guards !== "success" && guards !== "skipped") {
    v.reason += ` (Structural guards ${guards}: reported by that check, which keeps CI red)`;
  }
  return v;
}

function judgeSpecs(input) {
  const select = String(input.select || "");
  const selected = String(input.selected || "");
  const dropped = String(input.dropped ?? "0");
  // "" / "?" / "abc" is an unreadable count (the select job's output went missing), not "dropped N": still fail closed, but say so.
  const droppedKnown = /^\d+$/.test(dropped);
  const called = String(input.called ?? "false");
  const draft = String(input.draft ?? "false");
  const failedSpecs = Array.isArray(input.failedSpecs) ? [...input.failedSpecs] : [];

  if (select !== "success") {
    return {
      ok: false,
      reason: `the selection itself did not pass (${select})`,
      infraRetry: false,
      failedSpecs,
    };
  }

  let infraRetry = false;
  let reason = "";

  if (selected === "success") {
    // A GREEN MATRIX IS A CLAIM, THE JUNIT IS THE EVIDENCE (#5241 G5). `success` was taken at its word, so a shard
    // that reached its run step and executed nothing read as "selected specs passed". When this job was handed the
    // shard evidence (main() always is; pure callers may omit it), every started shard must have left a junit with
    // at least one testcase. Checked on green run 42740553927: 29 markers, 29 junits. A lost upload (the junit step
    // is continue-on-error telemetry) reds here too: missing execution evidence needs a re-run (docs/VERIFICATION.md §5).
    const ev = input.evidence;
    if (ev) {
      if (ev.downloadFailed) {
        return { ok: false, reason: "selected specs success, but the shard junit could not be read (artifact download failed) — a green without execution evidence is not a pass; re-run this job", infraRetry: false, failedSpecs };
      }
      // MALFORMED IS UNREADABLE (#9709): a cut-off testcase tag once counted as a testcase and named its spec as run.
      if (ev.unreadable?.length) {
        return { ok: false, reason: `selected specs success, but the junit of shard(s) ${ev.unreadable.join(", ")} is malformed (a testcase or the testsuites root never closed) — unreadable evidence is not a pass; re-run the job`, infraRetry: false, failedSpecs };
      }
      const empty = ev.started.filter((n) => !ev.junit.includes(n));
      if (empty.length > 0) {
        return { ok: false, reason: `selected specs success, but shard(s) ${empty.join(", ")} reached the run step and left no junit with a testcase — they ran zero tests (or lost the upload); re-run the failed evidence, never read it as a pass`, infraRetry: false, failedSpecs };
      }
      if (ev.started.length === 0) {
        return { ok: false, reason: "selected specs success, but no shard left a run-step marker — nothing shows a selected spec ran", infraRetry: false, failedSpecs };
      }
      // THE PLAN IS THE CLAIM PER SPEC (#5403 part 2). A shard with ONE testcase passed the check above even when the
      // other specs it was handed never ran (a spec that failed to collect, a filter that matched nothing), and a
      // planned shard that never started at all left no marker to miss. Every spec the plan named needs a testcase.
      if (ev.planned) {
        if (ev.planned.error) {
          return { ok: false, reason: `selected specs success, but ${ev.planned.error} — cannot check each planned spec ran; failing closed`, infraRetry: false, failedSpecs };
        }
        const ran = new Set(ev.ran || []);
        const missing = (ev.planned.specs || []).filter((s) => !ran.has(s));
        if (missing.length > 0) {
          const shown = missing.slice(0, 8).join(", ") + (missing.length > 8 ? ` (+${missing.length - 8} more)` : "");
          return { ok: false, reason: `selected specs success, but ${missing.length} planned spec(s) left no junit testcase in any shard: ${shown} — they did not run (or their upload was lost); re-run, never read it as a pass`, infraRetry: false, failedSpecs };
        }
        // EVERY PLANNED LEG, NOT THE UNION (#9709): a split spec's 1/2 leg named the file, so its 2/2 leg could
        // leave no marker and no junit and still pass. Each row needs its own evidence (or its own tally, #5802).
        const gaps = legGaps(ev);
        if (gaps.length > 0) {
          const shown = gaps.slice(0, 6).map((g) => `${g.name} (${g.why})`).join("; ") + (gaps.length > 6 ? ` (+${gaps.length - 6} more)` : "");
          return { ok: false, reason: `selected specs success, but ${gaps.length} planned leg(s) left no evidence of their own: ${shown} — a sibling leg cannot prove them; re-run, never read it as a pass`, infraRetry: false, failedSpecs };
        }
      }
    }
    reason = "selected specs passed";
    if (ev?.recovered?.length) reason += ` (the junit of ${ev.recovered.join(", ")} was lost; each shard's job concluded success and its own tally annotation names its tests, #5802)`;
  } else if (selected === "skipped" && String(input.reused ?? "") === "true") {
    // A PASSED RUN ON THE SAME TREE WAS REUSED (#5426; keyed on the merge tree since #6585). select's reuse step
    // (tools/ci/reuse-draft-selected.mjs) proved another run tested this base and merge tree with the same plan green
    // on attempt 1, no run on those bytes is red, and the deploy tip is unmoved. Only a non-draft PR run may claim it,
    // and it must name the run it reused.
    const run = String(input.reusedRun ?? "");
    if (!/^\d+$/.test(run)) {
      return { ok: false, reason: `the selected legs were skipped as reused, but no reused run id was given (REUSED_RUN=${JSON.stringify(run)}) — failing closed`, infraRetry: false, failedSpecs };
    }
    if (draft === "true" || called === "true") {
      return { ok: false, reason: "the selected legs were skipped as reused on a run that is not a ready pull request — only a non-draft pull request run reuses a passed verdict", infraRetry: false, failedSpecs };
    }
    reason = `selected specs reused from run ${run} (same head, same base, deploy tip unmoved, same plan; green on attempt 1)`;
  } else if (selected === "skipped" && String(input.deferred ?? "") === "true") {
    // DEFERRED TO THE MERGE TRAIN (D-061, Bryce 2026-12-04). select's defer step (reuse-draft-selected.mjs --defer)
    // skipped the legs on a ready, non-train PR run with no `priority` / `deploy:red`: the train runs them on its fold,
    // and merge-gate's ci row reads this run as no verdict for a PR landing alone (TRAIN_DEFER). Only a ready pull
    // request run may claim it, and only for a plan that dropped nothing.
    if (draft === "true" || called === "true" || String(input.event ?? "") !== "pull_request") {
      return { ok: false, reason: "the selected legs were skipped as deferred to the train on a run that is not a ready pull request — failing closed", infraRetry: false, failedSpecs };
    }
    if (dropped !== "0") {
      return { ok: false, reason: `the selected legs were deferred to the train, but the plan dropped ${JSON.stringify(dropped)} spec(s) — a deferral needs a plan that dropped nothing; failing closed`, infraRetry: false, failedSpecs };
    }
    reason = "selected specs deferred to the merge train (D-061): the train runs them on its fold; this run lets the PR land only as a train car";
  } else if (selected === "skipped") {
    reason = draft === "true" && called !== "true"
      ? "browser execution deferred until ready for review; use tools/ci/remote-group.mjs for a draft run"
      : "no selected job ran: an empty plan is a pass for paths exempted by the selector";
  } else if (selected === "cancelled" || selected === "failure") {
    if (failedSpecs.length > 0) {
      return {
        ok: false,
        reason: `selected specs ${selected} with junit failures: ${failedSpecs.join(" ")}`,
        infraRetry: false,
        failedSpecs,
      };
    }
    // Clean junit is infra noise, not an assertion red (run 37493213168). But
    // "no failures" read from NO junit is not clean: a shard that started its
    // run step and left no junit with testcases died mid-test (cap kill, crash,
    // a spec that failed to load) and nothing else reports it (15-F2).
    const ev = input.evidence;
    if (!ev || ev.downloadFailed) {
      return {
        ok: false,
        reason: `selected specs ${selected} and the shard junit could not be read (${ev ? "artifact download failed" : "no shard evidence"}) — cannot tell infra noise from a dead test body; re-run the job`,
        infraRetry: false,
        failedSpecs,
      };
    }
    const dead = ev.started.filter((n) => !ev.junit.includes(n));
    if (dead.length > 0) {
      return {
        ok: false,
        reason: `selected specs ${selected}: shard(s) ${dead.join(", ")} reached the run step but left no junit with testcases (killed by the job cap, crashed, or a spec failed to load) — their specs may not have run`,
        infraRetry: false,
        failedSpecs,
      };
    }
    // A sibling's clean JUnit cannot prove a leg that died before its marker
    // ran. Without the complete expected matrix, only success proves completion.
    return { ok: false, reason: `selected specs ${selected} — clean junit does not prove every planned shard ran; re-run the failed job`, infraRetry: false, failedSpecs };
  } else {
    return {
      ok: false,
      reason: `selected specs ${selected}`,
      infraRetry: false,
      failedSpecs,
    };
  }

  if (dropped !== "0") {
    // A DRAFT WARNS (2026-11-03): its plan is the 5-min budget, so a routed spec
    // it cannot afford is expected there; the ready run (10 min) or
    // remote-group.mjs runs it, and only those verdicts red on it.
    if (draft === "true") {
      return {
        ok: true,
        reason,
        warn: !droppedKnown ? `the draft plan's dropped-spec count is unreadable (DROPPED=${JSON.stringify(dropped)}); check the select job's outputs` : `the draft plan (5-min budget) dropped ${dropped} routed spec(s); the ready run's 10-min plan or tools/ci/remote-group.mjs runs them, and those verdicts red on it`,
        infraRetry,
        failedSpecs,
      };
    }
    if (called === "true") {
      return {
        ok: true,
        reason,
        warn: !droppedKnown ? `the train's dropped-spec count is unreadable (DROPPED=${JSON.stringify(dropped)}); the fixed gates and the PRs that carried them are the answer here` : `the train's plan dropped ${dropped} routed spec(s) as unaffordable; the fixed gates and the PRs that carried them are the answer here`,
        infraRetry,
        failedSpecs,
      };
    }
    // A MANUAL DISPATCH HAS NO DROP COUNT (#7505 R2, run 46114816668): ci.yml's `sel` step is skipped on
    // workflow_dispatch, so DROPPED arrives empty with `select` green and no selected leg run. Only that exact shape
    // passes (with a warning); an empty count on pull_request, push, schedule or a Pages call still fails closed.
    if (dropped === "" && String(input.event ?? "") === "workflow_dispatch" && selected === "skipped"
      && String(input.reused ?? "") !== "true") {
      return { ok: true, reason, warn: "a workflow_dispatch run skips the spec selection, so it has no dropped-spec count and ran no selected spec; this verdict proves nothing about the browser specs", infraRetry, failedSpecs };
    }
    if (!droppedKnown) {
      return { ok: false, reason: `the plan's dropped-spec count is unreadable (DROPPED=${JSON.stringify(dropped)}, not a number) — failing closed; check the select job's 'dropped' output`, infraRetry: false, failedSpecs };
    }
    // THE SEPARATE RUN COUNTS (#5480; Bryce 2026-11-11 "Count the separate run"). The verdict job's group-runs step
    // (tools/ci/dropped-group-runs.mjs) accepted only if every dropped spec ran green in a browser-group run on this
    // head and this base, attempt 1, llvmpipe; it names the run(s). Anything else is the red below.
    const runs = String(input.groupRuns ?? "");
    if (String(input.groupAccept ?? "") === "true" && /^\d+(,\d+)*$/.test(runs)) {
      return { ok: true, reason: `${reason}; the plan's ${dropped} dropped spec(s) ran green in browser-group run(s) ${runs.split(",").join(", ")} (same head, same base, attempt 1, llvmpipe)`, infraRetry, failedSpecs };
    }
    const why = String(input.groupWhy ?? "").trim();
    return {
      ok: false,
      reason: `the plan dropped ${dropped} routed spec(s) it could not afford (named in the 'Select specs for this change' log)${why ? `, and no separate run counts: ${why}` : ""}. `
        + "What counts: every dropped spec green in ONE browser-group run per group on this head and this base, first attempt, default GL — "
        + "`node tools/ci/remote-group.mjs <group>` on the pushed branch (it tests the PR's merge ref), BEFORE the ready flip (this job waits at most 7 min for one still running, then reds); "
        + "after a red like this one, run it, then flip the PR to draft and back to ready (a new ready run on the same head; never a re-run of this one). "
        + "A failed, cancelled, re-run or branch-head group run does not count, nor does one on another base than this run's (the deploy tip moved between them: run it again). Or split the change.",
      infraRetry: false,
      failedSpecs,
    };
  }
  return { ok: true, reason, infraRetry, failedSpecs };
}

function gh(args) {
  return ghApiText(args, { maxBuffer: 64 << 20 });
}
const parseJson = (t) => { try { return t == null ? null : JSON.parse(t); } catch { return null; } };
function jobPages(text) {
  if (text == null) return null;
  try {
    const out = [];
    for (const page of text.split(/(?=\{"total_count")/)) if (page.trim()) out.push(...(JSON.parse(page).jobs || []));
    return out;
  } catch { return null; }
}

/** This run attempt's selected jobs with their annotations (GITHUB_TOKEN, actions: read + checks: read); null on any
 *  lookup failure. Only called on a green matrix whose evidence has a gap. */
function liveShardJobs(env = process.env) {
  const repo = env.GITHUB_REPOSITORY, run = env.GITHUB_RUN_ID, attempt = env.GITHUB_RUN_ATTEMPT || "1";
  if (!repo || !/^\d+$/.test(String(run || ""))) return null;
  const jobs = jobPages(gh([`repos/${repo}/actions/runs/${run}/attempts/${attempt}/jobs?per_page=100`, "--paginate"]));
  if (!jobs) return null;
  const out = [];
  for (const j of jobs) {
    if (!String(j?.name || "").includes(SELECTED_JOB)) continue;
    const notes = j.conclusion === "success" ? parseJson(gh([`repos/${repo}/check-runs/${j.id}/annotations?per_page=100`])) : [];
    out.push({ name: j.name, conclusion: j.conclusion, attempt: j.run_attempt ?? null, notes: Array.isArray(notes) ? notes : null });
  }
  return out;
}

function planRowCount(shardsJson) {
  try { const rows = JSON.parse(String(shardsJson ?? "")); return Array.isArray(rows) ? rows.length : null; } catch { return null; }
}

function main(argv = process.argv.slice(2)) {
  const t = argv.indexOf("--tally");
  if (t >= 0) {
    const j = argv.indexOf("--junit-in");
    console.log(tallyLine(argv[t + 1] || "", tallyUnder(j >= 0 ? argv[j + 1] || "" : "artifacts")));
    return;
  }
  let junitRoot = "";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--junit-root") junitRoot = argv[++i] || "";
  }
  let junitIn = "", startedIn = "";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--junit-in") junitIn = argv[++i] || "";
    if (argv[i] === "--started-in") startedIn = argv[++i] || "";
  }
  let failedSpecs = [];
  if (junitRoot && fs.existsSync(junitRoot)) {
    // Spec-attributed failures AND failures that name no spec (a load or setup
    // error has no classname) — both are a red.
    failedSpecs = [...failedSpecsUnder(junitRoot), ...failedSpecsUnder(junitRoot, unattributedFailuresFrom)];
  }
  const ran = ranSpecsUnder(junitIn);
  let evidence = { ...shardEvidence(junitIn, startedIn), downloadFailed: process.env.DOWNLOAD_FAILED === "true",
    planned: plannedSpecs(process.env.SHARDS), ran, collected: ran, executed: executedSpecsUnder(junitIn) };
  // SHARD_TALLIES=1 is set by ci.yml's verdict step only: a local or unit-test run never calls the API.
  if (process.env.SHARD_TALLIES === "1" && process.env.SELECTED === "success" && evidenceGap(evidence)) {
    const jobs = liveShardJobs();
    const r = recoverLostJunit(evidence, jobs, { planRows: planRowCount(process.env.SHARDS), attempt: process.env.GITHUB_RUN_ATTEMPT || "1" });
    console.log(jobs ? `shard tallies: ${jobs.length} selected job(s); recovered ${r.recovered.join(", ") || "none"}${r.zero.length ? `; ran nothing by their own tally: ${r.zero.join(", ")}` : ""}` : "shard tallies: the jobs/annotations lookup failed; nothing recovered");
    evidence = r.evidence;
  }

  const v = selectedGateVerdict({
    select: process.env.SELECT,
    selected: process.env.SELECTED,
    guards: process.env.GUARDS,
    dropped: process.env.DROPPED,
    unrepresented: process.env.UNREPRESENTED,
    called: process.env.CALLED,
    draft: process.env.DRAFT,
    event: process.env.EVENT,
    reused: process.env.REUSED,
    deferred: process.env.DEFERRED,
    reusedRun: process.env.REUSED_RUN,
    groupAccept: process.env.GROUP_ACCEPT,
    groupRuns: process.env.GROUP_RUNS,
    groupWhy: process.env.GROUP_WHY,
    failedSpecs,
    evidence,
  });

  console.log(`select=${process.env.SELECT} selected=${process.env.SELECTED} guards=${process.env.GUARDS} dropped=${process.env.DROPPED ?? "?"} called=${process.env.CALLED} draft=${process.env.DRAFT}`);
  if (v.infraRetry) {
    console.log(`::notice::infra-retry: ${v.reason}`);
  }
  if (v.warn) {
    console.log(`::warning::${v.warn}`);
  }
  if (v.ok) {
    console.log(v.reason);
    process.exit(0);
  }
  console.error(`::error::${v.reason}`);
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
