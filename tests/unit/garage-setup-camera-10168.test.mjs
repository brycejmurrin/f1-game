// #10168 G5/G6: the setup preview's held-control stepper survives a NaN dt,
// and one Escape with a preview show AND the camera panel up closes one layer.
import test, { describe, before, after } from 'node:test';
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

// The career contract's seat is handed back on every way out of a career, so the title GARAGE and the DAILY picker's
// OPEN chip read the stored free-play seat (#14960). The real game, in the VM.
describe('leaving a career hands the free-play seat back (#14960)', () => {
  const FREE = [2, 1];   // the stored team / driver
  let g = null, haas = -1;
  before(async () => {
    g = await createGame({ track: "monza" });
    haas = g.sandbox.Teams.LIST.findIndex((t) => t.id === "haas");
    assert.ok(haas >= 0 && haas !== FREE[0], "the career team differs from the stored one");
  });
  after(() => { if (g) g.close(); });

  const settle = async () => { for (let i = 0; i < 5; i++) { g.flushTimers(true); await new Promise((r) => setImmediate(r)); } };
  const seat = () => [g.G.teamIdx, g.G.driverIdx];
  const stored = () => [g.G.store.get("team", -1), g.G.store.get("driver", -1)];

  async function inCareer() {
    const { G } = g;
    G.quitToMenu(); await settle();
    G.store.set("team", FREE[0]); G.store.set("driver", FREE[1]);
    g.apex.career({ flavour: "driver", team: "haas", seat: 0, seed: 42 });
    await settle();
    assert.equal(G.flow, "career");
    assert.deepEqual(seat(), [haas, 0], "the career seats its own contract");
  }

  test("MAIN MENU from the career hub: the title GARAGE opens on the stored seat", async () => {
    await inCareer();
    g.G.$("cr-back").onclick(); await settle();
    assert.equal(g.G.flow, "gp");
    assert.deepEqual(seat(), FREE);
    g.G.$("mb-garage").onclick();
    assert.deepEqual(seat(), FREE);
    assert.deepEqual(stored(), FREE);
  });

  test("quitting a career session: the title GARAGE opens on the stored seat", async () => {
    await inCareer();
    g.G.quitToMenu(); await settle();
    assert.deepEqual(seat(), FREE);
    g.G.$("mb-garage").onclick();
    assert.deepEqual(seat(), FREE);
  });

  test("NEXT after a career race: the hub opened behind the quit keeps the contract's seat", async () => {
    await inCareer();
    g.G.quitToMenu(() => g.G.openCareer()); await settle();
    assert.equal(g.G.flow, "career");
    assert.deepEqual(seat(), [haas, 0]);
  });

  test("a pre-season test (free-play flow, career seat): a repaint mid-session keeps the car, the quit hands it back", async () => {
    await inCareer();
    const { G } = g;
    G.flow = "gp"; G.session = "tt";   // GameModes.enter(G, "tt"), as setup-trial-session.js seats it
    G.cmd.setState("race");
    G.refreshCareerButton();
    assert.deepEqual(seat(), [haas, 0], "mid-session");
    G.quitToMenu(); await settle();
    assert.deepEqual(seat(), FREE);
  });

  test("the Daily after a career: OPEN, and leaving the Daily, run in the stored seat", async () => {
    await inCareer();
    const { G } = g;
    G.$("cr-back").onclick(); await settle();
    assert.equal(G.daily.select().class, "standard");
    assert.equal(G.daily.select(undefined, "open").class, "open");
    assert.deepEqual(seat(), FREE, "the OPEN chip");
    G.daily.select(); G.daily.stop();
    assert.deepEqual(seat(), FREE, "after the Daily");
  });

  test("a free-play seat that was never stored survives a title repaint and a quit", async () => {
    const { G } = g;
    G.quitToMenu(); await settle();
    G.teamIdx = haas; G.driverIdx = 1;
    G.refreshCareerButton(); G.quitToMenu(); await settle();
    assert.deepEqual(seat(), [haas, 1], "only a career's seat is handed back");
  });
});

// #15768: the phone garage's 0.72 scale yields to a RESOLUTION pick of HIGH or MAX.
function garageRes({ stored = null, fallback = 'high', scale = 1, isMobile = true } = {}) {
  const live = { stored, scale };
  const ctx = vm.createContext({
    G: { store: { get: (k, d) => (k === 'resMode' && live.stored != null ? live.stored : d) } },
    UiScale: { defaultResMode: () => fallback },
    gfx: { isMobile, getRenderScale: () => live.scale, setRenderScale: v => { live.scale = v; } },
  });
  vm.runInContext(slice('const GARAGE_PHONE_SCALE', '// Panel coverage'), ctx, { filename: absSrc(REL) });
  return { live, pin: () => ctx.pinGarageRes(), end: () => ctx.endGarageRes() };
}

