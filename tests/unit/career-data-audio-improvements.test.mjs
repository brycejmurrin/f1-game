import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { absSrc } from "../helpers/abs-src.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
const root = path.resolve(new URL('../..', import.meta.url).pathname);
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const copy = (v) => JSON.parse(JSON.stringify(v));
function careerHarness() {
  const disk = new Map(), revisions = new Map();
  const store = { get: (k, d) => disk.has(k) ? copy(disk.get(k)) : d, set(k, v) { disk.set(k, copy(v)); revisions.set(k, (revisions.get(k) || 0) + 1); return true; }, keyRevision: (k) => revisions.get(k) || 0 };
  store.write = (k, v) => ({ ok: store.set(k, v), durable: true });
  const ctx = vm.createContext({ console, Log: { info() {}, warn() {}, debug() {} }, GameStore: { store, CAREER_V: 2, seasonDriverId: (t, i) => t + ':' + i, migrateCareer: (c) => c }, Tracks: { LIST: [{ id: 'a' }], SEASON: [{ id: 'a' }] } });
  ctx.window = ctx;
  for (const f of ['js/core/mat4.js', 'js/core/hash32.js', 'js/physics/consts.js', 'js/data/teams.js', 'js/physics/tyre-model.js', 'js/physics/ai-strategy.js', 'js/physics/ai-start.js', 'js/physics/ai-band.js', 'js/physics/ai-drive.js', 'js/physics/ai-pace.js']) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  seedSaveMigrate(ctx);
  for (const f of ['js/data/driver-ratings.js', 'js/car/parts.js', 'js/career/team-identity.js', 'js/career/regulations.js', 'js/career/career-market.js', 'js/career/career.js']) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  vm.runInContext('Teams.LIST.push(Teams.sanitizeCustom(Teams.DEFAULT_CUSTOM))', ctx);
  return { C: vm.runInContext('Career', ctx), ctx, store, disk, Teams: vm.runInContext('Teams', ctx) };
}
test('two MY TEAM identities persist independently and never overwrite GP appearance', () => {
  const { C, store } = careerHarness();
  const team = (name) => ({ id: 'custom', name, short: name.slice(0, 3), color: [1, 0, 0], color2: [0, 0, 1], drivers: [{ name: 'You', code: 'YOU', num: 44 }] });
  store.set('customTeam', team('GP')); C.start({ flavour: 'myteam', slot: 0, seed: 7 }); C.engage(true);
  assert.equal(C.data().team, 'custom');
  assert.equal(C.setIdentityValue('customTeam', team('ALPHA')), true);
  C.start({ flavour: 'myteam', slot: 1, seed: 9 }); C.engage(true); C.setIdentityValue('customTeam', team('BETA'));
  C.useSlot('myteam', 0); assert.equal(C.identityValue('customTeam', null).name, 'ALPHA');
  store.set('customTeam', team('FOREIGN GP')); assert.equal(C.identityValue('customTeam', null).name, 'ALPHA');
  C.useSlot('myteam', 1); assert.equal(C.identityValue('customTeam', null).name, 'BETA');
  C.load(); C.engage(true); assert.equal(C.identityValue('customTeam', null).name, 'BETA');
  C.engage(false); assert.equal(C.identityValue('customTeam', store.get('customTeam')).name, 'FOREIGN GP');
  assert.equal(C.setIdentityValue('customLogo', 'javascript:bad'), false);
});
test('contract comparison is pure and final signing agrees on seat, deal, works parts and cap', () => {
  const { C, ctx } = careerHarness(); C.start({ teamId: 'haas', seed: 7 }); C.engage(true);
  const c = C.data(); c.offers = [{ teamId: 'mclaren', years: 2, salary: 125, goal: { type: 'beatMate', value: 0 } }]; c.owned.push('extra_research');
  const before = JSON.stringify(c), preview = C.offerPreview(0);
  assert.equal(JSON.stringify(c), before, 'preview/cancel changes no career data');
  assert.ok(preview.lostResearch.includes('extra_research'));
  assert.deepEqual(copy(preview.fitted), copy(vm.runInContext("Parts.getFactorySetup(Teams.LIST.find(t=>t.id==='mclaren'))", ctx)), 'preview matches actual unrestricted works build');
  const deal = C.acceptOffer(0, preview); assert.deepEqual(copy(deal), copy(preview.deal));
  assert.equal(C.data().seat, preview.seat); assert.deepEqual(copy(C.data().fitted), copy(preview.fitted));
  assert.equal(C.budget(), preview.cap);
  const mate = C.driverOverride('mclaren', preview.seat === 0 ? 1 : 0);
  assert.equal(mate && mate.code || preview.teammate.code, preview.teammate.code);
});
test('a reviewed contract cannot sign after an offer or career-state change', () => {
  const { C } = careerHarness(); C.start({ teamId: 'haas', seed: 4 }); C.engage(true);
  C.data().offers = [{ teamId: 'haas', years: 1, salary: 80, goal: { type: 'champPos', value: 20 } }];
  const preview = C.offerPreview(0); C.data().offers[0].salary = 81;
  const before = JSON.stringify(C.data()); assert.equal(C.acceptOffer(0, preview), null); assert.equal(JSON.stringify(C.data()), before);
});
// The race's own formula, called rather than repeated: AiPace.base with every car at the grid-mean skill.
function racePace(ctx, dev) {
  const pace = vm.runInContext('(tier, mult) => AiPace.base(Teams.TIER_V[tier] * mult, 0.968, 1, Teams.TIER_V[tier], 1)', ctx);
  const per = vm.runInContext('Career.TDEV_TO_PACE', ctx);
  return t => pace(t.tier, 1 + (dev[t.id] || 0) * per);
}
test('winter report ranks a developed tier-3 team behind an undeveloped tier-2 one, as the race runs them (#15549)', () => {
  const { C, ctx, Teams } = careerHarness();
  C.start({ teamId: 'haas', seed: 71 }); C.engage(true);
  C.data().results = [{ r: 0, p: 1, pts: 25, craft: 1 }]; C.data().season.round = 1;
  const real = Teams.LIST.filter(Teams.isReal);
  const slow = real.find(t => t.tier === 3), fast = real.find(t => t.tier === 2);
  C.data().tdev = { [slow.id]: 2 };
  const pace = racePace(ctx, C.data().tdev);
  assert.ok(Math.abs(pace(slow) - 0.9316) < 5e-5 && Math.abs(pace(fast) - 0.9357) < 5e-5, `${pace(slow)} ${pace(fast)}`);
  // The report keeps the three biggest moves, so read the order through the slow team's own rank.
  const faster = real.filter(t => pace(t) > pace(slow) || (pace(t) === pace(slow) && t.id.localeCompare(slow.id) < 0));
  assert.ok(faster.includes(fast));
  const slice = vm.runInContext('Array.prototype', ctx).slice, reports = [];
  vm.runInContext('Array.prototype', ctx).slice = function (...a) {
    if (this.length && this[0] && this[0].rankBefore) reports.push([...this]);
    return slice.apply(this, a);
  };
  C.rollover();
  const rows = reports[0];
  assert.equal(rows.length, real.length, 'the whole order was captured');
  const rank = t => rows.find(r => r.id === t.id).rankBefore;
  assert.equal(rank(slow), faster.length + 1);
  assert.ok(rank(fast) < rank(slow), 'the tier-2 team is announced ahead');
});
test('winter report reuses expected order and ranks before and after development in both career modes', () => {
  for (const flavour of ['driver', 'myteam']) {
    const { C, ctx, Teams } = careerHarness();
    C.start({ flavour, teamId: flavour === 'driver' ? 'haas' : 'custom', seed: 71 }); C.engage(true);
    C.data().results = [{ r: 0, p: 1, pts: 25, craft: 1 }]; C.data().season.round = 1;
    const before = copy(C.data().tdev);
    let sorts = 0;
    const sort = vm.runInContext('Array.prototype.sort', ctx);
    const field = new Set(Teams.LIST.filter(t => Teams.isReal(t) || t.id === C.data().team));
    vm.runInContext('Array.prototype', ctx).sort = function (cmp) {
      sort.call(this, cmp);
      if (this.length === field.size && this.every(t => field.has(t))) sorts++;
      return this;
    };
    C.rollover();
    assert.ok(sorts <= 3, flavour + ' sorted the full field ' + sorts + ' times');
    const ranking = dev => {
      const pace = racePace(ctx, dev);
      return [...field].sort((a, b) => pace(b) - pace(a) || a.id.localeCompare(b.id)).map(t => t.id);
    };
    const orders = [ranking(before), ranking(C.data().tdev)];
    const rows = C.data().winterReport.teams;
    assert.equal(rows.length, 3);
    for (const row of rows) {
      assert.equal(orders[0][row.rankBefore - 1], row.id);
      assert.equal(orders[1][row.rankAfter - 1], row.id);
    }
  }
});
test('winter report records actual applied driver/team deltas and reload never reapplies them', () => {
  const { C } = careerHarness(); C.start({ teamId: 'haas', seed: 71 }); C.engage(true);
  C.data().results = [{ r: 0, p: 1, pts: 25, craft: 1 }]; C.data().season.round = 1;
  const beforeDev = copy(C.data().dev); C.rollover();
  const report = copy(C.data().winterReport), developed = copy(C.data().dev);
  assert.equal(report.year, 2026); assert.equal(report.drivers.filter((d) => d.player).length, 1);
  const mine = report.drivers.find((d) => d.player); assert.equal(mine.axes.craft.after - mine.axes.craft.before, mine.axes.craft.delta);
  assert.equal(mine.axes.craft.delta, 3, 'clean season craft applies the bounded +3 rating development');
  assert.notDeepEqual(developed, beforeDev);
  C.load(); assert.deepEqual(copy(C.data().winterReport), report); assert.deepEqual(copy(C.data().dev), developed);
});
test('stale primary slot revision prevents signing or repainting before any career mutation', () => {
  const { C, store } = careerHarness(); C.start({ teamId: 'haas', seed: 7 }); C.engage(true);
  C.data().offers = [{ teamId: 'mclaren', years: 1, salary: 99, goal: { type: 'beatMate', value: 0 } }]; const p = C.offerPreview(0);
  store.set('career.driver.0', { anotherTab: true }); const before = JSON.stringify(C.data());
  assert.equal(C.acceptOffer(0, p), null); assert.equal(JSON.stringify(C.data()), before);
});
test('legacy team identity is adopted once, independently per slot', () => {
  const { C, store } = careerHarness(); C.start({ flavour: 'myteam', seed: 3 });
  const old = copy(C.data()); delete old.myTeamIdentity; store.set('career.myteam.0', old);
  // A reload is the boot step: it persists the adoption (#7338 C), so the GP edit below cannot leak in.
  store.set('customTeam', { id: 'custom', name: 'LEGACY', drivers: [{ name: 'You', code: 'YOU', num: 1 }] }); C.persistMigrations(); C.engage(true);
  assert.equal(C.identityValue('customTeam', null).name, 'LEGACY');
  store.set('customTeam', { id: 'custom', name: 'GP CHANGED', drivers: [{ name: 'You', code: 'YOU', num: 1 }] }); C.persistMigrations(); C.engage(true);
  assert.equal(C.identityValue('customTeam', null).name, 'LEGACY');
});
test('contract preview preserves authored works research across era bans without changing the live legality predicate', () => {
  const { C, ctx } = careerHarness(); C.start({ teamId: 'haas', seed: 4 }); C.engage(true);
  const c = C.data(); c.year = 2030; C.applyRegs(); c.offers = [{ teamId: 'mclaren', years: 1, salary: 80, goal: { type: 'beatMate', value: 0 } }];
  const legal = vm.runInContext('Parts.legality()', ctx), key = vm.runInContext('Parts.legalityKey()', ctx);
  const p = C.offerPreview(0); assert.equal(vm.runInContext('Parts.legality()', ctx), legal); assert.equal(vm.runInContext('Parts.legalityKey()', ctx), key);
  ctx.preview = p; const rawEngine = vm.runInContext('Parts.FACTORY_PRESETS.mclaren.engine', ctx); assert.equal(p.fitted.engine, rawEngine, 'banned works engine is retained as researched ownership');
  C.acceptOffer(0, p); ctx.fitted = C.data().fitted; assert.deepEqual(copy(p.resolvedFitted), copy(vm.runInContext("Parts.resolveSetup(fitted, Teams.LIST.find(t=>t.id==='mclaren')).setup", ctx))); assert.equal(C.data().fitted.engine, rawEngine); assert.equal(vm.runInContext('Parts.legality()', ctx), legal);
});// #5657 row 1: CLEAR LOGO stored null and identityValue read a held null as absent, so the
// GP logo (the fallback loadCustomLogo passes) came back at the next sync or reload.
const LOGO = 'data:image/png;base64,AAAA';
test('MY TEAM CLEAR LOGO survives a save and reload with a GP logo present (#5657)', () => {
  const { C, store } = careerHarness();
  store.set('customLogo', LOGO); C.start({ flavour: 'myteam', slot: 0, seed: 7 }); C.engage(true);
  assert.equal(C.identityValue('customLogo', store.get('customLogo', null)), LOGO, 'capture() copies the GP logo at the start');
  assert.equal(C.setIdentityValue('customLogo', null), true);
  assert.equal(C.identityValue('customLogo', store.get('customLogo', null)), null, 'cleared, not the GP logo');
  C.load(); C.engage(true);
  assert.equal(C.identityValue('customLogo', store.get('customLogo', null)), null, 'still cleared after the reload');
  assert.equal(store.get('customLogo', null), LOGO, 'the GP logo itself is untouched');
  C.engage(false);
  assert.equal(C.identityValue('customLogo', store.get('customLogo', null)), LOGO, 'outside the career the GP logo applies');
});
test('old saves read the same identity: a held null logo stays none, a save without identity adopts once (#5657)', () => {
  const { C, store } = careerHarness(); C.start({ flavour: 'myteam', slot: 0, seed: 3 });
  // Fixture: the stored shape is unchanged by this fix — a pre-#5657 save that captured no logo.
  const held = Object.assign(copy(C.data()), { myTeamIdentity: { customTeam: null, customLogo: null, 'livery.custom.custom': null, 'livery.custom': null } });
  store.set('career.myteam.0', held); store.set('customLogo', LOGO); C.load(); C.engage(true);
  assert.equal(C.identityValue('customLogo', store.get('customLogo', null)), null, 'a held null is this career\'s "no logo", never the GP one');
  assert.equal(C.identityValue('customTeam', 'GP TEAM'), 'GP TEAM', 'keys with no empty value still fall back on null');
  const legacy = copy(held); delete legacy.myTeamIdentity; store.set('career.myteam.0', legacy); C.load(); C.engage(true);
  assert.equal(C.identityValue('customLogo', null), LOGO, 'a save that never held an identity adopts the GP logo once');
});

