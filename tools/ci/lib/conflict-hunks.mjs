// conflict-hunks.mjs — the mechanical conflict cures sync-pr applies to hand-written files (retro #13082 C-R10).
// @doc Pure diff3 conflict-hunk cures for sync-pr: generated blocks, additions-only unions, DECISIONS.md renumbering.
//
// WHY. deploy.mjs's mergeDeployTip cures conflicts only in files a generator owns outright (GENERATED_PATHS,
// tests/groups.json, the shell). Every other conflicted file made sync-pr stop and hand back, and the 48 h retros
// counted 55 hand-written `python3 - <<EOF` heredocs slicing `<<<<<<< HEAD … =======` blocks in ~45 sessions
// (#13082 follow-up #3), on 10 of 19 conflicted syncs (#13080). Almost all were one of four mechanical shapes:
//
//   generated-file   a doc a generator writes whole (tools/gen/targets.mjs): take the tip's side, `npm run gen`.
//   generated-block  a hunk inside a `@gen-x:name` / `GENERATED: name` span of an authored file: take the tip's
//                    side; the caller runs `npm run gen`, which rewrites the block from the merged sources.
//   union            both sides only ADDED lines at the same spot (an appended test list, a docs bullet, a
//                    changelog line, an import): keep the tip's additions, then the branch's. Needs the diff3 base
//                    section to prove nothing was edited or removed; a trailing comma is fixed for list items; two
//                    additions with the same key (`"key":`, a table row's first cell) are a real clash. Added
//                    code blocks (two tests at the end of a file) stay whole; the same opening line twice is a clash.
//   decision         docs/DECISIONS.md rows: the tip's row stands (it landed). New rows take `D-#<issue>` (E1, #13426),
//                    which cannot collide, so two appended rows are a plain union. A branch's legacy numbered row
//                    (written before the rule) that clashes moves to `D-#<issue>` when the caller knows the branch's
//                    issue (`issue`) and the next number would pass LAST_NUMBERED (92), else past the tip's highest; the caller rewrites the
//                    branch's own citations (rewriteCitations).
//
// Anything else — a hunk where a side edited or removed lines, product code (js/, css/, index.html, sw.js) outside a
// generated block, no base section — stays unresolved and is reported by line with its reason: that is a hand merge.
//
// ORIENTATION: in a sync merge HEAD is the PR branch, so "ours" is the branch and "theirs" is the deploy tip.
// Everything here is pure (text in, text out); tests/unit/conflict-cure.test.mjs pins each shape.

export const PRODUCT_CODE = /^(?:js|css)\/|^index\.html$|^sw\.js$/;
export const DECISIONS = "docs/DECISIONS.md";

const OPEN = /^<{7}(?: |$)/;
const BASE = /^\|{7}(?: |$)/;
const MID = /^={7}$/;
const CLOSE = /^>{7}(?: |$)/;

/** Split text with conflict markers into text runs and hunks {line, ours, base|null, theirs} (line is 1-based, the
 *  `<<<<<<<` line). → { parts } or { error }. */
export function parseConflicts(text) {
  const lines = String(text).split("\n");
  const parts = [];
  let run = [];
  for (let i = 0; i < lines.length; i++) {
    if (!OPEN.test(lines[i])) { run.push(lines[i]); continue; }
    if (run.length) parts.push({ text: run }), run = [];
    const h = { line: i + 1, ours: [], base: null, theirs: [] };
    let side = "ours";
    for (i++; i < lines.length && !(side === "theirs" && CLOSE.test(lines[i])); i++) {
      const l = lines[i];
      if (side === "ours" && BASE.test(l)) { h.base = []; side = "base"; }
      else if (side !== "theirs" && MID.test(l)) side = "theirs";
      else if (OPEN.test(l)) return { error: `nested conflict marker at line ${i + 1}` };
      else h[side].push(l);
    }
    if (i >= lines.length) return { error: `unterminated conflict at line ${h.line}` };
    parts.push(h);
  }
  if (run.length) parts.push({ text: run });
  return { parts };
}

const isHunk = (p) => !p.text;
const join = (parts) => parts.flatMap((p) => p.text).join("\n");

// Generated-block markers: `@gen-shell:css` … `/@gen-shell:css` (or `@gen-shell:/css`), `GENERATED: x` … `/GENERATED`.
const GEN_CLOSE = /\/@gen-[\w-]+:[\w-]+|@gen-[\w-]+:\/[\w-]+|\/GENERATED\b/;
const GEN_OPEN = /@gen-[\w-]+:[\w-]+|\bGENERATED: [\w-]+/;
const genMarker = (l) => (GEN_CLOSE.test(l) ? "close" : GEN_OPEN.test(l) ? "open" : null);

