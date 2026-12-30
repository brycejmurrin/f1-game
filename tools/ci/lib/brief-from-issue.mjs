// @doc A launch spec (brief.mjs render's JSON) derived from an issue's GitHub state: the planner's body shape is the brief.
//
// WHY (Bryce, 2026-12-08 23:28Z: "When launching sessions why do we always read specs shouldnt we be generated briefs
// automatically"). The orchestrator read each batch body and re-typed it as a spec (a hand-written mkwave script per
// wave). The planner already writes every fact a spec needs: the title, the member rows with their Done-when, a
// `Files (OWNED):` line, `Skill` names and `Collides:` notes. `specFromIssue` reads those; a body without an OWNED line
// is refused (`NO_OWNED`) so the orchestrator falls back to a hand spec instead of launching a worker with no fence.
// Everything here is pure: brief.mjs `spec` / `launch` fetch the issue and the tip and pass them in.

import { DEPLOY_BRANCH } from "../../lib/repo.mjs";
import { pathsFromOwnedLine } from "../orch-launch.mjs";
import { registrationPaths } from "../owned-registration.mjs";

/** The refusal when the planner shape is missing. */
export const NO_OWNED = "no `Files (OWNED):` (or `OWNED:`) line in the issue body: the planner shape is missing; write the spec by hand (brief.mjs render --spec)";
/** STOP AND TELL ME when the body names no collision or STOP line. */
export const DEFAULT_STOP = "the change needs a PROTECTED_CONFIG_PATH file, or the Done-when cannot be met inside OWNED: send the facts, change nothing";
export const DEFAULT_STOP_AT = "start+150k";
/** Root files a backticked token may name without a slash. */
const ROOT_FILES = /^(?:AGENTS\.md|CLAUDE\.md|index\.html|sw\.js|package\.json|README\.md)$/;
/** A member row: `- [ ] **m2 — title.** text` or `**m1: title.**`. */
const MEMBER_RE = /^\s*[-*] \[[ xX]\] \*\*(m\d+)\b\s*(?:—|-|:)?\s*([\s\S]*?)\*\*\s*(.*)$/;
const OWNED_RE = /^.*?\b(?:Files \(OWNED\)|OWNED):\s*(.*)$/m;
/** The label at the start of a line (after an optional `- ` / `* ` bullet and `**`): preferred over a prose mention
 *  earlier in the body (#10552: "…without a `Files (OWNED):` line…" in a Symptom paragraph won over the real line). */
const LEAD_OWNED_RE = /^[ \t]*(?:[-*+][ \t]+)?\*{0,2}(?:Files \(OWNED\)|OWNED):\*{0,2}[ \t]*(.*)$/m;
/** The OWNED label's match: a line that starts with it, else the first mention anywhere. Pure. */
const ownedMatch = (text) => LEAD_OWNED_RE.exec(text) || OWNED_RE.exec(text);

