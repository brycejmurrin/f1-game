/* layout-audit CLI contracts (no browser) — gallery / list / survey flags. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";
const {
  writeCaptureIndex,
  cellFileBase,
  cellPaths,
  cellRecorded,
  listScreenIds,
  orderScreens,
  captureOpenScreen,
  prepareCell,
  closeRaceLayers,
  parseMenuGalleryArgv,
  runMenuGallery,
  runMenuShot,
  pickScreens,
  SCREENS,
  urlWithLang,
} = await import("../../tools/ui/menu-capture.mjs");
const { armCircuitDelete, askSameCircuit, backupFileText, dropPreset, dropSession, foldFramed, getScreen, importFramed, isolateFold, keepMenuPhoto, keepMetrics, metricsShown, prepareCareerOffers,
  restoreMenuPhotoOnClose, restoreMetrics, restorePortrait, sessionLeft, tunerRowFramed, cameraTabFramed, fakeLaps, fakeRival, pressPainted, realLaps, realLapsOnClose, refuseSave, scoreSeason, undoSeason } = await import("../../tools/ui/menu-screens.mjs");
const { saveFileModule } = await import("../../tools/lib/bryce-phone.mjs");

test("cellFileBase and cellPaths agree", () => {
  const base = cellFileBase("settings", "ios-iphone-landscape");
  assert.equal(base, "settings__ios-iphone-landscape");
  const paths = cellPaths("/tmp/out", "settings", "ios-iphone-landscape");
  assert.match(paths.png, /settings__ios-iphone-landscape\.png$/);
  assert.match(paths.dom, /settings__ios-iphone-landscape\.dom\.json$/);
});

test("cellRecorded requires both png and dom", () => {
  const dir = path.join(ROOT, "artifacts", "layout-audit", "gallery");
  assert.equal(cellRecorded(dir, "missing", "ios-iphone-landscape"), false);
});

test("resuming a native phone gallery replaces an older low-density capture", (t) => {
  const dir = mkTmpDir("menu-capture-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const paths = cellPaths(dir, "title", "bryce-portrait");
  fs.mkdirSync(path.dirname(paths.png));
  fs.mkdirSync(path.dirname(paths.dom));
  fs.writeFileSync(paths.dom, "{}");
  const { viewports: [[, options]] } = parseMenuGalleryArgv(["--viewports=bryce-portrait"]);
  const header = Buffer.alloc(24);
  header.writeUInt32BE(0x89504e47);
  for (const scale of [2, 3]) {
    header.writeUInt32BE(393 * scale, 16);
    header.writeUInt32BE(852 * scale, 20);
    fs.writeFileSync(paths.png, header);
    assert.equal(cellRecorded(dir, "title", "bryce-portrait", options), scale === 3);
  }
});

test("a --lang run is its own cell: it never resumes the English shot (#11493 m1)", (t) => {
  const dir = mkTmpDir("menu-capture-lang-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const vp = "ios-iphone-landscape";
  const en = cellPaths(dir, "title", vp);
  fs.mkdirSync(path.dirname(en.png));
  fs.mkdirSync(path.dirname(en.dom));
  fs.writeFileSync(en.png, "png");
  fs.writeFileSync(en.dom, "{}");
  assert.equal(cellRecorded(dir, "title", vp), true);
  assert.equal(cellRecorded(dir, "title", vp, { lang: "en-XA" }), false);
  const xa = cellPaths(dir, "title", vp, "en-XA");
  assert.notEqual(xa.png, en.png);
  fs.writeFileSync(xa.png, "png");
  fs.writeFileSync(xa.dom, "{}");
  assert.equal(cellRecorded(dir, "title", vp, { lang: "en-XA" }), true);
  assert.equal(cellFileBase("title", vp, " "), cellFileBase("title", vp), "a blank lang is the default cell");
});

test("a gallery whose Chromium launch throws still closes the server (#11493 m2)", async () => {
  let closed = 0;
  let shut = 0;
  const dir = mkTmpDir("menu-capture-leak-");
  try {
    await assert.rejects(runMenuGallery({
      outDir: dir,
      deps: {
        startStaticServer: async () => ({ url: "http://127.0.0.1:1/", close: async () => { closed++; } }),
        launchChromium: async () => { throw new Error("no chromium"); },
        shutdown: async () => { shut++; },
      },
    }), /no chromium/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(closed, 1, "srv.close() ran");
  assert.equal(shut, 1, "shutdown() ran");
});

test("a single-screen capture always shoots: a recorded picture is never returned (#15399)", async (t) => {
  const dir = mkTmpDir("menu-capture-single-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const vp = "ios-iphone-landscape";
  const { viewports: [[, options]] } = parseMenuGalleryArgv([`--viewports=${vp}`]);
  const paths = cellPaths(dir, "settings", vp);
  fs.mkdirSync(path.dirname(paths.png));
  fs.mkdirSync(path.dirname(paths.dom));
  const header = Buffer.alloc(24);
  header.writeUInt32BE(0x89504e47);
  header.writeUInt32BE(options.viewport.width * (options.deviceScaleFactor || 1), 16);
  header.writeUInt32BE(options.viewport.height * (options.deviceScaleFactor || 1), 20);
  fs.writeFileSync(paths.png, header);
  fs.writeFileSync(paths.dom, "{}");
  assert.equal(cellRecorded(dir, "settings", vp, options), true, "the planted cell is one the gallery would resume");
  let closed = 0;
  await assert.rejects(runMenuShot({
    screen: "settings", viewport: vp, outDir: dir,
    deps: {
      startStaticServer: async () => ({ url: "http://127.0.0.1:1/", close: async () => { closed++; } }),
      launchChromium: async () => { throw new Error("went to shoot"); },
      shutdown: async () => {},
    },
  }), /went to shoot/);
  assert.equal(closed, 1, "a failed launch still closes the server");
});

const RACE_HUD_IDS = ["racehud-yellow", "racehud-vsc", "racehud-sc", "racehud-redflag", "racehud-lights", "racehud-pit-near",
  "racehud-pit-armed", "racehud-wet", "racehud-night"];
const FINISH_ROOTS = { "racehud-retired": "#retired-card", "ceremony-cooldown": "#ceremony-cooldown", "ceremony-parc": "#ceremony-parc",
  "ceremony-podium": "#ceremony-podium" };
const FINISH_IDS = Object.keys(FINISH_ROOTS);
const TT_IDS = ["racehud-pit-box", "pause-tt"];   // each builds its own Time Trial (#14742)

test("race screens sort after every menu screen, and the race-starters carry the flag (#11493 m3)", () => {
  const ordered = orderScreens(SCREENS);
  const firstRace = ordered.findIndex((s) => s.race);
  assert.ok(firstRace > 0);
  assert.ok(ordered.slice(firstRace).every((s) => s.race), "no menu screen after a race screen");
  for (const id of ["pause", "pause-replay", "lightingtuner", "cameratuner", "flybyeditor", "lightingtunerfly", "photocontrols",
    "hudtouch", "hudbuttons", "hudmanual", "settingspractice", "settingsstrategy", "settingsreview", "racehud-campicker", "metrics-gov", "metrics-car", "metrics-phys", "metrics-log"]) {
    assert.equal(SCREENS.find((s) => s.id === id)?.race, "live", id);
  }
  for (const id of [...RACE_HUD_IDS, ...TT_IDS, "race-in-portrait", ...FINISH_IDS, "watch-broadcast", "results", "standings", "resultsseason"]) assert.equal(SCREENS.find((s) => s.id === id)?.race, "tail", id);
  // A screen that builds a race goes through enterMonza and carries `live` or `tail`; none calls __apex.race itself.
  for (const s of SCREENS) {
    assert.ok(!String(s.open).includes("__apex.race("), `${s.id} calls __apex.race directly: use enterMonza`);
    if (String(s.open).includes("enterMonza(")) assert.ok(s.race === "live" || s.race === "tail", `${s.id} enters Monza`);
  }
});

test("catalog cells open by the player's taps, not test hooks (#13925)", () => {
  const src = (id) => String(SCREENS.find((s) => s.id === id)?.open);
  // m1: pause through the HUD's #pausebtn, never by un-hiding the sheet.
  for (const s of SCREENS) {
    const open = String(s.open);
    assert.ok(!open.includes('pausemenu").hidden = false'), `${s.id} un-hides #pausemenu: use openPause`);
    // A tap on a pause-card or SETTINGS button (`pm-…").click()`); a setting row picked in-page is not one.
    if (s.race === "live" && /pm-[\w-]+"\)\??\.click\(\)/.test(open)) assert.ok(open.includes("openPause("), `${s.id} reaches #pm-* without openPause`);
  }
  // m2: the session pages through the pause card's buttons, not SettingsNav.showDirect.
  for (const page of ["practice", "strategy", "review"]) {
    const open = src("settings" + page);
    assert.ok(!open.includes("showDirect"), `settings${page} uses showDirect`);
    assert.ok(open.includes("openPause(") && open.includes(`pm-${page}`), `settings${page} skips the pause door`);
  }
  // m3: the season hub through START CAREER, not __apex.career().
  assert.ok(src("careerhub").includes("#cr-go"), "careerhub clicks #cr-go");
  assert.ok(!src("careerhub").includes("__apex.career("), "careerhub calls __apex.career");
});

test("orderScreens groups the live race cells and runs the results tail last (#13769)", () => {
  const ordered = orderScreens(SCREENS).filter((s) => s.race);
  const kinds = ordered.map((s) => (s.race === true ? "survey" : s.race));
  const firstLive = kinds.indexOf("live");
  const firstTail = kinds.indexOf("tail");
  assert.ok(firstLive > 0 && firstTail > firstLive);
  assert.ok(kinds.slice(0, firstLive).every((k) => k === "survey"), kinds.join(","));
  assert.ok(kinds.slice(firstLive, firstTail).every((k) => k === "live"), kinds.join(","));
  assert.ok(kinds.slice(firstTail).every((k) => k === "tail"), kinds.join(","));
  assert.deepEqual(ordered.slice(firstTail).map((s) => s.id), [...RACE_HUD_IDS, "racehud-pit-box", "race-in-portrait", ...FINISH_IDS, "watch-broadcast", "results", "pause-tt", "standings", "resultsseason"]);
});

// A stub page that answers every call the race cells make and counts Monza builds. Landscape, so no rotate gate, unless
// `upright`: a portrait phone, whose gate stays up until RACE IN PORTRAIT is tapped (#16354).
function stubRacePage({ upright = false } = {}) {
  const st = { live: false, builds: 0, ttBuilds: 0, careerRounds: 0, titleResets: 0, layerCloses: 0, gate: upright, taps: [] };
  const page = {
    st,
    async evaluate(fn, arg) {
      const src = String(fn);
      if (fn === closeRaceLayers) { st.layerCloses++; return { ok: true, closed: [] }; }
      if (fn.name === "rotateGateUp") return st.gate;
      if (fn.name === "monzaLive") return st.live;
      if (fn.name === "resetOverlays") { st.live = false; st.titleResets++; return { ok: true, closed: [], stuck: [], fallbackIds: [] }; }
      if (fn.name === "titleUsable") return true;
      if (src.includes("__apex.race(")) { st.builds++; st.live = true; return undefined; }
      if (src.includes("__apex.tt(")) { st.ttBuilds++; st.live = true; return undefined; }
      if (src.includes("__apex.career({")) { st.careerRounds++; return true; }
      if (src.includes("careerState().round")) return 1;
      if (fn.name === "pressControl") return true;
      if (fn.name === "driveIntoBox") return "box";
      if (fn.name === "snapGridRoad") return 0.5;   // the settled road of a wet race
      if (src.includes("finishRace")) { st.live = false; return undefined; }
      if (src.includes("matchMedia")) return false;
      return undefined;
    },
    async waitForFunction() { return true; },
    async waitForSelector() { return true; },
    async waitForTimeout() {},
    async click(sel) { st.taps.push(sel); if (sel === "#rotate-race") st.gate = false; },
    async goto() {},
  };
  return page;
}

test("a sweep builds Monza once for the live group, then once per results tail cell (#13769)", async () => {
  const page = stubRacePage();
  let raceUp = false;
  const reused = [];
  for (const screen of orderScreens(SCREENS).filter((s) => s.race)) {
    if (await prepareCell(page, screen, { raceUp, base: "http://stub/" })) reused.push(screen.id);
    page.st.gate = screen.id === "race-in-portrait";   // the one cell that needs the gate up
    await screen.open(page);
    raceUp = screen.race === "live";
  }
  // Before #13769: 11 builds (every live cell, results and resultsseason).
  assert.equal(page.st.builds, 3 + RACE_HUD_IDS.length + FINISH_IDS.length, "one shared live build, plus a fresh race for each racehud-* and ceremony-* tail cell, race-in-portrait and results");
  assert.equal(page.st.careerRounds, 2, "standings and resultsseason each race their own career round");
  assert.equal(page.st.ttBuilds, TT_IDS.length, "one Time Trial per TT cell");
  const live = orderScreens(SCREENS).filter((s) => s.race === "live").map((s) => s.id);
  assert.deepEqual(reused, live.slice(1), "every live cell after the first reuses the race; no tail cell does");
});

test("a race HUD cell is refused when its flag, lamp or pit cue is not on screen (#14310)", async () => {
  for (const id of RACE_HUD_IDS) assert.equal(typeof SCREENS.find((s) => s.id === id)?.shown, "function", id);
  // What changes outside the #hud DOM hash re-shoots every time: the 3D picture, the gantry, the radio card.
  assert.deepEqual(SCREENS.filter((s) => s.race === "tail" && s.canvas).map((s) => s.id),
    ["racehud-redflag", "racehud-lights", "racehud-wet", "racehud-night"]);
  // open() waits on the state and lets the timeout out.
  const yellow = SCREENS.find((s) => s.id === "racehud-yellow");
  const never = stubRacePage();
  never.waitForFunction = async (fn) => { if (fn === yellow.shown) throw new Error("timeout"); return true; };
  await assert.rejects(yellow.open(never), /timeout/);
  // It arrived, then passed during the readiness waits: captureOpenScreen throws before any shot.
  for (const up of [false, true]) {
    const page = stubRacePage();
    const evaluate = page.evaluate.bind(page);
    page.evaluate = async (fn, arg) => {
      if (fn !== yellow.shown) return evaluate(fn, arg);
      assert.equal(arg, "flag-yellow");
      return up;
    };
    if (up) await captureOpenScreen(page, yellow);
    else await assert.rejects(captureOpenScreen(page, yellow), /racehud-yellow: its state passed before the shot/);
  }
});

test("the retired card and each post-flag beat is shot on its own root, never over the results (#14311)", () => {
  const had = globalThis.document;
  try {
    for (const [id, root] of Object.entries(FINISH_ROOTS)) {
      const cell = SCREENS.find((s) => s.id === id);
      assert.equal(cell.root, root, id);
      assert.equal(cell.shownArg, root, id);
      const el = { hidden: false, getClientRects: () => [{}] }, results = { hidden: true };
      globalThis.document = { querySelector: (sel) => (sel === root ? el : null), getElementById: () => results };
      assert.equal(cell.shown(cell.shownArg), true, id);
      results.hidden = false;
      assert.equal(cell.shown(cell.shownArg), false, `${id}: the sheet is up`);
      results.hidden = true; el.hidden = true;
      assert.equal(cell.shown(cell.shownArg), false, `${id}: the beat has passed`);
    }
  } finally { globalThis.document = had; }
});

test("a portrait phone's rotate gate refuses a race HUD or tuner cell at once (#14311)", async () => {
  for (const id of ["racehud-yellow", "racehud-retired", "ceremony-podium", "racehud-campicker", "lightingtuner-fx", "cameratuner"]) {
    const page = stubRacePage();
    const evaluate = page.evaluate.bind(page);
    page.evaluate = async (fn, arg) => (fn.name === "rotateGateUp" ? true : evaluate(fn, arg));
    let waits = 0;
    page.waitForFunction = async () => { waits++; return true; };
    await assert.rejects(SCREENS.find((s) => s.id === id).open(page), /rotate-to-landscape gate/, id);
    assert.equal(waits, 1, `${id}: only the track wait ran`);
  }
});

test("race-in-portrait taps the gate's own button, and throws where no gate is up (#16354)", async () => {
  const cell = SCREENS.find((s) => s.id === "race-in-portrait");
  const phone = stubRacePage({ upright: true });
  await cell.open(phone);
  assert.deepEqual(phone.st.taps, ["#rotate-race"]);
  const wide = stubRacePage();
  await assert.rejects(cell.open(wide), /no rotate-to-landscape gate/, "a landscape race is never filed under this name");
  assert.deepEqual(wide.st.taps, []);
  const { archivePlan } = await import("../../tools/ui/menu-capture.mjs");
  assert.deepEqual(archivePlan().filter((r) => r.screen === cell.id && r.form === "portrait").map((r) => [r.archive, r.viewport]),
    [["race-in-portrait", "ios-iphone-portrait"], ["race-in-portrait", "bryce-portrait"]]);
});

test("the next cell gets the rotate gate back, as the profile had it (#16354)", async () => {
  const had = [globalThis.document, globalThis.localStorage, globalThis.sessionStorage];
  const box = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
  try {
    for (const was of [null, "0", "1"]) {
      let ok = false;
      const local = globalThis.localStorage = box();
      globalThis.sessionStorage = box();
      globalThis.document = { body: { classList: { toggle: (_c, on) => { ok = on; } } } };
      if (was !== null) local.setItem("apex26.portraitOk", was);
      const page = stubRacePage({ upright: true }), evaluate = page.evaluate, click = page.click;
      page.evaluate = async (fn, arg) => (["keepPortrait", "restorePortrait"].includes(fn.name) ? fn() : evaluate(fn, arg));
      page.click = async (sel) => { ok = true; local.setItem("apex26.portraitOk", "1"); return click(sel); };
      await SCREENS.find((s) => s.id === "race-in-portrait").open(page);
      assert.equal(local.getItem("apex26.portraitOk"), "1");
      await prepareCell(page, SCREENS.find((s) => s.id === "results"), { base: "http://stub/" });
      assert.equal(local.getItem("apex26.portraitOk"), was);
      assert.equal(ok, was === "1");
      local.setItem("apex26.portraitOk", "x");
      restorePortrait();
      assert.equal(local.getItem("apex26.portraitOk"), "x", "only what the cell changed is put back");
    }
  } finally { [globalThis.document, globalThis.localStorage, globalThis.sessionStorage] = had; }
});

test("the circuit Photo Studio cell unfolds the car group only when it is a closed fold, with no Playwright tap (#14390)", async () => {
  const had = globalThis.document;
  const cell = SCREENS.find((s) => s.id === "photostudiocircuit");
  try {
    for (const [group, onScreen, taps] of [[{ tagName: "SECTION" }, true, 0], [{ tagName: "DETAILS", open: true }, true, 0],
      [{ tagName: "DETAILS", open: false }, true, 1], [{ tagName: "DETAILS", open: false }, false, 0]]) {
      const page = stubRacePage(), did = [];
      const row = { getClientRects: () => (onScreen ? [{}] : []), scrollIntoViewIfNeeded: () => { did.push("scroll"); },
        click: () => { did.push("click"); group.open = true; } };
      group.querySelector = () => row;
      globalThis.document = { getElementById: (id) => (id === "ps-group-car" ? group : null) };
      page.selectOption = async () => {};
      page.evaluate = async (fn, arg) => (String(fn).includes("ps-group-car") ? fn(arg) : undefined);
      // The archive runner's failure: the actionability wait never ends while the page is short of animation frames.
      page.click = async (sel) => { throw new Error("page.click: Timeout 12000ms exceeded: " + sel); };
      if (onScreen) await cell.open(page);
      else await assert.rejects(cell.open(page), /PLACE YOUR CAR did not unfold/);
      assert.deepEqual(did, taps ? ["scroll", "click"] : [], JSON.stringify(group));
    }
  } finally { globalThis.document = had; }
});

test("racehud-wet settles the road before it draws, then needs few frames", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ carMeshes: false });
  const had = globalThis.window;
  try {
    const A = g.apex, wet = SCREENS.find((s) => s.id === "racehud-wet");
    globalThis.window = { __apex: A };
    const page = stubRacePage(), evaluate = page.evaluate;
    let drawn = 0;
    page.evaluate = async (fn, arg) => {
      const src = String(fn);
      if (src.includes("__apex.race(")) return A.race("monza", null, null, { grid: "tier" });
      if (src.includes("awaitPresent")) return undefined;
      return /jump\(0\.5|weather\("wet"\)|headless\(/.test(src) ? fn(arg ?? undefined) : evaluate(fn, arg);
    };
    // No frame is ever drawn here, so only the recipe itself can wet the road.
    page.waitForFunction = async (fn, arg) => {
      if (fn === wet.shown) assert.equal(wet.shown(arg), true, "the road is not at its settled wetness");
      if (String(fn).includes("__mmTicks")) drawn = window.__mmTicks - A.info().liveTicks;
      return true;
    };
    A.headless(true);
    await wet.open(page);
    assert.equal(g.G.frame.wetness, g.G.trackWetness(), "the drawn road is the settled road");
    assert.equal(g.G.frame.wetness, 0.5);
    assert.ok(drawn > 0 && drawn <= 5, `${drawn} drawn frames`);
    assert.equal(A.headless(), true, "headless is put back");
    // The capture asks `shown` again before the shot: a chip that says WET over a road still drying in is refused.
    g.G.frame.wetness = 0.1;
    assert.equal(wet.shown(wet.shownArg), false);
  } finally { globalThis.window = had; g.close(); }
});

test("the lighting tuner has one cell per knob group, and each cell picks its own tab (#14311)", async () => {
  const knobs = fs.readFileSync(path.join(ROOT, "js/lighting/knobs.js"), "utf8");
  const slugs = [...new Set([...knobs.matchAll(/\bgroup: *"([^"]+)"/g)].map((m) => m[1]))]
    .map((g) => g.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));   // tuner-panel.js ltSlug
  assert.ok(slugs.length > 1);
  assert.deepEqual(SCREENS.filter((s) => s.id.startsWith("lightingtuner-")).map((s) => s.id), slugs.slice(1).map((g) => "lightingtuner-" + g));
  const pressed = async (id) => {
    const page = stubRacePage(), tabs = [];
    const evaluate = page.evaluate.bind(page);
    page.evaluate = async (fn, arg) => { if (/^[lc]t-tab-/.test(arg)) tabs.push(arg); return evaluate(fn, arg); };
    await SCREENS.find((s) => s.id === id).open(page);
    return tabs;
  };
  // The panel remembers its last tab: the base and free-camera cells must ask for the first one.
  for (const id of ["lightingtuner", "lightingtunerfly"]) assert.deepEqual(await pressed(id), ["lt-tab-" + slugs[0]], id);
  assert.deepEqual(await pressed("lightingtuner-fx"), ["lt-tab-fx"]);
  assert.deepEqual(await pressed("cameratuner"), []);
  for (const mode of ["chase", "cockpit", "tcam"]) assert.deepEqual(await pressed("cameratuner-" + mode), ["ct-tab-" + mode]);
});

test("a camera tab's saved camera is put back by the next race cell (#14311)", async () => {
  const had = { window: globalThis.window, sessionStorage: globalThis.sessionStorage };
  const kept = new Map();
  let mode = "far";
  try {
    globalThis.window = { __apex: { camera: (m) => { if (m) mode = m; return { mode }; } } };
    globalThis.sessionStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
    const page = stubRacePage();
    const evaluate = page.evaluate.bind(page);
    page.evaluate = async (fn, arg) => {
      if (fn.name === "keepCamera" || fn.name === "restoreCamera") return fn();
      if (/^ct-tab-/.test(arg)) mode = arg.slice(7);
      return evaluate(fn, arg);
    };
    const open = (id) => SCREENS.find((s) => s.id === id).open(page);
    await open("cameratuner-cockpit");
    assert.equal(mode, "cockpit");
    await open("cameratuner-tcam");
    assert.equal(mode, "tcam");
    await open("pause");
    assert.equal(mode, "far");
  } finally { Object.assign(globalThis, had); }
});

test("closeRaceLayers shuts an open CAM picker, or refuses the reuse (#14311)", async () => {
  const had = { window: globalThis.window, document: globalThis.document };
  try {
    for (const works of [true, false]) {
      const picker = { hidden: false };
      const cam = { click() { if (works) picker.hidden = true; } };
      globalThis.window = {};
      globalThis.document = { getElementById: (id) => ({ campicker: picker, "btn-cam": cam })[id] || null, body: { classList: { contains: () => false } } };
      const r = await closeRaceLayers();
      assert.equal(r.ok, works);
      if (works) assert.deepEqual(r.closed, ["campicker:btn-cam"]);
      else assert.equal(r.stuck, "campicker");
    }
  } finally { Object.assign(globalThis, had); }
});

test("closeRaceLayers leaves the instant replay by its own exit, or refuses the reuse (#14742)", async () => {
  const had = { window: globalThis.window, document: globalThis.document };
  try {
    for (const works of [true, false]) {
      const dock = { hidden: false }, els = { "pm-replay-dock": dock };
      if (works) els["pm-replay-exit"] = { click() { dock.hidden = true; } };
      globalThis.window = {};
      globalThis.document = { getElementById: (id) => els[id] || null, body: { classList: { contains: () => false } } };
      const r = await closeRaceLayers();
      assert.equal(r.ok, works);
      if (works) assert.deepEqual(r.closed, ["pm-replay-dock:pm-replay-exit"]);
      else assert.equal(r.stuck, "pm-replay-dock");
    }
  } finally { Object.assign(globalThis, had); }
});

test("racehud-pit-box throws when the car never stops in its box (#14742)", async () => {
  const page = stubRacePage(), evaluate = page.evaluate.bind(page);
  page.evaluate = async (fn, arg) => (fn.name === "driveIntoBox" ? "lane" : evaluate(fn, arg));
  await assert.rejects(getScreen("racehud-pit-box").open(page), /never stopped in its box \(pit state lane\)/);
});

const SAVE_IDS = ["settingsfiles-load", "careerhub-hire", "career-slots-filled", "career-import", "career-ended",
  "careerhistory-filled", "careeroffers-preview"];

test("the cells that write a save run after every other menu cell, and the last leaves careeroffers' save (#14312)", () => {
  const menu = orderScreens(SCREENS).filter((s) => !s.race).map((s) => s.id);
  assert.deepEqual(menu.slice(-SAVE_IDS.length), SAVE_IDS);
});

test("each filled career cell names its slot, so a sweep that used all three still opens it (#14312)", async () => {
  const had = globalThis.window;
  const slots = {};
  try {
    for (const id of SAVE_IDS.slice(1)) {
      const page = stubRacePage();
      page.evaluate = async (fn, arg) => {
        globalThis.window = { __apex: { career(o) { if (o && o !== true) slots[id] = o.slot; return null; }, careerState: () => null, careerRollover: () => null } };
        return fn(arg);
      };
      // A refused start is an error, never a shot of whatever career was open.
      await assert.rejects(SCREENS.find((s) => s.id === id).open(page), new RegExp("^Error: " + id + ": "));
    }
    assert.deepEqual(slots, { "careerhub-hire": 0, "career-slots-filled": 0, "career-import": 0, "career-ended": 2, "careerhistory-filled": 2, "careeroffers-preview": 2 });
    // The base cell still takes the first free slot.
    let base;
    globalThis.window = { __apex: { career(o) { if (o) base = o; return null; }, careerRollover: () => null } };
    prepareCareerOffers();
    assert.deepEqual(base, { teamId: "haas", seat: 1, seed: 42 });
  } finally { globalThis.window = had; }
});

test("DELETE is pressed once on a filled slot, and APPLY FILE never (#14312)", async () => {
  const taps = async (id) => {
    const page = stubRacePage(), clicked = [];
    page.evaluate = async (fn) => (fn === backupFileText ? "{}" : true);
    page.click = async (sel) => { clicked.push(sel); };
    page.waitForEvent = async () => ({ setFiles: async (f) => { clicked.push(f.name); } });
    await SCREENS.find((s) => s.id === id).open(page);
    return clicked;
  };
  assert.equal((await taps("career-slots-filled")).filter((s) => s.includes("cr-slot-del")).length, 1);
  const load = await taps("settingsfiles-load");
  assert.equal(load.filter((s) => s === "#pm-file-load").length, 1, "the second press would apply the file");
  assert.equal(load.at(-1), "apex26-save.json");
});

test("RESTORE is pressed once with the saves' own backup, and a frame needs IMPORT? armed (#13736 C12)", async () => {
  const page = stubRacePage(), clicked = [];
  page.evaluate = async (fn) => (String(fn).includes("CareerBackup") ? "{}" : true);
  page.click = async (sel) => { clicked.push(sel); };
  page.waitForEvent = async () => ({ setFiles: async (f) => { clicked.push(f.name); } });
  await SCREENS.find((s) => s.id === "career-import").open(page);
  assert.deepEqual(clicked, ["#cr-slots", '#cr-left [data-cr-act="import"]', "apex26-career-backup.json"]);
  const had = { document: globalThis.document, innerHeight: globalThis.innerHeight };
  try {
    globalThis.innerHeight = 393;
    const button = (armed, text) => ({ classList: { contains: () => armed }, textContent: text, scrollIntoView() {},
      getBoundingClientRect: () => ({ height: 40, top: 0, bottom: 40 }), parentElement: { textContent: "Review restore — press IMPORT? to apply" } });
    for (const [b, want] of [[button(true, "IMPORT?"), true], [button(false, "RESTORE DRIVER CAREER SAVES"), false], [null, false]]) {
      globalThis.document = { querySelector: () => b };
      assert.equal(importFramed("x"), want);
    }
  } finally { Object.assign(globalThis, had); }
});

test("the designer's DELETE is armed once and the saved circuit leaves the store, even when the arm fails (#13736 G11)", async () => {
  const had = { document: globalThis.document, innerHeight: globalThis.innerHeight };
  try {
    globalThis.innerHeight = 393;
    let presses = 0;
    const del = { textContent: "DELETE", click() { presses++; this.textContent = "DELETE?"; }, scrollIntoView() {},
      getBoundingClientRect: () => ({ height: 40, top: 100, bottom: 140 }) };
    globalThis.document = { querySelectorAll: () => [{ dataset: { trackId: "custom-a" }, querySelector: () => del }] };
    assert.equal(armCircuitDelete("custom-b"), false);
    assert.equal(armCircuitDelete("custom-a"), true);
    assert.equal(armCircuitDelete("custom-a"), true);
    assert.equal(presses, 1, "a second press would delete it");
  } finally { Object.assign(globalThis, had); }
  const cell = SCREENS.find((s) => s.id === "trackdesigner-delete");
  for (const fails of [false, true]) {
    const page = stubRacePage(), removed = [];
    page.locator = () => ({ count: async () => 0 });
    page.evaluate = async (fn, arg) => {
      if (String(fn).includes("TrackDesigner.save")) return { ok: true, id: "custom-a" };
      if (String(fn).includes("CustomTracks.remove")) removed.push(arg);
      return true;
    };
    page.waitForFunction = async (fn) => { if (fails && fn === armCircuitDelete) throw new Error("timeout"); return true; };
    if (fails) await assert.rejects(cell.open(page), /timeout/); else await cell.open(page);
    assert.deepEqual(removed, ["custom-a"]);
  }
});

test("the SAME CIRCUIT prompt leaves no saved circuit, whichever answer closes it (#14743)", async () => {
  const had = Object.fromEntries(["document", "TrackDesigner", "CustomTracks"].map((k) => [k, globalThis[k]]));
  const node = () => ({ on: {}, addEventListener(type, fn) { this.on[type] = fn; } });
  try {
    for (const answer of [["td-label-keep", "click"], ["td-label-theirs", "click"], ["td-label-ask", "cancel"]]) {
      const els = Object.fromEntries(["td-label-ask", "td-label-keep", "td-label-theirs"].map((id) => [id, node()])), store = new Set();
      let opened = null;
      globalThis.document = { getElementById: (id) => els[id] };
      globalThis.CustomTracks = { sanitize: (d) => ({ ...d }), remove: (id) => store.delete(id) };
      globalThis.TrackDesigner = { state: () => ({ design: { name: "MINE" } }), open(o) { opened = o; }, preview() {},
        save() { if (opened) return { ok: false, reason: "ask" }; store.add("custom-a"); return { ok: true, id: "custom-a" }; } };
      assert.deepEqual(askSameCircuit(), { id: "custom-a", ok: true, reason: "" });
      assert.equal(opened.shared, true);
      assert.notEqual(opened.design.name, "MINE");
      store.add("custom-a");   // the answer's own save
      els[answer[0]].on[answer[1]]();
      assert.equal(store.size, 0, answer.join(" "));
    }
  } finally { Object.assign(globalThis, had); }
  // A prompt that never came is an error, and the circuit still leaves the store.
  for (const ok of [true, false]) {
    const page = stubRacePage(), removed = [];
    page.locator = () => ({ count: async () => 0 });
    page.evaluate = async (fn, arg) => {
      if (fn === askSameCircuit) return { id: "custom-a", ok, reason: ok ? "" : "not asked" };
      if (String(fn).includes("CustomTracks.remove")) removed.push(arg);
      return true;
    };
    const opened = getScreen("trackdesigner-label").open(page);
    if (ok) await opened; else await assert.rejects(opened, /trackdesigner-label: not asked/);
    assert.deepEqual(removed, ["custom-a"]);
  }
});

test("the metrics cells keep the saved overlay picks and put them back once (#14743)", async () => {
  const had = Object.fromEntries(["sessionStorage", "GameMetrics", "document"].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const put = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  try {
    const box = new Map(), m = { on: false, page: "car" };
    put("sessionStorage", { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v), removeItem: (k) => box.delete(k) });
    put("GameMetrics", { on: () => m.on, page: () => m.page, set(v) { m.on = v; }, setPage(v) { m.page = v; } });
    restoreMetrics();
    assert.deepEqual(m, { on: false, page: "car" }, "nothing noted, nothing touched");
    for (const page of ["gov", "log"]) { keepMetrics(); m.on = true; m.page = page; }
    restoreMetrics();
    assert.deepEqual(m, { on: false, page: "car" });
    m.on = true;
    restoreMetrics();
    assert.equal(m.on, true, "a later pick is not undone");
    // A shot needs its own page's tab and rows.
    const el = { hidden: false, getClientRects: () => [1], querySelector: (sel) => ({ getAttribute: () => String(sel.includes('"phys"')) }) };
    put("document", { getElementById: (id) => (id === "game-metrics" ? el : { textContent: "slip 0.0" }) });
    assert.equal(metricsShown(["phys", "slip"]), true);
    assert.equal(metricsShown(["phys", "work"]), false);
    assert.equal(metricsShown(["gov", "slip"]), false);
    el.hidden = true;
    assert.equal(metricsShown(["phys", "slip"]), false);
  } finally { for (const [k, d] of Object.entries(had)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; } }
  // Every cell start puts them back, on the reuse path and on the title reset.
  for (const raceUp of [true, false]) {
    const page = stubRacePage(), evaluate = page.evaluate.bind(page);
    let restored = 0;
    page.st.live = raceUp;
    page.evaluate = async (fn, arg) => { if (fn === restoreMetrics) restored++; return evaluate(fn, arg); };
    assert.equal(await prepareCell(page, getScreen("pause"), { raceUp, base: "http://stub/" }), raceUp);
    assert.equal(restored, 1);
  }
});

test("watch-broadcast is launched from a race written in the catalog, one trace per car (#14743)", async () => {
  const had = Object.fromEntries(["RealRace"].map((k) => [k, globalThis[k]]));
  const page = stubRacePage(), evaluate = page.evaluate.bind(page);
  let call = null;
  try {
    globalThis.RealRace = { launch(script, o) { call = { script, o }; } };
    page.evaluate = async (fn, arg) => (String(fn).includes("RealRace.launch") ? fn(arg) : evaluate(fn, arg));
    await getScreen("watch-broadcast").open(page);
  } finally { Object.assign(globalThis, had); }
  assert.equal(call.o.watch, true);
  assert.deepEqual(Object.keys(call.o.traces.cars).map(Number).sort((a, b) => a - b), call.script.drivers.map((d) => d.num).sort((a, b) => a - b));
  assert.ok(call.script.drivers.some((d) => d.num === call.script.fastest.num && d.code === call.o.seat));
  assert.equal(page.st.builds, 0);
});

test("the arranger cell opens by Appearance's own Screen layouts tab and Arrange button (#13736 S7)", async () => {
  const page = stubRacePage(), taps = [];
  page.click = async (sel) => { taps.push(sel); };
  page.selectOption = async (sel, value) => { taps.push(value); };
  await SCREENS.find((s) => s.id === "settingsappearance-arrange").open(page);
  assert.deepEqual(taps, ["#mb-settings", "#pm-open-appearance", "#appearance-show-screen-layouts", "pausemenu", "#pm-panel-appearance .arrange-route"]);
});

test("the ended career is retired, then opened by its own summary button (#13736 C5)", async () => {
  const run = async (retired) => {
    const page = stubRacePage(), steps = [];
    page.evaluate = async (fn) => {
      if (fn === prepareCareerOffers) { steps.push("season"); return { ok: true }; }
      if (String(fn).includes("Career.retire()")) { steps.push("retire"); return retired; }
      return true;
    };
    page.click = async (sel) => { steps.push(sel); };
    page.waitForSelector = async (sel) => { steps.push(sel); };
    const opened = SCREENS.find((s) => s.id === "career-ended").open(page);
    if (retired) await opened; else await assert.rejects(opened, /career-ended: the career was not retired/);
    return steps;
  };
  assert.deepEqual(await run(true), ["season", "retire", "#cr-ended", "#cr-go", "#career-history:not([hidden]) #ch-ended"]);
  assert.deepEqual(await run(false), ["season", "retire"]);
});

test("camera tuner rows: the fold opens for Presets, shuts for Comfort, and a covered row is refused (#13734, #15750)", () => {
  const had = { document: globalThis.document, innerHeight: globalThis.innerHeight };
  try {
    globalThis.innerHeight = 393;
    let top = 40, covered = false, fold = null;
    // A row in a shut <details> keeps its box in Chromium: only the hit test tells it from a painted one.
    const row = () => ({ getClientRects: () => [1], scrollIntoView() {}, contains(x) { return x === this; },
      getBoundingClientRect: () => ({ left: 0, width: 300, height: 60, top }) });
    const rows = { "#ct-presets": row(), "#ct-comfort-head": row() }, slider = {};
    const inFold = (el) => el === rows["#ct-presets"];
    const makeFold = (open) => ({ open, contains: inFold, querySelector: () => ({ getClientRects: () => [1], click() { fold.open = !fold.open; } }) });
    const FOLD = "#camtune details.ew-tools";
    let wanted;
    globalThis.document = {
      querySelector: (sel) => ({ ...rows, [FOLD]: fold, [FOLD + (fold?.open ? "[open]" : ":not([open])")]: fold })[sel] || null,
      elementFromPoint: () => (covered || (fold && fold.open !== inFold(wanted)) ? slider : wanted),
    };
    for (const [id, folded] of [["presets", true], ["comfort", false]]) {
      const cell = getScreen("cameratuner-" + id), framed = () => cell.shown(cell.shownArg);
      assert.equal(cell.shown, tunerRowFramed, "asked again just before the shot");
      wanted = rows[cell.view];
      fold = makeFold(!folded);
      assert.equal(framed(), false, `${id}: the fold is in the wrong state`);
      assert.equal(fold.open, folded, `${id}: the fold was pressed`);
      assert.equal(framed(), true, id);
      assert.equal(fold.open, folded, `${id}: a second look leaves the fold alone`);
      covered = true;
      assert.equal(framed(), false, `${id}: covered`);
      covered = false; top = 380;
      assert.equal(framed(), false, `${id}: below the screen's edge`);
      top = 40;
    }
    fold = null;
    assert.equal(tunerRowFramed("#ct-comfort-head"), true, "no fold at all");
    assert.equal(tunerRowFramed("#gone"), false);
  } finally { Object.assign(globalThis, had); }
});

test("camera tuner rows: a wide window's always-open fold, its label hidden, is left open (#16288)", () => {
  const had = { document: globalThis.document, innerHeight: globalThis.innerHeight };
  try {
    globalThis.innerHeight = 834;
    const row = { getClientRects: () => [1], scrollIntoView() {}, contains(x) { return x === this; },
      getBoundingClientRect: () => ({ left: 0, width: 300, height: 60, top: 40 }) };
    let presses = 0;
    const fold = { open: true, contains: () => false,
      querySelector: () => ({ getClientRects: () => [], click() { presses++; fold.open = !fold.open; } }) };
    globalThis.document = {
      querySelector: (sel) => ({ "#ct-comfort-head": row, "#camtune details.ew-tools": fold })[sel] || null,
      elementFromPoint: () => row,
    };
    assert.equal(tunerRowFramed("#ct-comfort-head"), true, "framed on the first look");
    assert.equal(fold.open, true, "the drawer stays open");
    assert.equal(presses, 0, "a label no player can see is never pressed");
  } finally { Object.assign(globalThis, had); }
});

test("every camera tab cell frames its strip and rows before the shot (#15750)", async () => {
  const camera = fs.readFileSync(path.join(ROOT, "tools/ui/menu-screens.mjs"), "utf8").match(/const CAMERA_TABS = (\[[^\]]+\])/)[1];
  const cells = JSON.parse(camera).map((mode) => [mode, SCREENS.find((s) => s.id === "cameratuner-" + mode)]);
  assert.ok(cells.length > 1);
  for (const [mode, cell] of cells) {
    const page = stubRacePage(), framed = [];
    const wait = page.waitForFunction.bind(page);
    page.waitForFunction = async (fn, arg, ...rest) => { if (fn === cameraTabFramed) framed.push(arg); return wait(fn, arg, ...rest); };
    await cell.open(page);
    assert.deepEqual(framed, [mode], cell.id);
  }
});

test("a camera tab is framed only with the fold open and both strip and row painted (#15750)", () => {
  const had = { document: globalThis.document };
  try {
    let open = false, covered = null;
    const el = (top, shown = true) => ({ scrolled: 0, scrollIntoView() { this.scrolled++; }, getClientRects: () => (shown ? [1] : []),
      getBoundingClientRect: () => ({ left: 0, width: 100, top, height: 44 }), contains(x) { return x === this; } });
    const tab = el(100), hiddenRow = el(300, false), row = el(200);
    const fold = { contains: (x) => x === tab, querySelector: () => ({ click() { open = true; } }) };
    globalThis.document = {
      getElementById: (id) => (id === "ct-tab-cockpit" ? tab : null),
      querySelector: (sel) => (sel.includes(":not([open])") && !open ? fold : null),
      querySelectorAll: () => [hiddenRow, row],
      elementFromPoint: (x, y) => [tab, row].find((e) => e !== covered && y > e.getBoundingClientRect().top && y < e.getBoundingClientRect().top + 44) || null,
    };
    assert.equal(cameraTabFramed("cockpit"), false);
    assert.equal(open, true, "the closed fold holding the strip was pressed open");
    assert.equal(cameraTabFramed("cockpit"), true);
    assert.deepEqual([tab.scrolled, row.scrolled, hiddenRow.scrolled], [1, 1, 0], "a row this camera does not have is skipped");
    for (covered of [tab, row]) assert.equal(cameraTabFramed("cockpit"), false, "scrolled out or covered");
    assert.equal(cameraTabFramed("gone"), false);
  } finally { Object.assign(globalThis, had); }
});

test("the designer scenery cell presses the mode bar's own button (#13736 G13)", async () => {
  const page = stubRacePage(), taps = [];
  page.locator = () => ({ count: async () => 0 });
  page.click = async (sel) => { taps.push(sel); };
  await SCREENS.find((s) => s.id === "trackdesigner-scenery").open(page);
  assert.equal(taps.at(-1), '#trackdesigner button[data-mode="scenery"]');
});

test("the restore cell's file is a clean apex26-save v1 backup with all four sections (#14312)", () => {
  const had = globalThis.SaveFile;
  try {
    const SaveFile = globalThis.SaveFile = saveFileModule();
    const rd = SaveFile.read(backupFileText());
    assert.deepEqual([rd.ok, rd.format, rd.kind, rd.skipped.length], [true, "apex26-save", "backup", 0]);
    const pv = SaveFile.preview(rd);
    assert.deepEqual([...pv.sections].map((x) => x.name), ["settings", "progress", "garage", "career"]);
    assert.equal(pv.door, null);
  } finally { if (had === undefined) delete globalThis.SaveFile; else globalThis.SaveFile = had; }
});

test("prepareCell falls back to the title reset when a layer will not close (#13769)", async () => {
  const page = stubRacePage();
  page.st.live = true;
  const evaluate = page.evaluate.bind(page);
  page.evaluate = async (fn, arg) => (fn === closeRaceLayers ? { ok: false, stuck: "lighting" } : evaluate(fn, arg));
  const screen = SCREENS.find((s) => s.id === "cameratuner");
  assert.equal(await prepareCell(page, screen, { raceUp: true, base: "http://stub/" }), false);
  assert.equal(page.st.titleResets, 1);
  // A menu cell never tries the in-race path.
  assert.equal(await prepareCell(stubRacePage(), SCREENS.find((s) => s.id === "title"), { raceUp: true, base: "http://stub/" }), false);
});

test("parseMenuGalleryArgv picks screens and viewports", () => {
  const a = parseMenuGalleryArgv(["--screens=title,garage", "--viewports=ios-iphone-landscape", "--jobs=1"]);
  assert.equal(a.jobs, 1);
  assert.deepEqual(a.screens.map((s) => s.id), ["title", "garage"]);
  assert.equal(a.viewports.length, 1);
  assert.equal(a.viewports[0][0], "ios-iphone-landscape");
});

test("pickScreens supports wildcards", () => {
  const picked = pickScreens(SCREENS, "data*");
  assert.ok(picked.length >= 4);
  assert.ok(picked.every((s) => s.id.startsWith("data")));
});

test("listScreenIds matches SCREENS length", () => {
  assert.equal(listScreenIds().length, SCREENS.length);
});

test("layout-audit --list exits 0 without Chromium", () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools/ui/layout-audit.mjs"), "--list"], {
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /screens:/);
  assert.match(r.stdout, /ios-iphone-landscape/);
});

test("layout-audit --help names gallery and survey", () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools/ui/layout-audit.mjs"), "--help"], {
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.ok(r.stdout.includes("--gallery"));
  assert.ok(r.stdout.includes("--survey"));
  assert.ok(r.stdout.includes("--screen="));
  assert.ok(r.stdout.includes("--lang="));
});

test("urlWithLang appends lang query", () => {
  assert.equal(urlWithLang("http://127.0.0.1:3456/", "en-XA"), "http://127.0.0.1:3456/?lang=en-XA");
  assert.equal(urlWithLang("http://127.0.0.1:3456/?foo=1", "de"), "http://127.0.0.1:3456/?foo=1&lang=de");
  assert.equal(urlWithLang("http://127.0.0.1:3456/", null), "http://127.0.0.1:3456/");
});

test('menu screenshot report renders responsive native screen navigation and DOM links', () => {
  const dir = fs.mkdtempSync(path.join(ROOT, 'artifacts', 'menu-static-'));
  try {
    writeCaptureIndex(dir, [
      { screen: 'garage', viewport: 'phone', shot: 'garage.png', dom: 'garage.dom.json' },
      { screen: 'settings', viewport: 'desktop', shot: 'settings.png' },
      { screen: 'career', viewport: 'phone', skipped: 'boot failed' },
    ]);
    const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
    assert.doesNotMatch(html, /<script\b|<table\b|<select\b/);
    assert.match(html, /href="#gallery-2"/);
    assert.match(html, /href="garage.dom.json"/);
    assert.match(html, /name="viewport"/);
    assert.equal((html.match(/class="capture /g) || []).length, 2);
    assert.match(html, /SKIPPED \(1\)[\s\S]*career · phone — boot failed/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("layout-audit --diff flags a new finding, credits a fix, and never counts a skip as a pass", async () => {
  const { diffAudits, formatDiff } = await import("../../tools/ui/audit-diff.mjs");
  const before = { rows: [
    { screen: "title", viewport: "v1", clipped: [], offscreen: [{ el: "#a" }] },
    { screen: "garage", viewport: "v1", clipped: [] },
    { screen: "select", viewport: "v1", skipped: "timeout" },
    { screen: "career", viewport: "v1" },
  ] };
  const after = { rows: [
    { screen: "title", viewport: "v1", clipped: [], offscreen: [] },
    { screen: "garage", viewport: "v1", clipped: [{ el: "#tab", by: ".sheet" }], docOverflowX: true },
    { screen: "select", viewport: "v1", clipped: [{ el: "#x", by: "#y" }] },
  ] };
  const d = diffAudits(before, after);
  assert.deepEqual(d.added.map((x) => x.cell + " " + x.finding),
    ["garage|v1 clipped: #tab past .sheet", "garage|v1 docOverflowX"]);
  assert.deepEqual(d.removed.map((x) => x.finding), ["offscreen: #a"]);
  assert.deepEqual(d.skipped, ["select|v1"]);
  assert.deepEqual(d.missing, ["career|v1"]);
  assert.match(formatDiff(d).at(-1), /^= diff NEW: 2 cells compared, 2 new, 1 fixed, 1 skipped/);
  assert.match(formatDiff(diffAudits(after, after)).at(-1), /^= diff ok/);

  // The CLI path: exits before any browser launch, 1 on a new finding, 0 when clean.
  fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "audit-diff-test-"));
  try {
    const b = path.join(dir, "before.json"), a = path.join(dir, "after.json");
    fs.writeFileSync(b, JSON.stringify(before));
    fs.writeFileSync(a, JSON.stringify(after));
    const cli = (...args) => spawnSync(process.execPath, [path.join(ROOT, "tools/ui/layout-audit.mjs"), ...args], { encoding: "utf8" });
    const red = cli("--diff=" + b, "--after=" + a);
    assert.equal(red.status, 1, red.stderr || red.stdout);
    assert.match(red.stdout, /^\+ garage\|v1 {2}clipped: #tab past \.sheet$/m);
    const green = cli("--diff", a, "--after=" + a);
    assert.equal(green.status, 0, green.stderr || green.stdout);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("layout-audit --diff with NOTHING compared is not a pass (all skipped, or no rows)", async () => {
  // It printed `= diff ok: 0 cells compared` and exited 0 (2026-11-10).
  const { diffAudits, formatDiff, diffVerdict } = await import("../../tools/ui/audit-diff.mjs");
  const skippedOnly = { rows: [{ screen: "title", viewport: "v1", skipped: "timeout" }] };
  const empty = { rows: [] };
  for (const [b, a] of [[skippedOnly, skippedOnly], [empty, empty], [{ rows: [{ screen: "title", viewport: "v1" }] }, skippedOnly]]) {
    const d = diffAudits(b, a);
    assert.equal(d.compared, 0);
    assert.equal(diffVerdict(d), "EMPTY");
    assert.equal(formatDiff(d).at(-1).split(",")[0], "= diff EMPTY: 0 cells compared");
  }
  fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "audit-diff-test-"));
  try {
    const f = path.join(dir, "skipped.json");
    fs.writeFileSync(f, JSON.stringify(skippedOnly));
    const r = spawnSync(process.execPath, [path.join(ROOT, "tools/ui/layout-audit.mjs"), "--diff", f, "--after=" + f], { encoding: "utf8" });
    assert.equal(r.status, 1, r.stderr || r.stdout);
    assert.equal(r.stdout.trim().split("\n").at(-1).split(":")[0], "= diff EMPTY", "the CLI's verdict line");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("fit-audit's verdict: an error cell, any finding, or an empty matrix is a red", async () => {
  // fit-audit skipped a cell whose MEASURE threw and never set an exit code
  // (2026-11-10). fitVerdict is the pure half the browser loop feeds.
  const { fitVerdict } = await import("../../tools/ui/fit-audit.mjs");
  const vp = { width: 852, height: 393 };
  const clean = { screen: "menu", viewport: vp, tap: [], spacing: [], type: [], overflow: [], marker: [] };
  assert.equal(fitVerdict([clean]).code, 0);
  const err = fitVerdict([clean, { screen: "select", viewport: vp, error: "Execution context was destroyed" }]);
  assert.equal(err.code, 1);
  assert.equal(err.errors.length, 1);
  assert.equal(err.errors[0].split(": ")[0], "select 852x393", "the error names the cell");
  assert.equal(fitVerdict([{ ...clean, tap: [{ el: "#x", w: 20, h: 20, sev: "under-floor" }] }]).code, 1);
  assert.equal(fitVerdict([]).code, 1, "no cell measured is not clean");
});

test("layout-audit --diff counts repeated controls sharing a descriptor", async () => {
  const { diffAudits, diffVerdict } = await import("../../tools/ui/audit-diff.mjs");
  const audit = (...clipped) => ({ rows: [{ screen: "title", viewport: "phone", clipped }] });
  const group = { el: "g", by: "#title-car" };
  const other = { el: "g", by: "#logo" };
  const before = audit(group, other);
  const after = audit(other, group, group, group);
  const d = diffAudits(before, after);
  assert.equal(diffVerdict(d), "NEW");
  assert.deepEqual(d.added.map(x => x.finding), ["clipped #2: g past #title-car", "clipped #3: g past #title-car"]);
  assert.deepEqual(diffAudits(after, before).removed, d.added);
  assert.equal(diffVerdict(diffAudits(after, audit(group, group, other, group))), "ok");
});

// #14309: the states behind a settings fold, the settings search and the livery editor tabs.
const FOLD_IDS = ["audioset-music", "audioset-sound", "audioset-radio", "audioset-announcer", "audioset-engine", "audioset-tracks",
  "settingsdriving-aids", "settingsdriving-braking", "settingsdisplay-hud", "settingsdisplay-metrics", "settingsdisplay-camfeel",
  "settingsdisplay-cockpit", "advanced-more"];
const LIVERY_IDS = ["quick", "body", "cover", "wings", "fin", "marks", "cockpit", "wheels", "running", "helmet"].map((a) => "garagelivery-" + a);

/** A page that records every call; `answers` picks an evaluate's result by the function's name. */
function recordingPage(answers = {}) {
  const calls = [];
  const note = (kind) => async (what, arg) => {
    calls.push({ kind, what: typeof what === "function" ? what.name || String(what) : what, arg });
    return kind === "evaluate" && what.name in answers ? answers[what.name] : undefined;
  };
  return { calls, click: note("click"), fill: note("fill"), evaluate: note("evaluate"),
    waitForSelector: note("waitForSelector"), waitForFunction: note("waitForFunction"),
    waitForTimeout: async () => { throw new Error("a fixed sleep"); }, locator: () => ({ count: async () => 0 }) };
}