const norm = (l) => l.replace(/,\s*$/, "").trimEnd();
const hasComma = (l) => /,\s*$/.test(l);
const OBJ_KEY = /^\s*"?([\w$@./-]+)"?\s*:/;
const ROW_KEY = /^\s*\|\s*([^|]*?)\s*\|/;
const keyOf = (l, md) => { const m = (md ? ROW_KEY : OBJ_KEY).exec(l); return m ? m[1] : null; };

/** Where each base line sits in `side`, if `side` keeps every base line in order (additions only, a trailing comma
 *  aside). → { ins: lines added before base[i] (ins[base.length] = after the last), kept: side's copy of base[i] }
 *  or null when the side edited or removed a base line. Greedy: an added line equal to the next base line is read
 *  as that base line, which yields the same text. */
function additions(base, side) {
  const ins = Array.from({ length: base.length + 1 }, () => []);
  const kept = [];
  let j = 0;
  for (const l of side) {
    if (j < base.length && norm(l) === norm(base[j])) kept[j++] = l;
    else ins[j].push(l);
  }
  return j === base.length ? { ins, kept } : null;
}

const STRINGS = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g;
/** A line's bracket balance outside strings: { net, low } (low < 0 when it closes something it did not open). */
function brackets(l) {
  let net = 0, low = 0;
  for (const c of l.replace(STRINGS, "")) {
    if ("([{".includes(c)) net++;
    else if (")]}".includes(c)) low = Math.min(low, --net);
  }
  return { net, low };
}
const indentOf = (l) => /^\s*/.exec(l)[0].length;
const outerLines = (run) => {
  const full = run.filter((l) => l.trim());
  const min = Math.min(...full.map(indentOf));
  return full.filter((l) => indentOf(l) === min);
};
/** Is a run of lines a code BLOCK (a line opens or closes a bracket, or the indentation varies), not a flat list? */
const isBlock = (run) => new Set(run.filter((l) => l.trim()).map(indentOf)).size > 1
  || run.some((l) => { const b = brackets(l); return b.net !== 0 || b.low < 0; });

/** Both sides' added runs at one spot when either is a block (#13850): the tip's, then the branch's, each whole,
 *  because a repeated `});` belongs to both. Identical runs once. A shared opening line (one test title) or outer key
 *  is a clash. `inList`: the line before is a list item, so the tip's last line needs its comma. → { lines } or { why }. */
