#!/usr/bin/env node
// Merge lighting deltas into js/lighting/presets.js.
//
//   node .claude/skills/lighting-tuner/scripts/merge-proposals.mjs                       # the proposals dir
//   node .claude/skills/lighting-tuner/scripts/merge-proposals.mjs artifacts/lighting/proposals
//   node .claude/skills/lighting-tuner/scripts/merge-proposals.mjs artifacts/tmp/edits.js  # a pasted COPY VALUES export
//
// Takes either shape: an agent proposal ({track, combos:{"dusk|dry":{…}}}) or
// the LIGHTING TUNER's COPY VALUES export (`window.LightEdits = {…}`, keyed by
// the full "track|tod|wx" plus the "*" / "*|tod" layers). Both are DELTAS.
//
// SAFE merge: only the keys present in the input are written, and within a key
// only the ids present are set. The shipped "*" baseline and every other
// track's profiles stay put. This is the opposite of bake.mjs (full replace),
// which is the ONLY tool that may take a window.LightPresets snapshot. Does NOT
// bump cache — none is needed (deploy stamps hashes; tags stay ?v=dev).
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { badProfileKey, knobDefs, knobError, presetChanges } from "../../../../tools/lighting/preset-validation.mjs";
import { join, resolve, relative } from "node:path";
import vm from "node:vm";

const ROOT = resolve(new URL("../../../../", import.meta.url).pathname);
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`Usage: node .claude/skills/lighting-tuner/scripts/merge-proposals.mjs [dir|file] [--check|--dry-run] [--json]

SAFE merge of LightEdits / proposal deltas into js/lighting/presets.js.
Default target: artifacts/lighting/proposals
  --check / --dry-run  validate and report the merge, write nothing
  --json               machine-readable report (diff: lines added/removed in presets.js)
  --presets=<file>     merge into this copy instead of js/lighting/presets.js (tests)

Only the touched rows are spliced into the file; comments and formatting stay.
`);
  process.exit(0);
}
// A directory of proposal JSON, or ONE file — which is what a pasted export is.
const argv = process.argv.slice(2);
const presetsArg = argv.find((a) => a.startsWith("--presets="));
const LP = presetsArg ? resolve(presetsArg.slice("--presets=".length)) : join(ROOT, "js/lighting/presets.js");
const unknown = argv.find((a) => a.startsWith("--") && a !== presetsArg && !["--check", "--dry-run", "--json", "--help"].includes(a));
if (unknown) { console.error(`Unknown option: ${unknown}`); process.exit(1); }
if (argv.includes("--help")) { console.log("Usage: merge-proposals.mjs [file | directory] [--check | --dry-run] [--json]"); process.exit(0); }
const inputs = argv.filter((a) => !a.startsWith("--"));
if (inputs.length > 1) { console.error("Expected at most one proposal path"); process.exit(1); }
const check = argv.includes("--check") || argv.includes("--dry-run");
const TARGET = resolve(inputs[0] || join(ROOT, "artifacts/lighting/proposals"));

function loadPresets() {
  const ctx = vm.createContext({ window: {}, Math, JSON, Object, Array });
  vm.runInContext(readFileSync(LP, "utf8"), ctx, { filename: "presets.js" });
  return vm.runInContext("window.LightPresets", ctx);
}

// TWO INPUT SHAPES, ONE MERGE. Agent proposals are per-track JSON
// ({track, combos:{"dusk|dry":{…}}}); the LIGHTING TUNER's COPY VALUES button
// now exports a player's own overrides as `window.LightEdits = {…}`, keyed by
// the full "track|tod|wx" the store uses. Both normalise to the same list of
// [key, knobMap] pairs and go through the same validation below.
//
// The tuner export is READ WITH vm, not JSON.parse: it is a JS assignment
// carrying // comments that tell a human which block is which condition, and
// running it is how loadPresets() already reads js/lighting/presets.js.
function readEdits(text, file) {
  const ctx = vm.createContext({ window: {} });
  try {
    vm.runInContext(text, ctx, { filename: file, timeout: 1000 });
  } catch (e) {
    console.error(`${file}: could not evaluate as a LightEdits export — ${e.message}`);
    process.exit(1);
  }
  const w = vm.runInContext("window", ctx);
  if (w.LightPresets && !w.LightEdits) {
    // The name is the interlock, so say what it means rather than merging a
    // snapshot as if it were a delta.
    console.error(`${file}: this is a window.LightPresets SNAPSHOT, not a delta. ` +
      "A full snapshot goes through bake.mjs (full replace), not this tool.");
    process.exit(1);
  }
  return w.LightEdits || null;
}

