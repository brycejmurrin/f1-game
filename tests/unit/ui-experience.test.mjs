import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { makeDom } from '../helpers/mini-dom.mjs';
import { absSrc } from '../helpers/abs-src.mjs';
import { screensStub } from '../helpers/screens-stub.mjs';
import { loadDom } from '../helpers/dom-vm.mjs';
import { gameSource } from '../helpers/game-source.mjs';
const code = fs.readFileSync(new URL('../../js/ui/experience.js', import.meta.url), 'utf8');
const ctx = vm.createContext({}); loadDom(ctx); vm.runInContext(code + ';globalThis.api=UiExperience;', ctx);
// The Home doors over a mini DOM: UiExperience evaluated with the real mastery store and a stub coach.
function bootDoors() {
  const dom = makeDom({ tagFor: id => id === 'practice-goal' ? 'select' : 'div' });
  const coach = { goal: 'lap', paint() {}, practiceGoal: () => coach.goal, setPracticeGoal(id) { coach.goal = id; return true; } };
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} },
    HomeWorld: { create: () => ({ end() {}, active: () => false, state: () => ({}) }) },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: { scene: () => ({ mode: 'garage', motion: 'still' }), homeCamera: () => 'auto', onSceneChange() {} },
    addEventListener() {} };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local);
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local);
  return { dom, coach, local };
}
test('Home solo practice stays in sync with the coach and does not offer goals requiring rivals', () => {
  const { dom, coach, local } = bootDoors();
  let opens = 0;
  const G = { $: dom.byId, state: 'menu', setupPreviewOn: false };
  local.api.create(G, { coach, trackReady: () => true, openPractice: () => opens++ });
  const goal = dom.byId('practice-goal'), button = dom.byId('mb-practice');
  const offered = Array.from(goal.children, option => option.value);
  assert.ok(offered.includes('lap') && offered.includes('launch'));
  for (const id of ['start', 'slipstream', 'overtake', 'defend', 'backmarkers', 'groove']) assert.ok(!offered.includes(id), id);
  button.onclick(); assert.equal(goal.value, 'lap'); assert.equal(opens, 1);
  assert.equal(local.api.isPracticePick(), true);
  Object.assign(G, { timeTrial: true, player: { lap: 1 }, track: { def: { name: 'Monza' } } });
  assert.match(local.api.raceBrief(G).detail, /^PRACTICE · LAP 1 · VALID LAPS SAVED$/);
  goal.value = 'corner'; goal.onchange(); assert.equal(coach.goal, 'corner');
  coach.setPracticeGoal('sector'); button.onclick(); assert.equal(goal.value, 'sector');
  coach.setPracticeGoal('overtake'); button.onclick(); assert.equal(goal.value, 'free'); assert.equal(coach.goal, 'free');
  assert.equal(dom.byId('practice-brief').hidden, false);
  local.api.leavePracticePick();
  assert.equal(local.api.isPracticePick(), false);
  assert.equal(dom.byId('practice-brief').hidden, true, 'Daily or another door must drop the Practice Session plate');
  // #15541: the results sheet's PRACTICE THIS opens the same door without the title button.
  const before = opens; coach.setPracticeGoal('corner'); local.api.openPractice();
  assert.equal(opens, before + 1); assert.equal(goal.value, 'corner'); assert.equal(coach.goal, 'corner');
  assert.equal(local.api.isPracticePick(), true); assert.equal(dom.byId('practice-brief').hidden, false);
});
test('RACE A FRIEND, WEEKLY CUP and EVENING RUN drop the practice choice, as the other title doors do (#16381 w1, #16658)', () => {
  const { dom, coach, local } = bootDoors();
  local.api.create({ $: dom.byId, state: 'menu', setupPreviewOn: false }, { coach, trackReady: () => true, openPractice() {} });
  for (const id of ['mb-weekly', 'mb-evening', 'mb-tt', 'mb-race', 'mb-vs', 'mb-daily', 'mb-season', 'mb-career', 'mb-continue']) {
    dom.byId('mb-practice').onclick();
    assert.equal(local.api.isPracticePick(), true, 'precondition: a practice was chosen');
    dom.dispatch(dom.byId(id), { type: 'click', bubbles: true });
    assert.equal(local.api.isPracticePick(), false, id + ' must not open as PRACTICE');
    assert.equal(dom.byId('practice-brief').hidden, true, id + ' takes the practice brief down');
  }
});
test('pause context reads live classification and distinguishes online practice', () => {
  const p = {lap: 2}, G = { player:p, ranked:[{},p], track:{def:{name:'Monza'}}, session:'race', lapsTarget:12, practice:true, netPlay:{active:()=>true} };
  const b = ctx.api.raceBrief(G);
  assert.equal(b.title, 'Monza'); assert.match(b.detail,/P2/); assert.match(b.detail,/LAP 2 \/ 12/); assert.match(b.detail,/PRACTICE/); assert.match(b.detail,/RACE CONTINUES/);
  G.timeTrial = true; G.session = 'tt'; G.netPlay.active=()=>false;
  assert.doesNotMatch(ctx.api.raceBrief(G).detail,/P2|\/ 12|ONLINE/);
  assert.equal(ctx.api.raceBrief(G).detail, 'TIME TRIAL · LAP 2 · VALID LAPS SAVED');
  G.coach = { practiceActive: () => true };
  assert.equal(ctx.api.raceBrief(G).detail, 'TIME TRIAL · LAP 2 · PRACTICE ACTIVE · UNSCORED');
  for (const category of ['standard', 'open']) {
    G.daily = { current: () => ({ class: category }) };
    assert.equal(ctx.api.raceBrief(G).detail, 'DAILY ' + category.toUpperCase() + ' · LAP 2 / 12 · VALID LAPS SAVED');
  }
  for (const [variant, label] of [['weekly', 'WEEKLY CUP'], ['evening', 'EVENING RUN']]) {
    G.daily = { current: () => ({ class: 'standard', [variant]: true }) };
    assert.equal(ctx.api.raceBrief(G).detail, label + ' · LAP 2 / 12 · VALID LAPS SAVED');
  }
  // No race: the line under (or, on a short landscape phone, in place of) the PAUSED heading must not repeat it.
  const idle = ctx.api.raceBrief({ player: null, track: null });
  assert.equal(idle.title, 'NO RACE'); assert.doesNotMatch(idle.title + ' ' + idle.detail, /PAUSED/i);
});
test('pause context carries the career brief line from CareerExperience', () => {
  const local = vm.createContext({ CareerExperience: { objectiveStatus: (G) => G.session === 'race' ? 'OBJECTIVE · TARGET P6 · NOW P8' : '' } });
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local);
  const p = {lap: 2}, G = { player:p, ranked:[p], track:{def:{name:'Monza'}}, session:'race', lapsTarget:12 };
  assert.equal(local.api.raceBrief(G).objective, 'OBJECTIVE · TARGET P6 · NOW P8');
  assert.equal(ctx.api.raceBrief(G).objective, '', 'no CareerExperience, no line');
});
test('task doors retain canonical close and settings destinations', () => {
  const html=fs.readFileSync(new URL('../../index.html',import.meta.url),'utf8');
  for(const id of ['mb-watch','mb-practice','mb-photo','menu-explore','pm-strategy','pm-review','pm-photo','pm-checkpoint-save']) assert.match(html,new RegExp('id="'+id+'"'));
  // The shell ships TitleMenu.organize()'s groups (design pass 2c, #4240).
  assert.match(html,/id="menu-primary"[\s\S]*id="mb-practice"[\s\S]*id="menu-garage"[\s\S]*id="mb-garage"[\s\S]*id="menu-explore"[\s\S]*id="mb-watch"[\s\S]*id="menu-create"[\s\S]*id="mb-photo"/);
  assert.doesNotMatch(html,/id="menu-secondary"[\s\S]*id="mb-photo"/);
  assert.doesNotMatch(html,/id="menu-secondary"[\s\S]*id="mb-garage"/);
  assert.match(html,/id="mb-photo"[\s\S]*CAPTURE/);
  assert.match(code,/function setDoorLabel/);
  assert.match(code,/sub && sub\.parentNode/,
    "setDoorLabel must tolerate game-vm's detached querySelector stub");
  assert.doesNotMatch(code,/photoButton\.textContent\s*=/);
  assert.match(html,/id="photo-studio"[^>]*\bhidden>/);
  assert.match(code,/openSettingsPage\("strategy", "pm-pit-panel"\)/);
  assert.match(code,/openSettingsPage\("review", "pm-session-review"\)/);
});

