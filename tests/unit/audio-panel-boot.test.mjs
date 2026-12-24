/* audio-panel-boot.test.mjs — AudioPanel.init restores the MUSIC switch
 * BEFORE the master SOUND gate (round-2 hunt, audio F5): setSound(true) starts
 * the menu track, and soundtrack.js's own switch defaults ON, so with the old
 * order a MUSIC OFF player still fetched and decoded menu.mp3 at boot.
 * Run: node --test tests/unit/audio-panel-boot.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { seedStore } from "../helpers/seed-store.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";

import { ROOT } from "../helpers/root.mjs";
const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");

function boot({ soundOn, musicEnabled, raceRadio, data = {}, extra = {} }) {
  const dom = makeDom();
  const calls = [];
  const spied = { setMusicEnabled: (b) => calls.push("setMusicEnabled:" + b), startMusic: () => calls.push("startMusic"),
                  setEnabled: (b) => calls.push("setEnabled:" + b) };
  const GameAudio = new Proxy({}, {
    get: (t, k) => k in t ? t[k] : (spied[k] || ((v) => (typeof v === "number" ? v : undefined))),
  });
  Object.assign(GameAudio, {
    musicSource: () => "all", setMusicSource: (v) => v, sourceCounts: () => ({ builtin: 0, user: 0 }),
    profile: () => "team", setProfile: (v) => v, trackName: () => "",
    tune: () => ({ pitch: 1, detune: 1, revRange: 1, brightness: 1, whine: 1, sub: 1, limiter: 1 }),
    layers: () => ({ whine: true, harvest: true, ers: true, wind: true, limiter: true, screech: true }),
    radioFxLevel: () => 1, granular: () => ({ on: true, ready: false, active: false, period: 0 }),
    grain: () => ({ on: true, ready: false, active: false, period: 0 }),
  });
  const wired = new Map();
  const SettingRow = { wire(id, o) { wired.set(id, o); return null; }, paint() {}, optionDisabled() {}, disable() {}, labels: (l) => l.map((v) => [v, v]) };
  const store = { get: (k, d) => (k in data ? data[k] : { volMusic: 0.7, volSfx: 0.4, volRadio: 0.8 }[k] ?? d), set: (k, v) => { data[k] = v; }, subscribe: () => () => {} };
  const $ = (id) => { const e = dom.byId(id); e.closest = () => e; return e; };
  const G = { $, els: { soundbtn: dom.byId("soundbtn") }, store, soundOn, musicEnabled, state: "menu", raceRadio };
  const sb = { Math, JSON, Object, Array, String, Number, console, document: dom.document, window: null, GameAudio, SettingRow, G,
               ScrollFade: { refresh() {} } };
  Object.assign(sb, extra);
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedLog(ctx); seedDom(ctx);
  vm.runInContext(read("js/audio/panel-tone.js"), ctx, { filename: absSrc("js/audio/panel-tone.js") });
  vm.runInContext(read("js/audio/panel.js").replace(/^const\b/gm, "var") + "; globalThis.__audioPanel = AudioPanel;", ctx, { filename: absSrc("js/audio/panel.js") });
  const panel = ctx.__audioPanel.create(G);
  calls.length = 0;
  panel.init();
  return { calls, wired, data, dom, G, GameAudio, panel };
}

test("init sets the music switch before setSound can start the menu track", () => {
  const { calls } = boot({ soundOn: true, musicEnabled: false });
  const sw = calls.indexOf("setMusicEnabled:false"), start = calls.indexOf("startMusic");
  assert.ok(sw >= 0, calls.join(" "));
  assert.ok(start < 0 || sw < start, "setSound started the menu track before the MUSIC OFF switch reached the soundtrack: " + calls.join(" "));
});

test("the mixer shell shows fresh-panel volume positions and readouts before boot", () => {
  const { dom } = boot({ soundOn: true, musicEnabled: true });
  const shell = read("index.html");
  for (const id of ["as-mvol", "as-svol", "as-rvol"]) {
    const input = shell.match(new RegExp(`<input id="${id}"[^>]*value="(\\d+)"`));
    const label = shell.match(new RegExp(`id="${id}-v">(\\d+%)</b>`));
    assert.equal(input?.[1], dom.byId(id).value, id);
    assert.equal(label?.[1], dom.byId(id + "-v").textContent, id + "-v");
  }
});

test("mixer gains keep their native units while readouts follow the default mix", () => {
  const { dom, data } = boot({ soundOn: true, musicEnabled: true });
  for (const [id, key, mix, max] of [["as-mvol", "volMusic", 0.7, "143%"], ["as-svol", "volSfx", 0.4, "250%"], ["as-rvol", "volRadio", 0.8, "125%"]]) {
    const input = dom.byId(id), label = dom.byId(id + "-v");
    for (const [position, percent] of [[0, "0%"], [mix * 10, "100%"], [10, max]]) {
      input.oninput({ target: { value: String(position) } });
      assert.equal(data[key], position / 10);
      assert.equal(label.textContent, percent);
      assert.equal(input.getAttribute("aria-valuetext"), percent + " of default mix");
    }
  }
});

test("enabling SOUND follows falling rain rather than standing water", () => {
  for (const rainfall of [0, 0.2, 1]) {
    const { G, GameAudio, dom } = boot({ soundOn: false, musicEnabled: false });
    let starts = 0;
    Object.assign(G, { state: "race", paused: false, trackIdx: 0, isRaining: () => true, viewRainfall: () => rainfall });
    GameAudio.startEngine = () => {};
    GameAudio.startRain = () => { starts++; };
    dom.byId("soundbtn").onclick();
    assert.equal(starts, rainfall > 0 ? 1 : 0, `rainfall ${rainfall}, even though the road is wet`);
  }
});

test("init with music on still starts the menu track (after the switch)", () => {
  const { calls } = boot({ soundOn: true, musicEnabled: true });
  assert.ok(calls.indexOf("setMusicEnabled:true") < calls.indexOf("startMusic"), calls.join(" "));
});

test("the source row, fold and now playing follow Spotify soundtrack ownership", () => {
  let active = false;
  const SpotifyMusic = {
    connected: () => true,
    status: () => ({ state: "connected" }),
    sourceActive: () => active,
    useAsMusic: (on) => { active = on; },
  };
  const { dom, wired } = boot({ soundOn: true, musicEnabled: true, extra: { SpotifyMusic } });
  const src = wired.get("as-src");
  assert.equal(src.read(), "all");
  assert.match(dom.byId("as-music-sum").innerHTML, /data-fold="val">ALL</);
  assert.equal(dom.byId("as-now-src").textContent, "All music");

  src.write("spotify");
  assert.equal(src.read(), "spotify");
  assert.match(dom.byId("as-music-sum").innerHTML, /data-fold="val">SPOTIFY</);
  assert.equal(dom.byId("as-now-src").textContent, "Spotify");

  src.write("all");
  assert.equal(src.read(), "all");
  assert.match(dom.byId("as-music-sum").innerHTML, /data-fold="val">ALL</);
  assert.equal(dom.byId("as-now-src").textContent, "All music");
});

// Round-2 hunt: the race-session STUB (session-stub.js) is truthy but persists
// nothing. A chatter / commentary / spotter row changed before LAZY_RACE_SESSION
// landed was written to it and lost; the real RaceRadio.create reads the store.
test("rows changed while RaceRadio is still the stub land in the store", () => {
  const stub = { _stub: true, setChat: (v) => v || "normal", setComm: (v) => v || "tv", setSpotter: () => false,
                 chat: () => "normal", comm: () => "tv", spotter: () => false };
  const { wired, data } = boot({ soundOn: true, musicEnabled: true, raceRadio: stub });
  wired.get("as-chat").write("chatty");
  wired.get("as-comm").write("on");
  wired.get("as-spot").write("on");
  assert.equal(data.radioChat, "chatty");
  assert.equal(data.commentary, "on");
  assert.equal(data.spotter, true);
  assert.equal(wired.get("as-chat").read(), "chatty", "the row reads back what was set, not the stub's default");
  assert.equal(wired.get("as-comm").read(), "on");
});

test("with the real RaceRadio the module owns the write", () => {
  const calls = [];
  const real = { setChat: (v) => calls.push("chat:" + v), setComm: (v) => calls.push("comm:" + v), setSpotter: (b) => calls.push("spot:" + b),
                 chat: () => "normal", comm: () => "tv" };
  const { wired, data } = boot({ soundOn: true, musicEnabled: true, raceRadio: real });
  wired.get("as-chat").write("key"); wired.get("as-comm").write("off"); wired.get("as-spot").write("on");
  assert.deepEqual(calls, ["chat:key", "comm:off", "spot:true"]);
  assert.equal(data.radioChat, undefined);
});


test("battle samples stop when leaving audio, hiding its panel or closing the settings dialog", () => {
  const observers = [], leave = []; let active = false, plays = 0;
  const b = { ready: () => true, prepare: () => Promise.resolve(true),
    play: () => { active = true; plays++; return true; }, stop: () => { active = false; } };
  const r = boot({ soundOn: true, musicEnabled: false, data: { battleEarcon: true }, extra: {
    BattleEarcon: { create: () => b }, SettingsNav: { onLeave: (fn) => leave.push(fn) },
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe(el) { observers.push({ el, fn: this.fn }); } },
  } });
  const sample = r.dom.byId("as-battle-ahead-closing"), panel = r.dom.byId("audioset"), settings = r.dom.byId("pmsettings");
  assert.equal(r.wired.get("as-battle").read(), "on", "stored opt-in reads correctly");
  for (const mode of ["leave", "panel-hidden", "settings-hidden", "close", "cancel", "mute", "off"]) {
    panel.hidden = false; settings.hidden = false; r.G.soundOn = true; r.data.battleEarcon = true;
    sample.onclick(); assert.equal(active, true, mode);
    if (mode === "leave") leave[0]("audio");
    if (mode === "panel-hidden") { panel.hidden = true; observers.find((o) => o.el === panel).fn(); }
    if (mode === "settings-hidden") { settings.hidden = true; observers.find((o) => o.el === settings).fn(); }
    if (mode === "close" || mode === "cancel") settings.dispatchEvent({ type: mode });
    if (mode === "mute") r.G.els.soundbtn.onclick();
    if (mode === "off") r.wired.get("as-battle").write("off");
    assert.equal(active, false, mode);
  }
  assert.equal(plays, 7);
});
test("default-off and system-announcer speech suppress battle sample playback", () => {
  let plays = 0;
  const b = { ready: () => true, prepare: () => Promise.resolve(true), play: () => { plays++; return true; }, stop() {} };
  const r = boot({ soundOn: true, musicEnabled: false, extra: { BattleEarcon: { create: () => b } } });
  const sample = r.dom.byId("as-battle-ahead-closing");
  assert.equal(r.wired.get("as-battle").read(), "off"); sample.onclick(); assert.equal(plays, 0);
  r.data.battleEarcon = true; r.G.announcer = { speaking: () => true };
  sample.onclick(); assert.equal(plays, 0, "system TEST speech owns the audio moment too");
  r.G.announcer.speaking = () => false; sample.onclick(); assert.equal(plays, 1);
});


test("radio focus native choice persists through lazy stub replacement and reload without lifting master mute", () => {
  const data = {}, r = boot({ soundOn: false, musicEnabled: false, data });
  r.GameAudio._stub = true;
  r.wired.get("as-focus").write("8");
  assert.equal(data.radioFocusDb, 8); assert.equal(typeof data.radioFocusDb, "number");
  assert.equal(r.wired.get("as-focus").read(), 8); assert.equal(r.G.soundOn, false);
  let applied = 0;
  r.GameAudio._stub = false;
  r.GameAudio.setRadioFocusDb = (v) => { applied = [0, 4, 8, 12].includes(v) ? v : 0; return applied; };
  r.GameAudio.getRadioFocusDb = () => applied;
  r.panel.init(); assert.equal(applied, 8); assert.equal(r.wired.get("as-focus").read(), 8);
  assert.equal(r.G.soundOn, false, "rehydration is not a sound-enable gesture");
  const reload = boot({ soundOn: false, musicEnabled: false, data: { radioFocusDb: data.radioFocusDb } });
  assert.equal(reload.wired.get("as-focus").read(), 8);
  reload.wired.get("as-focus").write("9"); assert.equal(reload.data.radioFocusDb, 0);
});

for (const readyState of ["loading", "interactive", "complete"]) {
  test(`lazy music controls initialize once with document ${readyState}`, async () => {
    const listeners = new Map(), elements = new Map();
    const inits = [];
    let picks = 0, requests = 0;
    for (const id of ["as-add", "as-file", "as-sp-save", "as-sp-id"]) {
      elements.set(id, { value: "", bindings: 0, click() { picks++; },
        addEventListener(type, fn) { this.bindings++; this[type] = fn; } });
    }
    const document = {
      readyState,
      getElementById: id => elements.get(id) || null,
      addEventListener(type, fn, opts) {
        const list = listeners.get(type) || [];
        list.push({ fn, once: opts?.once }); listeners.set(type, list);
      },
    };
    const emit = type => {
      const list = listeners.get(type) || [];
      listeners.set(type, list.filter(item => !item.once));
      for (const { fn } of list) fn();
    };
    const context = vm.createContext({ document,
      location: { origin: "https://game.test", pathname: "/", hostname: "game.test", search: "" },
      localStorage: { getItem: () => null }, sessionStorage: { getItem: () => null },
      fetch() { requests++; throw new Error("initialization must not contact Spotify"); },
      setTimeout, clearTimeout, URL, URLSearchParams,
    });
    context.window = context;
    seedLog(context); seedStore(context);
    context.Log.info = (...args) => inits.push(args.join(" "));
    vm.runInContext(read("js/audio/music-db.js"), context, { filename: absSrc("js/audio/music-db.js") });
    vm.runInContext(read("js/audio/music-lib.js"), context, { filename: absSrc("js/audio/music-lib.js") });
    vm.runInContext(read("js/audio/spotify-auth.js"), context, { filename: absSrc("js/audio/spotify-auth.js") });
    vm.runInContext(read("js/audio/spotify.js"), context, { filename: absSrc("js/audio/spotify.js") });
    const add = elements.get("as-add"), file = elements.get("as-file");
    const save = elements.get("as-sp-save");
    if (readyState === "loading") {
      assert.equal(add.onclick, undefined, "wait while DOM is being parsed");
      assert.equal(save.bindings, 0);
      document.readyState = "interactive";
      emit("DOMContentLoaded");
    }
    await context.MusicLib.init();
    assert.equal(typeof add.onclick, "function", "ADD is bound before window.load");
    assert.equal(typeof file.onchange, "function", "file selection is bound before window.load");
    assert.equal(save.bindings, 1, "Spotify settings bind without an account");
    const firstAdd = add.onclick, firstChange = file.onchange;
    add.onclick();
    assert.equal(picks, 1, "ADD opens the file picker");
    await context.MusicLib.init();
    context.SpotifyMusic.openPanel(); context.SpotifyMusic.openPanel();
    document.readyState = "complete";
    emit("load"); emit("DOMContentLoaded");
    await context.MusicLib.init();
    assert.equal(add.onclick, firstAdd);
    assert.equal(file.onchange, firstChange);
    assert.equal(save.bindings, 1, "later load/settings opens do not duplicate listeners");
    assert.equal(inits.filter(line => line.includes("SpotifyMusic.init")).length, 1);
    assert.equal(requests, 0);
  });
}

test("SOUND turned on mid-race sets the team voice and circuit venue before the engine starts (M31)", () => {
  const { calls, G, GameAudio, panel } = boot({ soundOn: false, musicEnabled: true });
  GameAudio.setVoice = (e) => calls.push("setVoice:" + e);
  GameAudio.setVenue = (d) => calls.push("setVenue:" + d.theme);
  GameAudio.startEngine = () => calls.push("startEngine");
  G.state = "race"; G.paused = false;
  G.player = { team: { engine: "Mercedes" } };
  G.track = { def: { theme: "green" } };
  G.viewRainfall = () => 0;
  calls.length = 0;
  G.els.soundbtn.onclick();
  const eng = calls.indexOf("startEngine");
  assert.ok(eng >= 0, calls.join(" "));
  assert.ok(calls.indexOf("setVoice:Mercedes") >= 0 && calls.indexOf("setVoice:Mercedes") < eng, calls.join(" "));
  assert.ok(calls.indexOf("setVenue:green") >= 0 && calls.indexOf("setVenue:green") < eng, calls.join(" "));
});

test("SOUND ON under the pause card still sets voice/venue; engine waits for resume (M31)", () => {
  // Race began SOUND OFF → pause → SOUND ON. game.js setPaused(false) starts the
  // engine with setVoice but not setVenue; venue must land on the panel click.
  const { calls, G, GameAudio } = boot({ soundOn: false, musicEnabled: true });
  GameAudio.setVoice = (e) => calls.push("setVoice:" + e);
  GameAudio.setVenue = (d) => calls.push("setVenue:" + d.theme);
  GameAudio.startEngine = () => calls.push("startEngine");
  GameAudio.startMusic = () => calls.push("startMusic");
  G.state = "race"; G.paused = true;
  G.player = { team: { engine: "Ferrari" } };
  G.track = { def: { theme: "street_day" } };
  G.viewRainfall = () => 0;
  calls.length = 0;
  G.els.soundbtn.onclick();
  assert.ok(calls.indexOf("setVoice:Ferrari") >= 0, calls.join(" "));
  assert.ok(calls.indexOf("setVenue:street_day") >= 0, calls.join(" "));
  assert.equal(calls.indexOf("startEngine"), -1, "paused: resume owns startEngine — " + calls.join(" "));
  assert.equal(calls.indexOf("startMusic"), -1, "paused: resume owns startMusic — " + calls.join(" "));
});

// #11550 X1-2: a stalled soundtrack reads "not playing" on the card, so PLAY must retry, never switch music OFF.
test("PLAY on a stalled music card retries instead of disabling music", () => {
  for (const p of ["as", "pm"]) {
    const { G, GameAudio, calls, dom } = boot({ soundOn: true, musicEnabled: true });
    GameAudio.musicStalled = () => true;
    GameAudio.currentTrackId = () => null;
    dom.byId("pm-audio").click();
    calls.length = 0;
    dom.byId(p + "-play").onclick();
    assert.equal(G.musicEnabled, true, p + ": a tap on a card that reads not-playing turned music off");
    assert.equal(calls.filter((c) => c === "setMusicEnabled:true").length, 1, p + ": the retry path (setMusicEnabled(true) clears the stall) was not called: " + calls.join(" "));
  }
  const { G, GameAudio, calls, dom } = boot({ soundOn: true, musicEnabled: true });
  GameAudio.musicStalled = () => false;
  GameAudio.currentTrackId = () => "builtin:menu";
  dom.byId("pm-audio").click();
  calls.length = 0;
  dom.byId("pm-play").onclick();
  assert.equal(G.musicEnabled, false, "a live card's PLAY still toggles music off");
  assert.equal(calls.filter((c) => c === "setMusicEnabled:false").length, 1, calls.join(" "));
});

test("the music and pause cards follow Spotify without turning off the music switch", () => {
  let paused = false, notify, toggles = 0;
  const SpotifyMusic = {
    connected: () => true, sourceActive: () => true,
    status: () => ({ state: "connected", paused }),
    onChange(fn) { notify = fn; },
    togglePlayback() { toggles++; paused = !paused; notify(); },
  };
  const { calls, dom, G, GameAudio } = boot({ soundOn: true, musicEnabled: true, extra: { SpotifyMusic } });
  dom.byId("audioset").hidden = false;
  GameAudio.trackName = () => "Song from phone";
  calls.length = 0;
  paused = true;
  notify();
  for (const prefix of ["as", "pm"]) {
    assert.equal(dom.byId(prefix + "-now").textContent, "Song from phone");
    assert.equal(dom.byId(prefix + "-play").getAttribute("aria-label"), "Play music");
    assert.equal(dom.byId(prefix + "-skip").disabled, false);
  }
  dom.byId("as-play").onclick();
  assert.equal(dom.byId("as-play").getAttribute("aria-label"), "Pause music");
  dom.byId("audioset").hidden = true;
  dom.byId("pausemenu").hidden = false;
  dom.byId("pm-play").onclick();
  assert.equal(dom.byId("pm-play").getAttribute("aria-label"), "Play music");
  assert.equal(toggles, 2);
  assert.equal(G.musicEnabled, true);
  assert.deepEqual(calls.filter(c => c.startsWith("setMusicEnabled:")), []);
});

test("a muted Spotify card still lifts the game audio gates", () => {
  let toggles = 0;
  const SpotifyMusic = {
    connected: () => true, sourceActive: () => true,
    status: () => ({ state: "connected", paused: true }),
    togglePlayback() { toggles++; },
  };
  for (const soundOn of [true, false]) {
    const { dom, G } = boot({ soundOn, musicEnabled: !soundOn, extra: { SpotifyMusic } });
    dom.byId("as-play").onclick();
    assert.equal(G.soundOn, true);
    assert.equal(G.musicEnabled, true);
    assert.equal(toggles, 0);
  }
});

test("Pause creates one Spotify shortcut and restores focus to Resume after disconnect", () => {
  let connected = false, notify, restore, opener;
  const SpotifyMusic = {
    sourceActive: () => false, connected: () => connected, status: () => ({ state: connected ? "connected" : "configured" }),
    onChange(fn) { notify = fn; },
    openPanel(fromPause, origin, focus) {
      assert.equal(fromPause, true);
      restore = focus;
      opener = origin;
    },
  };
  const Screens = { row: id => id === "pausemenu" ? { focus: "pm-resume" } : null };
  const { dom } = boot({soundOn:true, musicEnabled:true, extra:{SpotifyMusic, Screens}});
  const tray = dom.byId("pm-quick-doors"), help = dom.byId("pm-howto");
  dom.byId("pausemenu").appendChild(dom.byId("pm-resume"));
  tray.appendChild(help);
  dom.byId("pausemenu").hidden = false;
  connected = true;
  notify();
  notify();
  const shortcut = tray.children[0];
  assert.equal(tray.children.length, 2);
  assert.equal(shortcut.id, "pm-spotify");
  assert.equal(shortcut.type, "button");
  assert.equal(shortcut.getAttribute("aria-controls"), "spotifypanel");
  shortcut.onclick();
  assert.equal(opener, shortcut);
  restore();
  assert.equal(dom.document.activeElement, shortcut);
  connected = false;
  notify();
  assert.equal(shortcut.hidden, true);
  restore();
  assert.equal(dom.document.activeElement?.id, "pm-resume");
});

test("the pause title opens the live Spotify player by tap, Enter or Space only while active", () => {
  const opens = [];
  let active = true, connected = true, notify;
  const SpotifyMusic = {
    connected: () => connected, sourceActive: () => active,
    status: () => ({ state: "connected", paused: true }),
    onChange(fn) { notify = fn; },
    openPanel(fromPause, origin) { assert.equal(origin, title); opens.push(fromPause); },
  };
  const { dom, G, GameAudio } = boot({ soundOn: true, musicEnabled: true, extra: { SpotifyMusic } });
  dom.byId("audioset").hidden = true;
  const menu = dom.byId("pausemenu"), title = dom.byId("pm-now");
  menu.hidden = false;
  GameAudio.trackName = () => "From phone";
  notify();
  assert.equal(title.getAttribute("role"), "button");
  assert.equal(title.getAttribute("tabindex"), "0");
  assert.equal(title.getAttribute("aria-label"), "From phone — Open Spotify player");
  assert.equal(dom.byId("as-now").getAttribute("role"), null);
  title.onclick();
  const keys = [];
  for (const key of ["Enter", " ", "ArrowDown"]) {
    title.onkeydown({ key, preventDefault() { keys.push(key); }, stopPropagation() {} });
  }
  assert.deepEqual(keys, ["Enter", " "]);
  assert.deepEqual(opens, [true, true, true]);
  // Changes between the label update and activation must take effect immediately.
  menu.hidden = true;
  title.onclick();
  menu.hidden = false;
  G.soundOn = false;
  title.onclick();
  G.soundOn = true;
  G.musicEnabled = false;
  title.onclick();
  G.musicEnabled = true;
  connected = false;
  title.onclick();
  connected = true;
  active = false;
  title.onclick();
  notify();
  assert.equal(opens.length, 3);
  for (const attr of ["role", "tabindex", "aria-label", "aria-haspopup", "aria-controls"]) {
    assert.equal(title.getAttribute(attr), null);
  }
});

test("the music slider marks direct mixer changes for remote volume", () => {
  const { dom, GameAudio } = boot({ soundOn: true, musicEnabled: true });
  const writes = [];
  GameAudio.setMusicVolume = (level, fromMixer) => { writes.push([level, fromMixer]); return level; };
  dom.byId("as-mvol").oninput({ target: { value: "4" } });
  assert.deepEqual(writes, [[0.4, true]]);
});

test("Pause shows the active Spotify device and only blocks restricted transport actions", () => {
  let notify;
  const SpotifyMusic = {
    sourceActive: () => true, connected: () => true, openPanel() {},
    status: () => ({state:"connected",deviceName:"Phone",paused:false,restrictions:{skipping_next:true}}),
    onChange(fn) { notify = fn; },
  };
  const { dom } = boot({ soundOn:true, musicEnabled:true, extra:{SpotifyMusic} });
  dom.byId("pausemenu").hidden = false;
  notify();
  assert.equal(dom.byId("pm-now-src").textContent, "Spotify · Phone");
  assert.equal(dom.byId("pm-skip").disabled, true);
  assert.equal(dom.byId("pm-prev").disabled, false);
  assert.equal(dom.byId("pm-play").disabled, false);
});

test("MY TRACKS waits for the saved library and the cards follow playlist changes", async () => {
  const { calls, GameAudio, dom } = boot({ soundOn: true, musicEnabled: true, data: { musicSource: "user" },
    extra: { MusicLib: { init: () => Promise.resolve() } } });
  assert.deepEqual(calls.filter(c => c === "setMusicEnabled:true"), []);
  GameAudio.setMusicSource = (s) => { calls.push(s); return s; };
  GameAudio.sourceCounts = () => ({ builtin: 6, user: 1 });
  GameAudio.trackName = () => "My mix";
  await Promise.resolve();
  assert.deepEqual(calls.filter(c => c === "user" || c === "setMusicEnabled:true"), ["user", "setMusicEnabled:true"]);
  assert.equal(dom.byId("as-now").textContent, "My mix");
  GameAudio.trackName = () => "Second song";
  dom.document.dispatchEvent({ type: "apex:music-change" });
  assert.equal(dom.byId("as-now").textContent, "Second song");
  GameAudio.sourceCounts = () => ({ builtin: 6, user: 0 });
  dom.document.dispatchEvent({ type: "apex:music-change" });
  for (const p of ["as", "pm"]) {
    assert.equal(dom.byId(p + "-now").textContent, "No uploaded tracks");
    assert.equal(dom.byId(p + "-play").disabled, true);
  }
});

// #13104 m2: hiding the focused shortcut hands focus to the pause menu instead of dropping it to <body>.
test("disconnecting Spotify while the pause shortcut holds focus keeps focus inside the pause menu", () => {
  for (const withRow of [true, false]) {
    let connected = true, notify;
    const SpotifyMusic = { sourceActive: () => false, connected: () => connected, status: () => ({ state: "connected" }), onChange(fn) { notify = fn; } };
    const extra = { SpotifyMusic };
    if (withRow) extra.Screens = { row: id => id === "pausemenu" ? { focus: "pm-resume" } : null };
    const { dom } = boot({ soundOn: true, musicEnabled: true, extra });
    const menu = dom.byId("pausemenu"), tray = dom.byId("pm-quick-doors");
    menu.appendChild(dom.byId("pm-resume")); menu.appendChild(tray); tray.appendChild(dom.byId("pm-howto"));
    menu.hidden = false;
    notify();
    const shortcut = dom.byId("pm-spotify");
    assert.equal(shortcut.parentNode, tray);
    shortcut.focus();
    connected = false;
    notify();
    assert.equal(shortcut.hidden, true);
    const active = dom.document.activeElement;
    assert.ok(active && active !== dom.document.body && active !== shortcut, "focus moved off the hidden shortcut");
    assert.ok(menu.contains(active), "focus stays inside #pausemenu");
    assert.equal(active.id, withRow ? "pm-resume" : "pm-howto");
  }
});

// #14649: platform pause arms stream unlock; PLAY must resume, not disable MUSIC (pointerdown before click).
const AUDIO_ENGINE_SRC = ["js/audio/tone-model.js", "js/audio/signal.js", "js/audio/soundtrack.js", "js/audio/radio-fx.js",
  "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/audio/engine.js"]
  .map((file) => read(file)).join("\n").replace(/^const\b/gm, "var");

function bootPanelWithStreamMusic() {
  const listeners = {};
  const held = [];
  const dom = makeDom();
  class Audio {
    constructor() { this.src = ""; this.currentTime = 0; this.duration = NaN; this.paused = true; this.plays = 0; this.released = 0; }
    play() { this.paused = false; this.plays++; return Promise.resolve(); }
    pause() { this.paused = true; }
    removeAttribute(n) { if (n === "src") { this.src = ""; this.released++; } }
    load() {}
  }
  const mediaEls = [];
  const origAudio = Audio;
  const AudioCtor = function () { const el = new origAudio(); mediaEls.push(el); return el; };
  const ctx0 = {
    currentTime: 0, state: "running", sampleRate: 8000, destination: { connect: (t) => t },
    createGain: () => ({ connect: (t) => t, disconnect() {}, gain: { value: 1, setTargetAtTime() {}, setValueAtTime() {} } }),
    createBiquadFilter: () => ({ connect: (t) => t, frequency: { value: 440 }, gain: { value: 1 } }),
    createOscillator: () => ({
      connect: (t) => t, start() {}, stop() {},
      frequency: { value: 440, cancelScheduledValues() {}, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
    }),
    createBufferSource: () => ({ connect: (t) => t, start() {}, stop() {}, buffer: null, onended: null, loop: false }),
    createAnalyser: () => ({ connect: (t) => t, fftSize: 0, frequencyBinCount: 0, getFloatFrequencyData() {} }),
    createDynamicsCompressor: () => ({ connect: (t) => t, threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 }, attack: { value: 0 }, release: { value: 0 } }),
    createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }),
    decodeAudioData: (_ab, res) => res({ sampleRate: 8000, length: 8, duration: 1, numberOfChannels: 1, getChannelData: () => new Float32Array(8) }),
    createMediaElementSource: (el) => ({ connect: (t) => t, mediaElement: el }),
    resume: () => Promise.resolve(), close() {},
  };
  const wired = new Map();
  const SettingRow = { wire(id, o) { wired.set(id, o); return null; }, paint() {}, optionDisabled() {}, disable() {}, labels: (l) => l.map((v) => [v, v]) };
  const store = { get: (k, d) => ({ volMusic: 0.7, volSfx: 0.4, volRadio: 0.8, music: true, sfx: true }[k] ?? d), set() {}, subscribe: () => () => {} };
  const $ = (id) => { const e = dom.byId(id); e.closest = () => e; return e; };
  const G = { $, els: { soundbtn: dom.byId("soundbtn") }, store, soundOn: true, musicEnabled: true, state: "menu" };
  const sb = {
    Math, JSON, Object, Array, String, Number, console, parseFloat, parseInt, isFinite, Float32Array, Promise, Date, Error, Map, Set, WeakMap,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: { ...dom.document, hidden: false, addEventListener() {} },
    addEventListener(t, fn, cap) { if (cap) listeners[t] = fn; },
    removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {},
    navigator: { userActivation: { isActive: true }, mediaDevices: { addEventListener() {}, removeEventListener() {} } },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    AudioContext: function () { return ctx0; },
    Audio: AudioCtor,
    fetch: () => new Promise((res) => held.push(() => res({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }))),
    GLX: { isMobile: true },
    GameStore: { store: { raw: () => null } },
    ScrollFade: { refresh() {} },
    PlatformSession: { isActivation: (e) => e && e.type === "pointerdown" && e.pointerType === "mouse" },
    window: null,
  };
  sb.window = sb;
  const vctx = withM4(vm.createContext(sb));
  seedLog(vctx); seedDom(vctx);
  vm.runInContext(AUDIO_ENGINE_SRC, vctx, { filename: absSrc("js/audio/engine.js") });
  const GameAudio = vm.runInContext("GameAudio", vctx);
  sb.GameAudio = GameAudio;
  sb.SettingRow = SettingRow;
  vm.runInContext(read("js/ui/setting-row.js").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/ui/setting-row.js") });
  vm.runInContext(read("js/audio/panel-tone.js"), vctx, { filename: absSrc("js/audio/panel-tone.js") });
  vm.runInContext(read("js/audio/panel.js").replace(/^const\b/gm, "var") + "; globalThis.__audioPanel = AudioPanel;", vctx, { filename: absSrc("js/audio/panel.js") });
  const panel = vctx.__audioPanel.create(G);
  const releaseFetch = async () => { for (const r of held.splice(0)) r(); for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
  return { dom, G, GameAudio, panel, listeners, mediaEls, releaseFetch };
}

test("#14649: PLAY after a platform stream pause resumes with MUSIC on (pointerdown then click)", async () => {
  const { dom, G, GameAudio, panel, listeners, mediaEls, releaseFetch } = bootPanelWithStreamMusic();
  GameAudio.uiTick = () => {};
  GameAudio.init();
  await releaseFetch();
  GameAudio.playTrackId("builtin:song2");
  await releaseFetch();
  const el = mediaEls[0];
  el.duration = 180;
  el.onplaying();
  assert.equal(GameAudio.musicStalled(), false);
  el.paused = true;
  el.onpause();
  assert.equal(GameAudio.musicStalled(), true, "precondition: foreign pause arms retry");
  assert.equal(GameAudio.currentTrackId(), "builtin:song2");
  dom.byId("pm-audio").click();
  for (const prefix of ["as", "pm"]) {
    assert.equal(dom.byId(prefix + "-play").textContent, "\u25b6", prefix + ": card reads paused");
    assert.equal(dom.byId(prefix + "-play").getAttribute("aria-label"), "Play music");
  }
  const plays = el.plays;
  assert.equal(typeof listeners.pointerdown, "function", "engine-ctx registers pointerdown resume");
  listeners.pointerdown({ type: "pointerdown", pointerType: "mouse", isTrusted: true });
  dom.byId("as-play").onclick();
  assert.equal(G.musicEnabled, true, "PLAY must not switch music off");
  assert.ok(el.plays > plays, "gesture + PLAY retries the stream");
});