// One [key, vals] pair per condition, tagged with the file it came from so an
// error message can name it.
function loadPairs(target) {
  if (!existsSync(target)) {
    console.error(`No such proposal path: ${target}`);
    process.exit(1);
  }
  const isDir = statSync(target).isDirectory();
  const files = isDir
    ? readdirSync(target).filter((f) => f.endsWith(".json")).sort().map((f) => join(target, f))
    : [target];
  if (!files.length) {
    console.error(`No *.json proposals in ${target}`);
    process.exit(1);
  }
  const pairs = [];
  for (const full of files) {
    const file = relative(ROOT, full);
    const text = readFileSync(full, "utf8");
    const edits = /window\.Light(Edits|Presets)\s*=/.test(text) ? readEdits(text, file) : null;
    if (edits) {
      for (const [key, vals] of Object.entries(edits)) pairs.push({ file, key, vals, delta: true });
      continue;
    }
    let raw;
    try { raw = JSON.parse(text); } catch (e) {
      console.error(`${file}: not JSON and not a LightEdits export — ${e.message}`);
      process.exit(1);
    }
    if (!raw.track || typeof raw.track !== "string") {
      errors.push(`${file}: missing string "track"`); continue;
    }
    if (!raw.combos || typeof raw.combos !== "object" || Array.isArray(raw.combos)) {
      errors.push(`${file}: missing object "combos"`); continue;
    }
    for (const [combo, vals] of Object.entries(raw.combos)) {
      pairs.push({ file, key: `${raw.track}|${combo}`, vals, delta: false });
    }
  }
  return pairs;
}

// "monza|night|wet", the bare "*" global layer, or "*|night". The last two come
// only from the tuner export — a {track, combos} proposal cannot express them —
// and both are real shapes in the shipped file.
const TUNE = knobDefs();
const STAR = new Set(["carGloss", "blacks", "shadows", "midtones", "highlights",
  "whites", "toe", "shoulder", "liftR", "liftG", "liftB", "gammaR", "gammaG",
  "gammaB", "gainR", "gainG", "gainB"]);
const shipped = loadPresets();
const errors = [];
const pairs = loadPairs(TARGET);
const merged = { ...shipped };
let wrote = 0, knobs = 0;

// What a key would FALL BACK to if it dropped a knob. js/lighting/profiles.js
// (`base()`) resolves default → "*" → shared "*|<tod>|<wx>" stamp → per-track
// key, so a per-track value is only redundant when it equals what the "*" and
// "*|tod|wx" layers below it already resolve to — dropping a knob set back to
// its slider default while a stamp sets it hands the condition the stamp's
// value and silently reverts the edit. "*|<tod>" (the cond layer) is kept as a
// do-not-drop signal, as before.
function fallback(key, id, d) {
  if (key === "*") return d.def;
  const parts = key.split("|");
  const star = shipped["*"] && shipped["*"][id] !== undefined ? shipped["*"][id] : d.def;
  if (parts[0] === "*") return parts.length === 3 || STAR.has(id) ? star : d.def;
  if (shipped["*|" + parts[1]] && shipped["*|" + parts[1]][id] !== undefined) return undefined;
  const shared = shipped["*|" + parts[1] + "|" + parts[2]];
  return shared && shared[id] !== undefined ? shared[id] : star;
}

