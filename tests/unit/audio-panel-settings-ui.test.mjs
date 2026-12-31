/* audio-panel-settings-ui.test.mjs — MUSIC & SOUND panel UX (Radio round 4):
 * opened <details> folds scroll into view inside #audioset-inner; ENGINE TONE
 * help copy matches team-profile readouts. Run: node --test tests/unit/audio-panel-settings-ui.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";

import { ROOT } from "../helpers/root.mjs";
const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");
const panelSrc = () => read("js/audio/panel.js").replace(/^const\b/gm, "var");

function bootPanelOnAudioInner(radioGlobals = null, { audio = null, stored = null, onPaint = null } = {}) {
  const dom = makeDom();
  const inner = dom.makeElement("div", "audioset-inner");
  dom.body.appendChild(inner);
  const details = dom.makeElement("details", "as-sp-wrap");
  details.tagName = "DETAILS";
  let open = false;
  Object.defineProperty(details, "open", {
    get: () => open,
    set: (v) => { open = !!v; },
    configurable: true,
  });
  const summary = dom.makeElement("summary");
  summary.tagName = "SUMMARY";
  const foldBody = dom.makeElement("div", "as-sp-body");
  let scrollCalls = 0;
  let scrollOpts = null;
  foldBody.scrollIntoView = (opts) => { scrollCalls++; scrollOpts = opts; };
  details.appendChild(summary);
  details.appendChild(foldBody);
  inner.appendChild(details);

  const wired = new Map();
  const SettingRow = {
    wire(id, o) { wired.set(id, o); return null; },
    paint(el, value, values) { if (onPaint) onPaint(el, value, values); }, optionDisabled() {}, disable() {}, labels: (l) => l.map((v) => [v, v]),
  };
  const GameAudio = {
    init() {}, setEnabled() {}, setMusicEnabled() {}, setSfxEnabled() {}, setUiEnabled() {},
    setMusicVolume: (v) => v, setSfxVolume: (v) => v, setRadioFx() {}, setRadioPreset() {},
    sourceCounts: () => ({ builtin: 0, user: 0 }), musicSource: () => "all", setMusicSource: (v) => v,
    trackName: () => "", uiTick() {}, skipTrack() {}, prevTrack() {},
    profile: () => "team", setProfile: (v) => v,
    tune: () => ({ pitch: 1, detune: 1, revRange: 1, brightness: 1, whine: 1, sub: 1, limiter: 1 }),
    setTune: (v) => v,
    layers: () => ({ whine: true, harvest: true, ers: true, wind: true, limiter: true, screech: true }),
    setLayer: () => {}, radioFxLevel: () => 1,
    granular: () => ({ on: true, ready: false, active: false, period: 0 }),
    setGranular: (v) => v, grain: () => ({ on: true, ready: false, active: false, period: 0 }), setGrain: (v) => v,
    ...(audio || {}),
  };
  const store = stored
    ? { get: (k, d) => (stored.has(k) ? stored.get(k) : d), set: (k, v) => { stored.set(k, v); }, subscribe: () => () => {} }
    : { get: (_k, d) => d, set() {}, subscribe: () => () => {} };
  const G = {
    $: (id) => dom.byId(id),
    els: { soundbtn: dom.byId("soundbtn") },
    store,
    soundOn: true, musicEnabled: true, state: "menu",
  };
  const scrollFadeCalls = [];
  const sb = {
    Math, JSON, Object, Array, String, Number, console,
    document: dom.document, window: null,
    GameAudio, SettingRow, G,
    ScrollFade: { refresh: () => scrollFadeCalls.push("refresh") },
    ...(radioGlobals || {}),
  };
  sb.window = sb;
  const ctx = withM4(vm.createContext(sb));
  seedLog(ctx);
  seedDom(ctx);
  vm.runInContext(read("js/ui/setting-row.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/ui/setting-row.js") });
  // The shell's option rows are not in mini-dom: a recording stub stands in for the real rows.
  if (onPaint) sb.SettingRow = SettingRow;
  vm.runInContext(read("js/audio/panel-tone.js"), ctx, { filename: absSrc("js/audio/panel-tone.js") });
  vm.runInContext(`${panelSrc()}; globalThis.__audioPanel = AudioPanel;`, ctx, { filename: absSrc("js/audio/panel.js") });
  if (radioGlobals) {
    vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
    G.state = "race"; G.paused = true;
    G.radio = vm.runInContext("RadioVoice.create(G)", ctx);
  }
  for (const [, id, title] of read("index.html").matchAll(/<input id="(as-t-[\w-]+)"[^>]*data-tone-label="([^"]+)"/g)) {
    dom.byId(id).dataset.toneLabel = title;
  }
  const panel = ctx.__audioPanel.create(G);
  return { dom, G, ctx, panel, wired, details, foldBody, scrollCalls: () => scrollCalls, scrollOpts: () => scrollOpts, scrollFadeCalls };
}

test("opening a fold inside #audioset-inner scrolls its body into view and refreshes ScrollFade", () => {
  const h = bootPanelOnAudioInner();
  assert.equal(h.scrollCalls(), 0);
  h.details.open = true;
  h.dom.dispatch(h.details, { type: "toggle", bubbles: true });
  assert.equal(h.scrollCalls(), 1, "the opened fold body must scrollIntoView");
  assert.equal(h.scrollOpts().block, "nearest");
  assert.equal(h.scrollOpts().inline, "nearest");
  assert.deepEqual(h.scrollFadeCalls, ["refresh"]);
});

test("every ENGINE TONE slider reproduces all named presets and displays the factory trim before boot", () => {
  // tone-model.js promises "the panel's step table still lands on each one". BOOST ships
  // 1.12 and TURBO .62: on the old .25 grid the thumb sat at 1.0/.5 and the first drag
  // wrote a value the shipped voice (and the team profile match) could not return to.
  const html = read("index.html");
  const ctx = vm.createContext({});
  vm.runInContext(read("js/audio/tone-model.js"), ctx, { filename: absSrc("js/audio/tone-model.js") });
  const { TUNE_DEF, TUNE_RANGE, SOUND_PROFILES } = vm.runInContext("GameAudioToneModel", ctx);
  // The {k, lo, step} rows live in js/audio/panel-tone.js; their ids stay in panel.js's `ids.tone` (#9274 m2).
  const owner = read("js/audio/panel.js");
  const toneAt = owner.indexOf("tone: {", owner.indexOf("AudioPanelTone.create("));
  const toneIds = Object.fromEntries([...owner.slice(toneAt, owner.indexOf("}", toneAt)).matchAll(/(\w+): "(as-t-[\w-]+)"/g)]
    .map((m) => [m[1], m[2]]));
  const rows = [...read("js/audio/panel-tone.js").matchAll(/\{ k: "(\w+)",\s*lo: ([\d.]+),\s*step: ([\d.]+) \}/g)]
    .map((m) => ({ k: m[1], id: toneIds[m[1]], lo: +m[2], step: +m[3] }));
  assert.ok(rows.every((r) => r.id), "every TONE row has its id in panel.js ids.tone");
  assert.ok(rows.length >= 20, "found the TONE rows (" + rows.length + ")");
  for (const r of rows) {
    for (const [name, profile] of Object.entries(SOUND_PROFILES)) {
      const trim = profile?.[r.k] ?? TUNE_DEF[r.k];
      const idx = Math.round((trim - r.lo) / r.step);
      assert.ok(Math.abs(r.lo + idx * r.step - trim) < 1e-9, `${r.id}: ${name} trim ${trim} must round-trip`);
      assert.ok(trim >= r.lo && trim <= TUNE_RANGE[r.k][1], `${r.id}: ${name} is within range`);
    }
    assert.ok(html.includes(`id="${r.id}-v">${Math.round(TUNE_DEF[r.k] * 100)}</b>`), `${r.id}: factory readout`);
    const tag = html.match(new RegExp('<input id="' + r.id + '"[^>]*>'));
    assert.ok(tag, `${r.id} is in index.html`);
    const max = +tag[0].match(/max="(\d+)"/)[1];
    const top = Math.round((TUNE_RANGE[r.k][1] - r.lo) / r.step);
    assert.ok(max >= top, `${r.id}: max ${max} cannot reach the range top (${top} steps)`);
  }
});

test("ENGINE TONE PITCH CURVE help describes team factory readouts, not 100 on every slider", () => {
  const html = read("index.html");
  const start = html.indexOf('id="as-engine-details"');
  assert.ok(start >= 0);
  const end = html.indexOf("</details>", start);
  const block = html.slice(start, end);
  assert.doesNotMatch(block, /100 leaving it unchanged/i,
    "TEAM profile shows PITCH 85, REV 130, etc. — 100 is not the factory default on every slider");
  assert.match(block, /restores that profile/i,
    "help names what RESET TO TEAM SOUND does (setProfile team via panel.js)");
  assert.match(block, /factory mix/i);
});

function bootRecordedPanel() {
  const leaves = [], observers = [], speaks = [], stops = [], loads = [];
  let ready = false;
  const pack = { load: () => new Promise(resolve => loads.push(resolve)), ready: () => ready, remaining: () => 0, ensure() {},
    stop() { stops.push(true); }, speak(id, text, opt) { speaks.push({ id, text, volume: opt.volume }); return true; }, releaseExcept() {}, debug: () => ({}) };
  const h = bootPanelOnAudioInner({ SettingsNav: { onLeave(fn) { leaves.push(fn); } }, VoicePack: { create: () => pack, choices: () => [] },
    setTimeout: () => 1, clearTimeout() {},
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe(el) { observers.push({ el, fn: this.fn }); } },
    speechSynthesis: { speak() {}, cancel() {}, resume() {}, getVoices: () => [] }, SpeechSynthesisUtterance: function(text) { this.text = text; } });
  h.G.announcer = { available: () => true, enabled: () => true, stop() {} };
  // The settings dialog stays open and its pause card stays hidden throughout.
  h.dom.byId("pmsettings").hidden = false; h.dom.byId("audioset").hidden = false; h.dom.byId("pausemenu").hidden = true;
  h.dom.document.createTextNode = text => { const node = h.dom.makeElement("span"); node.nodeType = 3; node.textContent = text; return node; };
  for (const id of ["as-mvol", "as-svol", "as-rvol", "as-rfx"]) {
    const row = h.dom.makeElement("label"); row.className = "tune-row"; row.appendChild(h.dom.byId(id));
  }
  h.dom.dispatch(h.dom.byId("pm-audio"), { type: "click" });
  return { ...h, leaves, observers, speaks, stops, loads, ready() { ready = true; } };
}

test("recorded voices keep their own level slider and TEST uses its volume", () => {
  const h = bootRecordedPanel();
  h.ready();
  for (const ch of ["radio", "control", "coach", "announcer"]) {
    const slider = h.dom.byId("as-v-" + ch + "-level");
    assert.ok(slider && !slider.disabled, ch);
    slider.value = "35";
    slider.oninput();
    assert.equal(h.G.radio.tuneFor(ch).level, 0.35);
    assert.equal(h.G.radio.recordedOn(ch), true);
  }
  h.dom.byId("as-v-radio-test").onclick();
  assert.equal(h.speaks.at(-1).volume, h.G.radio.volume() * 0.35);
});

test("leaving audio retires its pending recorded TEST while settings remains open", async () => {
  for (const ending of ["back", "other-page", "panel-hidden", "dialog-hidden", "close", "cancel", "stay"]) {
    const h = bootRecordedPanel(), button = h.dom.byId("as-v-radio-test");
    assert.equal(typeof button.onclick, "function", "the actual panel TEST button owns the preview");
    button.onclick();
    assert.equal(h.loads.length, 1);
    const generation = h.G.radio.previewGeneration();
    if (ending === "back" || ending === "other-page") h.leaves.forEach(fn => fn("audio"));
    else if (ending === "panel-hidden" || ending === "dialog-hidden") {
      const el = h.dom.byId(ending === "panel-hidden" ? "audioset" : "pmsettings"); el.hidden = true;
      h.observers.filter(o => o.el === el).forEach(o => o.fn([]));
    } else if (ending === "close" || ending === "cancel") h.dom.dispatch(h.dom.byId("pmsettings"), { type: ending });
    else h.leaves.forEach(fn => fn("display")); // leaving another page is unrelated
    h.ready(); h.loads.forEach(resolve => resolve(true));
    for (let i = 0; i < 4; i++) await Promise.resolve();
    assert.equal(h.speaks.length, ending === "stay" ? 1 : 0, ending);
    assert.equal(h.G.radio.previewGeneration() === generation, ending === "stay", ending);
    if (["back", "other-page", "stay"].includes(ending)) {
      assert.equal(h.dom.byId("pmsettings").hidden, false);
      assert.equal(h.dom.byId("pausemenu").hidden, true);
    }
    assert.equal(h.G.store.get("radioVoice", false), false, "TEST works independently of automatic radio policy");
  }
});

test("audio page leave preserves a later independent voice and does not stop unowned race radio", async () => {
  const h = bootRecordedPanel();
  h.dom.byId("as-v-radio-test").onclick();
  const panelGeneration = h.G.radio.previewGeneration();
  assert.equal(h.G.radio.preview("control", "Independent later test"), true);
  const newer = h.G.radio.previewGeneration(), stopped = h.stops.length;
  assert.notEqual(newer, panelGeneration);
  h.leaves.forEach(fn => fn("audio"));
  assert.equal(h.G.radio.previewGeneration(), newer);
  assert.equal(h.stops.length, stopped, "stale panel ownership cannot stop a newer voice");
  h.ready(); h.loads.forEach(resolve => resolve(true));
  for (let i = 0; i < 4; i++) await Promise.resolve();
  assert.equal(h.speaks.length, 1, "only the independent newer preview plays");
  for (const hadPanelPreview of [false, true]) {
    const race = bootRecordedPanel();
    if (hadPanelPreview) race.dom.byId("as-v-radio-test").onclick();
    race.ready(); race.G.paused = false; race.G.radio.setEnabled(true);
    assert.equal(race.G.radio.say("BOX BOX BOX", 3, "info"), true);
    const raceGeneration = race.G.radio.previewGeneration(), raceStops = race.stops.length;
    race.leaves.forEach(fn => fn("audio"));
    race.loads.forEach(resolve => resolve(true));
    for (let i = 0; i < 4; i++) await Promise.resolve();
    assert.equal(race.G.radio.previewGeneration(), raceGeneration);
    assert.equal(race.stops.length, raceStops, "page cleanup never halts newer/unowned live race radio");
    assert.equal(race.speaks.length, 1, "the actual race transmission survives without a stale TEST playing");
  }
});

// #13104 m1: a system-voice announcer TEST started from the panel is the panel's to stop.
test("leaving audio stops the system-voice announcer sample the panel started, and only that one", () => {
  for (const tested of [true, false]) {
    const h = bootRecordedPanel();
    let samples = 0, stops = 0;
    h.G.announcer = { available: () => true, enabled: () => true, sample: () => { samples++; return true; }, stop: () => { stops++; } };
    h.G.radio.recordedOn = () => false;   // no recorded announcer: TEST takes the speech-synthesis sample path
    if (tested) h.dom.byId("as-v-announcer-test").onclick();
    assert.equal(samples, tested ? 1 : 0);
    h.leaves.forEach(fn => fn("audio"));
    assert.equal(stops, tested ? 1 : 0, tested ? "the panel's sample is cancelled on leave" : "an unowned announcer read is left alone");
    h.leaves.forEach(fn => fn("audio"));
    assert.equal(stops, tested ? 1 : 0, "stopped once, then no longer owned");
  }
});
test("a panel announcer sample that already finished is not stopped on leave", () => {
  const h = bootRecordedPanel();
  let stops = 0, talking = true;
  h.G.announcer = { available: () => true, enabled: () => true, sample: () => true, speaking: () => talking, stop: () => { stops++; } };
  h.G.radio.recordedOn = () => false;
  h.dom.byId("as-v-announcer-test").onclick();
  talking = false;
  h.leaves.forEach(fn => fn("audio"));
  assert.equal(stops, 0, "nothing of the panel's is still speaking");
});

// #13104 m3: one fold paint per panel sync, and a voice slider drag repaints only its readout.
test("syncAudioPanel paints the audio folds once; a voice slider drag frame does not resync the panel", () => {
  const h = bootRecordedPanel();
  let folds = 0;
  h.ctx.__countFold = () => { folds++; };
  vm.runInContext("Dom = Object.assign({}, Dom, { paintFold(t, b) { if (t && t.id === 'as-music-sum') __countFold(); return Dom.__real(t, b); }, __real: Dom.paintFold });", h.ctx);
  h.dom.dispatch(h.dom.byId("pm-audio"), { type: "click" });
  assert.equal(folds, 1, "one paintAudioFolds per syncAudioPanel");
  const slider = h.dom.byId("as-v-radio-pitch");
  slider.value = "120"; folds = 0;
  slider.oninput();
  assert.equal(h.G.radio.tuneFor("radio").pitch, 1.2);
  assert.equal(h.dom.byId("as-v-radio-pitch-v").textContent, "1.20");
  assert.equal(folds, 0, "a drag frame repaints only its readout");
  slider.onchange();
  assert.equal(folds, 1, "the change repaints the panel once");
});

// #9274 m2 characterization: the ENGINE TONE surface (profile row, tuner
// sliders, layer switches, RESET) paints and persists the same DOM and store
// writes wherever its code lives. A stateful GameAudio double stands in for
// the engine; the ids come from the shell, not from the panel source.
function bootTonePanel() {
  const html = read("index.html");
  const sliders = [...html.matchAll(/<input id="(as-t-[\w-]+)"/g)].map((m) => m[1]);
  const layerIds = [...html.matchAll(/id="(as-l-[\w-]+)"/g)].map((m) => m[1]);
  const PRESET = { team: { pitch: 0.85, revRange: 1.3, boost: 1.12 }, broadcast: { pitch: 0.9, brightness: 1.2, boost: 1.2 } };
  const FLAT = { idle: 1, pitch: 1, revRange: 1, curve: 1, gravel: 0.5, detune: 0.5, brightness: 1, sub: 0.5, limiter: 0.5,
    limRate: 1, limPitch: 0.5, boost: 1, boostPitch: 1, whine: 0.5, harvest: 0.5, wind: 0.5, screech: 0.5, brakes: 0.5,
    shift: 0.5, rivals: 0.5, reverb: 1, overrun: 1, engine: 1, kerb: 1, kerbPitch: 1, crowd: 1, weather: 1, impact: 1, alerts: 1, alertPitch: 1, menu: 1, menuPitch: 1 };
  let profile = "team", tune = { ...FLAT, ...PRESET.team };
  const layers = { whine: true, harvest: true, ers: true, wind: true, limiter: true, screech: true,
    sub: true, gravel: true, brakes: true, rivals: true, reverb: true, overrun: true, kerb: true, crowd: true, weather: true };
  // Like GameAudioToneModel.nameForTune: a tune dragged back onto a preset takes that name again.
  const nameFor = () => Object.keys(PRESET).find((n) => Object.entries({ ...FLAT, ...PRESET[n] }).every(([k, v]) => Math.abs(tune[k] - v) < 1e-6)) || "custom";
  const calls = [], paints = [];
  const audio = {
    profile: () => profile,
    setProfile: (n) => { calls.push(["setProfile", n]); profile = PRESET[n] ? n : "team"; tune = { ...FLAT, ...PRESET[profile] }; return profile; },
    tune: () => ({ ...tune }),
    setTune: (o) => { calls.push(["setTune", JSON.stringify(o)]); Object.assign(tune, o); profile = nameFor(); },
    layers: () => ({ ...layers }),
    setLayer: (k, on) => { calls.push(["setLayer", k, on]); layers[k] = !!on; },
    uiTick: () => calls.push(["uiTick"]),
    startMusic() {}, stopMusic() {}, unlock() {}, resume() {}, menuMusic() {},
  };
  const stored = new Map([["sndProfile", "broadcast"], ["sndTune", { pitch: 1.07, wind: 0.75 }], ["sndLayers", { whine: false, ers: "no" }]]);
  const h = bootPanelOnAudioInner(null, { audio, stored, onPaint: (el, v, values) => paints.push([el, v, values]) });
  h.dom.document.createTextNode = (text) => { const node = h.dom.makeElement("span"); node.nodeType = 3; node.textContent = text; return node; };
  for (const id of ["as-mvol", "as-svol", "as-rvol", "as-rfx"]) {
    const row = h.dom.makeElement("label"); row.className = "tune-row"; row.appendChild(h.dom.byId(id));
  }
  const snap = () => ({
    sliders: Object.fromEntries(sliders.map((id) => [id, [h.dom.byId(id).value, h.dom.byId(id + "-v").textContent]])),
    layers: Object.fromEntries(layerIds.map((id) => [id, [h.dom.byId(id).classList.contains("active"), h.dom.byId(id).getAttribute("aria-pressed")]])),
    note: h.dom.byId("as-p-note").textContent,
    paint: paints.filter(([el]) => el === h.dom.byId("as-p")).map(([, v, values]) => ["as-p", v, values.map((r) => r.join(":")).join(",")]).pop() || null,
    store: Object.fromEntries([...stored].map(([k, v]) => [k, JSON.stringify(v)])),
  });
  return { ...h, sliders, layerIds, calls, paints, snap, stored };
}

test("ENGINE TONE characterization: stored tone restores, then sliders, layers, profile row and RESET paint and persist the same", () => {
  const h = bootTonePanel();
  assert.equal(h.sliders.length, 32);
  assert.equal(h.layerIds.length, 15);
  h.panel.init();
  const restored = h.calls.slice();
  assert.deepEqual(restored.filter((c) => c[0] !== "uiTick"),
    [["setProfile", "broadcast"], ["setTune", JSON.stringify({ pitch: 1.07, wind: 0.75 })], ["setLayer", "whine", false]]);
  const afterInit = h.snap();
  // The restore runs before any repaint: init's own sync leaves the tone surface as the stored state.
  assert.deepEqual(afterInit.sliders["as-t-pitch"], ["47", "107"]);
  assert.deepEqual(afterInit.sliders["as-t-wind"], ["15", "75"]);
  assert.deepEqual(afterInit.layers["as-l-whine"], [false, "false"]);
  assert.deepEqual(afterInit.layers["as-l-ers"], [true, "true"]);
  assert.equal(afterInit.note, "Your own tune. RESET returns to your team's engine sound.");
  assert.deepEqual(afterInit.paint, ["as-p", "custom",
    "team:TEAM,broadcast:BROADCAST,trackside:TRACKSIDE,cockpit:COCKPIT,v10:V10,custom:CUSTOM:true"]);

  // Profile row write: setProfile, persist profile + tune, repaint.
  h.calls.length = 0;
  h.wired.get("as-p").write("broadcast");
  assert.deepEqual(h.calls, [["setProfile", "broadcast"], ["uiTick"]]);
  assert.equal(h.wired.get("as-p").read(), "broadcast");
  const s1 = h.snap();
  assert.equal(s1.note, "Bright and forward, with the turbo up and the idle clean. The TV mix.");
  assert.deepEqual(s1.sliders["as-t-pitch"], ["30", "90"]);
  assert.deepEqual(s1.sliders["as-t-bright"], ["90", "120"]);
  assert.equal(s1.store.sndProfile, '"broadcast"');
  assert.equal(JSON.parse(s1.store.sndTune).boost, 1.2);

  // Slider drag: setTune on input (no store write), persist on change.
  const pitch = h.dom.byId("as-t-pitch");
  pitch.value = "40";
  h.calls.length = 0;
  pitch.oninput();
  assert.deepEqual(h.calls, [["setTune", JSON.stringify({ pitch: 0.6 + 40 * 0.01 })]]);
  assert.equal(h.snap().store.sndProfile, '"broadcast"', "input writes nothing");
  assert.deepEqual(h.snap().sliders["as-t-pitch"], ["40", "100"]);
  pitch.onchange();
  const s2 = h.snap();
  assert.equal(s2.store.sndProfile, '"custom"');
  assert.equal(JSON.parse(s2.store.sndTune).pitch, 0.6 + 40 * 0.01);
  assert.equal(s2.paint[1], "custom");

  // Layer switch: toggles, stores the whole layer map, repaints, ticks.
  h.calls.length = 0;
  h.dom.byId("as-l-sub").onclick();
  assert.deepEqual(h.calls, [["setLayer", "sub", false], ["uiTick"]]);
  const s3 = h.snap();
  assert.deepEqual(s3.layers["as-l-sub"], [false, "false"]);
  assert.equal(JSON.parse(s3.store.sndLayers).sub, false);

  // RESET: every layer on, layer map stored, TEAM profile, tick.
  h.calls.length = 0;
  h.dom.byId("as-t-reset").onclick();
  assert.deepEqual(h.calls, [...h.layerIds.map((id) => ["setLayer", id.slice(5), true]), ["setProfile", "team"], ["uiTick"]]);
  const s4 = h.snap();
  assert.ok(Object.values(s4.layers).every(([on, aria]) => on && aria === "true"));
  assert.equal(s4.store.sndProfile, '"team"');
  assert.equal(s4.note, "Follows your team's engine — the default sound.");
  assert.deepEqual(s4.sliders["as-t-boost"], ["112", "112"]);
  assert.deepEqual(s4.sliders["as-t-range"], ["110", "130"]);
});

test("a tone slider drag repaints only its readout; the full sync runs only when the profile flips", () => {
  const h = bootTonePanel();
  h.panel.init();
  h.wired.get("as-p").write("broadcast");
  const rowPaints = () => h.paints.filter(([el]) => el === h.dom.byId("as-p")).length;
  const pitch = h.dom.byId("as-t-pitch");
  const drag = (v) => { const n = rowPaints(); pitch.value = v; pitch.oninput(); return rowPaints() - n; };
  assert.equal(drag("40"), 1, "the flip to custom syncs the whole panel once");
  assert.equal(h.snap().paint[1], "custom");
  assert.equal(h.snap().note, "Your own tune. RESET returns to your team's engine sound.");
  assert.equal(drag("41"), 0);
  assert.equal(drag("42"), 0);
  assert.equal(h.dom.byId("as-t-pitch-v").textContent, "102");
  assert.equal(pitch.getAttribute("aria-valuetext"), "102%");
  assert.equal(drag("30"), 1, "dragging back onto the preset syncs once more");
  assert.equal(h.snap().paint[1], "broadcast");
});

test("Kerb pitch persists independently of level and resets with the sound profile", () => {
  const h = bootTonePanel();
  h.panel.init();
  const slider = h.dom.byId("as-t-kerb-pitch");
  assert.equal(slider.parentElement.className, "tune-row");
  assert.equal(slider.parentElement.children[0].className, "tune-label");
  slider.value = "20";
  slider.oninput();
  slider.onchange();
  assert.equal(h.stored.get("sndTune").kerbPitch, 1.5);
  assert.equal(h.stored.get("sndTune").kerb, 1);
  h.dom.byId("as-l-kerb").onclick();
  assert.equal(h.stored.get("sndLayers").kerb, false);
  h.dom.byId("as-t-reset").onclick();
  assert.equal(h.stored.get("sndTune").kerbPitch, 1);
  assert.equal(h.stored.get("sndLayers").kerb, true);
});

test("a muted or switched-off group says why and never writes a preference (#15783)", () => {
  const h = bootPanelOnAudioInner();
  const inner = h.dom.byId("audioset-inner");
  for (const id of ["as-music", "as-sound"]) inner.appendChild(h.dom.byId(id));
  for (const id of ["as-mvol", "as-svol", "as-rvol", "as-rfx"]) {
    const row = h.dom.makeElement("label"); row.className = "tune-row"; inner.appendChild(row); row.appendChild(h.dom.byId(id));
  }
  const box = (id) => inner.children.find((c) => c.id === id + "-why");
  const why = (id) => (box(id).hidden ? "" : box(id).children[0].textContent);
  const sync = () => h.dom.dispatch(h.dom.byId("pm-audio"), { type: "click", bubbles: true });
  sync();
  assert.equal(why("as-music"), "");
  assert.equal(why("as-sound"), "");
  h.G.musicEnabled = false; sync();
  assert.equal(why("as-music"), "MUSIC is OFF, so MUSIC VOLUME cannot change.");
  assert.equal(box("as-music").children[1].hidden, true);
  assert.equal(why("as-sound"), "");
  h.G.soundOn = false; sync();
  const muted = "Muted: MASTER SOUND is OFF. ";
  assert.equal(why("as-music"), muted + "MUSIC stays OFF and its volume is kept.");
  assert.equal(why("as-sound"), muted + "SOUND EFFECTS stays ON and its volume is kept.");
  assert.equal(h.dom.byId("as-svol").getAttribute("aria-describedby"), "as-sound-why-text");
  assert.equal(h.dom.byId("as-ui-sel").getAttribute("aria-describedby"), "as-sound-why-text");
  h.G.musicEnabled = true; sync();
  assert.equal(why("as-music"), muted + "MUSIC stays ON and its volume is kept.");
  const go = box("as-music").children[1];
  assert.equal(go.hidden, false);
  go.onclick();
  assert.equal(h.G.soundOn, false, "the shortcut only moves focus");
  assert.equal(h.G.musicEnabled, true);
});
