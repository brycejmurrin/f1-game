// #10168 G5/G6: the setup preview's held-control stepper survives a NaN dt,
// and one Escape with a preview show AND the camera panel up closes one layer.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { absSrc } from '../helpers/abs-src.mjs';
import { GAME_REL, gameSource } from '../helpers/game-source.mjs';
const { createGame } = createRequire(import.meta.url)('../../tools/lib/game-vm.cjs');
const REL = 'js/garage/setup-camera.js';
const src = readFileSync(new URL('../../' + REL, import.meta.url), 'utf8');
const slice = (start, end) => {
  const a = src.indexOf(start), b = src.indexOf(end, a);
  assert.ok(a >= 0 && b > a, 'markers exist: ' + start);
  return src.slice(a, b);
};

test('a NaN dt leaves the setup preview azimuth, elevation and zoom finite (#10168 G5)', () => {
  const ctx = vm.createContext({});
  vm.runInContext(`let setupPreviewAz = 0.5, setupPreviewEl = 0.2, setupPreviewDist = 5;
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), spElMin = () => 0, SP_EL_MAX = 1;
    function setSetupSpin() {} function setupZoom(m) { setupPreviewDist *= m; } function setupPan() {}
    ${slice('function finiteDt(', 'function previewSeek(')}
    ${slice('let spHeld = null;', 'function resetSetupCam()')}
    globalThis.probe = { hold(r) { spHeld = r; }, applyHeldSetupCam,
      get state() { return [setupPreviewAz, setupPreviewEl, setupPreviewDist]; } };`, ctx, { filename: absSrc(REL) });
  const { probe } = ctx;
  probe.hold({ az: 1.8, el: 1, zoom: 2.4 });
  for (const dt of [NaN, Infinity, -Infinity, undefined]) probe.applyHeldSetupCam(dt);
  assert.ok(probe.state.every(Number.isFinite), 'every camera number stays finite: ' + probe.state);
  assert.deepEqual([...probe.state], [0.5, 0.2, 5], 'a non-finite dt is a zero step');
  probe.applyHeldSetupCam(0.1);
  assert.ok(Math.abs(probe.state[0] - 0.68) < 1e-9, 'a real dt still turns the camera');
});

test('one Escape with a preview show and the camera panel both open closes one layer (#10168 G6)', () => {
  const calls = [], win = new EventTarget();
  const ctx = vm.createContext({
    window: win,
    document: { querySelector: () => null },
    G: { setupPreviewOn: true },
    preview: { paused: false, editing: false },
    FRAME_S: 1 / 30,
    stopPreview: () => calls.push('preview'), previewPause: () => calls.push('pause'), previewSeek() {},
    setupCamPanelOpen: () => true, setSetupCamPanel: (on) => calls.push('panel:' + on),
  });
  // Both production listeners, registered in source order on the one window/capture target.
  const handler = marker => { const a = src.indexOf(marker); return slice(src.slice(src.lastIndexOf('window.addEventListener("keydown"', a), a), '}, true);') + '}, true);'; };
  vm.runInContext(handler('if (!preview || e.target?.closest?.("#screen-arranger")) return;'), ctx, { filename: absSrc(REL) });
  vm.runInContext(handler('&& setupCamPanelOpen() && !e.defaultPrevented'), ctx, { filename: absSrc(REL) });
  // A later window/capture listener (menu-nav, deep-link) still hears the key: the preview stops propagation only.
  const later = []; win.addEventListener('keydown', e => later.push(e.key), true);
  const key = k => { const e = new Event('keydown', { cancelable: true }); Object.defineProperty(e, 'key', { value: k }); win.dispatchEvent(e); return e; };
  const esc = key('Escape');
  assert.equal(esc.defaultPrevented, true);
  assert.deepEqual(calls, ['preview'], 'one key, one layer: the preview show closes, the panel stays open');
  calls.length = 0; key(' ');
  assert.deepEqual(calls, ['pause'], 'Space pauses the show and never touches the panel');
  assert.deepEqual(later, ['Escape', ' '], 'same-target listeners registered later still run');
});

test('the garage opened from a friend room draws the F1 car, and the picked class again after it (#14516)', () => {
  const carsetup = { hidden: false }, picks = [];
  const f2 = { key: 'F2', build() {} };
  const G = { netRoom: false };
  const ctx = vm.createContext({
    G, deps: { classOn: () => !G.netRoom }, $: () => carsetup, home: { active: false }, preview: null, arriving: null,
    GarageScene: { previewMesh: key => ({ mesh: key + ' mesh' }) }, getSetupPreviewMesh: () => 'F1 mesh',
    pickCar(update) { picks.push(update); return f2; },
  });
  // The production frame's own car choice, from the bay test to the mesh it draws.
  vm.runInContext(`let _spMeshKey = "", driveOut = null;
    globalThis.drawn = () => { ${slice('const model = (driveOut ||', 'context.reflectionHull =')} return carMesh; };`, ctx, { filename: absSrc(REL) });
  assert.equal(ctx.drawn(), 'F2 mesh', 'solo: the picked class');
  assert.deepEqual(picks, [true], 'solo: the parked car settles pending part edits');
  G.netRoom = true;
  assert.equal(ctx.drawn(), 'F1 mesh', 'waiting room: the F1 car that races');
  G.netRoom = false;
  assert.equal(ctx.drawn(), 'F2 mesh', 'room left: the picked class is back');
});

