#!/usr/bin/env node
// LAYOUT AUDIT — one CLI for menu geometry, screenshots, and DOM dumps.
// @doc ONE CLI for menu geometry + PNG/DOM capture: clip/tap/overflow matrix, `--gallery`, `--screen=ID`, `--survey`.
// @skill survey-ui-matrix
//
// Catalog: menu-screens.mjs. Capture engine: menu-capture.mjs (library, not a CLI).
//
//   node tools/ui/layout-audit.mjs --help
//   node tools/ui/layout-audit.mjs --list
//   node tools/ui/layout-audit.mjs --report
//   node tools/ui/layout-audit.mjs --diff=audit.before.json [--after=audit.json]
//
//   # Geometry matrix (default) — clip / tap / overflow / starved
//   node tools/ui/layout-audit.mjs
//   node tools/ui/layout-audit.mjs --screens=select,garage --viewports=ios-*
//   node tools/ui/layout-audit.mjs --shots --dom          # + PNG / DOM per cell
//   node tools/ui/layout-audit.mjs --scale=100,130 --circuits=jeddah
//   node tools/ui/layout-audit.mjs --theme=dark,light       # theme axis (default dark)
//
//   # Fast PNG + DOM gallery (one boot per viewport, resumable, parallel)
//   node tools/ui/layout-audit.mjs --gallery
//   node tools/ui/layout-audit.mjs --gallery --screens=title,garage --jobs=1
//   node tools/ui/layout-audit.mjs --gallery --force
//
//   # One screen
//   node tools/ui/layout-audit.mjs --screen=settings
//   node tools/ui/layout-audit.mjs --screen=settings --lang=en-XA
//   node tools/ui/layout-audit.mjs --screen=garage --viewport=ios-iphone-portrait
//
//   # Title-path recipe (six screens @ play-shape landscape + shots)
//   node tools/ui/layout-audit.mjs --survey
//   npm run ui:survey
//
// Output:
//   geometry → artifacts/layout-audit/{audit.json,index.html,timings-*.json,shots/,dom/}
//   gallery  → artifacts/layout-audit/gallery/{manifest.json,index.html,shots/,dom/}
//
// --scale joins the viewport axis (`ios-iphone-landscape@130`). Raise --jobs=N
// only when /proc/loadavg first field is under ~3.
import { styles as galleryStyles, escapeHtml as galleryEscape } from "../lib/screenshot-gallery.cjs";
import { captureAuditEnvironment, captureAuditSource, captureAuditSelectors, auditFindingSelectors } from "./explorer/audit-evidence.mjs";
import { fileURLToPath } from "node:url";
import { isMain } from "../lib/is-main.mjs";
import fs from "node:fs";
import path from "node:path";
import { applyScale, appliedTag, parseScales, scaleTag } from "./ui-scale-axis.mjs";
import { parseCircuits, circuitTag, pickCircuit } from "./circuit-axis.mjs";
import { launchChromium, startStaticServer } from "../lib/harness.mjs";
import { collectDomInfo } from "./css-play.mjs";
import { hudControlClashes, probeHudElements } from "../lib/hud-geometry.mjs";
import { HUD_TARGETS } from "../lib/hud-survey-matrix.mjs";
import { isBad, issueCount } from "./audit-summary.mjs";
import { runDiff, auditCellKey } from "./audit-diff.mjs";
import { CliArgError, makeFlags } from "../lib/cli-args.mjs";
import { SCREENS, VIEWPORTS, pickScreens, pickViewports, seedOwnerProfile } from "./menu-screens.mjs";
import { measurePaintInPage, summarisePaint, paintLine, paintInsets } from "../lib/paint-floor.mjs";
import { resetToTitleState, titleUsable as isTitleUsable } from "./ui-reset.mjs";
import { ensureTapFloor } from "./tap-floor.mjs";
import { createLayoutAuditTimings } from "./layout-audit-timings.mjs";
import { parseThemes, themeTag, themeInitScript, rowTheme, THEME_KEY } from "./theme-axis.mjs";
import {
  runMenuGallery,
  runMenuShot,
  reportMenuGallery,
  printMenuCatalog,
  printArchivePlan,
  archiveViewports,
  urlWithLang,
  waitScreenReady,
} from "./menu-capture.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GALLERY_OUT = path.join(ROOT, "artifacts", "layout-audit", "gallery");
const GEOM_OUT = path.join(ROOT, "artifacts", "layout-audit");
const SURVEY_SCREENS = "title,select,garage,settings,career,datahub";
const SURVEY_VIEWPORTS = "ios-iphone-landscape";

export const LAYOUT_AUDIT_HELP = `layout-audit — menu geometry + screenshot/DOM capture

  --list                         screen / viewport catalog (no browser)
  --report                       summarize last --gallery run
  --diff=BEFORE.json [--after=F] compare a saved audit.json with the current one
                                 (no browser; exit 1 on a new finding)
  --help

  (default)                      geometry matrix → artifacts/layout-audit/
  --shots / --dom                add PNG / structured DOM to geometry cells
  --screens=a,b / --viewports=   filter cells (wildcards: ios-*)
  --scale=100,130 / --circuits=  UI-scale and map-circuit axes
  --theme=dark,light             theme axis (default dark): context colorScheme AND
                                 the game's own uiTheme setting; rows carry \`theme\`
  --safe=L,T,R,B                 override every cell's notch insets (CSS px; e.g. 59,0,59,21 = landscape iPhone Pro)
  --lang=TAG                     I18n query (?lang=); en-XA = pseudo-locale stress
  --json                         print this run's rows as one JSON object on stdout;
                                 json keys: { ok, outDir, rows, skipped, bad }
  --jobs=N                       parallel viewports (default 3 geometry / 2 gallery)

  --gallery                      fast PNG+DOM only (no geometry probe)
  --screen=ID                    one screen PNG+DOM (implies gallery cell)
  --viewport=NAME                viewport for --screen= (default ios-iphone-landscape)
  --survey                       title-path recipe (6 screens @ landscape + --shots)
  --force                        recapture gallery cells (skip resume)
  --archive                      with --gallery: the UI archive matrix, every screen x {default, bryce}
                                 x {portrait, landscape, desktop}; manifest cells carry archive names
  --dry-run                      with --gallery --archive: print the matrix plan, launch no browser
  --out=DIR                      gallery output (default artifacts/layout-audit/gallery)

Legacy: --capture-only is an alias for --gallery.
`;
function printHelp() { console.log(LAYOUT_AUDIT_HELP); }

// Every flag parseArgv reads. An unknown flag is a CliArgError, never a shrug: before this list a typo
// (`--plan`, `--scales=`) fell through to the FULL 63-screen x 17-viewport browser run (~1 h).
export const LAYOUT_AUDIT_FLAGS = ["--help", "--list", "--report", "--diff", "--after", "--gallery", "--capture-only",
  "--screen", "--screens", "--viewport", "--viewports", "--survey", "--force", "--shots", "--dom", "--json", "--jobs",
  "--scale", "--circuits", "--theme", "--lang", "--safe", "--out", "--archive", "--dry-run"];

/** `--safe=L,T,R,B` → {l,t,r,b} CSS px, or null. Four finite non-negative numbers, else a CliArgError. */
export function parseSafe(v) {
  if (v == null) return null;
  const n = v.split(",").map(Number);
  if (n.length !== 4 || n.some((x) => !Number.isFinite(x) || x < 0)) throw new CliArgError(`--safe= needs L,T,R,B (four CSS px values >= 0), got "${v}"`);
  return { l: n[0], t: n[1], r: n[2], b: n[3] };
}

// A pointer-transparent readout can obscure a button without blocking its tap.
// Use the HUD survey's visibility and containment rules, excluding HUD vs HUD.
export function hudTouchOverlaps(records) {
  const visible = records.filter((r) => r.visible && !r.fadedByAncestor);
  return hudControlClashes(visible.filter((r) => r.role === "hud"), visible.filter((r) => r.role === "ctrl"));
}

export function hudOverlapSamples(first, last) {
  const a = new Set(hudTouchOverlaps(first)), b = new Set(hudTouchOverlaps(last));
  const hudOverlap = [...new Set([...a, ...b])].sort();
  return { hudOverlap, hudOverlapTransient: hudOverlap.filter((pair) => a.has(pair) !== b.has(pair)) };
}

// Retain rootPresent for --diff while giving every report the same skip reason.
// Older audit.json rows can re-enter the gallery during a partial run.
export function markAbsentRoot(row) {
  if (row.rootPresent === false && !row.skipped) row.skipped = "Screen root missing or hidden";
  return row;
}