test("each settings fold id opens its page by the player's doors, then isolates and frames its fold (#14309)", async () => {
  const seen = new Set();
  for (const id of FOLD_IDS) {
    const s = SCREENS.find((x) => x.id === id), page = recordingPage({ isolateFold: true });
    await s.open(page);
    const clicks = page.calls.filter((c) => c.kind === "click").map((c) => c.what);
    assert.equal(clicks[0], "#mb-settings", id);
    assert.ok(clicks.length >= 2, `${id} opens a settings page`);
    const [panel, fold] = page.calls.find((c) => c.what === "isolateFold").arg;
    assert.equal(panel, s.view, id);
    seen.add(fold);
    const last = page.calls.at(-1);
    assert.equal(last.what, "foldFramed", `${id} ends on the framed check`);
    assert.deepEqual(last.arg, [panel, fold], id);
    await assert.rejects(s.open(recordingPage({ isolateFold: false })), /is not in/, `${id} throws without its fold`);
  }
  assert.equal(seen.size, FOLD_IDS.length, "one fold per id");
});

test("isolateFold and foldFramed leave one open fold, its first row in the window (#14309)", () => {
  const prev = { document: globalThis.document, innerHeight: globalThis.innerHeight };
  let rowTop = 60;
  const box = (top, height) => () => ({ top: typeof top === "function" ? top() : top, height });
  const fold = (id, open) => {
    const d = { id, open, contains: (x) => x === d };
    const row = { getBoundingClientRect: box(() => rowTop, 44) };
    const body = { children: [row], getAttribute: () => "group", getBoundingClientRect: box(() => rowTop, 300) };
    const summary = { tagName: "SUMMARY", nextElementSibling: body, click: () => { d.open = !d.open; },
      scrollIntoView: () => {}, getBoundingClientRect: box(0, 44) };
    d.children = [summary, body];
    return d;
  };
  const folds = [fold("a", true), fold("b", false), fold("c", true)];
  const panel = { contains: (x) => folds.includes(x), querySelectorAll: () => folds };
  try {
    globalThis.innerHeight = 393;
    globalThis.document = { querySelector: () => panel, getElementById: (id) => folds.find((f) => f.id === id) || null };
    assert.equal(foldFramed(["#p", "b"]), false, "a closed fold is not framed");
    assert.equal(isolateFold(["#p", "b"]), true);
    assert.deepEqual(folds.map((f) => f.open), [false, true, false]);
    assert.equal(foldFramed(["#p", "b"]), true);
    folds[0].open = true;
    assert.equal(foldFramed(["#p", "b"]), false, "a second open fold is not framed");
    folds[0].open = false; rowTop = 390;
    assert.equal(foldFramed(["#p", "b"]), false, "a first row below the window is not framed");
    assert.equal(isolateFold(["#p", "gone"]), false);
  } finally { Object.assign(globalThis, prev); }
});

