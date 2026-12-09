// @doc Pure resolvers for deploy/sync-pr conflict cures: keep both sides' hand edits in index.html and package.json.
//
// conflict-cure.mjs — the pure halves of deploy.mjs's / sync-pr.mjs's cure for
// a conflicted GENERATED file (ledger L13, 2026-10-09).
//
// The cure used to take a whole side: `checkout --theirs index.html` and
// `checkout --ours package.json`, then regenerate. Both files are only PARTLY
// generated, so the side not taken lost its hand edits even where git had
// merged them cleanly: a DOM element added to index.html outside the
// @gen-shell blocks, a dependency added to package.json, a non-test script.
// The shell guards that would notice (shell ids, dynamicIdReads) only fire
// when something happens to reference the lost id; `npm ci` fails on a
// manifest/lock mismatch only after the push.
//
// So the cure resolves ONLY what the generators will rewrite anyway:
//   index.html    conflict hunks INSIDE a `@gen-shell` span (gen-shell.mjs and
//                 title-art.mjs rewrite the span); a hunk anywhere else is a
//                 real conflict and stops the deploy.
//   package.json  a three-way merge by key: new/changed/removed fields from
//                 EITHER side survive; only `scripts.test*` (rewritten from
//                 tests/groups.json) may differ on both sides; any other field
//                 edited differently on both sides is a real conflict.

const OPEN = /<!--\s*@gen-shell:(?!\/)([\w-]+)\s*-->/;
const CLOSE = /<!--\s*(?:\/@gen-shell:([\w-]+)|@gen-shell:\/([\w-]+))\s*-->/;

/** Resolve the conflict hunks that sit entirely inside a generated span.
 *  `text` is the file as `git checkout --merge` leaves it (conflict markers
 *  in place). Returns the text with those hunks collapsed to OUR side (the
 *  generator overwrites the span, so the choice is immaterial) and the
 *  1-based line of every hunk that was NOT resolvable. */
export function resolveGenBlocks(text) {
  const lines = text.split("\n");
  const out = [];
  const unresolved = [];
  let open = null;
  const track = (ln) => {
    if (open === null) { const m = OPEN.exec(ln); if (m) open = m[1]; return; }
    const c = CLOSE.exec(ln);
    if (c && (c[1] || c[2]) === open) open = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!ln.startsWith("<<<<<<<")) { track(ln); out.push(ln); continue; }
    const ours = [], theirs = [];
    let part = ours, j = i + 1;
    while (j < lines.length && !lines[j].startsWith(">>>>>>>")) {
      if (lines[j].startsWith("|||||||")) part = [];                 // diff3 base: ignored
      else if (lines[j].startsWith("=======")) part = theirs;
      else part.push(lines[j]);
      j++;
    }
    const raw = lines.slice(i, Math.min(j + 1, lines.length));
    const terminated = j < lines.length;
    // A hunk that opens or closes a span, or sits outside one, is not ours to pick.
    const touchesMarker = [...ours, ...theirs].some((l) => OPEN.test(l) || CLOSE.test(l));
    if (terminated && open !== null && !touchesMarker) out.push(...ours);
    else { unresolved.push(i + 1); out.push(...raw); }
    i = Math.min(j, lines.length - 1);
  }
  return { text: out.join("\n"), unresolved };
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sortedKeys = (o) => Object.keys(o).every((k, n, a) => n === 0 || a[n - 1] < k);
/** Paths whose both-sides difference is harmless because a generator rewrites
 *  them: package.json's test scripts come from tests/groups.json. */
const GENERATED_PATH = /^scripts\.test(:|$)/;

/** Three-way merge of two parsed JSON documents against their base. Returns
 *  {merged, conflicts}: `conflicts` lists the dotted paths changed
 *  differently on both sides (excluding generated paths, where OURS is kept
 *  for the generator to overwrite). A key present on only one side survives
 *  unless the other side deleted it from an unchanged base. */