export function mergeAuditRows(prior, rows) {
  const refreshed = new Set(rows.map(auditCellKey));
  return [...prior.filter((p) => !refreshed.has(auditCellKey(p))).map(markAbsentRoot), ...rows];
}

export function parseArgv(argv) {
  makeFlags(argv, LAYOUT_AUDIT_FLAGS); // throws CliArgError on an unknown --flag, before any launch
  const has = (f) => argv.includes(f);
  const arg = (prefix) => {
    const hit = argv.find((a) => a.startsWith(prefix));
    return hit ? hit.slice(prefix.length) : null;
  };
  const gallery = has("--gallery") || has("--capture-only");
  const screen = arg("--screen=");
  const archive = has("--archive");
  if (archive && (!gallery || screen)) throw new CliArgError("--archive needs --gallery (and no --screen=)");
  if (has("--dry-run") && !archive) throw new CliArgError("--dry-run applies to --gallery --archive only");
  if (archive && arg("--viewports=")) throw new CliArgError("--archive fixes the viewports; drop --viewports=");
  const survey = has("--survey");
  let screenPat = arg("--screens=");
  let viewportPat = arg("--viewports=");
  let jobsDefault = gallery || screen ? 2 : 3;
  if (survey) {
    if (!screenPat) screenPat = SURVEY_SCREENS;
    if (!viewportPat) viewportPat = SURVEY_VIEWPORTS;
    jobsDefault = 1;
  }
  return {
    help: has("--help") || has("-h"),
    list: has("--list"),
    report: has("--report"),
    diff: arg("--diff=") || (argv.indexOf("--diff") >= 0 ? argv[argv.indexOf("--diff") + 1] : null),
    after: arg("--after="),
    gallery: gallery || !!screen,
    screen,
    survey,
    force: has("--force"),
    wantShots: has("--shots") || survey || gallery || !!screen,
    wantDom: has("--dom") || gallery || !!screen,
    json: has("--json"),
    jobs: Number(arg("--jobs=") || String(jobsDefault)) || jobsDefault,
    screens: pickScreens(SCREENS, screenPat),
    archive,
    dryRun: has("--dry-run"),
    viewports: archive ? archiveViewports()
      : pickViewports(VIEWPORTS, viewportPat || (gallery && !screen ? "ios-iphone-landscape,ios-iphone-portrait" : null)),
    viewport: arg("--viewport=") || "ios-iphone-landscape",
    scales: parseScales(argv),
    circuits: parseCircuits(argv),
    themes: parseThemes(argv),
    lang: arg("--lang=") || null,
    safe: parseSafe(arg("--safe=")),
    outDir: arg("--out=")
      ? path.resolve(ROOT, arg("--out="))
      : (gallery || screen || has("--report") ? GALLERY_OUT : GEOM_OUT),
  };
}
// ------------------------------------------------------------------ the probe
// Runs in the page. Everything here is geometry — no screenshots, no judgement
// calls that depend on colour or style, so a result can be diffed build to build.
const PROBE = (rootSel) => {
  const vw = innerWidth, vh = innerHeight;
  const root = document.querySelector(rootSel);
  const px = (n) => Math.round(n);
  const SCROLLERS = ".pane,.panel-scroll,.scroll-y,.dh-content,#track-detail-panel,#track-detail";
  const FOCUSABLE = "button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex='-1'])";

  // A COLLAPSED <details> STILL HAS GEOMETRY, and that is not the same as being
  // on screen. Chromium hides a closed disclosure with `content-visibility:
  // hidden` on the `::details-content` PSEUDO-element: the contents are not
  // rendered and cannot be focused or tapped, but every descendant still
  // answers getBoundingClientRect() with a real box, laid out below the sheet.
  //
  // Two things follow, and both bit this tool. An ancestor walk cannot find the
  // cause — there is no ELEMENT carrying `content-visibility: hidden`, only a
  // pseudo-element, so a loop over parentElement reports nothing while the
  // computed styles of the element itself look perfectly ordinary. And the
  // offscreen check below then reads those phantom boxes as controls sitting
  // past the viewport with no scroller to reach them.
  //
  // MEASURED on the ADVANCED panel, whose "Advanced" disclosure ships closed:
  // #adv-details is 50px tall while its own content box is 604px tall at y=819,
  // outside a sheet that ends at 909 — so #pm-lock, #pm-speedsteer, #pm-line,
  // #pm-help, #pm-rate and #pm-expo were reported offscreen in six cells of the
  // matrix. Raising type to the --fs-micro floor grew those notional boxes and
  // pushed more of them past the line (ipad-portrait 1 -> 3, windowed 3 -> 6),
  // which read exactly like a regression and was nothing a player could see.
  //
  // checkVisibility() is the question actually being asked — "is this being
  // rendered" — and it returns false inside a collapsed disclosure where the
  // three computed properties below all look fine. Same family as the
  // `display: contents` trap documented on `clipper` further down: a box that
  // exists in the geometry API but not on the screen.
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    if (typeof el.checkVisibility === "function" && !el.checkVisibility()) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && cs.opacity !== "0";
  };
  const desc = (el) => el.id ? "#" + el.id
    : (el.className && typeof el.className === "string"
        ? el.tagName.toLowerCase() + "." + el.className.trim().split(/\s+/).slice(0, 2).join(".")
        : el.tagName.toLowerCase());
  // The nearest ancestor that CLIPS: overflow hidden/auto/scroll in either axis
  // AND actually generates a box to clip against.
  //
  // `display: contents` is the trap here. Such an element is replaced by its
  // children for layout, so it has a 0x0 rect while those children lay out
  // normally — and an overflow declaration on it clips nothing. Counting it as a
  // clipper makes every child look like it escapes by hundreds of pixels in BOTH
  // directions at once, which is the tell. The lighting tuner's #lt-rail goes
  // `display: contents` on a wide sheet so its children become grid items of the
  // sheet, and that alone produced 34 phantom findings the first time this
  // screen was ever measured. A zero-area box is excluded for the same reason.
  const clipper = (el) => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (!/(hidden|auto|scroll|clip)/.test(cs.overflowY + cs.overflowX)) continue;
      if (cs.display === "contents") continue;
      const nr = n.getBoundingClientRect();
      if (nr.width < 1 || nr.height < 1) continue;
      return n;
    }
    return null;
  };

  const out = {
    // NOT `viewport`: the cell already carries the viewport's NAME, and
    // Object.assign(cell, probe) would overwrite it with this box — which is
    // exactly what happened, leaving every row keyed "[object Object]".
    box: { w: vw, h: vh, dpr: devicePixelRatio },
    bodyClass: [...document.body.classList].join(" "),
    rootPresent: !!root && visible(root),
    clipped: [], offscreen: [], smallTaps: [], truncated: [], scrollers: [],
    docOverflowX: document.documentElement.scrollWidth > vw + 1,
  };
  if (!root) return out;

  // CLIPPED: a visible element whose box escapes the thing that clips it. Text
  // nodes are excluded via the element list; a 1px slack absorbs sub-pixel layout.
  for (const el of root.querySelectorAll("*")) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    const c = clipper(el);
    if (!c) continue;
    const cr = c.getBoundingClientRect();
    const cs = getComputedStyle(c);
    // A scroll container legitimately holds content past its box on the axis it
    // SCROLLS — that is what scrolling is. Both axes count: the data hub's tab
    // strip is `overflow-x: auto`, and flagging its off-screen tabs as clipped
    // reported two false findings on a strip that works exactly as designed.
    const canScrollY = /(auto|scroll)/.test(cs.overflowY);
    const canScrollX = /(auto|scroll)/.test(cs.overflowX);
    const overBottom = r.bottom > cr.bottom + 1, overTop = r.top < cr.top - 1;
    const overRight = r.right > cr.right + 1, overLeft = r.left < cr.left - 1;
    const bad = (!canScrollY && (overBottom || overTop)) || (!canScrollX && (overRight || overLeft));
    if (bad && r.height > 2 && r.width > 2) {
      out.clipped.push({ el: desc(el), by: desc(c),
        past: { top: px(cr.top - r.top), bottom: px(r.bottom - cr.bottom),
                left: px(cr.left - r.left), right: px(r.right - cr.right) },
        text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40) });
    }
  }

  // OFFSCREEN / SMALL TAPS: only things a player is meant to hit.
  //
  // A row scrolled below the fold of a LIST is not off screen, it is the list —
  // the first run of this probe called 35 circuit rows a finding on a phone and
  // buried the real ones. Only a control with no scrollable ancestor, which
  // therefore nothing can bring into view, counts as unreachable. The rest are
  // counted separately as `belowFold`, which is information, not a defect.
  //
  // The tap floor is the project's own `--tap` token, not a hard 44: the density
  // ladder in css/tokens.css drops it to 40 on a landscape phone deliberately,
  // and a probe that argues with a design decision every run gets ignored.
  //
  // READ IT OFF <body>, NOT :root. THE TOUCH LADDER IS DECLARED ON `body`, not
  // on `:root` — `css/tokens.css` raises the floor with
  // `body:not(.desktop) { --tap: 52px }`, because the class game.js toggles
  // lives there. Asking `documentElement` therefore returns the 44px DESKTOP
  // floor on every device, phones included, and this probe spent its whole life
  // measuring touch layouts against the mouse target. Measured on a 852x393
  // coarse-pointer phone: :root says 44px, body says 52px. That 8px is not a
  // rounding difference — it is the entire touch ladder, so every "soft" count
  // this tool has ever reported for a phone was an UNDERCOUNT, and the circuit
  // list's 45px rows passed a floor they miss by 7px.
  // ONE definition (tools/ui/tap-floor.mjs, installed as window.__apexTap by
  // ensureTapFloor before this probe): body `--tap` (44 when unreadable) and
  // WCAG 24, sizes in CSS px (painted ÷ currentCSSZoom, label union) — the
  // same floors and the same box menu-mock and fit-audit now judge.
  const T = window.__apexTap;
  if (!T) throw new Error("tap-floor not installed (ensureTapFloor)");
  const floors = T.floors();
  const tapFloor = floors.comfy;
  const softFloor = floors.smallTapsFloor ?? tapFloor;
  out.tapFloor = tapFloor;
  // Two thresholds, because they mean different things. WCAG 2.2 SC 2.5.8 (AA)
  // is 24x24 CSS px and is a CONFORMANCE floor — under it is a real defect.
  // 44 (2.5.5 AAA, Apple HIG) and our own `--tap` are house comfort targets, so
  // a 40px full-width circuit row with 24px of spacing around it is compliant
  // and merely below our preference. Counting both as one number had the grid
  // reporting 40 "violations" on a screen that has none.
  // smallTapsFloor is max(--tap, --tap-paint) in CSS px (#13149): tapFloor names
  // `--tap`; thresholds.smallTaps.floor is what the soft list actually judges.
  out.thresholds = {
    smallTaps: { floor: softFloor, slack: T.TAP_SLACK, layoutTap: tapFloor, paintTap: floors.comfyPaint ?? tapFloor },
    tinyTaps: { floor: floors.wcag, slack: T.TAP_SLACK },
  };
  const softJudge = { wcag: floors.wcag, comfy: softFloor };
  out.units = "CSS px (map metrics retain their native percent/buffer units)";
  out.tinyTaps = [];
  out.belowFold = 0;
  // ANY ancestor that can actually scroll to it, in either axis — not the
  // project's named `.pane` list. The data hub's tab strip is a plain
  // `overflow-x: auto` div, so a selector-based check called its last tab
  // unreachable when a swipe brings it in. Ask the computed style, not a list.
  const scrollerAncestor = (el) => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      const scrollsY = /(auto|scroll)/.test(cs.overflowY) && n.scrollHeight - n.clientHeight > 1;
      const scrollsX = /(auto|scroll)/.test(cs.overflowX) && n.scrollWidth - n.clientWidth > 1;
      if (scrollsY || scrollsX) return n;
      if (n === root) break;
    }
    return null;
  };
  // THE TAP TARGET IS THE LABEL, NOT THE BOX THE BROWSER PAINTS. A checkbox or
  // radio wrapped in a <label> (or pointed at by one via `for`) is activated by
  // clicking anywhere in that label, so the label's rect is what a finger has to
  // hit. Measuring the <input> alone reports every checkbox in the app at the
  // ~13x13 the platform paints it and calls each one a WCAG failure — which is
  // both wrong and, worse, wrong in a way that hides the real ones. WCAG SC
  // 2.5.8 measures the ACTIVATION target, and that is the union of the two.
  // (The <label> union lives in tap-floor.mjs measureTapTarget.)
  const targetRect = (el) => T.measure(el, root).box;
  for (const el of root.querySelectorAll(FOCUSABLE)) {
    if (!visible(el)) continue;
    const m = T.measure(el, root);
    const r = m.box;
    const off = r.right < -0.5 || r.bottom < -0.5 || r.left > vw + 0.5 || r.top > vh + 0.5;
    if (off) {
      if (scrollerAncestor(el)) out.belowFold++;
      else out.offscreen.push({ el: desc(el), box: [px(r.left), px(r.top), px(r.width), px(r.height)],
        text: (el.textContent || "").trim().slice(0, 24) });
    }
    const judged = T.judge(m, softJudge);
    if (judged.small) {
      const rec = { el: desc(el), w: px(m.w), h: px(m.h),
        text: (el.textContent || "").trim().slice(0, 24) };
      out.smallTaps.push(rec);
      if (judged.tiny) out.tinyTaps.push(rec);
    }
  }

  // TRUNCATED: ellipsised text. Not always a bug — often the point — but it is
  // the difference between "SUSPENSION" and "SUSPENSI…" and worth counting.
  for (const el of root.querySelectorAll("*")) {
    if (!visible(el) || el.children.length) continue;
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow === "ellipsis")
      out.truncated.push({ el: desc(el), text: (el.textContent || "").trim().slice(0, 30) });
  }

  // UNDER THE HARDWARE: does anything interactive sit inside the safe-area
  // inset — behind a notch, a Dynamic Island, or a home indicator?
  //
  // This is the axis the project claims to handle and never verified. The tokens
  // are right (`--safe-t/r/b/l` over `env(safe-area-inset-*)`, with
  // viewport-fit=cover), which is the half most projects get wrong — but nothing
  // asserted that every screen actually uses them. And the insets are NOT the
  // same in both orientations: held sideways the notch moves to the SIDE, which
  // is the orientation this game is played in and the one where a mis-inset
  // control is least likely to be noticed by eye.
  //
  // Playwright cannot emulate a physical notch — `env(safe-area-inset-*)` is 0
  // in Chromium's device emulation — so the sweep INJECTS the insets by setting
  // `--sat/--sar/--sab/--sal` on :root before probing (see applyInsets below).
  // That matters: the tokens are what `.screen`'s padding is built from, so the
  // layout actually REFLOWS, and the question the check asks becomes the right
  // one — does this screen move its content out of the way when the insets are
  // real? A screen that positions from the viewport edge instead of the tokens
  // does not move, and is flagged.
  // Comparing un-inset emulator geometry against real-device inset numbers, as
  // the first version of this did, flags 47 cells out of 60 and means nothing.
  const cssPx = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  const rs = getComputedStyle(document.documentElement);
  const inset = {
    t: cssPx(rs.getPropertyValue("--sat")), r: cssPx(rs.getPropertyValue("--sar")),
    b: cssPx(rs.getPropertyValue("--sab")), l: cssPx(rs.getPropertyValue("--sal")),
  };
  out.inset = inset;
  // CHROME, NOT CONTENT. A row inside a scroll region that happens to sit low in
  // its list is not under the hardware in any meaningful sense — you scroll it.
  // What matters is whether the things that CANNOT move — close buttons, action
  // bars, tab strips, absolutely-positioned toggles — and the scroll REGIONS
  // themselves stay clear. Checking every focusable element instead reported the
  // circuit list, the garage's option list and the career slot picker on every
  // phone cell, which is the same mistake `belowFold` already exists to avoid.
  out.underHardware = [];
  if (inset.t || inset.r || inset.b || inset.l) {
    const intrusion = (r) => {
      const into = {
        top: px(inset.t - r.top), bottom: px(r.bottom - (vh - inset.b)),
        left: px(inset.l - r.left), right: px(r.right - (vw - inset.r)),
      };
      return { into, worst: Math.max(into.top, into.bottom, into.left, into.right) };
    };
    const onScreen = (r) => r.width >= 1 && r.height >= 1
      && r.right >= 0 && r.bottom >= 0 && r.left <= vw && r.top <= vh;
    const seen = new Set();
    const consider = (el, r, label) => {
      if (seen.has(el) || !onScreen(r)) return;
      seen.add(el);
      const { into, worst } = intrusion(r);
      if (worst > 1) out.underHardware.push({ el: desc(el), into, worst, kind: label,
        text: (el.textContent || "").trim().slice(0, 24) });
    };
    for (const el of root.querySelectorAll(FOCUSABLE)) {
      if (!visible(el) || scrollerAncestor(el)) continue;
      consider(el, targetRect(el), "control");
    }
    for (const el of root.querySelectorAll(SCROLLERS)) {
      // Matching `.pane` is not the same as BEING a scroll region: #cr-left and
      // #cr-right carry the class but go `overflow: visible` in the stacked
      // layout, where they are ordinary full-height blocks inside a scrolling
      // body. Measured as scrollers they read as 858px of intrusion, which is
      // just their content height. Ask the computed style, as everywhere else.
      if (!visible(el)) continue;
      const cs = getComputedStyle(el);
      if (!/(auto|scroll)/.test(cs.overflowY + cs.overflowX)) continue;
      consider(el, el.getBoundingClientRect(), "scroll region");
    }
  }

  // SCROLLERS: how much is hidden, and how close to the floor of its sheet the
  // region reaches — the measurement that caught the action bar stealing a row.
  const sheet = root.querySelector(".sheet") || root;
  const sr = sheet.getBoundingClientRect();
  for (const el of root.querySelectorAll(SCROLLERS)) {
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    if (!/(auto|scroll)/.test(cs.overflowY + cs.overflowX)) continue;
    const r = el.getBoundingClientRect();
    out.scrollers.push({ el: desc(el), box: [px(r.width), px(r.height)],
      hidden: px(el.scrollHeight - el.clientHeight), toFloor: px(sr.bottom - r.bottom) });
  }

  // STARVED: a scroll region with content to show and no height to show it in.
  //
  // THIS IS THE FINDING THE FIRST SIX MONTHS OF THIS TOOL COULD NOT SEE, and it
  // has cost three separate investigations. Every other check here asks whether
  // something is in the wrong PLACE — clipped, off screen, under the notch. A
  // list crushed to two pixels is in exactly the right place. It clips nothing,
  // it overflows nothing, it sits inside its parent, and the cell scores GREEN.
  //
  // Three real ones, all found by eye, none by this tool:
  //   - js/ui/sheet-shape.js exists because #sel-tracks got TWO PIXELS on a
  //     rotated monitor. The header of that file is the write-up.
  //   - #sel-tracks again, 2026-08-12, on a landscape phone at UI SIZE 150% —
  //     the same two pixels down a different path (flex shrink), and portrait
  //     scored green at 80/100/130 the whole time it was broken.
  //   - #cs-options, the garage's parts list, NINE PIXELS on a portrait phone at
  //     150%: a screen whose entire purpose is choosing parts, showing none.
  //
  // The shape is always identical: `scrollHeight` says there is content,
  // `clientHeight` says there is nowhere to put it. Both numbers were already
  // being recorded in `scrollers` above and nothing compared them.
  //
  // The floor is 44 DEVICE px, not own units: this is a question about what a
  // player can see and touch, so it is measured in the pixels their eyes are on,
  // the same reasoning as `tinyTaps`. Under one tap target of height, a vertical
  // list is not a short list, it is an absent one. `hidden > 8` keeps a region
  // that genuinely has nothing to scroll out of it — an empty list is a data
  // state, not a layout defect. overflow-y only, so a horizontal chip strip
  // (`overflow-x: auto; overflow-y: hidden`) is not dragged in by its height.
  out.starved = [];
  for (const el of root.querySelectorAll(SCROLLERS)) {
    if (!visible(el)) continue;
    if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY)) continue;
    const r = el.getBoundingClientRect();
    const hidden = el.scrollHeight - el.clientHeight;
    if (hidden > 8 && r.height < 44) {
      out.starved.push({ el: desc(el), h: px(r.height), hidden: px(hidden),
        text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40) });
    }
  }

  // DEEP SCROLL: the other end of the same axis, and the other thing this tool
  // cannot see. `starved` catches a region with NO room. This catches one with
  // far too little — a body the player has to wind through five screens of.
  //
  // It is not a clipping bug and it never will be: everything is reachable,
  // nothing overflows, no control is under the notch, and the cell is GREEN.
  // MEASURED by hand, pause SETTINGS: 5.2 screens of scroll on a landscape phone
  // at UI SIZE 150%, 3.4 in portrait, and 1.0 on an iPad. Nothing in this probe
  // could tell those apart, so "the settings menu is a mile long on a phone" was
  // only ever findable by opening it and scrolling.
  //
  // INFORMATION, NOT A FINDING — and that is a correction, made by running it.
  // It shipped as amber on the reasoning below, and the first 84 cells of the
  // full matrix flagged 21 of them: #select (a list of FORTY circuits), HOW TO
  // PLAY and the career guide (prose documents), the garage's livery list. Those
  // are not defects. They are long lists, and a long list is allowed to be long.
  //
  // The measurement cannot tell "a form that should have been arranged better"
  // from "a list with forty things in it" — that distinction is about what the
  // content MEANS, and nothing here has access to that. A check that is wrong a
  // quarter of the time trains the eye to skip it, which is exactly how the
  // skipped-cell count came to be ignored for three runs. So it is reported as a
  // ranked table for a human to read, the same standing `belowFold` already has
  // in this file, and it colours nothing.
  //
  // It still earns its place: pause SETTINGS at 5.2 screens is the number that
  // started this, and no other check in the tool could produce it. 3.0 stays as
  // the reporting threshold because the interesting cases sit above it — but it
  // is a threshold for ATTENTION, not for failure.
  out.deepScroll = [];
  for (const el of root.querySelectorAll(SCROLLERS)) {
    if (!visible(el)) continue;
    if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY)) continue;
    const ch = el.clientHeight;
    if (ch < 44) continue;             // that is `starved`, already reported above
    const screens = el.scrollHeight / ch;
    if (screens > 3) {
      out.deepScroll.push({ el: desc(el), screens: Math.round(screens * 10) / 10,
        h: px(ch), content: px(el.scrollHeight) });
    }
  }
  // MAPS: what is INSIDE a circuit canvas, which nothing else here can see.
  //
  // A canvas passes every check above while being completely wrong. Its box is
  // present, visible, unclipped, on screen and big enough to tap — and the
  // drawing in it is a sliver in the corner, or a bitmap stretched out of
  // shape, or an outline running off the edge. That is precisely the defect
  // that shipped: a DOM probe cannot fail on it, because in the DOM nothing is
  // wrong. So read the pixels.
  out.maps = [];
  for (const sel of ["#sel-preview-map", "#track-detail-canvas"]) {
    const cv = root.querySelector(sel);
    // NEVER DRAWN is a finding, not an absence. css/select.css keeps the
    // preview zero-sized and hidden until js/ui/select-screen.js stamps
    // data-drawn, so visible() alone would turn a canvas that never got its
    // draw into "no map here". If its slot (the map button) is on screen, the
    // map was owed: record it BLANK at the buffer it still holds.
    if (cv && sel === "#sel-preview-map" && !cv.hasAttribute("data-drawn") &&
        cv.parentElement && visible(cv.parentElement)) {
      out.maps.push({ el: desc(cv), buffer: { w: cv.width, h: cv.height }, css: { w: 0, h: 0 },
        aspectSkewPct: 0, blank: true, undrawn: true });
      continue;
    }
    if (!cv || !visible(cv)) continue;
    const r = cv.getBoundingClientRect();
    // Local (pre-zoom) px: everything here lives inside `zoom: var(--ui-scale)`
    // and a raw rect would mix visual px into ratios taken against layout px.
    const z = cv.currentCSSZoom || 1;
    const cssW = r.width / z, cssH = r.height / z;
    const m = { el: desc(cv), buffer: { w: cv.width, h: cv.height }, css: { w: px(cssW), h: px(cssH) } };

    // SQUISH, by its own name: the bitmap's aspect against the box it is
    // painted into. A fixed 520x300 buffer shown in a 128x255 slot is the
    // original bug, and it is a single number.
    const bufAR = cv.width / Math.max(1, cv.height);
    const boxAR = cssW / Math.max(1, cssH);
    m.aspectSkewPct = Math.round(Math.abs(bufAR - boxAR) / Math.max(bufAR, boxAR, 0.001) * 1000) / 10;

    // FILL: how much of the space it was given the map actually occupies. Low
    // fill is not automatically a defect — a tall circuit in a wide slot cannot
    // fill it — but it is where the dead space is, and dead space is the
    // question this whole axis was added to answer.
    const slot = cv.parentElement;
    if (slot && slot.clientWidth > 0 && slot.clientHeight > 0) {
      m.fillPct = Math.round((cssW * cssH) / (slot.clientWidth * slot.clientHeight) * 100);
    }

    // INK: where the drawing actually landed inside its own buffer. A 2D canvas
    // drawn by this app is same-origin and untainted, so getImageData is safe.
    try {
      const g = cv.getContext("2d");
      if (g && cv.width > 0 && cv.height > 0) {
        const W = cv.width, H = cv.height;
        const d = g.getImageData(0, 0, W, H).data;
        const at = (x, y) => d[(y * W + x) * 4 + 3] > 8;
        let x0 = W, y0 = H, x1 = -1, y1 = -1, ink = 0;
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            if (at(x, y)) {
              ink++;
              if (x < x0) x0 = x;
              if (x > x1) x1 = x;
              if (y < y0) y0 = y;
              if (y > y1) y1 = y;
            }
          }
        }
        if (x1 < 0) {
          m.blank = true;            // a canvas that drew NOTHING reads as a fine box
        } else {
          m.inkPct = Math.round((ink / (W * H)) * 100);
          m.inkSpanPct = { w: Math.round(((x1 - x0 + 1) / W) * 100),
            h: Math.round(((y1 - y0 + 1) / H) * 100) };
          // CROPPED, measured rather than asserted. "Any ink on the border" is
          // useless here — corner labels are deliberately clamped flush to the
          // edge, so a boolean is true on every healthy render (measured: all
          // of them). What separates a cut-off outline from a tangent label is
          // the LENGTH of the inked run along an edge. Measured on Baku:
          // correctly fitted 2% / 2%, the same circuit drawn with no padding
          // 13% / 19%, and squashed into a narrow buffer 10% / 20%.
          let edge = 0, longest = 0;
          for (let x = 0; x < W; x++) { if (at(x, 0)) edge++; if (at(x, H - 1)) edge++; }
          for (let y = 1; y < H - 1; y++) { if (at(0, y)) edge++; if (at(W - 1, y)) edge++; }
          const run = (get, n) => {
            let cur = 0;
            for (let i = 0; i < n; i++) { if (get(i)) { cur++; if (cur > longest) longest = cur; } else cur = 0; }
          };
          run((i) => at(i, 0), W); run((i) => at(i, H - 1), W);
          run((i) => at(0, i), H); run((i) => at(W - 1, i), H);
          m.edgeInkPct = Math.round((edge / (2 * W + 2 * (H - 2))) * 100);
          m.longestEdgeRunPct = Math.round((longest / Math.max(W, H)) * 100);
          m.cropped = m.longestEdgeRunPct >= 10;
        }
      }
    } catch (e) { m.inkError = String(e).slice(0, 60); }
    out.maps.push(m);
  }

  out.sheet = sheet === root ? null : { el: desc(sheet), w: px(sr.width), h: px(sr.height) };
  return out;
};

