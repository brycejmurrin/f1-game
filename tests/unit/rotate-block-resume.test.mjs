/* rotate-block-resume.test.mjs — RACE IN PORTRAIT must resume a race the
 * portrait blocker alone paused (#8337 row 1).
 *
 * Portrait mid-race: syncRotateBlocker pauses with why=rotate-block and hides
 * #pausemenu. Tapping #rotate-race cleared the blocker while `paused` stayed
 * true, so the card un-hid, TopModal opened it and UiLayers.anyOpen() dropped
 * on-screen gas: the player landed on PAUSED instead of driving. A player who
 * paused first, then rotated, must still get the card back.
 *
 * The real syncRotateBlocker and racePortrait run in a VM; setPaused is a stub
 * with the two effects these rely on (paused, the card, the flag reset on
 * resume). The browser path (393x852, gas after the tap) is CI's spec.
 *
 * A friend race (#16304) boots the whole game instead: the blocker pauses it during
 * the build, before NetPlay runs, and turning the phone must let the car go.
 *
 * Run: node --test tests/unit/rotate-block-resume.test.mjs
 */
import { test } from "node:test";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { symbolSource, GAME_REL } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function rig({ pausedFirst }) {
  const classes = new Set();
  const body = { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) }, hasAttribute: () => false };
  const box = { setAttribute() {} }, pausemenu = { hidden: true, contains: () => false }, garage = { hidden: true };
  const layers = Object.fromEntries(["hud", "pausebtn", "btn-cam", "hud-restore"].map((id) => [id, { inert: false }])), docks = [{ inert: false }, { inert: false }];
  body.ownerDocument = { querySelectorAll: (sel) => (sel === ".dock-grp" ? docks : []) };
  const calls = [];
  let ctx;
  ctx = vm.createContext({
    document: { body, activeElement: null },
    $: (id) => (id === "carsetup" ? garage : layers[id] || box),
    // css/responsive.css: the blocker shows in portrait unless body.rotate-ok
    getComputedStyle: () => ({ display: classes.has("rotate-ok") || !ctx.rotateBlockMql.matches ? "none" : "flex" }),
    requestAnimationFrame: () => 0,
    rotateBlockMql: { matches: true }, state: "race", netPlay: { active: () => false }, garageBuild: { online: () => false },
    paused: pausedFirst, rotatePauseOnly: false, photoState: { mode: false }, replayBuf: { isScrubbing: () => false }, garageReturn: "select",
    els: { pausemenu, pmsettings: { hidden: true } },
    Screens: { go(id, hidden) { if (id === "pausemenu") pausemenu.hidden = !!hidden; } }, calls,
  });
  vm.runInContext(`${symbolSource("function syncRotateBlocker(")}
${symbolSource("function racePortrait(").split("\n")[0]}   // a one-line declaration
function setPaused(p, why) { calls.push([p, why]); if (!paused || !p) rotatePauseOnly = !!p && why === "rotate-block"; paused = p; els.pausemenu.hidden = !p; syncRotateBlocker(false); }
function setPortraitOk(on) { if (on) document.body.classList.add("rotate-ok"); syncRotateBlocker(true); }`, ctx, { filename: absSrc(GAME_REL) });
  if (pausedFirst) pausemenu.hidden = false;   // the player's own card is up
  return { ctx, pausemenu, calls, layers, docks };
}

test("RACE IN PORTRAIT resumes a race the blocker alone paused", () => {
  const { ctx, pausemenu, calls } = rig({ pausedFirst: false });
  ctx.syncRotateBlocker(true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [[true, "rotate-block"]]);
  assert.equal(ctx.paused, true);
  assert.equal(pausemenu.hidden, true, "the card stays under the blocker");
  ctx.racePortrait();
  assert.equal(ctx.paused, false, "dismissing the blocker resumes the race");
  assert.equal(pausemenu.hidden, true, "no pause card (TopModal) over the race, so gas is not dropped");
  assert.deepEqual([...calls.at(-1)], [false, "rotate-ok"]);
});