export function mergeJson3(base, ours, theirs, isGenerated = (p) => GENERATED_PATH.test(p)) {
  const conflicts = [];
  const go = (b, o, t, p) => {
    if (same(o, t)) return o;
    if (same(b, o)) return t;
    if (same(b, t)) return o;
    if (isObj(o) && isObj(t)) {
      const bb = isObj(b) ? b : {};
      const res = {};
      const keys = [...Object.keys(o), ...Object.keys(t).filter((k) => !(k in o))];
      for (const k of keys) {
        const v = go(bb[k], o[k], t[k], p ? `${p}.${k}` : k);
        if (v !== undefined) res[k] = v;
      }
      // npm keeps dependency maps sorted; keep them sorted when both sides did.
      if (sortedKeys(o) && sortedKeys(t)) return Object.fromEntries(Object.keys(res).sort().map((k) => [k, res[k]]));
      return res;
    }
    if (!isGenerated(p)) conflicts.push(p || "(root)");
    return o;
  };
  return { merged: go(base, ours, theirs, ""), conflicts };
}

/** package.json texts (base may be empty for an add/add) -> merge result. */
export function mergePackageJson(baseText, oursText, theirsText) {
  const parse = (s) => (s && s.trim() ? JSON.parse(s) : {});
  const r = mergeJson3(parse(baseText), parse(oursText), parse(theirsText));
  return { text: JSON.stringify(r.merged, null, 2) + "\n", conflicts: r.conflicts };
}

// THE TIP'S LISTS, NOT THE BRANCH'S (research-ci row 6, 2026-12-04; #8583 retro c7404837003). sync-pr.mjs runs on
// the PR branch, so deploy.mjs's cureableConflicts reads the BRANCH's tools/lib/generated-paths.mjs. A path the tip
// has just made BUILT is not in that copy yet: js/roster.js left git at #8548, and four of six syncs launched at
// 06:18Z stopped on `CONFLICT (modify/delete): js/roster.js` (three of them on nothing else: 167 session-min,
// $5.25). These pure halves read the TIP's lists and name what to do on the branch BEFORE the merge, so the merge
// itself never sees the conflict:
//   remove    a path the tip lists as BUILT, ON_DEMAND or RETIRED and no longer tracks: take the tip's deletion
//             (`git rm`; ensure-built rebuilds a local copy from the merged sources).
//   takeTip   a path the tip lists as GENERATED that it still tracks: take the tip's copy (a side for the generator
//             to parse); the merge's own `npm run gen` (deploy.mjs regenerateDerived) re-derives it on the union.
// Only for paths the branch's own lists do not already cure (cureableConflicts handles those, with the finer cures
// for the partly generated files); never package.json, index.html or the ratchets, which are partly authored or
// measured, never wholly regenerated.
const LIST_NAMES = Object.freeze(["GENERATED_PATHS", "BUILT_PATHS", "ON_DEMAND_PATHS", "RETIRED_PATHS"]);
const NEVER_WHOLE = Object.freeze(["package.json", "index.html", "tests/data/ratchets.json"]);

/** The four path lists from generated-paths.mjs's SOURCE (as `git show <tip>:tools/lib/generated-paths.mjs` prints
 *  it), without importing it: `export const NAME = Object.freeze([ "a", "b" ]);`. A list it cannot find is []. */
export function pathListsFromSource(text) {
  const out = {};
  for (const name of LIST_NAMES) {
    const m = new RegExp(`export\\s+const\\s+${name}\\s*=\\s*Object\\.freeze\\(\\[([\\s\\S]*?)\\]\\)`).exec(String(text || ""));
    out[name] = m ? [...m[1].matchAll(/["']([^"'\n]+)["']/g)].map((x) => x[1]) : [];
  }
  return out;
}

/** What the branch takes from the tip before a sync merge. `conflicted`: the paths `git merge-tree` cannot merge;
 *  `tip` / `local`: pathListsFromSource shapes (the branch's may come from its imported module); `tipTracks(f)`:
 *  does the tip's tree hold f. Pure. → { remove: string[], takeTip: string[] } */
