/* desktop-hover-cascade-14953.test.mjs — #14953 / #14931 R7–R9.
 * Later @layer rules with resting backgrounds beat tokens.css button:hover;
 * each target needs a fine-pointer :hover after its rest that paints a different fill.
 *
 * Run: node --test tests/unit/desktop-hover-cascade-14953.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readCssSource } from "../helpers/css-source.mjs";
import { cssRules, decl, rulesFor } from "../helpers/css-rules.mjs";

const FINE_HOVER_MQ = (r) => r.context.some((c) => /hover\s*:\s*hover/.test(c) && /pointer\s*:\s*fine/.test(c));

const targetsSelector = (selector, part) => {
  let idx = -1;
  while ((idx = selector.indexOf(part, idx + 1)) >= 0) {
    const next = selector[idx + part.length];
    if (next && /[-a-zA-Z0-9]/.test(next)) continue;
    return true;
  }
  return false;
};

const baseSelectorLists = (selector) => selector.split(",").map((s) => s.trim());

const restingBackgroundAt = (rules, part) => {
  let last = -1;
  let value = null;
  rules.forEach((r, at) => {
    if (!baseSelectorLists(r.selector).includes(part)) return;
    if (r.selector.includes(":hover") || r.selector.includes(":active")) return;
    if (!r.decls.has("background")) return;
    last = at;
    value = r.decls.get("background");
  });
  return { at: last, value };
};

const hoverBackgroundAt = (rules, part) => {
  let hit = -1;
  let value = null;
  rules.forEach((r, at) => {
    if (!FINE_HOVER_MQ(r)) return;
    if (!r.selector.includes(":hover")) return;
    if (!targetsSelector(r.selector, part)) return;
    if (!r.decls.has("background")) return;
    hit = at;
    value = r.decls.get("background");
  });
  return { at: hit, value };
};

const expectHoverFill = (file, part, restingBg) => {
  const rules = cssRules(readCssSource(file));
  const rest = restingBackgroundAt(rules, part);
  const hover = hoverBackgroundAt(rules, part);
  assert.ok(rest.at >= 0, `${file} ${part}: resting background rule`);
  assert.equal(rest.value, restingBg, `${file} ${part}: expected resting token`);
  assert.ok(hover.at >= 0, `${file} ${part}: fine-pointer :hover background`);
  assert.ok(hover.at > rest.at, `${file} ${part}: hover rule follows resting (${hover.at} > ${rest.at})`);
  assert.notEqual(hover.value, rest.value, `${file} ${part}: hover fill differs from rest`);
};

test("#14953 member 1: Data Hub chips and transport buttons get desktop hover fills", () => {
  const file = "css/data.css";
  for (const part of [".dh-dchip", ".dh-tbtn", ".dh-ratebtn", ".dh-livebtn", ".dh-sortbtn", ".dh-pill"]) {
    expectHoverFill(file, part, "var(--plate)");
  }
  const rules = cssRules(readCssSource(file));
  const summaryRest = restingBackgroundAt(rules, ".dh-developer-tools > summary");
  const summaryHover = hoverBackgroundAt(rules, ".dh-developer-tools > summary");
  assert.ok(summaryHover.at > summaryRest.at, "developer-tools summary hover follows rest");
  assert.notEqual(summaryHover.value, summaryRest.value, "summary hover fill differs");
});

test("#14953 member 2: sheet-head destination tabs hover beats background:none", () => {
  const rules = cssRules(readCssSource("css/data.css"));
  const stripRest = rules.findIndex((r) => r.selector === ".sheet-head > .dh-tabs .dh-tab"
    && r.decls.get("background") === "none");
  assert.ok(stripRest >= 0, "strip tabs rest with background:none");
  const hover = rules.findIndex((r) => FINE_HOVER_MQ(r)
    && r.selector === ".sheet-head > .dh-tabs .dh-tab:hover:not(.active)"
    && r.decls.has("background"));
  assert.ok(hover > stripRest, ".sheet-head > .dh-tabs .dh-tab:hover wins over strip rest");
  assert.notEqual(rules[hover].decls.get("background"), "none", "tab hover paints a fill");
});

test("#14953 member 3: shared chips, duel cards and garage controls hover above rest", () => {
  expectHoverFill("css/select.css", ".sel-chip", "var(--plate)");
  expectHoverFill("css/race-setup.css", ".duel-option", "var(--plate)");
  expectHoverFill("css/carsetup.css", ".cs-tab", "var(--plate)");
  expectHoverFill("css/carsetup.css", ".cs-opt", "var(--plate)");
  expectHoverFill("css/carsetup.css", ".cs-liv-ed-none", "var(--plate)");
  expectHoverFill("css/carsetup.css", ".cs-liv-ed-cancel", "var(--plate)");
  const saveRules = cssRules(readCssSource("css/carsetup.css"));
  const saveRest = restingBackgroundAt(saveRules, ".cs-liv-ed-save");
  const saveHover = hoverBackgroundAt(saveRules, ".cs-liv-ed-save");
  assert.ok(saveHover.at > saveRest.at, ".cs-liv-ed-save hover follows rest");
  assert.notEqual(saveHover.value, saveRest.value, ".cs-liv-ed-save hover differs from var(--red)");
});

test("#14953: track-designer issues use pointer cursor only when focusable", () => {
  const rules = cssRules(readCssSource("css/editor.css"));
  const plain = rulesFor(rules, ".td-issue").filter((r) => !r.selector.includes("[tabindex]"));
  assert.ok(plain.length > 0, ".td-issue base rules exist");
  for (const r of plain) {
    assert.notEqual(r.decls.get("cursor"), "pointer", "inert .td-issue rows stay default cursor");
  }
  assert.equal(decl(rules, ".td-issue[tabindex]", "cursor"), "pointer");
  const editor = cssRules(readCssSource("css/editor.css"));
  const rest = restingBackgroundAt(editor, ".td-issue");
  const hover = hoverBackgroundAt(editor, ".td-issue[tabindex]");
  assert.ok(rest.at >= 0, ".td-issue resting background");
  assert.ok(hover.at > rest.at, ".td-issue[tabindex] hover follows .td-issue rest");
  assert.notEqual(hover.value, rest.value, ".td-issue hover fill differs");
});

test("#14953: sel-chip comment no longer claims button base supplies hover", () => {
  const src = readCssSource("css/select.css");
  assert.doesNotMatch(src, /hover\/press fills come from the button base/);
});