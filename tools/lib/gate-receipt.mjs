// gate-receipt.mjs — the receipt ready-gate writes and ship-pr reads.
// @doc Gate receipts under artifacts/ready-gate/<pr>.json: ready-gate writes one, ship-pr reads it; no hook does.
// @skill steward
//
// `ready-gate.mjs --pr` proves the PR's state and writes this receipt; `ship-pr.mjs --apply` flips the PR ready only
// when receiptVerdict ties a fresh one to the PR's live head and Plan. No hook asks for one on any other flip: that
// reader left with the 2026-11-03 hook reset (tests/unit/agent-scope-hooks.test.mjs;
// #5245 row 4), and the gate-file hashes only it checked left with #15568. merge-gate writes none: a session never merges.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Receipt kinds a tool may WRITE. Not "merge": a session never merges (land.yml arms, the ruleset merges), so the
 *  hooks' merge door stays shut — `node -e "…writeReceipt(…,'merge',{ok:true})"` was a live bypass of the `hold`
 *  veto (review M2, 2026-10-27). */
export const WRITABLE_KINDS = Object.freeze(["ready"]);
/** A receipt older than this is stale: the tip, CI or the body may have moved. 10 min (was 30, 2026-10-21 defect hunt rows 2+3): the hook has no API, so a MERGE-HOLD added after the gate, or a push after a ready-gate, is only caught by the receipt aging out. */
export const MAX_AGE_MIN = 10;
/** A ready receipt the hook can tie to the PR's LIVE head AND the hash of its Plan section (`planHash`, written by
 *  ready-gate) stays valid while both are unchanged: a push or a Plan edit invalidates it, so the clock is only a
 *  backstop (24 h). One worker's flip was denied at 11 min on an unchanged head (efficiency review 2026-10-30 #6).
 *  Without a live head or Plan hash the receipt cannot be tied to anything, so MAX_AGE_MIN still applies. */
export const BOUND_MAX_AGE_MIN = 24 * 60;
/** A receipt dated further ahead than this is refused (audit 4 redteam-gates G5/G7, redteam-hooks R3: one dated 2099
 *  never aged out). Clock skew between a gate and its hook is seconds. */
export const MAX_FUTURE_S = 60;

export const receiptDir = (root, kind) => path.join(root, "artifacts", `${kind}-gate`);
export const receiptPath = (root, kind, pr) => path.join(receiptDir(root, kind), `${Number(pr)}.json`);

/**
 * The main checkout of `root`'s repository, or null when `root` is the main checkout (or not a git tree).
 * A gate run from a linked worktree (`git worktree add`, EnterWorktree) must also leave its receipt there:
 * the hooks read CLAUDE_PROJECT_DIR, the main checkout (2026-10-19: a ready-gate run in a worktree passed,
 * and the draft→ready hook still refused #3131).
 */
export function mainCheckout(root) {
  const git = (cwd, args) => spawnSync("git", args, { cwd, encoding: "utf8" });
  const list = git(root, ["worktree", "list", "--porcelain", "-z"]);
  if (list.status !== 0) return null;
  const records = list.stdout.split("\0\0").map(record => record.split("\0"));
  const primary = records[0];
  if (primary.includes("bare") || !primary[0].startsWith("worktree ")) return null;
  // A subdirectory inside a checkout is not itself a registered worktree.
  if (!records.slice(1).some(([entry]) => entry === `worktree ${path.resolve(root)}`)) return null;
  const main = primary[0].slice("worktree ".length);
  // With a separate git dir, Git can list the metadata directory as the primary.
  const top = git(main, ["rev-parse", "--show-toplevel"]);
  return top.status === 0 && top.stdout.replace(/\n$/, "") === main ? main : null;
}

/** The gate's entry modules: the SEEDS of its static import closure (gateClosure). */
export const GATE_FILES = Object.freeze(["tools/ci/merge-gate.mjs", "tools/ci/ready-gate.mjs", "tools/lib/gate-receipt.mjs"]);
const GATE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Relative static import / re-export specifiers of one module's source (`import … from "./x.mjs"`, `import "./x.mjs"`,
 *  `export { a } from "../y.mjs"`, `export * from …`). Clause characters only, so a `from "…"` inside a string or a
 *  function body is not an import. Pure. */
export function staticImports(src) {
  const out = [];
  const re = /^[ \t]*(?:import|export)\s*(?:[\w*{}\s,$]+?\s*from\s*)?["'](\.{1,2}\/[^"']+)["']/gm;
  for (let m; (m = re.exec(String(src || ""))); ) out.push(m[1]);
  return out;
}

/** The repo-relative files GATE_FILES statically import under `root`, transitively, seeds included; sorted. A missing
 *  file stays in the list. tests/unit/merge-gate.test.mjs holds it to merge-gate's PROTECTED_CONFIG_PATH (#5467). */
