/* PhotoStudio: camera borrowing, readback ordering, bounded composition,
 * cancellation and local persistence failure, without renderer hardware.
 * Also PHOTO LIGHTING: TUNE_DEFS isolation via the ltStore dep game.js passes (no latching setLightTune). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { cssRules } from "../helpers/css-rules.mjs";
import { readCssSource } from "../helpers/css-source.mjs";
import { seedNativeDownload } from "../helpers/seed-native-download.mjs";
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
const source = fs.readFileSync(new URL("../../js/ui/photo-studio.js", import.meta.url), "utf8").replace(/^const PhotoStudio/m, "var PhotoStudio");
const bodySource = fs.readFileSync(new URL("../../js/ui/photo-studio-ui.js", import.meta.url), "utf8").replace(/^const PhotoStudioBody/m, "var PhotoStudioBody");
// PhotoLibrary (#7923 m6) evaluates first: the body destructures it at eval.
const librarySource = fs.readFileSync(new URL("../../js/ui/photo-library.js", import.meta.url), "utf8").replace(/^const PhotoLibrary/m, "var PhotoLibrary");
// The light-store deps game.js passes to PhotoStudio.create, read from its one call site.
const GAME_JS = gameSource();
const GAME_CALL = GAME_JS.slice(GAME_JS.indexOf("PhotoStudio.create(G, {"), GAME_JS.indexOf("function openExperiencePhoto("));
const GAME_DEPS = new Set(["ltStore", "ltSet", "ltApply"].filter((k) => new RegExp("[{,]\\s*" + k + "\\s*[,:}]").test(GAME_CALL)));
function boot(options = {}) {
  const dom = makeDom(), order = [], downloads = [], canvasOps = [], storage = new Map(options.storage || []);
  const create = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = create(tag);
    if (tag === "canvas") {
      el.getContext = () => ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (image) => { el.pixel = image.data[0]; canvasOps.push(["pixels", el.pixel]); },
        getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(el.pixel) }),
        drawImage: (src, ...args) => { el.pixel = src.pixel; canvasOps.push(["draw", ...args]); },
        fillRect: (...args) => canvasOps.push(["caption", ...args]), fillText: () => {},
      });
      el.toDataURL = options.thumbnail || (() => "data:image/jpeg;base64,ZmFrZQ==");
      el.toBlob = (cb) => options.encode ? options.encode(cb) : cb(options.nullBlob ? null : new Blob(["photo"], { type: "image/png" }));
    }
    if (tag === "a") el.click = () => downloads.push(el.download);
    return el;
  };
  let closed = 0, restored = null, overlays = true, current = options.priorCamera || { open: false };
  const ltProfiles = { value: options.profiles || {} };
  const LT = options.LT || { exposureMul: 1, contrast: 1, sunElev: 12 };
  const photoState = { mode: !!options.priorPhoto, cam: { pos: [1, 2, 3], yaw: 1, pitch: 0.3, fov: 60 } };
  const G = { $: dom.byId, canvas: dom.byId("game"), track: { total: 1000, def: { id: "monza", name: "Monza" } },   // as built: the name and id live on def
    player: options.player || null, raceTimeOfDay: "day", raceWeather: "dry", weatherArc: options.arc || null,
    setTimeOfDay(v) { if (v !== undefined) G.raceTimeOfDay = v; return G.raceTimeOfDay; },
    weather(v) { if (v !== undefined) { G.weatherArc = null; G.raceWeather = v; } return G.raceWeather; },
    get _ltStore() { return ltProfiles.value; }, set _ltStore(v) { ltProfiles.value = v; },
    gfx: { capturePixels: () => { order.push("read"); return options.readback || Promise.resolve({ width: 160, height: 90, data: new Uint8ClampedArray(160 * 90 * 4).fill(123) }); } } };
  const entryLenses = [];
  const freeCam = {
    state: () => current,
    setOverlaysVisible: (on) => { overlays = on; },
    enterFrom: (opts) => { entryLenses.push(opts.initialFov); order.push("enter"); photoState.mode = true; return true; },
    panel: () => dom.byId("freecam-inner"),
    close: (_pause, keep) => { closed++; order.push("close"); if (!keep) photoState.mode = false; },
    cmd: (v) => { current = v; restored = v; },
  };
  const garage = { prepareCapture: options.prepareCapture, snapshot: () => ({ az: 1, spin: options.garageSpin ?? true }), shot: (v) => order.push("shot:" + v), restore: (v) => { restored = v; order.push("restore"); },
    looks: options.looks, looked: options.looked, currentFov: () => 36 };
  const scene = { value: options.homeScene || "photo" };
  const ltWrites = [], latchWrites = [];
  const windowEvents = new Map();
  const ctx = vm.createContext({ document: dom.document, window: { dispatchEvent: () => {}, matchMedia: options.matchMedia,
    addEventListener: (type, fn) => windowEvents.set(type, fn),
    removeEventListener: (type, fn) => { if (windowEvents.get(type) === fn) windowEvents.delete(type); } },
    localStorage: options.localStorage || { get length() { return storage.size; }, key: i => [...storage.keys()][i], getItem: (k) => storage.get(k), setItem: (k, v) => { if (options.storageFull) throw new Error("Quota"); storage.set(k, v); }, removeItem: (k) => storage.delete(k) },
    CustomEvent: class {}, URL: { createObjectURL: () => "blob:photo", revokeObjectURL: () => {} },
    Log: { info: () => {}, warn: () => {} }, Tracks: { sample: (_t, s, out) => {
      out.p = [s, 2, 0]; out.t = [1, 0, 0]; out.r = [0, .6, .8]; // the right vector after banking
    } }, setTimeout: options.setTimeout || (() => 0), clearTimeout: () => {}, queueMicrotask, requestAnimationFrame: options.requestAnimationFrame || ((fn) => fn()), Blob, Uint8ClampedArray, indexedDB: options.indexedDB,
    AppearanceStudio: { setScene(mode) { scene.value = mode; return { durable: true }; } },
    VisorOptics: options.visorOptics, NativeDownload: options.nativeDownload, GLX: { isMobile: !!options.mobile },
    LightTune: options.noLightTune ? undefined : {
      LT,
      TUNE_DEFS: options.tuneDefs || [
        { id: "exposureMul", group: "IMAGE & COLOUR", label: "Exposure", min: 0.2, max: 3, step: 0.05 },
        { id: "contrast", group: "IMAGE & COLOUR", label: "Contrast", min: 0.5, max: 2, step: 0.05 },
        { id: "sunElev", group: "SUN & MOON", label: "Sun elevation", min: -20, max: 90, step: 1 },
      ],
    },

    DrivingLine: { shown: () => true, setPhoto: () => {} }, LazyBundles: { live: () => ({ ensureRouteCss: (id) => options.onRouteCss?.(id) }) },
    GameStore: { store: { get: (k, d) => (k === "homeScene" ? scene.value : d), set: (k, v) => { if (k === "homeScene") scene.value = v; },
      // js/core/store.js rawSet/rawDel: false (never a throw) when the write fails.
      rawSet: (k, v) => { options.onRawSet?.(k); try { ctx.localStorage.setItem(k, v); return true; } catch (_) { return false; } },
      rawDel: (k) => { try { ctx.localStorage.removeItem(k); return true; } catch (_) { return false; } } } },
    createImageBitmap: options.bitmap || (async () => ({ width: 1024, height: 768, close: () => {} })) });
  vm.runInContext(fs.readFileSync(new URL("../../js/ui/setting-row.js", import.meta.url), "utf8"), ctx);
  ctx.SettingRow = ctx.window.SettingRow;
  if (options.withModalFocus) {
    dom.document.readyState = "loading";
    loadDom(ctx);
    vm.runInContext(fs.readFileSync(new URL("../../js/ui/modal.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/ui/modal.js") });
    ctx.TopModal = ctx.window.TopModal;
  }
  // Dom.rovingStep / Dom.paintPressed: js/ui/dom.js is eager and loads before the studio body.
  loadDom(ctx);   // idempotent; withModalFocus already loaded it
  seedNativeDownload(ctx);
  vm.runInContext(librarySource, ctx, { filename: absSrc("js/ui/photo-library.js") });
  if (options.library) ctx.PhotoLibrary = Object.freeze({ ...ctx.PhotoLibrary, library: options.library });   // a fake store (#12508)
  vm.runInContext(bodySource, ctx, { filename: absSrc("js/ui/photo-studio-ui.js") }); vm.runInContext(source, ctx, { filename: absSrc("js/ui/photo-studio.js") });
  // Exercise the production resolver and side effects, including reapplication after a change.
  ctx.Log.enabled = () => false;
  for (const d of ctx.LightTune.TUNE_DEFS) d.def ??= LT[d.id];
  Object.assign(G, {
    clamp: (v, min, max) => Math.min(max, Math.max(min, v)),
    store: { get: () => null, set: () => assert.fail("photo tried to persist") },
    applyRaceSettings: () => ltStore.apply(true),
    wxArc: {
      isWetRoad: () => false,
      swapLive(saved) {
        const was = { w: G.raceWeather, arc: G.weatherArc, grooveEnd: G.grooveEnd };
        G.weatherArc = saved?.arc ?? null; G.grooveEnd = saved?.grooveEnd ?? null;
        return was;
      },
      setWeatherLive(w) { G.raceWeather = w; G.applyRaceSettings(); },
    },
  });
  const ltStore = vm.runInContext(fs.readFileSync(new URL("../../js/lighting/profiles.js", import.meta.url), "utf8") + "\nLightStore;", ctx, { filename: absSrc("js/lighting/profiles.js") }).create(G);
  ltStore.profiles = ltProfiles.value;
  const setPhoto = ltStore.setPhoto;
  ltStore.setPhoto = (id, v) => { ltWrites.push([id, v]); return setPhoto(id, v); };
  // game.js's setLightTune: the same store write, plus the renderer-recovery latch clears
  // (light-tune-edit.js). Photo Studio must never reach it (#5040).
  G.setLightTune = (id, v) => { latchWrites.push([id, v]); storage.delete("apex26.perChunkOff"); storage.delete("apex26.envProbeOff"); return ltStore.set(id, v); };
  // The light-store deps exactly as game.js hands them over, so this boot cannot pass while production differs.
  const PS = ctx.PhotoStudio, api = PS.create(G, { photoState, freeCam, garage, raceFov: options.raceFov, renderFrame: () => { order.push("draw"); options.renderSample?.(ctx.PhotoStudioBody.sampling); },
    ltStore: GAME_DEPS.has("ltStore") ? ltStore : undefined, ltSet: GAME_DEPS.has("ltSet") ? ltStore.set : undefined,
    borrowCar: options.borrowCar ? () => options.borrowCar(G) : undefined });
  return { ctx, api, PS, win: ctx.window, Body: ctx.PhotoStudioBody, dom, order, downloads, canvasOps, G, photoState, storage, scene, LT, ltProfiles, ltWrites, latchWrites, windowEvents,
    closed: () => closed, restored: () => restored, overlays: () => overlays, entryLenses };
}

test("Photo Studio borrows a fresh race projection once and falls back after resize", async () => {
  const { createGame, settle } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "bahrain" });
  try {
    const { apex, G, sandbox } = g;
    await G.startRace();
    assert.ok((await g.stepUntil(() => apex.info().state === "count", { maxSteps: 100 })).ok);
    apex.camera("chase");
    apex.snapCam();
    apex.headless(false);
    let now = sandbox.performance.now();
    const frame = () => g.pumpFrame(now += 1000 / 60);
    const open = async () => {
      G.$("pausebtn").onclick();
      G.$("pm-photo").click();
      await settle(() => !G.$("photo-studio").hidden, 1000);
      assert.equal(G.$("photo-studio").hidden, false);
    };
    const closeAndResume = () => {
      G.$("ps-close").click();
      frame();
      assert.ok(G.$("photo-studio").hidden);
      G.$("pm-resume").click();
    };

    frame();
    assert.equal(apex.info().state, "count");
    const gridFov = apex.camState().lens.fovY;
    assert.ok(G.camFov - gridFov * 180 / Math.PI > 1, "the viewport caps the countdown projection");
    await open();
    frame();
    assert.ok(Math.abs(apex.camState().lens.fovY - gridFov) < 1e-6, "Photo also inherits the countdown view");
    closeAndResume();

    apex.go();
    apex.park(.1);
    apex.snapCam();
    frame();
    const projected = apex.camState().lens.fovY;
    assert.ok(G.camFov - projected * 180 / Math.PI > 1, "the viewport caps the race projection");
    await open();
    for (let i = 0; i < 8; i++) {
      frame();
      assert.ok(Math.abs(apex.camState().lens.fovY - projected) < 1e-6);
    }
    const wide = G.$("ps-shots").children.find((b) => b.textContent === "WIDE");
    wide.click();
    frame();
    assert.ok(Math.abs(apex.camState().lens.fovY - 80 * Math.PI / 180) < 1e-6);

    closeAndResume();
    frame();
    assert.ok(Math.abs(apex.camState().lens.fovY - projected) < 1e-6);

    // Resize while paused before the renderer has submitted a frame at that viewport.
    sandbox.innerWidth /= 2;
    const fallback = G.camFov;
    await open();
    frame();
    assert.ok(Math.abs(apex.camState().lens.fovY - fallback * Math.PI / 180) < 1e-6);
  } finally {
    g.close();
  }
});

test("only a new Race or WATCH Photo Studio camera takes the race lens seed", () => {
  const raceFov = () => 46.65;
  for (const source of ["race", "watch", "home-track", "home", "garage"]) {
    const b = boot({ raceFov });
    assert.equal(b.api.open({ source }), true);
    const expected = source === "race" || source === "watch" ? [46.65] : source === "home-track" ? [undefined] : [];
    assert.deepEqual(b.entryLenses, expected, source);
    b.api.close(false);
  }
  for (const options of [{ priorPhoto: true }, { priorCamera: { open: true } }]) {
    const b = boot({ raceFov, ...options });
    assert.equal(b.api.open({ source: "race" }), true);
    assert.deepEqual(b.entryLenses, [undefined]);
    b.api.close(false);
  }
});

test("garage and race lens controls keep POV independent and pass the same focus to capture", async () => {
  let capturedLens, b;
  b = boot({ renderSample: () => { capturedLens = b.PS.lens(); } });
  b.G.gfx.photoFocusAvailable = () => true;
  b.G.gfx.aspect = 2;
  b.G.canvas.getBoundingClientRect = () => ({ left: 20, top: 40, width: 900, height: 450 });
  const send = (type, x, y, extras) => b.windowEvents.get(type)({
    isPrimary: true, pointerId: 3, button: 0, target: b.G.canvas, clientX: x, clientY: y, ...extras,
  });
  const reticle = b.dom.byId("ps-focus-reticle"), slider = b.dom.byId("ps-focal-length");
  const auto = b.dom.byId("ps-focus-auto"), status = b.dom.byId("ps-focus-status");
  const depth = b.dom.byId("ps-depth-focus");
  // Depth focus ships opt-in: a tap does nothing until the toggle is on.
  assert.equal(b.api.open({ source: "home" }), true);
  assert.equal(depth.value, "off");
  assert.match(status.textContent, /Depth focus is off/);
  send("pointerdown", 245, 130); send("pointerup", 245, 130);
  assert.equal(b.PS.lens().focus, undefined, "Depth focus off: no focus at all, not autofocus (#6445)");
  assert.equal(reticle.hidden, true);
  depth.value = "on"; b.dom.dispatch(depth, { type: "change" });
  assert.equal(b.storage.get("apex26.photoDepthFocus"), "1");
  b.api.close(false);
  for (const [source, initial] of [["home", "28"], ["race", "16"]]) {
    assert.equal(b.api.open({ source }), true);
    assert.equal(depth.value, "on");
    assert.equal(slider.value, initial);
    const commands = b.order.slice(), pose = b.restored();
    slider.value = "80"; b.dom.dispatch(slider, { type: "input" });
    assert.equal(b.PS.lens().mm, 80);
    assert.deepEqual(b.order, commands);
    assert.equal(b.restored(), pose);
    assert.equal(b.PS.focalMm(b.PS.focalFov(80, 2), 2), 80);
    assert.ok(b.PS.focalFov(80, 2) < b.PS.focalFov(24, 2));

    send("pointerdown", 245, 130, { target: slider }); send("pointerup", 245, 130);
    send("pointerdown", 245, 130); send("pointermove", 275, 130); send("pointerup", 245, 130);
    send("pointerdown", 245, 130); send("pointercancel", 245, 130); send("pointerup", 245, 130);
    send("pointerdown", 245, 130); send("pointerdown", 251, 131, { isPrimary: false, pointerId: 4 }); send("pointerup", 245, 130);
    assert.equal(b.PS.lens().focus, null);
    assert.equal(reticle.hidden, true);
    for (const pointerType of ["mouse", "touch"]) {
      send("pointerdown", 245, 130, { pointerType }); send("pointerup", 245, 130, { pointerType });
      assert.deepEqual({ ...b.PS.lens().focus }, { x: 0.25, y: 0.8 });
    }
    assert.equal(reticle.hidden, false);
    assert.equal(status.textContent, "Focus distance locked.");
    const lock = b.PS.lens().focus;
    assert.equal(await b.api.capture(), true);
    assert.equal(capturedLens.focus, lock);
    assert.equal(capturedLens.mm, 80);
    b.dom.dispatch(auto, { type: "click" });
    assert.equal(b.PS.lens().focus, null);
    assert.equal(reticle.hidden, true);
    b.api.close(false);
    assert.equal(b.PS.lens(), null);
    assert.equal(b.windowEvents.has("pointerdown"), false);
  }
  b.G.gfx.photoFocusAvailable = () => false;
  b.api.open({ source: "home" });
  assert.match(status.textContent, /unavailable/);
  send("pointerdown", 245, 130); send("pointerup", 245, 130);
  assert.equal(b.PS.lens().focus, null);
  assert.equal(auto.disabled, true);
  b.G.gfx.photoFocusAvailable = () => true;
  assert.equal(b.PS.lens().focus, null, "a garage renderer that becomes ready starts in auto focus");
  assert.match(status.textContent, /Tap or click/);
});

test("a shot preset or a FOV slider hands the zoom back from FOCAL LENGTH (#6422 row 1)", async () => {
  // render() lets lens.mm override every fovY, so a stale focal length froze DETAIL/WIDE and the FOV sliders.
  const b = boot();
  b.G.gfx.aspect = 2;
  const slider = b.dom.byId("ps-focal-length"), frame = b.dom.byId("ps-car-frame");
  const focal = (mm) => { slider.value = String(mm); b.dom.dispatch(slider, { type: "input" }); };
  for (const source of ["garage", "race"]) {
    assert.equal(b.api.open({ source }), true);
    focal(80); assert.equal(b.PS.lens().mm, 80);
    b.dom.dispatch(frame, { type: "click" });
    assert.equal(b.PS.lens().mm, null, source + ": a preset drops the focal override");
    b.api.close(false);
  }
  assert.equal(b.api.open({ source: "race" }), true);
  for (const id of ["pc-fov", "fc-fov"]) {
    focal(50);
    b.windowEvents.get("input")({ target: { id: "ps-samples" } });
    assert.equal(b.PS.lens().mm, 50, "an unrelated input keeps the lens");
    b.windowEvents.get("input")({ target: { id } });
    assert.equal(b.PS.lens().mm, null, id + " drops the focal override");
  }
  await Promise.resolve();
  b.api.close(false);
  assert.equal(b.windowEvents.has("input"), false);
});

const shot = (b, label) => b.dom.byId("ps-shots").children.find((el) => el.textContent === label);

test("visor capture snapshots the rendered pose before asynchronous readback", async () => {
  let resolve, painted;
  const b = boot({ visorOptics: {
    captureSnapshot: G => ({ eye: G.camEye.slice() }),
    captureLight: (_image, _G, options) => { painted = options.snapshot; }
  } });
  b.G.camEye = [1, 2, 3];
  b.G.gfx.capturePixels = () => new Promise(r => { resolve = r; });
  b.api.open({ source: "race" });
  shot(b, "HELMET").click();
  const row = b.dom.byId("ps-visor-level"); row.value = "medium"; b.dom.dispatch(row, { type: "change" });
  const capture = b.api.capture();
  b.G.camEye[0] = 99;
  resolve({ width: 160, height: 90, data: new Uint8ClampedArray(160 * 90 * 4) });
  assert.equal(await capture, true);
  assert.deepEqual(painted.eye, [1, 2, 3]);
});

// #6397: Bryce saw the helmet's port surround painted into a photo taken from outside the car.
// The visor frame and its light belong to the HELMET seat only; every other angle captures plain.
test("visor frame and lighting are the HELMET seat's only, baked once before cropping, saving or downloading", async () => {
  const calls = [], ports = [], b = boot({ visorOptics: { captureSnapshot: () => undefined, captureLight(image, G, options) {
    calls.push({ width: image.width, height: image.height, options: { ...options }, G });
  }, capturePort(image) { ports.push(image.width); return true; } } });
  b.api.open({ source: "race" });
  assert.equal(b.dom.byId("ps-group-visor").hidden, true, "a free-camera angle shows no visor rows");
  for (const [key, value] of [["level", "strong"], ["beams", "off"], ["style", "compact"]]) {
    const el = b.dom.byId("ps-visor-" + key); el.value = value; b.dom.dispatch(el, { type: "change" });
  }
  assert.equal(b.dom.byId("ps-message").textContent, "Press Capture to preview the new visor look.");
  assert.equal(await b.api.capture(), true);
  assert.deepEqual([calls.length, ports.length], [0, 0], "no visor light or frame outside the helmet");
  shot(b, "COCKPIT").click();
  assert.equal(b.dom.byId("ps-group-visor").hidden, true, "the cockpit seat has no visor");
  assert.equal(await b.api.capture(), true);
  assert.deepEqual([calls.length, ports.length], [0, 0]);
  shot(b, "HELMET").click();
  assert.equal(b.dom.byId("ps-group-visor").hidden, false);
  assert.equal(await b.api.capture(), true);
  assert.equal(calls.length, 1); assert.deepEqual(ports, [160]);
  assert.deepEqual(calls[0].options, { frame: "on", level: "strong", beams: "off", style: "compact", helmet: true, snapshot: undefined });
  assert.deepEqual([calls[0].width, calls[0].height], [160, 90]);
  assert.equal(calls[0].G, b.G);
  const frame = b.dom.byId("ps-aspect"); frame.value = "square"; b.dom.dispatch(frame, { type: "change" });
  await b.api.exportPhoto(); await b.api.savePhoto(); b.dom.byId("ps-background").click();
  assert.equal(calls.length, 1, "recomposition and outputs reuse the same lit pixels");
  const hide = b.dom.byId("ps-visor-frame"); hide.value = "off"; b.dom.dispatch(hide, { type: "change" });
  assert.equal(await b.api.capture(), true);
  assert.deepEqual([calls.length, ports.length], [2, 1], "VISOR FRAME › HIDDEN keeps the light, drops the frame");
  shot(b, "CHASE").click();
  assert.equal(b.dom.byId("ps-group-visor").hidden, true, "leaving the seat hides the visor rows");
  assert.equal(await b.api.capture(), true); assert.equal(calls.length, 2);
  b.api.close(false); b.api.open({ source: "garage" });
  assert.equal(b.dom.byId("ps-group-visor").hidden, true, "garage has its own lighting pipeline");
  await b.api.capture(); assert.equal(calls.length, 2);
});

test("HELMET and COCKPIT presets seat the free camera in the race camera's driver's eye", () => {
  const { POV_SHOTS, visorOptions } = boot().Body;
  assert.deepEqual(Object.keys(POV_SHOTS), ["helmet", "cockpit"]);
  assert.deepEqual([POV_SHOTS.helmet.visor, POV_SHOTS.cockpit.visor], [true, false]);
  const v = { frame: "on", level: "light", beams: "medium", style: "classic" };
  const plain = (o) => JSON.parse(JSON.stringify(o));   // VM-realm objects
  assert.deepEqual(plain(visorOptions(false, "helmet", v)), { ...v, helmet: true });
  for (const [garage, pov] of [[false, "cockpit"], [false, null], [false, "chase"], [true, "helmet"]]) {
    assert.deepEqual(plain(visorOptions(garage, pov, v)), { level: "off", frame: "off", helmet: false }, garage + " " + pov);
  }
  const b = boot();
  b.api.open({ source: "race" });
  const labels = b.dom.byId("ps-shots").children.map((el) => el.textContent);
  assert.deepEqual(labels, ["CHASE", "WIDE", "DETAIL", "CORNER", "HELMET", "COCKPIT"]);
  for (const id of ["helmet", "cockpit"]) {
    shot(b, id.toUpperCase()).click();
    assert.equal(b.restored().pov, id, "FreeCam is asked for the race rig's seat");
    assert.equal(b.restored().fov, 64, "the race camera's standstill lens (CamFeel fallback)");
    assert.equal(b.restored().eye, undefined, "the seat's eye is solved by render, not placed here");
  }
  shot(b, "WIDE").click();
  assert.equal(b.restored().pov, undefined, "any other shot leaves the seat");
  b.api.close(false); b.api.open({ source: "garage" });
  assert.equal(shot(b, "HELMET"), undefined, "the garage keeps its own shot list");
});

test("#14169 f18: FRAME CAR centres the car in portrait (no side shift) and keeps landscape's sheet-side offset", () => {
  const { carFrameSideMeters } = boot().Body;
  const player = { s: 100, x: 0, px: 100, pz: 0, head: 0, yawVis: 0, speed: 0 };   // fx 0, fz 1: the side shift is on x
  const b = boot({ player });
  b.G.paused = true;
  b.win.innerWidth = 393;
  const panelStub = (w, h, panelW) => ({
    getBoundingClientRect: () => ({ left: w - panelW, top: 0, right: w, bottom: h, width: panelW, height: h, x: w - panelW, y: 0 }),
  });
  const canvasStub = (w, h) => ({ getBoundingClientRect: () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h, x: 0, y: 0 }) });
  const mountRects = (w, h, panelW) => {
    const panel = b.dom.byId("ps-panel"), canvas = b.G.canvas;
    panel.getBoundingClientRect = panelStub(w, h, panelW).getBoundingClientRect;
    canvas.getBoundingClientRect = canvasStub(w, h).getBoundingClientRect;
  };
  const aim = (aspect, w, h, panelW = 300) => {
    b.G.gfx.aspect = aspect;
    b.win.innerWidth = w;
    mountRects(w, h, panelW);
    b.dom.byId("ps-car-frame").click();
    return b.restored().target;
  };
  b.api.open({ source: "race" });
  const landW = 852, landH = 393, fov60 = 60 * Math.PI / 180, landSide = carFrameSideMeters({ fovYRad: fov60, aspect: landW / landH,
    panelEl: panelStub(landW, landH, 300), canvasEl: canvasStub(landW, landH), sheetBelow: false, collapsed: false, aspectKey: "wide" });
  const wide = aim(landW / landH, landW, landH);
  assert.ok(landSide > 0, "landscape with a side sheet picks a positive offset");
  assert.ok(Math.abs(wide[0] - (100 - landSide)) < 1e-9, "landscape offset is computed from the panel width");
  assert.ok(Math.abs(wide[2]) < 1e-9);
  assert.ok(Math.abs(wide[1] - 2.5) < 1e-9, "landscape keeps the car-height aim");
  const tall = aim(393 / 852, 393, 852, 393);
  assert.deepEqual([tall[0], tall[2]], [100, 0], "portrait phone bottom sheet: no lateral offset");
  assert.ok(tall[1] < 2.5, "portrait bottom sheet: aim below the car so it sits in the band above the sheet");
  b.dom.byId("ps-dock").click();
  assert.ok(aim(393 / 852, 393, 852, 393)[1] > 2.5, "portrait top sheet: aim above the car so it sits in the band below the sheet");
  b.dom.byId("ps-collapse").click();
  assert.deepEqual([aim(393 / 852, 393, 852, 393)[0], aim(landW / landH, landW, landH)[0]], [100, 100],
    "a folded portrait sheet centres laterally like a full frame");
  mountRects(landW, landH, 300);
  assert.ok(Math.abs(aim(landW / landH, landW, landH)[0] - 100) < 1e-9, "a folded landscape sheet frees the frame");
  b.dom.byId("ps-collapse").click();
  const tabSide = carFrameSideMeters({ fovYRad: fov60, aspect: 0.7, panelEl: panelStub(700, 1000, 340), canvasEl: canvasStub(700, 1000),
    sheetBelow: false, collapsed: false, aspectKey: "wide" });
  const tallTab = aim(0.7, 700, 1000, 340);
  assert.ok(tabSide > 0);
  assert.ok(Math.abs(tallTab[0] - (100 - tabSide)) < 1e-9, "a tall window over 640 px keeps the side sheet and a computed offset");
  assert.ok(Math.abs(tallTab[1] - 2.5) < 1e-9);
  b.api.close(false);
});

test("#16188 car frame offset centres the car in the export crop for phone, tablet and desktop windows", () => {
  const { carFrameSideMeters, frameFreePane, frameAimPane, frameFovY } = boot().Body;
  const m4 = withM4({ Math, Float32Array });
  const M4 = vm.runInContext("M4", m4);
  const carScreenX = ({ fovYRad, aspect, side, lift }) => {
    const py = 2.5, px = 100, pz = 0, fx = 0, fz = 1;
    const eye = [px - fx * 9, py + 3.2, pz - fz * 9];
    const target = [px - fz * side, py + lift, pz + fx * side];
    const proj = new Float32Array(16), view = new Float32Array(16), vp = new Float32Array(16), clip = new Float32Array(4);
    M4.perspectiveTo(proj, fovYRad, aspect, 0.1, 800);
    M4.lookAtTo(view, eye, target, [0, 1, 0]);
    M4.mulTo(vp, proj, view);
    clip[0] = vp[0] * px + vp[4] * py + vp[8] * pz + vp[12];
    clip[3] = vp[3] * px + vp[7] * py + vp[11] * pz + vp[15];
    return (clip[0] / clip[3] + 1) / 2;
  };
  const scene = (w, h, panelW, { presetFovDeg = 60, aspectKey = "wide", mm = null } = {}) => {
    const aspect = w / h;
    const panel = { left: w - panelW, top: 0, right: w, bottom: h, width: panelW, height: h };
    const canvas = { left: 0, top: 0, right: w, bottom: h, width: w, height: h };
    const pane = frameAimPane(frameFreePane(panel, canvas), w, h, aspectKey);
    const aimMid = (pane.left + pane.right) / 2;
    const fovYRad = frameFovY(presetFovDeg, aspect, mm);
    const side = carFrameSideMeters({ fovYRad, aspect, panelEl: { getBoundingClientRect: () => panel },
      canvasEl: { getBoundingClientRect: () => canvas }, sheetBelow: aspect < 1 && w <= 640, collapsed: false, aspectKey });
    const x = carScreenX({ fovYRad, aspect, side, lift: 0.5 });
    assert.ok(Math.abs(x - aimMid) <= 0.05, `${w}x${h} ${aspectKey} panel ${panelW} mm=${mm}: car ${x.toFixed(3)} aim ${aimMid.toFixed(3)}`);
  };
  scene(852, 393, 300);
  scene(852, 393, 300, { aspectKey: "portrait" });
  scene(852, 393, 300, { aspectKey: "square" });
  scene(820, 1180, 340);
  scene(1728, 1117, 340);
  for (const presetFovDeg of [60, 80, 35]) scene(852, 393, 300, { presetFovDeg });
  scene(852, 393, 300, { mm: 50 });
});

// A Home circuit visit on an 852x393 phone whose panel width is read live from `panelWidth()`.
function homePhone(panelWidth, options = {}) {
  const w = 852, h = 393, prior = {};
  const b = boot({ ...options, player: prior, borrowCar: (G) => { G.player = {}; return () => { G.player = prior; }; } });
  const rect = (left) => ({ left, top: 0, right: w, bottom: h, width: w - left, height: h, x: left, y: 0 });
  b.dom.byId("ps-panel").getBoundingClientRect = () => rect(w - panelWidth(b));
  b.G.canvas.getBoundingClientRect = () => rect(0);
  b.G.gfx.aspect = w / h;
  b.win.innerWidth = w; b.win.innerHeight = h;
  b.openView = () => { assert.equal(b.api.open({ source: "home-track" }), true); return { ...b.restored() }; };
  return b;
}

test("#16296 reopening after a capture frames the car where the first open did", async () => {
  const b = homePhone((v) => v.dom.byId("photo-studio").dataset.review ? 520 : 300);
  const first = b.openView();
  assert.equal(first.target.length, 3, "precondition: the open framed the car");
  await b.api.capture();
  assert.equal(b.dom.byId("photo-studio").dataset.review, "true", "precondition: the capture opened the wide review");
  b.dom.byId("ps-close").click();
  assert.equal(b.api.state().open, false);
  assert.deepEqual(b.openView(), first);
  b.api.close(false);
});

test("#16296 the first open applies the route sheet before it measures the panel", () => {
  let styled = true;
  const b = homePhone(() => styled ? 300 : 700, { onRouteCss: (id) => { if (id === "photo-studio") styled = true; } });
  const want = b.openView();
  b.api.close(false);
  styled = false;
  assert.deepEqual(b.openView(), want);
  b.api.close(false);
});

test("#16296 a garage open needs no bundle loader (the bare two-tab storage page)", () => {
  const b = boot();
  delete b.ctx.LazyBundles;
  assert.equal(b.api.open({ source: "garage" }), true);
  b.api.close(false);
});

test("#16188 review: 50 mm focal length keeps FRAME CAR on screen after a circuit nudge", () => {
  const { frameFovY } = boot().Body;
  const player = { s: 100, x: 0, px: 100, pz: 0, head: 0, yawVis: 0, speed: 0 };
  const b = boot({ player });
  const w = 852, h = 393, panelW = 300;
  const panelStub = { getBoundingClientRect: () => ({ left: w - panelW, top: 0, right: w, bottom: h, width: panelW, height: h, x: w - panelW, y: 0 }) };
  const canvasStub = { getBoundingClientRect: () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h, x: 0, y: 0 }) };
  b.dom.byId("ps-panel").getBoundingClientRect = panelStub.getBoundingClientRect;
  b.G.canvas.getBoundingClientRect = canvasStub.getBoundingClientRect;
  b.G.gfx.aspect = w / h;
  b.win.innerWidth = w;
  b.G.paused = true;
  b.api.open({ source: "race" });
  b.dom.byId("ps-car-frame").click();
  const slider = b.dom.byId("ps-focal-length");
  slider.value = "50";
  b.dom.dispatch(slider, { type: "input" });
  assert.equal(b.PS.lens().mm, 50);
  b.dom.byId("ps-car-position-fwd").dispatchEvent({ type: "click", detail: 0 });
  const tgt = b.restored().target;
  assert.ok(tgt && Math.abs(tgt[0] - 100) > 0.01, "nudge reframed with preserveInput");
  const m4 = withM4({ Math, Float32Array }), M4 = vm.runInContext("M4", m4);
  const fovYRad = frameFovY(60, w / h, 50);
  const side = 100 - tgt[0], py = tgt[1];
  const eye = [100, py + 3.2, -9], target = tgt.slice();
  const proj = new Float32Array(16), view = new Float32Array(16), vp = new Float32Array(16);
  M4.perspectiveTo(proj, fovYRad, w / h, 0.1, 800);
  M4.lookAtTo(view, eye, target, [0, 1, 0]);
  M4.mulTo(vp, proj, view);
  const clipX = vp[0] * 100 + vp[4] * py + vp[8] * 0 + vp[12];
  const clipW = vp[3] * 100 + vp[7] * py + vp[11] * 0 + vp[15];
  const x = (clipX / clipW + 1) / 2;
  assert.ok(x > 0.08 && x < 0.92, `50 mm after nudge: car screen x ${x.toFixed(3)} (side ${side.toFixed(3)} m, fovY ${fovYRad.toFixed(3)})`);
  b.api.close(false);
});

test("a driver's-eye seat rides the placed car instead of reframing to CHASE", () => {
  const player = { s: 100, x: 0, px: 100, pz: 0, head: 0, yawVis: 0, speed: 0 };
  const b = boot({ player });
  b.G.paused = true;
  b.api.open({ source: "race" });
  shot(b, "COCKPIT").click();
  const seat = b.restored();
  b.dom.byId("ps-car-position-fwd").dispatchEvent({ type: "click", detail: 0 });
  assert.ok(Math.abs(player.s - 101) < 1e-9, "one metre along the lap");
  assert.equal(b.restored(), seat, "no CHASE reframe while seated");
  shot(b, "CHASE").click();
  b.dom.byId("ps-car-position-fwd").dispatchEvent({ type: "click", detail: 0 });
  assert.notEqual(b.restored().eye, undefined, "off the seat, placement reframes as before");
  b.api.close(false);
});

test("circuit position steps in metres along the lap and wraps at the line", () => {
  const { stepPosition, holdMetres, positionLabel } = boot().Body;
  assert.equal(stepPosition(50, 1000, 1), 50.1);
  assert.equal(stepPosition(50, 1000, -1), 49.9);
  assert.ok(Math.abs(stepPosition(99.95, 1000, 1) - 0.05) < 1e-9, "forward past the line wraps to the start");
  assert.ok(Math.abs(stepPosition(0, 1000, -1) - 99.9) < 1e-9, "back past the line wraps to the end");
  assert.equal(stepPosition(25, 0, 1), 25, "no lap length: unchanged");
  assert.deepEqual([0, 11, 12, 29, 30, 200].map(holdMetres), [1, 1, 5, 5, 25, 25], "a held press speeds up");
  assert.equal(positionLabel(25, 5793), "1448 m");
  assert.equal(positionLabel(25, 0), "25.0%");
});

test("◀ ▶, a held press and keyboard arrows drive the same metre step", () => {
  const timers = [];
  const player = { s: 500, x: 0, px: 500, pz: 0, head: 0, yawVis: 0, speed: 0 };
  const b = boot({ player, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } });
  b.G.paused = true;
  b.api.open({ source: "race" });
  const slider = b.dom.byId("ps-car-position"), fwd = b.dom.byId("ps-car-position-fwd"), back = b.dom.byId("ps-car-position-back");
  assert.equal(slider.step, "any", "the thumb itself is continuous (no snapping off the metre)");
  assert.equal(b.dom.byId("ps-car-position-value").textContent, "500 m");
  back.dispatchEvent({ type: "click", detail: 0 });
  assert.equal(player.s, 499); assert.equal(b.dom.byId("ps-car-position-value").textContent, "499 m");
  fwd.dispatchEvent({ type: "pointerdown", button: 0 });
  assert.equal(player.s, 500, "a press steps at once");
  fwd.dispatchEvent({ type: "click", detail: 1 });
  assert.equal(player.s, 500, "the pointer's click does not step twice");
  assert.equal(timers.at(-1).ms, 380);
  timers.at(-1).fn();
  for (let i = 0; i < 12; i++) timers.at(-1).fn();
  assert.equal(timers.at(-1).ms, 70);
  assert.equal(player.s, 500 + 11 + 2 * 5, "1 m ticks, then 5 m");
  fwd.dispatchEvent({ type: "pointerup" });
  const before = player.s;
  let prevented = false;
  slider.dispatchEvent({ type: "keydown", key: "ArrowLeft", isTrusted: true, preventDefault: () => { prevented = true; } });
  assert.equal(player.s, before - 1); assert.equal(prevented, true);
  slider.dispatchEvent({ type: "keydown", key: "ArrowRight", shiftKey: true, isTrusted: true, preventDefault() {} });
  assert.equal(player.s, before + 9, "Shift steps 10 m");
  slider.dispatchEvent({ type: "keydown", key: "ArrowRight", isTrusted: false, preventDefault() { throw new Error("pad arrows walk focus"); } });
  assert.equal(player.s, before + 9);
  b.api.close(false);
});

test("the seat-only visor rows follow the seat, and nudges wait while a capture is busy", async () => {
  let resolve;
  const player = { s: 500, x: 0, px: 500, pz: 0, head: 0, yawVis: 0, speed: 0 };
  const b = boot({ player });
  b.G.paused = true;
  b.api.open({ source: "race" });
  shot(b, "HELMET").click();
  assert.equal(b.dom.byId("ps-group-visor").hidden, false);
  b.restored().pov = null;                                   // FreeCam left the seat on fly input
  b.windowEvents.get("keyup")({ code: "KeyW" });
  assert.equal(b.dom.byId("ps-group-visor").hidden, true, "a fly key's release repaints the rows");
  b.G.gfx.capturePixels = () => new Promise(r => { resolve = r; });
  const capture = b.api.capture();
  const fwd = b.dom.byId("ps-car-position-fwd"), value = b.dom.byId("ps-car-position").value;
  fwd.dispatchEvent({ type: "click", detail: 0 });
  fwd.dispatchEvent({ type: "pointerdown", button: 0 });
  assert.equal(b.dom.byId("ps-car-position").value, value, "no readout drift while the car cannot move");
  assert.equal(player.s, 500);
  resolve({ width: 160, height: 90, data: new Uint8ClampedArray(160 * 90 * 4) });
  assert.equal(await capture, true);
  b.api.close(false);
});

test("capture waits for a capture-ready frame after a deferred time change instead of refusing", async () => {
  let ready = false;
  const b = boot();
  b.G.gfx.softPresent = () => false;
  b.G.gfx.renderCaptureFrame = (draw) => { draw(); return ready; };
  b.G.gfx.awaitSoftPresent = () => new Promise((resolve) => { queueMicrotask(() => { ready = true; resolve("frame"); }); });
  b.api.open({ source: "race" });
  b.G.paused = true;
  const tod = b.dom.byId("ps-tod");
  tod.value = "night";
  b.dom.dispatch(tod, { type: "change" });
  assert.equal(ready, false);
  assert.equal(await b.api.capture(), true, "first capture should wait for readiness, not refuse");
  assert.equal(b.dom.byId("ps-message").textContent.includes("Capture failed"), false);
  b.api.close(false);
});

test("a garage still waits for a fresh capture draw even when a previous photo exists", async () => {
  const b = boot();
  b.api.open({source: "garage"});
  assert.equal(await b.api.capture(), true);
  let ready = false;
  b.G.gfx.softPresent = () => false;
  b.G.gfx.renderCaptureFrame = (draw) => { draw(); return ready; };
  b.G.gfx.awaitSoftPresent = () => new Promise((resolve) => { queueMicrotask(() => { ready = true; resolve("frame"); }); });
  assert.equal(await b.api.capture(), true);
  assert.equal(b.order.filter(action => action === "read").length, 2);
  b.api.close(false);
});

test("a first capture after a shader warm waits a frame and retries instead of refusing (#7514)", async () => {
  const b = boot();
  b.api.open({source: "garage"});
  let calls = 0;
  b.G.gfx.renderCaptureFrame = draw => { if (calls++ === 0) return false; draw(); return true; };
  assert.equal(await b.api.capture(), true, "the first tap captures");
  assert.equal(calls, 2, "one skipped draw, one retry");
  assert.match(b.dom.byId("ps-message").textContent, /^Captured /);
  assert.equal(b.order.filter(action => action === "read").length, 1, "at most one pixel read");
});

test("a capture draw that never lands gives up after the bounded retries (#7514)", async () => {
  const b = boot();
  b.api.open({source: "garage"});
  let calls = 0;
  b.G.gfx.renderCaptureFrame = () => { calls++; return false; };
  assert.equal(await b.api.capture(), false);
  assert.equal(calls, 8, "eight frames, then the refusal");
  assert.equal(b.order.filter(action => action === "read").length, 0);
});

test("a retry re-arms the soft-present wait after the frame it waited on (#7514 review)", async () => {
  const frames = [], b = boot({ requestAnimationFrame: fn => frames.push(fn) });
  b.api.open({source: "garage"});
  const events = [];
  let calls = 0;
  Object.assign(b.G.gfx, {
    softPresent: () => true,
    invalidateSoftPresent: () => events.push("invalidate"),
    awaitSoftPresent: () => { events.push("await"); return new Promise(() => {}); },
    renderCaptureFrame: draw => { events.push("draw"); if (calls++ === 0) return false; draw(); return true; },
  });
  const capture = b.api.capture();
  await Promise.resolve();
  assert.deepEqual(events, ["invalidate", "await", "draw"]);
  frames.shift()();
  await capture;
  assert.deepEqual(events.slice(3, 6), ["invalidate", "await", "draw"], "a fresh wait is armed before the retried draw");
});

test("closing the studio during a retry wait cancels without a pixel read (#7514 review)", async () => {
  const frames = [], b = boot({ requestAnimationFrame: fn => frames.push(fn) });
  b.api.open({source: "garage"});
  b.G.gfx.renderCaptureFrame = () => false;
  const capture = b.api.capture();
  await Promise.resolve();
  b.api.close(false);
  while (frames.length) frames.shift()();
  assert.equal(await capture, false);
  assert.equal(b.order.filter(action => action === "read").length, 0);
});

function chooseSamples(b, count) {
  const row = b.dom.byId("ps-samples");
  row.value = String(count);
  b.dom.dispatch(row, { type: "change" });
}

for (const count of [8, 32]) test(`${count}-sample capture freezes the camera and averages distinct subpixel renders`, async () => {
  const positions = [], views = [];
  const b = boot({
    setTimeout(fn, ms) { if (!ms) queueMicrotask(fn); return 1; },
    renderSample(pass) {
      const proj = new Float32Array(16), view = new Float32Array(16);
      proj[8] = pass.index + 0.25; view[12] = pass.index + 42;
      pass.project(proj, view, 4, 2);
      positions.push([(proj[8] - 0.25) * 2, proj[9]]);
      views.push(view[12]);
    },
  });
  b.api.open({ source: "garage" });
  assert.equal(b.api.state().samples, 1);
  chooseSamples(b, count);
  b.G.gfx.capturePixels = () => ({ width: 4, height: 2, data: new Uint8ClampedArray(32).fill(2 * positions.length) });
  assert.equal(await b.api.capture(), true);
  assert.equal(positions.length, count);
  for (const axis of [0, 1]) {
    const offsets = positions.map(p => p[axis]);
    assert.equal(new Set(offsets).size, count);
    assert.ok(offsets.every(v => Math.abs(v) < 0.5));
    assert.equal(offsets.reduce((a, v) => a + v, 0), 0);
  }
  assert.ok(views.every(v => v === 42));
  assert.equal(b.canvasOps.filter(op => op[0] === "pixels").at(-1)[1], count + 1);
  assert.equal(b.dom.byId("ps-body").inert, false);
});

test("closing a sampled capture cancels its pending read, releases controls and keeps online capture instant", async () => {
  const owners = [], cancelled = [];
  let currentPass;
  const b = boot({ renderSample(pass) {
    currentPass = pass;
    pass?.project(new Float32Array(16), new Float32Array(16), 4, 2);
  } });
  b.api.open();
  chooseSamples(b, 8);
  b.G.gfx.capturePixels = owner => { owners.push(owner); return new Promise(() => {}); };
  b.G.gfx.cancelCapture = (_msg, owner) => cancelled.push(owner);
  const first = b.api.capture();
  assert.ok(b.dom.byId("ps-body").inert);
  assert.equal(currentPass.pump, true);
  b.api.close(false);
  assert.deepEqual(cancelled, owners);
  assert.equal(await first, false);
  assert.equal(b.dom.byId("ps-body").inert, false);
  b.G.netPlay = { active: () => true };
  b.api.open();
  assert.equal(b.dom.byId("ps-samples").disabled, true);
  assert.equal(b.dom.byId("ps-samples").value, "1");
  b.G.gfx.capturePixels = () => ({ width: 4, height: 2, data: new Uint8ClampedArray(32) });
  assert.equal(await b.api.capture(), true);
  assert.equal(currentPass, null);
});

test("preparation survives only an owned Photo subject swap and restores usable focus on cancel", async () => {
  const dom = makeDom(), root = dom.document.createElement("div");
  root.id = "photo-studio"; dom.body.appendChild(root);
  const button = title => {
    const el = dom.document.createElement("button");
    el.textContent = title; el.getClientRects = () => [{}]; root.appendChild(el);
    return el;
  };
  const invoker = button("Choose subject");
  const current = button("Capture");
  root.getClientRects = () => root.hidden ? [] : [{}];
  const win = { ScreenRegions: { "photo-studio": { label:"Photo Studio", root:"#photo-studio" } } };
  let notify;
  class MutationObserver {
    constructor(update) { notify = () => queueMicrotask(update); }
    observe() {}
    disconnect() { notify = null; }
  }
  // restoreFocus reads Dom.FOCUSABLE (#7899): dom.js loads first, as in the page.
  vm.runInContext(fs.readFileSync(absSrc("js/ui/screen-arranger.js"), "utf8"),
    loadDom({ window:win, document:dom.document, MutationObserver }), { filename:absSrc("js/ui/screen-arranger.js") });
  const api = win.ScreenArranger;
  const buttons = () => [...root.querySelectorAll("button")];
  const start = () => buttons().find(el => el.textContent === "Start arranging");
  assert.equal(api.suspendPreparation("photo-studio"), null);
  assert.ok(api.prepare("photo-studio", invoker));
  const resume = api.suspendPreparation("photo-studio");
  invoker.remove();
  root.hidden = true;
  notify(); await Promise.resolve();
  assert.ok(start(), "one hidden observer tick during a scene swap retains the existing preparation");
  root.hidden = false; resume(true);
  assert.equal(dom.document.activeElement, start());
  buttons().find(el => el.textContent === "Cancel").click();
  assert.equal(dom.document.activeElement, current);
  resume(true);
  assert.equal(start(), undefined, "a stale completion cannot recreate a cancelled preparation");
  assert.ok(api.prepare("photo-studio", current));
  const failed = api.suspendPreparation("photo-studio");
  failed(false);
  assert.equal(start(), undefined);
  assert.ok(api.prepare("photo-studio", current));
  root.hidden = true; notify(); await Promise.resolve();
  assert.equal(start(), undefined, "a normal close still dismisses preparation");
});

test("Home circuit photo borrows a subject, places its complete pose, and returns ownership", () => {
  const prior = { px: 88 }, subject = {};
  let released = 0;
  const { api, G, dom, restored } = boot({ player: prior, borrowCar: (G) => {
    G.player = subject;
    return () => { G.player = prior; released++; };
  } });
  api.open({ source: "home-track" });
  assert.equal(api.hasCar(), true);
  const values = [["ps-car-position", "25"], ["ps-car-offset", "3"], ["ps-car-rotation", "90"]];
  for (const [id, value] of values) {
    const view = JSON.stringify(restored());
    dom.byId(id).value = value;
    dom.byId(id).dispatchEvent({ type: "input" });
    if (id === "ps-car-rotation") assert.equal(JSON.stringify(restored()), view, "rotating the car preserves the composed camera");
  }
  assert.equal(subject.s, 250); assert.equal(subject.x, 3);
  assert.equal(subject.px, 250); assert.equal(subject.pz, 3);
  assert.equal(subject.head, 0); assert.equal(subject.yawVis, Math.PI / 2);
  for (const [a, b] of [["rPrevS", "s"], ["rPrevX", "x"], ["rPrevPx", "px"], ["rPrevPz", "pz"], ["rPrevYawVis", "yawVis"], ["rPrevHead", "head"]]) {
    assert.equal(subject[a], subject[b], "no interpolation from a stale " + b);
  }
  api.close(false); api.close(false);
  assert.equal(released, 1); assert.equal(G.player, prior); assert.equal(api.hasCar(), false);
  assert.deepEqual(prior, { px: 88 });
  api.open({ source: "race" });
  assert.equal(api.hasCar(), false); assert.equal(G.player, prior);
});
for (const back of [false, true]) test(`race placement restores the exact paused pose on close(${back})`, () => {
  const player = { s: 432, x: 2, xVis: 1.8, px: 432, pz: 2, head: .3, yawVis: .2,
    speed: 77, rPrevS: 431, rPrevPx: 431, lap: 3, fuel: 42 };
  const before = { ...player }, b = boot({ player });
  b.G.paused = true;
  for (let visit = 0; visit < 2; visit++) {
    assert.equal(b.api.open({ source: "race" }), true);
    assert.equal(b.dom.byId("ps-group-car").hidden, false);
    assert.equal(b.api.hasCar(), true);
    assert.deepEqual(player, before, "opening never moves or stops the race car");
    assert.equal(+b.dom.byId("ps-car-position").value, 43.2);
    assert.equal(+b.dom.byId("ps-car-offset").value, 2);
    for (const [id, value] of [["ps-car-position", "25"], ["ps-car-offset", "3"], ["ps-car-rotation", "90"]]) {
      b.dom.byId(id).value = value; b.dom.byId(id).dispatchEvent({ type: "input" });
    }
    assert.equal(player.s, 250); assert.equal(player.pz, 3); assert.equal(player.speed, 0);
    assert.equal(player.head, 0); assert.equal(player.rPrevS, 250);
    b.api.close(back);
    assert.deepEqual(player, before, "including speed, interpolation history and absent properties");
    assert.equal(b.G.player, player);
  }
});

test("#6272: changing only Rotation keeps the exact paused position and offset", () => {
  const player = { s: 126.48, x: 1.234, xVis: 1.234, px: 126.5, pz: 1.2, head: .3, yawVis: 0, speed: 0 };
  const b = boot({ player }); b.G.paused = true;
  b.api.open({ source: "race" });
  // A native range snaps its value to the step (.1): model that rounding.
  b.dom.byId("ps-car-position").value = "12.6"; b.dom.byId("ps-car-offset").value = "1.2";
  b.dom.byId("ps-car-rotation").value = "45"; b.dom.byId("ps-car-rotation").dispatchEvent({ type: "input" });
  assert.equal(player.s, 126.48); assert.equal(player.x, 1.234);
  assert.equal(player.px, 126.5); assert.equal(player.pz, 1.2);
  assert.equal(player.yawVis, Math.PI / 4);
  b.dom.byId("ps-car-offset").dispatchEvent({ type: "input" });
  assert.equal(player.s, 126.48, "moving Sideways leaves the circuit position alone"); assert.equal(player.x, 1.2);
  b.api.close(false);
});
test("live online and unpaused sessions cannot reposition the race car", () => {
  for (const online of [false, true]) {
    const player = { s: 123, x: 0, speed: 80 }, b = boot({ player });
    b.G.paused = online; b.G.netPlay = { active: () => online };
    b.api.open({ source: "race" });
    assert.equal(b.api.hasCar(), false);
    assert.equal(b.dom.byId("ps-group-car").hidden, true);
    b.dom.byId("ps-car-position").value = "50";
    b.dom.byId("ps-car-position").dispatchEvent({ type: "input" });
    assert.deepEqual(player, { s: 123, x: 0, speed: 80 });
    b.api.close(false);
  }
});

// One shared object store, with serialized transactions and staged writes. A
// request's success is distinct from commit, and abort discards every staged
// mutation, so these tests exercise isolation and rollback rather than callbacks
// that immediately mutate a Map. Real multi-tab IndexedDB is the browser gate.
function photoDb(seed = []) {
  const rows = new Map(seed.map((row) => [row.id, row])), queue = [], failures = [];
  let active = false, hold = null, release = null, writes = 0; const kinds = [];
  const start = () => {
    if (active || !queue.length) return;
    active = true; const state = queue.shift(), tx = state.tx;
    let staged = new Map(rows), ended = false;
    const finish = (error) => {
      if (ended) return; ended = true;
      if (error) { tx.error = error; if (tx.onabort) tx.onabort(); }
      else {
        if (state.mode === "readwrite") { rows.clear(); for (const row of staged) rows.set(...row); }
        if (tx.oncomplete) tx.oncomplete();
      }
      active = false; start();
    };
    tx.abort = () => finish(tx.error || new Error("Transaction aborted"));
    const step = () => {
      if (ended) return;
      const op = state.ops.shift();
      if (op) kinds.push(op.kind);
      if (!op) {
        if (failures[0] === "commit" && state.mode === "readwrite") { failures.shift(); finish(new Error("Injected commit failure")); return; }
        if (state.held) { release = () => finish(); state.held(); }
        else finish();
        return;
      }
      if (failures[0] === op.kind) {
        failures.shift(); op.req.error = new Error("Injected " + op.kind + " failure");
        if (tx.onerror) tx.onerror({ target: op.req });
        setImmediate(() => finish(op.req.error)); return;
      }
      if (op.kind === "openCursor") {
        for (const value of [...staged.values()]) { op.req.result = { value, continue() {} }; if (op.req.onsuccess) op.req.onsuccess(); }
        op.req.result = null; if (op.req.onsuccess) op.req.onsuccess();
        setImmediate(step); return;
      }
      op.req.result = op.kind === "get" ? staged.get(op.value) : op.kind === "getAll" ? [...staged.values()] : op.kind === "put" ? (staged.set(op.value.id, op.value), op.value.id) : (staged.delete(op.value), undefined);
      if (op.req.onsuccess) op.req.onsuccess();
      setImmediate(step);
    };
    setImmediate(step);
  };
  const db = { close() {}, transaction(_store, mode) {
    const tx = { error: null }, state = { tx, mode, ops: [], held: mode === "readwrite" ? hold : null };
    if (mode === "readwrite") { writes++; hold = null; }
    const request = (kind, value) => {
      if (kind === "delete" && failures[0] === "delete-sync") { failures.shift(); throw new Error("Injected delete enqueue failure"); }
      const req = {}; state.ops.push({ kind, value, req }); return req;
    };
    tx.objectStore = () => ({ getAll: () => request("getAll"), openCursor: () => request("openCursor"), get: (v) => request("get", v), put: (v) => request("put", v), delete: (v) => request("delete", v) });
    queue.push(state); setImmediate(start); return tx;
  } };
  return {
    rows, kinds, get writes() { return writes; }, failNext(kind) { failures.push(kind); },
    holdNextCommit() { return new Promise((resolve) => { hold = resolve; }); },
    releaseCommit() { const done = release; release = null; done(); },
    open() { const req = { result: db }; queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); }); return req; },
  };
}
const seededPhotos = (n) => Array.from({ length: n }, (_, i) => ({ id: "old-" + i, at: i, title: "Old " + i, thumb: "data:image/jpeg;base64,ZmFrZQ==", blob: new Blob(["old"]) }));
const plain = (v) => JSON.parse(JSON.stringify(v));
const turn = () => new Promise((resolve) => setImmediate(resolve));
test("centre crops preserve composition across aspect ratios and filenames stay safe", () => {
  const { PS } = boot();
  assert.deepEqual(plain(PS.crop(1600, 900, "square")), { x: 350, y: 0, width: 900, height: 900 });
  assert.deepEqual(plain(PS.crop(1600, 900, "portrait")), { x: 440, y: 0, width: 720, height: 900 });
  assert.equal(PS.crop(1600, 900, "scene").width, 1600);
  assert.equal(PS.filename("../../My <Monza> Photo!"), "apex26-my-monza-photo.png");
});
test("PhotoStudio freeze omits unused ASPECTS and LIMIT exports", () => {
  const { PS } = boot();
  assert.equal("ASPECTS" in PS, false);
  assert.equal("LIMIT" in PS, false);
  assert.equal(typeof PS.crop, "function");
  assert.equal(typeof PS.filename, "function");
  assert.equal(typeof PS.create, "function");
});
test("import keeps small personal photos at native size (no resizeWidth upscale)", async () => {
  const calls = [];
  const b = boot({ bitmap: async (_file, opts) => {
    calls.push(opts);
    return { width: 400, height: 300, close: () => {} };
  } });
  b.api.open({ source: "garage" });
  const file = b.dom.byId("ps-import");
  file.files = [{ type: "image/jpeg", size: 1000 }];
  file.dispatchEvent({ type: "change" });
  await turn();
  assert.equal(calls.length, 1);
  assert.equal(calls[0], undefined, "createImageBitmap must not force resizeWidth on import");
  assert.equal(b.api.state().captured, true);
  // Default aspect is wide: compose centre-crops 400×300 → 400×225 (no upscale).
  assert.equal(b.api.state().width, 400);
  assert.equal(b.api.state().height, 225);
});
test("capture draws before reading a live backbuffer, omits DOM overlays and downloads actual image", async () => {
  const b = boot(); assert.equal(b.api.open({ source: "race" }), true);
  assert.equal(await b.api.capture(), true);
  assert.deepEqual(b.order.slice(-2), ["draw", "read"]);
  assert.equal(b.canvasOps[0][0], "pixels"); assert.equal(b.canvasOps[0][1], 123);
  assert.equal(b.api.state().captured, true);
  await b.api.exportPhoto(); assert.deepEqual(b.downloads, ["apex26-photo.png"]);
  b.api.close(true); assert.equal(b.closed(), 1); assert.equal(b.photoState.mode, false);
});
test("native photo export awaits the share outcome and reports a cancelled or failed download", async () => {
  for (const outcome of ["success", "cancel", "failure"]) {
    let resolve, reject, saved, calls = 0;
    const held = new Promise((yes, no) => { resolve = yes; reject = no; });
    const b = boot({ nativeDownload: { viable: () => true, isCancelled: (e) => e.name === "AbortError",
      saveBlob: (blob, name) => { calls++; saved = { blob, name }; return calls === 1 ? held : Promise.resolve(); } } });
    b.api.open(); await b.api.capture();
    const pending = b.api.exportPhoto();
    await b.api.exportPhoto();
    await new Promise(setImmediate);
    assert.equal(saved.name, "apex26-photo.png");
    assert.equal(await saved.blob.text(), "photo");
    assert.doesNotMatch(b.dom.byId("ps-message").textContent, /download requested/i);
    assert.deepEqual(b.downloads, []);
    assert.equal(calls, 1, "a second tap must not overlap the native chooser");
    assert.equal(b.api.state().busy, false, "download does not take ownership of capture/close busy state");
    assert.equal(b.dom.byId("ps-close").disabled, false);
    if (outcome === "success") resolve();
    else reject(Object.assign(new Error(outcome === "cancel" ? "Share canceled" : "disk full"), { name: outcome === "cancel" ? "AbortError" : "Error" }));
    await pending;
    // A dismissed share sheet is the player's choice, never "Download failed" (#5040).
    assert.equal(b.dom.byId("ps-message").textContent,
      outcome === "success" ? "PNG download requested." : outcome === "cancel" ? "Download cancelled." : "Download failed: disk full");
    await b.api.exportPhoto();
    assert.equal(calls, 2, "settlement allows a later export after success, cancellation, or failure");
  }
});

test("library DOWNLOAD shares the in-flight guard with PNG export and permits retry after a cancelled share", async () => {
  let reject, calls = 0;
  const held = new Promise((resolve, no) => { reject = no; });
  const b = boot({ nativeDownload: { viable: () => true, isCancelled: (e) => e.name === "AbortError",
    saveBlob: () => { calls++; return calls === 1 ? held : Promise.resolve(); } } });
  b.api.open({ source: "garage" }); await b.api.capture(); await b.api.savePhoto();
  const row = b.dom.byId("ps-library").children[0];
  const download = row.children.find((child) => child.textContent === "DOWNLOAD");
  download.click(); download.click();
  await b.api.exportPhoto();
  assert.equal(calls, 1, "library double taps and the PNG action cannot overlap native sharing");
  assert.equal(b.dom.byId("ps-close").disabled, false);
  reject(Object.assign(new Error("Share canceled"), { name: "AbortError" })); await turn();
  assert.equal(b.dom.byId("ps-message").textContent, "Download cancelled.");
  download.click(); await turn();
  assert.equal(calls, 2);
  assert.match(b.dom.byId("ps-message").textContent, /Photo download requested/);
});

test("closing and reopening during a photo export stays usable and ignores stale completion feedback", async () => {
  let finish, calls = 0;
  const held = new Promise((resolve) => { finish = resolve; });
  const b = boot({ nativeDownload: { viable: () => true, isCancelled: (e) => e.name === "AbortError",
    saveBlob: () => { calls++; return calls === 1 ? held : Promise.resolve(); } } });
  b.api.open({ source: "garage" }); await b.api.capture();
  const pending = b.api.exportPhoto(); await turn();
  b.api.close(false); b.api.open({ source: "garage" }); await b.api.capture();
  const message = b.dom.byId("ps-message").textContent;
  await b.api.exportPhoto();
  assert.equal(calls, 1, "the original chooser remains the in-flight download across reopen");
  finish(); await pending;
  assert.equal(b.dom.byId("ps-message").textContent, message);
  assert.equal(b.api.state().busy, false);
  await b.api.exportPhoto();
  assert.equal(calls, 2);
});
test("#3656: a live view below native resolution captures at renderScale 1, then restores the live scale", async () => {
  const b = boot(), scales = [];
  let scale = 0.5;   // the governor / a phone's title scene runs the backing store at half size
  const backing = () => ({ width: Math.round(1600 * scale), height: Math.round(900 * scale) });
  b.G.gfx.getRenderScale = () => scale;
  b.G.gfx.setRenderScale = (s) => { if (Math.abs(s - scale) < 0.02) return false; scale = s; scales.push(s); return true; };
  b.G.gfx.capturePixels = () => { const { width, height } = backing(); b.order.push("read@" + scale); return Promise.resolve({ width, height, data: new Uint8ClampedArray(width * height * 4) }); };
  b.api.open({ source: "race" }); assert.equal(await b.api.capture(), true);
  assert.deepEqual(b.order.slice(-2), ["draw", "read@1"], "the shot is drawn and read at full scale");
  const st = b.api.state();
  assert.deepEqual([st.width, st.height], [1600, 900], "photo = the full backing size, not the 800 x 450 live store");
  assert.deepEqual(scales, [1, 0.5]); assert.equal(scale, 0.5, "the live view keeps its scale");
  // A failed read still restores the live scale.
  b.G.gfx.capturePixels = () => Promise.reject(new Error("lost"));
  b.G.canvas.width = 0; scales.length = 0;
  assert.equal(await b.api.capture(), false);
  assert.deepEqual(scales, [1, 0.5]); assert.equal(scale, 0.5);
});
test("valid raw pixels finish capture even while software presentation is pending", async () => {
  const b = boot(); let rejectPresent;
  b.G.gfx.softPresent = () => true;
  b.G.gfx.invalidateSoftPresent = () => b.order.push("invalidate");
  b.G.gfx.awaitSoftPresent = () => { b.order.push("wait"); return new Promise((_, reject) => { rejectPresent = reject; }); };
  b.api.open(); const pending = b.api.capture();
  assert.deepEqual(b.order.slice(-4), ["invalidate", "wait", "draw", "read"]);
  const early = await Promise.race([pending, new Promise((resolve) => setImmediate(() => resolve("pending")))]);
  rejectPresent(new Error("2D blit timed out"));
  assert.equal(await pending, true);
  assert.equal(early, true);
  assert.deepEqual(b.canvasOps[0], ["pixels", 123]);
  assert.equal(b.order.at(-1), "read");
});
test("failed raw readback waits for the software canvas before copying it", async () => {
  const b = boot(), soft = b.dom.byId("game-soft");
  let present;
  soft.width = 160; soft.height = 90;
  b.G.gfx.softPresent = () => true;
  b.G.gfx.awaitSoftPresent = () => new Promise((resolve) => { present = resolve; });
  b.G.gfx.capturePixels = () => Promise.reject(new Error("No readback target"));
  b.api.open();
  const pending = b.api.capture();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(b.canvasOps.length, 0);
  present();
  assert.equal(await pending, true);
  assert.equal(b.canvasOps[0][0], "draw");
});
test("a backend without readback falls back to an immediate canvas copy", async () => {
  const b = boot(); b.G.canvas.width = 160; b.G.canvas.height = 90;
  b.G.gfx.capturePixels = () => { b.order.push("read-unavailable"); return Promise.reject(new Error("No readback target")); };
  b.api.open(); assert.equal(await b.api.capture(), true);
  assert.deepEqual(b.order.slice(-3), ["draw", "read-unavailable", "draw"]);
  assert.equal(b.canvasOps[0][0], "draw");
});
test("closing while readback is pending prevents an obsolete capture entering a reopened studio", async () => {
  let resolve; const b = boot({ readback: new Promise((r) => { resolve = r; }) });
  b.api.open(); const pending = b.api.capture(); b.api.close(false); b.api.open({ source: "garage" });
  resolve({ width: 160, height: 90, data: new Uint8ClampedArray(160 * 90 * 4) });
  assert.equal(await pending, false); assert.equal(b.api.state().captured, false); assert.equal(b.api.state().busy, false);
});
test("Done frees an instant read before the next capture, even without another present", async () => {
  const b = boot(), reads = [], cancelled = [];
  let queued = null;
  b.G.gfx.capturePixels = owner => {
    if (queued) return Promise.reject(new Error("capture already pending"));
    return new Promise(resolve => { queued = { owner, resolve }; reads.push(queued); });
  };
  b.G.gfx.cancelCapture = (_msg, owner) => {
    cancelled.push(owner);
    if (queued?.owner === owner) queued = null;
  };
  b.api.open();
  const first = b.api.capture();
  assert.equal(!!b.dom.byId("ps-body").inert, false, "instant capture does not use the sampled pass");
  b.dom.byId("ps-close").click();
  b.api.open({ source: "garage" });
  const second = b.api.capture();
  assert.equal(reads.length, 2, "the reopened visit has a queue slot before either read completes");
  assert.deepEqual(cancelled, [reads[0].owner]);
  assert.notEqual(reads[0].owner, reads[1].owner);
  const pixels = { width: 4, height: 2, data: new Uint8ClampedArray(32) };
  reads[0].resolve(pixels);
  assert.equal(await first, false);
  assert.equal(b.api.state().busy, true);
  assert.equal(b.api.state().captured, false);
  b.dom.byId("ps-close").click();
  assert.deepEqual(cancelled, reads.map(read => read.owner), "the old completion did not clear the second read's cancellation");
  assert.equal(await second, false);
  b.api.open({ source: "garage" });
  const third = b.api.capture();
  queued.resolve(pixels);
  assert.equal(await third, true);
});
// The built track has no name or id of its own: both live on its def. A race photo read G.track.name, so its
// heading fell back to "Race photo" and its postcard title to "GARAGE".
test("a race photo is headed with the circuit's name", async () => {
  const b = boot();
  b.api.open(); await turn();
  assert.equal(b.dom.byId("ps-context").textContent, "Monza");
  b.G.track = { total: 1000, def: { id: "spa" } };
  b.api.close(false); b.api.open(); await turn();
  assert.equal(b.dom.byId("ps-context").textContent, "spa", "a def with no name falls back to its id");
});
test("a delayed save retains its original photo and cannot clear a reopened capture's busy state", async () => {
  let encode, read;
  const b = boot({ encode: (cb) => { encode = cb; } });
  b.api.open({ metadata: { title: "Old Monza photo" } }); await b.api.capture();
  const saved = b.api.savePhoto();
  b.api.close(false); b.api.open({ source: "garage", metadata: { title: "New garage" } }); await turn();
  b.G.gfx.capturePixels = () => new Promise((r) => { read = r; });
  const captured = b.api.capture();
  encode(new Blob(["old photo"], { type: "image/jpeg" })); await saved;
  assert.equal(b.api.state().busy, true, "old finally cannot enable a new operation's buttons");
  assert.match(b.dom.byId("ps-message").textContent, /Capturing/);
  assert.equal(b.dom.byId("ps-library").children[0].children[1].textContent, "Old Monza photo", "current visit displays the completed save");
  read({ width: 160, height: 90, data: new Uint8ClampedArray(160 * 90 * 4) }); await captured;
  b.api.close(false); b.api.open({ source: "garage" }); await turn();
  assert.equal(b.dom.byId("ps-library").children[0].children[1].textContent, "Old Monza photo", "persisted entry retains its initiating context");
});
test("garage camera snapshot is restored and a borrowed FreeCam returns only on normal exit", () => {
  const manual = boot({ garageSpin: false }); manual.api.open({ source: "garage" });
  assert.equal(manual.order.includes("shot:hero"), false);
  const garage = boot(); garage.api.open({ source: "garage" });
  assert.ok(garage.order.includes("shot:hero")); garage.api.close(true);
  assert.deepEqual(plain(garage.restored()), { az: 1, spin: true }); assert.equal(garage.closed(), 0);
  const prior = { open: true, speed: 25, roll: 5, lens: "flyby", eye: [1, 2, 3], target: [4, 5, 6], fov: 40 };
  const b = boot({ priorCamera: prior }); b.api.open(); b.api.close(true);
  assert.equal(b.restored(), prior); assert.equal(b.closed(), 0);
  b.api.open(); b.api.close(false); assert.equal(b.closed(), 1, "lifecycle teardown must hand ownership back to the game");
});
test("pre-existing photo mode keeps its pose on normal exit", () => {
  const b = boot({ priorPhoto: true }); b.api.open(); b.photoState.cam.pos[0] = 99; b.api.close(true);
  assert.equal(b.photoState.mode, true); assert.deepEqual(b.photoState.cam.pos, [1, 2, 3]);
});
test("DONE paints a busy state before restoring the scene (Escape door stays live)", () => {
  const frames = [], events = [];
  const b = boot({ requestAnimationFrame: (fn) => frames.push(fn) });
  b.api.open({ source: "garage", back: () => {
    events.push(b.dom.document.body.classList.contains("photo-studio-open") ? "class-on" : "class-off");
    events.push(b.dom.byId("photo-studio").hidden ? "hidden" : "visible");
    events.push("restored");
  } });
  b.api.close(true);
  assert.equal(b.api.state().busy, true);
  assert.equal(b.dom.byId("ps-close").disabled, false, "DONE stays the Escape door while CLOSING… paints");
  assert.equal(b.dom.byId("ps-close").textContent, "CLOSING…");
  assert.equal(b.dom.byId("ps-body").getAttribute("aria-busy"), "true");
  assert.equal(b.dom.byId("photo-studio").hidden, false, "studio stays up so CLOSING… can paint");
  assert.ok(b.dom.document.body.classList.contains("photo-studio-open"));
  assert.deepEqual(events, []);
  assert.equal(b.order.includes("restore"), false);
  // A second DONE/Escape during CLOSING… must no-op (st.closing guard), not hang.
  b.api.close(true);
  assert.equal(frames.length, 1, "a second close while closing does not queue another restore");
  frames.shift()();
  assert.equal(b.order.includes("restore"), true);
  assert.deepEqual(events, ["class-off", "hidden", "restored"], "portrait rotate-device can read display after photo-studio-open is gone");
  assert.equal(b.dom.byId("photo-studio").hidden, true);
  assert.equal(b.api.state().busy, false);
  assert.equal(b.dom.byId("ps-close").textContent, "DONE");
});
test("DONE waits until after the caller's first restored paint before focusing", async () => {
  const frames = [], events = [], b = boot({ requestAnimationFrame: (fn) => frames.push(fn) });
  const overlay = b.dom.byId("overlay"), opener = b.dom.document.createElement("button"); overlay.appendChild(opener);
  const nativeFocus = opener.focus; let visible = true;
  opener.focus = () => { events.push(overlay.inert || !visible ? "blocked" : "focused"); if (!overlay.inert && visible) nativeFocus(); };
  opener.focus(); events.length = 0;
  b.api.open({ source: "home", back: () => queueMicrotask(() => { overlay.inert = false; events.push("isolated"); }) });
  overlay.inert = true; visible = false; b.api.close(true);
  assert.equal(b.dom.byId("ps-close").textContent, "CLOSING…");
  frames.shift()();
  await Promise.resolve();
  assert.deepEqual(events, ["isolated"], "the microtask settles isolation while visibility still prevents focus");
  assert.equal(b.dom.document.activeElement === b.dom.byId("ps-close"), true);
  frames.shift()();
  assert.deepEqual(events, ["isolated"], "the first frame must not focus while visibility remains hidden");
  assert.equal(frames.length, 1, "only one further frame is scheduled");
  visible = true; events.push("visible"); while (frames.length) frames.shift()();
  assert.deepEqual(events, ["isolated", "visible", "focused"]); assert.equal(b.dom.document.activeElement === opener, true);
});
test("queued opener focus cannot steal focus from a reopened Studio or a detached caller", () => {
  const frames = [], b = boot({ requestAnimationFrame: (fn) => frames.push(fn) });
  const opener = b.dom.document.createElement("button"); b.dom.document.body.appendChild(opener); opener.focus();
  b.api.open({ source: "home" }); b.api.close(true); frames.shift()(); frames.shift()(); b.api.open({ source: "garage" });
  while (frames.length) frames.shift()();
  assert.equal(b.dom.document.activeElement === b.dom.byId("ps-close"), true, "reopening between frames cancels opener focus");
  b.api.close(false); opener.focus(); b.api.open({ source: "home" }); b.api.close(true); frames.shift()();
  b.api.open({ source: "garage" }); b.api.close(false); b.dom.byId("overlay").focus();
  while (frames.length) frames.shift()();
  assert.equal(b.dom.document.activeElement === b.dom.byId("overlay"), true, "a new generation invalidates focus even after it closes");
  b.api.close(false); opener.focus(); b.api.open({ source: "home" }); b.api.close(true); frames.shift()(); opener.remove();
  while (frames.length) frames.shift()();
  assert.equal(b.dom.document.activeElement === b.dom.byId("ps-close"), true, "a detached opener is no longer a focus target");
});
test("#6259: a control focused while the restore is queued keeps focus over the opener", () => {
  const frames = [], b = boot({ requestAnimationFrame: (fn) => frames.push(fn) });
  const overlay = b.dom.byId("overlay"), opener = b.dom.document.createElement("button"), sibling = b.dom.document.createElement("button");
  overlay.appendChild(opener); overlay.appendChild(sibling); opener.focus();
  b.api.open({ source: "home", back: () => {} }); b.api.close(true);
  frames.shift()(); frames.shift()(); // DONE's frame, then the restore's first frame
  assert.equal(frames.length, 1, "the opener restore is still queued");
  sibling.focus();
  while (frames.length) frames.shift()();
  assert.equal(b.dom.document.activeElement === sibling, true, "the newer focus wins over the deferred opener restore");
  opener.focus(); b.api.open({ source: "home", back: () => {} }); b.api.close(true);
  while (frames.length) frames.shift()();
  assert.equal(b.dom.document.activeElement === opener, true, "with no newer focus the opener is still restored");
});
test("an import finishing after close is discarded and its bitmap is released", async () => {
  let resolve, disposed = 0;
  const b = boot({ bitmap: () => new Promise((r) => { resolve = r; }) }); b.api.open({ source: "garage" });
  const file = b.dom.byId("ps-import"); file.files = [{ type: "image/jpeg", size: 1000 }]; file.dispatchEvent({ type: "change" });
  b.api.close(false); b.api.open({ source: "garage" });
  resolve({ width: 1024, height: 768, close: () => disposed++ }); await turn();
  assert.equal(disposed, 1); assert.equal(b.api.state().captured, false); assert.equal(b.api.state().busy, false);
});
test("missing IndexedDB uses a visit-only library and localStorage quota failure remains recoverable", async () => {
  const b = boot({ storageFull: true }); b.api.open({ source: "garage" }); await b.api.capture(); await b.api.savePhoto();
  assert.match(b.dom.byId("ps-message").textContent, /this visit/);
  assert.equal(b.dom.byId("ps-library").children.length, 1);
  assert.equal(b.PS.setBackground("data:image/jpeg;base64,ZmFrZQ=="), false);
  assert.equal(b.PS.setBackground("javascript:alert(1)"), false);
  assert.equal(b.api.state().busy, false);
});

test("IndexedDB open that never settles times out so SAVE keeps a visit photo (#14979)", async () => {
  const timers = [];
  const hung = { open() { return {}; } };
  const b = boot({
    indexedDB: hung,
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: (id) => { timers[id - 1] = null; },
  });
  b.api.open({ source: "garage" }); await b.api.capture();
  const saving = b.api.savePhoto();
  assert.equal(b.api.state().busy, true);
  const flush = () => { for (const fn of timers.splice(0)) if (fn) fn(); };
  for (let i = 0; i < 8 && b.api.state().busy; i++) { flush(); await turn(); }
  await saving;
  assert.equal(b.api.state().busy, false);
  const listing = b.PS.album();
  for (let i = 0; i < 8; i++) { flush(); await turn(); }
  const album = await listing;
  assert.equal(album.length, 1);
  assert.equal(b.dom.byId("ps-message").textContent.includes("this visit"), true);
});

test("a late IndexedDB success after the photo open timeout closes the orphan handle (#14979)", async () => {
  const timers = [];
  let request;
  const ctx = vm.createContext({
    indexedDB: { open() { request = {}; return request; } },
    setTimeout(fn) { timers.push(fn); return timers.length; },
    clearTimeout() {},
    Blob, setImmediate, queueMicrotask,
  });
  vm.runInContext(librarySource, ctx, { filename: absSrc("js/ui/photo-library.js") });
  const pending = ctx.PhotoLibrary.library("list", null, []);
  timers.shift()();
  await assert.rejects(pending, /unavailable/);
  const db = { closes: 0, close() { this.closes++; } };
  request.result = db;
  request.onsuccess();
  assert.equal(db.closes, 1);
});

test("the menu background goes through GameStore's raw lane and reads back the same text (#5023)", () => {
  const b = boot(), img = "data:image/jpeg;base64,ZmFrZQ==";
  assert.equal(b.PS.setBackground(img), true);
  assert.equal(b.storage.get("apex26.photoBackground"), img, "stored bare, never JSON-quoted");
  assert.equal(b.PS.background(), img);
  assert.equal(b.PS.setBackground(""), true);
  assert.equal(b.storage.has("apex26.photoBackground"), false);
});

test("menu background has separate landscape and portrait slots (#7157)", () => {
  const b = boot(), L = "data:image/jpeg;base64,TEFORA==", P = "data:image/jpeg;base64,UE9SVA==";
  // One home since #7444: the stub owns the slots; the body re-exports none of them.
  for (const k of ["background", "setBackground", "slotFor", "crop", "filename"]) assert.equal(b.Body[k], undefined, k);
  for (const PS of [b.PS]) {
    b.storage.clear();
    b.PS.setBackground(L, "landscape"); PS.setBackground(P, "portrait");
    assert.equal(PS.background("landscape"), L); assert.equal(PS.background("portrait"), P);
    assert.equal(b.storage.get("apex26.photoBackground"), L, "the old key stays the landscape slot");
    assert.equal(b.storage.get("apex26.photoBackgroundPortrait"), P);
    PS.setBackground("", "portrait");
    assert.equal(PS.background("landscape"), L, "clearing portrait leaves landscape");
    assert.equal(PS.background("portrait"), "");
    b.storage.clear(); b.storage.set("apex26.photoBackground", L);
    assert.equal(PS.background("landscape"), L, "a pre-slot save reads as landscape");
  }
  b.storage.clear(); b.PS.setBackground(L, "landscape"); b.PS.setBackground(P, "portrait");
  b.api.state(); // no-arg read follows orientation, falling back to the other slot
  assert.equal(b.PS.background(), L);   // no innerHeight in the VM: landscape
  b.PS.setBackground("", "landscape");
  assert.equal(b.PS.background(), P, "empty landscape falls back to portrait");
});

test("background() follows the layout viewport, not a stale innerWidth/innerHeight pair (#15225)", () => {
  const L = "data:image/jpeg;base64,TEFORA==", P = "data:image/jpeg;base64,UE9SVA==";
  const b = boot(), root = b.dom.document.documentElement;
  const layout = (w, h) => { for (const [k, v] of [["clientWidth", w], ["clientHeight", h]]) Object.defineProperty(root, k, { value: v, configurable: true }); };
  b.PS.setBackground(L, "landscape"); b.PS.setBackground(P, "portrait");
  b.win.innerWidth = 393; b.win.innerHeight = 852;
  layout(852, 393); assert.equal(b.PS.background(), L);
  layout(393, 852); b.win.innerWidth = 852; b.win.innerHeight = 393;
  assert.equal(b.PS.background(), P);
  layout(0, 0); assert.equal(b.PS.background(), L, "no layout size: the window sizes answer");
});

test("portrait orientation: no-arg read, slot choice, CLEAR and a failed write (#7157)", async () => {
  const L = "data:image/jpeg;base64,TEFORA==", P = "data:image/jpeg;base64,UE9SVA==";
  const b = boot(); b.win.innerWidth = 393; b.win.innerHeight = 852;
  b.PS.setBackground(L, "landscape");
  assert.equal(b.PS.background(), L, "portrait falls back to landscape while its own slot is empty");
  b.PS.setBackground(P);   // no slot: the current (portrait) orientation
  assert.equal(b.storage.get("apex26.photoBackgroundPortrait"), P);
  assert.equal(b.PS.background(), P); assert.equal(b.storage.get("apex26.photoBackground"), L);
  assert.equal(b.PS.slotFor(0.8), "portrait"); assert.equal(b.PS.slotFor(16 / 9), "landscape"); assert.equal(b.PS.slotFor(1), "portrait", "square follows orientation");
  b.PS.setBackground("");   // clears only the portrait slot
  assert.equal(b.PS.background("portrait"), ""); assert.equal(b.PS.background("landscape"), L);
  // a failed write (quota) keeps the other slot and reports plainly
  const full = boot({ storageFull: true }); full.storage.set("apex26.photoBackground", L);
  assert.equal(full.PS.setBackground(P, "portrait"), false);
  assert.equal(full.storage.get("apex26.photoBackground"), L);
  // CLEAR PORTRAIT BACKGROUND leaves Landscape available as a fallback
  const c = boot(); c.win.innerWidth = 393; c.win.innerHeight = 852; c.storage.set("apex26.photoBackground", L); c.storage.set("apex26.photoBackgroundPortrait", P);
  c.api.open({ source: "garage" }); c.dom.byId("ps-clear-portrait").click();
  assert.match(c.dom.byId("ps-message").textContent, /^Portrait menu background cleared\..*Landscape/);
  assert.equal(c.dom.byId("ps-clear-portrait").hidden, true);
  assert.equal(c.dom.byId("ps-clear-landscape").hidden, false);
  assert.equal(c.storage.has("apex26.photoBackgroundPortrait"), false); assert.equal(c.storage.get("apex26.photoBackground"), L);
});

test("an untouched frame follows the window, and a tall photo sets the portrait menu background (#8866)", async () => {
  const IMG = "data:image/jpeg;base64,ZmFrZQ==";
  const portraitWin = (b) => { b.win.innerWidth = 393; b.win.innerHeight = 852; };
  const landscapeWin = (b) => { b.win.innerWidth = 852; b.win.innerHeight = 393; };
  const pick = (b, value) => { const frame = b.dom.byId("ps-aspect"); frame.value = value; frame.dispatchEvent({ type: "change" }); };
  const tallPixels = { width: 600, height: 1300, data: new Uint8ClampedArray(600 * 1300 * 4) };
  const use = async (b) => {
    assert.equal(await b.api.capture(), true);
    b.dom.byId("ps-background").click();
    return {
      aspect: b.api.state().aspect,
      applies: b.dom.byId("ps-background-slot").textContent,
      message: b.dom.byId("ps-message").textContent,
      landscape: b.storage.get("apex26.photoBackground") || "",
      portrait: b.storage.get("apex26.photoBackgroundPortrait") || "",
    };
  };

  // Full scene keeps the phone's own tall frame (600x1300), which slotFor sends to portrait.
  const tall = boot({ readback: tallPixels }); portraitWin(tall); tall.api.open({ source: "garage" });
  const def = await use(tall);
  assert.equal(def.aspect, "scene");
  assert.equal(tall.dom.byId("ps-aspect").value, "scene");
  assert.equal(def.applies, "Applies to Portrait menus.");
  assert.equal(def.message, "Portrait menu background set.");
  assert.equal(def.landscape, "");
  assert.equal(def.portrait, IMG);

  const wide = boot(); landscapeWin(wide); wide.api.open({ source: "garage" });
  const land = await use(wide);
  assert.equal(land.aspect, "wide");
  assert.equal(land.message, "Landscape menu background set.");
  assert.equal(land.landscape, IMG);
  assert.equal(land.portrait, "");

  const picked = boot({ readback: tallPixels }); portraitWin(picked); picked.api.open({ source: "garage" });
  pick(picked, "wide");
  const honoured = await use(picked);
  assert.equal(honoured.aspect, "wide");
  assert.equal(honoured.applies, "Applies to Landscape menus.");
  assert.equal(honoured.message, "Landscape menu background set.");
  assert.equal(honoured.landscape, IMG);
  assert.equal(honoured.portrait, "");
  picked.api.close(false); picked.api.open({ source: "garage" });
  assert.equal(picked.api.state().aspect, "wide", "a frame the player picks stays");

  const saved = boot(); portraitWin(saved); saved.api.open({ source: "garage" });
  pick(saved, "wide");
  assert.equal(await saved.api.capture(), true);
  await saved.api.savePhoto();
  saved.dom.byId("ps-library").children[0].children.find((el) => el.textContent.endsWith("MENU BACKGROUND")).click();
  assert.equal(saved.dom.byId("ps-message").textContent, "Landscape menu background set.");
  assert.equal(saved.storage.get("apex26.photoBackground"), IMG);
  assert.equal(saved.storage.has("apex26.photoBackgroundPortrait"), false);

  const spin = boot(); portraitWin(spin); spin.api.open({ source: "garage" });
  assert.equal(spin.api.state().aspect, "scene");
  spin.api.close(false); landscapeWin(spin); spin.api.open({ source: "garage" });
  assert.equal(spin.api.state().aspect, "wide", "an untouched frame follows a rotate");

  const upright = boot({ bitmap: async () => ({ width: 800, height: 1000, close() {} }) });
  portraitWin(upright); upright.api.open({ source: "garage" });
  const tallFile = upright.dom.byId("ps-import");
  tallFile.files = [{ type: "image/jpeg", size: 1000 }];
  tallFile.dispatchEvent({ type: "change" });
  await turn();
  assert.equal(upright.api.state().aspect, "scene");
  assert.equal(upright.api.state().width, 800);
  assert.equal(upright.api.state().height, 1000);
  upright.dom.byId("ps-background").click();
  assert.equal(upright.dom.byId("ps-message").textContent, "Portrait menu background set.");
  assert.equal(upright.storage.get("apex26.photoBackground") || "", "");
  assert.equal(upright.storage.get("apex26.photoBackgroundPortrait"), IMG);

  // A landscape import on a tall phone still follows the photo, not the window.
  const imported = boot(); portraitWin(imported); imported.api.open({ source: "garage" });
  const file = imported.dom.byId("ps-import");
  file.files = [{ type: "image/jpeg", size: 1000 }];
  file.dispatchEvent({ type: "change" });
  await turn();
  assert.equal(imported.api.state().aspect, "wide");
  imported.dom.byId("ps-background").click();
  assert.equal(imported.dom.byId("ps-message").textContent, "Landscape menu background set.");
  assert.equal(imported.storage.get("apex26.photoBackground"), IMG);
  assert.equal(imported.storage.get("apex26.photoBackgroundPortrait") || "", "");
});

// #12508: a stored row's MENU BACKGROUND reads the full-size image asynchronously.
test("stored-photo MENU BACKGROUND ignores a stale read, runs one read per tap burst, and never saves the thumb", async () => {
  const reads = [];
  const fake = (action, id) => {
    if (action === "list") return Promise.resolve([{ id: 7, at: 1, title: "Stored", thumb: "data:thumb", aspect: 16 / 9 }]);
    if (action === "background") return new Promise((resolve, reject) => reads.push({ id, resolve, reject }));
    return Promise.resolve(null);
  };
  const boot1 = async () => {
    const b = boot({ homeScene: "garage", library: fake }); b.api.open({ source: "garage" }); await turn();
    const button = b.dom.byId("ps-library").children[0].children.find((el) => el.textContent.endsWith("MENU BACKGROUND"));
    return { b, button };
  };
  const unchanged = (b, why) => {
    assert.equal(b.PS.background() || "", "", why + ": no background write");
    assert.equal(b.storage.has("apex26.photoBackground"), false, why);
    assert.equal(b.scene.value, "garage", why + ": Home scene untouched");
  };

  // (1) The studio closes and reopens while the read is pending: the late result is dropped.
  let { b, button } = await boot1();
  reads.length = 0; button.click();
  b.api.close(false); b.api.open({ source: "garage" }); await turn();
  b.dom.byId("ps-message").textContent = "";
  reads[0].resolve("data:image/jpeg;base64,FULL"); await turn();
  unchanged(b, "late read after a generation bump");
  assert.equal(b.dom.byId("ps-message").textContent, "", "nothing spoken into the reopened studio");

  // (2) Two taps while a read is pending: one read, one write.
  ({ b, button } = await boot1());
  reads.length = 0; button.click(); button.click();
  assert.equal(reads.length, 1, "a double tap runs one read");
  reads[0].resolve("data:image/jpeg;base64,FULL"); await turn();
  assert.equal(b.PS.background(), "data:image/jpeg;base64,FULL");
  assert.equal(b.dom.byId("ps-message").textContent, "Landscape menu background set.");
  button.click(); assert.equal(reads.length, 2, "the guard clears once the read settles");

  // (3) A rejected or empty read never falls back to the low-res thumb.
  for (const fail of [(r) => r.reject(new Error("IDB gone")), (r) => r.resolve(null)]) {
    ({ b, button } = await boot1());
    reads.length = 0; button.click(); fail(reads[0]); await turn();
    unchanged(b, "failed read");
    assert.equal(b.dom.byId("ps-message").textContent, "Full-size photo unavailable. The menu background is unchanged.");
  }
});

test("a captured or saved photo selects its own Home scene after the image is stored", async () => {
  for (const full of [false, true]) {
    const b = boot({homeScene: "garage", storageFull: full});
    b.api.open({source: "garage"}); await b.api.capture();
    b.dom.byId("ps-background").click();
    assert.equal(b.scene.value, full ? "garage" : "photo");
    assert.equal(!!b.PS.background(), !full);
    b.scene.value = "garage";
    await b.api.savePhoto();
    const bg = b.dom.byId("ps-library").children[0].children.find(el => el.textContent.endsWith("MENU BACKGROUND"));
    bg.click();
    assert.equal(b.scene.value, full ? "garage" : "photo");
  }
});

for (const [resolution, width, height] of [["normal", 1920, 1080], ["4k", 3840, 2160]]) test(`${resolution} garage capture renders at the selected size and releases it before export`, async () => {
  const b = boot(), sizes = [];
  Object.assign(b.G.gfx, {width: 800, height: 450, setPhotoCaptureSize(size) { sizes.push(size); },
    capturePixels() { const size = sizes.at(-1); return { ...size, data: new Uint8ClampedArray(size.width * size.height * 4) }; }});
  b.api.open({source: "garage"});
  const select = b.dom.byId("ps-resolution"); select.value = resolution; b.dom.dispatch(select, {type:"change"});
  assert.equal(await b.api.capture(), true);
  assert.deepEqual([sizes[0].width, sizes[0].height, sizes[1]], [width,height,null]);
  assert.deepEqual([b.api.state().width,b.api.state().height], [width,height]);
  await b.api.exportPhoto(); assert.equal(b.downloads.length,1);
});

for (const initialScale of [1, 0.6]) test(`first Home capture transfers the garage scale owner before rendering (${initialScale})`, async () => {
  let garageOwner, scale = initialScale, size = null;
  const b = boot({ prepareCapture: () => garageOwner.endGarageRes(), renderSample: () => garageOwner.endGarageRes() });
  Object.assign(b.G.gfx, {
    isMobile: true, getRenderScale: () => scale, setRenderScale: value => { scale = value; },
    setPhotoCaptureSize: value => { size = value; },
    capturePixels: () => ({ width: b.G.gfx.width, height: b.G.gfx.height,
      data: new Uint8ClampedArray(b.G.gfx.width * b.G.gfx.height * 4) }),
  });
  Object.defineProperties(b.G.gfx, {
    width: { get: () => Math.round((size?.width || 852) * scale) },
    height: { get: () => Math.round((size?.height || 393) * scale) },
  });
  // Execute the real garage owner, including its saved pre-garage scale.
  const cameraSource = fs.readFileSync(new URL("../../js/garage/setup-camera.js", import.meta.url), "utf8");
  garageOwner = vm.createContext({ gfx: b.G.gfx, G: { store: { get: () => "auto" } }, UiScale: { defaultResMode: () => "auto" } });   // AUTO keeps the garage pin (#15768)
  const ownerStart = cameraSource.indexOf("const GARAGE_PHONE_SCALE");
  vm.runInContext(cameraSource.slice(ownerStart, cameraSource.indexOf("// Panel coverage")), garageOwner,
    { filename: absSrc("js/garage/setup-camera.js"), lineOffset: cameraSource.slice(0, ownerStart).split("\n").length - 1 });
  garageOwner.pinGarageRes();
  b.api.open({ source: "home" });
  for (const [id, value] of [["ps-resolution", "4k"], ["ps-aspect", "scene"]]) {
    const row = b.dom.byId(id); row.value = value; b.dom.dispatch(row, { type: "change" });
  }
  assert.equal(await b.api.capture(), true);
  assert.deepEqual([b.api.state().width, b.api.state().height], [3840, 1771]);
  assert.equal(size, null, "capture releases its backing override");
  assert.equal(scale, initialScale, "restore the pre-garage scale, not the discarded garage pin");
  garageOwner.endGarageRes(); // the following ordinary Home photo frame
  assert.equal(scale, initialScale, "the released owner cannot change the following frame");
  b.api.close(false);
  garageOwner.pinGarageRes(); // ordinary Home garage resumes its own budget
  assert.equal(scale, Math.min(initialScale, 0.72));
  garageOwner.endGarageRes();
  assert.equal(scale, initialScale);
});

test("Home photo uses the same native framing at full and half render scale", async () => {
  const b = boot();
  let scale = 1, captureSize;
  Object.defineProperties(b.G.gfx, {
    width: { get: () => Math.round(390 * scale) },
    height: { get: () => Math.round(845 * scale) },
  });
  Object.assign(b.G.gfx, {
    getRenderScale: () => scale,
    setRenderScale: value => { scale = value; },
    setPhotoCaptureSize: size => { captureSize = size; },
    capturePixels() {
      const { width, height } = captureSize;
      return { width, height, data: new Uint8ClampedArray(width * height * 4) };
    },
  });
  b.api.open({ source: "home" });
  const dimensions = () => [b.api.state().width, b.api.state().height];
  assert.equal(await b.api.capture(), true);
  const native = dimensions();
  scale = 0.5;
  assert.equal(await b.api.capture(), true);
  assert.deepEqual(dimensions(), native);
  assert.equal(scale, 0.5);
  assert.equal(captureSize, null);
});

test("multi-sample 4K captures use a fresh draw for each sample and retain the selected resolution", async () => {
  const sizes = [];
  let freshDraws = 0;
  const b = boot({
    setTimeout(fn, ms) { if (!ms) queueMicrotask(fn); return 1; },
    renderSample(pass) { pass.project(new Float32Array(16), new Float32Array(16), 3840, 2); },
  });
  Object.assign(b.G.gfx, {
    width: 1920, height: 1, setPhotoCaptureSize(size) { sizes.push(size); },
    renderCaptureFrame(draw) { freshDraws++; draw(); return true; },
    capturePixels() {
      const size = sizes.at(-1);
      return { ...size, data: new Uint8ClampedArray(size.width * size.height * 4) };
    },
  });
  b.api.open({ source: "garage" });
  const select = b.dom.byId("ps-resolution"); select.value = "4k"; b.dom.dispatch(select, { type: "change" });
  const frame = b.dom.byId("ps-aspect"); frame.value = "scene"; b.dom.dispatch(frame, { type: "change" });
  chooseSamples(b, 8);
  assert.equal(await b.api.capture(), true);
  assert.equal(b.api.state().width, 3840);
  assert.equal(freshDraws, 8);
  assert.equal(sizes.at(-1), null);
});

test("closing an unfinished 4K capture releases its backing size once", async () => {
  const b = boot(), sizes = [];
  let finish;
  Object.assign(b.G.gfx, { width: 800, height: 450, setPhotoCaptureSize(size) { sizes.push(size); },
    capturePixels() { return new Promise(resolve => { finish = resolve; }); } });
  b.api.open();
  const select = b.dom.byId("ps-resolution"); select.value = "4k"; b.dom.dispatch(select, { type: "change" });
  const pending = b.api.capture();
  b.api.close(false);
  assert.equal(sizes.at(-1), null);
  finish({ width: 1, height: 1, data: new Uint8ClampedArray(4) });
  assert.equal(await pending, false); assert.equal(sizes.length, 2);
});

test("failed PNG encoding reports a recoverable error instead of creating a bogus download", async () => {
  const b = boot({ nullBlob: true }); b.api.open(); await b.api.capture(); await b.api.exportPhoto();
  assert.equal(b.downloads.length, 0); assert.match(b.dom.byId("ps-message").textContent, /could not be encoded/);
});

test("Studio uses canonical sheet regions and enumerated controls with a persistent capture/done footer", () => {
  const b = boot(); b.api.open();
  const panel = b.dom.byId("ps-panel"), body = b.dom.byId("ps-body");
  assert.deepEqual(panel.children.map((el) => el.className), ["sheet-head", "sheet-body pane", "sheet-foot"]);
  assert.equal(b.dom.byId("ps-close").parentElement, panel.children[2]);
  assert.equal(b.dom.byId("ps-capture").parentElement, panel.children[2]);
  assert.equal(b.dom.byId("ps-capture").classList.contains("bigbtn"), true);
  assert.equal(body.contains(b.dom.byId("ps-export")), true);
  // Each saved region must resolve on the real, lazily constructed Studio
  // DOM, including collapsed panels. The framing guide cannot be displaced.
  const reg = { window: {} };
  vm.runInNewContext(fs.readFileSync(new URL("../../js/ui/screen-regions.js", import.meta.url), "utf8"), reg, { filename: absSrc("js/ui/screen-regions.js") });
  const studio = b.dom.byId("photo-studio"), guide = b.dom.byId("ps-guide");
  for (const part of Object.values(reg.window.ScreenRegions["photo-studio"].regions)) {
    const region = studio.querySelector(part.selector);
    assert.ok(region && !region.contains(guide), part.label);
  }
  const frame = b.dom.byId("ps-aspect"); frame.value = "portrait"; b.dom.dispatch(frame, { type: "change" });
  assert.equal(b.api.state().aspect, "portrait");
  b.dom.byId("ps-aspect-row-next").click(); assert.equal(b.api.state().aspect, "scene");
  const caption = b.dom.byId("ps-postcard"); caption.value = "on"; b.dom.dispatch(caption, { type: "change" });
  assert.equal(b.api.state().postcard, true);
});
test("Studio suspends a borrowed FreeCam's guides and restores them on returning to its owner", () => {
  const b = boot({ priorCamera: { open: true } }); b.api.open();
  assert.equal(b.overlays(), false); b.api.close(true); assert.equal(b.overlays(), true);
});

test("concurrent Studio saves in separate instances keep exactly six durable photos", async () => {
  const idb = photoDb(seededPhotos(6)), a = boot({ indexedDB: idb }), b = boot({ indexedDB: idb });
  a.api.open({ metadata: { title: "Tab A" } }); b.api.open({ metadata: { title: "Tab B" } });
  await Promise.all([a.api.capture(), b.api.capture()]);
  await Promise.all([a.api.savePhoto(), b.api.savePhoto()]);
  assert.equal(idb.rows.size, 6);
  assert.equal(idb.writes, 2, "each save has one atomic write transaction");
  assert.deepEqual([...idb.rows.values()].filter((row) => /^Tab /.test(row.title)).map((row) => row.title).sort(), ["Tab A", "Tab B"]);
  assert.equal(idb.rows.has("old-0"), false); assert.equal(idb.rows.has("old-1"), false);
});
test("downloading a photo evicted by another tab refreshes the album without handing off missing bytes", async () => {
  const db = photoDb(seededPhotos(6)), sent = [];
  const a = boot({ indexedDB: db, nativeDownload: { viable: () => true, saveBlob: blob => sent.push(blob) } });
  const b = boot({ indexedDB: db });
  a.api.open(); await a.api.album();
  const rows = () => a.dom.byId("ps-library").children;
  const download = async row => {
    row.children.find(el => el.textContent === "DOWNLOAD").click();
    for (let i = 0; i < 8; i++) await turn();
  };
  const oldest = rows()[5];
  assert.equal(oldest.children[1].textContent, "Old 0");
  b.api.open({ metadata: { title: "New" } }); await b.api.capture(); await b.api.savePhoto();
  assert.equal(db.rows.has("old-0"), false);
  await download(oldest);
  assert.equal(sent.length, 0);
  assert.equal(a.dom.byId("ps-message").textContent, "This photo is no longer available.");
  assert.equal(rows()[0].children[1].textContent, "New");
  assert.equal(rows()[5].children[1].textContent, "Old 1");
  await download(rows()[5]);
  assert.equal(await sent[0].text(), "old");
});
test("saving repairs a previously oversized library in the same transaction", async () => {
  const idb = photoDb(seededPhotos(9)), b = boot({ indexedDB: idb });
  b.api.open(); await b.api.capture(); await b.api.savePhoto();
  assert.equal(idb.rows.size, 6); assert.equal(idb.writes, 1);
  assert.deepEqual([...idb.rows.keys()].filter((id) => id.startsWith("old-")).sort(), ["old-4", "old-5", "old-6", "old-7", "old-8"]);
});
test("a save after the device clock goes backward is committed and remains the newest photo", async () => {
  const future = Date.now() + 60_000;
  const idb = photoDb(seededPhotos(6).map((row) => ({ ...row, at: future + row.at })));
  const b = boot({ indexedDB: idb });
  b.api.open({ metadata: { title: "After clock adjustment" } });
  await b.api.capture(); await b.api.savePhoto();
  assert.equal(idb.rows.size, 6);
  assert.equal(idb.rows.has("old-0"), false);
  assert.equal((await b.api.album())[0].title, "After clock adjustment");
  assert.equal(b.dom.byId("ps-message").textContent, "Saved to My Photos on this device.");
});
test("save remains busy and unannounced until the write transaction commits", async () => {
  const idb = photoDb(seededPhotos(6)), b = boot({ indexedDB: idb });
  b.api.open(); await b.api.capture(); const held = idb.holdNextCommit(), saving = b.api.savePhoto(); await held;
  assert.equal(b.api.state().busy, true); assert.doesNotMatch(b.dom.byId("ps-message").textContent, /Saved to My Photos/);
  assert.deepEqual([...idb.rows.keys()], seededPhotos(6).map((p) => p.id), "request success has not changed durable rows");
  idb.releaseCommit(); await saving;
  assert.equal(b.api.state().busy, false); assert.match(b.dom.byId("ps-message").textContent, /Saved to My Photos/);
});
test("put, prune, and commit failures roll back all durable changes and retain a visit-only photo", async () => {
  for (const failure of ["put", "delete", "delete-sync", "commit"]) {
    const seed = seededPhotos(6), idb = photoDb(seed), b = boot({ indexedDB: idb });
    b.api.open(); await b.api.capture(); idb.failNext(failure); await b.api.savePhoto();
    assert.deepEqual([...idb.rows.keys()], seed.map((p) => p.id), failure + " cannot commit a partial save or prune");
    assert.match(b.dom.byId("ps-message").textContent, /Saved for this visit/);
    assert.equal(b.api.state().busy, false);
    assert.equal(b.dom.byId("ps-library").children[0].children[1].textContent, "Photo");
  }
});

test("a visit-only save survives clock rollback, reopen, and a later durable save", async () => {
  const future = Date.now() + 60_000;
  const seed = seededPhotos(6).map((p) => ({ ...p, at: future + p.at }));
  const db = photoDb(seed), b = boot({ indexedDB: db });
  const titles = () => Array.from(b.dom.byId("ps-library").children, (row) => row.children[1].textContent);
  b.api.open({ metadata: { title: "Visit photo" } });
  await b.api.capture(); db.failNext("put"); await b.api.savePhoto();
  assert.deepEqual([...db.rows.values()], seed);
  assert.equal(titles()[0], "Visit photo");
  b.api.close(false); b.api.open({ metadata: { title: "Durable photo" } });
  assert.deepEqual(Array.from(await b.api.album(), (p) => p.title), titles());
  assert.equal(titles()[0], "Visit photo");
  await b.api.capture(); await b.api.savePhoto();
  assert.deepEqual(titles().slice(0, 2), ["Durable photo", "Visit photo"]);
  assert.equal(titles().length, 6);
});

test("a failed album deletion leaves a reopened Studio's notice alone", async () => {
  const db = photoDb(seededPhotos(1)), b = boot({ indexedDB: db });
  b.api.open(); await b.api.album();
  const remove = () => { const del = b.dom.byId("ps-library").children[0].children[4]; del.click(); del.click(); };
  db.failNext("delete"); remove();
  b.api.close(false); b.api.open({ source: "garage" });
  const notice = b.dom.byId("ps-message").textContent;
  await b.api.album();
  assert.equal(b.dom.byId("ps-message").textContent, notice);
  db.failNext("delete"); remove(); await b.api.album();
  assert.equal(b.dom.byId("ps-message").textContent, "Photo could not be deleted.");
  assert.equal(db.rows.size, 1);
});

// #16435: a saved photo leaves the album only after the player is told.
const ticks = async (n = 10) => { for (let i = 0; i < n; i++) await turn(); };
const albumRows = (b) => b.dom.byId("ps-library").children;
const rowButton = (b, i, label) => albumRows(b)[i].children.find((el) => el.textContent === label);

test("DELETE asks first: one tap keeps the photo, a repaint or another DELETE disarms it (#16435)", async () => {
  const db = photoDb(seededPhotos(3)), b = boot({ indexedDB: db });
  b.api.open(); await ticks();
  const first = rowButton(b, 0, "DELETE"), second = rowButton(b, 1, "DELETE");
  first.click(); await ticks();
  assert.equal(db.rows.size, 3, "one tap leaves the photo in the album");
  assert.equal(first.textContent, "DELETE?");
  second.click(); await ticks();
  assert.equal(first.textContent, "DELETE", "one armed button at a time");
  assert.equal(second.textContent, "DELETE?"); assert.equal(db.rows.size, 3);
  await b.api.capture(); await b.api.savePhoto(); await ticks();
  assert.equal(albumRows(b).length, 4);
  assert.equal(albumRows(b).some((row) => row.children[4].textContent !== "DELETE"), false, "a repaint leaves nothing armed");
  const target = rowButton(b, 1, "DELETE");
  target.click(); await ticks(); assert.equal(db.rows.size, 4);
  target.click(); await ticks();
  assert.equal(db.rows.has("old-2"), false, "the second tap deletes that photo"); assert.equal(db.rows.size, 3);
});

test("SAVE PHOTO stores one capture once, until it is edited, deleted or captured again (#16435)", async () => {
  const db = photoDb(), b = boot({ indexedDB: db }), save = b.dom.byId("ps-save");
  const tap = async () => { save.click(); await ticks(14); };
  b.api.open(); await b.api.capture();
  save.focus(); await tap();
  assert.equal(b.dom.document.activeElement, b.dom.byId("ps-export"), "focus moves off the button that turned off");
  assert.equal(save.disabled, true); assert.equal(save.textContent, "SAVED");
  assert.equal(save.hasAttribute("data-dep-disabled"), true, "SettingDeps explains nothing: a photo was captured");
  await tap(); await b.api.savePhoto();
  assert.equal(db.rows.size, 1, "two saves of one capture leave one row");
  for (const [id, value] of [["ps-postcard", "on"], ["ps-aspect", "square"]]) {
    const row = b.dom.byId(id), before = db.rows.size; row.value = value; b.dom.dispatch(row, { type: "change" });
    assert.equal(save.disabled, false, id + " makes a new picture"); assert.equal(save.hasAttribute("data-dep-disabled"), false); assert.equal(save.textContent, "SAVE PHOTO");
    await tap(); assert.equal(db.rows.size, before + 1);
  }
  rowButton(b, 0, "DELETE").click(); rowButton(b, 0, "DELETE?").click(); await ticks();
  assert.equal(db.rows.size, 2); assert.equal(save.disabled, false, "a deleted photo can be saved again");
  await tap(); assert.equal(db.rows.size, 3);
  await b.api.capture(); assert.equal(save.disabled, false); await tap(); assert.equal(db.rows.size, 4);
});

test("a visit-only save can be tried again and leaves one copy (#16435)", async () => {
  const db = photoDb(seededPhotos(1)), b = boot({ indexedDB: db }), save = b.dom.byId("ps-save");
  b.api.open({ metadata: { title: "New" } }); await b.api.capture();
  const titles = () => Array.from(albumRows(b), (row) => row.children[1].textContent);
  for (let i = 0; i < 2; i++) {
    db.failNext("put"); save.click(); await ticks(14);
    assert.match(b.dom.byId("ps-message").textContent, /Saved for this visit/);
    assert.equal(save.disabled, false); assert.deepEqual(titles(), ["New", "Old 0"]);
  }
  save.click(); await ticks(14);
  assert.equal(db.rows.size, 2); assert.equal(save.disabled, true);
  assert.deepEqual(titles(), ["New", "Old 0"]);
});

test("a save into a full album first names the photo it removes (#16435)", async () => {
  const db = photoDb(seededPhotos(6)), b = boot({ indexedDB: db }), save = b.dom.byId("ps-save"), note = b.dom.byId("ps-message");
  const tap = async () => { save.click(); await ticks(14); };
  b.api.open(); await b.api.capture();
  save.focus(); await tap();
  assert.deepEqual([...db.rows.keys()], seededPhotos(6).map((p) => p.id), "the first tap changes nothing");
  assert.match(note.textContent, /full.*“Old 0”/);
  assert.equal(save.textContent, "REPLACE OLDEST?"); assert.equal(b.dom.document.activeElement, save);
  // Another tab removes the named photo and adds one: a different photo would go, so ask again.
  db.rows.delete("old-0"); db.rows.set("tab", { ...seededPhotos(1)[0], id: "tab", at: 50, title: "Tab" });
  await tap();
  assert.equal(db.rows.has("old-1"), true); assert.match(note.textContent, /“Old 1”/);
  b.dom.byId("ps-back-camera").click(); b.dom.byId("ps-review").click();
  assert.equal(save.textContent, "SAVE PHOTO", "leaving the review withdraws the question");
  await tap(); assert.equal(db.rows.has("old-1"), true);
  const click = (detail) => b.dom.dispatch(save, { type: "click", isTrusted: true, detail });
  click(2); await ticks(14); assert.equal(db.rows.has("old-1"), true, "a double tap is one tap");
  click(0); await ticks(14);   // a key press has no detail
  assert.equal(db.rows.has("old-1"), false); assert.equal(db.rows.size, 6);
  assert.equal(note.textContent, "Saved to My Photos on this device.");
  await b.api.capture(); await tap(); assert.equal(save.textContent, "REPLACE OLDEST?");
  rowButton(b, 5, "DELETE").click(); b.dom.dispatch(rowButton(b, 5, "DELETE?"), { type: "click", isTrusted: true, detail: 1 }); await ticks();
  assert.equal(db.rows.size, 6, "a double tap on DELETE is one tap");
  rowButton(b, 5, "DELETE?").click(); await ticks();
  assert.equal(save.textContent, "SAVE PHOTO", "a delete makes room"); assert.equal(note.textContent, "Photo deleted.");
});

test("PhotoLibrary.leaving names only photos a save really loses (#16435)", () => {
  const ctx = vm.createContext({});
  vm.runInContext(librarySource, ctx, { filename: absSrc("js/ui/photo-library.js") });
  const ids = (stored, session) => Array.from(ctx.PhotoLibrary.leaving(stored, session), (p) => p.id);
  const visit = (n) => Array.from({ length: n }, (_, i) => ({ id: "visit-" + i, at: 100 - i }));
  assert.deepEqual(ids(seededPhotos(5), []), []);
  assert.deepEqual(ids(seededPhotos(6), visit(1)), ["old-0"]);
  assert.deepEqual(ids(seededPhotos(6).map((p) => ({ ...p, at: p.at + 9 })), [{ id: "visit", at: 9.5 }]), ["old-0", "visit"], "an old visit-only photo is named too");
  assert.deepEqual(ids(seededPhotos(8), []), ["old-2", "old-1", "old-0"]);
  assert.deepEqual(ids([], visit(6)), ["visit-5"], "storage is off: the oldest visit-only photo goes");
  assert.deepEqual(ids(seededPhotos(3), visit(3)), [], "a stored photo that only scrolls off is not lost");
});

test("the stub hands out an album photo's full image by id, visit-only photos included (#16435)", async () => {
  const BG = "data:image/jpeg;base64,RlVMTA==", db = photoDb([{ ...seededPhotos(1)[0], background: BG }]), b = boot({ indexedDB: db });
  assert.equal(await b.PS.albumImage("old-0"), BG);
  assert.equal(await b.PS.albumImage("gone"), null);
  b.api.open(); await b.api.capture(); db.failNext("put"); await b.api.savePhoto();
  const visit = (await b.PS.album())[0];
  assert.equal(await b.PS.albumImage(visit.id), "data:image/jpeg;base64,ZmFrZQ==");
});

test("equal timestamps prune deterministically by ID instead of request or enumeration order", async () => {
  const seed = seededPhotos(8).map((row) => ({ ...row, at: 1 })).reverse(), idb = photoDb(seed), b = boot({ indexedDB: idb });
  b.api.open(); await b.api.capture(); await b.api.savePhoto();
  assert.deepEqual([...idb.rows.keys()].filter((id) => id.startsWith("old-")).sort(), ["old-3", "old-4", "old-5", "old-6", "old-7"]);
});
test("saving to a full album evicts the last displayed photo when legacy timestamps tie", async () => {
  const db = photoDb(seededPhotos(6).map((row) => ({ ...row, at: 100 })));
  const b = boot({ indexedDB: db });
  const titles = () => Array.from(b.dom.byId("ps-library").children, (row) => row.children[1].textContent);
  b.api.open({ metadata: { title: "New capture" } });
  const before = Array.from(await b.api.album(), (photo) => photo.title);
  assert.deepEqual(titles(), before);
  await b.api.capture(); await b.api.savePhoto();
  const expected = ["New capture", ...before.slice(0, 5)];
  assert.deepEqual(titles(), expected);
  assert.deepEqual(Array.from(await b.api.album(), (photo) => photo.title), expected);
});
for (const fallback of [false, true]) test(`a late ${fallback ? "visit-only" : "durable"} save appears in the reopened album with its original bytes`, async () => {
  const db = photoDb(seededPhotos(1));
  let finishEncode, downloaded;
  const b = boot({ indexedDB: db, withModalFocus: true, encode: cb => { finishEncode = cb; },
    nativeDownload: { viable: () => true, saveBlob: blob => { downloaded = blob; return Promise.resolve(); } } });
  b.api.open({ metadata: { title: "Earlier shot" } }); await b.api.capture();
  const saving = b.api.savePhoto();
  b.api.close(false); b.api.open({ source: "garage", metadata: { title: "Current shot" } });
  await b.api.album();   // the new visit's initial gallery read finishes before the JPEG is ready
  let finishCapture;
  b.G.gfx.capturePixels = () => new Promise(resolve => { finishCapture = resolve; });
  const capturing = b.api.capture(), notice = b.dom.byId("ps-message").textContent;
  b.dom.byId("ps-library").children[0].children[4].focus();
  if (fallback) db.failNext("put");
  finishEncode(new Blob(["original capture bytes"], { type: "image/jpeg" })); await saving;
  assert.equal(b.api.state().busy, true);
  assert.equal(b.dom.byId("ps-message").textContent, notice);
  const row = b.dom.byId("ps-library").children[0];
  assert.equal(row.children[1].textContent, "Earlier shot");
  assert.equal(db.rows.size, fallback ? 1 : 2);
  assert.equal(b.dom.document.activeElement.parentElement.children[1].textContent, "Old 0", "DELETE still targets the previously focused photo");
  assert.equal(b.dom.document.activeElement.textContent, "DELETE");
  row.children.find(el => el.textContent === "DOWNLOAD").click(); for (let i = 0; i < 6; i++) await turn();
  assert.equal(await downloaded.text(), "original capture bytes");
  finishCapture({ width: 160, height: 90, data: new Uint8ClampedArray(160 * 90 * 4) }); await capturing;
});
test("a committed save from a closed Studio retains its original metadata without touching a reopened session", async () => {
  const idb = photoDb(), b = boot({ indexedDB: idb });
  b.api.open({ metadata: { title: "Earlier session" } }); await b.api.capture();
  const held = idb.holdNextCommit(), saving = b.api.savePhoto(); await held;
  b.api.close(false); b.api.open({ source: "garage", metadata: { title: "Current session" } });
  let read; b.G.gfx.capturePixels = () => new Promise((resolve) => { read = resolve; });
  const capturing = b.api.capture(); idb.releaseCommit(); await saving;
  assert.equal([...idb.rows.values()][0].title, "Earlier session");
  assert.equal(b.api.state().busy, true); assert.match(b.dom.byId("ps-message").textContent, /Capturing/);
  read({ width: 160, height: 90, data: new Uint8ClampedArray(160 * 90 * 4) }); await capturing;
});
test("the SUBJECT row shows only when the door offers one, and hands the other pick back without changing anything itself", async () => {
  const b = boot(), picks = [];
  const group = b.dom.byId("ps-subject-row").parentElement, sel = b.dom.byId("ps-subject");
  assert.equal(b.api.open({ source: "garage" }), true);
  assert.equal(group.hidden, true, "a garage or race door offers no subject");
  assert.equal(b.api.state().subject, false);
  b.api.close(false);
  assert.equal(b.api.open({ source: "home", subject: (v) => { picks.push(v); return Promise.resolve(true); } }), true);
  assert.equal(group.hidden, false);
  assert.equal(b.api.state().subject, true);
  assert.equal(sel.value, "garage", "a Home garage opens on GARAGE");
  sel.value = "garage"; sel.dispatchEvent({ type: "change" });
  assert.deepEqual(picks, [], "re-picking the shown subject is not a switch");
  sel.value = "circuit"; sel.dispatchEvent({ type: "change" });
  assert.deepEqual(picks, ["circuit"], "the pick goes to the door; the studio swaps nothing itself");
  assert.equal(b.api.state().source, "home", "still open on the garage until the door reopens it");
  b.api.close(false);
  assert.equal(b.api.open({ source: "home-track", subject: (v) => { picks.push(v); return Promise.resolve(true); } }), true);
  assert.equal(sel.value, "circuit", "a Home circuit opens on CIRCUIT");
  b.api.close(false);
  assert.equal(b.api.open({ source: "race" }), true);
  assert.equal(group.hidden, true, "the pause-menu door (already on the circuit) offers no subject");
  b.api.close(false);
});

test("leaks #1: closing the studio releases the composed canvas and its preview source", async () => {
  const b = boot(); assert.equal(b.api.open({ source: "race" }), true);
  assert.equal(await b.api.capture(), true);
  const preview = b.dom.byId("ps-preview"), removed = [], remove = preview.removeAttribute;
  preview.removeAttribute = (k) => { removed.push(k); return remove.call(preview, k); };   // mini-dom keeps `src` as a plain property
  assert.ok(preview.src, "preview holds the thumbnail while open"); assert.equal(b.api.state().captured, true);
  b.api.close(true);
  assert.equal(b.api.state().captured, false, "`last` canvas is dropped");
  assert.deepEqual(removed, ["src"], "the ~640x360 JPEG data URL is dropped"); assert.equal(preview.hidden, true);
  await b.api.exportPhoto(); assert.deepEqual(b.downloads, [], "nothing left to export after close");
});

test("capture opens review, and Back to Camera restores the camera pane and its scroll", async () => {
  const b = boot(), body = b.dom.byId("ps-body");
  b.api.open({ source: "garage" });
  body.scrollTop = 82;
  b.dom.byId("ps-collapse").click();
  assert.equal(b.api.state().collapsed, true);
  assert.equal(await b.api.capture(), true);
  assert.equal(b.api.state().collapsed, false);
  assert.equal(body.scrollTop, 0);
  assert.equal(b.dom.byId("ps-group-photo").hidden, false);
  assert.equal(b.dom.byId("ps-capture").hidden, true);
  assert.equal(b.dom.document.activeElement, b.dom.byId("ps-review-title"));
  assert.equal(b.dom.byId("ps-background-slot").textContent, "Applies to Landscape menus.");
  assert.equal(b.storage.size, 0);
  assert.equal(b.downloads.length, 0);
  const aspect = b.dom.byId("ps-aspect");
  aspect.value = "portrait"; aspect.dispatchEvent({ type: "change" });
  assert.equal(b.dom.byId("ps-background-slot").textContent, "Applies to Portrait menus.");
  b.dom.byId("ps-background").click();
  assert.equal(!!b.PS.background("portrait"), true);
  assert.equal(b.PS.background("landscape"), "");
  b.dom.byId("ps-back-camera").click();
  assert.equal(b.api.state().collapsed, true);
  assert.equal(b.api.state().captured, true);
  assert.equal(b.dom.byId("ps-group-photo").hidden, true);
  assert.equal(b.dom.document.activeElement, b.dom.byId("ps-capture"));
  b.dom.byId("ps-collapse").click();
  assert.equal(body.scrollTop, 82);
  b.dom.byId("ps-review").click();
  assert.equal(b.dom.byId("ps-group-photo").hidden, false);
  assert.equal(b.api.state().aspect, "portrait");
});

// #14345: SUBJECT and CAMERA stay open; every later group is a <details>, closed on each open().
const FOLDS = ["car", "conditions", "line", "lighting", "visor", "garage", "composition", "capture-settings"];
const foldState = (b) => FOLDS.filter((id) => b.dom.byId("ps-group-" + id).open);
test("SUBJECT and CAMERA open first; the other groups fold, keep their ids and order, and close on each visit", () => {
  const b = boot();
  b.api.open({ source: "race", subject: () => {} });
  const groups = b.dom.byId("ps-camera-controls").children.filter((el) => el.id.startsWith("ps-group-"));
  assert.deepEqual(groups.map((el) => el.id.slice("ps-group-".length)), ["subject", "camera", ...FOLDS]);
  assert.deepEqual(groups.map((el) => el.tagName), ["SECTION", "SECTION", ...FOLDS.map(() => "DETAILS")]);
  assert.equal(groups[0].hidden, false);
  assert.ok(b.dom.byId("ps-shots").closest("section"), "the shot presets are in an open group");
  for (const el of groups.slice(2)) {
    const [summary, ...rest] = el.children;
    assert.equal(summary.tagName, "SUMMARY", el.id);
    assert.equal(summary.textContent, el.getAttribute("aria-label"), el.id + " names itself");
    assert.equal(rest.some((kid) => kid.tagName === "SUMMARY"), false, el.id + " has one summary");
  }
  assert.deepEqual(foldState(b), [], "closed on opening");
  const saved = [...b.storage.keys()];
  b.dom.byId("ps-group-line").open = b.dom.byId("ps-group-conditions").open = true;
  b.api.close(false);
  assert.deepEqual([...b.storage.keys()], saved, "no save key for a fold");
  b.api.open({ source: "race" });
  assert.deepEqual(foldState(b), [], "the next visit starts closed");
});

test("review and back work with COMPOSITION closed, and an opened group stays open for the visit", async () => {
  const b = boot(), composition = b.dom.byId("ps-group-composition");
  const inComposition = () => ["ps-aspect-row", "ps-postcard-row"].map((id) => b.dom.byId(id).parentNode === composition);
  b.api.open({ source: "garage" });
  b.dom.byId("ps-group-garage").open = true;
  const order = composition.children.map((el) => el.id);
  assert.equal(await b.api.capture(), true);
  for (const id of ["ps-aspect-row", "ps-postcard-row"]) assert.equal(b.dom.byId(id).parentNode, b.dom.byId("ps-review-frame"), id + " is outside the closed group");
  const aspect = b.dom.byId("ps-aspect");
  aspect.value = "square"; aspect.dispatchEvent({ type: "change" });
  assert.equal(b.api.state().aspect, "square");
  b.dom.byId("ps-back-camera").click();
  assert.deepEqual(inComposition(), [true, true]);
  assert.deepEqual(composition.children.map((el) => el.id), order, "same rows, same order");
  assert.equal(composition.children[0].tagName, "SUMMARY");
  assert.deepEqual(foldState(b), ["garage"], "COMPOSITION still closed, the opened group still open");
});

test("deferred capture keeps its requested composition; recrop retains the uncropped frame", async () => {
  let resolve; const b = boot({ readback: new Promise((r) => { resolve = r; }) });
  b.api.open({ metadata: { title: "Requested moment" } });
  const pending = b.api.capture();
  for (const [id, value] of [["ps-aspect", "portrait"], ["ps-postcard", "on"]]) {
    const el = b.dom.byId(id);
    assert.equal(el.disabled, true);
    el.value = value; el.dispatchEvent({ type: "change", target: el });
  }
  assert.equal(b.dom.byId("ps-aspect").value, "wide");
  assert.equal(b.dom.byId("ps-postcard").value, "off");
  resolve({ width: 160, height: 90, data: new Uint8ClampedArray(160 * 90 * 4) });
  assert.equal(await pending, true);
  assert.match(b.dom.byId("ps-message").textContent, /160 × 90/);
  assert.equal(b.canvasOps.some((op) => op[0] === "caption"), false);
  const aspect = b.dom.byId("ps-aspect"); aspect.value = "square"; aspect.dispatchEvent({ type: "change", target: aspect }); aspect.value = "portrait"; aspect.dispatchEvent({ type: "change", target: aspect });
  assert.ok(b.canvasOps.some((op) => op[0] === "draw" && op[1] === 44 && op[3] === 72));
  aspect.value = "wide"; aspect.dispatchEvent({ type: "change", target: aspect });
  assert.ok(b.canvasOps.some((op) => op[0] === "draw" && op[1] === 0 && op[3] === 160), "wide recrop recovers both clipped sides");
  b.api.close(false); const count = b.canvasOps.length;
  aspect.value = "square"; aspect.dispatchEvent({ type: "change", target: aspect });
  assert.equal(b.canvasOps.length, count, "close releases the recrop source");
});

test("a frame or caption that cannot be composed goes back, and a retry applies it (#15805)", async () => {
  let fail = false;
  const b = boot({ thumbnail: () => { if (fail) throw new Error("No memory"); return "data:image/jpeg;base64,ZmFrZQ=="; } });
  b.api.open({ source: "garage" });
  assert.equal(await b.api.capture(), true);
  const pick = (id, value) => { const el = b.dom.byId(id); el.value = value; el.dispatchEvent({ type: "change", target: el }); };
  const root = b.dom.byId("photo-studio"), before = b.api.state();
  const slot = b.dom.byId("ps-background-slot").textContent;
  fail = true;
  for (const [id, value] of [["ps-aspect", "portrait"], ["ps-postcard", "on"]]) pick(id, value);
  assert.equal(b.api.state().aspect, before.aspect);
  assert.equal(b.api.state().postcard, false);
  assert.equal(b.dom.byId("ps-aspect").value, before.aspect);
  assert.equal(b.dom.byId("ps-postcard").value, "off");
  assert.equal(root.dataset.aspect, before.aspect);
  assert.equal(b.dom.byId("ps-background-slot").textContent, slot);
  assert.match(b.dom.byId("ps-message").textContent, /not changed.*No memory/);
  fail = false;
  pick("ps-aspect", "square");
  assert.equal(b.api.state().aspect, "square");
  assert.equal(b.api.state().width, b.api.state().height);
});

test("a finished photo leads with DOWNLOAD and SAVE, above the picture and frame rows (#15806)", () => {
  const b = boot(); b.api.open({ source: "garage" });
  const kids = b.dom.byId("ps-group-photo").children.map((el) => el.id);
  assert.deepEqual(kids.slice(0, 4), ["ps-review-title", "ps-export-row", "ps-preview", "ps-review-controls"]);
  assert.deepEqual(b.dom.byId("ps-export-row").children.map((el) => el.id), ["ps-export", "ps-save"]);
  const rules = cssRules(readCssSource("css/photo-studio.css"));
  const narrow = rules.find((r) => r.selector === "#ps-group-photo" && r.context.some((c) => c === "@container sheet (max-width: 400px)"));
  assert.equal(narrow?.decls.get("grid-template-columns"), "minmax(0, 1fr)", "a narrow dock is one column");
});

test("an imported photo that cannot be composed leaves the frame as it was (#15805)", async () => {
  let fail = false;
  const b = boot({ bitmap: async () => ({ width: 800, height: 1000, close() {} }),
    thumbnail: () => { if (fail) throw new Error("No memory"); return "data:image/jpeg;base64,ZmFrZQ=="; } });
  b.win.innerWidth = 852; b.win.innerHeight = 393; b.api.open({ source: "garage" });
  const before = b.api.state().aspect;
  fail = true;
  const file = b.dom.byId("ps-import"); file.files = [{ type: "image/jpeg", size: 1000 }]; file.dispatchEvent({ type: "change" });
  await new Promise((r) => setImmediate(r));
  assert.match(b.dom.byId("ps-message").textContent, /could not be opened.*No memory/);
  assert.equal(b.api.state().aspect, before);
  assert.equal(b.dom.byId("ps-aspect").value, before);
  assert.equal(b.dom.byId("photo-studio").dataset.aspect, before);
});

test("coaching is optional DOM content; presets cannot move a pending capture", async () => {
  let resolve; const b = boot({ readback: new Promise((r) => { resolve = r; }) });
  b.api.open({ source: "garage" }); const pending = b.api.capture();
  b.dom.byId("ps-shots").children[1].click();
  assert.deepEqual(b.order.filter((s) => s.startsWith("shot:")), ["shot:hero"]);
  const coach = b.dom.byId("ps-coach"); coach.children[coach.children.length - 1].click();
  assert.equal(coach.hidden, true);
  resolve({ width: 160, height: 90, data: new Uint8ClampedArray(160 * 90 * 4) }); await pending;
  b.api.close(false); b.api.open({ source: "garage" }); assert.equal(coach.hidden, true);
});

test("contact sheet captures three sequential renderer frames and labels one bounded PNG", async () => {
  const b = boot(); const times = [], captureTimes = [1, 2, 3];
  assert.equal(await b.api.contactSheet(captureTimes, (t) => times.push(t), () => false), true);
  assert.deepEqual(times, captureTimes); assert.equal(b.order.filter((s) => s === "read").length, 3);
  assert.deepEqual(b.downloads, ["apex26-replay-moment.png"]);
  assert.equal(b.canvasOps.filter((op) => op[0] === "caption").length, 3);
  assert.equal(await b.api.contactSheet(captureTimes, () => {}, () => true).catch(() => false), false);
  assert.equal(b.downloads.length, 1, "cancel does not download");
});

test("contact sheet with the Studio closed survives a capture retry (#10999 G255)", async () => {
  const b = boot(); let calls = 0;
  b.G.gfx.renderCaptureFrame = (draw) => { if (calls++ % 2 === 0) return false; draw(); return true; };
  assert.equal(b.api.state().open, false, "the replay contact sheet runs with the Studio closed");
  assert.equal(await b.api.contactSheet([1, 2, 3], () => {}, () => false), true, "a shader-warm retry is not a cancel");
  assert.equal(calls, 6, "each of three frames skipped one draw and retried");
  assert.deepEqual(b.downloads, ["apex26-replay-moment.png"]);
  b.api.open({ source: "garage" }); calls = 0;
  b.G.gfx.renderCaptureFrame = (draw) => { if (calls++ === 0) { b.api.close(false); return false; } draw(); return true; };
  assert.equal(await b.api.capture(), false, "the Studio's own capture still cancels when it closes mid-retry");
});

for (const outcome of ["success", "write failure", "share cancellation"]) test(`contact sheet awaits native export ${outcome}`, async () => {
  let resolve, reject, calls = 0, saved, settled = false;
  const held = new Promise((yes, no) => { resolve = yes; reject = no; });
  const b = boot({ nativeDownload: { viable: () => true, saveBlob: (blob, name) => {
    calls++; saved = { blob, name }; return held;
  } } });
  const pending = b.api.contactSheet([1, 2, 3], () => {}, () => false);
  pending.then(() => { settled = true; }, () => { settled = true; });
  await turn();
  assert.equal(calls, 1);
  assert.equal(saved.name, "apex26-replay-moment.png");
  assert.equal(await saved.blob.text(), "photo");
  assert.deepEqual(b.downloads, [], "native export must not fall back to an anchor");
  assert.equal(settled, false, "contact-sheet completion must wait for native saving and sharing");
  if (outcome === "success") {
    resolve();
    assert.equal(await pending, true);
  } else {
    const error = new Error(outcome === "share cancellation" ? "Share canceled" : "disk full");
    const rejected = assert.rejects(pending, (caught) => caught === error);
    reject(error);
    await rejected;
  }
  assert.equal(settled, true);
});

test("album exposes bounded safe read-only thumbnails and recovers with visit photos", async () => {
  const db = photoDb(seededPhotos(8)); const b = boot({ indexedDB: { open: () => db.open() } });
  const rows = await b.PS.album(); assert.equal(rows.length, 6);
  assert.deepEqual(Object.keys(rows[0]).sort(), ["at", "id", "thumb", "title"]);
  assert.equal(Object.isFrozen(rows[0]), true);
  const fallback = boot(); await assert.rejects(fallback.PS.album(), /storage unavailable/);
  fallback.api.open(); await fallback.api.capture(); await fallback.api.savePhoto();
  assert.equal((await fallback.PS.album()).length, 1);
});

test("Studio state exposes monotonic session generation across same-open reentry", () => {
  const b = boot(); b.api.open(); const first = b.PS.state();
  assert.equal(first.open, true); assert.equal(typeof first.generation, "number");
  b.api.close(false); b.api.open(); const next = b.PS.state();
  assert.equal(next.open, first.open); assert.ok(next.generation > first.generation);
});

test("#1895: the Home title art does not paint over a live Photo Studio subject", () => {
  const css = fs.readFileSync(new URL("../../css/experience.css", import.meta.url), "utf8");
  assert.match(css, /body\.photo-studio-open #overlay\[data-home-ready="1"\] #title-car \{ display: none; \}/,
    "once the garage/track subject has painted, #title-car must be hidden while the studio is open");
});

test("game.js hands Photo Studio the light store, so PHOTO LIGHTING never needs setLightTune (#5040)", () => {
  assert.ok(GAME_CALL.length > 0, "game.js still builds Photo Studio with PhotoStudio.create(G, {...})");
  assert.ok(GAME_DEPS.has("ltStore") || GAME_DEPS.has("ltSet"), "PhotoStudio.create gets a light-store writer");
});

test("PHOTO LIGHTING sliders are this photo only: no latch clear, no saved-tune write (#5040)", () => {
  const original = { "monza|day|dry": { carEnvCube: 0 } };
  const b = boot({ profiles: original, LT: { exposureMul: 1, contrast: 1, sunElev: 12 } });
  b.storage.set("apex26.perChunkOff", "1"); b.storage.set("apex26.envProbeOff", "1");
  b.api.open({ source: "race" });
  const inp = b.dom.byId("ps-lt-in-exposureMul");
  inp.value = "2"; inp.dispatchEvent({ type: "input" });
  assert.deepEqual(b.ltWrites, [["exposureMul", 2]], "the slider reached the live store");
  assert.deepEqual(b.latchWrites, [], "never through setLightTune");
  assert.equal(b.storage.get("apex26.perChunkOff"), "1"); assert.equal(b.storage.get("apex26.envProbeOff"), "1");
  b.api.close(false);
  assert.equal(b.G._ltStore, original, "the saved profiles come back untouched");
  assert.deepEqual(original, { "monza|day|dry": { carEnvCube: 0 } });
});

// The lighting tabs handed Dom.rovingStep a bare key, which skips its modifier check, then preventDefaulted:
// Alt+ArrowLeft (browser Back) died on the row. A plain arrow still moves to the next tab.
test("Photo Lighting tabs leave Alt+Arrow to the browser and still rove on a plain arrow", () => {
  const b = boot();
  assert.equal(b.api.open({ source: "race" }), true);
  const tabs = b.dom.byId("ps-lt-tabs").children, first = tabs[0];
  const press = (extra) => { let prevented = false; first.dispatchEvent({ type: "keydown", key: "ArrowRight", isTrusted: true, preventDefault: () => { prevented = true; }, ...extra }); return prevented; };
  const selected = () => Array.from(tabs).findIndex((t) => t.getAttribute("aria-selected") === "true");
  const before = selected();
  for (const mod of ["altKey", "ctrlKey", "metaKey"]) {
    assert.equal(press({ [mod]: true }), false, mod + "+ArrowRight is the browser's");
    assert.equal(selected(), before, mod + "+ArrowRight changes no tab");
  }
  assert.equal(press({}), true, "a plain arrow is consumed");
  assert.equal(selected(), (before + 1) % tabs.length, "and selects the next tab");
});

test("Photo Lighting keeps the tuner profile accessible and unchanged throughout the visit", () => {
  const original = { "monza|day|dry": { exposureMul: 1.1 } };
  const b = boot({ profiles: original });
  assert.equal(b.api.open({ source: "race" }), true);
  const group = b.dom.byId("ps-group-lighting");
  assert.equal(group.hidden, false, "PHOTO LIGHTING shows on a circuit shoot");
  assert.equal(group.getAttribute("aria-label"), "PHOTO LIGHTING");
  assert.ok(b.dom.byId("ps-lt-tab-sun-moon"), "builds a tab per TUNE_DEFS group");
  assert.ok(b.dom.byId("ps-lt-in-exposureMul"), "lazy range for each knob");
  assert.equal(b.G._ltStore, original);
  assert.equal(JSON.stringify(b.G._ltStore), JSON.stringify(original));
  const inp = b.dom.byId("ps-lt-in-exposureMul");
  inp.value = "2"; inp.dispatchEvent({ type: "input" });
  assert.deepEqual(b.ltWrites, [["exposureMul", 2]]);
  assert.equal(b.LT.exposureMul, 2);
  assert.equal(b.dom.byId("ps-lt-reset").disabled, false);
  b.dom.byId("ps-lt-reset").click();
  assert.equal(b.LT.exposureMul, 1, "RESET returns to shipped lighting");
  assert.equal(JSON.stringify(b.G._ltStore), JSON.stringify(original), "RESET restores open-time values");
  inp.value = "2.5"; inp.dispatchEvent({ type: "input" });
  b.api.close(false);
  assert.equal(b.G._ltStore, original, "close restores the exact original profiles reference");
  assert.equal(original["monza|day|dry"].exposureMul, 1.1, "original map was never mutated");
});

test("every lighting-tuner control stays available across race, garage and circuit Studio visits", () => {
  const knobs = vm.runInNewContext(fs.readFileSync(new URL("../../js/lighting/knobs.js", import.meta.url), "utf8") + "\nLightKnobs;", {}, { filename: absSrc("js/lighting/knobs.js") });
  const original = { "monza|day|dry": { ...knobs.LT } };
  const b = boot({ profiles: original, LT: { ...knobs.LT }, tuneDefs: knobs.TUNE_DEFS });
  let firstSlider;
  for (const source of ["race", "race", "garage", "home-track", "race"]) {
    assert.equal(b.api.open({ source }), true);
    const group = b.dom.byId("ps-group-lighting");
    assert.equal(group.hidden, source === "garage", source + " lighting visibility");
    if (source !== "garage") {
      assert.equal(b.G._ltStore, original);
      for (const d of knobs.TUNE_DEFS) {
        const slider = b.dom.byId("ps-lt-in-" + d.id), exact = b.dom.byId("ps-lt-num-" + d.id);
        assert.ok(slider && exact, d.id + " has range and exact-value controls");
        assert.deepEqual([slider.min, slider.max, slider.step], [String(d.min), String(d.max), String(d.step)]);
        assert.equal(+slider.value, d.def, d.id + " returns to race baseline");
        if (d.id === "festive") {
          assert.equal(slider.disabled, true); assert.equal(exact.disabled, true);
          continue;
        }
        const value = d.def === d.max ? d.min : d.max;
        slider.value = String(value); slider.dispatchEvent({ type: "input" });
        assert.equal(b.LT[d.id], value, d.id + " is editable");
        assert.equal(original["monza|day|dry"][d.id], d.def, d.id + " leaves saved lighting alone");
      }
      const slider = b.dom.byId("ps-lt-in-keyMul");
      if (firstSlider) assert.equal(slider, firstSlider, "reuse the panel without duplicate controls");
      firstSlider = slider;
    }
    b.api.close(false);
    assert.equal(b.G._ltStore, original);
    assert.deepEqual(b.LT, original["monza|day|dry"], "every knob restores on close");
    assert.deepEqual(b.latchWrites, [], "photo edits never change renderer recovery settings");
  }
});

test("Home and race photos ignore saved tuner overrides and restore them on exit", () => {
  const saved = { "monza|day|dry": { exposureMul: 1.7, contrast: 1.3, sunElev: 23 } };
  const b = boot({ profiles: saved });
  let applied = 0;
  b.G.applyRaceSettings = () => { applied++; };
  b.api.open({ source: "home-track" });
  assert.equal(applied, 1, "prepare the selected atmosphere, not the authored track palette");
  for (const [id, value] of Object.entries({ exposureMul: 1, contrast: 1, sunElev: 12 })) {
    assert.equal(+b.dom.byId("ps-lt-in-" + id).value, value);
    assert.equal(+b.dom.byId("ps-lt-num-" + id).value, value);
  }
  const exposure = b.dom.byId("ps-lt-in-exposureMul"); exposure.value = "2"; exposure.dispatchEvent({ type: "input" });
  b.api.close(false);
  assert.equal(b.G._ltStore, saved); assert.equal(b.LT.exposureMul, 1.7);
  b.api.open({ source: "race" });
  assert.equal(b.LT.exposureMul, 1);
  b.api.close(false);
});

test("lighting rows follow the selected time/weather profile and condition reset", () => {
  const b = boot();
  b.G.setTimeOfDay = v => { if (v !== undefined) { b.G.raceTimeOfDay = v; b.LT.exposureMul = v === "night" ? 1.8 : 1; } return b.G.raceTimeOfDay; };
  b.api.open({ source: "race" });
  const tod = b.dom.byId("ps-tod"); tod.value = "night"; b.dom.dispatch(tod, { type: "change" });
  assert.equal(+b.dom.byId("ps-lt-in-exposureMul").value, 1.8);
  assert.equal(+b.dom.byId("ps-lt-num-exposureMul").value, 1.8);
  b.dom.byId("ps-cond-reset").click();
  assert.equal(+b.dom.byId("ps-lt-in-exposureMul").value, 1);
});

test("online photos cannot alter or rewind the live weather when closed", () => {
  const b = boot(), arc = { from: "dry", to: "rain", progress: .4 };
  b.G.netPlay = { active: () => true }; b.G.weatherArc = arc;
  b.api.open({ source: "race" });
  assert.equal(b.dom.byId("ps-tod").disabled, true);
  assert.equal(b.dom.byId("ps-weather").disabled, true);
  for (const [id, value] of [["ps-tod", "night"], ["ps-weather", "storm"]]) {
    const el = b.dom.byId(id); el.value = value; b.dom.dispatch(el, { type: "change" });
  }
  assert.equal(b.G.raceTimeOfDay, "day"); assert.equal(b.G.raceWeather, "dry");
  b.G.raceWeather = "rain"; arc.progress = .7;
  b.api.close(false);
  assert.equal(b.G.raceWeather, "rain", "network weather progresses independently of the photo");
  assert.equal(b.G.weatherArc, arc); assert.equal(arc.progress, .7);
});

test("Photo Lighting exact entry edits the session and follows range movement and reset", () => {
  const original = { "monza|day|dry": { exposureMul: 1 } };
  const b = boot({ profiles: original });
  b.api.open({ source: "race" });
  const slider = b.dom.byId("ps-lt-in-exposureMul"), exact = b.dom.byId("ps-lt-num-exposureMul");
  const change = (value, valid = true) => {
    exact.value = value;
    exact.valueAsNumber = value === "" ? NaN : Number(value);
    exact.validity = { valid }; // the mini DOM does not implement native range / step validation
    exact.dispatchEvent({ type: "change" });
  };
  assert.equal(exact.type, "number");
  assert.match(exact.getAttribute("aria-label"), /exposure/i);
  assert.deepEqual([exact.min, exact.max, exact.step], [slider.min, slider.max, slider.step]);
  exact.value = "1."; exact.dispatchEvent({ type: "input" });
  assert.deepEqual(b.ltWrites, [], "typing an incomplete decimal does not edit the session");
  change("1.35");
  assert.equal(slider.value, "1.35");
  assert.equal(b.dom.byId("ps-lt-v-exposureMul").textContent, "1.35");
  assert.equal(slider.getAttribute("aria-valuetext"), "1.35");
  for (const bad of ["", "3.5", "1.33"]) { change(bad, false); assert.equal(exact.value, "1.35"); }
  slider.value = "1.55"; slider.dispatchEvent({ type: "input" });
  assert.equal(exact.value, "1.55");
  assert.deepEqual(b.ltWrites, [["exposureMul", 1.35], ["exposureMul", 1.55]]);
  b.dom.byId("ps-lt-reset").click();
  assert.equal(exact.value, "1"); assert.equal(slider.value, "1");
  assert.equal(b.dom.byId("ps-lt-reset").disabled, true);
  b.api.close(false);
  change("2");
  assert.equal(b.ltWrites.length, 2);
  assert.equal(b.G._ltStore, original);
});

test("Photo Lighting locks both controls for desktop-only knobs on mobile", () => {
  const b = boot({ mobile: true, LT: { carShadow: 1 }, tuneDefs: [
    { id: "carShadow", label: "Car shadows", group: "Shadows", min: 0, max: 1, step: 1, desktopOnly: true },
  ] });
  b.api.open({ source: "race" });
  const slider = b.dom.byId("ps-lt-in-carShadow"), exact = b.dom.byId("ps-lt-num-carShadow");
  assert.equal(slider.disabled, true);
  assert.equal(exact.disabled, true);
  assert.match(exact.getAttribute("aria-label"), /desktop only/i);
  exact.value = "0"; exact.dispatchEvent({ type: "change" });
  assert.deepEqual(b.ltWrites, []);
});

test("Photo Lighting stays out of the garage subject", () => {
  const b = boot({ profiles: { "*": { exposureMul: 1 } } });
  b.api.open({ source: "garage" });
  assert.equal(b.dom.byId("ps-group-lighting").hidden, true);
  assert.equal(b.ltWrites.length, 0);
});

test("Time & weather preview changes the session live and every reset or close restores it, arc included", () => {
  const arc = { from: "dry", to: "rain" };
  const { api, G, dom } = boot({ arc });
  G.grooveEnd = 42;
  api.open({ source: "race" });
  const group = dom.byId("ps-group-conditions");
  assert.equal(group.hidden, false);
  const reset = dom.byId("ps-cond-reset");
  assert.equal(reset.disabled, true, "nothing to reset until a condition changes");
  const pick = (id, v) => { const sel = dom.byId(id); sel.value = v; sel.dispatchEvent({ type: "change" }); };
  pick("ps-tod", "night"); pick("ps-weather", "storm");
  assert.deepEqual([G.raceTimeOfDay, G.raceWeather, G.weatherArc], ["night", "storm", null]);
  assert.equal(reset.disabled, false);
  reset.click();
  assert.equal(G.grooveEnd, 42);
  assert.deepEqual([G.raceTimeOfDay, G.raceWeather, G.weatherArc], ["day", "dry", arc]);
  pick("ps-tod", "dusk");
  api.close(false);
  assert.equal(G.grooveEnd, 42);
  assert.deepEqual([G.raceTimeOfDay, G.raceWeather, G.weatherArc], ["day", "dry", arc]);
});

// #16046 L1: the weather row had no Snow. The row must offer every id the engine takes.
test("the Weather row offers every WeatherArc id", () => {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(new URL("../../js/race/weather-arc.js", import.meta.url), "utf8") + "\nthis.IDS = WeatherArc.IDS;", ctx, { filename: absSrc("js/race/weather-arc.js") });
  const { api, dom } = boot({});
  api.open({ source: "race" });
  const offered = dom.byId("ps-weather").children.map((o) => o.value);
  assert.deepEqual([...offered].sort(), [...ctx.IDS].sort());
});

test("a snow photo cuts to full snow, and leaving it leaves none on the race's road", () => {
  const field = { on: false, flakes: false };
  const ctx = vm.createContext({ Particles: { rainSnow: () => field.flakes && field.on, rainIntensity: (k) => { field.flakes = !!(k && k.snow); },
    rainSeed() {}, rainShow: (on) => { field.on = on; } } });
  vm.runInContext(fs.readFileSync(new URL("../../js/fx/snow.js", import.meta.url), "utf8") + "\nthis.Snow = Snow;", ctx, { filename: absSrc("js/fx/snow.js") });
  const { api, G, dom } = boot({});
  G.frame = { rain: 0 };
  const draw = () => { const s = ctx.Snow.frame(1 / 60, G.raceWeather, G.raceWeather === "rain", G.frame); return [s.fall, s.cover]; };
  const pick = (v) => { const sel = dom.byId("ps-weather"); sel.value = v; sel.dispatchEvent({ type: "change" }); };
  assert.deepEqual(draw(), [0, 0]);
  api.open({ source: "race" });
  pick("snow"); assert.deepEqual(draw(), [1, 1], "flakes and cover on the first frame"); assert.deepEqual(field, { on: true, flakes: true });
  pick("rain"); assert.deepEqual(draw(), [0, 0], "none under the next pick"); assert.deepEqual(field, { on: true, flakes: false }, "the rain shows its own drops");
  pick("snow"); draw();
  dom.byId("ps-cond-reset").click(); assert.deepEqual(draw(), [0, 0], "none after RESET"); assert.equal(field.on, false, "nothing falls on a dry road");
  pick("snow"); draw(); api.close(false);
  assert.deepEqual([G.raceWeather, ...draw()], ["dry", 0, 0], "none in the race the photo returns to");
  api.open({ source: "race" }); pick("storm");
  assert.equal(G.frame.snowNew, 0, "a change without snow leaves the snow visuals alone");
  api.close(false);
});

test("Time & weather group stays out of the garage subject", () => {
  const { api, G, dom } = boot({});
  api.open({ source: "garage" });
  assert.equal(dom.byId("ps-group-conditions").hidden, true);
  assert.deepEqual([G.raceTimeOfDay, G.raceWeather], ["day", "dry"]);
});

// GARAGE & LIGHTING (Bryce 2026-10-20): a garage visit offers the Team tab's GARAGE / CREW / LIGHTING pickers. Runs the
// REAL lookRowSpecs from setup-sheet.js against stateful scene stubs, so a pick in the studio must land in the same
// state the Team tab reads back on its next build.
function teamLooks(tables = {}) {
  const src = fs.readFileSync(new URL("../../js/garage/setup-sheet.js", import.meta.url), "utf8");
  const start = src.indexOf("const CREW_NAMES"), end = src.indexOf("function buildLookRows");
  assert.ok(start > 0 && end > start, "lookRowSpecs source found in setup-sheet.js");
  const state = { room: "stock", crew: "classic", mood: "shipped" }, saved = [];
  const ctx = vm.createContext({
    GaragePrims: { LOOK_IDS: Object.keys(tables.rooms || { stock: null, studio: {} }), LOOKS: tables.rooms || { stock: null, studio: { label: "Silver studio" } },
      lookId: () => state.room, setLook: (id) => { state.room = id; saved.push("garageLook=" + id); } },
    GarageCrew: { LOOKS: ["classic", "pitstop"], look: () => state.crew, setLook: (id) => { state.crew = id; saved.push("crewLook=" + id); } },
    GarageScene: { MOODS: tables.moods || { shipped: {}, night: {}, daylight: {} }, mood: () => state.mood, setMood: (id) => { state.mood = id; saved.push("garageMood=" + id); } },
  });
  vm.runInContext(src.slice(start, end), ctx);
  return { specs: vm.runInContext("lookRowSpecs", ctx), state, saved };
}
test("garage photo offers the Team tab's room, crew and lighting rows and writes the state the Team tab reads", () => {
  const team = teamLooks(); let looked = 0;
  const b = boot({ looks: team.specs, looked: () => { looked++; } });
  b.api.open({ source: "home" });
  const group = b.dom.byId("ps-look-mood-row").parentElement;
  assert.equal(group.hidden, false, "GARAGE & LIGHTING shows in the garage");
  assert.equal(group.getAttribute("aria-label"), "GARAGE & LIGHTING");
  assert.equal(group.children.filter((el) => el.tagName === "DIV").length, 3, "one row per Team tab picker");
  assert.equal(b.dom.byId("ps-tod-row").parentElement.hidden, true, "TIME & WEATHER stays a circuit control");
  const labels = (id) => b.dom.byId(id).children.map((o) => o.textContent);
  assert.deepEqual(labels("ps-look-room"), ["TEAM BAY", "SILVER STUDIO"]);
  assert.deepEqual(labels("ps-look-crew"), ["CLASSIC", "PIT STOP"]);
  assert.deepEqual(labels("ps-look-mood"), ["STANDARD", "NIGHT", "DAYLIGHT"]);
  assert.equal(b.dom.byId("ps-look-room-row").getAttribute("aria-labelledby"), "ps-look-room-row-label");
  for (const [id, v] of [["ps-look-room", "studio"], ["ps-look-crew", "pitstop"], ["ps-look-mood", "night"]]) {
    const sel = b.dom.byId(id); sel.value = v; b.dom.dispatch(sel, { type: "change" });
  }
  b.dom.byId("ps-look-mood-row-next").click();
  assert.deepEqual(team.state, { room: "studio", crew: "pitstop", mood: "daylight" });
  assert.deepEqual(team.saved, ["garageLook=studio", "crewLook=pitstop", "garageMood=night", "garageMood=daylight"]);
  // The Team tab's next build reads the picks back as current.
  assert.deepEqual([...team.specs().map((s) => s.cur)], ["studio", "pitstop", "daylight"]);
  assert.equal(b.dom.byId("ps-look-mood").value, "daylight");
  b.api.close(true);
  assert.deepEqual(team.state, { room: "studio", crew: "pitstop", mood: "daylight" }, "a garage look is a saved pick, not a preview");
  assert.equal(looked, 1, "DONE repaints the Team tab after a pick");
  b.api.open({ source: "garage" }); b.api.close(true);
  assert.equal(looked, 1, "no pick, no repaint");
});
test("race and replay photo modes keep TIME & WEATHER and never show the garage rows", () => {
  const team = teamLooks();
  for (const source of ["race", "watch", "home-track"]) {
    const b = boot({ looks: team.specs, borrowCar: () => () => {} });
    b.api.open({ source });
    assert.equal(b.dom.byId("ps-tod-row").parentElement.hidden, false, source + " keeps TIME & WEATHER");
    const looks = b.dom.byId("ps-group-garage");
    assert.equal(looks.hidden, true, source + " hides GARAGE & LIGHTING");
    assert.equal(looks.children.some((el) => el.tagName === "DIV"), false, source + " builds no garage rows");
    b.api.close(true);
  }
  assert.deepEqual(team.saved, []);
});

// LIVE-MEMORY-H12: closing kept the library rows, each an <img> with a thumbnail data URL and a DOWNLOAD
// closure over its photo blob, in the hidden studio for as long as the page lived.
test("closing the studio drops the library rows; reopening repaints them", async () => {
  const b = boot();
  b.api.open({ source: "garage" }); await b.api.capture(); await b.api.savePhoto();
  assert.ok(b.dom.byId("ps-library").children.length >= 1, "a saved photo is listed while open");
  b.api.close(false);
  assert.equal(b.dom.byId("ps-library").children.length, 0, "closed: no row (and no blob closure) left behind");
  b.api.open({ source: "garage" });
  await new Promise((r) => setImmediate(r));
  assert.ok(b.dom.byId("ps-library").children.length >= 1, "open() repaints the library");
});

test("all shipped garage styles and lighting remain shared by Team and both garage photo entry points", () => {
  const ctx = vm.createContext({ Math, Object, Array, Number, String, JSON, Float32Array, Uint16Array, Uint32Array,
    Log: { info() {}, warn() {}, error() {}, debug() {}, enabled: () => false } });
  withM4(ctx);
  for (const f of ["js/track/core/geom.js", "js/track/core/pit.js", "js/garage/scene-prims.js", "js/garage/scene-equipment.js",
    "js/garage/scene-live.js", "js/garage/scene-dress.js", "js/garage/experience.js", "js/garage/scene.js"])
    vm.runInContext(fs.readFileSync(new URL("../../" + f, import.meta.url), "utf8"), ctx, { filename: absSrc(f) });
  const team = teamLooks(vm.runInContext("({rooms: GaragePrims.LOOKS, moods: GarageScene.MOODS})", ctx));
  const pairs = [["porcelain", "inspection"], ["heritage", "goldenhour"], ["endurance", "endurance"]];
  let repaints = 0;
  const b = boot({ looks: team.specs, looked: () => repaints++ });
  for (const source of ["home", "garage"]) for (let i = 0; i < pairs.length; i++) {
    // Team chooses one combination before the photo studio borrows the garage.
    const [room, mood] = pairs[i], [nextRoom, nextMood] = pairs[(i + 1) % pairs.length];
    team.specs().find(s => s.key === "room").apply(room);
    team.specs().find(s => s.key === "mood").apply(mood);
    b.api.open({ source });
    for (const key of ["room", "mood"]) {
      const row = b.dom.byId("ps-look-" + key), spec = team.specs().find(s => s.key === key);
      assert.deepEqual(row.children.map(o => o.value), Array.from(spec.ids), "photo lists every production catalog option");
      assert.deepEqual(row.children.map(o => o.textContent), Array.from(spec.ids, spec.name), "labels use the shared Team definitions");
      assert.equal(row.value, key === "room" ? room : mood, "Team selection is current in Photo");
      row.value = key === "room" ? nextRoom : nextMood;b.dom.dispatch(row, { type: "change" });
    }
    b.api.close(true);
    assert.equal(team.specs().find(s => s.key === "room").cur, nextRoom, "Photo room remains selected in Team");
    assert.equal(team.specs().find(s => s.key === "mood").cur, nextMood, "Photo lighting remains selected in Team");
  }
  assert.equal(repaints, 6, "each changed photo visit refreshes the garage panel");
});

// ── hunt #5743 P1 / P3 ───────────────────────────────────────────────────────
test("#5743 P1: a borrowCar that throws hands FreeCam and photo mode back and open() answers false", () => {
  const b = boot({ borrowCar: () => { throw new Error("makeCars failed"); } });
  assert.equal(b.api.open({ source: "home-track" }), false);
  assert.equal(b.closed(), 1, "the camera handover is undone");
  assert.equal(b.photoState.mode, false);
  assert.equal(b.overlays(), true, "FreeCam's guides come back");
  assert.equal(b.api.state().open, false);
  // A later open still works.
  assert.equal(b.api.open({ source: "race" }), true);
});

test("#5743 P3: a readback that never resolves times out to Capture failed, not busy, and frees the slot", async () => {
  const timers = [];
  const b = boot({ setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } });
  let cancelled = null, readOwner;
  b.G.gfx.capturePixels = (owner) => { readOwner = owner; return new Promise(() => {}); };
  b.G.gfx.cancelCapture = (why, owner) => { assert.ok(owner); assert.equal(owner, readOwner); cancelled = why; };
  b.api.open();
  const pending = b.api.capture();
  assert.equal(b.api.state().busy, true);
  const t = timers.find((x) => x.ms === 8000);
  assert.ok(t, "an 8 s capture timeout is armed");
  t.fn();
  assert.equal(await pending, false);
  assert.equal(b.api.state().busy, false);
  assert.equal(b.api.state().captured, false);
  assert.equal(cancelled, "capture timed out");
  assert.equal(b.dom.byId("ps-message").textContent.split(":")[0], "Capture failed");
});


test("closing a capture releases its render scale before the next capture takes ownership", async () => {
  const b = boot(), reads = [];
  let scale = 0.5;
  b.G.gfx.getRenderScale = () => scale;
  b.G.gfx.setRenderScale = (value) => { scale = value; return true; };
  b.G.gfx.capturePixels = () => new Promise((resolve) => reads.push(resolve));
  const pixels = { width: 1, height: 1, data: new Uint8ClampedArray(4) };
  b.api.open();
  const first = b.api.capture();
  b.api.close(false);
  assert.equal(scale, 0.5);
  b.G.gfx.setRenderScale(0.75);
  b.api.open();
  const second = b.api.capture();
  reads[0](pixels);
  assert.equal(await first, false);
  assert.equal(scale, 1);
  reads[1](pixels);
  assert.equal(await second, true);
  assert.equal(scale, 0.75);
});

test("a submitted read timing out after reopen leaves the next photo queued", async () => {
  const timers = [], requests = [];
  const b = boot({ setTimeout: (fn, ms) => { if (ms === 8000) timers.push(fn); return timers.length; } });
  let queued;
  b.G.gfx.capturePixels = (owner) => new Promise((resolve, reject) => {
    queued = { owner, resolve, reject }; requests.push(queued);
  });
  b.G.gfx.cancelCapture = (why, owner) => {
    if (queued && queued.owner === owner) { queued.reject(new Error(why)); queued = null; }
  };
  b.api.open();
  const first = b.api.capture();
  queued = null;   // WGX submitted this read, but its buffer has not mapped yet
  b.api.close(false); b.api.open({ source: "garage" });
  const second = b.api.capture();
  timers[0]();
  assert.equal(await first, false);
  assert.equal(queued, requests[1], "the reopened studio still owns its queued GPU read");
  queued.resolve({ width: 160, height: 90, data: new Uint8ClampedArray(160 * 90 * 4) });
  assert.equal(await second, true);
});

// Mirrors tests/specs/photo-studio.spec.js's bare page (no Log, no ScriptLoader): the
// stub must finish evaluating so PhotoStudio is defined (#4978 draft CI red).
test("boot stub evaluates and create() works without Log or ScriptLoader", () => {
  const ctx = vm.createContext({
    Object, String, Math, Promise, JSON, Error,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    window: { dispatchEvent: () => {} },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    GameStore: { store: { rawSet: () => true, rawDel: () => true, get: (_k, d) => d, set: () => true } },
  });
  ctx.window = ctx;
  vm.runInContext(source, ctx, { filename: absSrc("js/ui/photo-studio.js") });
  assert.equal(typeof ctx.PhotoStudio, "object");
  assert.equal(typeof ctx.PhotoStudio.create, "function");
  const api = ctx.PhotoStudio.create({ $: () => null, setTimeOfDay: () => "day", weather: () => "dry" }, { garage: {} });
  assert.equal(api.state().open, false);
  assert.equal(ctx.PhotoStudio.loaded(), false);
});

test("gallery read failure exposes retry and keeps the session gallery separate", async () => {
  const b = boot();
  b.api.open({source:"garage"});
  await turn();
  assert.equal(b.dom.byId("ps-library-error").hidden, false);
  assert.equal(b.dom.byId("ps-library").children.length, 0);
  await b.api.capture(); await b.api.savePhoto();
  assert.equal(b.dom.byId("ps-library-error").hidden, false);
  assert.equal(b.dom.byId("ps-library").children.length, 1);
  const healthy = boot({indexedDB:photoDb([])});
  healthy.api.open({source:"garage"}); await healthy.api.album();
  assert.equal(healthy.dom.byId("ps-library-error").hidden, true);
  assert.equal(healthy.dom.byId("ps-library").children[0].textContent, "Capture a frame and save it here. Photos stay on this device.");
});

test("creating a cold Photo facade and closing an unopened studio leave editor scripts unloaded", async () => {
  const loads = [];
  const ctx = vm.createContext({ScriptLoader:{create:() => ({load:async files => {loads.push(...files);return false;}})}});
  vm.runInContext(source, ctx, { filename: absSrc("js/ui/photo-studio.js") });
  const studio = ctx.PhotoStudio.create({}, {});
  assert.equal(studio.state().open, false);
  assert.equal(studio.hasCar(), false, "title render polls a synchronous boolean without loading capture UI");
  studio.close(false);
  assert.deepEqual(loads, []);
  assert.equal(await studio.ensureLoaded(), false);
  assert.deepEqual(loads, ["js/ui/photo-library.js", "js/ui/photo-studio-ui.js"]);
});

// #6445 (batch #6756): with Depth focus Off the presented opts must carry photoFocus === undefined (no DOF pass);
// null is tlx-post's autofocus-on-the-car contract and belongs to Depth focus On with no tap. Both producers
// (game.js race present, garage setup-camera) pass photoLens.focus straight through.
test("Depth focus off presents photoFocus undefined; on with no tap presents null (autofocus)", () => {
  const b = boot();
  b.G.gfx.photoFocusAvailable = () => true;
  const sites = [GAME_JS, fs.readFileSync(new URL("../../js/garage/setup-camera.js", import.meta.url), "utf8")];
  const exprs = sites.map((src) => src.match(/photoFocus\s*=\s*(photoLens && gfx\.photoFocusAvailable\?\.\(\) \? photoLens\.focus : undefined)/)[1]);
  const present = (expr) => vm.runInNewContext(expr, { photoLens: b.PS.lens(), gfx: b.G.gfx }, { filename: "vm-page:photo-focus" });
  assert.equal(b.api.open({ source: "race" }), true);
  assert.equal(b.dom.byId("ps-depth-focus").value, "off");
  for (const expr of exprs) assert.equal(present(expr), undefined, "Depth focus off: no DOF / autofocus pass");
  assert.equal(b.PS.lens().mm, null);
  const slider = b.dom.byId("ps-focal-length");
  slider.value = "80"; b.dom.dispatch(slider, { type: "input" });
  assert.equal(b.PS.lens().mm, 80, "the focal length still reaches the camera with focus off");
  const depth = b.dom.byId("ps-depth-focus");
  depth.value = "on"; b.dom.dispatch(depth, { type: "change" });
  for (const expr of exprs) assert.equal(present(expr), null, "Depth focus on, no tap: autofocus (null)");
  assert.equal(b.PS.lens().mm, 80);
  depth.value = "off"; b.dom.dispatch(depth, { type: "change" });
  for (const expr of exprs) assert.equal(present(expr), undefined, "turning it off again drops the pass");
  b.api.close(false);
});

test("#7017: DOCK and HIDE toggle the sheet attributes with accessible state; the dock side persists and restores", () => {
  const b = boot(); const studio = b.dom.byId("photo-studio"), body = b.dom.document.body;
  const dock = b.dom.byId("ps-dock"), hide = b.dom.byId("ps-collapse");
  assert.equal(dock.parentElement.parentElement.className, "sheet-head", "both controls live in the sheet header");
  assert.equal(dock.getAttribute("aria-pressed"), "false");
  assert.equal(hide.getAttribute("aria-expanded"), "true");
  assert.equal(hide.getAttribute("aria-controls"), "ps-body");
  b.api.open();
  assert.equal(studio.dataset.dock, "bottom", "default stays the bottom sheet");
  assert.equal(studio.dataset.sheet, "open");
  assert.equal(body.getAttribute("data-ps-dock"), "bottom", "the photo sticks read the side from body");
  dock.click();
  assert.equal(studio.dataset.dock, "top"); assert.equal(dock.getAttribute("aria-pressed"), "true");
  assert.equal(body.getAttribute("data-ps-dock"), "top");
  assert.equal(b.storage.get("apex26.photoDock"), "top");
  assert.equal(b.api.state().dock, "top");
  hide.click();
  assert.equal(studio.dataset.sheet, "collapsed"); assert.equal(hide.getAttribute("aria-expanded"), "false");
  assert.equal(body.getAttribute("data-ps-sheet"), "collapsed", "the sticks read the fold from body");
  assert.equal(hide.textContent, "SHOW"); assert.equal(b.api.state().collapsed, true);
  assert.equal(b.storage.has("apex26.photoCollapsed"), false, "collapse is visit state, not stored");
  b.api.close(false);
  assert.equal(body.getAttribute("data-ps-dock") ?? null, null, "closing drops the body side");
  assert.equal(body.getAttribute("data-ps-sheet") ?? null, null);
  b.api.open();
  assert.equal(studio.dataset.sheet, "collapsed", "the collapse survives a reopen in the same session");
  hide.click(); assert.equal(studio.dataset.sheet, "open"); assert.equal(hide.textContent, "HIDE");
  dock.click(); assert.equal(studio.dataset.dock, "bottom"); assert.equal(b.storage.get("apex26.photoDock"), "bottom");
  const again = boot({ storage: [["apex26.photoDock", "top"]] }); again.api.open();
  assert.equal(again.dom.byId("photo-studio").dataset.dock, "top", "the next visit opens where the player left it");
  assert.equal(again.dom.byId("ps-dock").getAttribute("aria-pressed"), "true");
  const junk = boot({ storage: [["apex26.photoDock", "left"]] }); junk.api.open();
  assert.equal(junk.dom.byId("photo-studio").dataset.dock, "bottom", "an unknown stored side falls back to bottom");
  assert.equal(b.dom.byId("ps-help").textContent.startsWith("WASD move"), true, "a mouse and keyboard keep the key hints");
  const touch = boot({ matchMedia: (q) => ({ matches: q === "(pointer: coarse)" }) }); touch.api.open();
  assert.equal(touch.dom.byId("ps-help").textContent.startsWith("Left stick moves"), true, "a touch phone gets the stick wording");
  assert.equal(touch.dom.byId("ps-help").textContent.includes("WASD"), false);
  const full = boot({ storageFull: true }); full.api.open(); full.dom.byId("ps-dock").click();
  assert.equal(full.dom.byId("photo-studio").dataset.dock, "top", "a failed write still moves the sheet for this visit");
});

test("TIME chips cross day<->night without a synchronous rebuild: deferred, at most one (#7059)", () => {
  const b = boot(), n = { sync: 0, deferred: 0 };
  // The engine seam (weather-arc setTimeOfDay): a day<->dark crossing is a sync Tracks.build unless opt.defer.
  b.G.setTimeOfDay = (v, opt) => {
    if (v === undefined) return b.G.raceTimeOfDay;
    const dark = (t) => t === "night";
    if (dark(v) !== dark(b.G.raceTimeOfDay)) { if (opt && opt.defer) n.deferred++; else n.sync++; }
    b.G.raceTimeOfDay = v; return v;
  };
  b.api.open({ source: "race" });
  const tod = b.dom.byId("ps-tod"); tod.value = "night"; b.dom.dispatch(tod, { type: "change" });
  assert.equal(n.sync, 0, "the chip ran no synchronous rebuild");
  b.dom.byId("ps-cond-reset").click();
  assert.equal(b.G.raceTimeOfDay, "day");
  assert.equal(n.sync, 0, "RESET CONDITIONS ran no synchronous rebuild");
  assert.ok(n.deferred >= 1 && n.deferred <= 2, "each crossing is deferred (the engine coalesces them)");
});

test("library list projects rows without the blob; DOWNLOAD fetches the blob on demand (#7240)", async () => {
  const big = new Blob([new Uint8Array(3 * 1024 * 1024)]);
  const idb = photoDb([{ id: "big", at: 5, title: "Big", thumb: "data:image/jpeg;base64,ZmFrZQ==", blob: big }]);
  const b = boot({ indexedDB: idb }); b.api.open();
  for (let i = 0; i < 6; i++) await turn();
  const row = b.dom.byId("ps-library").children[0];
  assert.ok(row, "the library paints the saved row");
  assert.ok(idb.rows.get("big").blob, "the store still holds the blob");
  assert.ok(idb.kinds.includes("openCursor") && !idb.kinds.includes("getAll"), "list reads by cursor, never getAll (full blobs): " + idb.kinds);
});
test("library list omits background data URLs; MENU BACKGROUND fetches background on demand (#12105)", async () => {
  const BG = "data:image/jpeg;base64,SE9NRQ==";
  const idb = photoDb([{ id: "pic", at: 5, title: "Pic", thumb: "data:image/jpeg;base64,ZmFrZQ==", background: BG, blob: new Blob(["x"]), aspect: "wide" }]);
  const libCtx = vm.createContext({ indexedDB: idb, Blob, setImmediate, queueMicrotask, setTimeout, clearTimeout });
  vm.runInContext(librarySource, libCtx, { filename: absSrc("js/ui/photo-library.js") });
  const list = await libCtx.PhotoLibrary.library("list", null, []);
  assert.equal(list.length, 1);
  assert.equal("background" in list[0], false);
  assert.equal("blob" in list[0], false);
  assert.equal(await libCtx.PhotoLibrary.library("background", "pic"), BG);
  const b = boot({ indexedDB: idb });
  b.win.innerWidth = 852; b.win.innerHeight = 393;
  b.api.open();
  for (let i = 0; i < 6; i++) await turn();
  const albumRow = (await b.api.album())[0];
  assert.equal("background" in albumRow, false);
  const kindsBefore = idb.kinds.length;
  b.dom.byId("ps-library").children[0].children.find((el) => el.textContent.endsWith("MENU BACKGROUND")).click();
  for (let i = 0; i < 8; i++) await turn();
  assert.ok(idb.kinds.slice(kindsBefore).includes("get"), "MENU BACKGROUND reads the row by id before choosing");
  assert.equal(b.storage.get("apex26.photoBackground"), BG);
});
test("an oversize import clears the file input so the same path can be re-picked (#7240)", async () => {
  const b = boot(); b.api.open();
  const input = b.dom.byId("ps-import"); input.value = "C:/big.png";
  Object.defineProperty(input, "files", { value: [{ type: "image/png", size: 13 * 1024 * 1024 }], configurable: true });
  b.dom.dispatch(input, { type: "change" }); await turn();
  assert.equal(input.value, "");
});

// #7923 m6: PhotoLibrary's pure ordering helpers, carved out of PhotoStudioBody unchanged.
test("PhotoLibrary: newest first with an id tiebreak; visit-only photos sort after the stored history once", () => {
  const ctx = vm.createContext({});
  vm.runInContext(librarySource, ctx, { filename: absSrc("js/ui/photo-library.js") });
  const L = ctx.PhotoLibrary;
  assert.equal(L.LIMIT, 6);
  const rows = [{ id: "a", at: 5 }, { id: "c", at: 9 }, { id: "b", at: 5 }];
  assert.deepEqual(rows.slice().sort(L.newestPhotoFirst).map((p) => p.id), ["c", "b", "a"]);
  const session = [{ id: "s1", at: 1, needsOrder: true }, { id: "s2", at: 3 }];
  assert.equal(L.orderVisitPhotos([{ id: "x", at: 7 }], session), 8);
  assert.deepEqual(session.map((p) => [p.id, p.at, "needsOrder" in p]), [["s1", 8, false], ["s2", 3, false]]);
});

test("PhotoStudioBody evaluates before PhotoLibrary exists: the lazy group may load in either order (#8294 red)", () => {
  const ctx = vm.createContext({ console });
  assert.doesNotThrow(() => vm.runInContext(bodySource, ctx, { filename: absSrc("js/ui/photo-studio-ui.js") }));
  assert.equal(typeof ctx.PhotoStudioBody, "object");
});

// #10908: Photo Studio's Day pick on the menu route showed Bahrain's raw NIGHT palette (a 12° sun over a dark
// orange horizon, a near-black car). The pick lit the frame (setTimeOfDay → loadTrack → applyRaceSettings), but
// menuKey carries the time of day, so the Home circuit world ran a fresh menu prep (scheduleFlybyTrack →
// loadTrackStepped → loadTrack) whose palette reset of `frame` nothing re-lit. The prep now re-applies an
// explicit time of day once its build lands.
const menuVm = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
const menuTurn = () => new Promise((r) => setImmediate(r));
const sunElevDeg = (d) => Math.asin(Math.max(-1, Math.min(1, d[1] / Math.hypot(d[0], d[1], d[2])))) * 180 / Math.PI;
const lumaOf = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
async function landMenuWorld(g, idx) {
  const S = g.sandbox, G = g.G, A = S.__apex;
  S.document.getElementById("select").hidden = false;   // the picker is open: the menu prep is live
  G.trackIdx = idx; G.scheduleFlybyTrack(true);
  let now = 1e5;
  for (let i = 0; i < 4000 && !A.menuPrep().world; i++) { g.flushTimers(); g.pumpFrame(now += 16); await menuTurn(); }
  assert.equal(A.menuPrep().world, true, "the menu prep landed a world");
  assert.equal(G.track.def.id, S.Tracks.LIST[idx].id);
}

test("#10908: a Day pick then the menuKey rebuild leaves the Day frame, not Bahrain's night palette", async () => {
  const g = await menuVm.createGame({ carMeshes: false });
  try {
    const S = g.sandbox, G = g.G;
    const idx = S.Tracks.LIST.findIndex((d) => d.id === "bahrain");
    assert.ok(idx >= 0, "bahrain is on the roster");
    assert.equal(S.Tracks.LIST[idx].night, true, "the fixture needs a night-default circuit");
    await landMenuWorld(g, idx);   // the Home circuit at the track default (night)
    const palElev = sunElevDeg(G.track.def.palette.sunDir);
    assert.ok(palElev < 20, "Bahrain's palette sun is low (" + palElev.toFixed(1) + "°): what the bug showed");

    G.setTimeOfDay("day", { defer: true });   // Photo Studio's setTod: a sync rebuild + apply on the menu
    assert.equal(G.raceTimeOfDay, "day");
    await landMenuWorld(g, idx);   // menuKey changed: the prep runs again and its loadTrack resets `frame`

    const sun = sunElevDeg(G.frame.sunDir);
    assert.ok(sun >= 20, "Day sun after the menu rebuild is " + sun.toFixed(1) + "°, want ≥ 20° (palette " + palElev.toFixed(1) + "°)");
    assert.ok(lumaOf(G.frame.ambientSky) > 0.2, "Day ambient sky luma " + lumaOf(G.frame.ambientSky).toFixed(3) + " is above the floor");
    assert.equal(G.frameSky.stars, 0, "no night sky");
    assert.notDeepEqual(Array.from(G.frame.ambientSky), Array.from(G.track.def.palette.ambientSky), "ambient is the Day profile, not def.palette");
  } finally { g.close(); }
});

test("#10908: a Night pick on a day circuit re-lights once menuFinish (and its lamp pre-bake) ends", async () => {
  const g = await menuVm.createGame({ carMeshes: false });
  try {
    const S = g.sandbox, G = g.G, A = S.__apex;
    const idx = S.Tracks.LIST.findIndex((d) => d.id === "monza");
    assert.equal(S.Tracks.LIST[idx].night, false, "the fixture needs a day-default circuit");
    G.raceTimeOfDay = "night";
    await landMenuWorld(g, idx);
    let now = 2e5;
    for (let i = 0; i < 6000 && !A.menuPrep().done; i++) { g.flushTimers(); g.pumpFrame(now += 16); await menuTurn(); }
    assert.equal(A.menuPrep().done, true, "menuFinish ran to its end");
    assert.equal(G.frameSky.stars, 1, "a night sky, not the palette's day");
    assert.ok(lumaOf(G.frame.ambientSky) < 0.1, "night ambient " + lumaOf(G.frame.ambientSky).toFixed(3) + ", not the day palette's");
  } finally { g.close(); }
});

test("#10908: the track-default menu flyby keeps its palette look (no re-light)", async () => {
  const g = await menuVm.createGame({ carMeshes: false });
  try {
    const S = g.sandbox, G = g.G;
    const idx = S.Tracks.LIST.findIndex((d) => d.id === "bahrain");
    assert.equal(G.raceTimeOfDay, "default");
    await landMenuWorld(g, idx);
    assert.deepEqual(Array.from(G.frame.ambientSky), Array.from(G.track.def.palette.ambientSky), "default: frame stays def.palette");
  } finally { g.close(); }
});

test("#11087: a Fog pick at default time of day survives the menuKey rebuild", async () => {
  const g = await menuVm.createGame({ carMeshes: false });
  try {
    const S = g.sandbox, G = g.G, A = S.__apex;
    const idx = S.Tracks.LIST.findIndex((d) => d.id === "bahrain");
    assert.ok(idx >= 0, "bahrain is on the roster");
    assert.equal(G.raceTimeOfDay, "default");
    await landMenuWorld(g, idx);
    const palFog = G.track.def.palette.fogDensity ?? 0;
    G.weather("fog");
    assert.equal(G.raceWeather, "fog");
    await landMenuWorld(g, idx);
    let now = 2e5;
    for (let i = 0; i < 6000 && !A.menuPrep().done; i++) { g.flushTimers(); g.pumpFrame(now += 16); await menuTurn(); }
    assert.equal(A.menuPrep().done, true, "menuFinish re-lit fog after the lamp pre-bake on a night-default circuit");
    assert.ok(G.frame.fogDensity > palFog + 0.0005, "Fog fogDensity " + G.frame.fogDensity + " beats palette " + palFog);
    assert.notDeepEqual(Array.from(G.frame.ambientSky), Array.from(G.track.def.palette.ambientSky), "ambient is the Fog profile, not def.palette");
  } finally { g.close(); }
});

test("imageAspect keeps equal-length backgrounds with identical tails independent", () => {
  const images = [], ready = [];
  class Image { set src(v) { images.push(this); } }
  const ctx = vm.createContext({ Image });
  vm.runInContext(source, ctx, { filename: absSrc("js/ui/photo-studio.js") });
  const P = ctx.PhotoStudio;
  const url = header => "data:image/jpeg;base64," + header + "A".repeat(48);
  const wide = url("AAAA"), tall = url("BBBB");
  P.imageAspect(wide, () => ready.push("wide"));
  P.imageAspect(tall, () => ready.push("tall"));
  P.imageAspect(tall, () => ready.push("again"));
  assert.equal(images.length, 2);
  Object.assign(images[1], { naturalWidth: 400, naturalHeight: 800 }).onload();
  assert.deepEqual(ready, ["tall", "again"]);
  assert.equal(P.imageAspect(wide), 0);
  Object.assign(images[0], { naturalWidth: 800, naturalHeight: 400 }).onload();
  assert.equal(P.imageAspect(tall), 0.5);
  assert.equal(P.imageAspect(wide), 2);
  assert.deepEqual(ready, ["tall", "again", "wide"]);
});

test("imageAspect: failed decodes share the onload eviction, so the cache stays bounded (#11565 G4)", async () => {
  let made = 0;
  class Image { set src(v) { made++; queueMicrotask(() => this.onerror && this.onerror()); } }
  const ctx = vm.createContext({ Image, queueMicrotask, Log: { info: () => {}, warn: () => {} } });
  vm.runInContext(source, ctx, { filename: absSrc("js/ui/photo-studio.js") });
  const P = ctx.PhotoStudio;
  const srcs = Array.from({ length: 6 }, (_, i) => "data:image/jpeg;base64,BAD" + i);
  for (const s of srcs) P.imageAspect(s);
  await new Promise((r) => setImmediate(r));
  assert.equal(made, 6, "six loads started, six failed");
  // A cached key answers with no new Image: count the keys still cached (newest first, so a re-load of an evicted
  // older key cannot evict a newer one before it is counted) — that count is aspects.size.
  let cached = 0;
  for (const s of srcs.slice().reverse()) { const before = made; P.imageAspect(s); if (made === before) cached++; }
  assert.ok(cached <= 5, `aspects.size ${cached} > 5 after 6 failed loads`);
  assert.ok(cached >= 1, "a failed decode is still cached (no retry per gesture)");
});

test("circuit preview uses the captured circuit and survives Studio close independently of Home", async () => {
  const b = boot();
  b.G.track.def = { id: "monza", name: "Monza" };
  b.api.open();
  assert.equal(await b.api.capture(), true);
  const use = b.dom.byId("ps-track-photo"), reset = b.dom.byId("ps-track-reset");
  assert.equal(use.hidden, false);
  assert.equal(use.textContent, "USE FOR CIRCUIT SELECT · Monza");
  assert.equal(reset.hidden, true);
  assert.equal(b.PS.state().captured, true);
  assert.equal(b.api.state().captured, true);
  b.G.track.def = { id: "spa", name: "Spa" };
  use.click();
  assert.equal(b.storage.get("apex26.trackPhoto.monza"), "data:image/jpeg;base64,ZmFrZQ==");
  assert.equal(b.storage.has("apex26.trackPhoto.spa"), false);
  assert.equal(b.storage.has("apex26.photoBackground"), false);
  b.api.close();
  b.G.track.def = { id: "monza", name: "Monza" };
  b.api.open();
  await b.api.capture();
  assert.equal(reset.hidden, false);
  reset.click();
  assert.equal(b.storage.has("apex26.trackPhoto.monza"), false);
  assert.equal(reset.hidden, true);
});

test("a full device keeps the old circuit photo and reports the failure", async () => {
  const queued = [];
  const b = boot({ storageFull: true, onRawSet: k => queued.push(k) });
  b.G.track.def = { id: "monza", name: "Monza" };
  b.storage.set("apex26.trackPhoto.monza", "previous");
  b.api.open();
  await b.api.capture();
  b.dom.byId("ps-track-photo").click();
  assert.equal(b.dom.byId("ps-message").textContent, "Circuit image could not be updated: device storage is full. Clearing a menu background frees the most space.");
  assert.equal(b.storage.get("apex26.trackPhoto.monza"), "previous");
  assert.deepEqual(queued, [], "a refused cosmetic write never enters the save retry queue");
});

test("a failed recapture cannot retarget the previous photo to a different circuit", async () => {
  let fail = false;
  const b = boot({ thumbnail() {
    if (fail) throw new Error("No canvas memory");
    return "data:image/jpeg;base64,ZmFrZQ==";
  } });
  b.G.track.def = { id: "monza", name: "Monza" };
  b.api.open();
  await b.api.capture();
  b.G.track.def = { id: "spa", name: "Spa" };
  fail = true;
  assert.equal(await b.api.capture(), false);
  fail = false;
  b.dom.byId("ps-track-photo").click();
  assert.equal(b.storage.has("apex26.trackPhoto.spa"), false);
  assert.equal(b.storage.has("apex26.trackPhoto.monza"), true);
});

test("circuit photos reserve room for saves and a replacement can reuse its slot", async () => {
  const b = boot();
  b.G.track.def = { id: "monza", name: "Monza" };
  b.storage.set("apex26.trackPhoto.spa", "x".repeat(1000000));
  b.storage.set("apex26.career", "progress");
  b.api.open();
  await b.api.capture();
  b.dom.byId("ps-track-photo").click();
  assert.equal(b.storage.has("apex26.trackPhoto.monza"), false);
  assert.equal(b.storage.get("apex26.career"), "progress");
  b.G.track.def = { id: "spa", name: "Spa" };
  await b.api.capture();
  b.dom.byId("ps-track-photo").click();
  assert.equal(b.storage.get("apex26.trackPhoto.spa"), "data:image/jpeg;base64,ZmFrZQ==");
});

test("circuit stills leave space for the next career save including unrelated origin keys", async () => {
  const data = new Map([["apex26.photoBackground", "a".repeat(1400000)], ["other-app", "b".repeat(500000)]]);
  const localStorage = {
    get length() { return data.size; }, key: i => [...data.keys()][i], getItem: k => data.get(k),
    setItem(k, v) {
      let units = k.length + v.length;
      for (const [key, value] of data) if (k !== key) units += key.length + value.length;
      if (units * 2 > 5000000) throw new Error("Quota");
      data.set(k, v);
    },
  };
  const photo = "data:image/jpeg;base64," + "a".repeat(80000);
  const b = boot({ localStorage, thumbnail: () => photo });
  b.G.track.def = { id: "spa" };
  b.api.open();
  await b.api.capture();
  b.dom.byId("ps-track-photo").click();
  assert.equal(data.get("apex26.trackPhoto.spa"), photo);
  b.G.track.def = { id: "monza" };
  await b.api.capture();
  b.dom.byId("ps-track-photo").click();
  const career = JSON.stringify({ history: "c".repeat(500000) });
  localStorage.setItem("apex26.career", career);
  assert.equal(data.get("apex26.career"), career);
  assert.equal(data.has("apex26.trackPhoto.monza"), false);
  assert.equal(data.get("apex26.trackPhoto.spa"), photo);
  assert.equal(data.get("other-app").length, 500000);
});

// #12913: a 3x iPhone still (2556×1179) encodes over the 84000-char cap at the first steps.
// The fake JPEG grows with pixel count and quality, like a detailed race frame.
function trackLibrary(entries = [], throwAbove = Infinity) {
  const data = new Map(entries), steps = [];
  const document = { createElement: () => {
    const el = { width: 0, height: 0, getContext: () => ({ drawImage: () => {} }) };
    el.toDataURL = (_type, q) => { if (el.width > throwAbove) throw new Error("canvas memory"); steps.push([el.width, el.height, q]); return "data:image/jpeg;base64," + "a".repeat(Math.round(el.width * el.height * q * 0.3)); };
    return el;
  } };
  const localStorage = { get length() { return data.size; }, key: i => [...data.keys()][i], getItem: k => data.get(k),
    setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
  const ctx = vm.createContext({ document, localStorage, PhotoStudio: { TRACK_PHOTO: "apex26.trackPhoto." } });
  vm.runInContext(librarySource, ctx, { filename: absSrc("js/ui/photo-library.js") });
  return { L: ctx.PhotoLibrary, data, steps };
}
const iphone = { tagName: "CANVAS", width: 2556, height: 1179 };

test("a 2556×1179 capture downscales, then stores as a circuit image on a fresh profile (#12913)", () => {
  const { L, data, steps } = trackLibrary();
  assert.equal(L.trackPhoto({ id: "austria" }, iphone), true);
  const photo = data.get("apex26.trackPhoto.austria");
  // The Circuit Select card (select-screen.js showStill) shows only a JPEG data URL up to 84000 chars.
  assert.equal(photo.slice(0, 23), "data:image/jpeg;base64,");
  assert.ok(photo.length <= 84000, `stored ${photo.length} chars`);
  assert.ok(steps.length > 1, "the first step was too large, so it stepped down");
  assert.equal(steps[0][0], 1280);
  assert.ok(steps.at(-1)[0] < 1280);
  assert.equal(L.trackPhoto({ id: "austria" }), true);
});

test("circuit image failures name the real cause (#12913)", () => {
  // Other circuit stills fill the 1M collection: restoring one is the cure.
  const circuits = trackLibrary([["apex26.trackPhoto.spa", "x".repeat(999990)]]);
  assert.equal(circuits.L.trackPhoto({ id: "austria" }, iphone), "circuits");
  assert.equal(circuits.data.has("apex26.trackPhoto.austria"), false);
  // Menu backgrounds and saves fill the origin budget with no other circuit still: not "restore another circuit".
  const storage = trackLibrary([["apex26.photoBackground", "b".repeat(1400000)], ["apex26.photoBackground.portrait", "p".repeat(600000)]]);
  assert.equal(storage.L.trackPhoto({ id: "austria" }, iphone), "storage");
  // A replacement reuses its own slot, so a single full-size still never blocks itself.
  const own = trackLibrary([["apex26.trackPhoto.austria", "x".repeat(84000)]]);
  assert.equal(own.L.trackPhoto({ id: "austria" }, iphone), true);
});

test("a canvas-memory throw at a large step still tries the smaller steps (#12913)", () => {
  // The fake encoder throws above 1000 px, as an iOS canvas-memory limit would.
  const { L, data } = trackLibrary([], 1000);
  assert.equal(L.trackPhoto({ id: "austria" }, iphone), true);
  assert.ok(data.get("apex26.trackPhoto.austria").length <= 84000);
});

test("PhotoLibrary averages RGB on the final sample and keeps that frame's alpha", () => {
  const ctx = vm.createContext({});
  vm.runInContext(librarySource, ctx, { filename: absSrc("js/ui/photo-library.js") });
  const frames = [], sums = new Uint32Array(3);
  const draw = {
    drawImage(src) { this.image = src.image; }, getImageData() { return this.image; },
    putImageData(image) { frames.push([...image.data]); },
  };
  for (const [i, rgb] of [[0, [10, 90, 200, 31]], [1, [20, 70, 0, 75]]]) {
    const src = { width: 1, height: 1, image: { data: new Uint8ClampedArray(rgb) } };
    ctx.PhotoLibrary.accumulate(src, { width: 1, height: 1 }, draw, sums, 2, i === 1);
    assert.equal(src.width, 0);
    assert.equal(src.height, 0);
    assert.equal(frames.length, i);
  }
  assert.deepEqual(frames, [[15, 80, 100, 75]]);
});

// #14106: the real ScriptLoader against a network the test switches. "offline" fires onerror, "empty" fires onload
// without the global (a truncated body), "held" keeps the request pending until release().
function adjustFixture(options = {}) {
  const newer = options.newer ?? false;
  const b = boot({ storage: [["apex26.photoBackground", "data:image/jpeg;base64,ZmFrZQ=="]] });
  b.ctx.UpdateCheck = { blocksLazyLoad: () => newer };
  b.ctx.LoadingScreen = { failText: (text, update) => (newer ? update || "UPDATE READY — RELOAD TO CONTINUE" : text) };
  const net = { mode: "offline", requests: [], held: [], opened: [] };
  b.ctx.editorOpen = (opts) => { net.opened.push(opts.opener); return true; };
  // A global property, not a const: node:vm keeps answering a cached "undefined" for a const declared after the first typeof.
  const online = (el) => { b.ctx.PhotoFrameEditor = { open: (o) => b.ctx.editorOpen(o) }; el.onload(); };
  b.dom.document.head = { appendChild(el) {
    net.requests.push(el.src);
    if (net.mode === "held") net.held.push(() => online(el));
    else queueMicrotask(() => net.mode === "offline" ? el.onerror() : net.mode === "empty" ? el.onload() : online(el));
  } };
  net.release = () => { for (const go of net.held.splice(0)) go(); };
  b.ctx.ApexRoster = { DEFERRED_EDGES: [] };
  vm.runInContext(fs.readFileSync(new URL("../../js/core/script-loader.js", import.meta.url), "utf8"), b.ctx, { filename: absSrc("js/core/script-loader.js") });
  b.api.open({ source: "garage" });
  const button = b.dom.byId("ps-adjust-background"), message = () => b.dom.byId("ps-message").textContent;
  return { b, net, button, message, tap: async () => { button.click(); await turn(); await turn(); } };
}

test("#16188 P3: under a newer build ADJUST BACKGROUND says UPDATE READY, not the connection", async () => {
  const f = adjustFixture({ newer: true });
  f.net.mode = "offline";
  await f.tap();
  assert.equal(f.message(), "UPDATE READY — RELOAD TO CONTINUE");
});

for (const mode of ["offline", "empty"]) test(`#14106: ADJUST BACKGROUND after a failed download (${mode}) says so, and the next tap retries and opens`, async () => {
  const f = adjustFixture();
  f.net.mode = mode;
  await f.tap();
  const first = f.net.requests.length;
  assert.ok(first >= 1); assert.equal(f.net.opened.length, 0);
  assert.match(f.message(), /could not load.*tap again/);
  await f.tap();
  assert.ok(f.net.requests.length > first, "a tap while still failing asks the network again");
  const failed = f.net.requests.length;
  f.net.mode = "online";
  await f.tap();
  assert.equal(f.net.requests.length, failed + 1);
  assert.equal(f.net.opened.length, 1);
  assert.ok(f.net.opened[0] === f.button, "focus returns to the tapped button");   // never a deep diff of the DOM
  assert.equal(f.message(), "", "the retry message goes once the editor opens");
  await f.tap();
  assert.equal(f.net.requests.length, failed + 1, "a loaded editor is reused");
  assert.equal(f.net.opened.length, 2);
});

test("#14106: concurrent ADJUST taps share one download and open for the latest opener", async () => {
  const f = adjustFixture(), older = {}, newer = {};
  f.net.mode = "held";
  const both = [f.b.PS.adjust({ opener: older }), f.b.PS.adjust({ opener: newer })];
  await turn();
  assert.equal(f.net.requests.length, 1);
  f.net.release();
  assert.deepEqual(await Promise.all(both), [true, true]);
  assert.ok(f.net.opened.length && f.net.opened.every((o) => o === newer));
});

for (const [left, leave] of [
  ["closed", (api) => api.close(false)],
  ["closing", (api) => api.close(true)],
  ["closed and reopened", (api) => { api.close(false); api.open({ source: "garage" }); }],
]) test(`#14306: a download that lands after Photo Studio is ${left} opens nothing, and the next tap works`, async () => {
  const f = adjustFixture();
  f.net.mode = "held";
  await f.tap();
  assert.equal(f.net.held.length, 1);
  const raf = f.b.ctx.requestAnimationFrame;
  if (left === "closing") f.b.ctx.requestAnimationFrame = () => 1;   // hold the restore: the Studio is still up but leaving
  leave(f.b.api);
  if (left === "closing") assert.equal(f.b.api.state().open, true);
  f.net.release(); await turn(); await turn();
  assert.equal(f.net.opened.length, 0, "the asking visit is over");
  f.b.ctx.requestAnimationFrame = raf;
  if (left === "closing") f.b.api.close(false);
  if (!f.b.api.state().open) f.b.api.open({ source: "garage" });
  await f.tap();
  assert.equal(f.net.opened.length, 1);
  assert.ok(f.net.opened[0] === f.button);
  assert.equal(f.net.requests.length, 1, "the late download is reused");
});

test("#14106: a failed editor load leaves a reopened Studio's message alone", async () => {
  const f = adjustFixture();
  f.button.click();
  f.b.api.close(false); f.b.api.open({ source: "garage" });
  const before = f.message();
  await turn(); await turn();
  assert.equal(f.message(), before);
  assert.doesNotMatch(f.message(), /could not load/);
});

test("#14772: an online race that ends under the pause closes an open Photo Studio", async () => {
  let studio = null;   // game.js's own instance, taken from the factory it calls
  const g = await createGame({ track: "monza", carMeshes: false, onEval(rel, ctx) {
    if (rel !== "js/ui/photo-studio.js") return;
    const mod = ctx.PhotoStudio;
    ctx.PhotoStudio = Object.freeze({ ...mod, create: (...args) => (studio = mod.create(...args)) });
  } });
  try {
    const G = g.G, doc = g.sandbox.document, $ = (id) => doc.getElementById(id);
    await g.race("monza", "day", "dry", { laps: 3 });
    g.step(30);
    $("pausebtn").onclick();
    await studio.ensureLoaded();
    await $("pm-photo").onclick({ currentTarget: $("pm-photo") });
    assert.equal(studio.state().open, true, "precondition: the studio is open over the pause");
    G.netPlay.active = () => true;   // VS FRIEND: the race ran on, and the rival's flag or the host's RESULT ends it
    const calls = [], close = studio.close;
    studio.close = (...args) => { calls.push(args); return close(...args); };
    G.endRace();
    assert.equal(G.state, "results");
    assert.deepEqual(calls, [[false]], "endRace closes the studio without going back to the pause card");
    assert.equal(studio.state().open, false);
    assert.equal(doc.body.classList.contains("photo-studio-open"), false);
    assert.equal(g.made.Photomode.photoState.mode, false);
    assert.equal($("pausemenu").hidden, true);
  } finally { g.close(); }
});

test("a refused menu background does not raise NOT SAVING or queue a retry (#14979)", () => {
  const disk = new Map([["apex26.photoBackground", "data:image/jpeg;base64,T0xE"]]);
  let full = true;
  const localStorage = makeStorage(disk);
  const setItem = localStorage.setItem;
  localStorage.setItem = (k, v) => { if (full) { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; } setItem(k, v); };
  const ctx = vm.createContext({
    console, Log: { warn() {}, info() {}, error() {}, debug() {} },
    localStorage,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.dispatchEvent = () => {};
  seedSaveMigrate(ctx);
  vm.runInContext(fs.readFileSync(new URL("../../js/core/store.js", import.meta.url), "utf8") + "\n;globalThis.GameStore = GameStore;", ctx,
    { filename: absSrc("js/core/store.js") });
  vm.runInContext(source, ctx, { filename: absSrc("js/ui/photo-studio.js") });
  const store = ctx.GameStore.store, PS = ctx.PhotoStudio;
  const seen = [];
  store.subscribe((c) => seen.push(c));
  const img = "data:image/jpeg;base64,TkVX";
  assert.equal(PS.setBackground(img, "landscape"), false);
  assert.equal(store.writeFailed(), null);
  assert.equal(store.failedKeys().length, 0);
  assert.equal(seen.filter((c) => c && c.local && c.durable === false).length, 0);
  assert.equal(disk.get("apex26.photoBackground"), "data:image/jpeg;base64,T0xE");
  full = false;
  store.retryFailed();
  assert.equal(disk.get("apex26.photoBackground"), "data:image/jpeg;base64,T0xE", "SAVE RETRY must not install the refused photo");
});
