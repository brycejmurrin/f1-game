import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
import { assertGarageInterior, sampleGarageGapPixels } from "../../tools/shot/garage-interior.mjs";

describe("garage-interior gate", () => {
  it("rejects a flat teal wall (uniform mid luminance)", () => {
    const wall = Array.from({ length: 80 }, () => ({ rgb: [18, 92, 88], ny: 0.5 }));
    const r = assertGarageInterior(wall);
    assert.equal(r.ok, false);
    assert.equal(r.reason, "flat_wall");
  });

  it("rejects exterior paddock sky bleed", () => {
    const mix = [];
    for (let i = 0; i < 20; i++) mix.push({ rgb: [180, 90, 40], ny: 0.1 });
    for (let i = 0; i < 60; i++) mix.push({ rgb: [70, 55, 45], ny: 0.85 });
    const r = assertGarageInterior(mix);
    assert.equal(r.ok, false);
    assert.equal(r.reason, "exterior_paddock");
  });

  it("accepts a varied garage gap (car + floor + lights)", () => {
    const mix = [];
    for (let i = 0; i < 40; i++) mix.push({ rgb: [12, 14, 16], ny: 0.88 });
    for (let i = 0; i < 30; i++) mix.push({ rgb: [180, 20, 24], ny: 0.45 });
    for (let i = 0; i < 20; i++) mix.push({ rgb: [90, 92, 98], ny: 0.12 });
    const r = assertGarageInterior(mix);
    assert.equal(r.ok, true);
  });

  it("samples the left gap region of canvas pixels", () => {
    const w = 400, h = 300;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        data[i] = x < 200 ? 30 : 200;
        data[i + 1] = 40;
        data[i + 2] = 50;
        data[i + 3] = 255;
      }
    }
    const px = sampleGarageGapPixels({ width: w, height: h, data }, w, h, 0.3);
    assert.ok(px.length >= 8);
    assert.ok(px.every((p) => p.rgb[0] === 30));
  });
});

/* ── category information architecture ─────────────────────────────────────
   Performance parts remain the primary rail. Presentation/setup categories
   get a second named row, so they no longer compete with ENGINE in one flat
   strip. Stacked rows pan independently; pair layout flattens both rows into
   one vertical keyboard rail. */
it("garage tabs split performance and finishing work into named rows", () => {
  const rd = (f) => fs.readFileSync(path.join(REPO, f), "utf8");
  const sheet = rd("js/garage/setup-sheet.js");
  const css = rd("css/carsetup.css");
  assert.match(sheet, /SECONDARY_CATS\s*=\s*new Set\(\["floor",\s*"cockpit",\s*"wheels",\s*"tune",\s*"livery"\]\)/);
  assert.match(sheet, /className = "cs-tab-row"/);
  assert.match(sheet, /dataset\.tier = "Performance categories"/);
  assert.match(sheet, /dataset\.tier = "Finishing and setup categories"/);
  assert.match(css, /#cs-tabs \.cs-tab-row\s*\{[^}]*overflow-x:\s*auto/s,
    "each stacked row can pan without hiding the other tier");
  assert.match(css, /#cs-inner\[data-pair="on"\] #cs-tabs \.cs-tab-row\s*\{[^}]*display:\s*contents/s,
    "the split-pane rail remains one vertical keyboard list");
  assert.doesNotMatch(sheet, /--cs-tab-cols/, "the old count-derived packing is gone");
});

/* ACCEPTANCE (garage category tabs tap-floor): Pages live measure 852×344
 * compact wide painted fifteen #cs-tabs .cs-tab at h=30.5 with computed
 * min-height:0, caused by
 *   grid-template-rows: repeat(2, calc(var(--tap-min) + 4px))
 * plus `.cs-tab { min-height: 0 }` overriding components.css --tap.
 * Compact must keep a painted 44px floor (logical + physical; design pass 3d
 * lowered it from --tap-paint, never below WCAG 2.5.8's 24px), pan/snap instead of a 2-row tap-min grid, and leave livery
 * ⧉ chips on --chip-h / --tap-min. Folded #973's snap/width pins here. */