for (const { file, key, vals, delta } of pairs) {
  const kerr = badProfileKey(key);
  if (kerr) { errors.push(`${file}: ${kerr}`); continue; }
  if (!vals || typeof vals !== "object" || Array.isArray(vals)) {
    errors.push(`${file}: ${key} is not a knob map`); continue;
  }
  const clean = {}, reset = [];
  for (const [id, v] of Object.entries(vals)) {
    const d = TUNE.get(id);
    const err = knobError(id, v, TUNE);
    if (err) { errors.push(`${file}: ${key}.${id}=${v} ${err}`); continue; }
    // Road wetness is physics (trackWetness), not a baked look. Shipping it
    // made dry dawn/night presets look wet while grip stayed dry
    // (docs/plans/2026-09-30-wetness-lighting.md). Live tuner may still pin it.
    if (id === "wetness") {
      errors.push(`${file}: ${key}.wetness must not be baked — leave AUTO; use ssrDryNight/ssrDryDay for dry sheen`);
      continue;
    }
    // Redundant with the fallback, so leaving it out keeps the file small. A
    // DELTA that sets a pinned knob back to its fallback must also UNPIN it,
    // or Object.assign below keeps the old pin and the reset is lost.
    if (v === fallback(key, id, d)) { reset.push(id); continue; }
    clean[id] = v;
  }
  // WITHIN a key the two shapes mean different things, and conflating them
  // loses data either way.
  //   An agent PROPOSAL is a considered whole profile for that condition, so it
  //   REPLACES — that is how a proposal drops a knob it decided against, and
  //   emptying it is how a proposal resets the condition to the "*" fallback.
  //   A tuner DELTA is the handful of sliders a person moved. It MERGES: they
  //   tuned two knobs on a condition that already ships eight, which is adding
  //   two, not deleting six. It may never delete a condition either — an empty
  //   map cannot occur (the export filters them) and honouring one would let a
  //   paste wipe a shipped profile it never mentioned.
  const unpin = delta && merged[key] ? reset.filter((id) => id in merged[key]) : [];
  if (!Object.keys(clean).length && !unpin.length) {
    if (!delta) delete merged[key];
    continue;
  }
  merged[key] = delta ? Object.assign({}, merged[key], clean) : clean;
  for (const id of unpin) delete merged[key][id];
  if (!Object.keys(merged[key]).length) delete merged[key];
  wrote++;
  knobs += Object.keys(clean).length;
}

if (errors.length) {
  console.error(`merge-proposals: ${errors.length} error(s)`);
  for (const e of errors.slice(0, 40)) console.error("  " + e);
  if (errors.length > 40) console.error(`  … +${errors.length - 40} more`);
  process.exit(1);
}

// SPLICE, NEVER RE-SERIALISE. presets.js is hand-curated: ~80 `//` rationale
// comments sit between and inside the rows, and rows are a mix of one-line and
// multi-line blocks. JSON.stringify of the whole object dropped every comment
// and reflowed 7k lines into 9k for a one-knob delta, so only the touched rows
// are edited in the source text, then the result is evaluated and compared to
// the merged object before anything is written.
const fail = (msg) => {
  console.error(`merge-proposals: ${msg}\nHand-edit the row in js/lighting/presets.js instead (SKILL.md step 7).`);
  process.exit(1);
};

// Source offsets of each top-level row and each knob in it. Values are numbers
// (knobError enforces it), so a value runs to the next `,`, `}`, space or `/`.
function scanLiteral(src) {
  const head = /^window\.LightPresets\s*=\s*\{/m.exec(src);
  if (!head) fail("could not find the window.LightPresets assignment");
  const entries = [];
  let i = head.index + head[0].length, depth = 1, str = null, key = null, entry = null;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "/" && src[i + 1] === "/") { i = src.indexOf("\n", i); if (i < 0) i = src.length; continue; }
    if (c === "/" && src[i + 1] === "*") { i = src.indexOf("*/", i) + 2; if (i < 2) fail("unterminated comment"); continue; }
    if (c === '"') {
      let j = i + 1;
      while (src[j] !== '"') { if (src[j] === "\\") j++; j++; if (j >= src.length) fail("unterminated string"); }
      str = { value: JSON.parse(src.slice(i, j + 1)), start: i, end: j + 1 };
      i = j + 1; continue;
    }
    if (c === ":" && str) {
      if (depth === 1) { key = str; str = null; i++; continue; }
      let v = i + 1;
      while (src[v] === " " || src[v] === "\t") v++;
      let e = v;
      while (e < src.length && !/[\s,}/]/.test(src[e])) e++;
      let k = e;
      while (src[k] === " " || src[k] === "\t") k++;
      const commaEnd = src[k] === "," ? k + 1 : e;
      entry.props.push({ id: str.value, start: str.start, colon: src.slice(str.end, v), valStart: v, valEnd: e, commaEnd });
      str = null; i = commaEnd; continue;
    }
    if (c === "{" && depth === 1 && key) {
      entry = { key: key.value, keyStart: key.start, bodyOpen: i, props: [] };
      key = null; depth = 2; i++; continue;
    }
    if (c === "}" && depth === 2) {
      let k = i + 1;
      while (src[k] === " " || src[k] === "\t") k++;
      Object.assign(entry, { bodyClose: i, end: i + 1, commaEnd: src[k] === "," ? k + 1 : i + 1 });
      entries.push(entry); entry = null; depth = 1; i++; continue;
    }
    if (c === "}" && depth === 1) return { entries, close: i };
    if (c === "," && !str) { i++; continue; }
    fail(`unexpected ${JSON.stringify(c)} at offset ${i} in the LightPresets literal`);
  }
  fail("the LightPresets literal never closes");
}