test("settings-search types into the search box and waits for a result row (#14309)", async () => {
  const page = recordingPage();
  await SCREENS.find((s) => s.id === "settings-search").open(page);
  assert.deepEqual(page.calls.filter((c) => c.kind === "fill").map((c) => [c.what, c.arg]), [["[data-settings-search] input", "brake"]]);
  assert.deepEqual([page.calls.at(-1).kind, page.calls.at(-1).what],
    ["waitForSelector", "[data-settings-search] [data-setting-result]"], "ends on a visible result row");
});

test("each livery area id presses CREATE and its own tab, and waits for its pane (#14309)", async () => {
  for (const id of LIVERY_IDS) {
    const area = id.split("-")[1], page = recordingPage();
    await SCREENS.find((s) => s.id === id).open(page);
    assert.ok(page.calls.some((c) => c.kind === "evaluate" && c.what.includes(".cs-liv-create")), `${id} presses CREATE`);
    assert.ok(page.calls.some((c) => c.kind === "evaluate" && c.arg === "cs-liv-tab-" + area), `${id} presses its tab`);
    const waits = page.calls.filter((c) => c.kind === "waitForSelector").map((c) => c.what);
    assert.deepEqual(waits.slice(-2), [`#cs-liv-tab-${area}[aria-selected="true"]`, `#cs-liv-pane-${area}:not([hidden])`], id);
    assert.deepEqual([page.calls.at(-1).what, page.calls.at(-1).arg], ["liveryAreaFramed", area], `${id} ends on the framed check`);
  }
});