test("a player who paused before rotating gets the card back", () => {
  const { ctx, pausemenu, calls } = rig({ pausedFirst: true });
  ctx.syncRotateBlocker(true);
  assert.equal(pausemenu.hidden, true, "the blocker hides the card");
  ctx.racePortrait();
  assert.equal(ctx.paused, true, "their pause holds");
  assert.equal(pausemenu.hidden, false, "the card returns once the blocker leaves");
  assert.equal(calls.length, 0, "no setPaused call either way");
});

test("a resume clears the blocker's claim, so a later player pause keeps its card", () => {
  const { ctx, pausemenu } = rig({ pausedFirst: false });
  ctx.syncRotateBlocker(true);
  ctx.rotateBlockMql.matches = false;   // rotate to landscape: the card returns over the paused race
  ctx.syncRotateBlocker(true);
  assert.equal(pausemenu.hidden, false);
  ctx.setPaused(false);   // RESUME on that card
  assert.equal(ctx.rotatePauseOnly, false);
  ctx.setPaused(true);   // the player's own pause button
  ctx.rotateBlockMql.matches = true; ctx.syncRotateBlocker(true);   // then back to portrait
  assert.equal(pausemenu.hidden, true);
  ctx.racePortrait();
  assert.equal(ctx.paused, true);
  assert.equal(pausemenu.hidden, false);
});

test("a card the player saw is their pause: back in portrait it stays up", () => {
  const { ctx, pausemenu } = rig({ pausedFirst: false });
  ctx.syncRotateBlocker(true);
  ctx.rotateBlockMql.matches = false; ctx.syncRotateBlocker(true);   // landscape: the card shows
  assert.equal(pausemenu.hidden, false);
  ctx.rotateBlockMql.matches = true; ctx.syncRotateBlocker(true);   // portrait again
  ctx.racePortrait();
  assert.equal(ctx.paused, true);
  assert.equal(pausemenu.hidden, false);
});

test("a quit that zeroes paused directly leaves no stale claim for the next race's pause", () => {
  const { ctx, pausemenu } = rig({ pausedFirst: false });
  ctx.syncRotateBlocker(true);
  assert.equal(ctx.rotatePauseOnly, true);
  ctx.paused = false;   // quitToMenu / race start write `paused = false` without setPaused
  ctx.rotateBlockMql.matches = false; ctx.syncRotateBlocker(false);
  ctx.setPaused(true);   // next race: the player's own pause
  ctx.rotateBlockMql.matches = true; ctx.syncRotateBlocker(true);
  ctx.racePortrait();
  assert.equal(ctx.paused, true);
  assert.equal(pausemenu.hidden, false);
});

test("the HUD, touch docks and race buttons are inert only while the blocker shows (#13926)", () => {
  const { ctx, layers, docks } = rig({ pausedFirst: false });
  const inert = () => [...Object.values(layers), ...docks].map((el) => el.inert);
  const all = (v) => Array(6).fill(v);
  ctx.syncRotateBlocker(true);
  assert.deepEqual(inert(), all(true), "portrait: nothing under the blocker stays focusable");
  ctx.rotateBlockMql.matches = false; ctx.syncRotateBlocker(true);   // rotate back to landscape
  assert.deepEqual(inert(), all(false), "landscape: the HUD is live again");
  ctx.rotateBlockMql.matches = true; ctx.syncRotateBlocker(false);
  ctx.racePortrait();   // RACE IN PORTRAIT clears the blocker through setPortraitOk
  assert.deepEqual(inert(), all(false), "dismissing the blocker lifts inert too");
});

