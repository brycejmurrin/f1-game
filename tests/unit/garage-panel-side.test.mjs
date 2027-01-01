// SETTINGS › APPEARANCE › GARAGE — PANEL SIDE / PANEL WIDTH / PANEL / STAT BARS.
// The CSS docks #cs-inner on either edge; js/garage/setup-camera.js panelCover
// says which way the panel leaves the car its room, and the lens shift moves
// the car into the free half. The RIGHT dock is the shipped default and must
// stay numerically identical, so most of this file pins that.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const ctx = vm.createContext({ PhysicsConsts: { X_OPEN_RATE: 1, X_CLOSE_RATE: 1 } });
vm.runInContext(read("js/garage/setup-camera.js"), ctx, { filename: absSrc("js/garage/setup-camera.js") });
const { panelCover, presentOpts, glareScale, keepInsideDoor } = vm.runInContext("SetupCamera", ctx);
const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
const noCam = () => { throw new Error("camTop must only be read on the portrait axis"); };
const CANVAS = rect(0, 0, 1440, 900);
test('garage held camera controls release only their owning pointer, or window blur', () => {
  const source = read('js/garage/setup-camera.js');
  const fn = source.slice(source.indexOf('function holdSetupCtl('), source.indexOf('holdSetupCtl("cs-view-in"'));
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
    const handlers = {}, win = {}, rates = { az: 1 }; let steps = 0;
    const el = { addEventListener(t, f) { (handlers[t] ||= []).push(f); }, setPointerCapture() {} };
    const sb = { $: () => el, G: { setupPreviewOn: true }, driveOut: null, preview: false, arrival: {}, spHeld: null, setupGestureResets: [],
      window: { addEventListener(t, f) { (win[t] ||= []).push(f); } } };
    vm.runInNewContext(fn + ';holdSetupCtl("left", rates, step);', Object.assign(sb, { rates, step: () => steps++ }));
    const fire = (list, type, id) => { for (const f of list[type] || []) f({ type, pointerId: id, preventDefault() {} }); };
    fire(handlers, 'pointerdown', 11); assert.equal(sb.spHeld, rates); assert.equal(steps, 1);
    fire(win, 'pointerup', 22); assert.equal(sb.spHeld, rates, 'another finger cannot stop the held camera');
    fire(handlers, 'pointerdown', 22); assert.equal(steps, 1, 'another pointer cannot steal this control');
    if (end === 'blur') fire(win, end);
    else { fire(handlers, end, 22); assert.equal(sb.spHeld, rates); fire(handlers, end, 11); }
    assert.equal(sb.spHeld, null, end + ' releases the owner');
    fire(handlers, 'pointerdown', 33); assert.equal(sb.spHeld, rates, 'control can be entered again');
    fire(win, 'pointerup', 33); assert.equal(sb.spHeld, null);
  }
});

test('garage gesture lifecycle drops old fingers and held owners without breaking the next drag or pinch', () => {
  const source = read('js/garage/setup-camera.js');
  const common = source.slice(source.indexOf('const setupGestureResets ='), source.indexOf('function holdSetupCtl('));
  const hold = source.slice(source.indexOf('function holdSetupCtl('), source.indexOf('holdSetupCtl("cs-view-in"'));
  const orbit = source.slice(source.indexOf('{\n  const canvas = $("game");'), source.indexOf('// Preset jumps are immediate'));
  const reset = source.slice(source.indexOf('function resetSetupCam()'), source.indexOf('// Rebuild-on-change only'));
  const target = () => ({ listeners: {}, addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); } });
  for (const end of ['blur', 'pagehide', 'hidden', 'garage-exit', 'photo-exit', 'reset']) {
    const canvas = Object.assign(target(), { clientWidth: 1000 }), control = Object.assign(target(), { setPointerCapture() {} });
    const garage = { hidden: false }, photo = { hidden: true }, win = target(), doc = Object.assign(target(), { hidden: false });
    const observers = new Map(), zooms = [], rates = { az: 1 }, exteriorReleases = []; let steps = 0;
    const c = vm.createContext({ window: win, document: doc, G: { setupPreviewOn: true, soundOn: false }, home: { active: false },
      $: id => ({ game: canvas, left: control, carsetup: garage, 'photo-studio': photo })[id] || null,
      driveOut: null, preview: false, arrival: { cancel() {} }, spHeld: null, setupPreviewAz: 0, setupPreviewEl: 0,
      SP_EL_MIN: 0, spElMin: () => 0, SP_EL_MAX: 1.5, SP_EL_DEF: .5, SP_DIST_DEF: 8, SP_ORBIT_DEF: [0, 0, 0], SP_TGT_DEF: [0, 0, 0], setupPreviewPan: [0, 0, 0],
      setSetupSpin() {}, endHome() {}, setupZoom: value => zooms.push(value), clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
      GarageExperience: { canOrbit: (on, _home, _photo, blocked) => on && !blocked },
      MutationObserver: class { constructor(fn) { this.fn = fn; } observe(el) { observers.set(el, this.fn); } },
      rates, step: () => steps++, releaseExterior: (hard) => exteriorReleases.push(!!hard),
    });
    vm.runInContext(common + hold + orbit + reset + ';holdSetupCtl("left", rates, step);', c);
    const fire = (el, type, id, x = 0, y = 0) => { for (const fn of el.listeners[type] || []) fn({ type, pointerId: id, clientX: x, clientY: y, preventDefault() {} }); };
    fire(control, 'pointerdown', 30); fire(canvas, 'pointerdown', 11, 0); fire(canvas, 'pointerdown', 12, 100);
    if (end === 'hidden') { doc.hidden = true; fire(doc, 'visibilitychange'); doc.hidden = false; }
    else if (end === 'garage-exit' || end === 'photo-exit') { const el = end === 'garage-exit' ? garage : photo; el.hidden = true; observers.get(el)(); }
    else if (end === 'reset') c.resetSetupCam();
    else fire(win, end);
    assert.equal(c.spHeld, null, end + ' clears the held rate');
    // #6401: closing the garage or photo studio parks the exterior (a soft release); nothing else releases it.
    assert.deepEqual(exteriorReleases, end === 'garage-exit' || end === 'photo-exit' ? [false] : [], end + ' exterior release');
    const az = c.setupPreviewAz;
    fire(win, 'pointermove', 11, 40); assert.equal(c.setupPreviewAz, az, end + ' ignores the old finger');
    fire(control, 'pointerdown', 31); assert.equal(steps, 2, end + ' releases the control owner'); fire(win, 'pointerup', 31);
    fire(canvas, 'pointerdown', 21, 0); fire(win, 'pointermove', 21, 10);
    assert.ok(c.setupPreviewAz < az, end + ' starts a fresh one-finger orbit'); assert.equal(zooms.length, 0);
    fire(canvas, 'pointerdown', 22, 110); fire(win, 'pointermove', 22, 210);
    assert.deepEqual(zooms, [.5], 'genuine two-finger pinch still uses the new gap');
    fire(win, 'pointercancel', 21); const before = c.setupPreviewAz; fire(win, 'pointermove', 22, 220);
    assert.ok(c.setupPreviewAz < before, 'remaining pointer orbits from its last position'); assert.equal(zooms.length, 1);
    fire(canvas, 'lostpointercapture', 22); const released = c.setupPreviewAz; fire(win, 'pointermove', 22, 300);
    assert.equal(c.setupPreviewAz, released, 'lost capture releases its pointer');
  }
});