test("garagetune-presets saves and previews one setup, then drops it from the store only (#14313)", async () => {
  const s = getScreen("garagetune-presets"), page = recordingPage({ dropPreset: true });
  await s.open(page);
  assert.equal(page.calls.filter((c) => c.kind === "fill").length, 1, "names the setup");
  const taps = page.calls.filter((c) => c.kind === "click").map((c) => c.what);
  assert.ok(taps.at(-2).includes("SAVE CURRENT SETUP") && taps.at(-1).includes("PREVIEW APPLY"), taps.join(" | "));
  assert.equal(taps.filter((t) => t.includes("APPLY")).length, 1, "a second press would apply the setup");
  assert.deepEqual(page.calls.slice(-2).map((c) => c.what), ["presetFramed", "dropPreset"], "framed first, then removed");
  await assert.rejects(s.open(recordingPage({ dropPreset: false })), /was not removed/);

  const had = { document: globalThis.document, GameStore: globalThis.GameStore, Teams: globalThis.Teams, SetupPresets: globalThis.SetupPresets };
  const saved = { haas: [{ id: "mine" }], audi: [{ id: "ours" }, { id: "kept" }] };
  try {
    globalThis.document = { querySelector: () => ({ querySelector: () => ({ value: "ours" }) }) };
    globalThis.GameStore = { store: {} };
    globalThis.Teams = { LIST: [{ id: "haas" }, { id: "audi" }] };
    globalThis.SetupPresets = { list: (_, t) => saved[t],
      remove: (_, t, id) => { saved[t] = saved[t].filter((r) => r.id !== id); return { ok: true }; } };
    assert.equal(dropPreset("#panel"), true);
    assert.deepEqual(saved, { haas: [{ id: "mine" }], audi: [{ id: "kept" }] }, "only the cell's own setup goes");
    assert.equal(dropPreset("#panel"), false, "a setup no team holds is a failure");
  } finally { Object.assign(globalThis, had); }
});