/** Context DPR for one cell. Native-density geometry (no screenshots) forces deviceScaleFactor 2:
 *  SwiftShader starves at the phone's DPR 3 (tools/lib/bryce-phone.mjs). CSS geometry and paint
 *  sizes are CSS px and do not use DPR (tools/lib/paint-floor.mjs), so the override does not
 *  change those numbers. Shots keep the descriptor DPR. */
export function geometryEmulation(vpEntry, { wantShots = false } = {}) {
  const raw = vpEntry?.[1]?.deviceScaleFactor;
  const descriptor = Number.isFinite(raw) ? raw : null;
  const softwareGl = !wantShots && !!vpEntry?.[4]?.nativeDensity;
  const emulated = softwareGl ? 2 : descriptor;
  const why = softwareGl
    ? "emulated DPR 2 for the software-GL geometry pass"
      + (descriptor != null && descriptor !== 2 ? ` (viewport descriptor is DPR ${descriptor}, not what this cell used)` : "")
      + "; paint sizes are CSS px and do not use DPR"
    : emulated != null
      ? `emulated DPR ${emulated} from the viewport descriptor`
      : "no deviceScaleFactor on this cell";
  return { contextOverride: softwareGl ? { deviceScaleFactor: 2 } : {}, emulated, descriptor, why };
}