test("a RIGHT dock returns the same unsigned fraction it always did", () => {
  for (const w of [0, 120, 410, 540, 1100, 1440]) {
    const c = panelCover(rect(1440 - w, 0, w, 900), CANVAS, 1440, 900, noCam);
    const old = Math.min(Math.max(w / 1440, 0), 0.85);   // the pre-side clamp(pr.width / cw, 0, 0.85)
    assert.equal(c.x, old, `width ${w}`);
    assert.ok(!Object.is(c.x, -0), "a right dock never goes negative, not even -0");
    assert.equal(c.y, 0);
  }
});

test("a LEFT dock is the exact mirror, so the car lands in the right half", () => {
  for (const w of [120, 410, 540, 1300]) {
    const r = panelCover(rect(1440 - w, 0, w, 900), CANVAS, 1440, 900, noCam);
    const l = panelCover(rect(0, 0, w, 900), CANVAS, 1440, 900, noCam);
    assert.equal(l.x, -r.x, `width ${w}`);
    assert.ok(l.x < 0);
    // GarageScene.recentre targets NDC -panelFrac: the centre of the uncovered
    // span [-1 + 2f, 1] for a left dock, [-1, 1 - 2f] for a right one.
    const f = Math.abs(l.x);
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);
    near(-l.x, ((-1 + 2 * f) + 1) / 2);
    near(-r.x, (-1 + (1 - 2 * f)) / 2);
  }
});

test("the side is judged against the canvas's own rect, not x = 0", () => {
  const off = rect(100, 0, 1440, 900);
  assert.ok(panelCover(rect(100, 0, 500, 900), off, 1440, 900, noCam).x < 0);
  assert.ok(panelCover(rect(1040, 0, 500, 900), off, 1440, 900, noCam).x > 0);
});

test("portrait keeps its vertical band and reads the camera panel lazily", () => {
  let reads = 0;
  const c = panelCover(rect(0, 0, 393, 597), rect(0, 0, 393, 852), 393, 852, () => { reads++; return 700; });
  assert.equal(reads, 1);
  assert.equal(c.x, 0);
  assert.equal(c.y, (597 + 700 - 852) / 852);
});

test("the fit takes the magnitude; the lens shift and recentre keep the sign", () => {
  const cam = read("js/garage/setup-camera.js");
  assert.match(cam, /viewAspect\(\) \* \(1 - Math\.abs\(panelFrac\)\), 0\.05\)\)/,
    "a signed fraction in (1 - panelFrac) would widen the fit past 1 for a left dock");
  assert.doesNotMatch(cam, /\(1 - panelFrac\)/);
  assert.match(cam, /_spProj\[8\] = panelFrac;/);
  assert.match(cam, /GarageScene\.recentre\(_spProj, _spView, _spVP, panelFrac,/);
  assert.match(read("js/garage/scene.js"), /proj\[8\] \+= \(lo \+ hi\) \/ 2 \+ panelFrac;/,
    "recentre must stay symmetric in the sign (target -panelFrac)");
});

test("a Home photo uses manual distance and aim while the background retains automatic framing", () => {
  const src = read("js/garage/setup-camera.js");
  const start = src.indexOf('  const canvasEl = $("game"), panelEl =');
  const end = src.indexOf('  const outside = context.realExterior', start);
  assert.ok(start > 0 && end > start, 'the real camera framing segment must be available');
  const frame = src.slice(start, end);
  for (const aspect of [1440 / 900, 900 / 1440]) {
    const photo = { hidden: false }, game = { clientWidth: 0, clientHeight: 0 };
    let recentre = null, fitCalls = 0;
    const sandbox = { $: id => id === 'photo-studio' ? photo : id === 'game' ? game : null,
      home: { active: true, panel: null, lens: {} }, gfx: { aspect }, setupPreviewSpin: false,
      setupPreviewDist: 4.6, setupPreviewAz: 1, setupPreviewEl: .4, spCe: Math.cos(.4), spSe: Math.sin(.4),
      setupPreviewOrbit: [0, .45, .245], setupPreviewTgt: [0, .45, .245], setupPreviewPan: [.5, 0, -.4],
      arriving: null, photoSample: null, setupPreviewLens: null, _spHull: [], getSetupPreviewMesh() {}, SP_FIT_DIST_MAX: 11, SP_FIT_HALF_W: 3.10, SP_DIST_MIN: 4.6, SP_DIST_MAX: 15,
      clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)), _spAim: [], _spProj: [], _spView: [], _spVP: [], _spInvProj: [],
      _spEye: [0, 0, 0], _spUp: [0, 1, 0], studio: photo, homeRig: (fov, maxDist) => ({ fov, maxDist }), viewAspect: () => aspect,   // the frame's earlier lines (#13028)
      M4: { perspectiveTo() {}, lookAtTo() {}, mulTo() {}, invertTo() {} },
      GarageExperience: { fitHome() { fitCalls++; return { dist: 11, shiftX: .5, shiftY: 0 }; } },
      GarageScene: { recentre(_p, _v, _vp, _frac, enabled) { recentre = enabled; } } };
    const context = vm.createContext(sandbox);
    const render = () => vm.runInContext('(function () {' + frame + ';return { distance: spDist, aim: _spAim.slice() }; })()', context);
    const manual = render();
    assert.equal(manual.distance, 4.6, `manual zoom at aspect ${aspect}`);
    assert.deepEqual(Array.from(manual.aim), [.5, .45, -.15500000000000003]);
    assert.equal(recentre, false, 'manual aim cannot be shifted by silhouette fitting');
    assert.equal(fitCalls, 0);
    photo.hidden = true;
    assert.ok(render().distance > 4.6, 'the regular Home background still fits the car');
    assert.equal(recentre, true);
  }
});

