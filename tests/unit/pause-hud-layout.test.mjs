import { readCssSource } from "../helpers/css-source.mjs";
import { unnestCss } from "./css-flat.mjs";   // #9289 m2 nests the pause-compact prefixes
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";
import { symbolSource } from "../helpers/game-source.mjs";

function openBanner({ profile = "standard", camId = "chase", now = () => 0 } = {}) {
  const shown = [];
  const announceText = {};
  Object.defineProperty(announceText, "textContent", {
    set(v) { shown.push(v); }, get() { return shown.at(-1) || ""; },
  });
  const els = {
    announceText, announceWho: { textContent: "" }, announceNum: { textContent: "" },
    announce: { className: "", hidden: true, dataset: {} }, announceLive: { textContent: "" },
  };
  let hudProfile = profile;
  const ctx = vm.createContext({
    performance: { now },
    RadioVoice: { SPEAKERS: { info: "radio", warning: "control", coach: "coach", comm: "announcer", box: "radio", race: "radio", "penalty-warn": "control", "penalty-hit": "control", practice: "coach" } },
    GameAudio: { radioLeadS: () => 0, radioSting() {} },
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/announce-banner.js"), "utf8"), ctx, { filename: absSrc("js/race/announce-banner.js") });
  const banner = vm.runInContext("AnnounceBanner", ctx).create({
    els: () => els, player: () => ({ name: "A Driver", num: 1 }), state: () => "race",
    hudProfile: () => hudProfile, camMode: () => 0, camModes: () => [{ id: camId }],
    radioVoice: () => ({ say() {} }), history: () => null,
  });
  return { banner, shown, setProfile(p) { hudProfile = p; } };
}

test("driving warnings survive camera changes while quiet views suppress optional tips", () => {
  for (const id of ["chase", "cockpit", "heli", "side", "cinematic", "low", "overhead"]) {
    const { banner, shown } = openBanner({ camId: id });
    for (const kind of ["warning", "penalty-warn", "penalty-hit", "race"]) {
      assert.equal(banner.announce("driver message", 2, kind), true, `${id} preserves ${kind}`);
      assert.equal(shown.at(-1), "driver message");
      banner.tick(10);
    }
    const before = shown.length;
    assert.equal(banner.announce("optional tip", 2, "coach"), ["chase", "cockpit"].includes(id), id);
    assert.equal(shown.length, before + (["chase", "cockpit"].includes(id) ? 1 : 0));
    const cast = openBanner({ camId: id, profile: "broadcast" });
    assert.equal(cast.banner.announce("optional tip", 2, "coach"), true, "broadcast keeps its optional tips");
    assert.equal(cast.shown.at(-1), "optional tip");
  }
});

test("any open screen hides race HUD chrome, DISPLAY keeps the live tower", () => {
  const css = fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8");
  // Career / select / garage / datahub are `.screen` without `.dim`; gating
  // on dim + in-race left POS/LAP/CHASE reading through those scrims.
  assert.match(css, /body:has\(> \.screen:not\(\[hidden\]\)\)\s*:is\(/);
  assert.doesNotMatch(css, /body\.in-race:has\(>? ?\.screen\.dim:not\(\[hidden\]\)\)\s*:is\(/);
  assert.match(css, /\.hud-bottom/);
  assert.match(css, /\.hud-top/);
  assert.match(css, /#btn-cam/);
  assert.match(css, /\.dock/);
  assert.match(css, /body:has\(> #pmsettings:not\(\[hidden\]\) > :where\(#pmsettings-inner\) > :where\(#pm-settings-body\) > :where\(\.pm-groups\) > #pm-panel-display:not\(\[hidden\]\)\)\s*:is\(/);
  assert.doesNotMatch(css, /body:has\(>? ?#pmsettings:not\(\[hidden\]\)\)\s*:is\(/);
  // The selectors above prove the rules exist; the DECLARATIONS are the behaviour.
  // Read the rules, not the text: the hide list must say `visibility: hidden` for
  // every race cluster, and the DISPLAY carve-out must say `visible`.
  const rules = cssRules(css);
  const listOf = (sel) => sel.slice(sel.indexOf(":is(") + 4, sel.lastIndexOf(")")).split(",").map((s) => s.trim());
  const hide = rules.filter((r) => /^body:has\(> \.screen:not\(\[hidden\]\)\) :is\(/.test(r.selector) && r.decls.has("visibility"));
  const hidden = new Set(hide.filter((r) => r.decls.get("visibility") === "hidden").flatMap((r) => listOf(r.selector)));
  for (const el of [".hud-bottom", ".hud-top", ".hud-gaps", "#minimap", "#hud-sectors", "#btn-cam", ".dock", "#pausebtn"]) {
    assert.ok(hidden.has(el), `an open screen hides ${el} (visibility: hidden in the hide rule)`);
  }
  const keep = rules.filter((r) => r.selector.startsWith("body:has(> #pmsettings:not([hidden])") && r.selector.includes("#pm-panel-display:not([hidden])) :is("));
  assert.ok(keep.length > 0, "the DISPLAY carve-out rule is found");
  const kept = new Set(keep.filter((r) => r.decls.get("visibility") === "visible").flatMap((r) => listOf(r.selector)));
  for (const el of [".hud-top", ".hud-gaps", "#minimap"]) assert.ok(kept.has(el), `DISPLAY keeps ${el} visible`);
  assert.ok(!kept.has(".hud-bottom") && !kept.has(".dock"), "DISPLAY does not bring back the bottom cluster or the touch dock");
});

test("garage camera stack hides under a dim overlay, not under garage itself", () => {
  const css = fs.readFileSync(path.join(ROOT, "css/carsetup.css"), "utf8");
  assert.match(css, /body:has\(> \.screen\.dim:not\(\[hidden\]\)\)\s*#cs-stack/);
  assert.match(css, /visibility:\s*hidden/);
});

test("#14957: HUD SIZE preview zoom divides by the sheet scale, and desktop hides the touch GAS pad", () => {
  const rules = cssRules(readCssSource("css/dialogs.css"));
  const zoom = decl(rules, "#pm-hud-sample", "zoom") || "";
  const desktopHidesPad = rules.some((r) => r.selector === "body.desktop #pm-hud-sample::after" && r.decls.get("content") === "none");
  assert.ok(
    zoom === "calc(var(--hud-scale) / var(--sheet-scale, var(--ui-scale)))" && desktopHidesPad,
    "preview zoom must undo the sheet scale and desktop must drop the touch GAS pseudo-pad",
  );
});

test("compact pause stack tightens without changing type tokens", () => {
  const css = unnestCss(readCssSource("css/components.css"));
  // max(36px, --tap-min), not a bare 36px: the 36 floor is the compact tighten
  // this test guards; the --tap-min arm only wins below 100% UI SIZE, where a
  // flat 36 local px painted RESUME at 14-18px (2026-08-21 sweep, pause @40).
  assert.match(css, /#pausemenu\s+\.sheet\[data-density="compact"\]\s+\.stack\s+button[^}]*min-height:\s*max\(36px,\s*var\(--tap-min\)\)/);
});

test("short phone pause (≤400px) caps the sheet and uses a 2-col tray with no holes", () => {
  const dialogs = readCssSource("css/dialogs.css");
  assert.match(dialogs, /@media\s*\(max-height:\s*400px\)[\s\S]*?#pausemenu\s*>\s*\.sheet\s*\{[^}]*max-height:\s*min\(100%,\s*calc\(100\s*\*\s*var\(--svhz\)/);
  assert.match(dialogs, /@media\s*\(max-height:\s*400px\)\s*\{[\s\S]*?#pausemenu\s+\.sheet-body\.stack\s*>\s*button:not\(\.as-tbtn\)\s*\{[^}]*min-height:\s*var\(--tap\)/);
  const overlays = fs.readFileSync(path.join(ROOT, "css/overlays.css"), "utf8");
  // two tiles to a row; no holes because the tray is a wrapping flex row whose tiles grow
  assert.match(overlays, /@media\s*\(max-height:\s*400px\)\s*\{[\s\S]*?#pausemenu\s+#pm-quick-doors\s*\{[^}]*--tray-cols:\s*2/);
  const exp = fs.readFileSync(path.join(ROOT, "css/experience.css"), "utf8");
  assert.match(exp, /#pm-quick-doors\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*wrap/);
  assert.match(exp, /#pm-quick-doors\s*>\s*\*\s*\{[^}]*flex:\s*1\s+1\s+calc\(/, "every tile grows, so a short last row fills the tray");
  assert.ok(
    /#pm-quick-doors\s*>\s*details\[open\]\s*\{[^}]*flex-basis:\s*100%/.test(exp)
      && !/#pm-quick-doors #pm-howto \{[^}]*grid-column/.test(exp),
    "an open disclosure tile takes the tray's full width; no leftover grid-column on a flex tray tile");
});

test("the phone pause card (#5153 gap 10) is keyed on the body's own density + shape, for every layout", () => {
  const overlays = unnestCss(fs.readFileSync(path.join(ROOT, "css/overlays.css"), "utf8"));
  const dialogs = readCssSource("css/dialogs.css");
  // Two keys, one specificity: the body's own-px tier, or the window itself being short (#5200).
  const PHONE = String.raw`body:is\(\[data-density="compact"\]\[data-shape="wide"\], \[data-pause-short\]\)`;
  // No layout gate: measured 2026-11-06 (docs/notes/UI-PR-D-MEASURE-2026-11-06.md), each
  // stored layout swapped in the 420 card and put QUIT 221-420 own px past the sheet.
  assert.doesNotMatch(overlays, /:root:not\(\[data-pause-layout\]\)/, "the phone card has no :root:not([data-pause-layout]) gate");
  assert.match(overlays, new RegExp(PHONE + String.raw` #pausemenu \.sheet-body \{[^}]*grid-template-areas: "ctx restart settings" "resume tools tools" "quit tools tools"`));
  assert.match(overlays, new RegExp(PHONE + String.raw` #pausemenu \.sheet-body \{[^}]*grid-template-rows: auto minmax\(0, 1fr\) auto`));
  // 5-up tray: ten tiles are two rows in the ~137 own px tools track of Safari 852x283 at 109 %.
  assert.match(overlays, new RegExp(PHONE + String.raw` #pausemenu #pm-quick-doors \{[^}]*--tray-cols: 5`));
  // The tile label steps down one notch (CI on ec39facd / 354334ed: MESSAGES 74 px in a 71 px text box in the
  // 852-wide windows with 59 px insets). A flat step: a container unit fit locally but not on CI's Chromium.
  // The notch keeps a 12 painted px floor at a small UI SIZE (#6434): max() leaves 75 % and up exactly as it was.
  assert.match(overlays, new RegExp(PHONE + String.raw` #pausemenu #pm-quick-doors > details \{ font-size: max\(calc\(var\(--fs-micro\) \* 0\.92\), var\(--fs-floor\)\); \}`));
  assert.doesNotMatch(overlays, /#pm-quick-doors[^{]*\{[^}]*container-type/, "no container unit decides the tray's type");
  // The race line never grows the doors' row.
  assert.match(overlays, new RegExp(PHONE + String.raw` #pm-race-context \{[^}]*max-height: var\(--pm-door\)`));
  // #13411: landscape hides .sheet-head; the status cell carries a compact PAUSED label.
  assert.match(overlays, new RegExp(PHONE + String.raw` #pm-race-context::before \{[^}]*content: "PAUSED"`));
  // Layouts rearrange doors inside the card: WIDE puts the doors along the bottom, SIDE RIGHT mirrors.
  assert.match(overlays, new RegExp(String.raw`:root\[data-pause-layout="wide"\]:has\(> ` + PHONE + String.raw`\) #pausemenu \.sheet-body \{[^}]*"resume restart settings quit"`));
  assert.match(overlays, new RegExp(String.raw`:root\[data-pause-side="right"\]:has\(> ` + PHONE + String.raw`\) #pausemenu \.sheet-body \{[^}]*"tools tools resume"`));
  // SIDEBAR's full-height strip is geometry: the phone card keeps its own height.
  assert.match(overlays, new RegExp(PHONE + String.raw` #pausemenu > \.sheet \{ height: auto; \}`));
  // #14143 H11: the PAUSE LAYOUT help says so on exactly that key.
  assert.match(overlays, new RegExp(PHONE + String.raw` #pm-pausemenu-help::after \{ content: "[^"]*SIDEBAR makes no strip`));
  assert.doesNotMatch(overlays + dialogs, /body\[data-density="compact"\]\[data-shape="wide"\] (#pausemenu|#pm-|:is\(#pm-)/, "no pause rule is left on the own-px key alone");
});

// #5200 (Bryce, iPhone Home Screen app, build 25617: "on pause menu there's no resume"). At UI SIZE 51 % a landscape
// phone is a NORMAL-density body in own px, so it got the 420 card, whose RESUME was a position: absolute "thumb
// reach" bar; the scrolling body's edge-fade mask clipped it the moment the list overflowed. Measured before the
// fix at 852x393: sheet 214 px wide, body scrolls 209 own px, elementFromPoint at RESUME's centre is the sheet.
test("RESUME is the first door in the markup of every mode and is never taken out of flow (#5200)", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const dlg = html.slice(html.indexOf('<dialog id="pausemenu"'), html.indexOf("</dialog>", html.indexOf('<dialog id="pausemenu"')));
  assert.match(dlg, /^<dialog id="pausemenu"[^>]*data-esc-close="pm-resume"/, "Escape and the pad's B resolve to RESUME");
  const buttons = [...dlg.matchAll(/<button\b([^>]*)>/g)].map((m) => m[1]);
  assert.match(buttons[0], /id="pm-resume"/, "RESUME is the first button of the pause dialog");
  assert.match(buttons[0], /\bautofocus\b/, "RESUME takes the default focus");
  assert.doesNotMatch(buttons[0], /\b(hidden|disabled)\b/, "RESUME ships visible and enabled");
  assert.equal(buttons.filter((b) => /\bautofocus\b/.test(b)).length, 1, "nothing else on the card asks for focus");
  // No mode rule can remove it: race, time trial, practice, career and VS FRIEND all share setPaused, and no
  // script writes RESUME's hidden / disabled / display. (RESTART is the door a networked race disables.)
  const jsDir = path.join(ROOT, "js");
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? (e.name === "vendor" ? [] : walk(path.join(d, e.name))) : e.name.endsWith(".js") ? [path.join(d, e.name)] : []);
  const refs = [];
  for (const f of walk(jsDir)) {
    const src = fs.readFileSync(f, "utf8");
    if (/pm-resume|pmResume/.test(src)) refs.push(path.relative(ROOT, f));
    assert.doesNotMatch(src, /pm-resume"\)\.(hidden|disabled|style|remove|setAttribute)|pmResume\.(hidden|disabled|style|remove)/, path.relative(ROOT, f) + " never hides or disables RESUME");
  }
  // A new reader of RESUME is a new way to lose it: name it here after reading what it does with the button.
  // The layout picker checks the Resume click to keep the pending race-camera request.
  // (The phone bridge presses it by id like any control since its tap became a deny-list, so it names it no more.)
  // layers.js stores the id as Screens.go focus metadata and does not hide, disable or focus the button (#7924).
  assert.deepEqual(refs.sort(), ["js/camera/replay-buf.js", "js/game.js", "js/perf/bench-run.js", "js/ui/layers.js", "js/ui/screen-regions.js"]);
  assert.match(fs.readFileSync(path.join(jsDir, "camera/replay-buf.js"), "utf8"), /const resume = document\.getElementById\("pm-resume"\);\s*if \(!resume \|\| !resume\.parentNode\) return;/, "replay-buf only uses RESUME as the anchor for its own tile");
  // No stylesheet positions, hides or collapses it: out of flow under a scroller's mask is how it vanished.
  for (const f of fs.readdirSync(path.join(ROOT, "css")).filter((n) => n.endsWith(".css"))) {
    const css = fs.readFileSync(path.join(ROOT, "css", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/([^{}]*#pm-resume[^{}]*)\{([^}]*)\}/g)) {
      assert.doesNotMatch(m[2], /position:\s*(absolute|fixed|sticky)|display:\s*none|visibility:\s*hidden|opacity:\s*0(?![.\d])/, f + ": " + m[1].trim() + " keeps RESUME in flow and painted");
    }
  }
  const dialogs = readCssSource("css/dialogs.css");
  assert.doesNotMatch(dialogs, /--pm-resume-h/, "the thumb-reach bar and its reserved sheet padding are gone");
  assert.match(dialogs, /#pausemenu #pm-resume \{\s*min-height: max\(var\(--tap\), var\(--tap-paint\), calc\(44px \/ var\(--ui-scale\)\)\);/, "RESUME paints at least 44 px at every UI SIZE");
});

test("a short landscape window gets the phone pause card at every UI SIZE (#5200)", () => {
  const overlays = fs.readFileSync(path.join(ROOT, "css/overlays.css"), "utf8");
  const opts = fs.readFileSync(path.join(ROOT, "js/ui/pause-opts.js"), "utf8");
  // The stamp reads the media query (the layout viewport), never innerHeight or --ui-scale.
  assert.match(opts, /matchMedia\("\(orientation: landscape\) and \(max-height: 500px\)"\)/);
  assert.match(opts, /document\.body\.toggleAttribute\("data-pause-short", !!mq\.matches\)/);
  assert.match(opts, /mq\.addEventListener\("change", stamp\)/, "a rotate or a toolbar re-asks");
  // The card uses the width at a small UI SIZE: 760 own px is 388 painted at 51 %.
  assert.match(overlays, /--sheet-w: min\(calc\(max\(760px, 620px \/ var\(--ui-scale\)\) \* var\(--look-pause-w, 1\)\), 100%\);/);
  // The stamp flips with the query, in a VM.
  const listeners = [];
  const attrs = new Set();
  const mq = { matches: true, addEventListener: (t, fn) => listeners.push(fn) };
  const body = { toggleAttribute: (n, on) => { if (on) attrs.add(n); else attrs.delete(n); } };
  const src = opts.slice(opts.indexOf("const mq = typeof matchMedia"), opts.indexOf('pm.addEventListener("click", onPauseClick, true);'));
  new Function("matchMedia", "document", src)(() => mq, { body });
  assert.ok(attrs.has("data-pause-short"), "stamped at init on a short landscape window");
  mq.matches = false; listeners[0]();
  assert.ok(!attrs.has("data-pause-short"), "removed when the window is tall again");
});

test("a queued INFO card older than ANN_STALE_MS of race time is dropped at the drain; a warning never is", () => {
  const { banner, shown } = openBanner({ profile: "broadcast" });
  banner.announce("HOLD", 5, "penalty-hit");
  shown.length = 0;
  banner.announce("UP TO P5", 2, "info");
  banner.announce("TRACK LIMITS", 2, "warning");
  banner.tick(9);
  assert.deepEqual(shown, ["TRACK LIMITS"], "the warning plays; the stale position call is dropped");
  banner.tick(10);
  assert.deepEqual(shown, ["TRACK LIMITS"], "UP TO P5 never reads out 9 s late");
  const fresh = openBanner({ profile: "broadcast" });
  fresh.banner.announce("HOLD", 5, "penalty-hit");
  fresh.banner.announce("TYRES AT 50%", 2, "info");
  fresh.shown.length = 0;
  fresh.banner.tick(6);
  assert.deepEqual(fresh.shown, ["TYRES AT 50%"], "a fresh info card still plays");
});

// #5068: the age was wall clock (performance.now), and tick() does not run while the
// race is paused, so a pause over 8 s dropped every queued engineer card for good.
test("a pause longer than ANN_STALE_MS does not age the queued info cards", () => {
  let now = 0;
  const { banner, shown } = openBanner({ profile: "broadcast", now: () => now });
  banner.announce("HOLD", 5, "penalty-hit");
  banner.announce("TYRES AT 50%", 2, "info");
  shown.length = 0;
  banner.tick(2);
  now = 60000;   // a minute in the pause menu: no ticks, wall clock moves on
  banner.tick(4);
  assert.deepEqual(shown, ["TYRES AT 50%"], "the queued card plays after the pause");
});

test("a full announce queue sheds comm and coach so a box call can queue", () => {
  const { banner, shown } = openBanner({ profile: "broadcast" });
  banner.announce("HOLD", 5, "comm");
  assert.equal(banner.announce("COACH TIP", 2, "coach"), true);
  assert.equal(banner.announce("TV LINE", 2, "comm"), true);
  assert.equal(banner.announce("TV TWO", 2, "comm"), false, "queue capped at two equal-priority lines");
  assert.equal(banner.announce("BOX BOX BOX — H", 2.2, "box"), true, "box queues by shedding the weakest waiting card");
  banner.tick(4);
  assert.ok(shown.includes("BOX BOX BOX — H"), "box is waiting behind the floor");
});

test("a give-back warning is not starved behind the caution's own radio card: it takes over at the floor", () => {
  const { banner, shown } = openBanner();
  banner.announce("SAFETY CAR. NO OVERTAKING", 3.3, "warning");
  banner.tick(0.5);
  banner.announce("GIVE THE POSITION BACK", 2.5, "penalty-warn");
  assert.deepEqual(shown, ["SAFETY CAR. NO OVERTAKING"], "the floor still holds: the SC card is not blinked away");
  let t = 0.5;
  while (shown.length < 2 && t < 6) { banner.tick(0.1); t += 0.1; }
  assert.equal(shown[1], "GIVE THE POSITION BACK");
  assert.ok(t <= 3.05, `the warning shows when the SC card's 3 s floor ends, not after its whole life (${t.toFixed(1)} s)`);
  const eq = openBanner();
  eq.banner.announce("TRACK LIMITS 1/4", 3.3, "penalty-warn");
  eq.banner.announce("POSITION RETURNED — NO PENALTY", 1.5, "penalty-warn");
  t = 0;
  while (eq.shown.length < 2 && t < 6) { eq.banner.tick(0.1); t += 0.1; }
  assert.ok(t > 3.7, `equal priority waits out the whole card (${t.toFixed(1)} s)`);
  const game = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  const sc = game.match(/function scPassCall\(ev\) \{[\s\S]*?\n\}/)[0];
  assert.match(sc, /"GIVE THE POSITION BACK"[^;]*"penalty-warn", \(\) => scWatch\.info\(\)\.owed > 0\)/);
  assert.match(sc, /ev\.type === "cleared"\) \{ announce\("POSITION RETURNED — NO PENALTY", [\d.]+, "penalty-warn"\); return; \}/);
});

// The player-only branches of PlatformSession.wireLifecycle, driven (#13164, test-audit T1 row 7, T2 rows 2 and 4).
// Every Playwright run has navigator.webdriver true, which skips them, and the old cover was regex over the source.
// Here the real js/ui/platform-session.js runs in a vm with webdriver false, a fake clock and EventTarget stand-ins
// for window, document, navigator.serviceWorker and #update-chip:
//   m1  window blur settles 250 ms, then pauses a solo race ("blur"); never in a friend race, hidden, or paused.
//   m2  GameAudio.onInterrupted (an iOS call, Siri) pauses a solo race ("audio-interrupted"); same negatives.
//   m3  the UPDATE READY chip's click calls updates.apply(); a controllerchange calls updates.newerActive().
const PS_SRC = "js/ui/platform-session.js";

/** A clock the vm's setTimeout runs on: advance(ms) fires every timer due by then, in order. */
function fakeClock() {
  let now = 0, seq = 0;
  const timers = new Map();
  return {
    setTimeout(fn, ms = 0) { const id = ++seq; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval() { return ++seq; },
    clearInterval() {},
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]); now = due[1].at; due[1].fn();
      }
      now = end;
    },
    pending: () => timers.size,
  };
}

/** Boot PlatformSession.create(G, deps).wireLifecycle() as a player: navigator.webdriver false. */
function boot({ state = "race", paused = false, net = false, hidden = false, focus = false, sw = true, netStarting = false } = {}) {
  const clock = fakeClock();
  const pauses = [];
  const calls = { apply: 0, newerActive: 0, listen: [] };
  const win = new EventTarget();
  const doc = new EventTarget();
  doc.hidden = hidden;
  doc.hasFocus = () => focus;
  doc.querySelector = () => null;
  const chip = new EventTarget();
  chip.hidden = true;
  const serviceWorker = sw ? new EventTarget() : undefined;
  let interrupted = null;
  const G = {
    state, paused, els: {}, store: {},
    netPlay: { active: () => net, tick() {} },
    $: (id) => (id === "update-chip" ? chip : null),
  };
  const deps = {
    setPaused(on, why) { pauses.push([on, why]); G.paused = on; },
    disarmProbeOnLeave() {}, cancelMirrorPrep() {}, postFinishWait: () => false, skipToResults() {},
    netStarting: () => netStarting,
    raceWakeLock: { wanted: () => false, hold() {} },
  };
  const ctx = vm.createContext({
    G, deps, window: win, document: doc, Date, URLSearchParams,
    navigator: { webdriver: false, serviceWorker },
    performance: { now: () => 0 },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval, clearInterval: clock.clearInterval,
    UpdateCheck: {
      create: () => ({ apply() { calls.apply++; }, newerActive() { calls.newerActive++; } }),
      listen: (u, w, d) => { calls.listen.push([w, d]); },
    },
    UiLayers: { inRace: () => G.state === "race", top: () => null },
    PerfGov: { sentinelArm() {}, sentinelResume() {} },
    GameAudio: { onInterrupted(fn) { interrupted = fn; } },
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, PS_SRC), "utf8"), ctx, { filename: absSrc(PS_SRC) });
  vm.runInContext("PlatformSession.create(G, deps).wireLifecycle()", ctx);
  return {
    G, doc, win, chip, serviceWorker, clock, pauses, calls,
    hide() { doc.hidden = true; doc.dispatchEvent(new Event("visibilitychange")); },
    blur() { win.dispatchEvent(new Event("blur")); },
    interrupt() { assert.equal(typeof interrupted, "function", "wireLifecycle hands GameAudio an onInterrupted callback"); interrupted(); },
  };
}

test("m1: a window blur with no focus pauses a solo race after the 250 ms settle, once, with reason blur", () => {
  for (const state of ["race", "count"]) {
    const h = boot({ state });
    h.blur();
    h.clock.advance(249);
    assert.deepEqual(h.pauses, [], `${state}: nothing before the settle`);
    h.clock.advance(1);
    assert.deepEqual(h.pauses, [[true, "blur"]], `${state}: paused at 250 ms`);
    h.blur(); h.clock.advance(250);
    assert.deepEqual(h.pauses, [[true, "blur"]], `${state}: an already-paused race is not paused again (#5017)`);
  }
});

test("m1: blur never pauses a friend race, a hidden tab, a refocused window, a paused race or a menu", () => {
  const cases = [
    [{ net: true }, "netPlay active"],
    [{ hidden: true }, "document.hidden (visibilitychange owns it)"],
    [{ focus: true }, "focus came back within the settle"],
    [{ paused: true }, "already paused"],
    [{ state: "menu" }, "a menu"],
    [{ state: "results" }, "results"],
  ];
  for (const [opts, why] of cases) {
    const h = boot(opts);
    h.blur();
    h.clock.advance(1000);
    assert.equal(h.clock.pending(), 0, `${why}: the settle timer ran`);
    assert.deepEqual(h.pauses, [], `${why}: no pause`);
  }
});

test("hiding the app pauses a solo race, never a friend race or one still starting (#14809)", () => {
  for (const state of ["race", "count"]) {
    const solo = boot({ state });
    solo.hide();
    assert.deepEqual(solo.pauses, [[true, "hidden-tab"]], `solo ${state}: paused`);
    const net = boot({ state, net: true });
    net.hide();
    assert.deepEqual(net.pauses, [], `friend ${state}: the rival races on, so no pause card and no braking`);
  }
  // The lobby starts NetPlay only after startRace() resolves: the grid is up ("count") with netPlay still inactive.
  const starting = boot({ state: "count", netStarting: true });
  starting.hide(); starting.interrupt();
  starting.doc.hidden = false; starting.blur(); starting.clock.advance(1000);
  assert.deepEqual(starting.pauses, [], "a friend race whose NetPlay has not started yet: no pause from a hide, a call or a blur");
});

test("a friend race that starts while the app is hidden is not paused; a solo one is (#14809)", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza", carMeshes: false });
  try {
    const G = g.G, doc = g.sandbox.document;
    doc.hidden = true; doc.visibilityState = "hidden";
    // The lobby's own call (js/net/lobby.js beginRace): NetPlay is not active until this resolves.
    await G.startRace({ friend: true });
    assert.equal(G.netPlay.active(), false, "precondition: NetPlay starts after startRace()");
    assert.equal(G.state, "count", "precondition: the grid is up");
    assert.equal(G.paused, false, "friend race started hidden: unpaused");
    doc.dispatchEvent({ type: "visibilitychange" });
    assert.equal(G.paused, false, "a hide before NetPlay starts does not pause it either");
    G.quitToMenu();
    await G.startRace();
    assert.equal(G.state, "count");
    assert.equal(G.paused, true, "solo race started hidden: still paused");
  } finally { g.close(); }
});

test("a friend race that starts in a hidden tab is ticked until the app returns or leaves (#14834)", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza", carMeshes: false });
  try {
    const G = g.G, sb = g.sandbox, doc = sb.document;
    // Read the net timers alone: every other interval keeps the sandbox's own queue.
    const live = new Map(), realSet = sb.setInterval, realClear = sb.clearInterval;
    sb.setInterval = (fn, ms, ...a) => { const id = realSet(fn, ms, ...a); live.set(id, fn); return id; };
    sb.clearInterval = (id) => { live.delete(id); realClear(id); };
    let ticks = 0, active = false;
    G.netPlay.active = () => active; G.netPlay.tick = () => { if (active) ticks++; };
    const fire = () => { ticks = 0; for (const fn of [...live.values()]) fn(); return ticks; };
    const start = async () => {
      active = false; doc.hidden = true;                      // hidden during the build: no visibilitychange follows
      await G.startRace({ friend: true, live: () => true });
      assert.equal(G.paused, false);
      active = true;                                          // js/net/lobby.js finishStart: NetPlay.start()
    };
    await start();
    assert.equal(fire(), 1, "one pump ticks NetPlay while the tab stays hidden");
    assert.equal(fire(), 1, "and keeps ticking it");
    doc.dispatchEvent({ type: "visibilitychange" });
    assert.equal(fire(), 1, "a second hidden event replaces the timer, it does not add one");
    doc.hidden = false; doc.dispatchEvent({ type: "visibilitychange" });
    assert.equal(fire(), 0, "back on screen: requestAnimationFrame ticks it again");
    active = false; G.quitToMenu();
    await start();
    assert.equal(fire(), 1);
    sb.dispatchEvent({ type: "pagehide" });
    assert.equal(fire(), 0, "pagehide stops it");
  } finally { g.close(); }
});

test("a friend build whose room emptied is a solo race: hiding the app pauses its countdown (#14834)", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza", carMeshes: false });
  try {
    const G = g.G, doc = g.sandbox.document;
    let guests = 1;
    const room = { friend: true, live: () => guests > 0 };    // js/net/lobby.js passes sessions.size > 0
    await G.startRace(room);
    doc.hidden = true; doc.dispatchEvent({ type: "visibilitychange" });
    assert.equal(G.paused, false, "the rival is still in the room");
    doc.hidden = false; doc.dispatchEvent({ type: "visibilitychange" });
    guests = 0;
    doc.hidden = true; doc.dispatchEvent({ type: "visibilitychange" });
    assert.equal(G.state, "count");
    assert.equal(G.paused, true, "everyone left: hiding pauses it");
    G.quitToMenu();
    await G.startRace(room);
    assert.equal(G.paused, true, "emptied and hidden before the build ended: paused at the grid");
  } finally { g.close(); }
});

test("an online race that ends under the pause closes GARAGE ENTER & LEAVE and the Spotify player (#14834)", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  // "upright": the phone is turned, so #rotate-device covers the race and is the top layer (#14869).
  // "from settings": the player's CLOSE puts #pmsettings back, so endRace must close the tool before the settings.
  for (const which of ["garrival", "garrival preview", "garrival upright", "garrival preview upright", "spotifypanel", "spotifypanel from settings"]) {
    const g = await createGame({ track: "monza", carMeshes: false });
    try {
      const G = g.G, sb = g.sandbox, $ = (id) => sb.document.getElementById(id);
      await g.race("monza", "day", "dry", { laps: 3 });
      g.step(30);
      $("pausebtn").onclick();
      const id = which.split(" ")[0];
      // The sandbox has no markup: nothing starts hidden, and the panel lacks the close door index.html declares.
      for (const other of vm.runInContext("UiLayers", sb).LAYER_IDS) if (!["pausemenu", "pmsettings"].includes(other)) $(other).hidden = true;
      $(id).dataset.escClose = html.match(new RegExp(`id="${id}"[^>]*data-esc-close="([^"]+)"`))[1];
      if (id === "garrival") {
        await $("pm-garrival").onclick();
        for (let i = 0; i < 20 && $("garrival").hidden; i++) await new Promise((r) => setImmediate(r));
        if (which.includes("preview")) { $("ga-preview-out").onclick(); assert.equal($("ga-preview-stop").hidden, false, "precondition: a preview is running"); }
      } else vm.runInContext("SpotifyMusic", sb).openPanel(which === id);   // true is the pause shortcut, false the SETTINGS button
      assert.equal($(id).hidden, false, `precondition: ${which} is open over the pause`);
      if (which.includes("upright")) {
        const css = sb.getComputedStyle, rotate = $("rotate-device");
        rotate.hidden = false;
        rotate.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 393, bottom: 852, width: 393, height: 852 });
        sb.getComputedStyle = (el, ...a) => (el === rotate ? { ...css(el, ...a), visibility: "visible", zIndex: "9999" } : css(el, ...a));
        assert.equal(vm.runInContext("UiLayers", sb).top(), rotate, "precondition: the rotate screen is the top layer");
      }
      G.netPlay.active = () => true;                          // the race ran on, and the host's RESULT ends it
      G.endRace();
      assert.equal(G.state, "results");
      assert.equal($(id).hidden, true, `${which}: closed at the results`);
      assert.equal($("pmsettings").hidden, true, `${which}: settings stay closed behind it`);
      assert.equal($("pausemenu").hidden, true);
      assert.equal(sb.document.body.classList.contains("lt-open"), false);
    } finally { g.close(); }
  }
});

test("m2: GameAudio.onInterrupted (iOS call, Siri) pauses a solo race with reason audio-interrupted, once", () => {
  for (const state of ["race", "count"]) {
    const h = boot({ state });
    h.interrupt();
    assert.deepEqual(h.pauses, [[true, "audio-interrupted"]], `${state}: paused at once`);
    h.interrupt();
    assert.deepEqual(h.pauses, [[true, "audio-interrupted"]], `${state}: never a second pause (#5017)`);
  }
});

test("m2: an audio interruption never pauses a friend race, a menu or a paused race", () => {
  for (const [opts, why] of [[{ net: true }, "netPlay active"], [{ state: "menu" }, "a menu"], [{ paused: true }, "already paused"]]) {
    const h = boot(opts);
    h.interrupt();
    assert.deepEqual(h.pauses, [], `${why}: no pause`);
  }
});

test("m3: the UPDATE READY chip's click applies the update; a controllerchange marks a newer worker active", () => {
  const h = boot({ state: "menu" });
  assert.deepEqual(h.calls.listen, [[h.win, h.doc]], "UpdateCheck.listen(updates, window, document): visibility, pageshow, focus");
  assert.equal(h.calls.apply, 0);
  h.chip.dispatchEvent(new Event("click"));
  assert.equal(h.calls.apply, 1, "#update-chip click → updates.apply()");
  assert.equal(h.calls.newerActive, 0);
  h.serviceWorker.dispatchEvent(new Event("controllerchange"));
  assert.equal(h.calls.newerActive, 1, "navigator.serviceWorker controllerchange → updates.newerActive()");
  assert.equal(h.calls.apply, 1, "a controller change alone never reloads");
});

test("m3: with no service worker (a file:// or private window) wiring still completes and the chip still applies", () => {
  const h = boot({ state: "menu", sw: false });
  h.chip.dispatchEvent(new Event("click"));
  assert.equal(h.calls.apply, 1);
});

test("GameAudio's interrupted() hands the pause its callback (the engine side of m2 below)", () => {
  const eng = fs.readFileSync(path.join(ROOT, "js/audio/engine.js"), "utf8");
  assert.match(eng, /interrupted\(\) \{\s*if \(_onInterrupted\) \{ try \{ _onInterrupted\(\);/);
});

test("a context lost within 3 s of becoming visible is iOS's late-reported BACKGROUND loss on every backend", () => {
  for (const f of ["js/render/glx/glx.js", "js/render/three/tlx.js", "js/render/webgpu/wgx.js"]) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    // pageshow fires on the FIRST load too; only a bfcache restore (persisted)
    // is a return. Unconditional, a real crash in the first 3 s after boot
    // was read as a background loss: uncounted reload, nothing latched.
    assert.match(src, /(?:addEventListener\(|_listen\(window, )"pageshow", (?:\w+ = )?function \(e\) \{ if \(e && e\.persisted\) _shownAt = _nowMs\(\); \}\)/, f + " tracks when the page came back from the bfcache");
    assert.doesNotMatch(src, /(?:addEventListener\(|_listen\(window, )"pageshow", function \(\) \{ _shownAt/, f + " must not treat the initial load as a return");
    assert.match(src, /_nowMs\(\) - _shownAt < 3000/, f + " treats a loss inside that window as the background loss");
  }
});

// #14400: `frozen` is shared by __apex.freeze() (the capture hold), the LEARN drills and pause -> RESTART. Only the
// capture hold stops the card's clock, and only for a race-control warning. Pumps the real game's frame loop, so the gate in tickBody is what runs.
test("a race-control warning holds under the capture freeze and a pause, and runs out once released", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza", carMeshes: false });
  try {
    g.G.daily.stop();
    g.apex.go();
    g.apex.headless(true);
    let now = 100000;
    const pump = (s) => { for (let i = 0; i < s * 10; i++) { now += 100; g.pumpFrame(now); } };
    // The race talks too: each case follows its OWN card by text, raised once the screen is free.
    const els = g.G.els;
    let msg = "", n = 0;
    const up = () => !els.announce.hidden && els.announceText.textContent === msg;
    const raise = (kind = "warning") => {
      for (let i = 0; i < 300 && g.G.announceBusy; i++) pump(0.1);
      assert.equal(g.G.announceBusy, false, "the screen is free before the case");
      msg = "RED FLAG " + ++n;
      g.G.announce(msg, 3.5, kind);
      pump(1);
      assert.equal(up(), true, "the card is up");
    };
    pump(0.2);

    raise(); pump(8);
    assert.equal(up(), false, "running: the card expires");

    raise(); g.apex.freeze(true); pump(30);
    assert.equal(up(), true, "capture hold: the card stays");
    g.apex.freeze(false); pump(1);
    assert.equal(up(), true, "the hold cost it no time");
    pump(8);
    assert.equal(up(), false, "released: it runs out");

    // Coach and radio cards are not held: a held one kept RELATIVE slid off its home (hud-layout.spec opt-ins, train #14413).
    for (const kind of ["coach", "info"]) {
      raise(kind); g.apex.freeze(true); pump(8);
      assert.equal(up(), false, "capture hold: a " + kind + " card runs out");
      g.apex.freeze(false);
    }

    // A warning queued behind a coach card takes over once that card's floor is spent, and then holds.
    raise("coach"); msg = "RED FLAG " + ++n; g.G.announce(msg, 3.5, "warning");
    g.apex.freeze(true); pump(30);
    assert.equal(up(), true, "capture hold: a queued warning still arrives, and stays");
    g.apex.freeze(false);

    raise(); g.G.cmd.pause(true, "test"); pump(30);
    assert.equal(up(), true, "paused: the card waits, as before");
    g.G.cmd.pause(false, "test"); pump(12);
    assert.equal(up(), false, "resumed: it runs out");
  } finally { g.close(); }
});

test("a drill's own freeze does not hold the race message", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ carMeshes: false });
  try {
    const launched = await g.apex.drillLaunch("vsc");
    assert.equal(launched.ok, true, JSON.stringify(launched));
    assert.ok(g.G.drills().active(), "the drill is live");
    for (let i = 0; i < 400 && g.G.state === "menu"; i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(["race", "count"].includes(g.G.state), "the drill's race is live, not the menu: " + g.G.state);
    g.G.agentCtl.freeze(true);   // the call registry.js, undercut.js, vsc.js and stint.js make
    g.G.announce("RED FLAG", 3.5, "warning");
    assert.equal(g.G.announceBusy, true);
    let now = 100000;
    for (let i = 0; i < 80; i++) { now += 100; g.pumpFrame(now); }
    assert.equal(g.G.frozen, true, "still frozen");
    assert.ok(["race", "count"].includes(g.G.state), "still in the drill's race: " + g.G.state);
    assert.equal(g.G.announceBusy, false, "the card expired under the drill's freeze");
  } finally { g.close(); }
});

test("pause -> RESTART's freeze ages the race message", () => {
  const gate = symbolSource("function tickBody(").match(/^ *if \((.*)\) banner\.tick\(dt\);/m)[1];
  const run = new Function("frozen", "raceRestarting", "inSession", "drills", "els", "return !!(" + gate + ");");
  const ages = ({ frozen = true, raceRestarting = false, state = "race", drills = null, kind = "warning" }) =>
    run(frozen, raceRestarting, () => state === "race" || state === "count", drills, { announce: { dataset: { kind } } });
  assert.equal(ages({}), false, "the capture hold");
  assert.equal(ages({ state: "count" }), false, "the capture hold on the grid");
  assert.equal(ages({ kind: "coach" }), true, "a coach card under the capture hold");
  assert.equal(ages({ kind: "" }), true, "a radio card under the capture hold");
  assert.equal(ages({ drills: { active: () => ({}) } }), true, "a drill's freeze");
  assert.equal(ages({ raceRestarting: true }), true, "a restart in flight");
  assert.equal(ages({ state: "menu" }), true, "no race on");
  assert.equal(ages({ frozen: false }), true, "running");
});