test('Home varies real environments and shots per visit, preserving the shot through redraws', () => {
  let saved=0; const writes=[];
  const store={get:()=>saved,set:(_key,v)=>{saved=v;writes.push(v);}};
  const picker=ctx.api.homeVariation(store);
  assert.deepEqual(JSON.parse(JSON.stringify(picker.enter('auto','auto'))),{mode:'garage',shot:'hero'});
  picker.enter('auto','auto'); picker.peek('auto','auto');
  assert.equal(writes.length,1,'redraw, resize, and preview do not advance the visit');
  picker.leave(); assert.equal(picker.enter('auto','auto').mode,'track');
  picker.leave(); assert.equal(picker.enter('garage','side').shot,'side');
  picker.leave(); assert.equal(picker.enter('auto','auto').mode,'pitlane');
  const reload=ctx.api.homeVariation(store);
  assert.equal(reload.enter('auto','auto').mode,'studio','variation persists across reload');
  assert.deepEqual(writes,[1,2,3,4,5]);
});

test('Invalid visit metadata is bounded; a fixed Home camera survives changing environments', () => {
  const picker=ctx.api.homeVariation({get:()=>Infinity,set:()=>{}});
  assert.equal(picker.enter('track','front').shot,'front');
  picker.leave(); assert.equal(picker.enter('night','front').shot,'front');
});

test('an unready outdoor Photo request retains its caller instead of acquiring a garage camera', () => {
  let opened=0,waiting=0; const settings={hidden:false}, garage={hidden:true}, pause={hidden:false};
  const G={paused:false,$:id=>({pmsettings:settings,carsetup:garage,pausemenu:pause})[id]};
  const deps={source:'home',trackHome:true,trackReady:false,onWaiting:()=>waiting++,photoStudio:{open:()=>{opened++;return true;}}};
  assert.equal(ctx.api.openPhoto(G,deps),false);
  assert.equal(opened,0);assert.equal(waiting,1);assert.equal(settings.hidden,false);assert.equal(pause.hidden,false);assert.equal(G.paused,false);
});

test('Photo retains the selected mixed environment after Settings covers Home, then the next Home visit advances once', () => {
  let next=0,writes=0;const picker=ctx.api.homeVariation({get:()=>next,set:(_key,value)=>{next=value;writes++;}});
  const original=picker.enter('auto','auto');picker.leave();
  for(let i=0;i<4;i++)assert.deepEqual(JSON.parse(JSON.stringify(picker.enter('auto','auto',true))),JSON.parse(JSON.stringify(original)));
  assert.equal(writes,1,'opening Photo or resizing it cannot select a different renderer owner');
  picker.leave();assert.equal(picker.enter('auto','auto').mode,'track');assert.equal(writes,2);
  picker.enter('auto','auto');assert.equal(writes,2,'the normal Home redraw still holds its visit');
});

test('Home Photo keeps its manual camera through resize and temporary hiding, then releases it on DONE', () => {
  const dom = makeDom();
  for (const id of ['photo-studio', 'pmsettings', 'pm-panel-appearance', 'carsetup']) dom.byId(id).hidden = true;
  dom.byId('menu-buttons')._rect = { left: 900, top: 120, right: 1350, bottom: 780, width: 450, height: 660 };
  let current = { shot: 'garage-before-Home', dist: 8 }, saved = null, owned = false;
  const setupCam = {
    captureCamera: () => ({ ...current }), restoreCamera: value => { current = { ...value }; },
    beginHome(_mode, opts) { if (!owned) saved = { ...current }; owned = true; current = { shot: opts.shot, dist: 8.35 }; return true; },
    endHome() { if (owned) { current = saved; owned = false; } }, homeState: () => owned ? {} : null, renderHome: () => true,
  };
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} }, innerWidth: 1440, innerHeight: 900,
    HomeWorld: { create: () => ({ end() {}, active: () => false, wantsTrack: () => false, state: () => ({}) }) },
    GarageExperience: { freePane: () => ({ left: 0, right: .6, top: 0, bottom: 1 }) },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: { scene: () => ({ mode: 'garage', motion: 'still' }), homeCamera: () => 'hero', onSceneChange() {} },
    addEventListener() {}, setTimeout, clearTimeout, Log: { warn() {} } };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local);
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local);
  const ui = local.api.create({ $: dom.byId, state: 'menu', setupPreviewOn: false }, { setupCam, trackReady: () => true });
  ui.renderHome(1 / 60); dom.byId('photo-studio').hidden = false; ui.renderHome(1 / 60);
  current = { shot: 'manual-top-orbit', dist: 4.6 };
  sandbox.innerWidth = 900; sandbox.innerHeight = 1440; ui.renderHome(1 / 60);
  assert.deepEqual(current, { shot: 'manual-top-orbit', dist: 4.6 });
  dom.document.hidden = true; assert.equal(ui.renderHome(1 / 60), false);
  dom.document.hidden = false; ui.renderHome(1 / 60);
  assert.deepEqual(current, { shot: 'manual-top-orbit', dist: 4.6 });
  dom.byId('overlay').hidden = true; ui.renderHome(1 / 60);
  dom.byId('overlay').hidden = false; ui.renderHome(1 / 60);
  assert.deepEqual(current, { shot: 'manual-top-orbit', dist: 4.6 });
  dom.byId('photo-studio').hidden = true; ui.renderHome(1 / 60);
  assert.equal(current.shot, 'hero', 'DONE resumes the configured Home shot');
  dom.byId('photo-studio').hidden = false; ui.renderHome(1 / 60);
  assert.equal(current.shot, 'hero', 'a later photo cannot inherit the discarded manual pose');
  ui.stopHome(); assert.deepEqual(current, { shot: 'garage-before-Home', dist: 8 });
});

test('narrow resize does not stopHome/beginHome; debounced settle only calls gfx.resize', () => {
  assert.match(code, /const sig = s\.mode \+ ":" \+ s\.shot \+ ":" \+ motion \+ ":" \+ photoOpen;/);
  assert.doesNotMatch(code, /const sig = [^;\n]*innerWidth/);
  assert.match(code, /HOME_RESIZE_MS/);
  assert.match(code, /viewKey\s*=\s*String\(homeViewGen\)/);
  const dom = makeDom();
  for (const id of ['photo-studio', 'pmsettings', 'pm-panel-appearance', 'carsetup']) dom.byId(id).hidden = true;
  let begins = 0, ends = 0, resizes = 0, owned = false;
  const timers = [];
  const setupCam = {
    captureCamera: () => ({}), restoreCamera() {},
    beginHome() { begins++; owned = true; return true; },
    endHome() { ends++; owned = false; }, homeState: () => owned ? {} : null, renderHome: () => true,
  };
  const listeners = {};
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} }, innerWidth: 1280, innerHeight: 720,
    HomeWorld: { create: () => ({ end() {}, active: () => false, wantsTrack: () => false, state: () => ({}) }) },
    GarageExperience: { freePane: () => ({ left: 0, right: .6, top: 0, bottom: 1 }) },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: { scene: () => ({ mode: 'garage', motion: 'still' }), homeCamera: () => 'hero', onSceneChange() {} },
    addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
    setTimeout(fn, ms) { const id = timers.length; timers.push({ fn, ms }); return id; },
    clearTimeout(id) { if (timers[id]) timers[id].fn = null; },
    Log: { warn() {} } };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local);
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local);
  const gfx = { resize() { resizes++; } };
  const ui = local.api.create({ $: dom.byId, state: 'menu', setupPreviewOn: false, gfx }, { setupCam, trackReady: () => true });
  ui.renderHome(1 / 60);
  assert.equal(begins, 1);
  sandbox.innerWidth = 500; sandbox.innerHeight = 900;
  ui.renderHome(1 / 60);
  assert.equal(begins, 1, 'viewport change alone must not beginHome again');
  assert.equal(ends, 0, 'viewport change alone must not endHome');
  assert.equal(dom.byId('overlay').dataset.homeReady, '1', 'homeReady stays while session lives');
  assert.ok(listeners.resize && listeners.resize.length, 'resize listener registered');
  listeners.resize.forEach((fn) => fn());
  assert.equal(resizes, 0, 'resize is debounced');
  assert.equal(timers.length, 1);
  timers[0].fn();
  assert.equal(resizes, 1, 'settle calls gfx.resize once');
  assert.equal(begins, 1);
});

