// #10165: GARAGE ENTER & LEAVE settings agree with the tuner's selects, and validation ignores prototype keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { absSrc } from '../helpers/abs-src.mjs';
import { withM4 } from '../helpers/mat4-vm.mjs';
import { makeDom } from '../helpers/mini-dom.mjs';
import { loadDom } from '../helpers/dom-vm.mjs';

function load() {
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
  row('ga-crew-in', 'select'); row('ga-fov', 'input'); row('ga-crew-out', 'select');
  const foot = add(doc.getElementById('garrival-inner'), 'div');
  for (const id of ['ga-preview-in', 'ga-preview-out', 'ga-reset']) add(foot, 'button', id);
  const $ = (id) => doc.getElementById(id);
  A.bindSettings($, { get: () => null, set() {} });
  const options = (id) => $(id).children.map((o) => o.value);
  return { A, options };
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