test("the GARAGE look rules keep the car's floor and stay out of portrait", () => {
  const css = read("css/carsetup.css");
  // PANEL WIDTH scales the cap; the floor is min(410, cap), so >= 100 % keeps the 410 floor and the car reserve (#4529).
  for (const reserve of ["320px", "420px"]) {
    assert.ok(css.includes(`clamp(min(410px, calc(420px * var(--look-garage-pw, 1))), calc((var(--safe-w) - ${reserve}) / var(--ui-scale)), calc(420px * var(--look-garage-pw, 1)))`),
      `PANEL WIDTH (${reserve} reserve) must keep the floor and the car's reserve`);
  }
  assert.match(css, /:root\[data-look-garage-side="left"\] #carsetup \{ place-items: stretch start; \}/);
  const stack = /@media \(orientation: landscape\) \{\s*:root\[data-look-garage-side="left"\] #carsetup #cs-stack \{([^}]*)\}/.exec(css);
  assert.ok(stack, "the mirrored camera stack is landscape-only: portrait spans the car band");
  assert.match(stack[1], /right: auto;/);
  assert.match(stack[1], /left: calc\(var\(--safe-l\) \+ var\(--cs-sheet-w\) \* var\(--sheet-eff-scale, var\(--ui-scale\)\) \+ var\(--gap\)\)/,
    "mirror the shipped right: expression, effective scale included");
  assert.match(css, /:root\[data-look-garage-glass="solid"\] #carsetup #cs-inner \{ background: var\(--carbon\); \}/);
  assert.match(css, /:root\[data-look-garage-glass="glass"\]:not\(\[data-ui-contrast="high"\]\) #carsetup #cs-inner \{/);
  assert.match(css, /:root\[data-look-garage-stats="hide"\] #carsetup #cs-stats-inner \{ display: none; \}/);
});

// Gap 17 of the UI scaling contract note (2026-11-06, PR #5154): the car reserve is taken from the SAFE
// box, so a notch cannot eat it. The formula row: 852 wide, UI SIZE 1.09, 59 px insets
// (the larger of inset and --gut since #5201), PANEL WIDTH 135 %.
test("the garage car reserve is measured from the safe box, not the viewport (852/1.09, 59 insets)", () => {
  const css = read("css/carsetup.css");
  assert.doesNotMatch(css, /calc\(100 \* var\(--vwz\) - (320|420)px \/ var\(--ui-scale\)\)/,
    "no reserve may be subtracted from the raw viewport");
  const vw = 852, ui = 1.09, sal = 59, sar = 59, gut = 8, pw = 1.35, reserve = 320;
  const safeW = vw - Math.max(sal, gut) - Math.max(sar, gut);
  const panel = (own) => Math.min(Math.max(410, own), 420 * pw);
  const old = panel((vw - reserve) / ui), now = panel((safeW - reserve) / ui);
  const clear = (own) => (vw - Math.max(sar, gut) - own * ui) - sal;   // car's room left of the panel, past the notch
  assert.equal(now, 410, "the floor binds once the insets are counted");
  assert.ok(clear(old) < 210 && clear(now) > 280,   // 202 and 287 with max(inset, gut) (#5201; 186 and 271 when the gutter was added)
    `car clear of the notch: was ${clear(old).toFixed(0)}, now ${clear(now).toFixed(0)}`);
});

test("narrow landscape garage keeps camera and aero controls reachable", () => {
  const css = read("css/carsetup.css");
  const start = css.indexOf("@media (max-width: 700px) and (orientation: landscape)");
  const end = css.indexOf("/* CAMERA / ACTIVE AERO / Z-MODE", start);
  const media = start >= 0 && end > start ? css.slice(start, end) : "";
  assert.ok(media, "narrow landscape needs a dedicated compact controls layout");
  assert.doesNotMatch(media, /#cs-stack\s*\{\s*display:\s*none/,
    "the only camera/aero controls must not disappear on narrow landscape");
  assert.match(media, /#cs-stack[\s\S]*display:\s*flex/);
  assert.match(media, /grid-template-rows:\s*minmax\(0, 1fr\) auto/,
    "narrow landscape reserves an actual toolbar row outside the sheet");
  assert.match(media, /#cs-stack[\s\S]*grid-row:\s*2;\s*position:\s*relative/,
    "controls participate in layout rather than covering the header");
  assert.match(media, /z-index:\s*4/,
    "the compact dock must remain above the full-width garage sheet");
  assert.match(media, /#cs-bar[\s\S]*flex-direction:\s*row/,
    "the bottom toolbar uses the safe viewport width");
  assert.match(media, /#cs-tabs[\s\S]*overflow-x:\s*hidden;\s*overflow-y:\s*auto/,
    "the short sheet gives categories their own vertical scroll rail");
});

test("REAR-WING sits back and slightly above the wing", () => {
  const cam = read("js/garage/setup-camera.js");
  const m = /wingRear:\s*\{[^}]*el:\s*([0-9.]+)[^}]*dist:\s*([0-9.]+)/.exec(cam);
  assert.ok(m, "wingRear must stay a named SP_VIEWS entry");
  assert.ok(Number(m[1]) >= 0.46, `el ${m[1]} still frames too low`);
  assert.ok(Number(m[2]) >= 4.2, `dist ${m[2]} still sits too close`);
});

test("garage present routes through Lighting Tuner multipliers", () => {
  assert.equal(typeof presentOpts, "function");
  assert.equal(typeof glareScale, "function");
  const def = presentOpts({
    exposureMul: 1, bloomMul: 1, threshOff: 0, sunShaftMul: 1, glareStr: 0.12,
  });
  // presentOpts returns a per-frame scratch — capture scalars before the next call.
  const defExposure = def.exposure, defBloom = def.bloom, defThreshold = def.threshold;
  assert.ok(defExposure > 0.92 && defExposure < 1.12,
    `default garage exposure ${defExposure} should sit near 1, not the old 1.28 wash`);
  assert.ok(defBloom > 0.10 && defBloom < 0.32,
    `default garage bloom ${defBloom} should be a studio amount, not the old 0.70`);
  assert.ok(defThreshold >= 0.75,
    `threshold ${defThreshold} must sit above mid-grey so fixtures do not bloom the bay`);
  assert.equal(def.contact, 0);
  assert.equal(def.reflect, 0, "the bay has no wet road to reflect");
  assert.equal(def.carReflect, 0, "omitted carReflect is the 0.05 SSR default");
  assert.equal(def.ssao, 0);
  assert.equal(def.godray, 0);
  assert.ok(def.tune && Number.isFinite(def.tune.sunShaftMul));
  // A closed bay has no sun disc — screen sun-shafts from the roof fill wash
  // liveries after orbit / team switch. Force off even when the race slider is hot.
  assert.equal(def.tune.sunShaftMul, 0,
    `garage sunShaftMul must stay 0 (got ${def.tune.sunShaftMul})`);
  assert.equal(def.flareMul, 0,
    `garage flareMul must stay 0 (got ${def.flareMul})`);
  const hot = presentOpts({
    exposureMul: 1.5, bloomMul: 2, threshOff: 0, sunShaftMul: 2.5, glareStr: 0.24,
  });
  assert.ok(Math.abs(hot.exposure - defExposure * 1.5) < 1e-9);
  assert.ok(Math.abs(hot.bloom - defBloom * 2) < 1e-9);
  assert.equal(hot.tune.sunShaftMul, 0,
    "hot race sunShaftMul must not reopen garage shafts");
  assert.equal(hot.flareMul, 0,
    "hot race flareMul must not reopen garage lens flare");
  assert.equal(glareScale({ glareStr: 0.12 }), 1);
  assert.equal(glareScale({ glareStr: 0 }), 0);
  assert.ok(Math.abs(glareScale({ glareStr: 0.24 }) - 2) < 1e-9);
});

test("garage present options clear photo focus when returning to the ordinary preview", () => {
  const pick = { x: 0.25, y: 0.6 };
  const options = presentOpts(null, pick);
  assert.equal(options.photoFocus, pick);
  assert.equal(presentOpts(null, null).photoFocus, null, "null requests automatic photo focus");
  assert.equal(presentOpts(null), options, "preview reuses the per-frame options");
  assert.equal(options.photoFocus, undefined);
});

test("INTER and WET tyre chips take their ink from the compound visual.band", () => {
  const sheet = read("js/garage/setup-sheet.js");
  assert.match(sheet, /opt\.wetTread && opt\.visual && opt\.visual\.band/,
    "wet compounds paint the chip from visual.band, not the gold exclusive tag");
  assert.match(sheet, /tg\.style\.color = "rgb\(" \+ r \+ "," \+ g \+ "," \+ b \+ "\)"/);
});

test("the garage frame calls presentOpts and glareScale; the race path still owns LT", () => {
  const cam = read("js/garage/setup-camera.js");
  assert.match(cam, /gfx\.present\(presentOpts\(/);
  assert.match(cam, /glareScale\(/);
  assert.doesNotMatch(cam, /gfx\.present\(SP_PRESENT\)/);
  assert.doesNotMatch(cam, /spMat\.clearcoat = 0\.1/,
    "paint must not be matted to hide a present wash");
  // The bay sky fill is not a sun disc — presentOpts must zero screen shafts
  // (a scale factor left enough energy to wash Ferrari/RBR/AM after orbit).
  assert.match(cam, /_presentTune\.sunShaftMul\s*=\s*0/);
  assert.match(cam, /_presentOpts\.carReflect = 0/);
  assert.match(cam, /pinGarageRes\(\)/);
  assert.doesNotMatch(cam, /SP_SHAFT_SCALE/);
  const game = read("js/game.js");
  assert.match(game, /po\.exposure = frame\.exposure \* LT\.exposureMul/);
  assert.match(game, /po\.tune = LT;/);
  assert.doesNotMatch(game, /presentOpts\(/);
});

// bug-hunt 9.11 (a)+(b): the wall "wins" counter was cached by results.length
// alone (stale after switching to another slot with the same count), and
// Career.sponsor() + CareerExperience.garageMetadata() (Career.state() + totals)
// ran on every garage frame in a career.
function garageCtxHarness() {
  const src = read("js/garage/setup-camera.js");
  const start = src.indexOf("const _garageCtx = {");
  const end = src.indexOf("function captureCamera", start);
  assert.ok(start > 0 && end > start, "the real garageCtx segment must be available");
  const calls = { sponsor: 0, meta: 0 };
  const store = { rev: 1 };
  let career = null;
  const sandbox = {
    Career: { inCareer: () => !!career, data: () => career, sponsor() { calls.sponsor++; return { type: "pts" }; } },
    CareerExperience: { garageMetadata() { calls.meta++; return { active: true, wins: 0 }; } },
    Tracks: { SEASON: [{ id: "a" }, { id: "b" }], LIST: [{ id: "a" }] },
    SeasonCal: { track: () => ({ id: "a" }) },
    G: { store, seasonMode: false, trackIdx: 0, raceWeather: "dry", raceTimeOfDay: "day" },
    home: { active: false, moving: false, mode: "garage" },
    setupPreviewSpin: false, ambientClock: { value: 0 }, garageNow: () => 0, reducedMotion: () => false,
  };
  const ctx = vm.createContext(sandbox);
  // garageCtx derives the bay hour through GarageExperience.isNight (#7443): load the real module.
  vm.runInContext(read("js/garage/experience.js"), ctx, { filename: absSrc("js/garage/experience.js") });
  const garageCtx = vm.runInContext("(function () {" + src.slice(start, end) + ";return garageCtx; })()", ctx);
  return { garageCtx, calls, store, setCareer(c) { career = c; } };
}
const careerWith = (ps) => ({ season: { round: 1, pts: {} }, team: "t", seat: 0, year: 2026, history: [],
  results: ps.map((p, r) => ({ r, p })) });

test("garage wall wins are keyed on the results array, not just its length", () => {
  const h = garageCtxHarness();
  h.setCareer(careerWith([1, 1, 5]));
  assert.equal(h.garageCtx().wins, 2);
  h.setCareer(careerWith([4, 5, 6]));          // another slot, same result count
  assert.equal(h.garageCtx().wins, 0, "a different results array must recount");
});

test("garage frames memoise the career sponsor + achievements on (store.rev, results, history)", () => {
  const h = garageCtxHarness();
  const c = careerWith([1, 2]);
  h.setCareer(c);
  for (let i = 0; i < 30; i++) h.garageCtx();
  assert.deepEqual(h.calls, { sponsor: 1, meta: 1 }, "30 identical frames derive once");
  h.store.rev++;                                // any save write
  h.garageCtx();
  assert.deepEqual(h.calls, { sponsor: 2, meta: 2 }, "a store write refreshes");
  c.results.push({ r: 2, p: 1 });               // a new result
  h.garageCtx();
  assert.equal(h.calls.meta, 3);
  assert.equal(h.garageCtx().wins, 2, "and the tally follows the pushed win");
});

test('#4923: PANEL WIDTH above 100 % never narrows the ≥1600px sheet below its shipped 560px cap', () => {
  const css = read('css/carsetup.css');
  const at = css.indexOf('@media (min-width: 1600px)');
  assert.ok(at > 0, 'the ultrawide block moved — re-point this test');
  const block = css.slice(at, css.indexOf('\n}\n', at));
  const rule = block.match(/:root\[data-look-garage-pw\] #carsetup \{\s*--cs-sheet-w:[^;]*calc\((\d+)px \* var\(--look-garage-pw, 1\)\)/);
  assert.ok(rule, 'the ultrawide block needs its own pw-aware cap, or the 420px look-pw rule wins there');
  const shipped = Number(block.match(/#carsetup \{\s*--cs-sheet-w:[^;]*, (\d+)px\)\);/)[1]);
  for (const pw of [1.05, 1.1, 1.3]) assert.ok(Number(rule[1]) * pw > shipped, `pw ${pw} must widen past ${shipped}px`);
  assert.ok(css.lastIndexOf(':root[data-look-garage-pw] #carsetup {') > at, 'the ultrawide pw rule must come after the generic one');
});

// #4529 part 2: PANEL WIDTH shrinks (60-150) and PANEL HEIGHT (40-100) caps the sheet, portrait included,
// so the portrait garage panel can leave the car visible. The owner's export (PANEL WIDTH 110,
// tests/data/settings-live-export-2026-11-10.json) must paint exactly as before.
test("#4529: PANEL WIDTH below 100 % really shrinks; PANEL HEIGHT caps the portrait sheet", () => {
  const css = read("css/carsetup.css");
  const clampPx = (lo, v, hi) => Math.max(lo, Math.min(v, hi));
  const sheet = (pw, own) => clampPx(Math.min(410, 420 * pw), own, 420 * pw);   // the generic rule, own px
  assert.equal(sheet(1.1, 395), 410, "owner's 110 on an 852x393 phone: the 410 floor still binds");
  assert.equal(sheet(1, 395), 410);
  assert.equal(sheet(0.6, 395), 252, "60 % takes the panel under the rail floor");
  assert.ok(sheet(0.8, 900) < sheet(1, 900), "and narrows a desktop sheet too");
  // Portrait: the sheet is full width, so only a value under 100 % narrows it; PANEL HEIGHT scales the
  // shipped 70vh cap there (the other caps are 100 % of the row). Exact rule bodies, read from the portrait block.
  const flat = css.replace(/\s+/g, " ");
  const block = "@media (orientation: portrait) { :root[data-look-garage-ph] #carsetup #cs-inner { ";
  const at = flat.indexOf(block);
  assert.notEqual(at, -1, "the portrait PANEL HEIGHT block exists");
  const body = (from, head) => { const i = flat.indexOf(head, from) + head.length; return flat.slice(i, flat.indexOf("}", i)).trim(); };
  // ...floored at the chrome (6 taps) plus 3.5 part rows (audit 75, #6009: a small PANEL HEIGHT left no room for the
  // controls; #13928: 9 taps left Bryce's PANEL HEIGHT 60 one part row at 393x852).
  assert.equal(body(at, block), "max-height: max(calc(min(70vh, 100%) * var(--look-garage-ph, 1)), min(100%, calc(var(--tap) * 6 + var(--cs-list-floor))));");
  assert.equal(body(at, "#carsetup #cs-inner { --cs-list-floor: "), "calc(var(--tap-paint, var(--tap)) * 3.5);");
  assert.equal(body(at, ":root[data-look-garage-pw] #carsetup #cs-inner { "), "width: calc(100% * min(var(--look-garage-pw, 1), 1)); justify-self: end;");
});

test("arranged Garage camera fits the largest free strip after a move or resize", () => {
  // Floating at x=600, a 500px sheet leaves 600px on the left, 340 on the right.
  const right = panelCover(rect(600, 0, 500, 900), CANVAS, 1440, 900, noCam, true);
  assert.equal(right.x, 1 - 600 / 1440);
  const left = panelCover(rect(100, 0, 500, 900), CANVAS, 1440, 900, noCam, true);
  assert.equal(left.x, -(1 - 840 / 1440));
  const portrait = rect(0, 0, 390, 844);
  const low = panelCover(rect(0, 550, 390, 270), portrait, 390, 844, () => 844, true);
  assert.equal(low.y, 550 / 844 - 1);
});

test("held and drag elevation clamp with spElMin() (dev free mode goes below 0), never SP_EL_MIN (#7755)", () => {
  const src = readFileSync(new URL("../../js/garage/setup-camera.js", import.meta.url), "utf8");
  assert.equal((src.match(/spElMin\(\), SP_EL_MAX/g) || []).length, 3, "nudge, held and drag all clamp on spElMin()");
  assert.equal((src.match(/SP_EL_MIN, SP_EL_MAX\)/g) || []).length, 0);
});

// #8462: the garage AUTO turntable must never leave the bay through the door plane. Its radius is never under
// SP_DIST_DEF (8.35 m) while the door sits at Z_DOOR = 6.4 m, so on the front arc the eye stood in the pit lane beside
// the door opening, facing the building's unlit front: a flat luma 11-14 soft blit (garage-first-frame red; the
// garage's first pose, az 33 deg, was one). keepInsideDoor pulls it back along its own ray; 640x360 is the spec's
// viewport, 852x393 the iPhone's.
const SRC = read("js/garage/setup-camera.js");
const num = (re) => { const m = SRC.match(re); assert.ok(m, "moved: " + re); return Number(m[1]); };
const SP_DIST_DEF = num(/SP_DIST_DEF = ([\d.]+)/);
const SP_FIT_HALF_W = num(/const SP_FIT_HALF_W = ([\d.]+)/);
const SP_FIT_DIST_MAX = num(/const SP_FIT_DIST_MAX = ([\d.]+)/);
const SP_DIST_MIN = num(/SP_DIST_MIN = ([\d.]+)/), SP_DIST_MAX = num(/SP_DIST_MAX = ([\d.]+)/);
const SP_EL_DEF = Math.atan2(1.65, 8.5);
const bay = read("js/track/core/pit.js").match(/const BAY = \{ w: ([\d.]+),[^}]*depth: ([\d.]+)/);
assert.ok(bay, "TrackPit.BAY moved");
const HALF_W = Number(bay[1]) / 2, Z_DOOR = Number(bay[2]) / 2;

const DOOR_IN = num(/const SP_DOOR_IN = ([\d.]+)/);
test("the door inset is the #11237-probed 0.65 m (was 0.35)", () => assert.equal(DOOR_IN, 0.65));

// renderSetupPreview's auto-turntable eye (orbit at the car, no pan), the spFitD formula verbatim.
function orbit(aspect, panelFrac, az, el = SP_EL_DEF) {
  const fit = Math.min(SP_FIT_DIST_MAX, SP_FIT_HALF_W / Math.max(Math.tan(18 * Math.PI / 180) * aspect * (1 - Math.abs(panelFrac)), 0.05));
  const d = Math.min(SP_DIST_MAX, Math.max(SP_DIST_MIN, Math.max(SP_DIST_DEF, fit)));
  const o = [0, 0.35, 0];
  return { o, d, eye: [o[0] + Math.sin(az) * d * Math.cos(el), o[1] + d * Math.sin(el), o[2] + Math.cos(az) * d * Math.cos(el)] };
}

test("the garage's first turntable pose was outside the door, beside the opening (the #8462 flat frame)", () => {
  // Measured on the soft present: eye (4.63, 2.04, 7.01) at 640x360, every cold garage entry.
  const { eye } = orbit(640 / 360, 0.38, 33 * Math.PI / 180);
  assert.ok(eye[2] > Z_DOOR && Math.abs(eye[0]) > 2.7 && Math.abs(eye[0]) < HALF_W, `pose ${eye.map((v) => v.toFixed(2))} reproduces the defect`);
  const k = keepInsideDoor(eye, 0, 0.35, 0, Z_DOOR);
  assert.ok(k < 1 && eye[2] <= Z_DOOR - DOOR_IN + 1e-9, "pulled inside the door plane");
});

for (const [w, h] of [[640, 360], [852, 393]]) {
  test(`a full turntable revolution at ${w}x${h} keeps the eye inside the door plane, on the same ray`, () => {
    for (const panelFrac of [0, 0.25, 0.38, 0.5, -0.38]) {
      let pulled = 0;
      for (let i = 0; i < 360; i++) {
        const az = i * Math.PI / 180, { o, d, eye } = orbit(w / h, panelFrac, az), before = eye.slice();
        const k = keepInsideDoor(eye, o[0], o[1], o[2], Z_DOOR);
        assert.ok(eye[2] <= Z_DOOR - DOOR_IN + 1e-9, `az ${i}: eye z ${eye[2].toFixed(3)} past the door`);
        assert.ok(k > 0 && k <= 1, `az ${i}: k ${k}`);
        for (let a = 0; a < 3; a++) assert.ok(Math.abs((eye[a] - o[a]) - (before[a] - o[a]) * k) < 1e-9, `az ${i}: same ray, aim unchanged`);
        if (k < 1) pulled++;
        else assert.deepEqual(eye, before, `az ${i}: an eye already inside (z ${before[2].toFixed(2)}, dist ${d.toFixed(2)}) is untouched`);
      }
      assert.ok(pulled > 0 && pulled < 180, `${w}x${h} frac ${panelFrac}: only the front arc is pulled (${pulled}/360)`);
    }
  });
}

test("only the AUTO turntable is held inside: presets, zoom, lenses, Home and arrivals keep their framing", () => {
  assert.match(SRC, /if \(setupPreviewSpin && !home\.active && !lens\)\s*_spEffDist \*= keepInsideDoor\(eye,/);
  // Arrivals overwrite the eye after the clamp, so they are untouched by construction.
  assert.ok(SRC.indexOf("_spEffDist *= keepInsideDoor(") < SRC.indexOf("eye[0] = arriving.eye[0]"));
});

// #13408: the parts tabs frame HERO (ENGINE, ERS, FUEL) or SIDE (FLOOR, BRAKES, TYRES,
// WHEELS); the BUDGET board must land in the canvas LEFT of the docked sheet in both.
// The panel rects are the live #cs-inner rects measured at each window (2026-12-18).
test("#13408: HERO and SIDE put the BUDGET board left of the docked sheet, phone and desktop", () => {
  const dctx = vm.createContext({ GaragePrims: { HALF_W: 5.4, Z_BACK: -6.4, Z_DOOR: 6.4, scale() {}, rgb() {}, css() {} } });
  vm.runInContext(read("js/garage/scene-dress.js"), dctx, { filename: absSrc("js/garage/scene-dress.js") });
  const quad = vm.runInContext("GarageDress.BUDGET_QUAD", dctx).map((p) => [-5.37, p[1], p[2]]);
  const { SP_VIEWS, SP_CAR_CTR: C } = vm.runInContext("SetupCamera", ctx);
  const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => a.map((v) => v / Math.hypot(...a));
  // The preset camera of the frame segment: eye on the orbit, aim at the car, lens shift proj[8] = panelFrac.
  const project = (view, aspect, shift, p) => {
    const { az, el, dist } = SP_VIEWS[view];
    const eye = [C[0] + Math.sin(az) * dist * Math.cos(el), C[1] + dist * Math.sin(el), C[2] + Math.cos(az) * dist * Math.cos(el)];
    const zA = unit(sub(eye, C)), xA = unit(cross([0, 1, 0], zA)), yA = cross(zA, xA), v = sub(p, eye);
    const cx = dot(xA, v), cy = dot(yA, v), depth = -dot(zA, v), t = 1 / Math.tan(18 * Math.PI / 180);
    return { x: (t / aspect) * cx / depth - shift, y: t * cy / depth, depth };
  };
  const windows = [[852, 393, 424, 420], [1440, 900, 1008, 420], [1728, 1117, 1072, 644]];
  const placed = (q) => windows.flatMap(([w, h, left, pw]) => {
    const f = panelCover(rect(left, 0, pw, h), rect(0, 0, w, h), w, h, noCam).x, edge = 2 * left / w - 1;
    assert.ok(f > 0, `${w}x${h} docks right`);
    return ["hero", "side"].map((view) => {
      const pts = q.map((p) => project(view, w / h, f, p));
      const ok = pts.every((s) => s.depth > 0 && s.x > -1 && s.x < edge && Math.abs(s.y) < 1);
      return { ok, at: `${view} ${w}x${h}: x ${Math.min(...pts.map((s) => s.x)).toFixed(2)}..${Math.max(...pts.map((s) => s.x)).toFixed(2)} vs sheet ${edge.toFixed(2)}` };
    });
  });
  const bad = placed(quad).filter((r) => !r.ok).map((r) => r.at);
  assert.deepEqual(bad, [], "BUDGET board behind the sheet or off the canvas:\n" + bad.join("\n"));
  // The math must see the bug: the pre-#13408 spot (z -5.4..-2.4, y 0.69..1.44) fails HERO everywhere.
  const old = [[-5.37, 0.69, -2.4], [-5.37, 0.69, -5.4], [-5.37, 1.44, -5.4], [-5.37, 1.44, -2.4]];
  assert.ok(placed(old).filter((r) => r.at.startsWith("hero")).every((r) => !r.ok), "the old spot should read as hidden");
});

test("#14959: 16-inch desktop (1728×1117 CSS px, UI SIZE 115 %) uses the roomy 560px garage cap", () => {
  const css = read("css/carsetup.css");
  assert.ok(css.includes("@media (min-width: 1600px)"), "wide garage panel gate includes 1728px windows");
  const ui = 1.15, w = 1728;
  const middle = 100 * (w / 100 / ui) - 640 / ui;
  const own = Math.max(410, Math.min(middle, 560));
  assert.equal(own, 560);
  assert.equal(Math.round(own * ui), 644, "painted width for #13408 panel rects");
});

test("#14959: APPEARANCE open keeps the same --sheet-w as Settings from 1680px up", async () => {
  const { cssRules, decl } = await import("../helpers/css-rules.mjs");
  const SEL = '#pmsettings-inner:not([data-shape="tall"]):has(#pm-panel-appearance:not([hidden])[data-appearance-studio])';
  const settingsWide = decl(cssRules(read("css/settings.css")), "#pmsettings", "--sheet-w", {
    context: /@media \(min-width: 1680px\)/,
  });
  const studioRules = cssRules(read("css/appearance-studio.css"));
  assert.ok(settingsWide, "Settings wide-tier --sheet-w");
  assert.equal(decl(studioRules, SEL, "--sheet-w", { context: /@media \(min-width: 1680px\)/ }), null,
    "Appearance must not narrow the sheet in the wide tier");
  assert.ok(decl(studioRules, SEL, "--sheet-w", { context: /@media \(max-width: 1679px\)/ }),
    "below 1680px the studio width override still applies");
});

test("#16042: PHOTO STUDIO centres the car in the space its panel leaves, and backs off once", () => {
  const src = read("js/garage/setup-camera.js"), gx = read("js/garage/experience.js");
  const fnOf = (text, name) => { const a = text.indexOf(`function ${name}(`); return text.slice(a, text.indexOf("\n" + text.slice(text.lastIndexOf("\n", a) + 1, a) + "}", a) + 6).trim().replace(/\}[^}]*$/, "}"); };
  const frame = src.slice(src.indexOf('  const canvasEl = $("game"), panelEl ='), src.indexOf("  const outside = context.realExterior"));
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const el = (r) => ({ clientWidth: r.width, clientHeight: r.height, getBoundingClientRect: () => r });
  const game = el(box(0, 0, 852, 393)), panel = el(box(493, 0, 300, 393)), title = el(box(400, 0, 452, 393));
  const studio = { hidden: false, dataset: { aspect: "screen", sheet: "open", dock: "bottom" } };
  const fits = [];
  const context = vm.createContext({ $: (id) => ({ game, "photo-studio": studio, "ps-panel": panel }[id] || null),
    document: { documentElement: { getAttribute: () => null } }, window: {}, home: { active: true, panel: title, lens: {} }, gfx: { aspect: 852 / 393 },
    setupPreviewSpin: false, setupPreviewDist: 6, setupPreviewAz: 1, setupPreviewEl: .4, spCe: 1, spSe: 0,
    setupPreviewOrbit: [0, 0, 0], setupPreviewTgt: [0, 0, 0], setupPreviewPan: [0, 0, 0], arriving: null, photoSample: null, setupPreviewLens: null,
    _spHull: [-1, 0, -3, 1, 1, 2], getSetupPreviewMesh() {}, SP_FIT_DIST_MAX: 11, SP_FIT_HALF_W: 3.1, SP_DIST_MIN: 4.6, SP_DIST_MAX: 15, clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    _spAim: [], _spProj: [], _spView: [], _spVP: [], _spInvProj: [], _spEye: [0, 0, 0], _spUp: [0, 1, 0], studio, homeRig: (fov) => ({ fov }), viewAspect: () => context.gfx.aspect,
    _covNow: [], _covWas: [], _covPr: {}, _covCr: {}, _covX: 0, _covY: 0, _covPane: null, _covPanel: null, _covCanvas: null, _covCam: null,
    _stampRect: (o, r) => Object.assign(o, r), panelCover: () => ({ x: 9, y: 9 }), _photoFit: true,
    M4: { perspectiveTo() {}, lookAtTo() {}, mulTo() {}, invertTo() {} }, GarageScene: { recentre() {} },
    PhotoStudio: { crop: (w, h, a) => a === "square" ? { x: (w - h) / 2, y: 0, width: h, height: h } : { x: 0, y: 0, width: w, height: h } },
    GarageExperience: { fitHome(_h, _r, pane) { fits.push({ ...pane }); return { dist: 9 }; } } });
  vm.runInContext("GarageExperience.freePane = (" + fnOf(gx, "freePane") + ");" + fnOf(src, "photoPane"), context, { filename: absSrc("js/garage/setup-camera.js") });
  const render = () => { const s = vm.runInContext("(function () {" + frame + ";return { dist: spDist, x: _spProj[8], y: _spProj[9] }; })()", context, { filename: absSrc("js/garage/setup-camera.js") }); return { ...s }; };
  const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why}: ${a} vs ${b}`);
  const free = 493 / 852;
  let r = render();
  assert.equal(r.dist, 9, "the first frame backs off to the fit");
  near(r.x, 1 - free, "the car sits in the middle of what #ps-panel leaves, not behind the title panel's place");
  near(r.y, 0, "nothing covers it from above or below");
  near(fits[0].right, free, "the fit measures the same space");
  assert.deepEqual([...context.setupPreviewPan], [0, 0, -.5], "and centres on the car's own middle");
  context.setupPreviewDist = 5;
  assert.equal(render().dist, 5, "then the zoom is the player's");
  assert.equal(fits.length, 1);
  studio.dataset.aspect = "square";
  near(render().x, 1 - (229.5 + 493) / 852, "a square crop: the middle of the part the panel leaves open");
  studio.dataset.review = "true"; panel.clientWidth = 580;
  near(render().x, 1 - (229.5 + 493) / 852, "YOUR PHOTO's wider panel does not move the shot");
  delete studio.dataset.review; panel.clientWidth = 300; studio.dataset.aspect = "screen"; studio.dataset.sheet = "collapsed";
  near(render().x, 0, "a folded panel gives the whole picture back");
  context._photoFit = true; context.gfx.aspect = 393 / 852;
  assert.equal(render().dist, 5, "upright keeps the view's distance: backing off leaves the bay");
  assert.equal(fits.length, 1);
});

test("#16042: the back-off survives Photo Studio's hand-over of the title camera, and is not re-armed once used", () => {
  const src = read("js/garage/setup-camera.js"), cut = (name) => { const a = src.indexOf(`function ${name}(`); return src.slice(a, src.indexOf("\n}", a) + 2); };
  const v3 = [0, 0, 0], c = vm.createContext({ _photoFit: true, setupPreviewAz: 1, setupPreviewEl: 0, setupPreviewDist: 6, setupPreviewSpin: false,
    setupPreviewOrbit: v3, setupPreviewTgt: v3, setupPreviewPan: v3, setupPreviewMinDist: 0, setupPreviewFree: false, setupPreviewXOn: false,
    setupPreviewAeroX: 0, setupPreviewView: "hero", setSetupAero() {}, setSetupSpin() {}, GarageScene: { spot() {} } });
  vm.runInContext(cut("captureCamera") + cut("restoreCamera"), c, { filename: absSrc("js/garage/setup-camera.js") });
  // experience.js renderHome: capture the title camera, begin Home again (which arms the flag), put the camera back.
  for (const armed of [true, false]) {
    c._photoFit = armed;
    const s = c.captureCamera();
    c._photoFit = !armed;
    c.restoreCamera(s);
    assert.equal(c._photoFit, armed);
  }
});