/** The DPR line printed beside box.dpr and paint. The number is the DPR the cell emulated. */
export function printedDprNote(box, emulation) {
  const dpr = box && Number.isFinite(box.dpr) ? box.dpr : emulation.emulated;
  return `dpr ${dpr} — ${emulation.why}`;
}

/** Measured-row DPR summary for apex_ui_fit (#13149). */
export function uiFitDprFromRow(row) {
  if (!row?.emulation) return null;
  const emulation = { emulated: row.emulation.dpr, descriptor: row.emulation.descriptor, why: row.emulation.why };
  return {
    emulated: row.emulation.dpr,
    descriptor: row.emulation.descriptor,
    why: row.emulation.why,
    note: printedDprNote(row.box || { dpr: row.emulation.dpr }, emulation),
  };
}

// ------------------------------------------------------------------ the runner
async function runLayoutAudit() {
const argv = process.argv.slice(2);
const opts = (() => {
  try { return parseArgv(argv); } catch (e) {
    if (!(e instanceof CliArgError)) throw e;
    console.error(e.message);
    process.exit(1);
  }
})();

if (opts.help) {
  printHelp();
  process.exit(0);
}
if (opts.list) {
  printMenuCatalog();
  process.exit(0);
}
if (opts.diff) {
  process.exit(runDiff(path.resolve(opts.diff), path.resolve(opts.after || path.join(GEOM_OUT, "audit.json"))));
}
if (opts.report) {
  const r = reportMenuGallery(opts.outDir);
  process.exit(r.ok ? 0 : 1);
}
// The theme axis lives in the geometry matrix only; refuse rather than
// silently capture a dark gallery the caller asked to see light.
if ((opts.screen || opts.gallery) && opts.themes.join(",") !== "dark") {
  console.error("--theme applies to the geometry matrix only (not --gallery / --screen)");
  process.exit(1);
}
if (opts.screen) {
  if (opts.scales.length !== 1) throw new Error("--screen accepts one --scale; use --gallery for a scale matrix");
  const result = await runMenuShot({
    screen: opts.screen,
    viewport: opts.viewport,
    scale: opts.scales[0],
    outDir: opts.outDir,
    force: opts.force,
    lang: opts.lang,
  });
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
if (opts.dryRun) {
  printArchivePlan(opts.screens);
  return;   // never process.exit here: it truncates a piped 380-line plan mid-flush
}
if (opts.gallery) {
  const result = await runMenuGallery({
    archive: opts.archive,
    screens: opts.screens,
    viewports: opts.viewports,
    scales: opts.scales,
    circuits: opts.circuits,
    jobs: opts.jobs,
    force: opts.force,
    outDir: opts.outDir,
    lang: opts.lang,
  });
  console.log(`\n${result.rows.length} cells -> ${path.relative(ROOT, result.outDir)}/ (${result.skipped} skipped)`);
  process.exit(result.ok ? 0 : 1);
}

const wantShots = opts.wantShots && !opts.gallery;
const wantDom = opts.wantDom && !opts.gallery;
const OUT = GEOM_OUT;
const SHOT_DIR = path.join(OUT, "shots");
const DOM_DIR = path.join(OUT, "dom");
const viewports = opts.viewports;
const SCALES = opts.scales;
const CIRCUITS_AXIS = opts.circuits;
const THEMES_AXIS = opts.themes;
const screens = opts.screens;
const JOBS = opts.jobs;

fs.mkdirSync(OUT, { recursive: true });
if (wantShots) fs.mkdirSync(SHOT_DIR, { recursive: true });
if (wantDom) fs.mkdirSync(DOM_DIR, { recursive: true });

const timings = createLayoutAuditTimings(OUT);
const startup = timings.sequence("startup");
const onPhase = (phase, event) => event === "started" ? startup.start(phase) : startup.complete();
let server, browser;
try {
  server = await startStaticServer(ROOT, { onPhase });
  browser = await launchChromium({ args: ["--use-angle=swiftshader", "--hide-scrollbars"] }, { onPhase });
} catch (error) {
  startup.complete(error);
  if (server) await server.close().catch(() => {});
  throw error;
}
const bootUrl = urlWithLang(server.url, opts.lang);

// ONE BOOT PER VIEWPORT, not one per cell. Booting this game means compiling
// shaders and building a circuit; measured at 2-4 minutes per load on the
// software renderer, which made a 120-cell sweep a nine-hour job. The overlays
// are all `hidden`-toggled, so a cell can be reached by closing whatever is open
// and opening the next one — 10 loads instead of 120.
// Viewports run in PARALLEL, a few at a time. Each one is an independent browser
// context doing mostly single-threaded work, and the sweep is dominated by boot
// and by waits, not by CPU — three at once measured ~3x the throughput, which is
// the difference between a coffee and an afternoon. Raise with --jobs=N.
const rows = [];
const source = await captureAuditSource(ROOT);
// Every (viewport, scale) pair is its own sweep — its own context, its own boot.
// Rescaling a live context would be cheaper, but the reset-and-reload recovery
// below can fire at any cell, and a job whose identity is one column is far
// easier to reason about than one that changes size halfway down it.
// The theme axis (--theme=) is a context property too: colorScheme is fixed at
// newContext, and the game's own uiTheme is seeded by an init script so the
// reload recovery keeps it (theme-axis.mjs).
const queue = [];
for (const vp of viewports) for (const sc of SCALES) for (const th of THEMES_AXIS) queue.push([vp, sc, th]);
// TEARDOWN IN A FINALLY (#11506 m1): a throw in one viewport (newContext, an init
// script, a CDP call outside the per-cell try) used to skip browser.close() and
// server.close() and the audit.json merge below. The worker records that
// viewport's cells as skipped and moves on; the finally closes both whatever happens.
const reportTiming = timings.sequence("matrix");
try {
  await Promise.all(Array.from({ length: Math.min(JOBS, queue.length) }, () => worker()));
} finally {
  reportTiming.start("browser-teardown");
  await browser.close().catch(() => {});
  await server.close().catch(() => {});
}
async function worker() {
  while (queue.length) {
    const job = queue.shift();
    if (!job) continue;
    try { await sweepViewport(job[0], job[1], job[2]); } catch (e) { recordFailedViewport(job, e); }
  }
}

// Expand only the screens that DRAW a circuit. Crossing the whole screen list
// with the circuit axis would multiply a 15-minute column by five to re-measure
// fourteen screens that never show a map.
function expandScreens(list) {
  const expanded = [];
  for (const s of list) {
    if (s.mapAxis && CIRCUITS_AXIS[0] != null) {
      for (const c of CIRCUITS_AXIS) expanded.push({ ...s, id: s.id + circuitTag(c), circuit: c });
    } else expanded.push(s);
  }
  return expanded;
}

// A viewport that threw outside its per-cell try still owns its cells: each one
// not already recorded becomes a skipped row, so the merge writes and the grid
// shows the hole instead of silently keeping the prior run's value.
function recordFailedViewport([vpEntry, scale, theme], e) {
  const vpName = vpEntry[0] + scaleTag(scale);
  const why = String((e && e.message) || e).split("\n")[0].slice(0, 120);
  console.log(`${vpName}${themeTag(theme)}: VIEWPORT FAILED — ${why}`);
  for (const screen of expandScreens(screens)) {
    const cell = { producer: "layout-audit", root: screen.root, viewport: vpName, theme, why: vpEntry[2], screen: screen.id,
      screenName: screen.name, skipped: "viewport failed: " + why, errors: [] };
    if (!rows.some((r) => auditCellKey(r) === auditCellKey(cell))) rows.push(cell);
  }
}

async function sweepViewport(vpEntry0, scale, theme) {
  // --safe= replaces the catalog's notch insets for every cell.
  const vpEntry = opts.safe ? [vpEntry0[0], vpEntry0[1], vpEntry0[2], opts.safe, vpEntry0[4]] : vpEntry0;
  const [baseName, vpOpts, why, insets] = vpEntry;
  const vpName = baseName + scaleTag(scale);
  // Log lines and file names carry the theme; the row keeps `viewport` clean
  // and records `theme` on its own (audit-diff's auditCellKey joins them).
  let vpLabel = vpName + themeTag(theme);
  const boot = timings.sequence(vpLabel);
  boot.start("context-setup");
  const emulation = geometryEmulation(vpEntry, { wantShots });
  const ctx = await browser.newContext({ ...vpOpts, ...emulation.contextOverride, colorScheme: theme });
  await ctx.addInitScript(themeInitScript, { key: THEME_KEY, theme });
  // An owner cell (bryce-*) boots on his live settings export; --scale= still overrides its UI SIZE.
  const owner = await seedOwnerProfile(ctx, vpEntry);
  // The probe's visible() gate is a zero-rect test, and a content-visibility:
  // auto row outside Chrome's render margin has zero rects on every descendant
  // — the livery grid's ~70 cards would shrink to the ~4 on screen and the
  // tap/truncation sweeps would go blind to the rest. Neutralize skipping for
  // the whole audit (an init script, not addStyleTag, so the reload recovery
  // below keeps it). Geometry, not paint, is what these cells measure.
  await ctx.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const s = document.createElement("style");
      s.textContent = "* { content-visibility: visible !important; }";
      document.head.appendChild(s);
    });
  });
  const page = await ctx.newPage();
  // Real env(safe-area-inset-*) for an owner cell, on top of the injected tokens every notched cell gets below.
  // The same insets the CSS tokens take (--safe= included), never the preset's stock ones (#8149).
  const paintBox = paintInsets(vpEntry, owner, opts.safe);
  if (owner) await (await ctx.newCDPSession(page)).send("Emulation.setSafeAreaInsetsOverride", { insets: paintBox }).catch(() => {});
  let errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 120)));
  let booted = false, applied = null;
  try {
    boot.start("page-navigation");
    // 90s, NOT the 30s default. The three largest desktop viewports
    // (1440x900, 1920x1080, 1920x937) ALL failed `page.goto` at exactly 30000ms
    // in the 2026-08-08 sweep — 114 cells, every screen in three columns,
    // recorded as "boot failed" and read at a glance as a broken app. They are
    // the three biggest WebGL surfaces in the matrix and `--jobs=3` had them
    // competing against each other on a 4-core SwiftShader box: the failure is a
    // measurement of the machine, not of the page. docs/COMPONENTS.md already
    // records the same trap costing 98 cells once before.
    await page.goto(bootUrl, { waitUntil: "domcontentloaded", timeout: 90000 });
    boot.start("app-readiness");
    await page.waitForFunction(() => window.__apex && window.__apex.race, null, { polling: 100, timeout: 60000 });
    // Stop the render loop first: the 3D scene starves the compositor, which
    // makes every later wait and every screenshot an order slower.
    await page.evaluate(() => window.__apex.headless(true));
    if (opts.lang) {
      const wantLang = opts.lang;
      await page.waitForFunction(
        (expected) => window.I18n && window.I18n.lang() === expected,
        wantLang,
        { polling: 100, timeout: 15000 },
      ).catch(() => {});
    }
    // Persisted to localStorage, so it survives the reload recovery below.
    // The store clamps each slider to its own range (HUD floors at 70 %): the log label names what it applied.
    applied = await applyScale(page, scale);
    vpLabel += appliedTag(scale, applied);
    // A cell that cannot be reached should cost seconds, not the 30s default —
    // there are 120 of them and "skipped" is a perfectly good result.
    page.setDefaultTimeout(12000);
    booted = true;
    boot.complete();
  } catch (e) {
    boot.complete(e);
    console.log(`${vpLabel}: BOOT FAILED — ${e.message.split("\n")[0]}`);
  }
  // In-race screens need a track built, which is the one slow step left; run
  // them last so the cheap overlay cells are already recorded if it times out.
  const ordered = [...screens].sort((a, b) =>
    (["hud", "pause", "results"].indexOf(a.id) + 1 ? 1 : 0) - (["hud", "pause", "results"].indexOf(b.id) + 1 ? 1 : 0));
  const expanded = expandScreens(ordered);
  for (const screen of expanded) {
    const measurement = timings.sequence(`${vpLabel}/${screen.id}`);
    const cell = { producer: "layout-audit", root: screen.root, viewport: vpName, theme, why, screen: screen.id, screenName: screen.name };
    if (applied) cell.scaleApplied = applied;
    errors = [];
    if (!booted) cell.skipped = "boot failed";
    else try {
      measurement.start("dialog-readiness");
      // Back to the title: closing the overlays is not enough, because the app
      // hides #overlay when one opens — leaving nothing for the next cell to
      // click. Geometry probing does not need the state machine to agree, only
      // the buttons to be hittable.
      // ONE reset (ui-reset.mjs): every open layer leaves through its own
      // door — DataHub's openFlag (UI hunt 2026-10-29), Photo Studio's body
      // class, a paused race's QUIT — and `hidden = true` survives only as a
      // logged fallback. Route body classes go too: lt-open and photo-mode
      // gate `#hud { display: none !important }` in css/hud.css, so a stale
      // one made every later hud* cell measure a hidden HUD (rootPresent:false
      // on all 88 hud rows of the 2026-08 matrix).
      await resetToTitleState(page, { tag: `${screen.id} ${vpLabel}` });
      await page.waitForTimeout(200);
      // VERIFY THE RESET, DO NOT ASSUME IT. A screen that started a SESSION
      // (qualifying, a race) can leave state no door undoes, and the symptom
      // is the next cell timing out on a click against a zero-sized button —
      // a harness failure that reads exactly like a broken route. Cheap check,
      // expensive fallback, and the fallback only fires when the cheap check
      // says it must. Sized AND hittable: a modal dialog nobody closed leaves
      // #mb-race full-sized but inert, and a size check passed it (2026-09-30).
      const titleUsable = await page.evaluate(isTitleUsable);
      if (!titleUsable) {
        await page.goto(bootUrl, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => !!window.__apex, null, { polling: 100, timeout: 60000 });
        await page.evaluate(() => window.__apex.headless(true));
        await page.waitForTimeout(300);
        errors = [];
      }
      await screen.open(page, screen.circuit);
      // WAIT FOR THE OPEN TRANSITION, DO NOT GUESS AT IT. Every `.screen` is a
      // <dialog> that fades in (js/ui/modal.js), and a flat 400ms measured
      // it MID-FADE on a loaded box: the probe's own `visible()` test reads
      // `opacity: 0` and reports the root absent. That is what produced
      // `rootPresent: false` on 19 of 38 screens per viewport in the 2026-08-08
      // sweep, while their sheets measured normally two lines later — a cell
      // that looks like a missing screen and is really a stopwatch. Measured
      // live on #pmsettings at 852x393: opacity 0 at 800 ms, 1 by ~1.2 s.
      //
      // `polling` is mandatory, not decoration. Playwright polls a predicate on
      // requestAnimationFrame by default, and a page running the game loop
      // starves that poll badly enough that the declared timeout never fires
      // (AGENTS.md measures a 3s wait running 109,665 ms). The render loop is
      // stopped here, but a wait that only bounds itself when the caller
      // remembers a flag is not bounded.
      //
      // Swallow the timeout deliberately: a screen that genuinely never becomes
      // visible must still be MEASURED and reported as absent. Turning that
      // into a thrown "skipped" would hide a real defect behind a harness error.
      // waitScreenReady is that settle for every layout tool: menuReady, 150 ms,
      // and previewMapSettled on select (the 520x300 blank default). Insets
      // below do not change that canvas buffer.
      await waitScreenReady(page, screen);
      // Simulate the notch by writing the tokens the layout is built on, then
      // let it reflow. Applied per cell rather than once per context because a
      // cell may reload the page (see the reset check above).
      if (insets) {
        await page.evaluate((i) => {
          const d = document.documentElement.style;
          d.setProperty("--sat", i.t + "px"); d.setProperty("--sar", i.r + "px");
          d.setProperty("--sab", i.b + "px"); d.setProperty("--sal", i.l + "px");
          // A real device exposes safe-area env() values before first layout.
          // The audit injects equivalent tokens after opening the screen, so
          // explicitly rerun the classifiers that would already have seen
          // them on-device instead of depending on a later observer delivery.
          if (window.SheetShape) SheetShape.reclassify();
        }, insets);
        await page.waitForTimeout(150);
      }
      measurement.start("geometry-probe");
      await ensureTapFloor(page);
      // Live readouts can be displaced between frames. Check both ends of the
      // measurement window and keep a pair once even if it persists.
      const readHud = () => page.evaluate(probeHudElements, { targets: HUD_TARGETS });
      const firstHud = screen.root === "#hud" ? await readHud() : null;
      Object.assign(cell, await page.evaluate(PROBE, screen.root));
      // box.dpr stays the page's devicePixelRatio (the emulated factor). The note says why it is not the phone's DPR.
      if (cell.box) cell.emulation = { dpr: cell.box.dpr, descriptor: emulation.descriptor, why: emulation.why };
      // PAINTED sizes (what the screen shows after zoom), every cell (#5234): additive, no existing row changes.
      // Paint is CSS px (paint-floor.mjs); it does not scale with the software-GL DPR override.
      cell.paint = await page.evaluate(measurePaintInPage, { roots: screen.root, insets: paintBox }).then((raw) => summarisePaint(raw)).catch(() => null);
      cell.environment = await page.evaluate(captureAuditEnvironment, { root: screen.root, source, adjustments: ["content-visibility:visible!important"] }).catch(() => null);
      cell.selectorIndex = await page.evaluate(captureAuditSelectors, { root: screen.root, selectors: auditFindingSelectors(cell) }).catch(() => ({}));
      if (firstHud && cell.rootPresent) {
        Object.assign(cell, hudOverlapSamples(firstHud, await readHud()));
      }
      if (wantShots || wantDom) measurement.start("cell-artifacts");
      if (wantShots) {
        const file = `${screen.id}__${vpLabel}.png`;
        await page.screenshot({ path: path.join(SHOT_DIR, file), timeout: 300000 });
        cell.shot = "shots/" + file;
      }
      if (wantDom) {
        const dom = await page.evaluate(collectDomInfo, { root: screen.root });
        const domFile = `${screen.id}__${vpLabel}.dom.json`;
        fs.writeFileSync(path.join(DOM_DIR, domFile), JSON.stringify(dom, null, 2));
        cell.dom = "dom/" + domFile;
      }
      measurement.complete();
    } catch (e) {
      measurement.complete(e);
      cell.skipped = e.message.split("\n")[0].slice(0, 120);
    }
    cell.errors = errors;
    markAbsentRoot(cell);
    rows.push(cell);
    const dprNote = cell.emulation && (emulation.contextOverride.deviceScaleFactor != null || emulation.descriptor != null)
      ? ` ${printedDprNote(cell.box, emulation)}` : "";
    if (cell.paint) console.log(`${cell.screen.padEnd(13)} ${vpLabel.padEnd(28)} paint: ${paintLine(cell.paint)}${dprNote ? `;${dprNote}` : ""}`);
    const n = (a) => (a ? a.length : 0);
    console.log(`${cell.screen.padEnd(13)} ${vpLabel.padEnd(28)} ` +
      (cell.skipped ? `SKIPPED: ${cell.skipped}`
        : `clipped ${String(n(cell.clipped)).padStart(2)}  offscreen ${String(n(cell.offscreen)).padStart(2)}` +
          `  tapUnder24 ${String(n(cell.tinyTaps)).padStart(2)}  tapSoft ${String(n(cell.smallTaps)).padStart(2)}` +
          `  trunc ${String(n(cell.truncated)).padStart(2)}  underHW ${String(n(cell.underHardware)).padStart(2)}` +
          `  starved ${String(n(cell.starved)).padStart(2)}` +
          (cell.hudOverlap?.length ? `  hudOverlap ${cell.hudOverlap.join(",")}` : "") +
          `  deepScroll ${String(n(cell.deepScroll)).padStart(2)}` +
          `  xOverflow ${cell.docOverflowX ? "YES" : "no "}  err ${n(cell.errors)}` +
          // Only the map screens carry this, and only they print it — a squished
          // or blank canvas should be readable in the running log, not just in
          // the JSON afterwards.
          ((cell.maps || []).length
            ? "  map " + cell.maps.map((m) => `${m.buffer.w}x${m.buffer.h}` +
                (m.blank ? " BLANK" : "") +
                (m.aspectSkewPct > 2 ? ` SKEW${m.aspectSkewPct}%` : "") +
                (m.cropped ? ` CROP${m.longestEdgeRunPct}%` : "") +
                (m.fillPct != null ? ` fill${m.fillPct}%` : "")).join(" ")
            : "")) + dprNote);
  }
  await page.close();
  await ctx.close();
}

