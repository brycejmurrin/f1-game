/* The #6434 follow-up (#6512): elements still under the 12 px text / 44 px tap floors at Bryce's UI SIZE 70
   (tests/data/settings-live-export-2026-11-10.json, 852x393) after PR #6468. Each fix is a max() arm, so every size at
   UI SIZE 75-80 % and up, and every mouse layout, is what it was. Measured with layout-audit `paint:` lines (PR body). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { cssRules, declares } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const rules = (f) => cssRules(fs.readFileSync(path.join(ROOT, f), "utf8"));
const has = (f, sel, prop, value, why) => assert.ok(declares(rules(f), sel, prop, value), `${f} ${sel} { ${prop} } — ${why}`);

// The region selectors js/ui/scroll-fade.js really queries, read by running it.
function scrollFadeRegions() {
  let asked = "";
  const ctx = {
    Log: { info() {} }, addEventListener() {}, setTimeout: () => 0, clearTimeout() {},
    document: { readyState: "complete", addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
  };
  ctx.globalThis = ctx; ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/scroll-fade.js"), "utf8"), ctx, { filename: absSrc("js/ui/scroll-fade.js") });
  ctx.ScrollFade.paintAll({ querySelectorAll: (sel) => { asked = sel; return []; }, matches: () => false });
  return asked.split(",").map((s) => s.trim());
}

test("text floors at UI SIZE 70 (#6512)", () => {
  has("css/tuner.css", ".editor-workspace :is(.ew-toolbar, .ew-tools, .adv-item > button)", "font-size", "max(1em, var(--fs-floor))",
    "tuner title, Preview and tools summary 11.2 px");
  has("css/race-setup.css", "#cz-pvtext", "font-size", "max(1em, var(--fs-floor))", "Car Studio preview text 11.2 px");
  has("css/garage-experience.css", ".cs-inspection > strong", "font-size", "max(1em, var(--fs-floor))", "garage part name 11.2 px");
  // Text match, not the rule parser: the 15 px rung sits in a block css-rules.mjs does not descend into.
  const lr = [...fs.readFileSync(path.join(ROOT, "css/data.css"), "utf8").matchAll(/\.dh-lr-name \{ font-size: ([^;]+);/g)].map((m) => m[1]);
  assert.deepEqual(lr, ["max(16px, var(--fs-floor))", "max(15px, var(--fs-floor))"],
    "both rungs of the Data Hub race-name ladder keep their literal and gain the floor (10.5 px)");
});

test("backup choices and Data Hub retry text meet the sheet's painted text floor", () => {
  has("css/save-health.css", "#pm-file-save-parts > :is(p, label)", "font-size",
    "max(1em, var(--fs-floor))", "legend and four backup choices");
  has("css/save-health.css", "#pm-file-preview > :is(p, label)", "font-size", "max(1em, var(--fs-floor))", "restore choices (#16041)");
  has("css/save-health.css", ':is(#pm-file-save-parts, #pm-file-preview) input[type="checkbox"]', "min-height",
    "calc(20px / var(--ui-scale))", "tick boxes 9.8 px at UI SIZE 70 (#16041)");
  has("css/hud.css", "#pm-phonerec button", "min-height", "var(--tap)", "PHONE TEST buttons 36.5 px at UI SIZE 70 (#16041)");
  has("css/data.css", ".dh-retry", "font-size", "max(1em, var(--dh-text-floor))", "Schedule and Telemetry Retry");
});

test("tap floor: the Data Hub source links (#6512)", () => {
  const sel = ".dh-footnote + [data-feed] a:first-of-type";
  has("css/data.css", sel, "padding-inline-start", "calc(var(--tap-floor44) * 0.12)", "OpenF1 39.7 px wide at UI SIZE 70");
  has("css/data.css", sel, "margin-inline-start", "calc(var(--tap-floor44) * -0.12)",
    "an equal negative margin, so the text does not move");
  const r = cssRules(fs.readFileSync(path.join(ROOT, "css/data.css"), "utf8"))
    .filter((x) => /\[data-feed\] a/.test(x.selector) && /tap-floor44/.test([...x.decls.values()].join(" ")));
  assert.ok(r.every((x) => ![...x.decls.keys()].some((k) => /^(padding|margin)-inline(-end)?$/.test(k))),
    "no END-side pad: the gap to the licence link is a ~4 own px \", \"; an end pad overlaps it and the later link wins the tap");
});

/* #6599: the rows still under 12 painted px on the 11-25 export (UI SIZE 0.7 on a phone, TEXT normal; 852x393 and
   393x852) beyond the --label (#6570 row 2) and dep-reason (row 3) roots. Each moves onto a floored rung (--fs-micro /
   --fs-3 are max(<px>, --fs-floor), css/tokens.css), so UI SIZE 75 % and up paints what it did. */
