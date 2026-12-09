// @doc A launch spec (brief.mjs render's JSON) derived from an issue's GitHub state: the planner's body shape is the brief.
//
// WHY (Bryce, 2026-12-08 23:28Z: "When launching sessions why do we always read specs shouldnt we be generated briefs
// automatically"). The orchestrator read each batch body and re-typed it as a spec (a hand-written mkwave script per
// wave). The planner already writes every fact a spec needs: the title, the member rows with their Done-when, a
// `Files (OWNED):` line, `Skill` names and `Collides:` notes. `specFromIssue` reads those; a body without an OWNED line
// is refused (`NO_OWNED`) so the orchestrator falls back to a hand spec instead of launching a worker with no fence.
// Everything here is pure: brief.mjs `spec` / `launch` fetch the issue and the tip and pass them in.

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

/** A backticked token as a repo path, else null: a trailing line suffix (colon, digits) is dropped; prose, symbols and bare names → null. Pure. */
export function asPath(tok) {
  const t = String(tok).trim().replace(/:\d[\d,/-]*$/, "");
  if (/\s/.test(t) || /^[a-z]+:\/\//i.test(t) || /[()=<>{}]/.test(t)) return null;
  if (ROOT_FILES.test(t)) return t;
  if (!/^\.?[A-Za-z0-9_][\w.-]*\/[\w./*-]*$/.test(t)) return null;
  return t;
}
/** The repo paths backticked in a text, once each, in order. Pure. */
export function pathsIn(text) {
  const out = [];
  for (const m of String(text || "").matchAll(/`([^`\n]+)`/g)) {
    const p = asPath(m[1]);
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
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
/** The OWNED line's text, cut before a `Collides:` clause; null when the body has none. Pure. */
export function ownedLine(body) {
  const text = String(body || "");
  const m = OWNED_RE.exec(text);
  if (!m) return null;
  const inline = m[1].split(/\bCollides:/)[0].trim();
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
export function specFromIssue(issue, { member, ask, askAt, tip, state, skills = [], stopAt = DEFAULT_STOP_AT } = {}) {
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
    ? pathsIn(row ? row.row : body.slice(0, OWNED_RE.exec(body).index)).filter((p) => !/^tests\//.test(p)) : [];
  const base = memberFiles.length ? memberFiles : [...new Set([...pathsIn(owned), ...above])];
  const tests = pathsIn(row ? row.row : body).filter((p) => /^tests\//.test(p));
  const ownedPaths = [...new Set([...base, ...tests])];
  if (!ownedPaths.length) return { error: `#${n}: the OWNED line names no backticked path ("${clip(owned, 80)}"): write the spec by hand`, code: 1 };
  const labelsEarly = (issue.labels || []).map((l) => (typeof l === "string" ? l : l.name));
  const held = labelsEarly.filter((l) => HOLD_LABELS.includes(l));
  if (held.length) notes.push(`#${n} carries ${held.join(", ")}: check the launch rule (\`brief.mjs dup --issue ${n}\`, its claim comments) before launching`);
  if (above.length) notes.push(`OWNED-INCOMPLETE: the OWNED line points at paths "above"; folded ${above.length} cited path(s) in: check them and narrow to the blocks it names`);
  if (memberFiles.length) notes.push(`OWNED from ${member}'s Files: list, not the body's OWNED line`);
  const done = doneWhen(row ? row.row : body);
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