// #14942: a new MY TEAM career freezes a concrete identity, slot cards never
// borrow another slot's live LIST name, and EDIT MY TEAM reads/writes career.driver.
test('#14942 a new MY TEAM career stores a concrete identity that a later GP edit cannot mutate', () => {
  const { C, store, Teams } = careerHarness();
  C.start({ flavour: 'myteam', slot: 0, seed: 11, name: 'Ada Lovelace', code: 'ADA', num: 44 });
  const captured = C.data().myTeamIdentity && C.data().myTeamIdentity.customTeam;
  assert.ok(captured && captured.name, 'start stores a concrete customTeam, not null');
  assert.equal(captured.name, Teams.DEFAULT_CUSTOM.name);
  C.engage(true);
  store.set('customTeam', { id: 'custom', name: 'GP RENAMED', short: 'GPR', color: [1, 0, 0], color2: [0, 0, 1],
    drivers: [{ name: 'You', code: 'YOU', num: 1 }] });
  assert.equal(C.identityValue('customTeam', store.get('customTeam')).name, captured.name,
    'a later global team edit does not rename the career');
});
test('#14942 a null-identity MY TEAM slot card never shows another slot\'s live team name', () => {
  const { C, store, Teams } = careerHarness();
  C.start({ flavour: 'myteam', slot: 0, seed: 12 });
  const held = Object.assign(copy(C.data()), {
    myTeamIdentity: { customTeam: null, customLogo: null, 'livery.custom.custom': null, 'livery.custom': null },
  });
  store.set('career.myteam.0', held);
  C.load();
  C.start({ flavour: 'myteam', slot: 1, seed: 13 });
  C.engage(true);
  C.setIdentityValue('customTeam', { id: 'custom', name: 'SLOT TWO', short: 'TWO', color: [0, 1, 0], color2: [0, 0, 1],
    drivers: [{ name: 'You', code: 'YOU', num: 7 }] });
  const live = Teams.LIST.find((t) => t.id === 'custom');
  live.name = 'SLOT TWO';
  const cards = C.slots('myteam');
  const slot0 = cards.find((s) => s.i === 0);
  const slot1 = cards.find((s) => s.i === 1);
  assert.equal(slot1.teamName, 'SLOT TWO');
  assert.notEqual(slot0.teamName, 'SLOT TWO', 'null-identity card does not borrow the live LIST name');
  assert.equal(slot0.teamName, Teams.DEFAULT_CUSTOM.name);
});
test('#14942 EDIT MY TEAM in a career shows career.driver and a save reaches driverOverride', () => {
  const { C, store, ctx } = careerHarness();
  store.set('customTeam', { id: 'custom', name: 'My Team', short: 'YOU', color: [0.13, 0.79, 0.85], color2: [0.96, 0.86, 0],
    drivers: [{ name: 'Your Name', code: 'YOU', num: 99 }] });
  C.start({ flavour: 'myteam', slot: 0, seed: 14, name: 'Ada Lovelace', code: 'ADA', num: 44 });
  C.engage(true);
  assert.equal(C.data().driver.num, 44);
  assert.equal(C.driverOverride('custom', 0).num, 44);

  const dom = makeDom({ tagFor: (id) => (/^cz-(name|short|color|color2|driver|code|num)$/.test(id) ? 'input' : 'div') });
  ctx.document = dom.document;
  ctx.CustomTeam = undefined;
  vm.runInContext(read('js/career/custom-team.js').replace(/^const\b/gm, 'var'), ctx, { filename: absSrc('js/career/custom-team.js') });
  const $ = (id) => dom.byId(id);
  const els = { customize: { hidden: true } };
  const ct = vm.runInContext('CustomTeam', ctx).create({
    $, store, Teams: vm.runInContext('Teams', ctx), DEFAULT_CUSTOM: vm.runInContext('Teams.DEFAULT_CUSTOM', ctx),
    hexToRgb: () => [1, 0, 0], rgbToHex: () => '#ff0000',
    invalidateDecalTextures() {}, invalidateCustomMeshCaches() {}, spMeshBust() {},
    getLivDraftOverride: () => null, setLivDraftOverride() {}, getSoundOn: () => false,
    GameAudio: { uiTick() {}, uiSelect() {} },
    getEls: () => els, getTeamIdx: () => 0, setTeamIdx() {}, getDriverIdx: () => 0,
    setDriverIdx() {}, buildSelect() {}, buildSetup() {}, isCarsetupVisible: () => false,
  });
  ct.init();
  ct.openCustomize();
  assert.equal($('cz-driver').value, 'Ada Lovelace');
  assert.equal($('cz-code').value, 'ADA');
  assert.equal(String($('cz-num').value), '44');
  $('cz-driver').value = 'Grace Hopper';
  $('cz-code').value = 'GRA';
  $('cz-num').value = '7';
  $('cz-save').onclick();
  assert.equal(C.driverOverride('custom', 0).name, 'Grace Hopper');
  assert.equal(C.driverOverride('custom', 0).code, 'GRA');
  assert.equal(C.driverOverride('custom', 0).num, 7);
});
test('#14942 a refused second EDIT MY TEAM write cannot split identity from career.driver', () => {
  const { C, store, ctx } = careerHarness();
  store.set('customTeam', { id: 'custom', name: 'My Team', short: 'YOU', color: [0.13, 0.79, 0.85], color2: [0.96, 0.86, 0],
    drivers: [{ name: 'Your Name', code: 'YOU', num: 99 }] });
  C.start({ flavour: 'myteam', slot: 0, seed: 15, name: 'Ada Lovelace', code: 'ADA', num: 44 });
  C.engage(true);

  const dom = makeDom({ tagFor: (id) => (/^cz-(name|short|color|color2|driver|code|num)$/.test(id) ? 'input' : 'div') });
  ctx.document = dom.document;
  ctx.CustomTeam = undefined;
  vm.runInContext(read('js/career/custom-team.js').replace(/^const\b/gm, 'var'), ctx, { filename: absSrc('js/career/custom-team.js') });
  const $ = (id) => dom.byId(id);
  const els = { customize: { hidden: true } };
  const ct = vm.runInContext('CustomTeam', ctx).create({
    $, store, Teams: vm.runInContext('Teams', ctx), DEFAULT_CUSTOM: vm.runInContext('Teams.DEFAULT_CUSTOM', ctx),
    hexToRgb: () => [1, 0, 0], rgbToHex: () => '#ff0000',
    invalidateDecalTextures() {}, invalidateCustomMeshCaches() {}, spMeshBust() {},
    getLivDraftOverride: () => null, setLivDraftOverride() {}, getSoundOn: () => false,
    GameAudio: { uiTick() {}, uiSelect() {} },
    getEls: () => els, getTeamIdx: () => 0, setTeamIdx() {}, getDriverIdx: () => 0,
    setDriverIdx() {}, buildSelect() {}, buildSetup() {}, isCarsetupVisible: () => false,
  });
  ct.init();
  ct.openCustomize();
  $('cz-name').value = 'REFUSED TEAM';
  $('cz-driver').value = 'Grace Hopper';
  $('cz-code').value = 'GRA';
  $('cz-num').value = '7';
  let durableWrites = 0;
  store.write = (k, v, o) => {
    if (o && o.requireDurable) {
      durableWrites += 1;
      if (durableWrites >= 2) return { ok: false, durable: false, reason: 'QuotaExceededError' };
    }
    return { ok: store.set(k, v), durable: true };
  };
  $('cz-save').onclick();
  const saved = C.identityValue('customTeam', null);
  assert.equal(saved.drivers[0].name, C.data().driver.name);
  assert.equal(saved.drivers[0].code, C.data().driver.code);
  assert.equal(saved.drivers[0].num, C.data().driver.num);
  assert.equal(C.driverOverride('custom', 0).num, C.data().driver.num);
  assert.equal(durableWrites, 1);
  assert.equal(C.data().driver.num, 7);
});
