/* team-livery.test.mjs — one `livery:` per team, and every field it names is real.
 *
 * WHY THIS EXISTS. Two sessions each added a `livery:` block to the SAME team
 * records — one for the cover colour, one for the spine design. Git merged both
 * additions without a conflict, because they were separate lines in the same
 * object literal, and JavaScript resolves a duplicate key by keeping the LAST
 * one. Ferrari's and Mercedes' whole engine-cover design vanished silently:
 * no error, no warning, and the atlas simply painted the plain cover. It was
 * only caught by printing team.livery and not believing the earlier screenshot.
 *
 * That is a merge hazard, not a typo — it will happen again the next time two
 * sessions dress the same car — so the guard is on the SHAPE of the file rather
 * than on any particular team's design.
 *
 * Run: node --test tests/unit/team-livery.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadParts } from "../../tools/car/parts-sweep.mjs";
import { scanFile } from "../../tools/check/dup-keys.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { allocPerCall } from "../helpers/alloc-per-call.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { ROOT } from "../helpers/root.mjs";



const SRC = fs.readFileSync(path.join(ROOT, "js/data/teams.js"), "utf8");
const M = loadParts();

test("no team record declares `livery:` twice", () => {
  // Split on the id line so each chunk is one team's literal, then count.
  const chunks = SRC.split(/^ *id: "/m).slice(1);
  assert.ok(chunks.length >= 11, "team records not found — did the file shape change?");
  for (const chunk of chunks) {
    const id = chunk.slice(0, chunk.indexOf('"'));
    const n = (chunk.match(/^ *livery: \{/gm) || []).length;
    assert.ok(n <= 1, `team "${id}" declares livery: ${n} times — the LAST one wins and the others are silently dead`);
  }
});

test("the duplicate-key scanner knows what is and is not a duplicate", () => {
  // It found a real bug twice, and it was WRONG four times in one afternoon —
  // template literals read as objects, `//` in a URL truncating its line, a
  // blanked string turning `case "x":` into a key, and 132 getter/setter pairs
  // reported as duplicates. It is a parser now, and these are the cases each
  // of those bugs produced. A checker nobody trusts gets switched off.
  const keys = (src) => scanFile(src, "t.js").map((h) => h.key);

  assert.deepEqual(keys('const a = { x: 1, y: 2, x: 3 };'), ["x"], "the real thing");
  assert.deepEqual(keys('const a = { "p/q": 1, "p/q": 2 };'), ["p/q"], "string keys count too");
  assert.deepEqual(keys('const a = { x: 1 }; const b = { x: 2 };'), [], "two objects are not one");
  assert.deepEqual(keys('const a = { o: { x: 1 }, x: 2 };'), [], "nested is a different object");

  // Accessors: a get/set PAIR is legal and is how the G facade is written.
  assert.deepEqual(keys('const a = { get v() { return 1; }, set v(n) {} };'), [],
    "a getter and its setter share a key legally");
  assert.deepEqual(keys('const a = { get v() { return 1; }, get v() { return 2; } };'), ["v"],
    "two getters do collide");
  assert.deepEqual(keys('const a = { v: 1, get v() { return 2; } };'), ["v"],
    "a value beside an accessor collides");

  // The three scanner bugs, as source that used to trip them.
  assert.deepEqual(keys('const css = `tr:hover td { color: red; }\ntr:hover th { color: blue; }`;'), [],
    "a template literal is text, not an object");
  assert.deepEqual(keys('const a = { api: "https://x.example/a", list: (q) => `https://x.example/${q}` };'), [],
    "the // in a URL is not a comment");
  assert.deepEqual(keys('function f(k) { switch (k) { case "a": return 1; case "b": return 2; } }'), [],
    "switch labels are not keys");
  assert.deepEqual(keys('const re = /["\'`]/; const a = { x: 1, x: 2 };'), ["x"],
    "a regex literal full of quotes does not desync the parse");
});

test("no object literal in js/ declares the same key twice", () => {
  // The GENERAL case of the test above. The hazard is not about liveries: it is
  // that git merges two additions to one object literal without a conflict and
  // JavaScript keeps the last key, so whichever session wrote first loses its
  // work silently. It has happened twice — Ferrari and Mercedes, then Williams,
  // hours apart — so the whole tree is scanned rather than the one file that
  // caught it first.
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir)) {
      if (e === "three") continue;   // the vendored island is not ours to police
      const p = path.join(dir, e);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (e.endsWith(".js")) hits.push(...scanFile(fs.readFileSync(p, "utf8"), path.relative(ROOT, p)));
    }
  };
  walk(path.join(ROOT, "js"));
  assert.deepEqual(hits.map((h) => `${h.file}:${h.line} \`${h.key}\` (first at ${h.first})`), []);
});

test("every livery field a team names is one the renderer knows", () => {
  // A DELIBERATE SECOND COPY of the list Liveries.forTeam copies, so adding a
  // key there does not silently make a team's field live — it has to be
  // acknowledged here too, with the reason.
  //   sideTint (2026-09-09): the SPINE SIDE band designs' own colour. The
  //   flank is a SECOND zone — under a saddle, spineTint paints the surface
  //   these bands sit ON — so one field could not serve both, and a player
  //   who picked a colour for the band was getting a derived one instead.
  //   spineTint (2026-09-09): the SPINE TOP band's own colour. Aston Martin's
  //   launch car is a dark band on a body-green cover, and the band's old
  //   colour was stripe||accent — that team's accent is lime, and `stripe`
  //   would have darkened the nose as well.
  //   saddleTint / coverBind / finHandoff (2026-09-09): optional cover-anatomy
  //   tints and coupling enums — painters + mesh consume them.
  //   bodySplit (2026-09-09): Cadillac's black/white L/R body. Car3D.applyBodySplit
  //   recolours paint verts by sign(x); absent means today's single c1 body.
  //   ridgeTint / airboxTint folded into spineTint / cover (2026-09-10).
  //   rearWing / wingCarbon (2026-10-03): already in Liveries.FIELDS, now
  //   NAMED by teams — the SF-26's black rear wing (its c2 is white) and the
  //   VCARB 03's bare-carbon flaps. Both are read by Car3D.build.
  //   lower (2026-10-03): the body below the sidepod line in a second colour
  //   (CarShade.lowerZone) — the MCL40's anthracite, the VF-26's black.
  //   upper (2026-10-14): the body ABOVE that line (CarShade.upperZone) — the
  //   W17's silver upper-chassis band over a black PRIMARY.
  const KNOWN = new Set(["cover", "finStyle", "finBadge", "finShape", "finArt", "fin",
    "sideTint", "spineHeight", "spineLogo", "spineSide", "spineTint", "saddleTint",
    "coverBind", "finHandoff", "tcam", "coverVents", "stripe",
    "noseStripe", "accent", "nose", "pod", "wing", "halo", "logo", "logo2", "logo3",
    "finish", "numFont", "sponsors", "bodySplit", "rearWing", "wingCarbon", "lower", "upper"]);
  for (const t of M.Teams.LIST) {
    if (!t.livery) continue;
    for (const k of Object.keys(t.livery)) {
      // Liveries.forTeam copies a fixed key list onto the default; a field
      // outside it is dead weight that reads as if it were doing something.
      assert.ok(KNOWN.has(k), `team "${t.id}" livery names "${k}", which forTeam does not copy`);
    }
    if (t.livery.spineHeight) {
      assert.ok(M.Car3D.SPINE_HEIGHT_IDS.includes(t.livery.spineHeight),
                `team "${t.id}" spineHeight "${t.livery.spineHeight}" is not a Car3D id`);
    }
    if (t.livery.finShape) {
      assert.ok(M.Car3D.FIN_SHAPE_IDS.includes(t.livery.finShape),
                `team "${t.id}" finShape "${t.livery.finShape}" is not a Car3D id`);
    }
  }
});

/* ── The paint editor's field list, in the three places it is spelled ──────────
 *
 * WHY. "Customize a copy" (⧉ on a stock scheme) built its draft from a
 * hand-written key list, and that list had drifted from the edit-in-place one
 * by eight fields: finStyle, finBadge, spineLogo, finShape, tcam, coverVents,
 * spineHeight, spineSide. Nothing failed loudly. `pillRow` falls back to its
 * own `dflt` when a key is missing, so the editor cheerfully showed STANDARD
 * and NONE, and the save writes a field only when it differs from that default
 * — so the copy was saved WITHOUT them. Every team sets finShape "none" and
 * spineHeight "dorsal", so copying a team's own paint job handed back a car
 * with a shark fin and a flat spine, with the editor agreeing it was right.
 *
 * The same key list is spelled three times — the editor's draft tables, the
 * save's `if (d.x ...)` chain, and Liveries.forTeam's copy list — so the guard
 * is that the three agree, and that the editor has exactly ONE draft builder.
 */