reportTiming.start("artifact-write");

// MERGE, don't clobber: a filtered run (--screens / --viewports) must top up the
// grid rather than replace it with its own twelve cells, or re-running one
// viewport silently throws the other hundred away.
let prior = [];
try { prior = JSON.parse(fs.readFileSync(path.join(OUT, "audit.json"), "utf8")).rows || []; } catch {}
// Sorted back into the canonical matrix order, so a filtered run's rows land in
// their own columns instead of appending new ones to the right of the grid.
const vpOrder = VIEWPORTS.flatMap(([n]) => SCALES.map((s) => n + scaleTag(s)));
const scOrder = SCREENS.map((s) => s.id);
const thOrder = ["dark", "light"];
const rank = (r) => [scOrder.indexOf(r.screen), vpOrder.indexOf(r.viewport) * thOrder.length + thOrder.indexOf(rowTheme(r))];
const merged = mergeAuditRows(prior, rows)
  .sort((a, b) => { const [as, av] = rank(a), [bs, bv] = rank(b); return as - bs || av - bv; });
fs.writeFileSync(path.join(OUT, "audit.json"), JSON.stringify({
  when: null, build: JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8")).build,
  lang: opts.lang || null,
  themes: THEMES_AXIS,
  viewports: viewports.flatMap(([n, , w]) => SCALES.map((s) => ({ name: n + scaleTag(s), why: w }))),
  screens: screens.map((s) => ({ id: s.id, name: s.name })),
  rows: merged,
}, null, 2));
writeIndex(merged);
reportTiming.complete();
// COUNT SKIPS SEPARATELY, AND SAY SO. A skipped cell is neither a pass nor a
// finding: nothing was measured. Folding it into one "something to look at"
// number made both readings wrong at once — a run with 40 skips looked like a
// run with 40 defects, and once the eye learned to discount that number a run
// with 5 skips read as clean. Measured 2026-08-12: five cells skipped on
// `page.click: Timeout 12000ms exceeded` across a full matrix, survived a
// `--jobs=1` re-run, and looked for an afternoon like a button that could not be
// clicked. Re-probed on a quiet box, every one of those clicks landed in ~200 ms
// and the same two viewports came back 78 cells / 0 findings / 0 skips. The 12 s
// budget was measuring the machine, exactly as AGENTS.md warns a timeout does.
// So: name the skips, and name the retry, because the answer to a skip is never
// "read the grid harder", it is "run that cell alone".
const skipped = rows.filter((r) => r.skipped);
const bad = rows.filter(isBad);
const deep = rows.filter((r) => !r.skipped && (r.deepScroll || []).length);
console.log(`\n${rows.length} cells, ${bad.length} with something to look at, ` +
  `${skipped.length} skipped (nothing measured) -> ${path.relative(ROOT, OUT)}/index.html`);