test("garage-camera, customize-paint and the designer panes open by the player's control (#14313)", async () => {
  const run = async (id, chooser = false) => {
    const page = recordingPage({ isolateFold: true, pressControl: true }), picked = [];
    page.locator = (sel) => ({ count: async () => (chooser ? 1 : 0), isVisible: async () => chooser,
      selectOption: async (v) => { picked.push([sel, v]); } });
    await getScreen(id).open(page);
    return { calls: page.calls, picked, clicks: page.calls.filter((c) => c.kind === "click").map((c) => c.what) };
  };
  const cam = await run("garage-camera");
  assert.equal(cam.calls.find((c) => c.what === "pressControl").arg, "cs-cam");
  assert.equal(cam.calls.at(-1).what, "#cs-cam-panel:not([hidden])");
  const paint = await run("customize-paint");
  assert.deepEqual([paint.calls.at(-1).what, paint.calls.at(-1).arg], ["foldFramed", ["#customize", "cz-paint"]]);
  for (const pane of ["library", "howto"]) {
    const wide = await run("trackdesigner-" + pane), small = await run("trackdesigner-" + pane, true);
    assert.deepEqual(wide.clicks, ["#mb-designer", "#td-tab-" + pane]);
    assert.deepEqual(small.clicks, ["#mb-designer"]);
    assert.deepEqual(small.picked, [["#trackdesigner .td-workspace-picker > select", pane]], "a small screen has only the chooser");
    for (const r of [wide, small]) assert.equal(r.calls.at(-1).what, `#td-pane-${pane}:not([hidden])`);
  }
  assert.deepEqual((await run("trackdesigner")).clicks, ["#mb-designer"], "the base cell keeps its pane");
});