// #15225: on iOS innerWidth/innerHeight can hold the old pair after a rotation, with no resize once the sizes land.
test('the orientation media change alone stamps the other Home photo, from the layout viewport', () => {
  const dom = makeDom(), media = [], frames = [];
  const L = 'data:image/jpeg;base64,TEFORA==', P = 'data:image/jpeg;base64,UE9SVA==';
  const saved = { 'apex26.photoBackground': L, 'apex26.photoBackgroundPortrait': P };
  const root = dom.document.documentElement;
  const layout = (w, h) => { for (const [k, v] of [['clientWidth', w], ['clientHeight', h]]) Object.defineProperty(root, k, { value: v, configurable: true }); };
  layout(393, 852);
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} }, innerWidth: 393, innerHeight: 852,
    localStorage: { getItem: k => saved[k] ?? null },
    UiShape: { orientationMedia: { addEventListener: (type, fn) => { if (type === 'change') media.push(fn); } } },
    HomeWorld: { create: () => ({ end() {}, active: () => false, state: () => ({}) }) },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: { scene: () => ({ mode: 'photo', motion: 'still' }), homeCamera: () => 'auto', onSceneChange() {} },
    addEventListener() {} };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local, { filename: absSrc('js/race/mastery-store.js') });
  loadDom(local);
  vm.runInContext('{' + fs.readFileSync(new URL('../../js/ui/photo-studio.js', import.meta.url), 'utf8') + ';globalThis.realPhoto=PhotoStudio;}', local, { filename: absSrc('js/ui/photo-studio.js') });
  // The real slots; only the frame maths is a probe (imageAspect needs a decoded Image).
  vm.runInContext('globalThis.PhotoStudio = { ...realPhoto, imageAspect: () => 1.5, frameCss: (f, w, h) => { frameSizes.push([w, h]); return { size: "cover", pos: "center" }; } };',
    Object.assign(local, { frameSizes: frames }));
  vm.runInContext('{' + code + ';globalThis.api=UiExperience;}', local, { filename: absSrc('js/ui/experience.js') });
  local.api.create({ $: dom.byId, state: 'menu', setupPreviewOn: false }, { trackReady: () => true });
  const image = () => dom.byId('overlay').style.getPropertyValue('--home-scene-image');
  assert.equal(image(), 'url("' + P + '")');
  layout(852, 393);
  assert.equal(media.length, 1, 'one orientation listener');
  media[0]();
  assert.equal(image(), 'url("' + L + '")', 'landscape photo stamped with innerWidth/innerHeight still portrait');
  assert.deepEqual([...frames.at(-1)], [852, 393], 'framed for the layout viewport');
});
test('stopHome cancels a pending Home resize so settle cannot fire mid-race', () => {
  const dom = makeDom();
  for (const id of ['photo-studio', 'pmsettings', 'pm-panel-appearance', 'carsetup']) dom.byId(id).hidden = true;
  let resizes = 0, owned = false;
  const timers = [];
  const setupCam = {
    captureCamera: () => ({}), restoreCamera() {},
    beginHome() { owned = true; return true; },
    endHome() { owned = false; }, homeState: () => owned ? {} : null, renderHome: () => true,
  };
  const listeners = {};
  // 1-based ids (browsers never return 0): stopHome's `if (resizeTimer)` treats 0 as idle.
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} }, innerWidth: 1280, innerHeight: 720,
    HomeWorld: { create: () => ({ end() {}, active: () => false, wantsTrack: () => false, state: () => ({}) }) },
    GarageExperience: { freePane: () => ({ left: 0, right: .6, top: 0, bottom: 1 }) },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: { scene: () => ({ mode: 'garage', motion: 'still' }), homeCamera: () => 'hero', onSceneChange() {} },
    addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
    setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
    clearTimeout(id) { if (timers[id - 1]) timers[id - 1].fn = null; },
    Log: { warn() {} } };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local,
    { filename: absSrc('js/race/mastery-store.js') });
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local, { filename: absSrc('js/ui/experience.js') });
  const gfx = { resize() { resizes++; } };
  const ui = local.api.create({ $: dom.byId, state: 'menu', setupPreviewOn: false, gfx }, { setupCam, trackReady: () => true });
  ui.renderHome(1 / 60);
  sandbox.innerWidth = 500; sandbox.innerHeight = 900;
  listeners.resize.forEach((fn) => fn());
  assert.equal(timers.length, 1);
  assert.ok(timers[0].fn, 'resize debounce armed');
  ui.stopHome();
  assert.equal(timers[0].fn, null, 'stopHome clearTimeouts the pending settle');
  assert.equal(resizes, 0, 'no gfx.resize after leaving Home');
  // Viewport churn while racing must not arm a new Home settle.
  sandbox.innerWidth = 900; sandbox.innerHeight = 500;
  listeners.resize.forEach((fn) => fn());
  assert.ok(timers.every((t) => !t.fn), 'inactive Home ignores resize');
});

test('previewScene skips software GL and downscales capture edges', async () => {
  assert.match(code, /previewSoftGfx/);
  assert.match(code, /PREVIEW_MAX_EDGE\s*=\s*512/);
  assert.doesNotMatch(code, /previewKey\s*=\s*\[[^\]]*innerWidth/);
  const dom = makeDom();
  for (const id of ['photo-studio', 'carsetup']) dom.byId(id).hidden = true;
  dom.byId('pmsettings').hidden = false;
  dom.byId('pm-panel-appearance').hidden = false;
  let begins = 0, frames = [];
  const setupCam = {
    captureCamera: () => ({}), restoreCamera() {},
    beginHome() { begins++; return true; }, endHome() {}, homeState: () => ({}), renderHome: () => true,
  };
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} }, innerWidth: 1280, innerHeight: 720,
    HomeWorld: { create: () => ({ end() {}, active: () => false, wantsTrack: () => false, state: () => ({}) }) },
    GarageExperience: { freePane: () => ({ left: 0, right: .6, top: 0, bottom: 1 }) },
    GameStore: { store: { get: (_key, value) => value, set() {}, rev: 1 } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: {
      scene: () => ({ mode: 'garage', motion: 'still', shot: 'hero' }), homeCamera: () => 'hero', onSceneChange() {},
      setPreviewFrame(url) { frames.push(url); return true; },
    },
    addEventListener() {}, setTimeout, clearTimeout, queueMicrotask,
    requestAnimationFrame: (fn) => { fn(); return 1; },
    ImageData: class ImageData { constructor(data, w, h) { this.data = data; this.width = w; this.height = h; } },
    Uint8ClampedArray, Log: { warn() {}, debug() {} },
    performance: { now: () => 0 },
  };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local);
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local);
  // Soft path: no beginHome / no frame
  const softGfx = { softPresent: () => true, backendState: () => ({ softwareGL: true }) };
  const uiSoft = local.api.create({ $: dom.byId, state: 'menu', setupPreviewOn: false, gfx: softGfx, teamIdx: 0 },
    { setupCam, trackReady: () => true });
  await uiSoft.previewScene({ mode: 'garage', shot: 'hero' });
  assert.equal(begins, 0, 'software GL skips garage capture');
  assert.equal(frames.length, 0);
  // Hardware path: capture downscales a 1024 edge to PREVIEW_MAX_EDGE
  begins = 0; frames = [];
  const pixels = { width: 1024, height: 768, data: new Uint8ClampedArray(1024 * 768 * 4) };
  const hardGfx = {
    softPresent: () => false, backendState: () => ({ softwareGL: false }),
    warming: () => false, capturePixels: async () => pixels,
  };
  // Fresh module instance so previewMode latch from soft skip does not suppress hard
  const local2 = vm.createContext({ ...sandbox, document: dom.document });
  local2.window = local2;
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local2);
  loadDom(local2);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local2);
  const uiHard = local2.api.create({ $: dom.byId, state: 'menu', setupPreviewOn: false, gfx: hardGfx, teamIdx: 0 },
    { setupCam, trackReady: () => true });
  // Canvas stub for downscale
  const canvases = [];
  local2.document.createElement = (tag) => {
    if (tag !== 'canvas') return dom.document.createElement(tag);
    const c = { width: 0, height: 0, getContext() {
      return {
        putImageData() {},
        drawImage(src) { c._from = src && { w: src.width, h: src.height }; },
      };
    }, toDataURL() { return `data:image/jpeg;${c.width}x${c.height}`; } };
    canvases.push(c);
    return c;
  };
  await uiHard.previewScene({ mode: 'garage', shot: 'hero' });
  assert.equal(begins, 1);
  assert.equal(frames.length, 1);
  assert.match(frames[0], /512x384/, 'preview capture is capped at PREVIEW_MAX_EDGE');
});