if (deep.length) {
  // Amber, and tallied apart from the red count on purpose — see the probe.
  const worst = deep.flatMap((r) => (r.deepScroll || []).map((d) => ({ ...d, cell: `${r.screen} ${r.viewport}` })))
    .sort((a, b) => b.screens - a.screens).slice(0, 8);
  console.log(`  ${deep.length} cells scroll more than 3 screens — INFORMATION, not findings.`);
  console.log("  A long list is allowed to be long; read the worst and judge:");
  for (const w of worst) console.log(`    ${String(w.screens).padStart(5)} screens  ${w.el} — ${w.cell}`);
}
if (skipped.length) {
  const byReason = new Map();
  for (const r of skipped) {
    const k = r.skipped.replace(/\d+/g, "N").slice(0, 60);
    byReason.set(k, (byReason.get(k) || 0) + 1);
  }
  for (const [k, c] of [...byReason].sort((a, b) => b[1] - a[1])) console.log(`  ${String(c).padStart(3)}x ${k}`);
  // --viewports= matches the BASE name; the scale lives on --scale=, so strip
  // the tag before deduping or the same viewport is named once per scale.
  const vps = [...new Set(skipped.map((r) => r.viewport.replace(/@\d+$/, "")))].join(",");
  const scr = [...new Set(skipped.map((r) => r.screen))].join(",");
  console.log(`  a skip is NOT a pass. Re-run those cells alone before believing them:\n` +
    `    node tools/ui/layout-audit.mjs --viewports=${vps} --screens=${scr} --jobs=1` +
    (SCALES[0] == null ? "" : ` --scale=${SCALES.join(",")}`) +
    (THEMES_AXIS.length === 1 && THEMES_AXIS[0] === "dark" ? "" : ` --theme=${[...new Set(skipped.map(rowTheme))].join(",")}`));
}
// The MCP parser reads a terminal JSON document. Keep the human diagnostics
// ahead of it, and include only this run's rows, not the merged history.
if (opts.json) {
  console.log(JSON.stringify({
    ok: skipped.length === 0 && rows.length > 0,
    outDir: path.relative(ROOT, OUT),
    rows,
    skipped: skipped.length,
    bad: bad.length,
  }));
}

