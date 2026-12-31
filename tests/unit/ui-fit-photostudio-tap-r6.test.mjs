/* ui-fit round 6 — Photo Studio portrait select tap floors.
   Pins #ps-* setting-row selects in css/photo-studio.css. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cssRules, decl, rulesFor } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const css = fs.readFileSync(path.join(ROOT, "css/photo-studio.css"), "utf8");
const rules = cssRules(css);
const phone = { context: /max-width:\s*640px.*orientation:\s*portrait/ };
const SELECTS = "#ps-panel :is(#ps-subject, #ps-aspect, #ps-grid-select, #ps-postcard, #ps-tod, #ps-weather, #ps-look-room, #ps-look-crew, #ps-look-mood, #ps-resolution)";

test("Photo Studio setting-row selects floor at max(--tap, --tap-paint)", () => {
  assert.match(
    css,
    /#ps-panel :is\(#ps-subject, #ps-aspect, #ps-grid-select, #ps-postcard, #ps-tod, #ps-weather, #ps-look-room, #ps-look-crew, #ps-look-mood, #ps-resolution\)\s*\{[^}]*min-height:\s*max\(var\(--tap\), var\(--tap-paint\)\)/s,
    "#ps-subject / #ps-aspect / #ps-grid-select / #ps-postcard / #ps-tod / #ps-weather / #ps-look-* must paint at max(--tap, --tap-paint) (#3337), not --chip-h",
  );
  assert.equal(decl(rules, SELECTS, "min-height"), "max(var(--tap), var(--tap-paint))");
});

test("r6 select floor is min-height only (no height lock that would shrink landscape)", () => {
  assert.equal(decl(rules, SELECTS, "height"), null,
    "do not set height — landscape already met --tap; a height lock can shrink it");
  assert.equal(decl(rules, SELECTS, "max-height"), null,
    "do not cap height on the r6 select carve");
});

test("r6 carve stays Photo Studio #ps-* (no foreign selectors)", () => {
  const m = css.match(/UI Fit r6: Photo Studio setting-row selects[\s\S]*?\n#ps-panel \.tune-row/);
  assert.ok(m, "r6 block present before #ps-panel .tune-row");
  assert.doesNotMatch(m[0], /#lighting|#camtune|#ct-|#lt-|title|#hud/,
    "must not retarget tuner / title / HUD selectors");
});

test("portrait studio: preview-band pad, guide, overflow and --bg (393×852 hunt)", () => {
  // cssRules/decl (no source-pin regex) — assertPinsAll is at its ceiling.
  assert.equal(decl(rules, "body.photo-studio-open", "background"), "var(--bg)",
    "open studio fills the letterbox with --bg (not white)");
  assert.equal(decl(rules, "#photo-studio", "--ps-preview-h", phone),
    "calc(100svh - 42svh - var(--safe-b))", "preview band = viewport minus sheet minus safe-b");
  assert.equal(decl(rules, "#photo-studio", "padding-top", phone), "var(--ps-preview-h)");
  assert.equal(decl(rules, "#photo-studio", "padding-bottom", phone), "0");
  assert.equal(decl(rules, "#ps-panel", "overflow", phone), "visible",
    "Garage / Subject native selects must not clip to the sheet");
  assert.equal(decl(rules, "#ps-body", "overscroll-behavior", phone), "contain");
});

test("portrait studio centres each export guide on the full canvas behind the sheet", () => {
  assert.equal(decl(rules, "#photo-studio", "inset"), "0");
  assert.equal(decl(rules, "#ps-guide", "left"), "50%");
  assert.equal(decl(rules, "#ps-guide", "top"), "50%");
  assert.equal(decl(rules, "#ps-guide", "top", phone), null,
    "the sheet may overlay the scene without moving the crop centre");
  for (const [mode, ratio, height] of [["wide", "16 / 9", "56.25vw"], ["square", "1", "100vw"], ["portrait", "4 / 5", "125vw"]]) {
    const selector = `#photo-studio[data-aspect="${mode}"] #ps-guide`;
    assert.equal(decl(rules, selector, "aspect-ratio"), ratio);
    assert.equal(decl(rules, selector, "height"), `min(100%, ${height})`);
    assert.equal(decl(rules, selector, "height", phone), null);
  }
});

test("#7017 portrait DOCK top / HIDE: the sheet leaves the 4:5 guide's lower half clear and the sticks follow", () => {
  assert.equal(decl(rules, '#photo-studio[data-dock="top"] #ps-panel', "bottom", phone), "auto");
  assert.equal(decl(rules, '#photo-studio[data-dock="top"] #ps-panel', "top", phone), "calc(var(--safe-t) / var(--sheet-scale, var(--ui-scale)))");
  assert.equal(decl(rules, '#photo-studio[data-dock="top"]', "padding-top", phone), "0");
  assert.equal(decl(rules, '#photo-studio[data-dock="top"]', "padding-bottom", phone), "calc(100svh - 42svh - var(--safe-t))");
  assert.equal(decl(rules, '#photo-studio[data-sheet="collapsed"] #ps-body', "display"), "none");
  assert.equal(decl(rules, '#photo-studio[data-sheet="collapsed"] #ps-panel', "height"), "auto");
  assert.equal(decl(rules, 'body.photo-mode.photo-studio-open[data-ps-dock="top"] :is(.pc-stickwrap, .pc-altcol)', "bottom", phone),
    "calc((var(--safe-b) + var(--gap)) / var(--ps-touch-z))", "sticks drop to the bottom edge under a top sheet");
  assert.equal(decl(rules, "#ps-sheet-tools", "display"), "flex", "HIDE shows in every form (#14169)");
  assert.equal(decl(rules, "#ps-sheet-tools", "display", phone), null, "no portrait-only re-show left behind");
  assert.equal(decl(rules, "#ps-panel #ps-sheet-tools > button", "min-width"), "var(--tap)");
  assert.equal(decl(rules, "#ps-panel #ps-sheet-tools > button", "min-width", { context: /pointer:\s*coarse/ }), "var(--tap-paint)");
  // The arithmetic the CSS encodes, at each portrait window (tests/data/phone-windows.json + 390/360 class).
  assert.equal(decl(rules, "#ps-panel", "height", phone), "calc(42svh / var(--sheet-scale, var(--ui-scale)))");
  for (const [w, h, t, bot] of [[393, 852, 59, 34], [390, 844, 59, 34], [360, 780, 47, 34]]) {
    const guideH = Math.min(h, 1.25 * w), guideMid = h / 2;   // centred 4:5 guide
    const topSheetBottom = t + 0.42 * h, bottomSheetTop = h - bot - 0.42 * h;
    assert.ok(topSheetBottom <= guideMid, `${w}x${h}: top sheet ends ${topSheetBottom} above the guide middle ${guideMid}`);
    assert.ok(bottomSheetTop < guideMid + guideH / 2, `${w}x${h}: the bottom sheet does cover the lower half (the reported bug)`);
  }
});

test("#14169 f11: HIDE folds the side sheet in landscape / desktop too; DOCK stays portrait-phone only", () => {
  // Outside the portrait query nothing may hide the tools or keep the fold portrait-only.
  for (const r of rulesFor(rules, "#ps-sheet-tools")) {
    assert.notEqual(r.decls.get("display"), "none", "#ps-sheet-tools is never display:none");
  }
  assert.equal(decl(rules, '#photo-studio[data-sheet="collapsed"] #ps-body', "display", phone), null,
    "the fold rule is global, not repeated under the portrait query");
  const landscape = { context: /min-width:\s*641px.*orientation:\s*landscape/ };
  assert.equal(decl(rules, "#ps-panel #ps-dock", "display", landscape), "none",
    "the exact complement of the portrait-phone query hides DOCK (a side sheet has no top)");
  // Deliberate: the guide stays on the full canvas because PhotoStudio.crop centres the export there; an inset
  // guide would misstate the crop. HIDE is how the whole frame shows (#14169 f11).
  for (const prop of ["left", "width", "right", "inset"]) {
    assert.doesNotMatch(String(decl(rules, "#ps-guide", prop)), /ps-dock-px/, "#ps-guide " + prop + " marks the true crop");
  }
  assert.equal(decl(rules, "#ps-panel .sheet-head", "flex-wrap"), "wrap", "title, MOVE CAMERA and HIDE may wrap in 340 px");
});

test("#16188 short landscape keeps MOVE CAMERA and HIDE on one row by hiding only the sheet title visually", () => {
  const shortLandscape = { context: /max-height:\s*430px.*orientation:\s*landscape/ };
  const sel = "#ps-panel .sheet-head > h2";
  assert.equal(decl(rules, sel, "clip-path", shortLandscape), "inset(50%)", "screen-reader-only clip on short landscape");
  assert.equal(decl(rules, sel, "position", shortLandscape), "absolute");
  assert.equal(decl(rules, sel, "width", shortLandscape), "1px");
});

test("#16162 portrait ▲/▼ paint >= 44 px at UI SIZE 70 / 100 / 115 and stay centred, clear of both sticks", () => {
  const BODY = "body.photo-studio-open", CLUSTER = "body.photo-mode.photo-studio-open";
  const BTN = `${CLUSTER} .pc-altcol .pc-btn`;
  const get = (sel, prop) => {
    const value = decl(rules, sel, prop, phone);
    assert.ok(value, `${sel} { ${prop} } at the upright-phone query`);
    return value;
  };
  const own = rulesFor(rules, BODY).filter((r) => r.context.some((c) => phone.context.test(c)));
  for (const w of [393, 360]) for (const size of [0.7, 1, 1.15]) {
    // Own (zoomed) px throughout; no side insets upright, 8 px phone --gap, --tap-min as in css/tokens.css.
    const vars = { "--ui-scale": String(size), "--tap-min": `max(24px, calc(24px / ${size}))`, "--gap": "8px",
      "--safe-w": `${w}px`, "--safe-l": "0px", "--safe-t": "59px", "--safe-b": "34px", "--pc-label-space": "32px" };
    for (const r of own) for (const [k, v] of r.decls) if (k.startsWith("--")) vars[k] = v;
    vars["--pc-control-z"] = "var(--ps-touch-z)";
    const px = (expr) => {
      let s = expr;
      for (let i = 0; i < 20 && s.includes("var("); i++) {
        s = s.replace(/var\((--[\w-]+)\)/g, (_, k) => { assert.ok(k in vars, `${k} is known`); return `(${vars[k]})`; });
      }
      s = s.replace(/([\d.]+)svh/g, (_, n) => String(n * 7.8)).replace(/px/g, "").replace(/calc\(/g, "(").replace(/\b(min|max)\(/g, "Math.$1(");
      return Function(`"use strict"; return (${s});`)();
    };
    const at = `${w} px wide, UI SIZE ${size * 100}`;
    const z = px("var(--ps-touch-z)");
    const width = px(get(BTN, "width")), height = px(get(BTN, "height"));
    assert.ok(width * z >= 44, `${at}: button paints ${width * z} wide`);
    assert.ok(height * z >= 44, `${at}: button paints ${height * z} tall`);
    const left = px(get(`${CLUSTER} .pc-altcol`, "left"));
    assert.ok(Math.abs((left + width / 2) * z - w / 2) < 0.01, `${at}: column centre ${(left + width / 2) * z}`);
    // The widest stick the cap allows, MOVE from the left edge and LOOK from the right, keeps a --gap to the column.
    const stick = px(get(`${BODY} #photo-controls`, "--pc-max-diameter"));
    assert.ok(stick * z >= 44, `${at}: the sticks keep a usable size`);
    assert.ok(stick <= left - 8 + 0.01, `${at}: MOVE ends ${stick}, column starts ${left}`);
    assert.ok(w / z - stick >= left + width + 8 - 0.01, `${at}: LOOK clears the column`);
  }
});
