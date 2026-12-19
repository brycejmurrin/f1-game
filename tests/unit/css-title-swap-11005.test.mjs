/* #11005 (Gemini R11 G311/G312/G314): Title SIDE: SWAP and WIDTH lost to later cascade layers, and the
   photo-frame stage had no focus ring under forced-colors. A static cascade read: layer order from
   css/tokens.css, then specificity, then source order, over css-flat's resolved rules. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { flatRules } from "./css-flat.mjs";

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const LAYERS = read("css/tokens.css").match(/@layer ([a-z, ]+);/)[1].split(/,\s*/);
const at = (chain) => [].concat(chain).join(" ");
const layerOf = (chain) => (at(chain).match(/@layer ([a-z-]+)/) || [])[1];
/** One record per selector of a list: specificity is per complex selector, never summed. */
const splitList = (sel) => { const out = []; let d = 0, from = 0; for (let k = 0; k < sel.length; k++) { const c = sel[k]; if (c === "(" || c === "[") d++; else if (c === ")" || c === "]") d--; else if (c === "," && !d) { out.push(sel.slice(from, k).trim()); from = k + 1; } } out.push(sel.slice(from).trim()); return out; };
const sheet = (f) => flatRules(read(f)).flatMap(([chain, sel, decls], i) => (sel ? splitList(sel) : []).map((one) => ({ f, i, at: at(chain), layer: layerOf(chain), sel: one, decls })));
const prop = (r, p) => { for (const d of [...r.decls].reverse()) { const m = d.match(/^([-\w]+)\s*:\s*(.*)$/); if (m && m[1] === p) return m[2]; } return null; };

/** How many times a global regex hits a selector string. */
const count = (s, re) => [...s.matchAll(re)].length;
/** [ids, classes/attrs/pseudo-classes, types]; :where() counts zero, :is()/:not()/:has() take their argument. */
function spec(sel) {
  let s = sel.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, "");
  s = s.replace(/:(?:is|not|has)\(((?:[^()]|\([^()]*\))*)\)/g, " $1 ");
  s = s.replace(/"[^"]*"/g, "");
  const ids = count(s, /#[\w-]+/g);
  const cls = count(s, /\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g);
  const types = count(s.replace(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|::?[\w-]+/g, " "), /(^|[\s>+~])[a-z][\w-]*/gi);
  return [ids, cls, types];
}
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
/** The winner among rules that match the same element: layer, then specificity, then order. */
const beats = (a, b) => {
  const la = LAYERS.indexOf(a.layer), lb = LAYERS.indexOf(b.layer);
  if (la !== lb) return la > lb;
  const c = cmp(spec(a.sel), spec(b.sel));
  return c ? c > 0 : (a.f === b.f ? a.i > b.i : a.f > b.f);
};

// The documents applying when a SWAP player opens Home on a wide, non-compact screen 520+ px tall.
const TALL = /@media \(min-height: 520px\), \(max-aspect-ratio: 1\/1\)/;
const ALL = [...sheet("css/menu-destinations.css"), ...sheet("css/responsive.css")];

test("SWAP puts the Home buttons in column 1 at height >= 520 (G311)", () => {
  const placers = ALL.filter((r) => /#menu-buttons$/.test(r.sel) && prop(r, "grid-column") && !/max-height: 519px/.test(r.at)
    && !/data-density="compact"\]\)?(?!:not)/.test(r.sel.replace(/:not\(\[data-density="compact"\]\)/g, "")));
  const unswapped = placers.filter((r) => TALL.test(r.at) && !/data-title-side/.test(r.sel));
  assert.ok(unswapped.length, "the tall-Home placement exists");
  const swap = placers.filter((r) => /data-title-side="?swap/.test(r.sel) && prop(r, "grid-column") === "1");
  for (const base of unswapped) {
    assert.equal(prop(base, "grid-column"), "2", base.sel);
    assert.ok(swap.some((s) => TALL.test(s.at) && beats(s, base)), `a SWAP rule beats ${base.sel} (@layer ${base.layer})`);
  }
  // Large desktop (min-width 1680): fitted tracks, so SWAP swaps the track sizes too (the doors fill theirs).
  const BIG = /@media \(min-width: 1680px\) and \(min-height: 700px\)/;
  const bigTracks = ALL.find((r) => BIG.test(r.at) && r.sel === 'body[data-shape="wide"] #overlay');
  const swapTracks = ALL.filter((r) => (TALL.test(r.at) || BIG.test(r.at)) && /data-title-side="?swap/.test(r.sel) && /#overlay$/.test(r.sel) && prop(r, "grid-template-columns"))
    .filter((r) => beats(r, bigTracks)).sort((x, y) => (beats(x, y) ? -1 : 1))[0];
  assert.equal(swapTracks && swapTracks.at, bigTracks.at, "the 1680 swap tracks win there, not the generic mirror");
  // The brand trades too, in the same layer.
  assert.ok(ALL.some((r) => TALL.test(r.at) && /data-title-side="?swap/.test(r.sel) && /#menu-brand$/.test(r.sel) && prop(r, "grid-column") === "2"));
});

test("WIDTH's centring margin goes wherever a later layer replaces its width (G312)", () => {
  const widthRule = ALL.find((r) => r.sel === ":root[data-title-btnw] #menu-buttons");
  assert.notEqual(prop(widthRule, "margin-inline"), null, "WIDTH centres with a margin");
  // js/ui/title-layout.js sets data-title-btnw only alongside data-title-layout, so a :not([data-title-layout]) rule never
  // meets WIDTH; nor does one that names :not([... data-title-btnw ...]) itself (#13931's desktop tier).
  const overrides = ALL.filter((r) => /#menu-buttons$/.test(r.sel) && prop(r, "width") && beats(r, widthRule)
    && !/:not\(\[data-title-layout\]\)|:not\([^)]*\[data-title-btnw\]/.test(r.sel)
    && !/data-density="compact"\]/.test(r.sel.replace(/:not\(\[data-density="compact"\]\)/g, "")) && !/max-height: 519px/.test(r.at));
  assert.ok(overrides.length >= 2, "the 1680 and 1920 width rules are found");
  for (const o of overrides) {
    if (prop(o, "margin-inline") || prop(o, "margin")) continue;
    const reset = ALL.find((r) => r.at === o.at && /#menu-buttons$/.test(r.sel)
      && /^0(px)?$/.test(prop(r, "margin-inline") || "") && beats(r, widthRule));
    assert.ok(reset, `margin-inline: 0 beside ${o.sel} (${o.at})`);
  }
});

test("#pfe-stage keeps a real outline on :focus-visible (forced-colors drops box-shadow) (G314)", () => {
  const rules = sheet("css/experience.css");
  const fv = rules.filter((r) => r.sel === "#pfe-stage:focus-visible");
  assert.ok(fv.length, "the :focus-visible rule exists");
  const outline = fv.map((r) => prop(r, "outline") || prop(r, "outline-style")).filter(Boolean).pop();
  // Transparent is the point: invisible beside the box-shadow ring, painted in a system colour under forced-colors.
  assert.ok(outline && !/\bnone\b/.test(outline) && !/(^|\s)0(px)?(\s|$)/.test(outline), `focus outline: ${outline}`);
});