it("compact #cs-tabs category tabs keep the tap floor (no tap-min 2-row crush)", () => {
  const rd = (f) => fs.readFileSync(path.join(REPO, f), "utf8");
  // Strip comments so a historical note cannot trip the crush-pattern ban.
  const css = rd("css/carsetup.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const fade = rd("js/ui/scroll-fade.js");
  assert.doesNotMatch(
    css,
    /#cs-tabs[^{]*\{[^}]*grid-template-rows:\s*repeat\(\s*2\s*,\s*calc\(\s*var\(--tap-min\)/s,
    "compact short must not size #cs-tabs rows from --tap-min");
  assert.doesNotMatch(
    css,
    /#cs-inner:not\(\[data-pair="on"\]\)\[data-density="compact"\][^{]*#cs-tabs[^{]*\.cs-tab\s*\{[^}]*min-height:\s*0\s*;/s,
    "compact .cs-tab must not zero min-height over the components.css floor");
  // Compact and tall+stacked share one strip rule (comma-grouped selectors).
  const stripTab = /#cs-inner:not\(\[data-pair="on"\]\)\[data-density="compact"\] #cs-tabs \.cs-tab\s*,\s*#cs-inner:not\(\[data-pair="on"\]\)\[data-shape="tall"\] #cs-tabs \.cs-tab\s*\{/;
  const stripPane = /#cs-inner:not\(\[data-pair="on"\]\)\[data-density="compact"\] #cs-tabs\s*,\s*#cs-inner:not\(\[data-pair="on"\]\)\[data-shape="tall"\] #cs-tabs\s*\{/;
  assert.match(
    css,
    new RegExp(stripTab.source + /[^}]*min-block-size:\s*44px/s.source, "s"),
    "compact/tall category tabs floor block size at 44px");
  assert.match(
    css,
    new RegExp(stripTab.source + /[^}]*min-height:\s*44px/s.source, "s"),
    "compact/tall category tabs also keep physical min-height at 44px");
  assert.match(
    css,
    new RegExp(stripTab.source + /[^}]*min-width:\s*44px/s.source, "s"),
    "compact/tall category tabs also floor width at 44px");
  assert.match(
    css,
    new RegExp(stripPane.source + /[^}]*scroll-snap-type:\s*x\s+mandatory/s.source, "s"),
    "compact/tall strip snaps so a category is not half-clipped beside BACK");
  assert.match(
    css,
    new RegExp(stripTab.source + /[^}]*scroll-snap-align:\s*start/s.source, "s"),
    "each compact/tall category tab is a snap stop");
  // Livery ⧉ chips stay on the chip / WCAG-min rung — do not hoist them to --tap.
  assert.match(
    css,
    /\n\.cs-liv-edit\s*\{[^}]*min-height:\s*var\(--chip-h\)/s,
    "livery edit chips keep --chip-h, not the category-tab --tap floor");
  assert.match(fade, /"#cs-tabs"/,
    "ScrollFade watches #cs-tabs so the compact pan strip gets sf-l / sf-r");
});

/* UI Fit (layout-audit ios-iphone-landscape-safari@100): SAVE/LOAD/RESET
 * GARAGE FILE painted h=46 vs tapFloor 52 — plain <button>s in #cs-garage-file
 * (no .sel-edit), so components.css never floored them. Play-shape short
 * landscape: CLOSE GARAGE rides header row col 2; #cs-tabs spans the strip row.
 * Play-shape grid is also inside @media (orientation: landscape) so a portrait
 * sheet that misreads shape≠tall cannot take #cs-body { display: contents }. */
