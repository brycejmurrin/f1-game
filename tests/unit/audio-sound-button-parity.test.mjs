/* audio-sound-button-parity.test.mjs — #7688: the title stub (js/audio/stub.js) and the real panel
 * (js/audio/panel.js) paint the SOUND button the same way: text and aria-pressed, on and off.
 * Run: node --test tests/unit/audio-sound-button-parity.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { seedLog } from "../helpers/seed-log.mjs";

import { ROOT } from "../helpers/root.mjs";
const read = (n) => fs.readFileSync(path.join(ROOT, n), "utf8");

function paint(file, soundOn) {
  const dom = makeDom();
  const store = { get: (k, d) => d, set() {}, subscribe: () => () => {} };
  const GameAudio = new Proxy({ enabled: () => true, musicSource: () => "all", sourceCounts: () => ({ builtin: 0, user: 0 }), profile: () => "team", trackName: () => "", tune: () => ({}), layers: () => ({}), granular: () => ({}), grain: () => ({}) }, { get: (t, k) => (k in t ? t[k] : (v) => v) });
  const SettingRow = { build: () => ({ row: dom.document.createElement("div") }), wire: () => null, paint() {}, optionDisabled() {}, disable() {}, labels: (l) => l.map((v) => [v, v]) };
  const G = { $: (id) => { const e = dom.byId(id); e.closest = () => e; return e; }, els: { soundbtn: dom.byId("soundbtn") }, store, soundOn, musicEnabled: false, state: "menu" };
  const sb = { Math, JSON, Object, Array, String, Number, console, document: dom.document, window: null, GameAudio, G, ScrollFade: { refresh() {} }, SettingRow };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedLog(ctx); seedDom(ctx);
  if (file === "js/audio/panel.js") vm.runInContext(read("js/audio/panel-tone.js"), ctx, { filename: path.join(ROOT, "js/audio/panel-tone.js") });
  vm.runInContext(read(file).replace(/^(?:const|var)\b/gm, "var") + "; globalThis.__p = AudioPanel;", ctx, { filename: path.join(ROOT, file) });
  const panel = ctx.__p.create(G);
  if (!panel._stub) panel.init();
  const b = dom.byId("soundbtn");
  return { text: b.textContent, pressed: b.getAttribute("aria-pressed") };
}

for (const on of [true, false]) {
  test(`stub and panel paint the same SOUND button with sound ${on ? "on" : "off"} (#7688)`, () => {
    const stub = paint("js/audio/stub.js", on), panel = paint("js/audio/panel.js", on);
    assert.deepEqual(stub, panel);
    assert.deepEqual(panel, { text: on ? "SOUND ON" : "SOUND OFF", pressed: on ? "true" : "false" });
  });
}
