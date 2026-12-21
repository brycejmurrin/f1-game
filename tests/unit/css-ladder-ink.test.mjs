/* css-ladder-ink.test.mjs — the #7054 batch (#6548 items 9, 10, 12), pinned.
 *
 * 1. Z-INDEX LADDER. Every z-index >= 24 in css/ is a cross-sheet stacking
 *    decision, so it reads a `--z-*` rung of the one :root ladder in
 *    css/tokens.css; a bare number up there is how two sheets drift into the
 *    same slot unnoticed. Below 24 the values are local (#hud's 10 is pinned
 *    literal by camera-feel.test.mjs).
 * 2. CONSTANT INK. `--ink-on-accent` (#fff) and `--ink-black` (#000) are white
 *    on red and black shadows in EVERY theme: defined once in a bare :root and
 *    never redefined under a theme, accent or contrast selector. A theme that
 *    wants its own ink uses --text / --accent-ink instead.
 * 3. ONE SPELLING PER COLOUR. A literal written two ways (`rgba(0,0,0,.5)` and
 *    `rgba(0, 0, 0, 0.5)`) reads as two colours to a grep-based dedup plan.
 *
 * Run: node --test tests/unit/css-ladder-ink.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { sheets, colorForks } from "../../tools/check/tree-counts.mjs";

const all = sheets(); // comments stripped
const tokens = all.find((s) => s.name === "tokens.css").src;
const ladder = new Map([...tokens.matchAll(/(--z-[a-z0-9-]+)\s*:\s*(\d+)\s*;/g)].map((m) => [m[1], +m[2]]));

test("the --z-* ladder is one :root block of distinct, ascending rungs", () => {
  assert.ok(ladder.size >= 10, `ladder has ${ladder.size} rungs`);
  const blocks = [...tokens.matchAll(/([^{}]*)\{([^{}]*--z-[a-z0-9-]+\s*:[^{}]*)\}/g)];
  assert.deepEqual(blocks.map((b) => b[1].trim()), [":root"], "every --z-* rung lives in ONE bare :root block");
  const values = [...ladder.values()];
  assert.deepEqual(values, [...values].sort((a, b) => a - b), "rungs are listed bottom to top");
  assert.equal(new Set(values).size, values.length, "two rungs share a value");
  for (const v of values) assert.ok(v >= 24, `rung ${v} is below the ladder floor of 24`);
});

test("every z-index >= 24 in css/ reads a --z-* rung, and every rung read exists", () => {
  const literal = [], unknown = [];
  for (const { name, src } of all) {
    if (name === "tokens.css") continue;
    for (const m of src.matchAll(/z-index\s*:\s*([^;{}]+)/g)) {
      const v = m[1].trim().replace(/\s*!important$/, "");
      if (/^-?\d+$/.test(v) && +v >= 24) literal.push(`${name}: z-index ${v}`);
      const t = /^var\((--z-[a-z0-9-]+)\)$/.exec(v);
      if (t && !ladder.has(t[1])) unknown.push(`${name}: ${t[1]}`);
    }
  }
  assert.deepEqual(literal, [], "a cross-sheet z-index is a bare number; add or reuse a --z-* rung in css/tokens.css");
  assert.deepEqual(unknown, [], "a z-index reads a rung the ladder does not define");
});

test("--ink-on-accent and --ink-black are defined once, in :root, and no theme redefines them", () => {
  for (const [name, value] of [["--ink-on-accent", "#fff"], ["--ink-black", "#000"]]) {
    const defs = [];
    for (const { name: file, src } of all) {
      for (const m of src.matchAll(new RegExp(`([^{}]*)\\{[^{}]*${name}\\s*:\\s*([^;{}]+)`, "g"))) {
        defs.push({ file, selector: m[1].trim().split("\n").pop().trim(), value: m[2].trim() });
      }
    }
    assert.deepEqual(defs, [{ file: "tokens.css", selector: ":root", value }],
      `${name} must be defined exactly once, as ${value} in a bare :root`);
  }
});

test("no colour literal is written in two spellings", () => {
  const forks = [...colorForks()].filter(([, s]) => s.size > 1)
    // `rgba(6, 6, 10, var(--pause-scrim, .38))` defeats the literal regex (it stops at the
    // inner paren), so two DIFFERENT fallbacks read as one value: not a fork.
    .filter(([, s]) => ![...s].some((v) => v.includes("var(")))
    .map(([n, s]) => `${n} <- ${[...s].join(" | ")}`);
  assert.deepEqual(forks, [], "pick the spelling the tree already uses most");
});

/* #14004 member 1: label ink on an ACCENT FILL follows the WCAG pick
   (AppearanceOpts' --menu-accent-ink) through --ink-on-red; the constant white
   --ink-on-accent above stays for the non-accent surfaces. Rules are parsed into
   declaration maps and compared as data. */