test("the blocker never lifts an inert another owner set (compat recovery, survey-hud)", () => {
  const { ctx, layers } = rig({ pausedFirst: false });
  ctx.rotateBlockMql.matches = false;
  layers.hud.inert = true;   // compatibility-recovery.js inerts the HUD under its overlay
  ctx.syncRotateBlocker(false);
  assert.equal(layers.hud.inert, true, "an inactive blocker leaves it alone");
  ctx.rotateBlockMql.matches = true; ctx.syncRotateBlocker(true);
  ctx.rotateBlockMql.matches = false; ctx.syncRotateBlocker(true);
  assert.equal(layers.hud.inert, true, "the blocker's round trip does not clear it either");
});

// #14772: the rotation event put the modal pause card over CAMERA TUNER, LIGHTING and FLYBY. All three hold
// body.lt-open while open (openCamTuner, openLightTuner, FlybyPanel.open), so one class stands for each.
test("#14772: rotating with CAMERA TUNER, LIGHTING or FLYBY open keeps the pause card off it", () => {
  const { ctx, pausemenu } = rig({ pausedFirst: true });
  ctx.document.body.classList.add("lt-open");
  pausemenu.hidden = true;   // the tool was opened from SETTINGS, which hid the card
  ctx.rotateBlockMql.matches = false; ctx.syncRotateBlocker(true);
  assert.equal(pausemenu.hidden, true, "landscape: the tool keeps the screen");
  ctx.rotateBlockMql.matches = true; ctx.syncRotateBlocker(true);
  ctx.racePortrait();   // RACE IN PORTRAIT accepted: every rotation takes this path
  assert.equal(pausemenu.hidden, true, "portrait play: still the tool");
  ctx.document.body.classList.remove("lt-open");   // the tool closed
  ctx.syncRotateBlocker(true);
  assert.equal(pausemenu.hidden, false, "no tool open: the card returns");
});