test('#16044 V2: the garage door covers the garage while the studio is open, and lifts it on close or a failed open', () => {
  const calls=[], garage={hidden:false,toggleAttribute:(n,on)=>calls.push(n+':'+on)}, pause={hidden:true};
  const G={paused:false,teamIdx:0,track:{def:{name:'Monza'}},$:id=>({pmsettings:{hidden:true},carsetup:garage,pausemenu:pause})[id]};
  ctx.Teams={LIST:[{name:'McLaren'}]}; ctx.Screens=screensStub(G.$);
  ctx.MenuSheetGate={coverGarage:(on)=>calls.push('gate:'+on)};
  try {
    let opened=null;
    const deps={source:'garage',photoStudio:{open:(o)=>{opened=o;return true;},close(){}},setPaused(){}};
    assert.equal(ctx.api.openPhoto(G,deps),true);
    assert.deepEqual(calls,['data-photo-cover:true','gate:true']); assert.equal(garage.hidden,true);
    opened.onClose();
    assert.deepEqual(calls.splice(0).slice(2),['data-photo-cover:false','gate:false']);
    garage.hidden=false;
    assert.equal(ctx.api.openPhoto(G,{...deps,photoStudio:{open:()=>false,close(){}}}),false);
    assert.equal(calls.at(-1),'gate:false','a studio that fails to open leaves nothing covered');
  } finally { delete ctx.MenuSheetGate; }
});

test('a Home Photo SUBJECT pick restores and reopens after an owned preparation failure; DONE restores', async () => {
  const settings={hidden:false}, garage={hidden:true}, pause={hidden:false};
  const trigger = { id: 'mb-photo' };
  const G={paused:false,teamIdx:0,track:{def:{name:'Monza'}},$:id=>({pmsettings:settings,carsetup:garage,pausemenu:pause})[id]};
  ctx.Teams={LIST:[{name:'McLaren'}]}; ctx.Screens=screensStub(G.$);
  const log=[]; let opened=null, back=null;
  const studio={open:(o)=>{opened=o;back=o.back;log.push('open:'+o.source);return true;},close:(b)=>log.push('close:'+b)};
  const deps={source:'home',trigger,trackHome:false,trackReady:true,photoStudio:studio,setPaused:()=>{},
    photoSubject:(m)=>{log.push('subject:'+m);return Promise.resolve(m!=='garage');},
    reopen:(opener)=>{assert.equal(opener,trigger);log.push('reopen');return true;},onDone:()=>log.push('done')};
  assert.equal(ctx.api.openPhoto(G,deps),true);
  assert.equal(opened.returnFocus,trigger,'the clicked opener survives without DOM focus');
  assert.equal(typeof opened.subject,'function','the Home door offers a subject switch');
  assert.equal(settings.hidden,true,'the caller is hidden under the studio');
  assert.equal(await opened.subject('circuit'),true);
  assert.deepEqual(log,['open:home','close:false','subject:circuit','reopen'],'close, swap, reopen through the door');
  assert.equal(settings.hidden,false,'the caller comes back before the reopen so the reopened studio restores it on DONE');
  log.length=0; settings.hidden=true;
  assert.equal(await opened.subject('garage'),true);
  assert.deepEqual(log,['close:false','subject:garage','subject:null','reopen'],'an owned preparation failure restores the previous studio');
  log.length=0; back();
  assert.deepEqual(log,['done'],'DONE clears the visit override');
  assert.equal(settings.hidden,false);
  const race={...deps,source:'race'}; opened=null;
  assert.equal(ctx.api.openPhoto(G,race),true);
  assert.equal(opened.subject,null,'the pause-menu door is on the circuit already: no subject');
});

test('a Home Photo swap completion cannot reopen over a race', async () => {
  let finish, opened, reopens = 0;
  const nodes = { pmsettings: { hidden: true }, carsetup: { hidden: true }, pausemenu: { hidden: true } };
  const G = { state: 'menu', teamIdx: 0, $: id => nodes[id] };
  ctx.Teams = { LIST: [{ name: 'McLaren' }] };
  ctx.api.openPhoto(G, { source: 'home', photoStudio: { open(o) { opened = o; return true; }, close() {} },
    photoSubject: () => new Promise(resolve => { finish = resolve; }), reopen: () => ++reopens });
  const pending = opened.subject('circuit');
  G.state = 'race'; finish(true);
  assert.equal(await pending, false);
  assert.equal(reopens, 0);
});

test('photoSubject lays a scene over the stored one for the visit only, resolves on the rendered swap, and never writes the store', async () => {
  const dom = makeDom();
  for (const id of ['photo-studio', 'pmsettings', 'pm-panel-appearance', 'carsetup']) dom.byId(id).hidden = true;
  const writes=[]; let trackReady=false, worldRendered=false, topLayer=null, page='home', now=0;
  const setupCam = { captureCamera: () => ({}), restoreCamera() {}, beginHome: () => true, endHome() {}, homeState: () => ({}), renderHome: () => true };
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} }, innerWidth: 1440, innerHeight: 900,
    HomeWorld: { create: (_G, d) => ({ begin() { if (d.prepareTrack) d.prepareTrack(); return true; }, end() {}, active: () => worldRendered, wantsTrack: () => true, needsFrame: () => true, camera: () => null, didRender: () => worldRendered, state: () => ({}) }) },
    GarageExperience: { freePane: () => ({ left: 0, right: .6, top: 0, bottom: 1 }) },
    GameStore: { store: { get: (_key, value) => value, set(k, v) { writes.push([k, v]); } } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: { scene: () => ({ mode: 'garage', motion: 'still' }), homeCamera: () => 'hero', onSceneChange() {} },
    UiLayers: { top: () => topLayer }, SettingsNav: { current: () => page },
    addEventListener() {}, Log: { warn() {} }, setTimeout, Date: { now: () => now } };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local);
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local);
  const G = { $: dom.byId, state: 'menu', setupPreviewOn: false };
  const ui = local.api.create(G, { setupCam, trackReady: () => trackReady, prepareTrack: () => { trackReady = true; } });
  ui.renderHome(1 / 60);
  assert.equal(ui.state().scene.mode, 'garage');
  const overlay = dom.byId('overlay');
  assert.equal(overlay.dataset.homeReady, '1', 'the garage home has painted');
  const swap = ui.photoSubject('circuit');
  assert.equal(ui.state().scene.mode, 'track', 'the circuit is the scene for this visit');
  assert.equal(overlay.dataset.homeReady, undefined, 'the old scene no longer reads as ready');
  assert.equal(dom.byId('mb-photo').textContent, 'SCENE LOADING…');
  ui.renderHome(1 / 60);   // begins the track world (prepareTrack) with the studio still closed: the override survives
  assert.equal(ui.state().scene.mode, 'track');
  worldRendered = true; ui.didRenderTrack();
  assert.equal(await swap, true);
  assert.equal(dom.byId('mb-photo').textContent, 'PHOTO STUDIO');
  ui.photoSubject(null);
  assert.equal(ui.state().scene.mode, 'garage', 'DONE hands the stored scene back');
  assert.deepEqual(writes.filter(([k]) => k === 'homeScene'), [], 'the Home scene setting is never written');
  let opened, reopens=0;
  local.Teams={LIST:[{name:'McLaren'}]}; G.teamIdx=0;
  // photoSubject(null) clears the ready flag. This open is the drawn garage, not the cold hold.
  overlay.dataset.homeReady = '1';
  local.api.openPhoto(G, { source:'home', photoStudio:{ open(o) { opened=o; return true; }, close() {} },
    photoSubject:ui.photoSubject, reopen:()=>{ reopens++; return true; } });
  // A newer pick supersedes a pending one.
  const first = opened.subject('circuit'); const second = ui.photoSubject('garage');
  ui.renderHome(1 / 60);
  assert.equal(await first, false); assert.equal(await second, true);
  ui.photoSubject(null);
  // An old request must leave a newer scene intact, even after it completes.
  assert.equal(ui.state().scene.mode, 'garage');
  const navigation = opened.subject('circuit');
  await Promise.resolve();   // the dialog close mirror settles before a later user action
  topLayer = dom.byId('select');
  assert.equal(await navigation, false);
  assert.equal(ui.state().scene.mode, 'garage', 'navigation releases the cancelled visit override');
  const subpage = opened.subject('circuit'); page = 'controls';
  assert.equal(await subpage, false, 'in-sheet navigation cancels even when the top layer stays the same');
  const racing = opened.subject('circuit'); G.state = 'race';
  assert.equal(await racing, false);
  assert.equal(ui.state().scene.mode, 'garage');
  assert.equal(reopens, 0, 'superseded, navigation, page and race cancellations never reopen');
  G.state='menu';
  const timeout = opened.subject('circuit');
  await Promise.resolve(); now=21000;
  assert.equal(await timeout, true, 'an owned preparation timeout reopens the prior studio');
  assert.equal(reopens, 1);
  assert.equal(ui.state().scene.mode, 'garage', 'timeout restores the stored scene');
});