const sheet = (n) => all.find((s) => s.name === n).src;
const rules = (src) => [...src.matchAll(/([^{}]*)\{([^{}]*)\}/g)].map((m) => ({
  sel: m[1].trim().split("\n").pop().trim(),
  decl: Object.fromEntries(m[2].split(";").map((d) => d.split(/:(.*)/s)).filter((d) => d.length > 1)
    .map(([k, v]) => [k.trim(), v.trim().replace(/\s+/g, " ")])),
}));
const rule = (file, sel) => rules(sheet(file)).find((r) => r.sel === sel)?.decl ?? null;

test("--ink-on-red follows --menu-accent-ink, falling back to the constant white", () => {
  const defs = all.flatMap(({ name, src }) => rules(src).filter((r) => "--ink-on-red" in r.decl)
    .map((r) => [name, r.sel, r.decl["--ink-on-red"]]));
  assert.deepEqual(defs, [["tokens.css", ":root", "var(--menu-accent-ink, var(--ink-on-accent))"]]);
});
test("#pm-resume takes the accent ink with no !important colour; OUTLINE goes back to --text", () => {
  assert.equal(rule("dialogs.css", "#pm-resume")?.color, "var(--ink-on-red)");
  const forced = all.flatMap(({ name, src }) => rules(src)
    .filter((r) => r.sel.includes("#pm-resume") && /!important/.test(r.decl.color ?? "")).map((r) => `${name}: ${r.sel}`));
  assert.deepEqual(forced, []);
  assert.equal(rule("dialogs.css", ':root[data-look-pause-style="outline"] #pausemenu #pm-resume')?.color, "var(--text)");
});
test("labels on a --red / --red-fill fill read --ink-on-red, not a fixed white or --text", () => {
  const got = [
    ["career.css", ".co-offer-tag"], ["hud.css", "#pc-exit"], ["hud.css", "#phone-rec-badge"],
    ["carsetup.css", ".cs-liv-ed-save"], ["data.css", ".dh-chip-next"], ["touch-controls.css", "#retired-card button"],
    ["garage-experience.css", '.cs-liv-editor [role="tab"][aria-selected="true"]:is(:active, :focus)'],
    ["garage-experience.css", '.cs-liv-editor [role="tab"][aria-selected="true"]:hover'],
  ].map(([f, sel]) => { const d = rule(f, sel) ?? {}; return [sel, d.background, d.color]; });
  assert.deepEqual(got.filter(([, bg, ink]) => !/^var\(--red(-fill)?\)$/.test(bg ?? "") || ink !== "var(--ink-on-red)"), []);
});

/* #14004 member 3: the idle rung of the five action buttons scales the FILL,
   never the element, so labels and borders keep full contrast. */