/** A backticked token as a repo path, else null: a trailing line suffix (colon, digits) is dropped; prose, symbols and bare names → null. Pure. */
export function asPath(tok) {
  const t = String(tok).trim().replace(/:\d[\d,/-]*$/, "");
  if (/\s/.test(t) || /^[a-z]+:\/\//i.test(t) || /[()=<>{}]/.test(t)) return null;
  if (ROOT_FILES.test(t)) return t;
  if (!/^\.?[A-Za-z0-9_][\w.-]*\/[\w./*-]*$/.test(t)) return null;
  return t;
}
/** A text with each line cut at a `Not owned` label (#11418 m1): what follows it on that line names paths the unit
 *  must leave alone, so OWNED never folds them in. A line that starts with the label goes whole. Pure. */
export const withoutNotOwned = (text) => String(text || "").split("\n").map((l) => l.replace(/\bnot[- ]owned\b[\s\S]*$/i, "")).join("\n");
/** The repo paths backticked in a text, once each, in order. Pure. */
export function pathsIn(text) {
  const out = [];
  for (const m of String(text || "").matchAll(/`([^`\n]+)`/g)) {
    const p = asPath(m[1]);
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}
/** Top-level dirs an UNbackticked token may start with: prose like `and/or` never reads as a path. */
const BARE_ROOTS = /^(?:js|tools|tests|docs|css|assets|types|scratch|artifacts|\.claude|\.github|\.agents|\.cursor|\.codex|\.githooks)\//;
/** The repo paths in a text, backticked or bare (#10484: #10463's `Files (OWNED): js/race/last-out.js,
 *  tests/unit/last-out.test.mjs` had no backticks, so only the test the Done-when backticked reached OWNED).
 *  A bare token counts only when it starts at a known top-level dir and ends in an extension or `/`. Pure. */
export function barePathsIn(text) {
  const out = pathsIn(text);
  const plain = String(text || "").replace(/`[^`\n]*`/g, " ");
  for (const tok of plain.split(/[\s,;()]+/)) {
    const t = tok.replace(/^[*"']+|[*"'.:]+$/g, "");
    if (!BARE_ROOTS.test(t) || !/(?:\.[A-Za-z0-9]+|\/)$/.test(t)) continue;
    const p = asPath(t);
    if (p && p !== "tests/" && p !== "tools/" && !out.includes(p)) out.push(p);
  }
  return out;
}
/** The unit test a Done-when asks for when OWNED names none (#10484: #10170, #10171, #10176 each said "a VM unit" /
 *  "a stub-fetch unit" with only `js/…` OWNED, and the worker stopped on the fence): `tests/unit/<stem>.test.mjs`
 *  per owned js/ or tools/ file, else []. Pure. */
export function impliedTests(done, owned) {
  if (!done.some((d) => /\b(?:unit|test)s?\b/i.test(d)) || owned.some((p) => /^tests\//.test(p))) return [];
  return owned.filter((p) => /^(?:js|tools)\/.*\.m?js$/.test(p)).map((p) => `tests/unit/${p.split("/").pop().replace(/\.m?js$/, "")}.test.mjs`);
}
/** The member rows: [{ id, title, text, row }] in body order. Pure. */
export function members(body) {
  const out = [];
  for (const line of String(body || "").split("\n")) {
    const m = MEMBER_RE.exec(line);
    if (m) out.push({ id: m[1], title: m[2].replace(/[.:]\s*$/, "").trim(), text: m[3].trim(), row: line.trim() });
  }
  return out;
}
/** A member's row plus the deeper-indented lines under it (its Done-when may sit there). Pure. */
export function memberBlock(body, row) {
  const lines = String(body || "").split("\n"), at = lines.findIndex((l) => l.trim() === row.row);
  if (at < 0) return row.row;
  const indent = /^\s*/.exec(lines[at])[0].length;
  let end = at + 1;
  while (end < lines.length && lines[end].trim() && /^\s*/.exec(lines[end])[0].length > indent) end++;
  return lines.slice(at, end).join("\n");
}
/** A text up to its first sentence end (`. ` before a capital, outside backticks), else the whole text: prose after the
 *  list is not the list (#10984: "…`mcp-stdio-host.test.mjs`. No `tests/` or `tools/` file reads…" added two bare dirs). Pure. */
function firstSentence(text) {
  const masked = String(text).replace(/`[^`\n]*`/g, (s) => "x".repeat(s.length));
  const end = /\.\s+(?=\**[A-Z`])/.exec(masked);
  return end ? text.slice(0, end.index) : text;
}
/** The OWNED line's text, cut before a `Collides:` clause; null when the body has none. Pure. */
export function ownedLine(body) {
  const text = String(body || "");
  const m = ownedMatch(text);
  if (!m) return null;
  const inline = firstSentence(m[1].split(/\bCollides:/)[0]).trim();
  if (inline.replace(/\*/g, "").trim()) return inline;
  // A heading (`**Files (OWNED):**`) over a bullet list: the bullets up to the first non-bullet line.
  const after = text.slice(m.index + m[0].length).split("\n").slice(1);
  const bullets = [];
  for (const l of after) {
    if (/^\s*[-*+] /.test(l)) bullets.push(l.replace(/^\s*[-*+] /, "").trim());
    else if (l.trim() || bullets.length) break;
  }
  return bullets.join("; ");
}
/** The `Collides:` clause of a text ("none…" reads as none), else null. Pure. */
export function collides(text) {
  const m = /\*{0,2}Collides:\*{0,2}\s*([^\n]*?)(?=\s*\*\*|$)/m.exec(String(text || ""));
  if (!m) return null;
  const c = m[1].trim();
  return !c || /^none\b/i.test(c) ? null : c;
}
/** The text of `STOP` lines (`STOP AND TELL ME: …`, `STOP: …`), joined. Pure. */
export function stopLines(body) {
  return [...String(body || "").matchAll(/^\s*\**STOP(?: AND TELL(?: ME)?)?:\**\s*(.+)$/gm)].map((m) => m[1].trim()).join("; ") || null;
}
/** Skill names from the body's `Skill` / `Skills` sentences, kept only when a skill of that name exists. Pure. */
export function skillsIn(body, known = []) {
  const set = new Set(known), out = [];
  for (const m of String(body || "").matchAll(/\bSkills?\b:?\s+([^\n]*?)(?:\.(?:\s|$)|$)/gm)) {
    for (const k of m[1].matchAll(/`([a-z0-9][a-z0-9:-]*)`/g)) if ((!known.length || set.has(k[1])) && !out.includes(k[1])) out.push(k[1]);
  }
  return out;
}
/** The `**Done when:** …` clauses of a text. Pure. */
export function doneWhen(text) {
  return [...String(text || "").matchAll(/\*\*Done when:?\*\*:?\s*([^\n]*)/g)].map((m) => m[1].trim());
}
// ── #15301: every repo path the Done-when names is owned or marked read-only ──────────────────────────────────────
// WHY. #15269's Done-when had the worker check `js/ui/hud-minimap.js`, its OWNED line left the file out, and the bug
// there became a second issue, worker and PR (#15281).
/** A Done-when label: a heading, the start of a line (bullet, checkbox, bold), or a bold one inside a member row. */
const DONE_LABEL_RE = /^[ \t]*(?:#{1,6}[ \t]+|(?:[-*+][ \t]+)?(?:\[[ xX]\][ \t]+)?)\*{0,2}Done[- ]when\b|\*\*Done[- ]when\b/i;
/** What ends a Done-when text: the next bold label, or an OWNED / Files / Collides / Skill / STOP label. */
const NEXT_LABEL_RE = /\*\*[A-Z][^*\n]{0,40}(?:[:.]\*\*|\*\*:)|\b(?:Files(?: \(OWNED\))?|OWNED|Collides|Skills?|STOP(?: AND TELL ME)?):/;
const indentOf = (l) => /^[ \t]*/.exec(l)[0].length;
/** Every Done-when text of a body or member row, in any label form (`## Done when`, `**Done when**` over bullets,
 *  `- Done when: …`, `**Done when:** …` inside a row), one string per label with its lines kept. `doneWhen` stays the
 *  one-line reader the task text uses. Pure. */
export function doneWhenTexts(text) {
  const lines = String(text || "").split("\n"), out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = DONE_LABEL_RE.exec(lines[i]);
    if (!m) continue;
    const heading = /^\s*#/.test(lines[i]), bullet = /^\s*[-*+] /.test(lines[i]), indent = indentOf(lines[i]);
    const got = [];
    /** Keeps a line's text; false when a label on it ends the block. */
    const take = (l) => { const e = NEXT_LABEL_RE.exec(l); got.push(e ? l.slice(0, e.index) : l); return !e; };
    let open = take(lines[i].slice(m.index + m[0].length).replace(/^[^*:.\n]{0,30}[*:.]+/, ""));
    for (let blank = false; open && i + 1 < lines.length; i++) {
      const l = lines[i + 1];
      if (/^\s*#{1,6} /.test(l) || DONE_LABEL_RE.test(l)) break;
      if (!l.trim()) { blank = true; continue; }
      const item = /^\s*(?:[-*+]|\d+[.)]) /.test(l);
      if (bullet && indentOf(l) <= indent && (item || blank)) break;
      if (!heading && !bullet && blank && !item) break;
      blank = false;
      open = take(l);
    }
    out.push(got.join("\n").trim());
  }
  return out;
}
/** A command's own script path (`node tools/…`, `python3 tools/…`): the check runs it, nobody edits it. */
const COMMAND_RE = /\b(?:node|python3?|bash|sh|npx)[ \t]+(?:-\S+[ \t]+)*`?[\w./-]+/g;
/** What a test covers ("a test covers `<file>`"): the test's subject, read by it and not edited (#15266, #15227: both
 *  shipped without touching the file named so). Up to the clause's end. */
const TEST_SUBJECT_RE = /(\btests?\b(?:\.[a-z]|[^.;\n])*?\bcovers?\b)(?:\.\w|[^.;\n])*/gi;
/** The words that mark a named path as one the unit reads and leaves alone. */
const READ_ONLY_RE = /\bread[- ]only\b|\bnot[- ]owned\b|\b(?:is|are) left out\b/i;
/** A path a unit could own: under a known top-level dir (never the bare dir: "any js/ file") or a root file, and not
 *  regenerable output. */
const isOwnable = (p) => ROOT_FILES.test(p) || (BARE_ROOTS.test(p) && !/^(?:scratch|artifacts)\/|^[^/]+\/$/.test(p));
/** The repo paths a text marks read-only: those in a sentence or `;` clause that carries the mark. Pure. */
export function readOnlyPaths(text) {
  return [...new Set(String(text || "").split(/\n|;\s|\.\s+(?=[A-Z`*])/).filter((c) => READ_ONLY_RE.test(c)).flatMap(barePathsIn))];
}
/** True when an OWNED entry (a file, a `dir/`, or a `*` glob) covers the path. Pure. */
export function ownsPath(owned, p) {
  return owned.some((o) => {
    if (o === p || (o.endsWith("/") && p.startsWith(o))) return true;
    if (!o.includes("*")) return false;
    return new RegExp(`^${o.replace(/[.+^$()|[\]\\]/g, "\\$&").replace(/\*+/g, (s) => (s.length > 1 ? ".*" : "[^/]*"))}$`).test(p);
  });
}
/** The repo paths the Done-when texts name that are neither owned nor marked read-only in `body`. A path cited outside
 *  the Done-when is evidence and never counts. Pure. */