export function gateClosure(root = GATE_ROOT) {
  const seen = new Set();
  const todo = [...GATE_FILES];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    let src = "";
    try { src = fs.readFileSync(path.join(root, f), "utf8"); } catch { continue; }
    for (const spec of staticImports(src)) {
      const rel = path.posix.normalize(path.posix.join(path.posix.dirname(f), spec));
      if (!rel.startsWith("../") && !seen.has(rel)) todo.push(rel);
    }
  }
  return [...seen].sort();
}

/** Write `{ kind, pr, head, ok, at, ... }` under `root` (and the main checkout, from a worktree); returns the path. */
export function writeReceipt(root, kind, data, { main = mainCheckout(root) } = {}) {
  if (kind === "merge") throw new Error("no tool writes a merge receipt: sessions never merge (land.yml arms, the branch ruleset merges)");
  if (!WRITABLE_KINDS.includes(kind)) throw new Error(`unknown receipt kind ${kind}`);
  const pr = Number(data.pr);
  if (!Number.isInteger(pr) || pr < 1) throw new Error(`receipt needs a PR number, got ${data.pr}`);
  const body = JSON.stringify({ kind, ...data, pr, at: data.at || new Date().toISOString() }, null, 2) + "\n";
  const file = receiptPath(root, kind, pr);
  for (const f of main ? [file, receiptPath(main, kind, pr)] : [file]) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, body);
  }
  return file;
}

/** The receipt for `pr`, or null when none is readable. */
export function readReceipt(root, kind, pr) {
  try { return JSON.parse(fs.readFileSync(receiptPath(root, kind, pr), "utf8")); } catch { return null; }
}

const hex = (s) => String(s || "").trim().toLowerCase();

/**
 * Does this ready receipt still hold for the PR? Pure.
 * When the caller knows the PR's current head (`head`), the receipt must be for it (G7: a push after the gate must not
 * ride the old receipt). `at` no more than MAX_FUTURE_S ahead of `now`.
 * @returns {{ ok: boolean, why: string }}
 */
export function receiptVerdict(receipt, { pr, head = "", plan = "", now = Date.now(), maxAgeMin = MAX_AGE_MIN } = {}) {
  const tool = "ready-gate";
  const n = Number(pr);
  if (!Number.isInteger(n) || n < 1) return { ok: false, why: "no PR number in the call" };
  if (!receipt) return { ok: false, why: `no ${tool} receipt for #${n}: run \`node tools/ci/${tool}.mjs --pr ${n}\` (exit 0) first` };
  if (receipt.kind !== "ready" || Number(receipt.pr) !== n) return { ok: false, why: `the receipt is for ${receipt.kind} #${receipt.pr}, not ready #${n}` };
  if (!receipt.ok) return { ok: false, why: `the last ${tool} run on #${n} refused (${receipt.evidence || "see artifacts/" + tool + "/" + n + ".json"}); fix it and re-run the gate` };
  const at = Date.parse(receipt.at || "");
  if (!at) return { ok: false, why: `the ${tool} receipt for #${n} has no timestamp; re-run the gate` };
  if (at - now > MAX_FUTURE_S * 1000) return { ok: false, why: `the ${tool} receipt for #${n} is dated ${Math.round((at - now) / 1000)} s in the future (max ${MAX_FUTURE_S}): a receipt is written by the gate, never by hand; re-run the gate` };
  // The receipt is tied to the live head and Plan (`plan` = planHash of the PR body now): which of head / Plan /
  // age failed is named, in that order.
  if (hex(head) && headPinProblem(head, receipt.head)) return { ok: false, why: `the PR head is ${hex(head).slice(0, 12)}, but ready-gate passed on ${hex(receipt.head).slice(0, 12)}: re-run ready-gate on the current head` };
  const live = hex(plan);
  const bound = hex(head) && live && receipt.planHash;
  if (hex(head) && live) {
    if (!receipt.planHash) return { ok: false, why: `the ready-gate receipt for #${n} records no Plan hash (written by an older gate): re-run ready-gate` };
    if (hex(receipt.planHash) !== live) return { ok: false, why: `the PR's Plan section changed since ready-gate passed on it (Plan ${hex(receipt.planHash).slice(0, 12)} then, ${live.slice(0, 12)} now): re-run ready-gate` };
  }
  const limit = bound ? BOUND_MAX_AGE_MIN : maxAgeMin;
  const ageMin = (now - at) / 60000;
  if (ageMin > limit) return { ok: false, why: `the ${tool} receipt for #${n} is ${Math.round(ageMin)} min old (max ${limit}${bound ? ", the backstop for an unchanged head and Plan" : ""}); re-run the gate on the current head` };
  return { ok: true, why: "" };
}

/** "" when `a` and `b` name the same commit (either a prefix of the other, at least 7 hex), else a reason. Pure. */
export function headPinProblem(a, b) {
  const x = hex(a), y = hex(b);
  if (!/^[0-9a-f]{7,40}$/.test(x) || !/^[0-9a-f]{7,40}$/.test(y)) return "not a 7-40 hex sha";
  return x.startsWith(y) || y.startsWith(x) ? "" : "different commits";
}