test('opening a friend room re-reads the fitted parts for the bay car key (#14516)', () => {
  const team = { id: 'mclaren' }, G = { netRoom: false, teamIdx: 0, getLiveryId: () => 'default' };
  const ctx = vm.createContext({
    G, deps: { classOn: () => !G.netRoom }, Teams: { LIST: [team] }, Parts: {}, Career: { inCareer: () => false }, garageSeat: () => null, seatTag: () => '',
    _pk: { now: [], was: [], val: null },
    partsVisualKey: () => G.netRoom ? 'F1 parts' : 'F2 parts',   // game.js partsOwner follows classOn()
  });
  vm.runInContext(slice('function previewKey()', 'function getSetupPreviewMesh()'), ctx, { filename: absSrc(REL) });
  assert.equal(ctx.previewKey(), 'mclaren:F2 parts:');
  G.netRoom = true;
  assert.equal(ctx.previewKey(), 'mclaren:F1 parts:', 'no store write happened, yet the key follows the room');
  G.netRoom = false;
  assert.equal(ctx.previewKey(), 'mclaren:F2 parts:', 'and follows it back out');
});

// js/game.js's own predicate, over the live state each garage opens in.
function gameClassOn() {
  const game = gameSource();
  const line = game.match(/^const classOn = .*$/m)[0];
  const at = { watch: false, tt: false, championship: false, daily: false, net: false, quali: false };
  const garageBuild = { friend: false }, raceSettings = { netRoom: false };
  const classOn = vm.runInNewContext(line + ' classOn', {
    garageBuild, raceSettings, realRace: { isWatch: () => at.watch }, netPlay: { active: () => at.net },
    qualiNet: { hasArmed: () => at.quali }, daily: { isActive: () => at.daily },
    isTimeTrial: () => at.tt, isChampionship: () => at.championship,
  }, { filename: absSrc(GAME_REL) });
  return { at, garageBuild, raceSettings, classOn, game };
}

test('every garage where the F1 set races draws the F1 car and re-keys it (#14592)', () => {
  const { at, garageBuild, raceSettings, classOn } = gameClassOn();
  const team = { id: 'mclaren' }, G = { teamIdx: 0, getLiveryId: () => 'default' };
  const ctx = vm.createContext({
    G, deps: { classOn }, $: () => ({ hidden: false }), home: { active: false }, preview: null, arriving: null,
    GarageScene: { previewMesh: key => ({ mesh: key + ' mesh' }) }, getSetupPreviewMesh: () => 'F1 mesh',
    pickCar: () => ({ key: 'GT', build() {} }),
    Teams: { LIST: [team] }, Parts: {}, Career: { inCareer: () => false }, garageSeat: () => null, seatTag: () => '',
    _pk: { now: [], was: [], val: null }, partsVisualKey: () => (classOn() ? 'GT parts' : 'F1 parts'),
  });
  vm.runInContext(`let _spMeshKey = "", driveOut = null; ${slice('function previewKey()', 'function getSetupPreviewMesh()')}
    globalThis.drawn = () => { ${slice('const model = (driveOut ||', 'context.reflectionHull =')} return carMesh; };`, ctx, { filename: absSrc(REL) });
  const solo = why => {
    assert.equal(ctx.drawn(), 'GT mesh', why);
    assert.equal(ctx.previewKey(), 'mclaren:GT parts:', why);
  };
  solo('free play: the picked class');
  for (const [name, state, key] of [['Time Trial', at, 'tt'], ['season or career', at, 'championship'],
    ['pit garage after the rival left', garageBuild, 'friend'], ['friend room', raceSettings, 'netRoom']]) {
    state[key] = true;
    assert.equal(ctx.drawn(), 'F1 mesh', name);
    assert.equal(ctx.previewKey(), 'mclaren:F1 parts:', name + ' key');
    state[key] = false;
    solo('after ' + name);
  }
});

test('the title GARAGE door is free play, whatever mode was backed out of (#14592)', async () => {
  // The whole game in the VM: Career.engage tells custom-team.js the identity moved, which frees every
  // preview car, so a mode write at the door that changes nothing threw away the idle title's prebuild (#14613).
  const g = await createGame({ track: 'monza' });
  try {
    const { G } = g, door = G.$('mb-garage'), scene = vm.runInContext('GarageScene', g.ctx), drop = scene.dropPreviewMeshes;
    let drops = 0;
    scene.dropPreviewMeshes = () => { drops++; return drop(); };
    G.quitToMenu(); g.flushTimers(true);
    assert.equal(G.state, 'menu');
    const tap = (flow, session) => {
      G.flow = flow; G.session = session; drops = 0;   // from here the idle title's car is built
      door.onclick();
      assert.deepEqual([G.flow, G.session], ['gp', 'race'], `${flow}/${session}: the garage opens in free play`);
      return drops;
    };
    assert.equal(tap('gp', 'race'), 0, 'free play: the prebuilt car is kept');
    assert.equal(tap('gp', 'tt'), 0, 'a Time Trial backed out of: same car, kept');
    tap('season', 'race');   // the season's own next circuit keyed the room, so this one may rebuild
  } finally { g.close(); }
});