const sortKeys = (a, b) => (a === "*" ? -1 : b === "*" ? 1 : a.localeCompare(b));
const fmt = (v) => JSON.stringify(v);

function splice(src, before, after) {
  const { entries, close } = scanLiteral(src);
  const byKey = new Map(entries.map((e) => [e.key, e]));   // a duplicate key: the last one wins, as in JS
  const scanned = [...byKey.keys()].sort().join("\n"), live = Object.keys(before).sort().join("\n");
  if (scanned !== live) fail("the scanned rows do not match the evaluated LightPresets keys");
  const lineStart = (p) => src.lastIndexOf("\n", p - 1) + 1;
  const lineEnd = (p) => { const n = src.indexOf("\n", p); return n < 0 ? src.length : n; };
  const blank = (a, b) => /^[ \t]*$/.test(src.slice(a, b));
  const edits = [];
  const edit = (start, end, text) => edits.push({ start, end, text });

  for (const key of Object.keys(before)) {
    if (key in after) continue;
    const e = byKey.get(key);
    if (blank(lineStart(e.keyStart), e.keyStart) && blank(e.commaEnd, lineEnd(e.commaEnd))) edit(lineStart(e.keyStart), lineEnd(e.commaEnd) + 1, "");
    else edit(e.keyStart, e.commaEnd, "");
  }

  for (const key of Object.keys(after)) {
    if (!(key in before)) continue;
    const old = before[key], now = after[key], e = byKey.get(key);
    const survivors = e.props.filter((p) => p.id in now);
    const added = Object.keys(now).filter((id) => !(id in old));
    const touched = added.length || survivors.length !== e.props.length || survivors.some((p) => now[p.id] !== old[p.id]);
    if (!touched) continue;
    const colon = e.props[0]?.colon || ": ";
    if (!src.slice(e.bodyOpen, e.bodyClose).includes("\n")) {
      // One-line row: re-render it on its one line in its own spacing.
      const pad = src[e.bodyOpen + 1] === " " ? " " : "";
      const sep = e.props[0] && src[e.props[0].commaEnd] === " " ? ", " : ",";
      const body = [...survivors.map((p) => p.id), ...added].map((id) => `"${id}"${colon}${fmt(now[id])}`).join(sep);
      edit(e.bodyOpen, e.bodyClose + 1, `{${pad}${body}${pad}}`);
      continue;
    }
    // Multi-line row: one knob per line, edited line by line so comments stay.
    for (const p of e.props)
      if (!blank(lineStart(p.start), p.start) || !blank(p.commaEnd, lineEnd(p.commaEnd))) fail(`${key}: knob ${p.id} shares its line`);
    const trailing = e.props.length > 0 && e.props.at(-1).commaEnd > e.props.at(-1).valEnd;
    for (const p of e.props) if (!(p.id in now)) edit(lineStart(p.start), lineEnd(p.commaEnd) + 1, "");
    const final = [...survivors.map((p) => p.id), ...added];
    survivors.forEach((p, n) => {
      if (now[p.id] !== old[p.id]) edit(p.valStart, p.valEnd, fmt(now[p.id]));
      const need = n < final.length - 1 || trailing, has = p.commaEnd > p.valEnd;
      if (need && !has) edit(p.valEnd, p.valEnd, ",");
      if (!need && has) edit(p.valEnd, p.commaEnd, "");
    });
    if (added.length) {
      const indent = e.props[0] ? src.slice(lineStart(e.props[0].start), e.props[0].start) : "    ";
      const anchor = survivors.length ? lineEnd(survivors.at(-1).commaEnd) + 1 : lineEnd(e.bodyOpen) + 1;
      const lines = added.map((id, n) => `${indent}"${id}"${colon}${fmt(now[id])}${n < added.length - 1 || trailing ? "," : ""}\n`);
      edit(anchor, anchor, lines.join(""));
    }
  }

  // New rows go in sorted position, above the next row's leading comment block.
  const fresh = Object.keys(after).filter((k) => !(k in before)).sort(sortKeys);
  const at = new Map();
  for (const key of fresh) {
    const next = entries.find((e) => sortKeys(e.key, key) > 0);
    let pos;
    if (next) {
      pos = lineStart(next.keyStart);
      while (pos > 0) {
        const prev = lineStart(pos - 1);
        if (!src.slice(prev, pos).trim().startsWith("//")) break;
        pos = prev;
      }
    } else {
      const last = entries.at(-1);
      if (last && last.commaEnd === last.end) edit(last.end, last.end, ",");
      pos = last ? lineEnd(last.commaEnd) + 1 : lineStart(close);
    }
    const block = JSON.stringify(after[key], null, 2).replace(/\n/g, "\n  ");
    at.set(pos, (at.get(pos) || "") + `  ${fmt(key)}: ${block},\n`);
  }
  for (const [pos, text] of at) edit(pos, pos, text);

  // Apply front to back; at one offset an insertion goes before a removal.
  edits.sort((a, b) => a.start - b.start || (a.end - a.start) - (b.end - b.start));
  const apply = (list, from, to) => {
    let text = "", pos = from;
    for (const e of list) {
      if (e.start < pos) fail("two edits overlap");
      text += src.slice(pos, e.start) + e.text; pos = e.end;
    }
    return text + src.slice(pos, to);
  };
  // Lines added/removed: each run of edits widened to whole lines is a hunk,
  // and the hunk's old and new lines are compared without their shared ends.
  const diff = { added: 0, removed: 0 };
  const lines = (s) => (s ? s.replace(/\n$/, "").split("\n") : []);
  for (let n = 0; n < edits.length;) {
    const from = lineStart(edits[n].start);
    const hunk = [];
    let to = from;
    while (n < edits.length && (!hunk.length || edits[n].start <= to)) {
      const e = edits[n++];
      hunk.push(e);
      to = Math.max(to, e.end === lineStart(e.end) ? e.end : lineEnd(e.end) + 1);
    }
    const a = lines(src.slice(from, to)), b = lines(apply(hunk, from, to));
    let head = 0, tail = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
    diff.removed += a.length - head - tail;
    diff.added += b.length - head - tail;
  }
  return { out: apply(edits, 0, src.length), diff };
}