// #15544: with no max-height in the script's query, a height-only change crossed the CSS rule and told nobody.
test("the script's rotate query is the one css/overlays.css shows the blocker on", () => {
  const css = readFileSync(join(ROOT, "css/overlays.css"), "utf8");
  const rule = css.match(/@media ([^{]+?)\s*\{\s*body\.in-race:not\(\.rotate-ok\) #rotate-device \{ display: flex; \}/);
  assert.ok(rule, "css/overlays.css still owns the rotate blocker rule");
  const js = symbolSource("const rotateBlockMql = ").match(/matchMedia\("([^"]+)"\)/);
  assert.ok(js, "rotateBlockMql still reads matchMedia");
  assert.equal(js[1], rule[1]);
});

const SHEETS = [...readFileSync(join(ROOT, "index.html"), "utf8").matchAll(/<dialog id="([^"]+)" class="screen[ "]/g)].map((m) => m[1]);

// #16304: the lobby's own order (js/net/lobby.js beginRace): startRace() resolves first, then NetPlay starts.
async function uprightGame(run) {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  let g = null;
  const phone = { upright: true, leavesMidBuild: false, guests: 1, online: false, turned: null, awake: false };
  const xr = {}, replay = {};
  g = await createGame({ track: "monza", carMeshes: false, onEval(_f, ctx) {
    if (!replay.made && ctx.ReplayBuf) { replay.made = true; const real = ctx.ReplayBuf; ctx.ReplayBuf = { ...real, create: (...a) => (replay.buf = real.create(...a)) }; }
    // XrBoot is frozen: hand game.js a copy whose bind() shows us the deps.
    if (xr.pause || xr.wrapped || !ctx.XrBoot?.bind) return;
    xr.wrapped = true; const real = ctx.XrBoot; ctx.XrBoot = { ...real, bind(d) { xr.pause = d.pause; return real.bind(d); } };
  }, onSandbox(sb) {
    sb.matchMedia = (media) => media.startsWith("(orientation: portrait) and (pointer: coarse)")
      ? { get matches() { return phone.upright; }, media, addEventListener(_t, fn) { phone.turned = fn; }, removeEventListener() {} }
      : { matches: false, media, addEventListener() {}, removeEventListener() {} };
    const style = sb.getComputedStyle;
    sb.getComputedStyle = (el, ...a) => {
      if (el?.id !== "rotate-device") return style(el, ...a);
      // The VM build never yields after its pause, so "mid-build" is this read: the last thing that setPaused() does.
      if (phone.leavesMidBuild && g?.G.paused) phone.guests = 0;
      const c = sb.document.body.classList;   // css/overlays.css
      return { display: phone.upright && !c.contains("rotate-ok") && !c.contains("rotate-help-open") ? "flex" : "none" };
    };
    sb.navigator.wakeLock = { request: async () => { phone.awake = true; return { addEventListener() {}, async release() { phone.awake = false; } }; } };
  } });
  try {
    const { G } = g, $ = (id) => g.sandbox.document.getElementById(id);
    G.netPlay.active = () => phone.online;
    const turn = (upright) => { phone.upright = upright; phone.turned({ matches: upright }); };
    const room = { friend: true, live: () => phone.guests > 0 };
    G.quitToMenu();   // the harness boots into a race of its own
    const doc = g.sandbox.document, qsa = doc.querySelectorAll;   // the stub DOM has no selectors: answer the modal sheets from the shell
    for (const id of SHEETS) $(id).hidden = true;
    doc.body.ownerDocument = doc;   // as in a browser; the stub body lacks it
    doc.querySelectorAll = (sel) => (sel === "dialog.screen" ? SHEETS.map($) : qsa.call(doc, sel));
    const settle = () => new Promise((r) => setTimeout(r, 0));
    await run({ g, G, $, phone, turn, room, settle, xr, replay });
  } finally { g.close(); }
}

test("#16304: a friend race that starts upright holds the car until the phone is turned", () => uprightGame(async ({ G, $, phone, turn, room, settle }) => {
  await G.startRace(room);
  phone.online = true;
  assert.equal(G.state, "count");
  assert.equal(G.paused, true, "upright: the car never drives unseen behind the rotate screen");
  turn(false);
  assert.equal(G.paused, false, "turned sideways: driving, with no RESUME to press");
  assert.equal($("pausemenu").hidden, true);

  phone.online = false; phone.upright = true; G.quitToMenu();
  await G.startRace(room);
  assert.equal(G.paused, true);
  await settle(); assert.equal(phone.awake, true, "the screen stays on for a race that runs on without the player");
  turn(false);
  assert.equal(G.paused, false, "turned before NetPlay has started: the same");
}));

test("#16304: CONTROLS from the rotate screen never starts the car; closing it sideways does", () => uprightGame(async ({ G, $, phone, turn, room }) => {
  await G.startRace(room);
  phone.online = true;
  $("rotate-controls").onclick();
  assert.equal(G.paused, true, "CONTROLS hides the rotate screen, but the phone is still upright");
  $("htp-close").onclick();
  assert.equal(G.paused, true, "closed upright: the rotate screen is back");
  $("rotate-controls").onclick();
  turn(false);
  assert.equal(G.paused, true, "turned with CONTROLS still covering the race");
  $("htp-close").onclick();
  assert.equal(G.paused, false, "closed sideways: driving");
  assert.equal($("pausemenu").hidden, true);
}));

test("#16304: a room that empties during an upright build stays paused and lets the screen sleep", () => uprightGame(async ({ G, $, phone, turn, room, settle }) => {
  phone.leavesMidBuild = true;
  await G.startRace(room); await settle();
  assert.equal(phone.guests, 0, "precondition: the guest left during the build");
  assert.equal(G.paused, true, "no solo race behind the rotate screen");
  assert.equal(phone.awake, false, "a paused solo race may sleep");
  turn(false);
  assert.equal(G.paused, true, "it is a solo race now: the pause card, as any solo race gets");
  assert.equal($("pausemenu").hidden, false);
}));

test("#16304: a solo race started upright still gets its pause card on turning, CONTROLS or not", () => uprightGame(async ({ G, $, phone, turn }) => {
  for (const controls of [false, true]) {
    phone.upright = true;
    await G.startRace();
    assert.equal(G.paused, true);
    if (controls) { $("rotate-controls").onclick(); turn(false); $("htp-close").onclick(); } else turn(false);
    assert.equal(G.paused, true);
    assert.equal($("pausemenu").hidden, false);
    G.quitToMenu();
  }
}));

test("#16304: the headset menu never pauses a friend race still building; a solo one it does", () => uprightGame(async ({ G, phone, room, xr }) => {
  phone.upright = false;
  await G.startRace(room);
  assert.equal(G.netPlay.active(), false, "precondition: NetPlay starts after startRace()");
  xr.pause("xr-menu");
  assert.equal(G.paused, false);
  phone.guests = 0;
  xr.pause("xr-menu");
  assert.equal(G.paused, true, "everyone left: a solo race pauses");
}));

// #16432 m1: the turn put the card, and its EXIT, on top of whatever the player had opened from it.
for (const [name, open, sheet, close] of [
  ["HOW TO PLAY", "pm-howto", "howtoplay", "htp-close"],
  ["STANDINGS", "pm-standings", "standings", "standings-close"],
  ["the Spotify panel", null, "spotifypanel", null],
]) test(`#16432: turning the phone with ${name} open keeps the pause card off it; closing it brings the card back`, () => uprightGame(async ({ G, $, phone, turn, settle }) => {
  phone.upright = false;
  await G.startRace();
  await settle();
  $("pausebtn").onclick();
  assert.equal($("pausemenu").hidden, false, "precondition: paused, the card is up");
  if (open) $(open).onclick(); else $(sheet).hidden = false;   // spotify.js openPanel(true): the panel over the card
  assert.equal($(sheet).hidden, false);
  await settle();
  turn(true); assert.equal($("pausemenu").hidden, true, "upright");
  turn(false); assert.equal($("pausemenu").hidden, true, "sideways again: the sheet keeps the screen");
  if (close) $(close).onclick(); else $(sheet).hidden = true;
  await settle();
  assert.equal(G.paused, true);
  assert.equal($("pausemenu").hidden, false, "closed: the card is back");
}));

test("#16432: a sheet closed while the phone is upright leaves the card for the turn back", () => uprightGame(async ({ G, $, phone, turn, settle }) => {
  phone.upright = false;
  await G.startRace();
  $("pausebtn").onclick(); $("pm-howto").onclick(); await settle();
  turn(true); $("htp-close").onclick(); await settle();
  assert.equal($("pausemenu").hidden, true, "the rotate screen owns an upright phone");
  turn(false);
  assert.equal($("pausemenu").hidden, false);
}));

test("#16432: turning the phone during INSTANT REPLAY keeps the pause card off the replay", () => uprightGame(async ({ g, G, $, phone, turn, settle, replay }) => {
  phone.upright = false;
  await G.startRace();
  g.apex.headless(true); g.apex.go();
  let clock = g.sandbox.performance.now();
  for (let i = 0; i < 240; i++) g.pumpFrame(clock += 1000 / 60);   // the real loop fills the replay ring
  $("pausebtn").onclick();
  const buf = replay.buf;   // the stub DOM answers every id, so the module never builds its own INSTANT REPLAY button here
  assert.equal(buf.beginScrub(false), true, "precondition: the replay runs");
  $("pausemenu").hidden = true;   // the button's other half
  turn(true); assert.equal($("pausemenu").hidden, true, "upright");
  turn(false); await settle();
  assert.equal(buf.isScrubbing(), true, "still replaying");
  assert.equal($("pausemenu").hidden, true, "the replay keeps the screen");
  buf.endScrub(); $("pausemenu").hidden = false;   // BACK TO PAUSE
    turn(true); turn(false);
  assert.equal($("pausemenu").hidden, false, "no replay: an ordinary pause again");
}));