test("Home stamp survives game-vm's detached querySelector stub", () => {
  const dom = makeDom();
  const btn = dom.byId("mb-photo");
  btn.querySelector = () => ({ parentNode: null });
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} },
    HomeWorld: { create: () => ({ end() {}, active: () => false, state: () => ({}) }) },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => "on" },
    AppearanceStudio: { scene: () => ({ mode: "garage", motion: "still" }), homeCamera: () => "auto", onSceneChange() {} },
    addEventListener() {} };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local);
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ";globalThis.api=UiExperience;", local);
  const G = { $: dom.byId, state: "menu", setupPreviewOn: false };
  assert.doesNotThrow(() => local.api.create(G, { trackReady: () => true }));
  assert.equal(btn.textContent, "PHOTO STUDIO");
});

test("renderHome yields the game loop when setupCam Home ended out-of-band", () => {
  const dom = makeDom();
  for (const id of ['photo-studio', 'pmsettings', 'pm-panel-appearance', 'carsetup']) dom.byId(id).hidden = true;
  let owned = false, begins = 0;
  const setupCam = {
    captureCamera: () => ({}), restoreCamera() {},
    beginHome() { begins++; owned = true; return true; },
    endHome() { owned = false; },
    homeState: () => owned ? { motion: "ambient" } : null,
    renderHome() { return owned; },
  };
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} }, innerWidth: 1440, innerHeight: 900,
    HomeWorld: { create: () => ({ end() {}, active: () => false, wantsTrack: () => false, state: () => ({}) }) },
    GarageExperience: { freePane: () => ({ left: 0, right: .6, top: 0, bottom: 1 }) },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: { scene: () => ({ mode: 'garage', motion: 'ambient' }), homeCamera: () => 'hero', onSceneChange() {} },
    addEventListener() {}, setTimeout, clearTimeout, Log: { warn() {} } };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local);
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local);
  const ui = local.api.create({ $: dom.byId, state: 'menu', setupPreviewOn: false }, { setupCam, trackReady: () => true });
  assert.equal(ui.renderHome(1 / 24), true);
  assert.equal(begins, 1);
  setupCam.endHome();
  assert.equal(ui.renderHome(1 / 24), false, "dead setupCam session must not swallow the garage turntable");
});

test("renderHome yields under still/reduce when setupCam Home ended out-of-band", () => {
  // Reduce-motion paints once then hits the still throttle without calling
  // renderHome — homeState must be checked before that early return.
  const dom = makeDom();
  for (const id of ['photo-studio', 'pmsettings', 'pm-panel-appearance', 'carsetup']) dom.byId(id).hidden = true;
  let owned = false;
  const setupCam = {
    captureCamera: () => ({}), restoreCamera() {},
    beginHome() { owned = true; return true; },
    endHome() { owned = false; },
    homeState: () => owned ? { motion: "still" } : null,
    renderHome() { return owned; },
  };
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} }, innerWidth: 1440, innerHeight: 900,
    HomeWorld: { create: () => ({ end() {}, active: () => false, wantsTrack: () => false, state: () => ({}) }) },
    GarageExperience: { freePane: () => ({ left: 0, right: .6, top: 0, bottom: 1 }) },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => 'reduce' },
    AppearanceStudio: { scene: () => ({ mode: 'garage', motion: 'ambient' }), homeCamera: () => 'hero', onSceneChange() {} },
    addEventListener() {}, setTimeout, clearTimeout, Log: { warn() {} } };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local);
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local);
  const ui = local.api.create({ $: dom.byId, state: 'menu', setupPreviewOn: false }, { setupCam, trackReady: () => true });
  assert.equal(ui.renderHome(1 / 60), true, "first still frame paints");
  assert.equal(ui.renderHome(1 / 60), true, "painted still throttle holds the title");
  setupCam.endHome();
  assert.equal(ui.renderHome(1 / 60), false, "still throttle must not swallow after endHome");
});

test("Home ambient motion comes from AppearanceStudio, never a stale variation own-property", () => {
  assert.match(code, /s\.motion = selected\.motion;/);
  assert.doesNotMatch(code, /s\.motion = \(varied && varied\.motion\) \|\| selected\.motion;/);
});

test("PERF-4: renderHome does no per-frame teardown work while racing with Home already stopped", () => {
  const dom = makeDom();
  for (const id of ['photo-studio', 'pmsettings', 'pm-panel-appearance', 'carsetup']) dom.byId(id).hidden = true;
  let owned = false, scenes = 0, ends = 0;
  const setupCam = {
    captureCamera: () => ({}), restoreCamera() {},
    beginHome() { owned = true; return true; }, endHome() { owned = false; },
    homeState: () => owned ? { motion: "ambient" } : null, renderHome() { return owned; },
  };
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} }, innerWidth: 1440, innerHeight: 900,
    HomeWorld: { create: () => ({ end() { ends++; }, active: () => false, wantsTrack: () => false, state: () => ({}) }) },
    GarageExperience: { freePane: () => ({ left: 0, right: .6, top: 0, bottom: 1 }) },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: { scene: () => { scenes++; return { mode: 'garage', motion: 'ambient' }; }, homeCamera: () => 'hero', onSceneChange() {} },
    addEventListener() {}, setTimeout, clearTimeout, Log: { warn() {} } };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local);
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local);
  const G = { $: dom.byId, state: 'menu', setupPreviewOn: false };
  const ui = local.api.create(G, { setupCam, trackReady: () => true });
  assert.equal(ui.renderHome(1 / 24), true); assert.equal(owned, true);
  G.state = 'race';
  assert.equal(ui.renderHome(1 / 60), false, "the first race frame still tears Home down");
  assert.equal(owned, false);
  const overlay = dom.byId('overlay'), remove = overlay.removeAttribute;
  let removed = 0; overlay.removeAttribute = (k) => { removed++; return remove.call(overlay, k); };
  scenes = 0; ends = 0;
  for (let i = 0; i < 100; i++) assert.equal(ui.renderHome(1 / 60), false);
  assert.equal(removed, 0, "no removeAttribute per race frame");
  assert.equal(scenes, 0, "no scene() allocation per race frame");
  assert.equal(ends, 0, "no world.end() per race frame");
  G.state = 'menu';
  assert.equal(ui.renderHome(1 / 24), true, "returning to the menu starts Home again");
});