test("floored rungs for the #6599 rows", () => {
  has("css/race-setup.css", ".duel-option-name", "font-size", "var(--fs-3)", "duel picker names inherited 16 px: 11.2 painted");
  has("css/player-tools.css", ".settings-find label", "font-size", "var(--fs-3)", "FIND A SETTING 11.2 px (portrait)");
  has("css/appearance-studio.css", "#appearance-arrange > label", "font-size", "var(--fs-3)", "Screen to arrange 11.2 px");
  has("css/settings.css", "#pmsettings-inner .pm-group button > small", "font-size", "var(--fs-micro)",
    "Controls / Graphics door blurbs took the UA smaller: 10 px");
  has("css/tuner.css", ".sp-title", "font-size", "var(--fs-micro)", "Spotify track line, literal 14 px: 9.8 painted");
  has("css/career.css", ".co-offer-team", "font-size", "var(--fs-micro)", "career offer team, literal 14 px: 9.8 painted");
  has("css/career-experience.css", "[data-career-part=\"facts\"]", "font-size", "var(--fs-micro)",
    "career hub round facts (5.3 km, Australia) 9.8 px");
});

test("portrait title brand floors by its own zoom (#6599)", () => {
  // The brand zooms by --ui-scale x --tl-title-size x --tf, so --fs-micro's --ui-scale floor alone painted 9.6 px.
  const brand = 'body[data-shape="tall"]:not([data-density="compact"]) #overlay #menu-brand';
  has("css/experience.css", brand, "--brand-fs-floor", "calc(12px / var(--ui-scale, 1) / var(--tl-title-size, 1) / var(--tf, 1))",
    "the floor divides by the brand's whole zoom");
  has("css/experience.css", brand + " :is(#soundbtn, #disclaimer)", "font-size", "max(var(--fs-micro), var(--brand-fs-floor))",
    "SOUND and the disclaimer 9.6 px in portrait");
});

test("the tuner tools drawer is never a hard-cut inner scroller (#14171, archive#117 f12)", () => {
  // Text scan, not the rule parser: the drawer rules sit in nested blocks css-rules.mjs does not descend into.
  // RESET / COPY VALUES showed 20 of 54 px in a `max-height: 35%; overflow-y: auto` drawer with no fade.
  const css = fs.readFileSync(path.join(ROOT, "css/tuner.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const open = [...css.matchAll(/([^{};]*\.ew-tools\[open\])\s*\{([^{}]*)\}/g)];
  assert.ok(open.length >= 2, "both short-workspace bodies style the open drawer");
  // At the rows' tap floor the drawer still scrolls, so ScrollFade must treat it as a region (#14227): ask the module.
  const region = scrollFadeRegions().includes(".editor-workspace > .ew-tools");
  assert.ok(scrollFadeRegions().includes("#flyby-inner"), "FLY's whole-sheet scroller is a region too (#14347)");
  for (const [, sel, body] of open) {
    const max = /max-height:\s*([^;]+)/.exec(body)?.[1].trim();
    const scrolls = /overflow(-y)?:\s*(auto|scroll)/.test(body);
    const fade = region || /mask-image/.test(body);
    // Never a height cap (it cut RESET / COPY VALUES), and never a scroll without the fade.
    assert.ok(!scrolls || (fade && (!max || max === "none")), `${sel.trim()} { ${body.trim()} } cuts its last row`);
  }
});
