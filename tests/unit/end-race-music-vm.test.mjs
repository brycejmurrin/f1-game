/* end-race-music-vm.test.mjs — race music stops on the results sheet; one finish fanfare per race end.
 * Run: node --test tests/unit/end-race-music-vm.test.mjs
 *      npm run test:audio-unit
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gameSource } from "../helpers/game-source.mjs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { createGame, settle } = require(path.join(ROOT, "tools/lib/game-vm.cjs"));
const { install } = require("./fake-audio-vm.cjs");

function audioCallLog(sb) {
  const log = [];
  for (const name of ["startMusic", "stopMusic", "finish"]) {
    const orig = sb.GameAudio[name].bind(sb.GameAudio);
    sb.GameAudio[name] = (...args) => {
      log.push({ fn: name, args });
      return orig(...args);
    };
  }
  return log;
}

async function bootRaceAudio() {
  let fa = null;
  const g = await createGame({ carMeshes: false, storage: { sound: true, music: true }, onSandbox: (sb) => { fa = install(sb); } });
  const sb = g.sandbox;
  sb.dispatchEvent({ type: "pointerdown", pointerType: "mouse" });
  await settle(() => !sb.GameAudio._stub && !sb.AudioPanel._stub, 4000);
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  sb.GameAudio.init();
  const log = audioCallLog(sb);
  await g.race("monza", "day", "dry", { laps: 1 });
  g.G.soundOn = true;
  return { g, sb, log };
}

test("endRace stops race music and plays the finish fanfare once", async () => {
  const { g, log } = await bootRaceAudio();
  try {
    const before = log.length;
    g.G.endRace();
    assert.equal(g.G.state, "results");
    const tail = log.slice(before);
    assert.ok(tail.some((e) => e.fn === "stopMusic"), "endRace must stop the race soundtrack");
    assert.equal(tail.filter((e) => e.fn === "finish").length, 1, "exactly one finish fanfare per race end");
    const stopIdx = tail.findIndex((e) => e.fn === "stopMusic");
    const finIdx = tail.findIndex((e) => e.fn === "finish");
    assert.ok(stopIdx >= 0 && finIdx >= 0 && stopIdx < finIdx, "stop music before the fanfare");
  } finally { g.close(); }
});

test("season finale champion sheet does not trigger a second finish fanfare", async () => {
  const { g, sb, log } = await bootRaceAudio();
  try {
    g.G.endRace();
    const afterEnd = log.filter((e) => e.fn === "finish").length;
    assert.equal(afterEnd, 1);
    g.G.season = { round: sb.SeasonCal.rounds(), pts: {}, driverCodes: {} };
    sb.GameResults.create(g.G).buildChampion();
    assert.equal(log.filter((e) => e.fn === "finish").length, afterEnd,
      "buildChampion must not call finish again");
  } finally { g.close(); }
});

test("quitToMenu from results restarts menu music", async () => {
  const { g, log } = await bootRaceAudio();
  try {
    g.G.endRace();
    const before = log.length;
    g.G.quitToMenu();
    assert.equal(g.G.state, "menu");
    const menu = log.slice(before).find((e) => e.fn === "startMusic" && e.args[0] === -1);
    assert.ok(menu, "returning to MAIN MENU must start menu music (startMusic(-1))");
  } finally { g.close(); }
});

test("source: endRace stops music; buildChampion does not re-finish", () => {
  const game = readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  const sheet = readFileSync(path.join(ROOT, "js/ui/results-sheet.js"), "utf8");
  assert.match(game, /GameAudio\.stopEngine\(\); GameAudio\.setSkid\(0\);\s*GameAudio\.stopMusic\(\)/,
    "endRace stops the race loop with the other race SFX");
  assert.match(game, /if \(!wxHeld\) \{ GameAudio\.stopRain\(\); Particles\.rainShow\(false\); \}\s*if \(soundOn && !quitting\) GameAudio\.finish\(\);/,
    "endRace still owns the single finish fanfare");
  assert.doesNotMatch(sheet, /function buildChampion\(\)[\s\S]*GameAudio\.finish\(\)/,
    "champion sheet must not stack a second fanfare");
});

test("results → qualifying sheet restarts menu music (#6886 row 1)", async () => {
  const { g, sb, log } = await bootRaceAudio();
  try {
    g.G.endRace();
    assert.ok(log.some((e) => e.fn === "stopMusic"), "endRace stopped the race loop");
    const before = log.length;
    await g.made.QualiNet.openQualiForNet(() => {});
    assert.equal(g.G.state, "menu");
    assert.ok(log.slice(before).some((e) => e.fn === "startMusic" && e.args[0] === -1),
      "the quali sheet opened from a results sheet must not sit in silence");
  } finally { g.close(); }
});

test("source: the pre-race flyby route restarts menu music after endRace stopped it (#6886 row 1)", () => {
  assert.match(gameSource(), /setState\("menu", "sheet-start"\); if \(soundOn\) GameAudio\.startMusic\(-1\);/,
    "startRaceFromSheet must restart menu music (the VM has no flyby path: headless starts straight away)");
});

// #14474: endRace ran wxArc.endSession(), stopRain and rainShow(false) for every race, so the drivable cooldown lap
// that follows the flag was run under the starting weather with no rain.
async function bootFlagWeather() {
  // Particles freezes itself: leave that one object open, so its rainShow can be watched.
  const g = await createGame({ carMeshes: false, onSandbox(_sb, ctx) {
    vm.runInContext("{ const f = Object.freeze; Object.freeze = (o) => (o && o.rainShow ? o : f(o)); }", ctx);
  } });
  const sb = g.sandbox, rain = { on: null, audio: null };
  const watch = (o, k, fn) => { const real = o[k]; o[k] = (...a) => { fn(...a); return real(...a); }; };
  await g.race("monza", "day", "dry", { laps: 1 });
  watch(vm.runInContext("Particles", g.ctx), "rainShow", (v) => { rain.on = !!v; });
  watch(sb.GameAudio, "stopRain", () => { rain.audio = false; });
  watch(sb.GameAudio, "startRain", () => { rain.audio = true; });
  const wet = async (wx = "dry", arc = true) => {
    await g.race("monza", "day", wx, { laps: 1 });
    g.G.soundOn = true;
    if (arc) { g.apex.weatherArc("dry", "rain", 1); for (let i = 0; i < 90 && g.G.trackWetness() < 0.95; i++) g.step(60); }
    else sb.GameAudio.startRain();   // the start's own call ran before soundOn was set
    assert.equal(g.G.state, "race", "still racing at the flag");
    assert.equal(g.G.raceWeather, "rain");
    assert.equal(rain.on, true, "rain on show at the flag");
  };
  return { g, sb, rain, wet };
}

test("MIXED turned wet: the ceremony keeps the rain, the results sheet puts the starting weather back (#14474)", async () => {
  const { g, rain, wet } = await bootFlagWeather();
  try {
    await wet();
    g.G.frame.rain = 1;   // what the render path eased to by the flag (no frame is pumped here)
    g.apex.finishRace({ ceremony: true });
    assert.equal(g.apex.ceremony().phase, "cooldown");
    assert.equal(g.G.raceWeather, "rain", "the cooldown lap runs in the race's weather");
    assert.ok(g.G.trackWetness() > 0.9, "on the race's road");
    assert.equal(rain.on, true); assert.equal(rain.audio, true);
    g.apex.ceremony("podium");
    assert.equal(g.G.raceWeather, "rain", "so does the podium");
    assert.equal(rain.on, true);
    g.apex.ceremony("results");
    assert.equal(g.G.raceWeather, "dry", "the sheet: the starting weather");
    assert.equal(g.G.trackWetness(), 0);
    assert.equal(g.G.frame.rain, 0, "the sheet may freeze the next frame: its rain cuts with the sky (#14529)");
    assert.equal(rain.on, false, "no rain behind the sheet"); assert.equal(rain.audio, false);
  } finally { g.close(); }
});

test("a plain RAIN race keeps its rain through the ceremony and hides it at the sheet (#14474)", async () => {
  const { g, rain, wet } = await bootFlagWeather();
  try {
    await wet("rain", false);
    g.apex.finishRace({ ceremony: true });
    assert.equal(g.apex.ceremony().phase, "cooldown");
    assert.equal(rain.on, true); assert.equal(rain.audio, true);
    g.apex.ceremony("results");
    assert.equal(rain.on, false); assert.equal(rain.audio, false);
    assert.equal(g.G.raceWeather, "rain", "the picked weather stands");
  } finally { g.close(); }
});

test("no ceremony (SKIP TO RESULTS): the weather and the rain clear at once (#14474)", async () => {
  const { g, rain, wet } = await bootFlagWeather();
  try {
    await wet();
    g.apex.finishRace();
    assert.equal(g.G.state, "results");
    assert.equal(g.G.raceWeather, "dry");
    assert.equal(rain.on, false); assert.equal(rain.audio, false);
  } finally { g.close(); }
});

test("QUIT and RACE AGAIN from the middle of the ceremony start on the picked weather (#14474)", async () => {
  const { g, sb, rain, wet } = await bootFlagWeather();
  try {
    await wet();
    g.apex.finishRace({ ceremony: true });
    g.G.quitToMenu();
    assert.equal(g.G.state, "menu");
    assert.equal(g.G.raceWeather, "dry");
    assert.equal(rain.on, false); assert.equal(rain.audio, false);
    await wet();
    g.apex.finishRace({ ceremony: true });
    assert.equal(g.G.raceWeather, "rain");
    g.G.els.resNext.onclick();
    await settle(() => g.G.state === "count" || g.G.state === "race", 4000);
    assert.notEqual(g.G.state, "results", "RACE AGAIN started a race");
    assert.equal(g.G.raceWeather, "dry", "on the picked weather, not the arc's");
    assert.equal(g.G.weatherArc, null);
    assert.equal(sb.RaceCeremony.get().live(), false);
  } finally { g.close(); }
});

// The stored plan: with MIXED on, the G.wxArcPlan getter derives a new one when none is stored (js/game.js).
function storedPlan(g) {
  const { wxArc } = g.G, on = wxArc.changeable;
  wxArc.changeable = false;
  try { return g.G.wxArcPlan; } finally { wxArc.changeable = on; }
}

test("the host's weather plan ends at the flag, and stays gone after QUIT and RACE AGAIN (#14529)", async () => {
  const { g, wet } = await bootFlagWeather();
  const finish = async () => {
    await wet();
    g.G.wxArcPlan = { to: "storm", dur: 42 };
    assert.equal(storedPlan(g)?.dur, 42, "a plan is stored at the flag");
    g.apex.finishRace({ ceremony: true });
    // Read here: QUIT and RACE AGAIN clear the plan themselves, so only the ceremony pins holdWeather's clear.
    assert.equal(g.apex.ceremony().phase, "cooldown");
    assert.equal(storedPlan(g), null, "cleared at the flag");
  };
  try {
    await finish();
    g.G.quitToMenu();
    assert.equal(storedPlan(g), null, "after QUIT");
    await finish();
    g.apex.ceremony("results");
    assert.equal(storedPlan(g), null, "on the sheet");
    g.G.els.resNext.onclick();
    await settle(() => g.G.state === "count" || g.G.state === "race", 4000);
    assert.notEqual(g.G.state, "results", "RACE AGAIN started a race");
    assert.notEqual(storedPlan(g)?.dur, 42, "after RACE AGAIN");
  } finally { g.close(); }
});

test("a phone's still parc ferme shows and plays no rain; the podium brings both back (#14529)", async () => {
  const { g, rain, wet } = await bootFlagWeather();
  try {
    g.G.gfx.isMobile = true;
    await wet();
    g.apex.finishRace({ ceremony: true });
    assert.equal(rain.on, true, "the cooldown lap keeps its rain"); assert.equal(rain.audio, true);
    g.apex.ceremony("parcFerme");
    assert.equal(rain.on, false, "no streaks hang in the still"); assert.equal(rain.audio, false, "no shower over a dry still");
    assert.equal(g.G.raceWeather, "rain", "the sky and the road stay wet");
    g.apex.ceremony("podium");
    assert.equal(g.apex.ceremony().phase, "podium");
    assert.equal(rain.on, true, "still raining on the podium"); assert.equal(rain.audio, true);
    g.apex.ceremony("results");
    assert.equal(rain.on, false); assert.equal(rain.audio, false);
    // A retired player skips the cooldown: parc ferme is entered before the flag's weather is put back.
    await wet();
    g.G.player.retired = true;
    g.apex.finishRace({ ceremony: true });
    assert.equal(g.apex.ceremony().phase, "parcFerme");
    assert.equal(rain.on, false); assert.equal(rain.audio, false);
    g.apex.ceremony("podium");
    assert.equal(rain.on, true); assert.equal(rain.audio, true);
  } finally { g.close(); }
});

test("a dry phone race stays dry on the podium, and a desktop's moving parc ferme keeps its rain (#14529)", async () => {
  const { g, rain, wet } = await bootFlagWeather();
  try {
    g.G.gfx.isMobile = true;
    await g.race("monza", "day", "dry", { laps: 1 });
    g.G.soundOn = true;
    g.apex.finishRace({ ceremony: true });
    for (const beat of ["parcFerme", "podium"]) {
      g.apex.ceremony(beat);
      assert.equal(rain.on, false, beat); assert.notEqual(rain.audio, true, beat);
    }
    g.G.gfx.isMobile = false;
    await wet();
    g.apex.finishRace({ ceremony: true });
    g.apex.ceremony("parcFerme");
    assert.equal(rain.on, true, "the park orbit moves, so the rain falls"); assert.equal(rain.audio, true);
  } finally { g.close(); }
});