test("idle action buttons fade their background by --btn-a, not the whole element", () => {
  const all5 = rules(sheet("touch-controls.css"));
  const idle = all5.find((r) => r.sel === ":is(#btn-throttle, #btn-brake, #btn-boost, #btn-ot, #btn-aero)")?.decl;
  assert.deepEqual(idle, { background: "color-mix(in oklab, var(--btn-fill) calc(var(--btn-a) * 100%), transparent)" });
  const fades = all5.filter((r) => /#btn-(throttle|brake|boost|ot|aero)\b/.test(r.sel) && r.decl.opacity === "var(--btn-a)").map((r) => r.sel);
  assert.deepEqual(fades, [], "no rule fades a whole action button by --btn-a");
  const ids = ["#btn-throttle", "#btn-brake", "#btn-boost", "#btn-ot", "#btn-aero"];
  const own = ids.map((id) => { const d = all5.find((r) => r.sel === id)?.decl ?? {}; return [id, "--btn-fill" in d, "background" in d]; });
  assert.deepEqual(own, ids.map((id) => [id, true, false]), "each idle rule names --btn-fill and leaves background to the :is rule");
});

/* #14214 f40b: red TEXT reads --red-ink, never raw --red. Raw --red is 3.27:1 on
   the sheet plate (4.37:1 for tuner values on ember), under 4.5:1 for small
   text; tokens.css derives --red-ink for it (#8334). Only the `color` property
   is checked: borders, outlines, fills and accent-color stay on --red. This
   stands in for a stylelint rule (the repo has none). The one exemption is
   #title-car, whose colour feeds the title SVG art's currentColor strokes and
   gradient stops, not text. */
test("no `color: var(--red)` text declaration in css/ (red text reads --red-ink)", () => {
  const EXEMPT = ["title.css #title-car"];
  const hits = all.flatMap(({ name, src }) => rules(src)
    .filter((r) => /^var\(\s*--red\s*\)(\s*!important)?$/.test(r.decl.color ?? ""))
    .map((r) => `${name} ${r.sel}`));
  assert.deepEqual(hits, EXEMPT, "red text reads var(--red-ink); var(--red) stays for borders, rules and fills");
  const inks = all.flatMap(({ name, src }) => [...src.matchAll(/--red-ink\s*:\s*([^;]+);/g)].map((m) => `${name}: ${m[1].trim()}`));
  assert.deepEqual(inks, ["tokens.css: color-mix(in srgb, var(--red) 55%, var(--text))"], "--red-ink is defined once");
});

/* #14214 f40a: ONE scroll-thumb token. Every native thumb (a
   ::-webkit-scrollbar-thumb background, the first colour of scrollbar-color)
   reads var(--scroll-thumb). tokens.css defines the base once in :root; a
   scroller that deliberately differs sets the token on itself, and those are
   the pinned list below, so a new literal thumb colour cannot creep back in.
   .sf-scroll::before (components.css) is the ScrollFade position indicator, a
   drawn element and not a native thumb: it keeps var(--accent). */
test("every native scroll thumb reads var(--scroll-thumb), set in one place per context", () => {
  const flat = all.flatMap(({ name, src }) => rules(src).map((r) => ({ name, ...r })));
  const thumbs = flat.filter((r) => /::-webkit-scrollbar-thumb/.test(r.sel) && "background" in r.decl)
    .filter((r) => r.decl.background !== "var(--scroll-thumb)").map((r) => `${r.name} ${r.sel}: ${r.decl.background}`);
  assert.deepEqual(thumbs, [], "a ::-webkit-scrollbar-thumb background reads var(--scroll-thumb)");
  const colors = flat.filter((r) => "scrollbar-color" in r.decl && !/^var\(--scroll-thumb\) /.test(r.decl["scrollbar-color"]))
    .map((r) => `${r.name} ${r.sel}: ${r.decl["scrollbar-color"]}`);
  assert.deepEqual(colors, [], "scrollbar-color starts with var(--scroll-thumb)");
  const defs = flat.filter((r) => "--scroll-thumb" in r.decl).map((r) => `${r.name} ${r.sel}: ${r.decl["--scroll-thumb"]}`);
  assert.deepEqual(defs, [
    "carsetup.css #cs-tabs, #cs-options: color-mix(in oklab, var(--text) 38%, var(--carbon))",
    "dialogs.css #vsfriend :is(#vs-code-in, #vs-invite, #vs-answer-in, #vs-invite-in, #vs-answer): color-mix(in oklab, var(--steel) 55%, transparent)",
    "race-setup.css #ss-inner:not([data-pair=\"on\"]) > #ss-body: var(--plate-line)",
    "race-setup.css #ss-inner[data-pair=\"on\"] :is(#ss-cal, #ss-pool): var(--plate-line)",
    "race-setup.css #race-settings > .sheet:is([data-shape=\"tall\"], [data-page=\"on\"]): var(--plate-line)",
    "select.css #sel-inner:not([data-shape=\"tall\"]) #sel-preview-info: var(--plate-line)",
    "tokens.css :root: color-mix(in oklab, var(--text) 34%, transparent)",
  ], "the base token once in tokens.css :root, plus the named local contexts");
  assert.equal(rule("components.css", ".sf-scroll::before")?.background, "var(--accent)",
    "the ScrollFade indicator is drawn, not a native thumb, and keeps the accent");
});
