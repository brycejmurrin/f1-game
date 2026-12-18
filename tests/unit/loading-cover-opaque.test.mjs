/* THE LOADING COVER IS OPAQUE OVER THE MENU (#13406). The wait plates (card,
 * build, busy, prep) paint a solid base under their vignette, and the flyby
 * (run), whose centre stays see-through for the world, hides the in-flow menu
 * screens beneath it. Checked on the stylesheet and the shell, no browser; the
 * PR's phone gates prove the pixels.
 *
 * Run: node --test tests/unit/loading-cover-opaque.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const css = read("css/loading.css").replace(/\/\*[\s\S]*?\*\//g, "");
const html = read("index.html");

/** Every rule as { sel, body, at } in source order (flat; @layer/@media bodies included). */
function rules(src) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(src))) out.push({ sel: m[1].trim().replace(/\s+/g, " "), body: m[2], at: m.index });
  return out;
}
const all = rules(css);

test("card, build, busy and prep get an opaque base colour, after the wipe shorthand", () => {
  const solid = all.find((r) => /^#loading:is\(/.test(r.sel) && /background-color:\s*var\(--bg\)/.test(r.body));
  assert.ok(solid, "an opaque background-color rule for the wait phases");
  const phases = [...solid.sel.matchAll(/\[data-phase="(\w+)"\]/g)].map((m) => m[1]).sort();
  assert.deepEqual(phases, ["build", "busy", "card", "prep"], "the wait plates are solid; run, hold, garage and handoff stay see-through");
  // Equal specificity: the later rule wins, so the longhand must follow every
  // background shorthand on #loading that could reset the colour.
  for (const r of all) {
    if (r.at > solid.at || !/^#loading(\[|$)/.test(r.sel) || /::/.test(r.sel) || /#ld-/.test(r.sel)) continue;
    if (/(^|[;\s])background\s*:/.test(r.body) && !/background:\s*none/.test(r.body))
      assert.ok(r.at < solid.at, `${r.sel} shorthand precedes the opaque longhand`);
  }
  const wipe = all.find((r) => r.sel === "#loading[data-wipe]");
  assert.ok(wipe && wipe.at < solid.at, "the hand-off wipe's shorthand cannot clear the base colour");
});

test("the --bg token is an opaque colour", () => {
  const tokens = read("css/tokens.css");
  const values = [...tokens.matchAll(/--bg:\s*([^;]+);/g)].map((m) => m[1].trim()).filter((v) => !v.startsWith("var("));
  assert.ok(values.length > 0, "--bg is defined");
  assert.deepEqual(values.filter((v) => !/^#[0-9a-f]{6}$/i.test(v)), [], "every --bg is a solid hex");
});

test("the flyby and the hand-off hide every in-flow menu screen beneath them", () => {
  const hide = all.find((r) => /\[data-phase="run"\]/.test(r.sel) && /\[data-phase="handoff"\]/.test(r.sel) && /visibility:\s*hidden/.test(r.body) && r.sel.startsWith("body:has("));
  assert.ok(hide, "a body:has(run) rule hides the menus");
  const listed = new Set([...hide.sel.matchAll(/#([\w-]+)/g)].map((m) => m[1]).filter((id) => id !== "loading"));
  // Every non-dialog .screen in the shell (dialogs live in the top layer), plus the title <main>.
  const inflow = [...html.matchAll(/<(div|main|section)\s+id="([\w-]+)"\s+class="[^"]*\b(screen|grain)\b/g)].map((m) => m[2]).filter((id) => id !== "loading");
  assert.equal(inflow.filter((id) => id === "overlay").length, 1, "the title menu is found");
  assert.deepEqual(inflow.filter((id) => !listed.has(id)), [], "every in-flow screen is hidden during the flyby and the hand-off");
  assert.deepEqual([...listed].filter((id) => new RegExp(`<dialog\\s+id="${id}"`).test(html)), [], "none is a top-layer dialog");
});

test("the cover stays above the menu screens it covers", () => {
  const tokens = read("css/tokens.css");
  const z = (name) => Number((tokens.match(new RegExp(`--${name}:\\s*(\\d+)`)) || [])[1]);
  assert.ok(z("z-loading") > z("z-carsetup"), "z-loading above z-carsetup");
});
