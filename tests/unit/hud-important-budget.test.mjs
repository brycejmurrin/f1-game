// #11857 L2 (#11853 D8): the HUD `!important` paydown, pinned. The [data-hl-v4] stable homes were `!important` inside
// `@layer hud` only to beat the widgets' own home rules in that layer; they now live in `@layer layout` as normal
// declarations. A count may go DOWN (lower the number here); it may not go up without a reason in the rule's comment.
// #hud-rel's `left` keeps its `!important`: HudRelative fitRows writes an inline style.left, and inline beats layers.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cssRules } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, "css", f), "utf8");
const importantDecls = (css) => (css.replace(/\/\*[\s\S]*?\*\//g, "").match(/!important/g) || []).length;

const BUDGET = { "hud.css": 43, "touch-button-colors.css": 18 };

for (const [file, max] of Object.entries(BUDGET)) {
  test(`${file} declares at most ${max} !important`, () => {
    assert.ok(importantDecls(read(file)) <= max, `${file}: ${importantDecls(read(file))} !important > budget ${max}`);
  });
}

const HOMES = [
  ":is(.hud-top, .hud-gaps, #hud-sectors, #hud-limits, #hud-damage, #hud-rel, #hud-strat, #hud-inputs, #hud-flag)[data-hl-v4]",
  ".hud-top[data-hl-v4]", "body.hud-prof-broadcast .hud-top[data-hl-v4]", "#minimap[data-hl-v4]", ".hud-gaps[data-hl-v4]",
  ":is(#hud-sectors, #hud-limits, #hud-damage, #hud-rel)[data-hl-v4]", "#hud-sectors[data-hl-v4]", "#hud-limits[data-hl-v4]",
  "#hud-damage[data-hl-v4]", "#hud-rel[data-hl-v4]", "#hud-strat[data-hl-v4]", "#hud-inputs[data-hl-v4]",
  "#hud-flag[data-hl-v4]", "#hud-mirror[data-hl-v4]",
];
const GEOMETRY = new Set(["top", "left", "right", "bottom", "transform", "width", "height"]);

test("the stable-home geometry lives in @layer layout, without !important except the #hud-rel inline guard", () => {
  const rules = cssRules(read("hud.css"));
  for (const sel of HOMES) {
    const mine = rules.filter((r) => r.selector === sel);
    const geo = mine.filter((r) => [...r.decls.keys()].some((p) => GEOMETRY.has(p)));
    assert.ok(geo.length > 0, `${sel}: a geometry rule exists`);
    for (const r of geo) {
      const layer = r.context.find((c) => c.startsWith("@layer")) || "";
      const props = [...r.decls.keys()].filter((p) => GEOMETRY.has(p));
      const inLayout = layer === "@layer layout";
      if (!inLayout) {
        // Only the normal mirror size may stay in hud: it must keep losing to the mirror's own home rules.
        assert.equal(sel, "#hud-mirror[data-hl-v4]", `${sel} { ${props} } must be in @layer layout, got ${layer}`);
        assert.deepEqual(props.sort(), ["height", "width"]);
      }
      for (const p of props) {
        const imp = /!important\s*$/.test(r.decls.get(p));
        const guard = sel === "#hud-rel[data-hl-v4]" && p === "left";
        assert.equal(imp, guard, `${sel} { ${p} } !important=${imp}; only #hud-rel left is an inline guard`);
      }
    }
  }
});

test("#announce[data-hl-v4] stays in hud beside the collapsed-lane width it orders against", () => {
  const r = cssRules(read("hud.css")).find((x) => x.selector === "#announce[data-hl-v4]");
  assert.ok(r && r.context.includes("@layer hud"));
  assert.equal(r.decls.get("width"), "max-content !important");
});