it("#cs-garage-file buttons floor at --tap-paint; play-shape tabs full-width strip", () => {
  const css = fs.readFileSync(path.join(REPO, "css/carsetup.css"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(
    css,
    /#cs-garage-file\s*>\s*button\s*\{[^}]*min-height:\s*var\(--tap-paint\)/s,
    "SAVE/LOAD/RESET GARAGE FILE must floor min-height at --tap-paint");
  assert.match(
    css,
    /#cs-garage-file\s*>\s*button\s*\{[^}]*min-block-size:\s*var\(--tap-paint\)/s,
    "logical min-block-size also floors at --tap-paint");
  assert.match(
    css,
    /#cs-inner:not\(\[data-pair="on"\]\)\[data-density="compact"\]:not\(\[data-shape="tall"\]\) #cs-tabs\s*\{[^}]*grid-column:\s*1\s*\/\s*-1\s*;/s,
    "compact play-shape #cs-tabs spans the full strip row");
  assert.match(
    css,
    /#cs-inner:not\(\[data-pair="on"\]\)\[data-density="compact"\]:not\(\[data-shape="tall"\]\) > \.sheet-foot\s*\{[^}]*grid-column:\s*2\s*;[^}]*grid-row:\s*1\s*;/s,
    "compact play-shape .sheet-foot sits in header row column 2");
  assert.match(
    css,
    /#cs-inner:not\(\[data-pair="on"\]\)\[data-density="compact"\]:not\(\[data-shape="tall"\]\) > \.sheet-foot > \.bigbtn\s*\{[^}]*min-height:\s*var\(--tap-paint/s,
    "header-row dismiss keeps --tap-paint height");
  // Landscape gate: the nearest @media before play-shape #cs-body { display:
  // contents } must be orientation:landscape — portrait must not take that path.
  const bodyRe = /#cs-inner:not\(\[data-pair="on"\]\)\[data-density="compact"\]:not\(\[data-shape="tall"\]\) > #cs-body\s*\{[^}]*display:\s*contents/;
  assert.match(css, bodyRe, "play-shape still uses #cs-body display:contents");
  const bodyAt = css.search(bodyRe);
  const mediaBefore = [...css.slice(0, bodyAt).matchAll(/@media\s*\(([^)]+)\)/g)].pop();
  assert.ok(mediaBefore && /orientation:\s*landscape/i.test(mediaBefore[1]),
    "play-shape #cs-body display:contents must sit under @media (orientation: landscape), got "
    + (mediaBefore ? mediaBefore[1] : "no @media"));
});

it("garage sheet chrome is opaque, themed, and hides a redundant BACK", () => {
  const rd = (f) => fs.readFileSync(path.join(REPO, f), "utf8");
  const sheet = rd("js/garage/setup-sheet.js");
  const css = rd("css/carsetup.css");
  assert.match(css, /#cs-inner \{[^}]*background:\s*var\(--carbon\)/s,
    "shipped garage card is opaque carbon so 3D type cannot ghost through");
  assert.match(css, /#cs-inner > \.sheet-head \{[^}]*background-color:\s*var\(--carbon\)/s,
    "header paint is an opaque color, not a translucent --grad-head shorthand");
  assert.match(css, /#cs-inner > \.sheet-head \{[^}]*background-image:\s*var\(--grad-head\)/s,
    "brand wash sits on top of carbon, never instead of it");
  {
    const head = css.slice(css.indexOf("#cs-inner > .sheet-head {"),
      css.indexOf("#cs-inner > .sheet-foot {"));
    assert.doesNotMatch(head, /isolation:\s*isolate/,
      "header isolate + translucent wash composites the WebGL canvas through BUDGET");
  }
  assert.match(css, /#cs-aero \{[^}]*width:\s*max-content/s,
    "the aero chip hugs its labels instead of stretching the car band");
  assert.match(css, /#cs-bar \{[^}]*align-items:\s*center/s,
    "CAMERA and ACTIVE AERO share one vertical centre on the bar");
  assert.match(css, /:is\(#cs-cam, #cs-photo, #cs-aero\) \{[^}]*align-items:\s*center/s,
    "aero chip centres its label+value like CAMERA, not baseline (the shared chip chrome rule, #7901 m2)");
  assert.match(css, /#cs-aero \{[^}]*flex:\s*1\s+0\s+auto/s,
    "aero chip does not shrink under the bar; it grows so a wrapped bar keeps one right edge (#5202)");
  assert.match(css, /\.cs-aero-lbl \{[^}]*flex:\s*0\s+0\s+auto/s,
    "ACTIVE AERO label never ellipsizes away under CORNER/STRAIGHT MODE");
  assert.match(css, /\.cs-aero-val \{[^}]*flex:\s*0\s+0\s+auto/s,
    "aero value does not shrink — CORNER↔STRAIGHT must not reflow the chip");
  assert.match(css, /\.cs-aero-val \{[^}]*min-width:\s*14ch/s,
    "aero value floor is STRAIGHT MODE (longest), so the chip width stays put");
  assert.match(css, /\.cs-aero-lbl \{[^}]*color:\s*color-mix\(in oklab,\s*var\(--text\)\s+62%/s,
    "ACTIVE AERO label uses the same rest colour as CAMERA");
  assert.match(css, /@media \(max-width: 820px\) \{[^]*#cs-aero \{[^}]*flex-direction:\s*column/s,
    "below the 844 phone-landscape golden, ACTIVE AERO stacks above CORNER MODE");
  assert.match(css,
    /@media \(orientation:\s*landscape\) \{[^]*#cs-cam-panel \{[^}]*width:\s*min\(60vw,\s*420px\)[^}]*max-height:\s*min\(calc\(100vh - var\(--safe-t\) - var\(--safe-b\) - var\(--gap\) \* 3 - var\(--cs-chrome-h\) \* 2 - 6px\),\s*240px\)/s,
    "landscape camera drawer has a wider scrollport, bounded by the room above the two-row bar (#5202)");
  // #15681: the open panel is capped by the stack (100%); the stack widens to the room beside the sheet, no further.
  const room = "calc(100vw - var(--safe-l) - var(--safe-r) - var(--cs-sheet-w) * var(--sheet-eff-scale, var(--ui-scale)) - var(--gap) * 2)";
  const open = "#cs-stack:has(> #cs-cam-panel:not([hidden]))";
  assert.deepEqual([/#cs-cam-panel \{[^}]*width:\s*min\(60vw,\s*420px\);\s*max-width:\s*min\(100%,/s.test(css),
    css.includes(open + " { min-width: min(60vw, 420px, " + room + "); }"), css.includes(open + " > #cs-bar { max-width: min(100%, 288px); }")],
  [true, true, true], "panel <= stack; an open stack takes the room beside the sheet; the phone bar keeps its 288px cap");
  const cap = css.match(/max-height:\s*min\(calc\(100svh[^,]+,\s*(\d+)px\)/);
  assert.ok(cap, "landscape camera cap");
  const fiveRow = 5 * 40 + 4 * 5 + 8 + 8 + 2;
  assert.ok(Number(cap[1]) >= fiveRow, `#14959 cap ${cap[1]}px fits five chip rows (${fiveRow}px)`);
  assert.match(css,
    /:root\[data-look-garage-glass="glass"\] #carsetup #cs-inner > \.sheet-head \{[^}]*background-color:\s*var\(--carbon\)/s,
    "GLASS thins the card body only — head chrome stays carbon");
  assert.match(css, /#cs-inner\[data-pair="on"\] #cs-tabs\s*\{[^}]*scrollbar-color:/s,
    "pair rail uses a themed scrollbar, not the platform white track");
  assert.match(css, /#cs-inner\[data-pair="on"\] #cs-tabs\s*\{[^}]*padding:[^;]*var\(--pad\)\s+var\(--pad\)/s,
    "pair rail keeps bottom padding so ERS can scroll fully into view");
  assert.match(css, /#cs-inner\[data-pair="on"\] #cs-tabs\s*\{[^}]*min-height:\s*0/s,
    "pair rail min-height 0 so the grid area can shrink and overflow-y scroll");
  assert.match(css, /#cs-inner\[data-pair="on"\] #cs-tabs\s*\{[^}]*max-height:\s*100%/s,
    "pair rail max-height 100% binds the scrollport to the pane-pair row");
  assert.match(css, /#cs-inner\[data-pair="on"\] #cs-tabs\s*\{[^}]*overflow-y:\s*auto/s,
    "pair rail scrolls vertically when categories overflow");
  assert.match(css, /#cs-team-card span \{[^}]*white-space:\s*normal/s,
    "garage team line wraps instead of ellipsizing the engine");
  // Hunt 2026-11-17 contracts — deepEqual of .test() flags stays off assertPinsAll
  // (match / doesNotMatch / ok(includes) pin shapes would raise the tree ceiling).
  {
    const portrait = css.match(/@media \(orientation:\s*portrait\) \{[\s\S]*?#carsetup \{([\s\S]*?)\}[\s\S]*?#cs-inner \{([\s\S]*?)\}/);
    assert.equal(!!portrait, true, "portrait #carsetup / #cs-inner block");
    assert.deepEqual({
      teamBreak: /#cs-team-card span \{[^}]*overflow-wrap:\s*break-word/s.test(css),
      teamNoAnywhere: !/#cs-team-card span \{[^}]*overflow-wrap:\s*anywhere/s.test(css),
      pairCurBreak: /#cs-inner\[data-pair="on"\] \.cs-tab-cur \{[^}]*overflow-wrap:\s*break-word/s.test(css),
      pairCurNoAnywhere: !/#cs-inner\[data-pair="on"\] \.cs-tab-cur \{[^}]*overflow-wrap:\s*anywhere/s.test(css),
      tallHideCur: /#cs-inner:not\(\[data-pair="on"\]\)\[data-shape="tall"\] #cs-tabs \.cs-tab-cur \{ display: none; \}/.test(css),
      portraitStretch: /place-items:\s*stretch\s+stretch/.test(portrait[1]),
      no70vh: !/max-height:\s*70vh/.test(portrait[2]),
      maxNone: /max-height:\s*none/.test(portrait[2]),
      scrollActive: /querySelector\('\[role="tab"\]\[aria-selected="true"\]'\)/.test(sheet)
        && /scrollIntoView\(\{ block: "nearest", inline: "nearest" \}\)/.test(sheet),
    }, {
      teamBreak: true, teamNoAnywhere: true, pairCurBreak: true, pairCurNoAnywhere: true,
      tallHideCur: true, portraitStretch: true, no70vh: true, maxNone: true, scrollActive: true,
    });
  }
  assert.match(css, /#carsetup\[data-cs-exit="one"\] #cs-back \{ display: none; \}/);
  assert.match(sheet, /root\.setAttribute\("data-cs-exit", "one"\)/);
  assert.match(sheet, /\[team\.short, team\.engine\]\.filter\(Boolean\)\.join\(" · "\)/);
  assert.doesNotMatch(sheet, /team\.engine \|\| ""\} engine/, "no redundant 'engine' suffix on the team line");
});

/* A GATE THAT CANNOT FAIL ON BLACK IS NOT A GATE (2026-09-08).
 *
 * garage-frame.mjs sampled its pixels from ctx.drawImage(#game) inside the
 * page. The WebGL2 context carries no preserveDrawingBuffer, so the drawing
 * buffer is cleared after compositing and that readback is solid black from
 * any evaluate outside the frame — measured meanRgb [0,0,0]. The gate then
 * returned ok:true on it, because every rule was written to catch a frame that
 * was too FLAT or too BRIGHT: black has spread 0 and rgbSpread 0 like a flat
 * wall, but the flat-wall rule also requires darkFrac BELOW its floor and
 * black scores 1.0, so nothing fired. The tool reported `interior.ok` on every
 * frame it was meant to judge.
 *
 * Two things hold that shut, and this pins both: the gate rejects an all-dark
 * sample, and the tool no longer reads the live canvas at all. */
describe("the interior gate on a cleared-buffer frame", () => {
  it("rejects an all-black sample instead of calling it an interior", () => {
    const black = Array.from({ length: 60 }, (_, i) => ({ rgb: [0, 0, 0], ny: i / 60 }));
    const gate = assertGarageInterior(black);
    assert.equal(gate.ok, false, "an all-black frame must never pass the interior gate");
    assert.equal(gate.reason, "all_dark");
  });

  it("rejects a near-black sample too — the clear is not always exactly 0", () => {
    const nearly = Array.from({ length: 60 }, (_, i) => ({ rgb: [3, 2, 4], ny: i / 60 }));
    assert.equal(assertGarageInterior(nearly).ok, false);
  });

  it("still passes a frame with real interior structure", () => {
    // Dark floor low, lit wall high, a bright car band — spread and colour
    // variance both real. Guards against the all_dark rule swallowing good frames.
    const good = [];
    for (let i = 0; i < 60; i++) {
      const ny = i / 60;
      good.push({ rgb: ny > 0.72 ? [18, 20, 24] : (i % 3 ? [past(i), 96, 70] : [140, 150, 165]), ny });
    }
    function past(n) { return 60 + (n * 7) % 180; }
    const gate = assertGarageInterior(good);
    assert.equal(gate.ok, true, `expected a pass, got ${JSON.stringify(gate)}`);
  });

  it("garage-frame samples the CAPTURED png, never the live canvas", () => {
    const rd = (f) => fs.readFileSync(path.join(REPO, f), "utf8");
    const frame = rd("tools/shot/garage-frame.mjs");
    const probe = rd("tools/shot/probe-page.mjs");
    assert.match(frame, /sampleGarageGapPixels/, "the gate's input comes from the sampler");
    assert.match(frame, /sharp\(pngPath\)/, "…fed from the captured PNG");
    assert.doesNotMatch(probe, /drawImage\(el/,
      "probe-page must not read the live WebGL canvas back — that is the cleared buffer");
    assert.doesNotMatch(frame, /gapSample/,
      "the drawImage-fed gapSample field is gone; nothing may depend on it again");
    assert.match(probe, /export async function awaitPresentedFrame/);
    const presented = probe.slice(probe.indexOf("export async function screenshotPresentedCanvas"),
      probe.indexOf("export async function screenshotGameCanvas"));
    assert.match(presented, /readSoftCanvasBytes/,
      "soft toDataURL is the multi-shot fast path before CDP");
    assert.match(presented, /Page\.captureScreenshot/,
      "CDP clip skips Playwright's document.fonts.ready wait that hung smoke shards 2/3");
    assert.doesNotMatch(presented, /page\.screenshot/,
      "page.screenshot waits for fonts and timed out on GHA after freeze");
    const shot = probe.slice(probe.indexOf("export async function screenshotGameCanvas"),
      probe.indexOf("export async function screenshotGameCanvas") + 2800);
    const awaitAt = shot.indexOf("awaitCaptureReady");
    const softAt = shot.indexOf("readSoftCanvasBytes");
    const freezeAt = shot.indexOf("__apex.headless(true)");
    assert.ok(awaitAt >= 0 && softAt > awaitAt,
      "strict capture readiness precedes soft toDataURL — multi-shot fast path");
    assert.ok(freezeAt < 0 || freezeAt > softAt,
      "freeze+CDP is fallback only after the soft overlay path");
  });

  it("garage-angles captures via soft helper and walks livery/spine designs", () => {
    const angles = fs.readFileSync(path.join(REPO, "tools/shot/garage-angles.mjs"), "utf8");
    assert.doesNotMatch(angles, /await page\.screenshot\(/,
      "page.screenshot waits for fonts.ready and was the smoke hang after freeze");
    assert.match(angles, /--livery/,
      "paint jobs share the camera stack; a store write is enough (LIVERY tab slams FRONT)");
    assert.match(angles, /--spine-side/,
      "crown/flank pills are walked as custom ids so a design pass does not reload per shot");
    assert.match(angles, /--zoom/,
      "counted #cs-view-in clicks so a flank mark can be judged, not just seen");
    // The WALK never reloads; the --serve / --watch session does, on purpose,
    // to pick up an edited painter (car-multi-shot-tools pins the split).
    const walkOnly = angles.slice(angles.indexOf("async function walk("), angles.indexOf("async function serveSession"));
    assert.doesNotMatch(walkOnly, /page\.reload\(/,
      "no second boot — openGarage + store writes keep ONE Chromium");
  });
});


describe("garage capture CLI preflight", () => {
  const preflight = async args => {
    const { runInNewContext } = await import("node:vm");
    const paths = await import("../../tools/lib/output-paths.mjs");
    const src = fs.readFileSync(path.join(REPO, "tools/shot/garage-frame.mjs"), "utf8");
    const prefix = src.slice(src.indexOf("const argv ="), src.indexOf("mkdirSync(outDir"));
    return runInNewContext(prefix, { ROOT: REPO, resolve: path.resolve, process: { argv: ["node", "garage-frame", ...args] }, exitIfHelp() {}, ...paths }, { filename: path.join(REPO, "tools/shot/garage-frame.mjs") });
  };
  it("rejects source directories before any output or browser activity", async () => {
    await assert.rejects(preflight(["--out", "js"]), /not inside/);
  });
  it("rejects unknown backends, invalid viewports and missing values", async () => {
    for (const args of [["--backend", "typo"], ["--viewport", "NaNx900"], ["--viewport", "0x900"], ["--out"]])
      await assert.rejects(preflight(args), /backend|viewport|needs a value/);
  });
});


it("tool containment accepts dot-prefixed child names and rejects traversal", async () => {
  const { resolveContainedChild } = await import("../../tools/lib/output-paths.mjs");
  assert.equal(resolveContainedChild(REPO, "..capture"), path.join(REPO, "..capture"));
  assert.throws(() => resolveContainedChild(REPO, "../escape"), /escapes/);
});

it("capture output cannot escape through an existing directory symlink", async () => {
  const { assertOutputDir } = await import("../../tools/lib/output-paths.mjs");
  const root = fs.mkdtempSync(path.join(REPO, "scratch", "capture-path-"));
  try {
    fs.mkdirSync(path.join(root, "artifacts")); fs.mkdirSync(path.join(root, "js"));
    fs.symlinkSync(path.join(root, "js"), path.join(root, "artifacts", "alias"), "dir");
    assert.throws(() => assertOutputDir(path.join(root, "artifacts", "alias", "capture"), root), /not inside/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// #5202: CAMERA / PHOTO / ACTIVE AERO are fixed menu chrome. They rode --tap / --chip-h, which the GARAGE look's
// BUTTON SIZE knob rescales on #carsetup: at Bryce's 125 % they painted 65 / 60 / 65 px on an 852x393 iPhone,
// PHOTO shorter than CAMERA. One constant height, and nothing a setting can move feeds it.
it("the garage overlay buttons are one fixed height, whatever BUTTON SIZE, UI SIZE or TEXT SIZE say (#5202)", () => {
  const css = fs.readFileSync(path.join(REPO, "css/carsetup.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const KNOBS = /--tap|--chip-h|--ui-scale|--hud-|--look-|--fs-|\bem\b|rem\b|v[wh]\b|%/;
  const stack = /#cs-stack \{([^}]*)\}/.exec(css)[1];
  const h = /--cs-chrome-h:\s*([^;]+);/.exec(stack), chip = /--cs-chip-h:\s*([^;]+);/.exec(stack);
  assert.equal(h && h[1].trim(), "max(44px, calc(44px / var(--cs-placement-scale, 1)))", "the shared height compensates for a shrinking placement scale, and can still grow with the stack");
  assert.equal(chip && chip[1].trim(), "40px", "the camera panel's chips are a constant too");
  assert.equal((css.match(/--cs-chrome-h:/g) || []).length, 1, "no context re-declares the height");
  assert.equal((css.match(/--cs-chip-h:/g) || []).length, 1, "no context re-declares the chip height");
  // Every rule that names one of the three buttons: the only height is the shared token.
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /#cs-(cam|photo|aero)(?![\w-])/.test(m[1]));
  const sized = new Set();
  for (const [, sel, body] of rules) {
    for (const d of body.matchAll(/(?:^|;)\s*((?:min-|max-)?height)\s*:\s*([^;]+)/g)) {
      const want = d[1] === "height" ? "var(--cs-chrome-h)" : d[1] === "min-height" ? "0" : null;
      assert.equal(d[2].trim(), want, `${sel.trim()} { ${d[1]} } must be the shared fixed height`);
      assert.doesNotMatch(d[2], KNOBS);
      if (d[1] === "height") for (const id of sel.match(/#cs-(?:cam|photo|aero)(?![\w-])/g)) sized.add(id);
    }
  }
  assert.deepEqual([...sized].sort(), ["#cs-aero", "#cs-cam", "#cs-photo"], "all three take the ONE height (shared top and bottom on the bar)");
  assert.match(css, /#cs-bar \{[^}]*align-items:\s*center/s);
  for (const [, sel, body] of [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /\.cs-view-btn(?![\w-.])/.test(m[1])))
    for (const d of body.matchAll(/(?:^|;)\s*((?:min-|max-)?height)\s*:\s*([^;]+)/g))
      assert.equal(d[2].trim(), d[1] === "height" ? "var(--cs-chip-h)" : "0", `${sel.trim()} { ${d[1]} } must be the fixed chip height`);
  // The look knob still scales the SHEET's buttons; the overlay must not read what it writes.
  assert.match(fs.readFileSync(path.join(REPO, "css/overlays.css"), "utf8"), /:root\[data-look-garage-btn\] #carsetup \{ --tap:[^}]*--chip-h:/);
});

// #5672: at 844x390, UI 70, a career R&D row was 694-1,177 px tall (text broken letter by letter in 47 px beside a
// nowrap RESEARCH pill), and the livery editor's literal 44px tabs painted 30.8 px inside the sheet zoom.
it("locked R&D rows wrap the RESEARCH pill and the livery editor reads var(--tap)", async () => {
  const { cssRules, decl } = await import("../helpers/css-rules.mjs");
  const cs = cssRules(fs.readFileSync(path.join(REPO, "css/carsetup.css"), "utf8"));
  const gx = cssRules(fs.readFileSync(path.join(REPO, "css/garage-experience.css"), "utf8"));
  assert.deepEqual([
    decl(cs, ".cs-opt.locked", "flex-wrap"),
    decl(cs, ".cs-opt.locked .cs-opt-main", "flex"),
    decl(cs, ".cs-opt.locked .cs-opt-cost.research", "margin-inline-start"),
    decl(gx, '.cs-liv-editor [role="tab"]', "min-height"),
    decl(gx, ".cs-liv-editor > .cs-liv-ed-btns > button", "min-height"),
  ], ["wrap", "1 1 16ch", "auto", "var(--tap)", "var(--tap)"]);
  assert.equal(decl(gx, /cs-opt-desc\[data-liv-section\]/, "display"), "block",
    "section notes (COLOUR PALETTE copy) stay visible on a compact phone sheet");
  assert.equal(decl(gx, '.cs-liv-editor [role="tabpanel"] > *', "flex"), "0 0 auto",
    "tab rows do not shrink over each other");
  assert.equal(decl(cs, "#carsetup:has(.cs-liv-editor) #cs-inner", "background"), "var(--carbon)",
    "paint editor panel is opaque over the garage wall");
});

// #16297 P1: ScrollFade masks the whole pane, pinned bars included, so CANCEL / SAVE & FIT faded out like a disabled
// button. The pane drops the fade and the bar's own shadow says "more below".
it("the livery editor's pinned bars are not faded, and the save bar carries the more-below cue", async () => {
  const { cssRules, decl } = await import("../helpers/css-rules.mjs");
  const gx = cssRules(fs.readFileSync(path.join(REPO, "css/garage-experience.css"), "utf8"));
  const pane = ".pane:has(.cs-liv-ed-btns)";
  assert.deepEqual([decl(gx, pane, "--sfade-t"), decl(gx, pane, "--sfade-b")], ["0px", "0px"]);
  const cue = decl(gx, ".pane.sf-b .cs-liv-editor > .cs-liv-ed-btns", "box-shadow");
  assert.ok(cue && cue !== "none", "the save bar casts a shadow while there is more below");
  const cap = decl(gx, ".cs-liv-editor > [data-liv-strip]", "box-shadow");
  assert.ok(cap && cap !== "none", "the pinned tabs cover the pane's top pad, where rows would show");
});
