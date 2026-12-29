/* Shared cascade pins for #14952 / #14931 R4–R6 (front half). */
import assert from "node:assert/strict";
import { readCssSource } from "./css-source.mjs";
import { cssRules } from "./css-rules.mjs";

const FINE_HOVER_MQ = (r) => r.context.some((c) => /hover\s*:\s*hover/.test(c) && /pointer\s*:\s*fine/.test(c));

const selHits = (selector, needle) => selector.split(",").some((p) => {
  const s = p.trim();
  return s === needle || s.includes(needle);
});

const restingBackground = (rules, needle) => {
  let idx = -1;
  let bg = null;
  rules.forEach((r, at) => {
    if (!selHits(r.selector, needle)) return;
    if (/::before|::after/.test(r.selector)) return;
    if (/:hover|:active|:focus/.test(r.selector)) return;
    if (!r.decls.has("background")) return;
    idx = at;
    bg = r.decls.get("background");
  });
  return { idx, bg };
};

const fineHoverBackground = (rules, needle) => {
  for (let at = 0; at < rules.length; at++) {
    const r = rules[at];
    if (!FINE_HOVER_MQ(r)) continue;
    if (!/:hover|:focus-visible/.test(r.selector)) continue;
    if (!selHits(r.selector, needle)) continue;
    if (!r.decls.has("background")) continue;
    return { idx: at, bg: r.decls.get("background") };
  }
  return { idx: -1, bg: null };
};

const activeBackground = (rules, needle) => {
  for (let at = 0; at < rules.length; at++) {
    const r = rules[at];
    if (FINE_HOVER_MQ(r)) continue;
    if (!/:active/.test(r.selector)) continue;
    if (!selHits(r.selector, needle)) continue;
    if (!r.decls.has("background")) continue;
    return { idx: at, bg: r.decls.get("background") };
  }
  return { idx: -1, bg: null };
};

function assertPlateHoverCues(pins) {
  for (const { file, rules, needle, restingBg: restExpect } of pins) {
    const rest = restingBackground(rules, needle);
    const hover = fineHoverBackground(rules, needle);
    const active = activeBackground(rules, needle);
    assert.ok(rest.idx >= 0, `${needle}: resting background in ${file}`);
    if (restExpect) assert.equal(rest.bg, restExpect, `${needle}: resting fill`);
    assert.ok(hover.idx > rest.idx, `${needle}: fine-pointer hover after resting (${hover.idx} > ${rest.idx})`);
    assert.ok(active.idx > rest.idx, `${needle}: :active after resting (${active.idx} > ${rest.idx})`);
    assert.notEqual(hover.bg, rest.bg, `${needle}: hover background must differ from resting`);
    assert.notEqual(active.bg, rest.bg, `${needle}: active background must differ from resting`);
    assert.match(hover.bg, /var\(--plate-hover\)|var\(--grad-primary-hot\)/, `${needle}: hover uses a press cue token`);
  }
}

/** @param {typeof import("node:test").test} t */
export function registerFinePointerHover14952Tests(t) {
  t("#14952 front: pause stack doors, RESUME, title alt/sound, settings index and LEARN (#14931 R4–R6)", () => {
    const dialogs = cssRules(readCssSource("css/dialogs.css"));
    const menus = cssRules(readCssSource("css/menus.css"));
    const settings = cssRules(readCssSource("css/settings.css"));

    assertPlateHoverCues([
      {
        file: "dialogs.css",
        rules: dialogs,
        needle: "#pausemenu .sheet-body.stack > button:not(#pm-resume):not(#pm-quit)",
        restingBg: "var(--plate-strong)",
      },
      { file: "menus.css", rules: menus, needle: "#overlay .bigbtn.alt", restingBg: "var(--plate-strong)" },
      { file: "settings.css", rules: settings, needle: "#learn .pm-doors button", restingBg: "var(--plate-strong)" },
    ]);

    const soundRestAt = menus.findIndex((r) => r.selector === "#soundbtn");
    assert.ok(soundRestAt >= 0, "#soundbtn resting fill in menus.css");
    assert.equal(menus[soundRestAt].decls.get("background"), "var(--plate-strong)");
    const soundHover = fineHoverBackground(menus, "#soundbtn");
    const soundActive = activeBackground(menus, "#soundbtn");
    assert.ok(soundHover.idx > soundRestAt, "#soundbtn: fine-pointer hover after shipped fill");
    assert.ok(soundActive.idx > soundRestAt, "#soundbtn: :active after shipped fill");
    assert.notEqual(soundHover.bg, menus[soundRestAt].decls.get("background"));

    const resumeRestAt = dialogs.findIndex((r) => r.selector === "#pm-resume");
    assert.ok(resumeRestAt >= 0, "#pm-resume resting fill in dialogs.css");
    assert.equal(dialogs[resumeRestAt].decls.get("background"), "var(--grad-primary)");
    const resumeHoverRule = dialogs.find((r) => FINE_HOVER_MQ(r)
      && /#pausemenu #pm-resume/.test(r.selector)
      && /:hover|:focus-visible/.test(r.selector));
    const resumeActiveRule = dialogs.find((r) => !FINE_HOVER_MQ(r)
      && /#pausemenu #pm-resume:active/.test(r.selector));
    assert.ok(resumeHoverRule, "#pm-resume: fine-pointer hover rule");
    assert.ok(resumeActiveRule, "#pm-resume: :active rule");
    assert.ok(dialogs.indexOf(resumeHoverRule) > resumeRestAt, "#pm-resume: hover after shipped fill");
    assert.equal(resumeHoverRule.decls.get("background"), "var(--grad-primary-hot)");

    const indexHover = settings.find((r) => FINE_HOVER_MQ(r)
      && r.selector.includes("#pm-settings-index")
      && /:hover/.test(r.selector));
    assert.ok(indexHover, "settings index keeps a fine-pointer :hover rule in settings.css");
    assert.equal(indexHover.decls.get("background"), "var(--plate-hover)");
  });
}