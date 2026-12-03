// @ts-check
/**
 * @doc The tooling A `apex-guards` record: the job that writes it, the line, its one parser and a stdin CLI for shell readers.
 *
 * #7408 row 2: one writer (tools/ci/reuse-draft-fast.sh --record) and four readers that each carried their own
 * regex. Adding `tree=` (#6557 P1) took four hand edits. The readers keep their own RULES (reuse-draft-fast.sh
 * matches the job name exactly; reuse-draft-selected.mjs and pages-reuse-verdict.sh strip a called workflow's
 * `ci / ` prefix; pages-reuse-verdict.sh takes `mode=full` only), but read the record through this file.
 * merge-gate.mjs and ready-gate.mjs (PROTECTED) still carry their own copy until Bryce's tap moves them (#8021).
 *
 * CLI (stdin JSON, prints nothing when there is no match; always exits 0 so a shell caller fails safe to "no reuse"):
 *   node tools/ci/lib/guards-record.mjs record          annotations JSON → `<mode> <base> <tree>`
 *   node tools/ci/lib/guards-record.mjs job [--strip]   jobs JSON ({jobs:[…]} or […]) → the id of the ONE tooling A
 *                                                       job, when it concluded success
 */
import { isMain } from "../../lib/is-main.mjs";
import { exitIfHelp } from "../../lib/cli-args.mjs";

/** The job whose annotations carry the record. */
export const GUARDS_A_JOB = "Structural guards (tooling A)";
/** The annotation title of the record. */
export const GUARDS_TITLE = "apex-guards";
/** The record's modes: the whole guards floor, a changed-files plan, or not known. */
export const GUARDS_MODES = Object.freeze(["full", "changed", "unknown"]);

/** The one record line (tools/ci/reuse-draft-fast.sh --record prints the same shape). */
export const guardsRecordLine = ({ mode, base, tree }) =>
  `mode=${GUARDS_MODES.includes(mode) ? mode : "unknown"} base=${base || "none"} tree=${tree || "none"}`;

/** `{ mode, base, tree }` from a record message, or null. A record from before 2026-11-25 has no `tree=` and reads
 *  as tree "none"; anything malformed is no record. */
export function parseGuardsRecord(message) {
  const m = /^mode=(full|changed|unknown) base=([0-9a-f]{40}|none)(?: tree=([0-9a-f]{40}|none))?$/.exec(String(message || "").trim());
  return m ? { mode: m[1], base: m[2], tree: m[3] || "none" } : null;
}

/** The parsed record among a check run's annotations (the first titled `apex-guards`), or null. */
export function findGuardsRecord(annotations) {
  const row = (Array.isArray(annotations) ? annotations : []).find((a) => a && a.title === GUARDS_TITLE);
  return row ? parseGuardsRecord(row.message) : null;
}

/** A called workflow's job names carry a `ci / ` prefix. */
export const stripCaller = (name) => String(name || "").replace(/^ci \/ /, "");

/** The one tooling A job when exactly one exists and it concluded success, else null.
 *  @param {any[]} jobs @param {{ strip?: boolean }} [opts] strip: match `ci / ` prefixed names too */
export function guardsAJob(jobs, { strip = false } = {}) {
  const named = (Array.isArray(jobs) ? jobs : []).filter((j) => (strip ? stripCaller(j?.name) : j?.name) === GUARDS_A_JOB);
  return named.length === 1 && named[0].conclusion === "success" ? named[0] : null;
}

/** @param {string[]} argv @param {string} input stdin text @returns {string} what the CLI prints */
export function cli(argv, input) {
  let data = null;
  try { data = JSON.parse(input); } catch { return ""; }
  if (argv[0] === "record") {
    const r = findGuardsRecord(data);
    return r ? `${r.mode} ${r.base} ${r.tree}` : "";
  }
  if (argv[0] === "job") {
    const j = guardsAJob(Array.isArray(data) ? data : data?.jobs, { strip: argv.includes("--strip") });
    return j && j.id ? String(j.id) : "";
  }
  return "";
}

if (isMain(import.meta.url)) {
  exitIfHelp(process.argv.slice(2), "usage: node tools/ci/lib/guards-record.mjs record|job [--strip]   (stdin JSON; prints the match or nothing, exit 0)");
  let input = "";
  process.stdin.setEncoding("utf8").on("data", (d) => { input += d; }).on("end", () => process.stdout.write(cli(process.argv.slice(2), input)));
}