export function planTipCures({ conflicted = [], tip = {}, local = {}, tipTracks = () => false } = {}) {
  const has = (lists, names, f) => names.some((n) => (lists[n] || []).includes(f));
  const gone = ["BUILT_PATHS", "ON_DEMAND_PATHS", "RETIRED_PATHS"];
  const remove = [], takeTip = [];
  for (const f of [...new Set(conflicted)]) {
    if (NEVER_WHOLE.includes(f)) continue;
    if (has(tip, gone, f) && !has(local, gone, f) && !tipTracks(f)) remove.push(f);
    else if (has(tip, ["GENERATED_PATHS"], f) && !has(local, ["GENERATED_PATHS"], f) && tipTracks(f)) takeTip.push(f);
  }
  return { remove, takeTip };
}

// TESTS/GROUPS.JSON, STRUCTURALLY (#9590, from #9570 row 8). The file is authored (generated-paths.mjs keeps it off
// the cure lists) and `.gitattributes` forbids merge=union for JSON, so two PRs that each add a member to the same
// group, or each add a group, conflicted on adjacent lines and sync-pr stopped: 5 PRs in 3 CONTINUE sessions were
// cured by hand (`sed -i` by line number, a python heredoc). The edits are set edits, so a three-way merge by key
// with string lists merged as sets reconciles them; a scalar or object edited differently on both sides, or a side
// that does not parse, is still a real conflict and the sync stops as before.

/** Three-way merge of two string lists against their base: what either side removed from the base goes, what either
 *  side added stays. OURS keeps its order; an item only THEIRS added lands after its nearest predecessor in theirs
 *  that the result holds (else first). Lists both sides kept sorted stay sorted. */
export function mergeStringList3(base = [], ours, theirs) {
  const b = new Set(base), o = new Set(ours), t = new Set(theirs);
  const out = ours.filter((x) => !(b.has(x) && !t.has(x)));
  for (let i = 0; i < theirs.length; i++) {
    const x = theirs[i];
    if (b.has(x) || o.has(x)) continue;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) { const k = out.indexOf(theirs[j]); if (k >= 0) { at = k + 1; break; } }
    out.splice(at, 0, x);
  }
  const sorted = (a) => a.every((x, n) => n === 0 || a[n - 1] <= x);
  return sorted(ours) && sorted(theirs) ? [...out].sort() : out;
}

const isStrList = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");

/** groups.json texts (base may be empty for an add/add) → { text, conflicts } | { side, error }. `error`: a side does not
 *  parse or lacks a `groups` object (stop). `conflicts`: dotted paths edited differently on both sides (stop). */
export function mergeGroupsJson(baseText, oursText, theirsText) {
  const docs = [];
  for (const [side, s] of [["base", baseText], ["ours", oursText], ["theirs", theirsText]]) {
    if (side === "base" && !(s && s.trim())) { docs.push({}); continue; }
    let j;
    try { j = JSON.parse(s); } catch (e) { return { side, error: `${side} tests/groups.json does not parse: ${e.message}` }; }
    if (!isObj(j) || (side !== "base" && !isObj(j.groups))) return { side, error: `${side} tests/groups.json has no "groups" object` };
    docs.push(j);
  }
  const conflicts = [];
  const go = (b, o, t, p) => {
    if (same(o, t)) return o;
    if (same(b, o)) return t;
    if (same(b, t)) return o;
    if (isStrList(o) && isStrList(t) && (b === undefined || isStrList(b))) return mergeStringList3(b || [], o, t);
    if (isObj(o) && isObj(t)) {
      const bb = isObj(b) ? b : {};
      const res = {};
      for (const k of [...Object.keys(o), ...Object.keys(t).filter((k) => !(k in o))]) {
        const v = go(bb[k], o[k], t[k], p ? `${p}.${k}` : k);
        if (v !== undefined) res[k] = v;
      }
      return res;
    }
    conflicts.push(p || "(root)");
    return o;
  };
  const merged = go(docs[0], docs[1], docs[2], "");
  return { text: JSON.stringify(merged, null, 2) + "\n", conflicts };
}
