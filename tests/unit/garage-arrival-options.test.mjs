// #10165: GARAGE ENTER & LEAVE settings agree with the tuner's selects, and validation ignores prototype keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { absSrc } from '../helpers/abs-src.mjs';
import { withM4 } from '../helpers/mat4-vm.mjs';
import { makeDom } from '../helpers/mini-dom.mjs';
import { loadDom } from '../helpers/dom-vm.mjs';

function load(saved = null) {
  const dom = makeDom(), doc = dom.document;
  const ctx = vm.createContext({ document: doc, GarageScene: { MOODS: { shipped: {} } } });
  withM4(ctx); loadDom(ctx);
  for (const f of ['js/garage/crew-draw.js', 'js/garage/arrival.js', 'js/garage/arrival-rows.js']) vm.runInContext(readFileSync(new URL('../../' + f, import.meta.url), 'utf8'), ctx, { filename: absSrc(f) });
  const A = vm.runInContext('GarageArrival', ctx), rows = doc.getElementById('ga-rows');
  const add = (parent, tag, id) => { const e = doc.createElement(tag); if (id) e.id = id; parent.appendChild(e); return e; };
  const row = (id, tag) => { const r = add(rows, 'div'); r.className = 'set-row'; return add(add(r, 'div'), tag, id); };
  row('ga-enabled', 'input').type = 'checkbox';
  const angle = row('ga-angle', 'select');
  for (const v of ['cut', 'left', 'right']) add(angle, 'option').value = v;
  row('ga-crew-in', 'select'); row('ga-fov', 'input'); add(row('ga-speed', 'select'), 'option').value = '1'; row('ga-crew-out', 'select');
  const foot = add(doc.getElementById('garrival-inner'), 'div');
  for (const id of ['ga-preview-in', 'ga-preview-out', 'ga-preview-pit-exit', 'ga-preview-home', 'ga-reset']) add(foot, 'button', id);
  const $ = (id) => doc.getElementById(id);
  let stored = saved;
  A.bindSettings($, { get: () => stored, set(_k, v) { stored = v; } });
  const options = (id) => $(id).children.map((o) => o.value);
  return { A, options, $, stored: () => stored };
}

test('every STYLES zoom is a FINAL SHOT ZOOM option (A1: a preset blanked the select)', () => {
  const { A, options } = load();
  const zooms = options('ga-zoom');
  const missing = Object.entries(A.STYLES).filter(([, s]) => zooms.indexOf(String(s.look.zoom)) < 0).map(([id, s]) => `${id}:${s.look.zoom}`);
  assert.deepEqual(missing, [], `not among ga-zoom options ${zooms.join(',')}`);
});

test('a saved hold between options snaps to a HOLD BEAT option (A5)', () => {
  const { A, options } = load();
  const holds = options('ga-hold');
  const off = [0.75, 0.2, 1.4, 2.6, 9, -1].map((h) => [h, A.settings({ hold: h }).hold]).filter(([, v]) => holds.indexOf(String(v)) < 0);
  assert.deepEqual(off, [], `snapped holds not among ga-hold options ${holds.join(',')}`);
  assert.equal(A.settings({ hold: 0.75 }).hold, 0.5, '0.75 snaps to the nearest option (a tie keeps the lower)');
  assert.equal(A.settings({}).hold, null, 'unset stays AUTO');
});

test('prototype keys fall back to the defaults (A2)', () => {
  const { A } = load();
  const s = A.settings({ result: 'toString', cam: 'constructor', shots: ['constructor', 'toString', '__proto__'] });
  assert.equal(s.result, A.DEFAULT.result);
  assert.deepEqual([...s.shots], [...A.DEFAULT.shots]);
  assert.deepEqual([...A.shotsFor({ angle: 'constructor' }, 'in')], [...A.shotsFor({ angle: 'cut' }, 'in')]);
});

test('each named select shows its saved off-grid value (#10206 m6)', () => {
  const saved = { speed: 1.3, carSpeed: 1.2, door: 2, endBeat: 1.5, swell: 0.75, slowmo: 0.3, zoom: 10 };
  const ids = { speed: 'ga-speed', carSpeed: 'ga-carspeed', door: 'ga-door', endBeat: 'ga-endbeat', swell: 'ga-swell', slowmo: 'ga-slowmo', zoom: 'ga-zoom' };
  const { options, $ } = load(saved);
  $('pm-garrival').onclick();
  for (const [key, id] of Object.entries(ids)) {
    const v = String(saved[key]);
    assert.ok(options(id).includes(v), `${id} has an option for its saved ${v}`);
    assert.equal($(id).value, v, `${id} shows ${v}`);
  }
  assert.equal($('ga-sway').children.filter((o) => o.dataset.offGrid).length, 0, 'an on-grid value adds no SAVED option');
  $('pm-garrival').onclick();
  assert.equal($('ga-zoom').children.filter((o) => o.dataset.offGrid).length, 1, 'a second refresh does not stack SAVED options');
  saved.zoom = 6; $('pm-garrival').onclick();
  assert.equal($('ga-zoom').children.filter((o) => o.dataset.offGrid).length, 0, 'back on a step: the SAVED option goes');
  assert.equal($('ga-zoom').value, '6');
});

test('a saved Blender crew pick survives read→save while GarageCrewChoreo is absent (#10170)', () => {
  const { A } = load();
  const once = A.settings({ enterCrew: 'blender-x', leaveCrew: 'blender-y', homeCrew: 'blender-z' });
  assert.deepEqual([once.enterCrew, once.leaveCrew, once.homeCrew], ['blender-x', 'blender-y', 'blender-z']);
  const twice = A.settings(once);
  assert.equal(twice.enterCrew, 'blender-x', 'read→save keeps the stored crew id');
  assert.equal(A.settings({ enterCrew: '__proto__', leaveCrew: 'bad id!' }).enterCrew, A.DEFAULT.enterCrew);
  assert.equal(A.settings({ leaveCrew: 'bad id!' }).leaveCrew, A.DEFAULT.leaveCrew);
});

test('applyStyle ignores prototype keys (#10170 re-review)', () => {
  const { A } = load();
  const base = A.settings({ angle: 'left' });
  for (const id of ['toString', 'constructor', '__proto__']) assert.deepEqual(A.applyStyle(base, id), base, id);
});

test('crew pickers hide when the moment does not read them; a hidden saved pick is kept (#16295 P1)', () => {
  const { $, stored } = load({ enterCrew: 'welcome' });
  const hidden = (id) => $(id).closest('.set-row').hidden;
  const pair = () => [hidden('ga-crew-in'), hidden('ga-crew-out')];
  assert.deepEqual(pair(), [true, false], 'race start reads LEAVE CREW');
  $('ga-preview-in').onclick();
  assert.deepEqual(pair(), [false, true], 'pit entry reads ENTER CREW');
  $('ga-preview-pit-exit').onclick();
  assert.deepEqual(pair(), [true, false], 'pit exit reads LEAVE CREW');
  $('ga-fov').value = '60'; $('ga-fov').onchange();
  assert.equal(stored().profiles.pitOut.enterCrew, 'welcome', 'editing FIELD OF VIEW keeps the hidden ENTER CREW pick');
  $('ga-preview-home').onclick();
  assert.deepEqual(pair(), [true, true], 'race end reads only AFTER-RACE CREW');
  assert.equal($('ga-crew-home').closest('.set-row').hidden, false, 'AFTER-RACE CREW stays');
});