function writeIndex(rows) {
  const esc = galleryEscape;
  const cellHtml = (r) => {
    if (r.skipped) return `<td class="skip"><details><summary>Skipped</summary><p>${esc(r.skipped)}</p></details></td>`;
    const issues = issueCount(r);
    const cls = issues ? "bad" : (r.smallTaps || []).length ? "warn" : "ok";
    const detail = [
      ...(r.rootPresent === false ? ["screen root absent"] : []),
      ...(r.hudOverlap || []).map((pair) => `HUD readout overlaps control: ${pair}${r.hudOverlapTransient?.includes(pair) ? " (one of two samples)" : ""}`),
      ...(r.clipped || []).map((c) => `clipped ${c.el} past ${c.by}`),
      ...(r.offscreen || []).map((c) => `offscreen ${c.el}`),
      ...(r.starved || []).map((c) => `starved ${c.el}: ${c.h}px tall, ${c.hidden}px of content it cannot show`),
      ...(r.deepScroll || []).map((c) => `deep scroll ${c.el}: ${c.screens} screens (${c.h}px showing ${c.content}px)`),
      ...(r.docOverflowX ? ["horizontal overflow"] : []),
      ...(r.errors || []).map((e) => "error " + e),
      ...(r.underHardware || []).slice(0, 4).map((u) => `under hardware: ${u.el} by ${u.worst}px`),
      ...(r.tinyTaps || []).slice(0, 4).map((t) => `under WCAG 24px: ${t.el} ${t.w}x${t.h}`),
      ...(r.smallTaps || []).slice(0, 4).map((t) => `below house tap floor ${t.el} ${t.w}x${t.h}`),
    ].join("\n");
    const shot = r.shot ? `<a href="${esc(r.shot)}">Screenshot</a>` : "";
    return `<td class="${cls}">${detail ? `<details><summary>${issues || "Review"} findings</summary><pre>${esc(detail)}</pre></details>` : "&check;"} ${shot}</td>`;
  };
  // One column per viewport x theme; a dark column keeps its bare viewport name.
  const col = (r) => r.viewport + themeTag(rowTheme(r));
  const vps = [...new Set(rows.map(col))];
  const scr = [...new Set(rows.map((r) => r.screen))];
  const head = vps.map((v) => `<th>${esc(v)}</th>`).join("");
  const body = scr.map((s) => `<tr><th>${esc(s)}</th>` +
    vps.map((v) => cellHtml(rows.find((r) => r.screen === s && col(r) === v) || { skipped: "not run" })).join("") +
    "</tr>").join("\n");
  fs.writeFileSync(path.join(OUT, "index.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Apex 26 layout audit</title>
<style>
 body{background:#0b0b10;color:#e8e8ee;font:13px/1.5 ui-sans-serif,system-ui;padding:24px}
 h1{font-size:18px;letter-spacing:.08em} table{border-collapse:collapse;margin-top:16px}
 th,td{border:1px solid #26262e;padding:6px 10px;text-align:center}
 th{font-weight:600;color:#a9a9b6;font-size:11px} tbody th{text-align:left;color:#e8e8ee}
 td.ok{background:#12301c;color:#7fd89a} td.warn{background:#3a3212;color:#e2c766}
 td.bad{background:#3a1414;color:#ff9c9c;font-weight:700} td.skip{background:#1a1a20;color:#6b6b78}
 p{color:#9a9aa5;max-width:70ch}
${galleryStyles}
body{padding:24px;max-width:1480px;margin:auto}td{min-width:110px}td details{font-weight:400}
</style></head><body>
<h1>Apex layout audit</h1>
<p>One cell per screen x viewport. Green means nothing clipped, nothing off screen,
no HUD readout over a touch control, no horizontal overflow and no page errors. Amber means every finding is a control
below the house <code>--tap</code> floor but at or above WCAG 2.2 SC 2.5.8's
24&times;24 &mdash; a preference, not a defect. Red is the count of real findings,
tap targets under 24px among them &mdash; expand a cell for the list.</p>
<p><b>STARVED</b> is the one finding here that is not about position. A scroll
region crushed to a couple of pixels is in exactly the right place &mdash; it
clips nothing, overflows nothing, sits inside its parent &mdash; and every other
check scores it green. It has cost three investigations, always the same shape:
<code>scrollHeight</code> says there is content, <code>clientHeight</code> says
there is nowhere to put it.</p>
<p>Grey means SKIPPED: the cell was never measured, so it is not a pass and not a
finding. Expand it for the reason. A click timeout there is usually the box, not
the app &mdash; re-run that cell alone at <code>--jobs=1</code> before drawing any
conclusion from it.</p>
<div class="table-scroll"><table><thead><tr><th></th>${head}</tr></thead><tbody>${body}</tbody></table></div></body></html>`);
}
}

if (isMain(import.meta.url)) await runLayoutAudit();