export function doneWhenGaps(done, owned, body = "") {
  const named = [...new Set(done.flatMap((d) => barePathsIn(d.replace(COMMAND_RE, " ").replace(TEST_SUBJECT_RE, "$1"))))].filter(isOwnable);
  const gaps = named.filter((p) => !ownsPath(owned, p));
  if (!gaps.length) return gaps;
  const marked = readOnlyPaths(body);
  return gaps.filter((p) => !ownsPath(marked, p));
}
/** The first paragraph under `## Merge order`, else null. Pure. */
export function mergeOrder(body) {
  const m = /^##\s+Merge order\s*\n+([^\n]+)/m.exec(String(body || ""));
  return m ? m[1].split(/\s*\bFiles(?: \(OWNED\))?:/)[0].trim() || null : null;
}
/** Labels that fail the launch rule (skill `dispatcher`): a note, never a refusal (a batch member may launch beside a claimed sibling). */
export const HOLD_LABELS = Object.freeze(["claimed", "blocked", "needs-decision", "epic", "batched"]);
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The launch spec for `ISSUE <n>`, or a refusal.
 * @param {{ number:number, title:string, body:string, state?:string, labels?:(string|{name:string})[], pull_request?:object }} issue
 * @param {{ member?:string, ask?:string, askAt?:string, tip?:{state:string,sha?:string,note?:string}, state?:string, skills?:string[], stopAt?:string }} opts
 *   `skills`: the known skill names (skill dirs) the body's names are checked against.
 * @returns {{ spec: object, notes: string[] } | { error: string, code: number }}
 */