const SHEET = fs.readFileSync(path.join(ROOT, "js/garage/setup-sheet.js"), "utf8");
const LIVERIES_SRC = fs.readFileSync(path.join(ROOT, "js/car/liveries.js"), "utf8");
const CUSTOM_LIV_SRC = fs.readFileSync(path.join(ROOT, "js/car/custom-liveries.js"), "utf8");
const GAME = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");

const listFrom = (src, re) => {
  const m = src.match(re);
  assert.ok(m, "field list not found — did the file shape change? " + re);
  return new Set(m[1].match(/"([A-Za-z0-9]+)"/g).map((q) => q.slice(1, -1)));
};

test("the paint editor builds every draft through one constructor", () => {
  // Three doors — new, edit, copy — and none of them may hand-roll a literal.
  const literals = SHEET.match(/csLivDraft = \{/g) || [];
  assert.equal(literals.length, 0,
    "a csLivDraft object literal is back; build it with livDraftFrom() so the " +
    "three doors cannot drift apart again");
  // livDraftFromOwn (a door that starts from the team's own scheme) is livDraftFrom plus the
  // brand mark seed, so it is the same constructor.
  const doors = (SHEET.match(/csLivDraft = [^;]*;/g) || []).filter((a) => /livDraftFrom(Own)?\(/.test(a));
  assert.equal(doors.length, 3, "expected exactly three draft doors (new, edit, copy): " + doors.join(" | "));
  const own = SHEET.slice(SHEET.indexOf("function livDraftFromOwn("), SHEET.indexOf("function livDraftTo("));
  assert.match(own, /const d = livDraftFrom\(src, name\);/, "livDraftFromOwn builds through livDraftFrom");
});

test("the editor's draft table and forTeam name the same fields", () => {
  // TWO independent spellings are left. The save and the live preview used to
  // be the third and fourth; both now derive from these tables through
  // livDraftTo (guarded below), so the only list that can still drift on its
  // own is Liveries.forTeam's — the one that copies a team's `livery:` block
  // onto its default scheme.
  const colors = listFrom(SHEET, /const LIV_DRAFT_COLORS = \[([\s\S]*?)\];/);
  const pills = new Set((SHEET.match(/const LIV_DRAFT_PILLS = \{([\s\S]*?)\};/)[1]
    .match(/([A-Za-z0-9]+):/g) || []).map((k) => k.replace(":", "")));
  const draft = new Set([...colors, ...pills]);
  // The list is `Liveries.FIELDS` now, not an inline array in forTeam: it was
  // being hand-copied into the shot tools and the copies drifted (render-car
  // carried 23 of 33), so it got a name and got published. forTeam consuming it
  // is asserted separately in car-multi-shot-tools; here we only need its
  // members.
  const copied = listFrom(LIVERIES_SRC, /const FIELDS = \[([\s\S]*?)\];/);
  const diff = (a, b) => [...a].filter((k) => !b.has(k)).sort();
  assert.deepEqual(diff(copied, draft), [], "forTeam copies fields the editor cannot show");
  assert.deepEqual(diff(draft, copied), [], "the editor drafts fields forTeam drops from a team default");
});

/* ── A dangling livery id must land on the team's car, not a bare pair of colours ── */

test("forTeam's default entry carries the team's whole livery block", () => {
  // resolveLivery() now falls back to list[0] when a stored id no longer
  // resolves (a garage file naming a custom livery whose array did not come
  // with it). That is only correct while list[0] IS the team's own scheme.
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(LIVERIES_SRC + "\n;globalThis.__L = Liveries;", ctx);
  const L = ctx.__L;
  for (const t of M.Teams.LIST) {
    if (!t.livery) continue;
    const first = L.forTeam(t)[0];
    assert.equal(first.id, "default", `team "${t.id}": list[0] is not the team default`);
    for (const k of Object.keys(t.livery)) {
      assert.deepEqual(first[k], t.livery[k],
        `team "${t.id}": forTeam's default drops "${k}", so a dangling id would repaint the car`);
    }
  }
});

test("resolveLivery falls back through the team's own list", () => {
  assert.match(GAME, /CustomLiveries\.create\(\{\s*store\s*\}\)/,
    "game.js must wire CustomLiveries.create({ store })");
  assert.match(CUSTOM_LIV_SRC, /const list = getLiveries\(team\);/,
    "resolveLivery must load the team's livery list");
  assert.match(CUSTOM_LIV_SRC, /list\.find\(\(l\) => l\.id === getLiveryId\(team\.id\)\) \|\| list\[0\]/,
    "resolveLivery must fall back to the team's default entry — a bare " +
    "{ c1, c2 } literal drops finShape/spineHeight/spineSide and regrows the fin");
});

test("resolveLivery and the live preview keep every editor tint", () => {
  // Aston's launch car authors spineTint; dropping it in resolveLivery painted
  // stripe||accent (lime) on the crown band. Editor tints must reach the atlas,
  // and both paths now go through ONE field list (pickLivery / LIVERY_FIELDS),
  // so a tint is on the car iff it is in that list and both paths call it.
  // The four RETIRED keys (crestInk / plateInk / ridgeTint / airboxTint) are
  // folded or dropped by migratePaint and must not be in the list at all.
  const fields = CUSTOM_LIV_SRC.match(/const LIVERY_FIELDS = \[([\s\S]*?)\];/);
  assert.ok(fields, "LIVERY_FIELDS is gone from js/car/custom-liveries.js");
  for (const k of ["spineTint", "sideTint", "sunTint", "bandTint2", "plateTint",
    "saddleTint", "coverBind", "finHandoff"]) {
    assert.match(fields[1], new RegExp('"' + k + '"'), `LIVERY_FIELDS must carry ${k}`);
  }
  for (const k of ["crestInk", "plateInk", "ridgeTint", "airboxTint"]) {
    assert.equal(fields[1].includes('"' + k + '"'), false,
      `LIVERY_FIELDS must not carry the retired key ${k}`);
  }
  // …and it is the SAME SET as the published list it copies. Naming the rows
  // one at a time above could only catch the rows someone thought to name:
  // `bodySplit` shipped on Cadillac, was listed by the editor and painted by
  // Car3D, and was absent here for nine days because no assertion compared the
  // two lists. Every field Liveries.FIELDS publishes reaches the car through
  // resolveLivery, or it does not reach it at all.
  const published = listFrom(LIVERIES_SRC, /const FIELDS = \[([\s\S]*?)\];/);
  const picked = listFrom(CUSTOM_LIV_SRC, /const LIVERY_FIELDS = \[([\s\S]*?)\];/);
  const missing = [...published].filter((k) => !picked.has(k)).sort();
  const extra = [...picked].filter((k) => !published.has(k)).sort();
  assert.deepEqual(missing, [], "LIVERY_FIELDS drops fields Liveries.FIELDS publishes");
  assert.deepEqual(extra, [], "LIVERY_FIELDS names fields Liveries.FIELDS does not");
  // …and every read path folds a stored file's retired keys exactly once.
  // The draft result is memoised per draft object (livery-design.test.mjs pins that), still migrate-then-pick.
  assert.match(CUSTOM_LIV_SRC, /val: pickLivery\(migrateLivery\(livDraftOverride\.liv\)\)/,
    "draft resolveLivery must migrate, then resolve through pickLivery");
  assert.match(CUSTOM_LIV_SRC, /pickLivery\(migrateLivery\(liv\)\)/,
    "cached resolveLivery must migrate, then resolve through pickLivery");
  assert.match(SHEET, /id:\s*"default"/,
    "livePreviewDraft must set id:\"default\" so brand plates stay on while editing");
  assert.equal(/colorRow\("CREST INK"/.test(SHEET), false, "CREST INK row must be gone");
  assert.equal(/colorRow\("PLATE NUMBER"/.test(SHEET), false, "PLATE NUMBER row must be gone");
  assert.equal(/colorRow\("RIDGE"/.test(SHEET), false, "RIDGE row must be gone");
  assert.equal(/colorRow\("AIRBOX"/.test(SHEET), false, "AIRBOX row must be gone");
  const draft = listFrom(SHEET, /const LIV_DRAFT_COLORS = \[([\s\S]*?)\];/);
  for (const k of ["crestInk", "plateInk", "ridgeTint", "airboxTint"])
    assert.equal(draft.has(k), false, `LIV_DRAFT_COLORS must not list ${k}`);
});

/* ── The reverse conversion, and the sheet that has to explain itself ────────
 *
 * livDraftTo() replaced the last two hand-written copies of the field list —
 * the save's `if (d.x && d.x !== <default>)` chain and livePreviewDraft's
 * object literal. Those two mattered more than the three above them: one built
 * the car you LOOK at while dragging a colour and the other built the livery
 * you GET when you press SAVE & FIT, so a drift between them is a garage that
 * lies to you rather than one that merely forgets a field.
 */
test("the save and the live preview both convert through livDraftTo", () => {
  assert.equal((SHEET.match(/livDraftTo\(d, false\)/g) || []).length, 1, "the save must convert through livDraftTo");
  assert.equal((SHEET.match(/livDraftTo\(d, true\)/g) || []).length, 1, "the live preview must convert through livDraftTo");
  // The shapes those two used to be spelled as. Either coming back means the
  // list has been forked again.
  assert.equal(/if \(d\.[A-Za-z0-9]+\) liv\.[A-Za-z0-9]+ = hexToRgb/.test(SHEET), false,
    "a hand-written save chain is back — extend livDraftTo instead");
  assert.equal(/liv: \{ c1: hexToRgb\(d\.c1\)/.test(SHEET), false,
    "a hand-written preview literal is back — extend livDraftTo instead");
});

test("continuous colour input coalesces expensive 3D preview rebuilds", () => {
  assert.match(SHEET, /let _livPreviewTimer\s*=\s*null/);
  assert.match(SHEET, /function scheduleLivPreview\(team,\s*d\)/);
  assert.match(SHEET, /clearTimeout\(_livPreviewTimer\)/,
    "a newer colour input must replace the pending rebuild");
  assert.match(SHEET, /_livPreviewTimer\s*=\s*setTimeout\([^]*?livePreviewDraft\(team,\s*d\)/,
    "the expensive mesh invalidation must be trailing, not one rebuild per input event");
  assert.match(SHEET, /function flushLivPreview\([^]*?livePreviewDraft\(/,
    "the colour input's final change needs a synchronous flush");
  const apply = SHEET.slice(SHEET.indexOf("const applyPreview"), SHEET.indexOf("// MATCHING PALETTE"));
  assert.match(apply, /defer3d\s*\?\s*scheduleLivPreview\(team,\s*d\)\s*:\s*livePreviewDraft\(team,\s*d\)/);
  assert.match(SHEET, /inp\.oninput\s*=\s*\(\)\s*=>[^]*?applyPreview\(true[,)]/);   // #13027 m1: a tick also names its slot
  assert.match(SHEET, /inp\.onchange\s*=\s*\(\)\s*=>\s*\{\s*applyPreview\(\);\s*flushLivPreview\(\);/,
    "finish the undo gesture and synchronously flush the final colour");
  assert.match(SHEET, /function endLivPreview\(team\)\s*\{[^]*?cancelLivPreview\(\)/);
});

test("every row in the paint editor says what it paints", () => {
  // The sheet's labels name colours, not surfaces, and two of them invert the
  // field names they carry (ACCENT is `c2`, DETAIL is `accent`). The hint is
  // the only thing in the UI that answers "what does this change?", so a row
  // added without one is a row nobody can use.
  const hinted = new Set((SHEET.match(/const LIV_ROW_HINT = \{([\s\S]*?)\n\};/)[1]
    .match(/^\s{2}([A-Za-z0-9]+):/gm) || []).map((k) => k.trim().replace(":", "")));
  const rows = new Set([...SHEET.matchAll(/(?:color|pill)Row\("[^"]*",\s*"([A-Za-z0-9]+)"/g)].map((m) => m[1]));
  // The mark rows are named by LiveryTex.markSlots, not literally here.
  for (const k of ["logo", "logo2", "logo3"]) rows.add(k);
  const missing = [...rows].filter((k) => !hinted.has(k)).sort();
  assert.deepEqual(missing, [], "editor rows with no LIV_ROW_HINT entry");
});

// The car STUDIO (tools/carview.html — render-car.mjs, the car-shot workflow)
// builds the livery it shoots from Liveries.FIELDS, the same list the game's
// resolveLivery copies. A hand copy there had drifted ten fields short
// (bodySplit, lower, sponsors, ...), so studio shots silently showed a car the
// game never builds — a two-tone `lower` rendered as single-colour.
test("the car studio passes every livery field the game does", () => {
  const html = fs.readFileSync(path.join(ROOT, "tools/carview.html"), "utf8");
  const fn = html.slice(html.indexOf("function resolveLiv(team)"), html.indexOf("function resolveLivOver(team)"));
  assert.match(fn, /for \(const f of Liveries\.FIELDS\) o\[f\] = /, "resolveLiv copies Liveries.FIELDS");
  assert.doesNotMatch(fn, /stripe: l\.stripe \|\| null/, "no hand-copied field list");
});

// M26: MY TEAM's livery goes through Teams.sanitizeCustom; its enum pills index plain tables (finOf, NUM_FONTS,
// FINISH_SURFACE), so "constructor" must never survive and, with those tables loaded, only real ids do.
test("sanitizeCustom keeps only real finShape / numFont / finish ids", () => {
  const T = M.Teams;
  const run = (livery) => JSON.parse(JSON.stringify(T.sanitizeCustom({ livery }).livery));
  const bad = run({ finShape: "constructor", numFont: "__proto__", finish: "toString" });
  for (const k of ["finShape", "numFont", "finish"]) assert.equal(Object.hasOwn(bad, k), false, k + " dropped");
  const unknown = run({ finShape: "no-such-fin", numFont: "no-such-font", finish: "no-such-finish" });
  for (const k of ["finShape", "numFont", "finish"]) assert.equal(Object.hasOwn(unknown, k), false, k + " not a real id");
  const good = run({ finShape: M.Car3D.FIN_SHAPE_IDS[0], numFont: M.LiveryTex.NUM_FONT_IDS[0], finish: "gloss" });
  assert.deepEqual(Object.keys(good).sort(), ["finShape", "finish", "numFont"], "real ids pass");
});

// #2796 (5): the zone finish rows (pod/fin/mirror/cover/wing/halo) store a finish id or "inherit"; an unknown id was
// saved and the editor then showed no selected chip.
test("sanitizeCustom keeps only real zone-finish ids (inherit, gloss or a FINISH_SURFACE key)", () => {
  const T = M.Teams;
  const run = (livery) => JSON.parse(JSON.stringify(T.sanitizeCustom({ livery }).livery));
  const zones = ["podFinish", "finFinish", "mirrorFinish", "coverFinish", "wingFinish", "haloFinish"];
  const ok = ["inherit", "gloss"].concat(Object.keys(M.Car3D.FINISH_SURFACE));
  for (const k of zones) {
    assert.equal(Object.hasOwn(run({ [k]: "no-such-finish" }), k), false, k + " unknown id dropped");
    assert.equal(Object.hasOwn(run({ [k]: "constructor" }), k), false, k + " prototype name dropped");
    for (const id of ok) assert.equal(run({ [k]: id })[k], id, k + " keeps " + id);
  }
});

test("My Team livery adapters stay within the active slot and invalidate cache without a store write", () => {
  let active = true, selected = 0, revision = 1, refused = false;
  const global = new Map([["livery.custom", "gp"], ["livery.custom.custom", [{ id: "gp", c1: [0,1,0], c2: [0,1,0] }]]]);
  const slots = [
    new Map([["livery.custom", "a"], ["livery.custom.custom", [{ id: "a", c1: [1,0,0], c2: [1,0,0] }]]]),
    new Map([["livery.custom", "b"], ["livery.custom.custom", [{ id: "b", c1: [0,0,1], c2: [0,0,1] }]]]),
  ];
  const store = { rev: 0, get: (key, fallback) => global.get(key) ?? fallback, set(key, value) { global.set(key, value); this.rev++; return true; },
    write(key, value) { return { ok: this.set(key, value), durable: true }; } };
  const ctx = vm.createContext({ Career: {
    inCareer: () => active, data: () => ({ flavour: "myteam" }), identityRevision: () => revision,
    identityValue: (key, fallback) => slots[selected].get(key) ?? fallback,
    setIdentityValue(key, value) { if (refused) return false; slots[selected].set(key, value); revision++; return true; },
  } });
  vm.runInContext(LIVERIES_SRC, ctx);
  const Custom = vm.runInContext(CUSTOM_LIV_SRC + ";CustomLiveries", ctx), api = Custom.create({ store });
  const team = { id: "custom", color: [1,1,1], color2: [0,0,0] };
  assert.equal(api.resolveLivery(team).id, "a");
  // getLiveryId keeps its key (#15553), never the value: every step below must be seen on the next call.
  assert.equal(api.getLiveryId("custom"), "a");
  selected = 1; revision++;
  assert.equal(api.resolveLivery(team).id, "b"); assert.equal(store.rev, 0);
  assert.equal(api.getLiveryId("custom"), "b");
  assert.equal(api.saveLiveryId("custom", "default"), true);
  assert.equal(api.resolveLivery(team).id, "default");
  assert.equal(api.getLiveryId("custom"), "default");
  refused = true;
  assert.equal(api.saveLiveryId("custom", "gp"), false);
  assert.equal(api.setCustomLiveries("custom", []), false);
  assert.equal(global.get("livery.custom"), "gp");
  assert.equal(global.get("livery.custom.custom").length, 1);
  active = false;
  assert.equal(api.resolveLivery(team).id, "gp", "leaving career restores global paint despite unchanged store.rev");
  assert.equal(api.saveLiveryId("ferrari", "red"), true, "other team paint still uses its ordinary GP store");
  assert.equal(global.get("livery.ferrari"), "red");
  assert.equal(api.getLiveryId("ferrari"), "red");
  global.set("livery.custom", "outside");   // another tab
  assert.equal(api.getLiveryId("custom"), "outside");
});

test("carbon moving flap color overrides hidden wing paint and paint returns when toggled back", () => {
  const ctx = vm.createContext({ Log: { info() {} } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/car/car-materials.js"), "utf8"), ctx, { filename: absSrc("js/car/car-materials.js") });
  vm.runInContext(LIVERIES_SRC, ctx);
  const Custom = vm.runInContext(CUSTOM_LIV_SRC + ";CustomLiveries", ctx);
  const liv = Custom.create({ store: { rev: 0, get: (_, fallback) => fallback, set() {} } });
  const team = { id: "test", color: [0, 0, 1], color2: [1, 0, 0] };
  liv.livDraftOverride = { teamId: "test", liv: { c1: [0,0,1], c2: [1,0,0], wing: [1,0,0], wingCarbon: "carbon" } };
  assert.deepEqual(Array.from(liv.wingColorOf(team)), [.055, .056, .062]);
  liv.livDraftOverride = { teamId: "test", liv: { c1: [0,0,1], c2: [1,0,0], wing: [1,0,0], wingCarbon: "paint" } };
  assert.deepEqual(Array.from(liv.wingColorOf(team)), [1, 0, 0]);
});

for (const missingSource of [false, true]) test(`saving a custom edit ${missingSource ? "keeps both drafts after another tab replaced its source" : "replaces its existing row and focuses the fitted livery"}`, () => {
  const sheet = fs.readFileSync(path.join(ROOT, "js/garage/setup-sheet.js"), "utf8");
  const old = { id: "old", name: "Original", c1: [1, 0, 0], c2: [0, 0, 1] };
  const sibling = { ...old, id: "other_tab_new", name: "Other tab edit" };
  const disk = new Map([["livery.mclaren", "old"], ["livery.custom.mclaren", [missingSource ? sibling : old]]]);
  const dom = makeDom(), container = dom.document.createElement("div");
  const team = { id: "mclaren", color: [1, 0, 0], color2: [0, 0, 1] };
  const draft = { name: "My edited paint", c1: "#123456", c2: "#abcdef", finish: "chrome" };
  const ctx = vm.createContext({ Teams: { LIST: [team] }, Liveries: { forTeam: () => [] },
    store: { rev: 0, get: (k, d) => disk.has(k) ? disk.get(k) : d, set(k, v) { disk.set(k, v); this.rev++; return true; } },
    container, team, livSaveIds: new WeakMap(), G: { teamIdx: 0, soundOn: false }, save: {}, csLivTeamId: team.id,
    csLivEditId: "old", csLivCreating: true, csLivDraft: draft, d: draft,
    hexToRgb: (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255),
    livIdCounter: () => "new", endLivPreview() {},
    // A save ends through discardLivDraft (#10168 G3); the team-changed exit also calls it, but saves nothing (asserted below).
    discardLivDraft() { ctx.csLivCreating = false; ctx.csLivDraft = null; ctx.csLivTeamId = null; },
    buildSetup() {
      container.replaceChildren();
      const fitted = dom.document.createElement("button"); fitted.dataset.csLivery = disk.get("livery.mclaren");
      fitted.setAttribute("data-cs-livery", fitted.dataset.csLivery); container.appendChild(fitted);
    } });
  const custom = fs.readFileSync(path.join(ROOT, "js/car/custom-liveries.js"), "utf8");
  const fields = sheet.slice(sheet.indexOf("const LIV_DRAFT_COLORS"), sheet.indexOf("function csTabId"));
  vm.runInContext(custom + '\nconst customLiv = CustomLiveries.create({store}); const {getLiveries,getLiveryId} = customLiv;\n'
    + fields + '\n' + fnSource(sheet, "const focusFitted = () => {") + '\n'
    + sheet.slice(sheet.indexOf("const serialize = "), sheet.indexOf("save.onclick = () => {"))
    + fnSource(sheet, "save.onclick = () => {") + '\nsave.onclick();', ctx);
  const rows = disk.get("livery.custom.mclaren"), selected = disk.get("livery.mclaren");
  assert.equal(selected, "custom_new");
  assert.ok(rows.some((l) => l.id === selected), "fitted selection must name a stored row");
  assert.equal(rows.find((l) => l.id === selected).name, draft.name);
  assert.equal(rows.find((l) => l.id === selected).finish, "chrome");
  assert.deepEqual(rows.map((l) => l.id), missingSource ? [sibling.id, selected] : [selected]);
  if (missingSource) assert.equal(rows[0].name, sibling.name, "other tab's work survives");
  assert.equal(ctx.csLivCreating, false); assert.equal(ctx.csLivDraft, null); assert.equal(ctx.csLivTeamId, null);
  assert.equal(dom.document.activeElement.dataset.csLivery, selected);
});

test("an edited retry after a failed save (fit and rollback both refused) mints a fresh id (#11330 H6)", () => {
  const sheet = fs.readFileSync(path.join(ROOT, "js/garage/setup-sheet.js"), "utf8");
  const disk = new Map([["livery.mclaren", "default"], ["livery.custom.mclaren", []]]);
  let refuse = true, n = 0, retries = 0;
  const dom = makeDom(), container = dom.document.createElement("div");
  const team = { id: "mclaren", color: [1, 0, 0], color2: [0, 0, 1] };
  const draft = { name: "First paint", c1: "#123456", c2: "#abcdef" };
  const ctx = vm.createContext({ Teams: { LIST: [team] }, Liveries: { forTeam: () => [] },
    // The list write lands; the fit write and the rollback list write are refused.
    store: { rev: 0, get: (k, d) => disk.has(k) ? disk.get(k) : d,
      set(k, v) { if (refuse && (k === "livery.mclaren" || disk.get(k)?.length)) return false; disk.set(k, v); this.rev++; return true; } },
    container, team, livSaveIds: new WeakMap(), G: { teamIdx: 0, soundOn: false }, save: {}, csLivTeamId: team.id,
    csLivEditId: null, csLivCreating: true, csLivDraft: draft, d: draft,
    hexToRgb: (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255),
    livIdCounter: () => String(++n), endLivPreview() {}, retrySave() { retries++; },
    discardLivDraft() { ctx.csLivCreating = false; ctx.csLivDraft = null; ctx.csLivTeamId = null; },
    buildSetup() { container.replaceChildren(); } });
  const custom = fs.readFileSync(path.join(ROOT, "js/car/custom-liveries.js"), "utf8");
  const fields = sheet.slice(sheet.indexOf("const LIV_DRAFT_COLORS"), sheet.indexOf("function csTabId"));
  vm.runInContext(custom + '\nconst customLiv = CustomLiveries.create({store}); const {getLiveries,getLiveryId} = customLiv;\n'
    + fields + '\n' + fnSource(sheet, "const focusFitted = () => {") + '\n'
    + sheet.slice(sheet.indexOf("const serialize = "), sheet.indexOf("save.onclick = () => {"))
    + fnSource(sheet, "save.onclick = () => {"), ctx, { filename: absSrc("js/car/custom-liveries.js") });
  ctx.save.onclick();
  assert.equal(retries, 1);
  const first = ctx.livSaveIds.get(draft).id;
  assert.deepEqual(disk.get("livery.custom.mclaren").map((l) => l.id), [first], "the failed save's row stays stored");
  ctx.save.onclick();
  assert.equal(ctx.livSaveIds.get(draft).id, first, "an unedited retry reuses the candidate");
  draft.c1 = "#ff0000"; refuse = false;
  ctx.save.onclick();
  const fitted = disk.get("livery.mclaren"), rows = disk.get("livery.custom.mclaren");
  assert.notEqual(fitted, first, "the edited retry must not reuse the id naming the old paint");
  assert.deepEqual(rows.find((l) => l.id === first).c1, [0x12 / 255, 0x34 / 255, 0x56 / 255], "the stale row keeps its own paint");
  assert.deepEqual(rows.find((l) => l.id === fitted).c1, [1, 0, 0]);
});

// #15553 m2: the player's car asks for the fitted id every frame. The KEY is kept; the value must stay live.
test("a warm getLiveryId allocates no string (#15553)", () => {
  // Several teams in turn: with one literal id V8 folds the join away and the old code passes too.
  for (const model of ["", "f2"]) {
    const r = allocPerCall(`(() => { const m = new Map(), store = { get: (k, d) => m.get(k) ?? d, write(k, v) { m.set(k, v); return { ok: true }; } };
      const api = CustomLiveries.create({ store, model: ${JSON.stringify(model)} });
      const ids = ["ferrari", "mclaren", "mercedes", "custom"];
      for (const id of ids) api.saveLiveryId(id, "red");
      return (i) => { if (api.getLiveryId(ids[i & 3]) !== "red") throw new Error("wrong livery"); }; })()`, { prelude: [path.join(ROOT, "js/car/custom-liveries.js")] });
    assert.equal(r.gcInside, false, "a GC landed inside every window: the measurement is void");
    assert.equal(r.bytesPerCall, 0, `getLiveryId (model "${model}") allocates ${r.bytes} B over 20000 calls`);
  }
});