test('a phone garage draws at the race scale on HIGH and MAX, and keeps its saving on AUTO, MED and LOW (#15768)', () => {
  for (const [stored, race, garage] of [['high', 1, 1], ['max', 1, 1], ['auto', 0.75, 0.72], ['med', 0.75, 0.72], ['low', 0.5, 0.5]]) {
    const r = garageRes({ stored, scale: race });
    r.pin(); r.pin();
    assert.equal(r.live.scale, garage, stored + ' in the garage');
    r.end();
    assert.equal(r.live.scale, race, stored + ' back on track');
  }
});

test('with no RESOLUTION stored the phone garage follows the device default (#15768)', () => {
  for (const [fallback, garage] of [['high', 1], ['auto', 0.72]]) {
    const r = garageRes({ fallback });
    r.pin();
    assert.equal(r.live.scale, garage, fallback);
    r.end();
    assert.equal(r.live.scale, 1, fallback + ' restored');
  }
});

test('a RESOLUTION pick made while the garage is up is what the race gets (#15768)', () => {
  // js/ui/scale.js applyResMode sets the picked scale itself; the garage must not put the old one back.
  for (const [from, race, to, picked, garage] of [['auto', 0.75, 'high', 1, 1], ['high', 1, 'med', 0.75, 0.72], ['auto', 0.75, 'low', 0.5, 0.5],
    ['med', 0.75, 'auto', 0.75, 0.72]]) {
    for (const frame of [true, false]) {
      const r = garageRes({ stored: from, scale: race });
      r.pin();
      r.live.stored = to;
      if (to !== 'auto') r.live.scale = picked;   // AUTO only lowers a scale above its 0.75 ceiling: 0.72 stays
      if (frame) { r.pin(); assert.equal(r.live.scale, garage, `${from} -> ${to} in the garage`); }
      r.end();
      assert.equal(r.live.scale, picked, `${from} -> ${to} on track, garage frame between: ${frame}`);
    }
  }
});

// #15651 F1: offline, the car-studio import fails and the CAR MODEL row stayed disabled until a reload.
// The loader block runs here with import() replaced, so a load can be made to fail.
test("a failed model-picker import is retried when the browser comes back online", async () => {
  let online = false, installs = 0;
  const failed = new Set();
  const listeners = [];
  const bay = { hidden: false, ownerDocument: { baseURI: "http://apex.test/" } };
  const ctx = vm.createContext({
    $: (id) => (id === "carsetup" ? bay : null), G: { els: { select: null } }, deps: {}, document: bay.ownerDocument,
    URL, Promise, pickCar: null, previewKey: null, garageSeat: null, getTeamParts: null,
    Log: { warn() {} }, CockpitClass: { bind() {} },
    ScriptLoader: { create: () => ({ load: async () => 1 }) },
    MutationObserver: class { observe() {} disconnect() {} },
    addEventListener: (type, fn) => listeners.push({ type, fn }),
    navigator: { get onLine() { return online; } },
    fetch: async () => { if (!online) throw new TypeError("Failed to fetch"); return { ok: true }; },
    // An engine that keeps a failed import in its module map: the same URL never succeeds again.
    load: async (url) => {
      if (!online || failed.has(url)) { failed.add(url); throw new TypeError("Failed to fetch dynamically imported module"); }
      return { installFrom: () => { installs++; return () => null; }, raceModel: null, handling: null };
    },
  });
  const tick = () => new Promise((r) => setImmediate(r));
  const block = slice('const modelBay = $("carsetup");', "// SEQUENCE LIGHTING and CINEMA BARS");
  vm.runInContext(block.replaceAll("import(new URL(", "load(new URL("), ctx, { filename: absSrc(REL) });
  await tick();
  assert.equal(installs, 0);
  assert.equal(failed.size, 0, "offline never poisons the module map");
  assert.deepEqual(listeners.map((l) => l.type), ["online"]);
  online = true;
  listeners[0].fn();
  await tick();
  assert.equal(installs, 1, "the picker installs on the retry");
});

test('a gfx.aspect that is not a positive number never reaches the garage framing (#16221)', () => {
  const ctx = vm.createContext({ gfx: { aspect: 1.6 }, setupPreviewAz: 0, setupPreviewEl: 0, setupPreviewTgt: [0, 0, 0], SP_DIST_MIN: 4.6 });
  vm.runInContext(slice('// THE HOME FRAMING RIG', "/** PHOTO STUDIO's open space"), ctx, { filename: absSrc(REL) });
  assert.equal(ctx.homeRig(36, 11).aspect, 1.6, 'a real aspect passes through');
  for (const bad of [0, NaN, Infinity, -1, undefined]) {
    ctx.gfx.aspect = bad;
    assert.equal(ctx.homeRig(36, 11).aspect, 16 / 9, 'aspect ' + bad);
  }
  const code = src.replace(/\/\/.*$/gm, '');
  assert.equal(code.match(/gfx\.aspect/g).length, 1, 'viewAspect() is the only reader: every framing line goes through it');
});