test('track Home measures the menu pane once per scene/viewport key, not every title frame (bug-hunt 2 P8)', () => {
  const dom = makeDom();
  for (const id of ['photo-studio', 'pmsettings', 'pm-panel-appearance', 'carsetup']) dom.byId(id).hidden = true;
  const panel = dom.byId('menu-buttons');
  let rects = 0, panes = 0, begun = 0;
  panel.getBoundingClientRect = () => { rects++; return { left: 900, top: 120, right: 1350, bottom: 780, width: 450, height: 660 }; };
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} }, innerWidth: 1440, innerHeight: 900,
    HomeWorld: { create: () => ({ end() {}, active: () => true, wantsTrack: () => true, begin() { begun++; return true; }, needsFrame: () => false, state: () => ({}) }) },
    GarageExperience: { freePane: () => { panes++; return { left: 0, right: .6, top: 0, bottom: 1 }; } },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: { scene: () => ({ mode: 'track', shot: 'hero', motion: 'still' }), homeCamera: () => 'hero', onSceneChange() {} },
    addEventListener() {}, setTimeout, clearTimeout, Log: { warn() {} } };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local);
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local);
  const setupCam = { captureCamera: () => ({}), restoreCamera() {}, beginHome: () => true, endHome() {}, homeState: () => null, renderHome: () => true };
  const ui = local.api.create({ $: dom.byId, state: 'menu', setupPreviewOn: false }, { setupCam, trackReady: () => true });
  for (let i = 0; i < 30; i++) ui.renderHome(1 / 60);
  assert.ok(begun > 0, 'the track Home path ran');
  assert.ok(rects <= 1 && panes <= 1, `30 title frames measured the pane ${rects}x, allocated ${panes}x`);
});


test('paused WATCH and HIGHLIGHTS describe the replay and followed driver without a driving objective', () => {
  let watched = { watch: true, name: '2025 Italian Grand Prix', replay: { follow: 'LEC', reel: 0 } };
  const local = vm.createContext({ RealRace: { status: () => watched }, CareerExperience: { objectiveStatus: () => 'Finish P1' } });
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local);
  const player = { lap: 3 }, G = { player, track: { def: { name: 'Monza' } }, ranked: [player], lapsTarget: 53 };
  let brief = local.api.raceBrief(G);
  assert.match(brief.detail, /WATCH/);
  assert.match(brief.detail, /FOLLOWING LEC/);
  assert.doesNotMatch(brief.detail, /RACE|P1/);
  assert.equal(brief.objective || '', '');
  watched.reel = true;
  brief = local.api.raceBrief(G);
  assert.match(brief.detail, /HIGHLIGHTS/);
  watched = { watch: false };
  assert.match(local.api.raceBrief(G).detail, /RACE · P1/);
});


test('WATCH and HIGHLIGHTS pause omit driving strategy copy, STRATEGY and RECOVER CAR; a driven race has both, before or after a replay (#14478)', () => {
  const dom = makeDom(), observers = [];
  let watching = false, reel = 0;
  const sandbox = { document: dom.document,
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe(node) { observers.push([node, this.fn]); } },
    RealRace: { status: () => ({ watch: watching, replay: { follow: 'LEC', reel } }) },
    HomeWorld: { create: () => ({ end() {}, active: () => false, state: () => ({}) }) },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: { scene: () => ({ mode: 'garage', motion: 'still' }), homeCamera: () => 'auto', onSceneChange() {} },
    addEventListener() {} };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local);
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local);
  const player = { lap: 2 }, G = { $: dom.byId, state: 'race', player, ranked: [player], track: { def: { name: 'Monza' } }, lapsTarget: 53, tyres: { on: () => true } };
  local.api.create(G, { coach: { paint() {}, practiceGoal: () => 'free' }, trackReady: () => true });
  dom.byId('pm-pit-help').textContent = 'AUTO will fit Compound C4 at your next stop.';
  dom.byId('pm-pit-estimate').textContent = 'Estimated pit loss: 22s';
  dom.byId('pausemenu').hidden = false;
  const refresh = observers.find(([node]) => node === dom.byId('pausemenu'))[1];
  refresh();
  assert.equal(dom.byId('pm-recover').hidden, false, 'a driven race offers RECOVER CAR');
  watching = true; refresh();
  assert.equal(dom.byId('pm-recover').hidden, true, 'WATCH: the replay owns every car, so RECOVER CAR would only resume');
  assert.equal(dom.byId('pm-strategy').hidden, true);
  assert.equal(dom.byId('pm-strategy').disabled, true);
  assert.doesNotMatch(Array.from(dom.byId('pm-race-context').children, el => el.textContent).join(' '), /AUTO|pit loss|RACE · P1/);
  reel = 5; refresh();
  assert.equal(dom.byId('pm-recover').hidden, true, 'HIGHLIGHTS too');
  watching = false; reel = 0; refresh();
  assert.equal(dom.byId('pm-recover').hidden, false, 'a race started after a replay offers it again');
  assert.equal(dom.byId('pm-strategy').hidden, false);
  assert.equal(dom.byId('pm-strategy').disabled, false);
  assert.match(Array.from(dom.byId('pm-race-context').children, el => el.textContent).join(' '), /AUTO will fit/);
});
test('#16458 m3: PRACTICE CHECKPOINTS says how to switch practice on while it can be, else repeats the coach', () => {
  const dom = makeDom(), observers = [];
  let can = true, state = 'Arming practice makes the rest of this session unscored and unlocks checkpoints and rewind.';
  const sandbox = { document: dom.document,
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe(node) { observers.push([node, this.fn]); } },
    HomeWorld: { create: () => ({ end() {}, active: () => false, state: () => ({}) }) },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: { scene: () => ({ mode: 'garage', motion: 'still' }), homeCamera: () => 'auto', onSceneChange() {} },
    addEventListener() {} };
  sandbox.window = sandbox;
  sandbox.MasteryStore = { DRILLS: {}, needsRivals: () => false };
  const local = vm.createContext(sandbox);
  loadDom(local);
  vm.runInContext(code + ';globalThis.api=UiExperience;', local, { filename: absSrc('js/ui/experience.js') });
  const player = { lap: 2 }, G = { $: dom.byId, state: 'race', player, ranked: [player], track: { def: { name: 'Monza' } }, lapsTarget: 53, tyres: { on: () => false } };
  // as DrivingCoach.paint(): ARM PRACTICE shows only while practice can be switched on
  const coach = { paint() { dom.byId('pm-practice-arm').hidden = !can; dom.byId('pm-practice-state').textContent = state; }, practiceGoal: () => 'free' };
  local.api.create(G, { coach, trackReady: () => true });
  const refresh = observers.find(([node]) => node === dom.byId('pausemenu'))[1], hint = () => dom.byId('pm-checkpoint-state').textContent;
  dom.byId('pausemenu').hidden = false; refresh();
  assert.equal(hint(), 'To use these, open PRACTICE and press ARM PRACTICE. The rest of this session is then unscored.');
  can = false;
  for (state of ['Practice active. Laps and ghosts will not be saved.', 'Daily challenges score valid laps.']) { refresh(); assert.equal(hint(), state); }
});
test('pause LINE tile cycles the DRIVING LINE in-race, saves it like the RACE SETTINGS row and sits in the tray', () => {
  const dom = makeDom({ tagFor: id => id === 'practice-goal' ? 'select' : id === 'pm-checkpoint' ? 'details' : 'div' });
  let mode = 'full'; const saved = [];
  const DrivingLine = { mode: () => mode, setMode(m) { mode = ['off', 'corner', 'full'].includes(m) ? m : 'off'; return mode; } };
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} }, DrivingLine,
    HomeWorld: { create: () => ({ end() {}, active: () => false, state: () => ({}) }) },
    GameStore: { store: { get: (_key, value) => value, set(k, v) { saved.push([k, v]); } } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: { scene: () => ({ mode: 'garage', motion: 'still' }), homeCamera: () => 'auto', onSceneChange() {} },
    addEventListener() {} };
  sandbox.window = sandbox;
  sandbox.MasteryStore = { DRILLS: {}, needsRivals: () => false };   // a stub: the practice goal list is not under test here
  const local = vm.createContext(sandbox);
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local, { filename: fileURLToPath(new URL('../../js/ui/experience.js', import.meta.url)) });
  const tray = dom.byId('pm-quick-doors'), rewind = dom.byId('pm-checkpoint');
  tray.appendChild(rewind);
  local.api.create({ $: dom.byId, state: 'race', setupPreviewOn: false }, { coach: { paint() {}, practiceGoal: () => 'free', setPracticeGoal() {} }, trackReady: () => true });
  const tile = dom.byId('pm-drivingline');
  assert.equal(tile.parentNode, tray, 'a RACE TOOLS tile');
  assert.equal(tray.children.indexOf ? tray.children.indexOf(tile) : Array.from(tray.children).indexOf(tile), Array.from(tray.children).indexOf(rewind) - 1, 'just before REWIND & RETRY');
  assert.equal(tile.textContent, 'LINE: FULL');
  tile.onclick(); assert.equal(mode, 'off'); assert.equal(tile.textContent, 'LINE: OFF');
  tile.onclick(); assert.equal(tile.textContent, 'LINE: CORNERS');
  tile.onclick(); assert.equal(tile.textContent, 'LINE: FULL');
  assert.deepEqual(saved, [['drivingLine', 'off'], ['drivingLine', 'corner'], ['drivingLine', 'full']], 'the RACE SETTINGS row\'s store key');
  assert.match(tile.getAttribute('aria-label'), /Driving line FULL/);
  // #pm-line is ADVANCED's STEER ASSIST slider: a duplicate id there cut CAR HANDLING out of the arrow-key walk
  const shell = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(shell, /id="pm-drivingline"/, 'the runtime tile id must not collide with a shell id');
});