export function specFromIssue(issue, { member, ask, askAt, tip, state, skills = [], stopAt = DEFAULT_STOP_AT, registration = registrationPaths } = {}) {
  if (!issue || !Number.isInteger(issue.number)) return { error: "no issue", code: 3 };
  const n = issue.number;
  if (issue.pull_request) return { error: `#${n} is a pull request: launch it as CONTINUE PR`, code: 1 };
  if (issue.state && issue.state !== "open") return { error: `#${n} is ${issue.state}`, code: 1 };
  const body = String(issue.body || "");
  const owned = ownedLine(body);
  if (owned == null) return { error: `#${n}: ${NO_OWNED}`, code: 1 };
  const rows = members(body), notes = [];
  let row = null;
  if (member) {
    row = rows.find((r) => r.id === member);
    if (!row) return { error: `#${n} has no member ${member} (members: ${rows.map((r) => r.id).join(", ") || "none"})`, code: 1 };
  }
  const title = String(issue.title || "").trim();
  // OWNED: the member's own `Files:` list when it names one, else the body's OWNED line; plus the tests the unit names.
  const memberFiles = row && /\bFiles:/.test(row.text) ? pathsIn(row.text.split(/\bFiles:/)[1]) : [];
  // OWNED prose that points back ("the 5 sites named above") folds in the paths cited before it (#9584 field row 5).
  const above = !memberFiles.length && /\b(?:named|cited|listed) above\b/i.test(owned.replace(/\btests (?:named|cited|listed) above\b/gi, ""))
    ? pathsIn(withoutNotOwned(row ? row.row : body.slice(0, ownedMatch(body).index))).filter((p) => !/^tests\//.test(p)) : [];
  const base = memberFiles.length ? memberFiles : [...new Set([...pathsFromOwnedLine(withoutNotOwned(owned)), ...above])];
  // A `Not owned: \`tests/…\`` line names tests the unit must leave alone (#11418 m1): never fold them into OWNED.
  const tests = barePathsIn(withoutNotOwned(row ? row.row : body)).filter((p) => /^tests\//.test(p) && p !== "tests/");
  const done = doneWhen(row ? row.row : body);
  const implied = impliedTests(done, [...base, ...tests]);
  const ownedPaths = [...new Set([...base, ...tests, ...implied])];
  if (!ownedPaths.length) return { error: `#${n}: the OWNED line names no backticked path ("${clip(owned, 80)}"): write the spec by hand`, code: 1 };
  // #15301: a Done-when path outside OWNED stops the worker or splits off a second PR. A registration file prep adds for a
  // new owned file (`+REG`) is covered; the git read behind it runs only when a gap is left.
  const gaps = doneWhenGaps(doneWhenTexts(row ? memberBlock(body, row) : body), ownedPaths, body);
  const reg = gaps.length ? registration(ownedPaths) : null;
  const unowned = reg ? gaps.filter((p) => !ownsPath([...reg.add, ...reg.protected].map((a) => a.path), p)) : [];
  if (unowned.length) return { error: `#${n}: the Done-when names ${unowned.join(", ")}, which OWNED leaves out: add it to the issue's \`Files (OWNED):\` line, or mark it there as read-only ("Read-only: \`${unowned[0]}\`")`, code: 1 };
  const labelsEarly = (issue.labels || []).map((l) => (typeof l === "string" ? l : l.name));
  const held = labelsEarly.filter((l) => HOLD_LABELS.includes(l));
  if (held.length) notes.push(`#${n} carries ${held.join(", ")}: check the launch rule (\`brief.mjs dup --issue ${n}\`, its claim comments) before launching`);
  if (above.length) notes.push(`OWNED-INCOMPLETE: the OWNED line points at paths "above"; folded ${above.length} cited path(s) in: check them and narrow to the blocks it names`);
  if (memberFiles.length) notes.push(`OWNED from ${member}'s Files: list, not the body's OWNED line`);
  if (implied.length) notes.push(`OWNED-TEST-IMPLIED: the Done-when asks for a unit test and OWNED names no tests/ file; added ${implied.join(", ")}: check the name`);
  const task = row
    ? `${member} of batch #${n} (${clip(title, 90)}): ${row.title}. ${row.text}`
    : `${title}${done.length ? `. Done when: ${done.join(" | ")}` : ""}${rows.length ? ` (members ${rows.map((r) => r.id).join(", ")}; the body's Merge order rules)` : ""}`;
  const order = mergeOrder(body);
  const scope = row
    ? `one PR: member ${member} of #${n} only; it writes \`Refs #${n}\`, the batch's last member writes \`Closes #${n}\`${order ? ` (Merge order: ${clip(order, 160)})` : ""}`
    : order ? `per the body's Merge order: ${clip(order, 200)}` : `one PR; \`Closes #${n}\``;
  // A member launch reads its own row's Collides and the body's outside the rows; a whole-issue launch reads every one.
  const outside = body.split("\n").filter((l) => !rows.some((r) => r.row === l.trim())).join("\n");
  const stop = [stopLines(body), ...(row ? [collides(row.row), collides(outside)] : [...rows.map((r) => collides(r.row)), collides(outside)])].filter(Boolean);
  const labels = labelsEarly;
  const remaining = /^\*\*remaining:\*\*\s*([^\n]*)/m.exec(body)?.[1]?.trim();
  const spec = {
    kind: "ISSUE", number: n, role: "worker",
    ...(ask ? { ask, ...(askAt ? { askAt } : {}) } : {}),
    skills: skillsIn(body, skills),
    task,
    evidence: `issue #${n} body${row ? ` row ${member}` : ""} (the issue is the record; re-check its line numbers on the tip)`,
    state: [state, labels.length ? `labels ${labels.join(",")}` : "", remaining ? `remaining: ${clip(remaining, 120)}` : ""].filter(Boolean).join("; "),
    stopAndTell: [...new Set(stop)].map((s) => clip(s, 240)).join("; ") || DEFAULT_STOP,
    scope, owned: ownedPaths, stopAt,
    tip: tip || { state: "paused", note: "tip unread when the spec was made: read it (node tools/ci/deploy.mjs --train) before the first push" },
    env: "worker",
  };
  if (!spec.state) delete spec.state;
  return { spec, notes };
}

/** The create_session title for a launch. Pure. */
export const launchTitle = (n, title, member) => clip(`ISSUE ${n}${member ? ` ${member}` : ""}: ${String(title || "").trim()}`, 120);

// ── #10219 m1/m3: a planner TASK spec from a hunt staging issue ────────────────────────────────────────────────────
// WHY. The 07:51Z planner wave (#10135, #10137, #10139) had three hand-written specs: `spec --issue` refused a staging
// issue (no OWNED line: a planner owns nothing), and readOnly, the slug and the intake cap were typed by hand each time.
// The same wave stopped 4 of 9 batch workers at launch because a tests/ reader of a changed name was not in OWNED, so
// the template carries TEST_READERS_RULE (also in skill `steward` references/labels.md §Hunt and survey output).

/** The labels a planner's input carries: a hunt staging issue (skill `steward` references/labels.md §Hunt and survey output). */
export const PLANNER_LABELS = Object.freeze(["tracking", "source:hunt"]);
/** D-059: no new hunt, survey or plan session while this many `batch` issues are open. */
export const INTAKE_PAUSE_AT = 30;
/** The planner's default intake cap (new batches it may file) and the rank it fills them in. */
export const PLANNER_CAP = 5;
export const PLANNER_RANK = "bugs > perf > dead code";
/** The OWNED rule every batch a planner or hunter files carries (#10219 m3; 4 of 9 workers stopped on it, 07:51Z wave). */
export const TEST_READERS_RULE = "a batch's `Files (OWNED):` line includes every `tests/` file that reads a name the batch changes or removes (`grep -rlw <name> tests/`), and every `tools/` file that reads a name kept public (e.g. `tools/check/physics-oracle.mjs` reads InputGhost, #10150)";

/** #10219 m1: the live count of open `batch` issues (pull requests left out), the D-059 intake input; null when unread.
 *  `api` is the caller's github-api `api` (brief.mjs at launch, gh-post.mjs at filing: #15015 m1); nothing here imports one. */
export function openBatchCount({ api, maxPages = 5 } = {}) {
  let count = 0;
  for (let page = 1; page <= maxPages; page++) {
    const r = api(`issues?labels=batch&state=open&per_page=100&page=${page}`);
    if (r?.error || !Array.isArray(r?.json)) return null;
    count += r.json.filter((i) => !i.pull_request).length;
    if (r.json.length < 100) return count;
  }
  return null;
}

/** The open-`batch` count as ONE search call, `is:issue` kept: search/issues answers 422 without `is:issue` or
 *  `is:pr` (#11896 P1: 6 of 13 hand-rolled searches failed on it). */
export const OPEN_BATCH_SEARCH = "gh api -X GET search/issues -f q='repo:brycejmurrin/f1-game is:issue is:open label:batch' --jq .total_count";
/** The owner and duplicate check a planner or hunter runs before filing a row (#11896 P1): the literal `dup` call for
 *  a known issue, and a free-search line that carries `is:issue`. */
export const DUP_SEARCH_RULE = "before filing a row, check it has no owner: `node tools/ci/brief.mjs dup --issue <n>` for an issue you found (an open PR or live session on it); free search: `gh api -X GET search/issues -f q='repo:brycejmurrin/f1-game is:issue is:open \"<file>\"'` (keep `is:issue`, or `is:pr` for pulls: without one search/issues answers 422); an owned row is ledgered to that owner, never filed twice";
/** The planner's re-verify rule (#11896 T4: planners re-checked 7 of 7 hunters' rows minutes after the hunt, about $7):
 *  only a row whose file changed since the hunter's base sha is re-verified. */
export const REVERIFY_RULE = `Re-verify only the unticked rows whose file changed since the hunter's base sha (the staging issue's head or tip sha): \`git diff --name-only <base sha>..origin/${DEPLOY_BRANCH}\`; a row whose file is not in that list keeps the hunter's verdict, and a staging issue that names no base sha has every row re-verified. Re-verify with agent \`finding-verifier\` on the current deploy tip; a row that is STALE or REFUTED is dropped with its reason.`;

/** The intake cap (#11896 T3): 0 at INTAKE_PAUSE_AT or more open batches unless Bryce's admitOverride stands; else the
 *  room left under the pause divided by the `wave` of planners launched together (floored, so the wave's caps sum to
 *  at most the room), never over PLANNER_CAP. 8 planners at 28 open each read cap 5 and took open batches to 40.
 *  At 0 the planner still runs: it re-verifies and parks ready-to-file drafts in the staging issue (the 07:51Z wave). Pure. */
export function intakeCap(openBatches, admitOverride = null, wave = 1) {
  const o = admitOverride && String(admitOverride.words || "").trim() && String(admitOverride.at || "").trim();
  if (o) return PLANNER_CAP;
  const room = Math.max(0, INTAKE_PAUSE_AT - Number(openBatches));
  const k = Number.isInteger(wave) && wave > 0 ? wave : 1;
  return Math.min(PLANNER_CAP, Math.floor(room / k));
}

/** The live intake stamp `brief.mjs render` appends to every intake TASK (#15019 R6): the open `batch` count the gate
 *  read, its UTC minute and, unless the task already carries the command (`reread: false`), the re-read line. Pure. */
export function intakeStamp(openBatches, atMs, { reread = true } = {}) {
  const at = `${new Date(atMs).toISOString().slice(0, 16)}Z`;
  return `INTAKE: ${openBatches} open \`batch\` issue(s) at ${at} (D-059 pauses intake at ${INTAKE_PAUSE_AT}).${reread ? ` BEFORE FILING: re-read the count (\`${OPEN_BATCH_SEARCH}\`); it moves while you work.` : ""}`;
}

/** The ONE planner task text (the 07:51Z wording). Pure. */
export function plannerTask({ number, title = "", cap = PLANNER_CAP, openBatches = null, wave = 1, override = false }) {
  return [
    `Plan hunt staging issue #${number}${title ? ` (${clip(String(title).trim(), 90)})` : ""} into ready-grade batches.`,
    `1. ${REVERIFY_RULE}`,
    `2. Owner check: ${DUP_SEARCH_RULE}.`,
    `3. ${cap ? `File at most ${cap} new` : "Intake cap 0: file no new"} \`batch\` issue(s)${openBatches == null ? "" : ` (${openBatches} open now${wave > 1 ? `, your share of a wave of ${wave} planners` : ""}; D-059 pauses intake at ${INTAKE_PAUSE_AT})`}${cap && !override ? `; before EACH filing re-read the open count (\`${OPEN_BATCH_SEARCH}\`) and stop filing at ${INTAKE_PAUSE_AT}: other planners file too` : ""}, ranked ${PLANNER_RANK}: each of at most 3 members in one area or the same files, ready-grade (labels \`batch\`, \`ready\`, its \`area:*\` and \`source:hunt\`; per member a file:line, Fix and Done when; a \`Files (OWNED):\` line and a \`## Merge order\`), filed with \`gh-post.mjs --new-issue\`. Rows over the cap stay parked in #${number} as ready-to-file drafts (one comment: each draft's title, labels and body), and #${number} stays open until they are filed.`,
    `4. OWNED rule: ${TEST_READERS_RULE}.`,
    `5. Close #${number} once every row is handed off; the closing comment is the row ledger (row → batch issue or PR, parked, or "dropped: reason").`,
  ].join(" ");
}

/** The slug for a planner on issue `n`: `plan-<area>-<n>` from the first `area:*` label (`plan-<n>` with none). Pure. */
export function plannerSlug(n, labels = []) {
  const area = labels.find((l) => /^area:/.test(l));
  const a = area ? area.slice(5).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") : "";
  return a ? `plan-${a}-${n}` : `plan-${n}`;
}

/**
 * The planner TASK spec for a hunt staging issue, or a refusal (#10219 m1).
 * @param {{ number:number, title:string, state?:string, labels?:(string|{name:string})[], pull_request?:object }} issue
 * @param {{ openBatches:number|null, admitOverride?:{words:string,at:string}, ask?:string, askAt?:string, tip?:object, stopAt?:string }} opts
 *   `openBatches`: the live count of open `batch` issues; null when unread (refused: the cap cannot be judged).
 * @returns {{ spec: object, notes: string[] } | { error: string, code: number }}
 */
export function plannerSpecFromIssue(issue, { openBatches = null, wave = 1, admitOverride, ask, askAt, tip, stopAt = DEFAULT_STOP_AT } = {}) {
  if (!issue || !Number.isInteger(issue.number)) return { error: "no issue", code: 3 };
  const n = issue.number;
  if (issue.pull_request) return { error: `#${n} is a pull request, not a hunt staging issue`, code: 1 };
  if (issue.state && issue.state !== "open") return { error: `#${n} is ${issue.state}: a planner reads an open staging issue`, code: 1 };
  const labels = (issue.labels || []).map((l) => (typeof l === "string" ? l : l.name));
  const missing = PLANNER_LABELS.filter((l) => !labels.includes(l));
  if (missing.length) return { error: `#${n} is not a hunt staging issue: it lacks ${missing.map((l) => `\`${l}\``).join(" and ")} (a planner reads an open \`tracking\` + \`source:hunt\` issue; a batch launches with \`spec --issue\`)`, code: 1 };
  if (!Number.isInteger(openBatches)) return { error: "open `batch` count unread: the intake cap (D-059) cannot be judged; retry", code: 3 };
  const cap = intakeCap(openBatches, admitOverride, wave);
  const notes = [];
  const override = !!(admitOverride && String(admitOverride.words || "").trim() && String(admitOverride.at || "").trim());
  if (!cap && openBatches < INTAKE_PAUSE_AT) notes.push(`intake cap 0: ${openBatches} open \`batch\` issues leave room for ${INTAKE_PAUSE_AT - openBatches} under the D-059 pause, under 1 each across a wave of ${wave}: the planner re-verifies and parks drafts, files none (launch at most ${INTAKE_PAUSE_AT - openBatches} planner(s) in this wave)`);
  else if (!cap) notes.push(`intake cap 0: ${openBatches} open \`batch\` issues (D-059 pauses intake at ${INTAKE_PAUSE_AT}); the planner re-verifies and parks drafts, files none (lift: --admit-override "<Bryce's words>" --admit-override-at <time>)`);
  else if (openBatches >= INTAKE_PAUSE_AT) notes.push(`D-059 intake pause lifted by Bryce's admitOverride (${admitOverride.at}): cap ${cap}`);
  const slug = plannerSlug(n, labels);
  if (slug === `plan-${n}`) notes.push(`#${n} has no \`area:*\` label: slug ${slug}`);
  const spec = {
    kind: "TASK", slug, number: n, role: "planner", readOnly: true, owned: [],
    ...(ask ? { ask, ...(askAt ? { askAt } : {}) } : {}),
    skills: [],
    task: plannerTask({ number: n, title: issue.title, cap, openBatches, wave, override }),
    evidence: `staging issue #${n} body (its rows; re-verify each on the tip before filing)`,
    state: [`labels ${labels.join(",")}`, `${openBatches} open batch issue(s)`, `intake cap ${cap}${wave > 1 ? ` (wave of ${wave})` : ""}`].join("; "),
    stopAndTell: "a row needs Bryce (goes to the rolling \"Bryce decisions\" issue) or a device check (the rolling \"Device checks\" issue): file it there, never as a batch; a staging row you cannot re-verify: park it with the reason",
    scope: `read-only: no branch, no PR; GitHub writes are the new batch issues (gh-post --new-issue), comments on #${n} and its close`,
    stopAt, intakeCap: cap,
    report: ["blocked", "refused (facts only)", "a decision is needed", `#${n}'s rows are all handed off or parked (the ledger comment's link)`, "handing off"],
    ...(admitOverride ? { admitOverride } : {}),
    tip: tip || { state: "paused", note: "tip unread when the spec was made: re-verify rows on the live tip (node tools/ci/deploy.mjs --train)" },
    env: "planner",
  };
  return { spec, notes };
}
