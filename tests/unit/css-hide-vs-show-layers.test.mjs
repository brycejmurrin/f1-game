// #7497 rows 7, 8, 10 — a hide in a LATER layer loses to a show in an EARLIER one.
// Normal declarations: later layer wins (overlays beats hud). !important reverses it
// (hud beats overlays). So a hide that must beat the overlays-layer `#campicker {display:flex}`
// lives in overlays after it, and a hud-layer `!important` show must exclude the state the
// overlays-layer `!important` hide covers (HIDE HUD). Asserts run on parsed rules, not source text.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CSS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "css");
const read = (f) => fs.readFileSync(path.join(CSS, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rules = (src) => [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2], at: m.index }));
const sels = (r) => r.sel.split(",").map((x) => x.trim());
const bodyHas = (r, needle) => r.body.replace(/\s+/g, " ").includes(needle);

test("row 7: the pit-cue tyre chip show stands down under HIDE HUD", () => {
  const show = rules(read("hud.css")).filter((r) => r.sel.includes("#hud-tyre[data-pit]") && bodyHas(r, "display: flex !important"));
  assert.ok(show.length > 0, "tyre chip !important show rule exists");
  assert.deepEqual(show.filter((r) => !r.sel.includes(":not(.hud-hidden)")).map((r) => r.sel), [], "every show excludes body.hud-hidden");
});

test("row 8: photo/dim/off-race hides of #campicker sit in the same layer, after its display:flex", () => {
  const tc = rules(read("touch-controls.css"));
  const flex = tc.find((r) => r.sel === "#campicker" && bodyHas(r, "display: flex"));
  assert.ok(flex, "premise: overlays-layer #campicker display:flex");
  const hides = tc.filter((r) => r.at > flex.at && bodyHas(r, "display: none") && sels(r).every((s) => s.endsWith(" #campicker")));
  const got = hides.flatMap(sels).filter((s) => !s.includes(".screen.dim")).sort();
  assert.deepEqual(got, ["body.lt-open #campicker", "body.pc-uihidden #campicker", "body:not(.in-race) #campicker"]);
  assert.equal(hides.flatMap(sels).filter((s) => s.includes(".screen.dim")).length, 1, "dim-sheet hide");
});

test("row 10: two floating chips reserve two chip heights", () => {
  const rs = rules(read("menu-destinations.css")).filter((r) => r.sel.includes("margin-bottom") === false && bodyHas(r, "margin-bottom"));
  const both = rs.filter((r) => sels(r).length === 1 && r.sel.includes("#install-chip") && r.sel.includes("#home-motion"));
  assert.equal(both.length, 1, "one both-chips rule");
  assert.equal(bodyHas(both[0], ") * 2)"), true, "doubles the single-chip reserve");
});