test('#5743 P4: a second openPhoto while the studio is open keeps the first restore (race stays restorable)', () => {
  const pause={hidden:false};
  const G={paused:false,teamIdx:0,player:{lap:2},track:{def:{name:'Monza'}},$:id=>({pausemenu:pause})[id]};
  ctx.Teams={LIST:[{name:'McLaren'}]}; ctx.Screens=screensStub(G.$);
  let open=false, opens=0, closes=0, back=null; const paused=[];
  const studio={state:()=>({open}),open:(o)=>{if(open)closes++;opens++;open=true;back=o.back;return true;},close:()=>{open=false;closes++;}};
  const deps={source:'race',photoStudio:studio,setPaused:(v,why)=>{paused.push([v,why]);G.paused=v;}};
  assert.equal(ctx.api.openPhoto(G,deps),true);
  assert.equal(ctx.api.openPhoto(G,deps),true,'already open: answered, not reopened');
  assert.equal(opens,1); assert.equal(closes,0);
  assert.deepEqual(paused,[[true,'photo-studio']],'paused once, by the first open');
  open=false; back();
  assert.deepEqual(paused.at(-1),[false,'photo-done'],'the one restore unpauses to what the race had');
});

// AppearanceStudio.scene() is { mode, motion } only: the Home SHOT is homeVariation's (its fixed homeCamera,
// else the visit's pick), on the stored scene and on a Photo SUBJECT override alike (lsp TS2339 on .shot).
test('Home shot comes from the fixed homeCamera on the stored scene and on a Photo subject override', () => {
  const dom = makeDom();
  for (const id of ['photo-studio', 'pmsettings', 'pm-panel-appearance', 'carsetup']) dom.byId(id).hidden = true;
  const begun = [];
  const setupCam = { captureCamera: () => ({}), restoreCamera() {}, beginHome: (mode, o) => { begun.push([mode, o.shot]); return true; },
    endHome() {}, homeState: () => ({}), renderHome: () => true };
  const sandbox = { document: dom.document, MutationObserver: class { observe() {} }, innerWidth: 1440, innerHeight: 900,
    HomeWorld: { create: () => ({ begin: () => true, end() {}, active: () => false, wantsTrack: () => false, needsFrame: () => true, camera: () => null, didRender: () => false, state: () => ({}) }) },
    GarageExperience: { freePane: () => ({ left: 0, right: .6, top: 0, bottom: 1 }) },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => 'on' },
    AppearanceStudio: { scene: () => ({ mode: 'night', motion: 'still' }), homeCamera: () => 'rear', onSceneChange() {} },
    UiLayers: { top: () => null }, SettingsNav: { current: () => 'home' },
    addEventListener() {}, Log: { warn() {} }, setTimeout, Date: { now: () => 0 } };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), local, { filename: absSrc('js/race/mastery-store.js') });
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local, { filename: absSrc('js/ui/experience.js') });
  const G = { $: dom.byId, state: 'menu', setupPreviewOn: false };
  const ui = local.api.create(G, { setupCam, trackReady: () => false, prepareTrack() {} });
  ui.renderHome(1 / 60);
  assert.deepEqual(begun.at(-1), ['night', 'rear'], 'the stored scene draws with the fixed camera');
  assert.equal(dom.byId('overlay').dataset.homeShot, 'rear');
  ui.photoSubject('garage');
  ui.renderHome(1 / 60);
  assert.deepEqual(begun.at(-1), ['garage', 'rear'], 'the Photo subject override keeps the fixed camera');
  assert.equal(ui.state().scene.shot, 'rear');
});

test('a cold Photo launch leaves Settings usable and abandons the launch after navigation', async () => {
  const nodes = { pmsettings: { hidden: false }, carsetup: { hidden: true }, pausemenu: { hidden: true } };
  const G = { state: 'race', paused: true, $: id => nodes[id] };
  let page = 'visual', finish, opens = 0;
  const local = vm.createContext({ SettingsNav: { current: () => page } });
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local, { filename: absSrc('js/ui/experience.js') });
  const studio = { loaded: () => false, ensureLoaded: () => new Promise(resolve => { finish = resolve; }), open: () => ++opens };
  const deps = { source: 'race', photoStudio: studio, setPaused() { assert.fail('race pause state changed'); } };
  const offline = local.api.openPhoto(G, deps);
  finish(false);
  assert.equal(await offline, false);
  assert.equal(nodes.pmsettings.hidden, false);
  const late = local.api.openPhoto(G, deps);
  page = 'home'; finish(true);
  assert.equal(await late, false);
  assert.equal(opens, 0);
});

test('Photo launch restores caller visibility on synchronous and asynchronous errors', async () => {
  for (const open of [() => false, () => Promise.resolve(null), () => Promise.reject(new Error('load failed'))]) {
    const nodes = { pmsettings: { hidden: false }, carsetup: { hidden: true }, pausemenu: { hidden: true } };
    const G = { state:'race', paused:true, teamIdx:0, player:{lap:1}, $: id => nodes[id] };
    const local = vm.createContext({ Teams: { LIST:[{ name:'McLaren' }] }, Screens: screensStub(G.$) });
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
    vm.runInContext(code + ';globalThis.api=UiExperience;', local, { filename: absSrc('js/ui/experience.js') });
    const result = await local.api.openPhoto(G, { source:'race', photoStudio:{ open }, setPaused(value) { G.paused=value; } });
    assert.equal(result, false);
    assert.equal(G.paused, true); assert.equal(nodes.pmsettings.hidden, false); assert.equal(nodes.pausemenu.hidden, true);
  }
});

