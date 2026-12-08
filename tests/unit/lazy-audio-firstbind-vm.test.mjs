/* lazy-audio-firstbind-vm.test.mjs — boot-time GameAudio calls on the LAZY_AUDIO stub must replay when the real engine binds.
 * Full game VM (tools/lib/game-vm.cjs) + fake AudioContext (tests/unit/fake-audio-vm.cjs).
 * Run: node --test tests/unit/lazy-audio-firstbind-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { createGame, settle } = require(path.join(ROOT, "tools/lib/game-vm.cjs"));
const { install } = require("./fake-audio-vm.cjs");

const turns = async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

async function bootAndGesture(storage) {
  let fa = null;
  const g = await createGame({ carMeshes: false, storage, onSandbox: (sb) => { fa = install(sb); } });
  const sb = g.sandbox;
  assert.equal(sb.GameAudio._stub, true, "precondition: the title boots the LAZY_AUDIO stub");
  const pd = { type: "pointerdown", pointerType: "mouse", target: sb.document.body };
  sb.dispatchEvent(pd);            // game.js window pointerdown (once) -> ensureAudio()
  sb.document.dispatchEvent(pd);   // platform-session onFirstGesture -> firstGesture() (init + startMusic(-1))
  await settle(() => !sb.GameAudio._stub && !sb.AudioPanel._stub, 4000);
  await turns(50);
  return { g, sb, fa };
}

test("first gesture + RACE with sound enabled has an AudioContext and a running engine", async () => {
  const { g, sb, fa } = await bootAndGesture({ sound: true });
  try {
    assert.equal(fa.made.length, 1, "title: the first gesture created no AudioContext (title loop silent)");
    assert.equal(fa.made[0].resumedAtBirth, true, "init() must resume the new (suspended) context in the creating turn");
    await g.race("monza", "day", "dry");
    g.apex.setInput({ throttle: true, steer: 0 });
    g.step(300);
    assert.equal(sb.GameAudio.debug().contextState, "running", "race: no AudioContext");
    assert.equal(sb.GameAudio.debug().engineOn, true, "race: startEngine() returned on a null ctx — silent car");
  } finally { g.close(); }
});

test("a fresh install remains muted through the first title gesture", async () => {
  const { g, sb, fa } = await bootAndGesture();
  try {
    assert.equal(g.G.soundOn, false);
    assert.equal(g.G.musicEnabled, false);
    assert.equal(fa.made.length, 0);
    assert.equal(sb.GameAudio.volumes().music, 0.7);
    assert.equal(sb.GameAudio.volumes().sfx, 0.4);
  } finally { g.close(); }
});

test("the saved camera's audio mix survives the LAZY_AUDIO reinjection", async () => {
  const { g, sb } = await bootAndGesture();
  try {
    sb.GameAudio.init();   // isolate from the test above: a SOUND click's context
    await g.race("monza", "day", "dry");
    assert.equal(g.ctx.CamModes.CAM_MODES[g.G.camMode].id, "helmet", "precondition: default camera is Helmet");
    assert.equal(sb.GameAudio.cameraMix().kind, "onboard", "helmet camera but the engine plays the chase mix");
  } finally { g.close(); }
});

test("desktop shell binds LAZY_AUDIO at boot without a title gesture", async () => {
  let fa = null;
  const g = await createGame({
    carMeshes: false, storage: { sound: true },
    onSandbox: (sb) => {
      sb.window.__APEX_NATIVE__ = Object.freeze({ desktop: true });
      fa = install(sb);
    },
  });
  const sb = g.sandbox;
  try {
    assert.equal(sb.GameAudio._stub, true, "precondition: title still starts on the stub");
    await settle(() => !sb.GameAudio._stub, 4000);
    await turns(50);
    assert.equal(fa.made.length, 1, "desktop: AudioContext exists without a title tap");
    assert.equal(sb.GameAudio.debug().contextState, "running");
  } finally { g.close(); }
});

test("web boot still waits for the first gesture before creating an AudioContext", async () => {
  let fa = null;
  const g = await createGame({ carMeshes: false, onSandbox: (sb) => { fa = install(sb); } });
  try {
    await turns(80);
    assert.equal(g.sandbox.GameAudio._stub, true);
    assert.equal(fa.made.length, 0, "web: no AudioContext until the player gestures");
  } finally { g.close(); }
});

test("the first SOUND click while the bundle loads starts the title music (H22)", async () => {
  // Saved SOUND OFF; the click lands on the STUB panel while the real bundle loads. The
  // stub used to flip soundOn + init() and stop there: the real panel's setSound (title
  // music, MUSIC/SFX control sync) never ran, so SOUND read ON over silence.
  let fa = null;
  const g = await createGame({ carMeshes: false, storage: { sound: false, music: true }, onSandbox: (sb) => { fa = install(sb); } });
  const sb = g.sandbox;
  try {
    const music = [];
    let real = sb.AudioPanel;
    // The real AudioPanel is a `var` the bundle assigns on load: wrap its create() so
    // GameAudio.startMusic (the real engine's, by then) is recorded.
    Object.defineProperty(sb, "AudioPanel", {
      configurable: true, get() { return real; },
      set(v) {
        real = v && v.create && !v._stub ? Object.assign({}, v, { create(G) {
          const o = sb.GameAudio.startMusic;
          sb.GameAudio.startMusic = (...a) => { music.push(a); return o(...a); };
          return v.create(G);
        } }) : v;
      },
    });
    const pd = { type: "pointerdown", pointerType: "mouse", target: sb.document.body };
    sb.dispatchEvent(pd); sb.document.dispatchEvent(pd);
    assert.equal(g.G.soundOn, false, "precondition: saved SOUND OFF");
    sb.document.getElementById("soundbtn").onclick();   // still the stub's handler
    await settle(() => !sb.GameAudio._stub && !sb.AudioPanel._stub, 4000);
    await turns(50);
    assert.equal(g.G.soundOn, true);
    assert.ok(music.length > 0, "SOUND ON over a silent title: the real panel's setSound never started the music");
    assert.ok(fa.made.length >= 1);
  } finally { g.close(); }
});

test("the saved AUDIO DRIVING CUES level survives the LAZY_AUDIO reinjection", async () => {
  const { g, sb } = await bootAndGesture({ sound: true, audioCues: 7 });
  try {
    sb.GameAudio.init();
    await g.race("monza", "day", "dry");
    g.apex.setInput({ throttle: true, steer: 0 });
    for (let i = 0; i < 60 * 40; i++) { g.step(1); sb.DrivingCues.tick(); if (i % 6 === 0) await new Promise((r) => setTimeout(r, 1)); }
    const d = sb.DrivingCues.debug();
    assert.equal(d.level, 7, "slider restored to CUES 7 but the real module starts at level " + d.level);
    assert.ok(d.brakeFired + d.callFired > 0, "40 s at Monza with CUES 7: no brake tone or corner call");
  } finally { g.close(); }
});

test("an activation-triggering pointerup unlocks a suspended context once the bundle landed (audit4 UB1)", async () => {
  // iPhone: a touch pointerdown is not an activation-triggering event, so the context the
  // late restoreOnEngine init made stays suspended. The engine's own listeners hear
  // touchend/pointerdown/keydown only; the loader's capture listener must resume it on a
  // pointerup (or click) and then step aside.
  let fa = null, inits = 0;
  const g = await createGame({ carMeshes: false, storage: { sound: true }, onSandbox: (sb) => { fa = install(sb); } });
  const sb = g.sandbox;
  try {
    sb.dispatchEvent({ type: "pointerdown", pointerType: "touch", target: sb.document.body });
    await settle(() => !sb.GameAudio._stub && !sb.AudioPanel._stub, 4000);
    await turns(50);
    assert.equal(fa.made.length, 1, "precondition: the landed bundle made a context");
    const c = fa.made[0];
    c.state = "suspended";   // what WebKit leaves a context made outside a gesture in
    c.resume = () => { c.state = "running"; return Promise.resolve(); };
    const init = sb.GameAudio.init;
    sb.GameAudio.init = (...a) => { inits++; return init(...a); };
    sb.dispatchEvent({ type: "pointerup", pointerType: "touch", target: sb.document.body });
    assert.equal(c.state, "running", "a pointerup (activation-triggering for touch) did not resume the context");
    assert.equal(inits, 1);
    sb.dispatchEvent({ type: "click", target: sb.document.body });
    assert.equal(inits, 1, "the unlock listener stays armed after the context is running");
    c.state = "suspended";
    sb.dispatchEvent({ type: "pointerup", pointerType: "touch", isTrusted: false, target: sb.document.body });
    assert.equal(inits, 1, "a disarmed listener (or an untrusted event) reached init");
  } finally { g.close(); }
});

test("a throw in onAudioReady retries only the part that threw (audit4 F1)", async () => {
  // Re-running RadioVoice.create / Announcer.create on a retry stacked their page-lifetime
  // MutationObservers and visibilitychange listeners once per attempt.
  const calls = { radio: 0, announcer: 0, panel: 0 };
  let threw = false, armed = false;   // armed at the gesture: boot's create() calls hit the stubs
  const wrap = (sb, name, key, throwOnce) => {
    let real = sb[name];
    Object.defineProperty(sb, name, {
      configurable: true, get() { return real; },
      set(v) {
        real = v && v.create ? Object.assign({}, v, { create(G) {
          if (!armed) return v.create(G);
          calls[key]++;
          if (throwOnce && !threw) { threw = true; throw new Error("test: panel create threw"); }
          return v.create(G);
        } }) : v;
      },
    });
  };
  const g = await createGame({ carMeshes: false, onSandbox: (sb) => {
    install(sb);
    wrap(sb, "RadioVoice", "radio"); wrap(sb, "Announcer", "announcer"); wrap(sb, "AudioPanel", "panel", true);
  } });
  const sb = g.sandbox;
  try {
    armed = true;
    sb.dispatchEvent({ type: "pointerdown", pointerType: "mouse", target: sb.document.body });
    await settle(() => threw, 4000);
    await turns(50);
    assert.equal(calls.panel, 1, "precondition: the panel create threw once");
    sb.dispatchEvent({ type: "click", target: sb.document.body });   // inside AUDIO_RETRY_MS: cooled down (#9138 M1)
    await turns(50);
    assert.equal(calls.panel, 1, "a gesture inside the cooldown re-ran the ready hook");
    const perf = sb.performance, now0 = perf.now.bind(perf);
    const later = new Proxy(perf, { get: (t, k) => (k === "now" ? () => now0() + 6000 : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
    Object.defineProperty(sb, "performance", { configurable: true, value: later });   // AUDIO_RETRY_MS (5 s) later
    sb.dispatchEvent({ type: "click", target: sb.document.body });   // past the cooldown: retries the ready hook
    await settle(() => calls.panel >= 2, 4000);
    await turns(50);
    assert.equal(calls.panel, 2, "the part that threw was retried");
    assert.equal(calls.radio, 1, "RadioVoice.create re-ran on the retry (stacked observers)");
    assert.equal(calls.announcer, 1, "Announcer.create re-ran on the retry (stacked observers)");
  } finally { g.close(); }
});