function canon(o) {
  return JSON.stringify(Object.keys(o).sort().map((k) => [k, Object.keys(o[k]).sort().map((id) => [id, o[k][id]])]));
}

const src = readFileSync(LP, "utf8");
const { out, diff } = splice(src, shipped, merged);
let result;
try {
  const ctx = vm.createContext({ window: {}, Math, JSON, Object, Array });
  vm.runInContext(out, ctx, { filename: "presets.js" });
  result = vm.runInContext("window.LightPresets", ctx);
} catch (e) { fail(`the spliced presets.js does not evaluate (${e.message})`); }
if (canon(result) !== canon(merged)) fail("the spliced presets.js does not equal the merged profiles");
if (!check && out !== src) writeFileSync(LP, out);
const changes = presetChanges(shipped, merged);
const profiles = Object.keys(merged).length;
if (argv.includes("--json") || check) {
  console.log(JSON.stringify({ ok: true, mode: check ? "check" : "write", incoming: pairs.length, profiles, changes, diff }, null, 2));
  process.exit(0);
}
console.log(`Merged ${pairs.length} incoming profile(s): ${wrote} written, ${knobs} knob(s).`);
console.log(`presets.js: +${diff.added} / -${diff.removed} line(s); shipped profiles now ${profiles} (incl "*").`);
console.log("No cache bump needed — hashes are stamped at deploy (tags read ?v=dev).");
