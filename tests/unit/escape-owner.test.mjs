// escape-owner.test.mjs — the Escape ladder verdict (tools/ui/escape-owner.mjs); the page read is live-only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeVerdict, parseViewport, formatReport } from "../../tools/ui/escape-owner.mjs";

const layer = (o) => ({ layer: "#settings", dataEsc: null, dataEscClose: null, door: null, nestedModals: [], focused: "#x", focusInLayer: true, ...o });

test("each rung of modal.js onEscape maps to one outcome", () => {
  assert.equal(escapeVerdict({ layer: null }).outcome, "falls-through");
  assert.equal(escapeVerdict(layer({ editEscapeCancel: true })).outcome, "field-cancel");
  assert.equal(escapeVerdict(layer({ nestedModals: ["#tele"] })).owner, "#tele");
  assert.equal(escapeVerdict(layer({ dataEscClose: "back", door: { exists: false } })).outcome, "layer-hidden");
  assert.equal(escapeVerdict(layer({ dataEscClose: "back", door: { exists: true, disabled: true } })).outcome, "swallowed");
  assert.equal(escapeVerdict(layer({ dataEscClose: "back", door: { exists: true, disabled: false } })).outcome, "door-click");
  assert.equal(escapeVerdict(layer({ dataEsc: "none" })).outcome, "swallowed");
  assert.equal(escapeVerdict(layer({})).outcome, "falls-through");
});

test("a named door wins over data-esc=none, as in modal.js pressDoor", () => {
  assert.equal(escapeVerdict(layer({ dataEsc: "none", dataEscClose: "res-garage", door: { exists: true } })).outcome, "door-click");
});

test("viewport parsing and the report line", () => {
  assert.deepEqual(parseViewport(null), { width: 852, height: 393 });
  assert.deepEqual(parseViewport(null, true), { width: 1280, height: 720 });
  assert.deepEqual(parseViewport("390x844"), { width: 390, height: 844 });
  assert.throws(() => parseViewport("10x10"));
  const s = layer({ focusInLayer: false });
  assert.ok(formatReport("settings", s, escapeVerdict(s)).includes("(OUTSIDE layer)"));
});