function blockUnion(tAdd, oAdd, { inList = false } = {}) {
  if (!tAdd.length || !oAdd.length) return { lines: [...tAdd, ...oAdd] };
  if (tAdd.map(norm).join("\n") === oAdd.map(norm).join("\n")) return { lines: [...tAdd] };
  const first = (run) => run.find((l) => l.trim());
  const opens = (run) => new Set(outerLines(run).filter((l) => brackets(l).net > 0 || (l === first(run) && brackets(l).low === 0)).map(norm));
  const tOpens = opens(tAdd);
  const same = [...opens(oAdd)].find((l) => tOpens.has(l));
  if (same) return { why: `both sides added a block opening with "${same.trim()}"` };
  const keys = (run) => outerLines(run).map((l) => keyOf(l, false)).filter(Boolean);
  const tKeys = new Set(keys(tAdd));
  const key = keys(oAdd).find((k) => tKeys.has(k));
  if (key) return { why: `both sides added "${key}" with different text` };
  const lines = [...tAdd];
  const end = lines.findLastIndex((l) => l.trim());
  if ((inList || hasComma(oAdd.findLast((l) => l.trim()) || "")) && end >= 0 && !NO_COMMA.test(lines[end])) lines[end] = lines[end].trimEnd() + ",";
  return { lines: [...lines, ...oAdd] };
}
// Lines that never take a list comma: blank, already ended by , ; or an open bracket, a comment.
const NO_COMMA = /^\s*$|[,;{[(]\s*$|^\s*(?:\/\/|#)/;

/** A flat list's added lines on one side: every one but the last ends in a comma, and the last not in `;`. */
function flatListRun(ins) {
  const run = ins.flat().filter((l) => l.trim() && !/^\s*(?:\/\/|#)/.test(l));
  return run.slice(0, -1).every(hasComma) && !/;\s*$/.test(run.at(-1) || "");
}

/** The union of an additions-only hunk: per gap, the tip's added lines, then the branch's not already there
 *  (code blocks: both whole, blockUnion). List commas are fixed in JSON and in a true flat list only.
 *  `tail` = the next text line closes a list (`]`/`}`), so the last item takes no comma in JSON.
 *  → { lines } or { why }. */
export function unionHunk(h, { json = false, tail = false, md = false, list = json } = {}) {
  if (h.base === null) return { why: "no diff3 base section (merge with -c merge.conflictStyle=diff3)" };
  const o = additions(h.base, h.ours);
  const t = additions(h.base, h.theirs);
  if (!o || !t) return { why: `${!o ? "the branch" : "the tip"} edited or removed lines here, not only added` };
  const out = [];
  for (let g = 0; g <= h.base.length; g++) {
    const tAdd = t.ins[g];
    if (!json && !md && (isBlock(tAdd) || isBlock(o.ins[g]))) {
      const prev = g ? [o.kept[g - 1], t.kept[g - 1]] : [];
      const b = blockUnion(tAdd, o.ins[g], { inList: list && prev.some(hasComma) });
      if (b.why) return b;
      out.push(...b.lines);
      if (g < h.base.length) out.push(o.kept[g] !== h.base[g] ? o.kept[g] : t.kept[g]);
      continue;
    }
    const seen = new Set(tAdd.map(norm));
    const oAdd = o.ins[g].filter((l) => !seen.has(norm(l)));
    const tKeys = new Map(tAdd.map((l) => [keyOf(l, md), l]).filter(([k]) => k));
    for (const l of oAdd) {
      const k = keyOf(l, md);
      if (k && tKeys.has(k)) return { why: `both sides added "${k}" with different text` };
    }
    out.push(...tAdd, ...oAdd);
    if (g < h.base.length) out.push(o.kept[g] !== h.base[g] ? o.kept[g] : t.kept[g]);
  }
  const all = [...h.ours, ...h.theirs, ...h.base];
  const flat = json || (!isBlock(out) && flatListRun(o.ins) && flatListRun(t.ins));
  if (list && flat && all.some(hasComma)) {
    const last = (a) => (a.length ? hasComma(a[a.length - 1]) : false);
    const lastComma = json ? !tail : last(h.ours) || last(h.theirs);
    const skip = (l) => !l.trim() || /[,{[(]\s*$/.test(l) || /^\s*(?:\/\/|#)/.test(l);
    for (let i = 0; i < out.length; i++) {
      const wantComma = i < out.length - 1 ? true : lastComma;
      if (wantComma && !hasComma(out[i]) && !skip(out[i])) out[i] = out[i].trimEnd() + ",";
      else if (!wantComma && hasComma(out[i])) out[i] = out[i].replace(/,(\s*)$/, "$1");
    }
  }
  return { lines: out };
}

const DROW = /^\|\s*D-(\d+)\s*\|/;
const IDROW = /^\|\s*(D-#\d+[a-z]?)\s*\|/;
const pad = (n, w) => String(n).padStart(w, "0");

/** The last sequential id (E1, #13426): D-001 up to LAST_NUMBERED (92) stay as they are; every later row is `D-#<issue>`, then
 *  `D-#<issue>b`, `c`… for a second decision on one issue. knowledge-retention.test.mjs pins both. */
export const LAST_NUMBERED = 92;
/** A decision id as cited anywhere: the legacy `D-NNN` or the issue-keyed `D-#<n>[a-z]`. */
export const DECISION_ID = /(?<![A-Za-z0-9_-])D-(?:\d{3}|#\d+[a-z]?)(?![A-Za-z0-9])/g;

/** The issue a branch name carries (`claude/<slug>-<n>`, `cursor/<topic>-<n>`), or null. Pure. */
export function issueOfBranch(branch) {
  const m = /-(\d{3,})$/.exec(String(branch || ""));
  return m ? Number(m[1]) : null;
}

/** DECISIONS.md: move the branch's clashing numbered rows. Mutates nothing; → { parts, renumbered: [{from, to}] }.
 *  Only numbered rows the branch ADDED in a hunk move; their own text is rewritten too. With `issue` they take
 *  `D-#<issue>` (a suffix letter past any the tip already holds) once the next number would pass LAST_NUMBERED,
 *  else the next number past the tip's highest. */
export function renumberDecisions(parts, { issue = null } = {}) {
  const tipIds = new Set();
  const tipKeyed = new Set();
  for (const p of parts) for (const l of isHunk(p) ? p.theirs : p.text) {
    const m = DROW.exec(l); if (m) tipIds.add(Number(m[1]));
    const k = IDROW.exec(l); if (k) tipKeyed.add(k[1]);
  }
  const baseOrTip = (h) => new Set([...(h.base || []), ...h.theirs].map(norm));
  let next = Math.max(0, ...tipIds) + 1;
  const keyed = () => {
    for (const s of ["", ..."bcdefghijklmnopqrstuvwxyz"]) { const id = `D-#${issue}${s}`; if (!tipKeyed.has(id)) { tipKeyed.add(id); return id; } }
    return null;
  };
  const renumbered = [];
  for (const h of parts.filter(isHunk)) {
    const old = baseOrTip(h);
    for (const l of h.ours) {
      const m = DROW.exec(l);
      if (!m || old.has(norm(l))) continue;
      const id = issue != null && next > LAST_NUMBERED ? keyed() : null;
      if (id) { renumbered.push({ from: `D-${m[1]}`, to: id }); continue; }
      const want = next++;
      if (Number(m[1]) !== want) renumbered.push({ from: `D-${m[1]}`, to: `D-${pad(want, m[1].length)}` });
    }
  }
  if (!renumbered.length) return { parts, renumbered };
  const map = new Map(renumbered.map((r) => [r.from, r.to]));
  const re = new RegExp(`\\b(${[...map.keys()].join("|")})\\b`, "g");
  const out = parts.map((p) => (isHunk(p) ? { ...p, ours: p.ours.map((l) => (p.theirs.includes(l) ? l : l.replace(re, (x) => map.get(x)))) } : p));
  return { parts: out, renumbered };
}

/** Rewrite the branch's citations of a renumbered decision: only lines the branch itself added (`added`, from
 *  `git diff -U0 <merge-base> HEAD`), so a tip line citing the tip's row of the same number is left alone. Pure. */
export function rewriteCitations(text, added, renumbered) {
  if (!renumbered.length) return { text, changed: 0 };
  const map = new Map(renumbered.map((r) => [r.from, r.to]));
  const re = new RegExp(`\\b(${[...map.keys()].join("|")})\\b`, "g");
  const mine = new Set(added);
  let changed = 0;
  const out = text.split("\n").map((l) => {
    if (!mine.has(l) || !re.test(l)) return l;
    re.lastIndex = 0;
    changed++;
    return l.replace(re, (x) => map.get(x));
  });
  return { text: out.join("\n"), changed };
}

/** Cure one conflicted file's text. `wholeGenerated`: a generator writes the whole file (take the tip; regen).
 *  → { text, cures: [{line, shape}], hand: [{line, why}], regen, renumbered }. `text` keeps the markers of every hunk
 *  in `hand`, so a partial cure still leaves an honest file for the hand merge. */
export function cureConflictText(path, text, { wholeGenerated = false, issue = null } = {}) {
  const parsed = parseConflicts(text);
  if (parsed.error) return { text, cures: [], hand: [{ line: 0, why: parsed.error }], regen: false, renumbered: [] };
  let { parts } = parsed;
  let renumbered = [];
  if (path === DECISIONS) ({ parts, renumbered } = renumberDecisions(parts, { issue }));
  const opts = listOpts(path);
  const cures = [];
  const hand = [];
  let regen = false;
  let inGen = false;
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!isHunk(p)) {
      for (const l of p.text) { const m = genMarker(l); if (m) inGen = m === "open"; }
      out.push(p);
      continue;
    }
    const sides = [...p.ours, ...p.theirs, ...(p.base || [])];
    let r;
    if (wholeGenerated) r = { lines: p.theirs, shape: "generated-file" };
    else if (inGen && !sides.some(genMarker)) r = { lines: p.theirs, shape: "generated-block" };
    else if (PRODUCT_CODE.test(path)) r = { why: "product code (js/, css/, index.html, sw.js): a hand merge" };
    else {
      const nextText = parts[i + 1] && !isHunk(parts[i + 1]) ? parts[i + 1].text.find((l) => l.trim()) : undefined;
      r = { ...unionHunk(p, { ...opts, tail: /^\s*[\]}]/.test(nextText || "") }), shape: path === DECISIONS ? "decision" : "union" };
    }
    if (r.lines) {
      out.push({ text: r.lines });
      cures.push({ line: p.line, shape: r.shape });
      if (r.shape.startsWith("generated")) regen = true;
    } else {
      out.push(p);
      hand.push({ line: p.line, why: r.why });
    }
  }
  let merged = out.flatMap((p) => (isHunk(p) ? hunkLines(p) : p.text)).join("\n");
  if (!hand.length && opts.json && !regen) {
    try { JSON.parse(merged); } catch (e) {
      return { text, cures: [], hand: [{ line: 0, why: `the union is not valid JSON (${e.message})` }], regen: false, renumbered: [] };
    }
  }
  if (hand.length) renumbered = [];   // nothing is written for a file left to the hand merge's choice
  if (hand.length) merged = text;
  return { text: merged, cures, hand, regen, renumbered };
}

function hunkLines(h) {
  return ["<<<<<<< ours", ...h.ours, ...(h.base ? ["||||||| base", ...h.base] : []), "=======", ...h.theirs, ">>>>>>> theirs"];
}

/** Per-path union options: JSON (strict commas, validated), list-style code (a trailing comma per item), Markdown
 *  (a table row's first cell is its key; prose commas are never touched). */
export function listOpts(path) {
  return { json: /\.json$/.test(path), list: /\.(?:json|[cm]?js|ts)$/.test(path), md: /\.md$/.test(path) };
}

/** `--resolve <mode>` on a merge in progress (the retro's `take-ours|take-theirs|union`): every hunk in `text` takes
 *  the branch's side (ours), the tip's (theirs), or both (union: the additions-only union when it holds, else the
 *  tip's lines then the branch's lines not already there; code blocks whole, or an error when both sides open the
 *  same one). → { text, hunks } or { error }. */
export const RESOLVE_MODES = ["ours", "theirs", "union"];
export function resolveText(text, mode, path = "") {
  if (!RESOLVE_MODES.includes(mode)) return { error: `--resolve takes ${RESOLVE_MODES.join("|")}` };
  const parsed = parseConflicts(text);
  if (parsed.error) return { error: parsed.error };
  const hunks = parsed.parts.filter(isHunk).length;
  const opts = listOpts(path);
  let error = null;
  const out = parsed.parts.map((p, i) => {
    if (!isHunk(p)) return p;
    if (mode !== "union") return { text: mode === "ours" ? p.ours : p.theirs };
    const nx = parsed.parts[i + 1];
    const u = unionHunk(p, { ...opts, tail: /^\s*[\]}]/.test((nx && !isHunk(nx) && nx.text.find((l) => l.trim())) || "") });
    if (u.lines) return { text: u.lines };
    if (!opts.json && !opts.md && (isBlock(p.theirs) || isBlock(p.ours))) {
      const b = blockUnion(p.theirs, p.ours);
      if (b.why) error ||= `line ${p.line}: ${b.why}: a hand merge`;
      return { text: b.lines || [] };
    }
    const seen = new Set(p.theirs.map(norm));
    return { text: [...p.theirs, ...p.ours.filter((l) => !seen.has(norm(l)))] };
  });
  if (error) return { error };
  return { text: join(out), hunks };
}

/** Sort a merge's conflicted paths into what the deploy cure owns, what this module cures, and the hand merge.
 *  `files`: [{ path, text|null (null: not a plain content conflict — modify/delete, binary) }]; `deployCureable(p)`
 *  and `wholeGenerated(p)` are the caller's predicates. → { deploy, cured: [{path, text, cures, regen, renumbered}],
 *  hand: [{path, why}] }. Pure. */
export function planConflictCures(files, { deployCureable = () => false, wholeGenerated = () => false, issue = null } = {}) {
  const deploy = [];
  const cured = [];
  const hand = [];
  for (const f of files) {
    if (deployCureable(f.path)) { deploy.push(f.path); continue; }
    if (f.text == null) { hand.push({ path: f.path, why: "not a content conflict (modify/delete, rename or binary)" }); continue; }
    const r = cureConflictText(f.path, f.text, { wholeGenerated: wholeGenerated(f.path), issue });
    if (r.hand.length) hand.push({ path: f.path, why: r.hand.map((x) => (x.line ? `line ${x.line}: ${x.why}` : x.why)).join("; ") });
    else cured.push({ path: f.path, text: r.text, cures: r.cures, regen: r.regen, renumbered: r.renumbered });
  }
  return { deploy, cured, hand };
}

/** The lines sync-pr prints for a cure plan. Pure. */
export function cureReport(plan) {
  const shapes = (c) => [...new Set(c.cures.map((x) => x.shape))].join("+");
  return [
    ...plan.cured.map((c) => `cured ${c.path} (${c.cures.length} hunk${c.cures.length === 1 ? "" : "s"}: ${shapes(c)}${c.renumbered.length ? `; renumbered ${c.renumbered.map((r) => `${r.from}→${r.to}`).join(", ")}` : ""})`),
    ...plan.deploy.map((p) => `deploy cure ${p} (generated: regenerated by mergeDeployTip)`),
    ...plan.hand.map((h) => `HAND ${h.path} — ${h.why}`),
  ];
}