test('a cold Home garage Photo waits for homeReady, then opens; 20s, navigation and a newer door cancel it', async () => {
  const dom = makeDom();
  const overlay = dom.byId('overlay');
  const settings = dom.byId('pmsettings');
  const garage = dom.byId('carsetup'); garage.hidden = true;
  const pause = dom.byId('pausemenu');
  let now = 0, top = null, page = 'home', waiting = 0, opened = null;
  const queue = [];
  const sandbox = {
    document: dom.document, Teams: { LIST: [{ name: 'McLaren' }] },
    UiLayers: { top: () => top }, SettingsNav: { current: () => page },
    setTimeout(fn) { queue.push(fn); return queue.length; },
    Date: { now: () => now },
    Promise, Log: { warn() {} },
  };
  sandbox.window = sandbox;
  const local = vm.createContext(sandbox);
  loadDom(local);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(code + ';globalThis.api=UiExperience;', local, { filename: absSrc('js/ui/experience.js') });
  const G = { $: dom.byId, state: 'menu', teamIdx: 0, paused: false };
  const deps = () => ({
    source: 'home', trackHome: false, photoStudio: { open(o) { opened = o; return true; }, close() {} },
    onWaiting() { waiting++; },
  });
  const flush = () => { const fn = queue.shift(); assert.ok(fn, 'a garage hold is polling'); fn(); };
  overlay.dataset.homeScene = 'garage';
  // Already drawn: open now, no poll and no waiting note.
  overlay.dataset.homeReady = '1';
  assert.equal(local.api.openPhoto(G, deps()), true);
  assert.equal(opened.source, 'home');
  assert.equal(queue.length, 0);
  assert.equal(waiting, 0);
  assert.equal(settings.hidden, true, 'a ready garage still covers the caller');
  settings.hidden = false; opened = null;
  // Not drawn yet: hold, leave the caller up, then open on the drawn frame.
  delete overlay.dataset.homeReady;
  const pending = local.api.openPhoto(G, deps());
  assert.ok(pending && typeof pending.then === 'function');
  await Promise.resolve();
  assert.equal(settings.hidden, false, 'the menu stays usable while Home draws');
  assert.equal(opened, null);
  overlay.dataset.homeReady = '1';
  flush();
  assert.equal(await pending, true);
  assert.equal(opened.source, 'home');
  assert.equal(waiting, 0);
  settings.hidden = false; opened = null; delete overlay.dataset.homeReady;
  // 20 s with no frame: the track door's note, and the studio stays shut.
  const timed = local.api.openPhoto(G, deps());
  await Promise.resolve();
  now = 20001;
  flush();
  assert.equal(await timed, false);
  assert.equal(waiting, 1);
  assert.equal(opened, null);
  assert.equal(settings.hidden, false);
  waiting = 0; now = 0;
  // Leaving the menu, covering Home, or moving layer/page cancels with no note.
  for (const cancel of [
    () => { G.state = 'race'; },
    () => { overlay.hidden = true; },
    () => { top = 'sheet'; },
    () => { page = 'controls'; },
  ]) {
    const held = local.api.openPhoto(G, deps());
    await Promise.resolve();
    cancel();
    flush();
    assert.equal(await held, false);
    assert.equal(waiting, 0);
    assert.equal(opened, null);
    G.state = 'menu'; overlay.hidden = false; top = null; page = 'home';
  }
  // A newer door supersedes the first hold; only the newer one opens.
  const first = local.api.openPhoto(G, deps());
  await Promise.resolve();
  const second = local.api.openPhoto(G, deps());
  await Promise.resolve();
  flush();
  assert.equal(await first, false);
  overlay.dataset.homeReady = '1';
  flush();
  assert.equal(await second, true);
  assert.equal(waiting, 0);
  // The in-garage PHOTO chip is already on a drawn car: it does not hold.
  settings.hidden = false; opened = null; delete overlay.dataset.homeReady;
  assert.equal(local.api.openPhoto(G, { ...deps(), source: 'garage' }), true);
  assert.equal(queue.length, 0);
  assert.equal(opened.source, 'garage');
  // static and photo never set homeReady. Waiting would time out the shipped title.
  for (const scene of ['static', 'photo']) {
    settings.hidden = false; opened = null; waiting = 0; delete overlay.dataset.homeReady;
    overlay.dataset.homeScene = scene;
    assert.equal(local.api.openPhoto(G, deps()), true);
    assert.equal(queue.length, 0);
    assert.equal(waiting, 0);
    assert.equal(opened.source, 'home');
  }
});

// #11112 (Gemini R13 G577/G551/G584): modals open at the top, settings jumps focus a summary, one <main> each.
const rootFile = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
function layersVm() {
  const nodes = new Map();
  const sheet = (id) => {
    const body = { scrollTop: 0 };
    const node = { id, hidden: true, body, querySelectorAll: (sel) => (sel === '.sheet-body' ? [body] : []) };
    nodes.set(id, node);
    return node;
  };
  const document = { getElementById: (id) => nodes.get(id) || null, querySelectorAll: () => [], addEventListener() {},
    documentElement: {}, body: { classList: { contains: () => false } } };
  const local = { document, getComputedStyle: () => ({ zIndex: 'auto', visibility: 'visible' }), Log: { info() {}, warn() {} },
    MutationObserver: class { observe() {} takeRecords() { return []; } } };
  local.window = local; local.globalThis = local;
  vm.createContext(local);
  vm.runInContext(rootFile('js/ui/layers.js'), local, { filename: absSrc('js/ui/layers.js') });
  return { Screens: local.Screens, sheet };
}
test('#11112 G577: career overlays, #howtoplay and #vsfriend reopen with .sheet-body at scrollTop 0', () => {
  const { Screens, sheet } = layersVm();
  for (const id of ['career', 'career-offers', 'career-history', 'career-guide', 'howtoplay', 'vsfriend']) {
    const el = sheet(id);
    Screens.go(id); el.body.scrollTop = 420;
    Screens.go(id, true); assert.equal(el.body.scrollTop, 420, id + ': hiding keeps the box untouched');
    Screens.go(id); assert.equal(el.body.scrollTop, 0, id + ': reopen starts at the top');
    el.body.scrollTop = 99; Screens.go(id); assert.equal(el.body.scrollTop, 99, id + ': an already-open sheet is not yanked');
  }
  const other = sheet('select'); Screens.go('select'); other.body.scrollTop = 50; Screens.go('select', true); Screens.go('select');
  assert.equal(other.body.scrollTop, 50, 'unlisted screens keep their scroll');
});
test('#11112 G577: every #howtoplay door opens through Screens.go; the lobby resets scroll on open and on each step', () => {
  const game = gameSource(), lobby = rootFile('js/net/lobby.js');
  const show = lobby.slice(lobby.indexOf('function show(step)'), lobby.indexOf('const shownStep'));
  const reset = /Screens\.scrollTop\(e\.screen\)/;
  assert.deepEqual([(game.match(/Screens\.go\("howtoplay"\)/g) || []).length, /els\.howtoplay\.hidden = false/.test(game),
    reset.test(show), /e\.screen\.hidden = false; if \(typeof Screens !== "undefined" && Screens\.scrollTop\) Screens\.scrollTop\(e\.screen\);/.test(lobby),
    /was = shownStep\(e\)[\s\S]*if \(was !== e\[step\] && e\.screen/.test(show)],
    [3, false, true, true, true], 'howtoplay via Screens.go; lobby resets on open and on a step CHANGE only (a re-show keeps the place)');
});
test('#11112: openSettingsPage focuses the fold <summary>, not the <details>', () => {
  const line = gameSource().split('\n').find((l) => l.trim().startsWith('openSettingsPage: (page, fold)'));
  const body = line.slice(line.indexOf('=>') + 2).trim().replace(/,$/, '');
  const summary = { focused: 0, focus() { this.focused++; } };
  const details = { tagName: 'DETAILS', open: false, focused: 0, focus() { this.focused++; }, scrollIntoView() {},
    querySelector: (sel) => (sel === ':scope > summary' ? summary : null) };
  const leaf = { tagName: 'BUTTON', focused: 0, focus() { this.focused++; }, scrollIntoView() {}, parentElement: { tagName: 'DIV' } };
  const fn = vm.runInNewContext(`(page, fold) => ${body}`, { openSettings() {}, settingsNav: { showDirect() {} }, $: (id) => ({ d: details, b: leaf })[id] }, { filename: 'vm-snippet:openSettingsPage' });
  fn('controls', 'd'); fn('controls', 'b');
  assert.deepEqual([details.open, summary.focused, details.focused, leaf.focused], [true, 1, 0, 1], 'the summary takes focus; a non-details target still takes it itself');
});
test('#11112 G551: the tyre-heat drill button and result sit inside the page <main>', () => {
  const html = rootFile('learn/tyre-heat/index.html');
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  assert.deepEqual([(html.match(/<main\b/g) || []).length, ...['lab', 'launch-tyre-heat-drill', 'tyre-heat-drill-result'].map((id) => main.includes(`id="${id}"`))], [1, true, true, true]);
});
test('#11112 G584: #adv-more keeps the native <summary> role', () => {
  const tag = rootFile('index.html').match(/<summary id="adv-more"[^>]*>/)[0];
  assert.doesNotMatch(tag, /\srole=/);
});
test('#11112 G584: the static shell has exactly one <main>, the title #overlay, and screen-regions roots there', () => {
  const html = rootFile('index.html').replace(/<!--[\s\S]*?-->/g, '');
  // The companion's palette (css/screen-arranger.css) must never match the game shell's <main id="overlay"> (review of #11137).
  const css = fs.readdirSync(new URL('../../css/', import.meta.url)).map((f) => rootFile('css/' + f).replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');
  assert.deepEqual([(html.match(/<main\b/g) || []).length, (html.match(/role="main"/g) || []).length,
    /<main id="overlay"[^>]*aria-label="Title menu">/.test(html), /\}, 'main#overlay:not\(\[role="region"\]\)'\);/.test(rootFile('js/ui/screen-regions.js')),
    /<main id="overlay" role="region"/.test(rootFile('overlay.html')), css.match(/main#overlay(?!\[role="region"\])/g)],
    [1, 0, true, true, true, null], 'one <main> (the title #overlay), no role duplicate; the home-style root and every css/ main#overlay skip only the OBS companion\'s main');
});