test("photostudio-review renders until the capture is done, and a refused capture is an error (#14313)", async () => {
  const run = async (said, pressed = true) => {
    const page = recordingPage({ pressControl: pressed }), log = [];
    const { evaluate, waitForFunction } = page;
    page.evaluate = async (fn, arg) => {
      const src = String(fn);
      if (src.includes("headless(false)")) log.push("render");
      else if (src.includes("headless(h)")) log.push("restore");
      else if (src.includes("#ps-shots button")) log.push("shot");
      else if (fn.name === "pressControl") log.push(arg);
      if (src.includes("ps-message")) return said;
      return evaluate(fn, arg);
    };
    page.waitForFunction = async (fn, ...a) => { if (String(fn).includes(".busy")) log.push("captured"); return waitForFunction(fn, ...a); };
    await getScreen("photostudio-review").open(page);
    return log;
  };
  assert.deepEqual(await run(""), ["render", "shot", "ps-capture", "captured", "restore"]);
  await assert.rejects(run("Capture failed: x."), /photo review: Capture failed: x\./);
  await assert.rejects(run("", false), /#ps-capture could not be pressed/);
});

test("photostudio-frame puts the menu photo and Home scene back when its dialog closes (#14313)", async () => {
  const page = recordingPage({ pressControl: true });
  await getScreen("photostudio-frame").open(page);
  const at = (what) => page.calls.findIndex((c) => (what[0] === "#" ? c.arg === what.slice(1) : c.what === what));
  assert.ok(at("keepMenuPhoto") >= 0 && at("keepMenuPhoto") < at("#ps-background"), "noted before the photo is stored");
  assert.ok(at("#ps-background") < at("#ps-adjust-background") && at("#ps-adjust-background") < at("restoreMenuPhotoOnClose"));

  const had = { window: globalThis.window, document: globalThis.document, PhotoStudio: globalThis.PhotoStudio, AppearanceStudio: globalThis.AppearanceStudio };
  const bg = { landscape: "his photo", portrait: "" }, frames = { landscape: { zoom: 2 }, portrait: { zoom: 1 } };
  let scene = { mode: "garage", motion: "still" }, writes = 0;
  const dlg = new EventTarget();
  try {
    globalThis.window = {};
    globalThis.document = { getElementById: () => dlg };
    globalThis.PhotoStudio = { background: (s) => bg[s], frame: (s) => frames[s],
      setBackground: (v, s) => { writes++; bg[s] = v; frames[s] = { zoom: 1 }; }, setFrame: (f, s) => { frames[s] = f; } };
    globalThis.AppearanceStudio = { scene: () => scene, setScene: (mode, motion) => { scene = { mode, motion }; } };
    keepMenuPhoto();
    PhotoStudio.setBackground("the shot", "landscape"); scene = { mode: "photo", motion: "still" };
    restoreMenuPhotoOnClose();
    assert.equal(bg.landscape, "the shot", "nothing moves while the dialog is up");
    dlg.dispatchEvent(new Event("close"));
    assert.deepEqual([bg, frames.landscape, scene], [{ landscape: "his photo", portrait: "" }, { zoom: 2 }, { mode: "garage", motion: "still" }]);
    assert.equal(writes, 2, "the untouched slot is not written");
  } finally { Object.assign(globalThis, had); }
});

// #13736 V2 H2 H3 T1 T5, #15708 A7: the screens the archive never showed.
/** Run `fn` with these globals, then put back the ones that were there. */
async function withGlobals(set, fn) {
  const had = Object.keys(set).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const [k, value] of Object.entries(set)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  try { return await fn(); } finally {
    for (const [k, was] of had) { if (was) Object.defineProperty(globalThis, k, was); else delete globalThis[k]; }
  }
}

test("paddock opens by its own title button and waits for the sheet (#15708 A7)", async () => {
  const page = recordingPage();
  await getScreen("paddock").open(page);
  assert.deepEqual(page.calls.map((c) => c.what), ["#mb-paddock", "#paddock-sheet[open]"]);
});

test("vsfriend-room hosts on a loopback peer, and the lobby drops the peer when it closes (#13736 V2)", async () => {
  const page = recordingPage({ fakeRival: true });
  await getScreen("vsfriend-room").open(page);
  assert.deepEqual(page.calls.map((c) => c.what).filter((w) => ["#mb-vs", "fakeRival", "#vs-host"].includes(w)), ["#mb-vs", "fakeRival", "#vs-host"]);
  assert.equal(page.calls.at(-1).kind, "waitForFunction", "ends on the paired roster");
  const refused = recordingPage({ fakeRival: false });
  await assert.rejects(getScreen("vsfriend-room").open(refused), /no loopback peer/);
  assert.ok(!refused.calls.some((c) => c.what === "#vs-host"), "no real room is asked for");

  const lobby = { hidden: false }, fakes = [];
  let changed = null, watching = true;
  await withGlobals({
    window: { __apex: { lobbyFake: (on) => { fakes.push(on); return true; } } },
    document: { getElementById: () => lobby },
    MutationObserver: class { constructor(fn) { changed = fn; } observe() {} disconnect() { watching = false; } },
  }, () => {
    assert.equal(fakeRival(), true);
    changed();
    assert.deepEqual(fakes, [true], "still up while the lobby is");
    lobby.hidden = true;
    changed();
    assert.deepEqual([fakes, watching], [[true, false], false]);
  });
});

test("the made-up laps outrank the hub's kept session, and feed and clock go back (#13736 H2)", async () => {
  const real = async () => "live", api = { latestSession: real, carData: real, untouched: real }, now = Date.now, popup = new EventTarget();
  await withGlobals({ window: {}, F1API: api, document: { querySelector: () => popup } }, async () => {
    try {
      fakeLaps();
      assert.ok(Date.now() - now() > 120000, "a session the hub kept is stale");
      const session = await api.latestSession();
      assert.ok(now() - Date.now() > 120000, "and the made-up one is stale once the clock is back");
      const [driver] = await api.sessionDrivers(session.sessionKey);
      const lap = await api.fastestLap(session.sessionKey, driver.num), car = await api.carData(session.sessionKey, driver.num);
      assert.ok(Math.abs(lap.s1 + lap.s2 + lap.s3 - lap.lapDuration) < 1e-6);
      assert.ok(Math.abs(car.at(-1).t - lap.lapDuration) < 0.2, "the trace runs the whole lap");
      fakeLaps();   // a second call keeps the first one's originals
      realLaps();
      assert.deepEqual([Date.now === now, api.latestSession === real, api.carData === real, api.untouched === real, window.__mmF1], [true, true, true, true, undefined]);
      fakeLaps();
      Date.now = window.__mmF1.now;
      realLapsOnClose("popup");
      assert.notEqual(api.carData, real, "the open lap view keeps its laps");
      popup.dispatchEvent(new Event("close"));
      assert.deepEqual([api.carData === real, window.__mmF1], [true, undefined]);
    } finally { Date.now = now; }
  });
  await withGlobals({ window: {} }, () => { fakeLaps(); assert.equal(window.__mmF1, undefined, "nothing before the hub's scripts are in"); });
});

test("telemetry-lap refuses another session's picture and puts the feed back; telemetry-replay goes by Track Replay (#13736 H2 H3)", async () => {
  const pageWith = (sub, answers) => Object.assign(recordingPage(answers), { textContent: async () => sub });
  const names = (page) => page.calls.map((c) => c.what);
  const lap = pageWith("Race · Singapore");
  await getScreen("telemetry-lap").open(lap);
  assert.equal(names(lap).at(-1), "realLapsOnClose");
  assert.ok(!names(lap).includes("realLaps"));
  const other = pageWith("Race · Yas Marina Circuit");
  await assert.rejects(getScreen("telemetry-lap").open(other), /kept another session/);
  assert.equal(names(other).at(-1), "realLaps");

  const replay = pageWith("Race · Singapore", { pressPainted: true });
  await getScreen("telemetry-replay").open(replay);
  assert.deepEqual(replay.calls.filter((c) => c.what === "pressPainted").map((c) => c.arg[1]), ["Track Replay", "EXPAND"]);
  await assert.rejects(getScreen("telemetry-replay").open(pageWith("Race · Singapore", { pressPainted: false })), /has no Track Replay/);

  const pressed = [], button = (textContent, shown) => ({ textContent, checkVisibility: () => shown, click: () => pressed.push(textContent) });
  await withGlobals({ document: { querySelectorAll: () => [button("Track Replay", true), button("EXPAND", false)] } }, () => {
    assert.deepEqual([pressPainted(["x", "Track Replay"]), pressPainted(["x", "EXPAND"]), pressPainted(["x", "none"])], [true, false, false]);
  });
  assert.deepEqual(pressed, ["Track Replay"], "a hidden EXPAND is not pressed");
});

test("standings-title scores two rounds and leaves the season and its save as they were (#13736 T1)", async () => {
  const page = recordingPage({ scoreSeason: true });
  await getScreen("standings-title").open(page);
  assert.deepEqual(page.calls.slice(-3).map((c) => c.what), ["#mb-standings", "#standings:not([hidden]) .res-row", "undoSeason"], "undone after the table is painted");
  const failed = recordingPage({ scoreSeason: false });
  await assert.rejects(getScreen("standings-title").open(failed), /not scored/);
  assert.equal(failed.calls.at(-1).what, "undoSeason", "undone on failure too");

  for (const [saved, round] of [[false, 0], [true, 0], [true, 5]]) {
    const season = { round, points: {} }, before = structuredClone(season);
    let live = null, store = saved ? structuredClone(season) : null, awards = 0;
    const load = () => season, text = { nodeValue: "SEASON " }, table = { hidden: true }, label = { now: "Season" };
    const door = { querySelector: () => ({ firstChild: text }), getAttribute: () => label.now, setAttribute: (k, v) => { label.now = v; },
      click: () => { live = cal.load(); text.nodeValue = label.now = "SEASON R3"; table.hidden = false; } };
    const cal = { load, hasProgress: (s) => s.round > 0, clear: () => { store = null; },
      save: (s) => { store = structuredClone(s); return { ok: true }; },
      award: (s, seats) => { awards++; s.round++; s.points[seats[0].driverId] = 25; } };
    await withGlobals({
      window: {}, SeasonCal: cal,
      document: { getElementById: (id) => (id === "mb-season" ? door : table) },
      GameStore: { store: { get: () => store }, seasonDriverId: (team, seat) => team + seat },
      Teams: { LIST: ["a", "b", "c"].map((id) => ({ id, drivers: [{ code: id + "0" }].concat(id === "b" ? [] : [{ code: id + "1" }]) })) },
    }, () => {
      assert.equal(scoreSeason(), true);
      assert.equal(cal.load, load, "the loader is put back");
      assert.deepEqual([awards, live.round], round ? [0, round] : [2, 2], "a season under way is shown as it is");
      undoSeason();
      assert.equal(live, season, "the game's own object, not a copy");
      assert.deepEqual([season, store], [before, saved ? before : null]);
      assert.deepEqual([text.nodeValue, label.now, table.hidden], ["SEASON ", "Season", true], "Home's doors read as before");
      undoSeason();   // nothing left to undo
    });
  }
});

test("save-warning refuses one write, then storage works again (#13736 T5)", async () => {
  await getScreen("save-warning").open(recordingPage({ refuseSave: true }));
  await assert.rejects(getScreen("save-warning").open(recordingPage({ refuseSave: false })), /banner did not show/);
  class Storage { setItem() { return "set"; } removeItem() { return "removed"; } }
  const { setItem, removeItem } = Storage.prototype, banner = { hidden: true }, disk = new Storage();
  await withGlobals({
    Storage, document: { getElementById: () => banner },
    GameStore: { store: { write() { assert.throws(() => disk.removeItem("x")); try { disk.setItem("x", "1"); } catch (e) { banner.hidden = e.name !== "QuotaExceededError"; } } } },
  }, () => assert.equal(refuseSave(), true));
  assert.deepEqual([Storage.prototype.setItem, Storage.prototype.removeItem], [setItem, removeItem]);
});

// #13770: the UI archive profile. The id map covers every SCREENS id, one-to-one; the matrix is screens × 2 × 3.
test("ARCHIVE_NAMES maps every SCREENS id to a unique kebab archive name", async () => {
  const { ARCHIVE_NAMES, ARCHIVE_UNMAPPED, archiveName } = await import("../../tools/ui/menu-capture.mjs");
  const ids = SCREENS.map((s) => s.id);
  assert.deepEqual(Object.keys(ARCHIVE_NAMES).sort(), [...ids].sort(), "a new SCREENS id needs an archive name");
  const names = Object.values(ARCHIVE_NAMES);
  assert.equal(new Set(names).size, names.length, "archive names are unique");
  for (const n of names) assert.ok(n === n.toLowerCase() && n.split("-").every((w) => w && /^[a-z0-9]+$/.test(w)), n);
  assert.equal(archiveName("cameratuner"), "camera-tuner");
  assert.equal(archiveName("settingsa11y"), "settings-a11y");
  assert.equal(archiveName("datatelemetry"), "datahub-telemetry");
  assert.deepEqual([...ARCHIVE_UNMAPPED], ["pause-quit-confirm"]);
  assert.deepEqual(ARCHIVE_UNMAPPED.filter((n) => names.indexOf(n) >= 0), [], "an unmapped name is not in the map");
  assert.throws(() => archiveName("nope"), (e) => e.message.startsWith('no archive name for screen "nope"'));
});

test("archivePlan is every screen x {default, bryce} x {portrait, landscape, desktop}", async () => {
  const { archivePlan, archiveViewports, archiveCell, ARCHIVE_VIEWPORTS } = await import("../../tools/ui/menu-capture.mjs");
  const rows = archivePlan();
  assert.equal(rows.length, SCREENS.length * 6);
  assert.deepEqual(Object.keys(ARCHIVE_VIEWPORTS), ["default", "bryce"]);
  for (const forms of Object.values(ARCHIVE_VIEWPORTS)) assert.deepEqual(Object.keys(forms), ["portrait", "landscape", "desktop"]);
  assert.equal(new Set(rows.map((r) => `${r.screen}|${r.viewport}`)).size, rows.length, "no duplicate cell");
  const vps = archiveViewports().map(([n]) => n).sort();
  assert.deepEqual(vps, Object.values(ARCHIVE_VIEWPORTS).flatMap(Object.values).sort(), "every archive viewport exists");
  const bryce = archiveViewports().filter(([n]) => n.startsWith("bryce-"));
  assert.ok(bryce.length === 2 && bryce.every((v) => v[4]?.bryce), "bryce phone cells boot on his settings export");
  assert.deepEqual(archiveCell({ screen: "cameratuner", viewport: "bryce-standalone@70" }),
    { archive: "camera-tuner", profile: "bryce", form: "landscape" });
  assert.deepEqual(archiveCell({ screen: "title", viewport: "desktop-1280x800" }), { archive: "title", profile: null, form: null });
});

test("layout-audit --gallery --archive --dry-run prints the full matrix with no browser", () => {
  const r = spawnSync(process.execPath, ["tools/ui/layout-audit.mjs", "--gallery", "--archive", "--dry-run"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split("\n").map((l) => l.trim().split(/\s+/));
  assert.equal(lines.filter((l) => l.length === 5).length, SCREENS.length * 6, "one plan line per cell");
  assert.ok(lines.some((l) => l.join(" ") === "camera-tuner cameratuner bryce desktop desktop-macbook-pro-16-m4"));
  const bad = spawnSync(process.execPath, ["tools/ui/layout-audit.mjs", "--archive", "--dry-run"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.equal(bad.stderr.trim(), "--archive needs --gallery (and no --screen=)");
});

/* #13909: re-capture only what changed. */
const {
  cellPlan, cellHash, isCanvasScreen, readPriorCells, writeMenuCapture, pageFingerprint,
} = await import("../../tools/ui/menu-capture.mjs");
const { collectDomInfo } = await import("../../tools/ui/css-play.mjs");

const STUB_VP = ["stub-vp", { viewport: { width: 10, height: 20 }, deviceScaleFactor: 1 }, "stub"];
function recordCell(dir, screenId, vpName = STUB_VP[0]) {
  const p = cellPaths(dir, screenId, vpName);
  fs.mkdirSync(path.dirname(p.png), { recursive: true });
  fs.mkdirSync(path.dirname(p.dom), { recursive: true });
  const header = Buffer.alloc(24);
  header.writeUInt32BE(0x89504e47);
  header.writeUInt32BE(STUB_VP[1].viewport.width, 16);
  header.writeUInt32BE(STUB_VP[1].viewport.height, 20);
  fs.writeFileSync(p.png, header);
  fs.writeFileSync(p.dom, "{}");
}
function stubDeps(log) {
  return {
    startStaticServer: async () => { log.push("server"); return { url: "http://127.0.0.1:1/", close: async () => {} }; },
    launchChromium: async () => {
      log.push("launch");
      return { newContext: async () => { log.push("newContext"); throw new Error("stop: context opened"); }, close: async () => {} };
    },
    shutdown: async () => {},
  };
}

test("a fully recorded viewport opens no context on a files resume (#13909 m2)", async (t) => {
  const dir = mkTmpDir("menu-capture-prefilter-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const screens = [getScreen("title"), getScreen("settings")];
  for (const s of screens) recordCell(dir, s.id);
  const log = [];
  const r = await runMenuGallery({ outDir: dir, screens, viewports: [STUB_VP], resume: "files", deps: stubDeps(log), onCell: () => {} });
  assert.deepEqual(log, [], "no server, no Chromium, no newContext");
  assert.equal(r.rows.length, 2);
  assert.ok(r.rows.every((row) => row.resumed && !row.skipped));
  // Control: one cell missing → the viewport is queued and opens a context.
  fs.rmSync(cellPaths(dir, "settings", STUB_VP[0]).png);
  const log2 = [];
  await assert.rejects(runMenuGallery({ outDir: dir, screens, viewports: [STUB_VP], resume: "files", deps: stubDeps(log2), onCell: () => {} }),
    /context opened/);
  assert.deepEqual(log2, ["server", "launch", "newContext"]);
});

test("cellPlan: force shoots, files resumes, content checks only a hashed non-canvas cell (#13909 m3)", () => {
  const prior = { hash: "abc" };
  assert.equal(cellPlan({ force: true, recorded: true, prior }), "shoot");
  assert.equal(cellPlan({ resume: "files", recorded: true }), "resume");
  assert.equal(cellPlan({ recorded: true, prior }), "check");
  assert.equal(cellPlan({ recorded: true, prior: { hash: null } }), "shoot", "a legacy manifest cell has no hash");
  assert.equal(cellPlan({ recorded: false, prior }), "shoot");
  assert.equal(cellPlan({ recorded: true, prior, canvas: true }), "shoot");
  assert.equal(isCanvasScreen(getScreen("select")), true);
  assert.equal(isCanvasScreen(getScreen("settings")), false);
});

function stubShotPage(dom, fp) {
  const page = { shots: 0 };
  page.evaluate = async (fn) => (fn === collectDomInfo ? structuredClone(dom) : fn === pageFingerprint ? structuredClone(fp) : null);
  page.screenshot = async ({ path: p }) => { page.shots++; fs.writeFileSync(p, "png"); };
  return page;
}

test("same DOM reuses the shot; changed text or stylesheet ?v= re-shoots (#13909 m3)", async (t) => {
  const dir = mkTmpDir("menu-capture-hash-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const screen = getScreen("settings");
  const dom = { root: { box: { x: 0, y: 0, w: 10, h: 20 } } };
  const fp = { text: "SETTINGS", html: "", body: "", hrefs: ["css/career.css?v=aaa"], paint: ["none"] };
  const first = await writeMenuCapture(stubShotPage(dom, fp), screen, dir, STUB_VP[0]);
  assert.equal(first.reused, false);
  assert.equal(first.hash, cellHash(dom, fp));
  const same = stubShotPage(dom, fp);
  const again = await writeMenuCapture(same, screen, dir, STUB_VP[0], null, { reuseHash: first.hash });
  assert.deepEqual([again.reused, same.shots], [true, 0], "unchanged screen: no screenshot");
  for (const changed of [{ ...fp, text: "SETTINGS!" }, { ...fp, hrefs: ["css/career.css?v=bbb"] }, { ...fp, paint: ["url(x.png)"] }]) {
    const p = stubShotPage(dom, changed);
    const r = await writeMenuCapture(p, screen, dir, STUB_VP[0], null, { reuseHash: first.hash });
    assert.deepEqual([r.reused, p.shots], [false, 1]);
  }
  const canvas = stubShotPage(dom, fp);
  await writeMenuCapture(canvas, getScreen("select"), dir, STUB_VP[0], null, { reuseHash: first.hash });
  assert.equal(canvas.shots, 1, "a canvas screen always re-shoots");
});

test("the manifest records each cell's hash and build, and the next run reads them back (#13909 m3)", (t) => {
  const dir = mkTmpDir("menu-capture-prior-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ build: 7, lang: null, cells: [
    { screen: "settings", viewport: "stub-vp", shot: "shots/x.png", hash: "h1", shotBuild: 5 },
    { screen: "title", viewport: "stub-vp", shot: "shots/y.png" },
    { screen: "pause", viewport: "stub-vp", shot: null, skipped: "boom" },
  ] }));
  const prior = readPriorCells(dir);
  assert.deepEqual(prior.get(cellFileBase("settings", "stub-vp")), { hash: "h1", shotBuild: 5 });
  assert.deepEqual(prior.get(cellFileBase("title", "stub-vp")), { hash: null, shotBuild: 7 });
  assert.equal(prior.has(cellFileBase("pause", "stub-vp")), false);
  assert.equal(readPriorCells(path.join(dir, "none")).size, 0);
});

test("the data-hub openers wait on the hub's done signal, never a sleep (#13909 m1)", async () => {
  const ids = ["datahub", "datatelemetry", "dataschedule", "datastandings", "dataresults", "datalive", "dataexport"];
  for (const id of ids) {
    const calls = [];
    const page = {
      click: async (sel) => { calls.push("click " + sel); },
      waitForSelector: async () => true,
      waitForTimeout: async (ms) => { calls.push("sleep " + ms); },
      evaluate: async () => null,
      waitForFunction: async (fn, arg) => { calls.push(["signal", arg]); return true; },
    };
    await getScreen(id).open(page);
    assert.deepEqual(calls.filter((c) => typeof c === "string" && c.startsWith("sleep")), [], id);
    const tab = id === "datahub" ? null : id.slice(4);
    assert.deepEqual(calls.at(-1), ["signal", tab], id + " ends on the hub's settled-panel signal for its own tab");
  }
});

test("the survey HUD cells load the page again only when an earlier session left something (#15842)", async () => {
  const had = Object.fromEntries(["window", "document", "getComputedStyle"].map((k) => [k, globalThis[k]]));
  try {
    const clean = { state: "menu", flow: "gp", session: "race" };
    for (const [info, car, left] of [[clean, null, false], [clean, {}, true], [{ ...clean, session: "tt" }, null, true],
      [{ ...clean, flow: "career" }, null, true], [{ ...clean, state: "results" }, null, true]]) {
      globalThis.window = { __apex: { info: () => info, carAt: () => car } };
      assert.equal(sessionLeft(), left, JSON.stringify([info, car]));
    }
    for (const id of ["hud", "hudpause"]) {
      for (const left of [false, true]) {
        // One boot's page: the reload swaps it for a fresh one, and what the harness set must be back on it.
        const boot = (over) => {
          const els = Object.fromEntries(["game", "game-soft", "ios-install"].map((i) => [i, { style: {}, hidden: false }]));
          return { els, headless: false, root: { style: { cssText: "" } }, ...over };
        };
        let page = boot({ headless: true, root: { style: { cssText: "--sal: 59px" } } }), reloads = 0;
        page.els.game.style.visibility = "hidden";
        const use = () => {
          globalThis.document = { documentElement: page.root, getElementById: (i) => page.els[i] || null };
          globalThis.window = { __mmGrid: reloads ? undefined : "tier", __apex: { info: () => clean, carAt: () => (left && !reloads ? {} : null),
            headless: (v) => { page.headless = v; } } };
        };
        globalThis.getComputedStyle = (el) => ({ visibility: el.style.visibility || "visible" });
        use();
        const order = [];
        const p = {
          evaluate: async (fn, arg) => { if (String(fn).includes("SurveyHud.apply")) { order.push("apply"); return undefined; } return fn(arg); },
          reload: async () => { reloads++; order.push("reload"); page = boot(); use(); },
          waitForFunction: async () => true, waitForSelector: async () => true,
        };
        await getScreen(id).open(p);
        assert.deepEqual(order, left ? ["reload", "apply"] : ["apply"], id);
        assert.equal(page.headless, true, "the 3D stays off");
        assert.equal(page.root.style.cssText, "--sal: 59px", "the insets stay");
        assert.deepEqual([page.els.game.style.visibility, page.els["game-soft"].style.visibility], ["hidden", undefined]);
        assert.equal(globalThis.window.__mmGrid, "tier");
        if (left) assert.equal(page.els["ios-install"].hidden, true);
        assert.equal(await dropSession(p), false, "a second survey cell finds nothing left");
      }
    }
  } finally { Object.assign(globalThis, had); }
});

test("standings and resultsseason race a named career's own round 1, and fail when it is not scored (#15842)", async () => {
  const had = Object.fromEntries(["window", "document", "sessionStorage"].map((k) => [k, globalThis[k]]));
  try {
    for (const id of ["standings", "resultsseason"]) {
      for (const [started, scored] of [[true, true], [true, false], [false, false]]) {
        const did = [], state = { team: "haas", round: 0 };
        globalThis.sessionStorage = { getItem: () => null };
        globalThis.document = { getElementById: (i) => (i === "pm-standings" ? { click: () => did.push(i) } : null) };
        globalThis.window = { __apex: {
          career: (o) => did.push("career:" + o.slot), careerState: () => (started ? state : null),
          info: () => ({ state: "race", lapsTarget: 5 }), race: () => did.push("race"),
          go() {}, setLap: (n) => did.push("lap" + n), finishRace: () => { did.push("finish"); if (scored) state.round = 1; },
        } };
        const p = {
          evaluate: async (fn, arg) => fn(arg), click: async (sel) => { did.push(sel); },
          waitForSelector: async () => true, waitForFunction: async () => true, waitForTimeout: async () => {},
        };
        const run = getScreen(id).open(p);
        if (!started) { await assert.rejects(run, /did not start at round 1/); assert.deepEqual(did, ["career:2"]); continue; }
        if (!scored) await assert.rejects(run, /round 1 was not scored/); else await run;
        assert.deepEqual(did, ["career:2", "#cr-go", "#rs-go", "#q-sim", "#q-go", "lap5", "finish",
          ...(id === "standings" && scored ? ["pm-standings"] : [])]);
      }
    }
  } finally { Object.assign(globalThis, had); }
});
