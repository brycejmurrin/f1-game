import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

const read = (file) => fs.readFileSync(new URL("../../" + file, import.meta.url), "utf8");
function setup(disk = new Map()) {
  const dom = makeDom(), mutations = [], delivered = [], disposed = [];
  const race = { paused: true, clock: 122.5, camera: "chase", input: "tilt" };
  const store = { raw: (key) => disk.get(key), rawSet: (key,val) => disk.set(key,val), get: (_,val) => val };
  const ctx = vm.createContext({ GameStore: {store}, location: {search:""}, Log: {info(){},warn(){}},
    // Index 0 is the shipped garage default (Mercedes); keep a McLaren at 2
    // so older call-site assumptions in the harness still resolve.
    Teams: { LIST: [
      {id:"mercedes",color:[0,.5,.5],color2:[.05,.05,.08]},
      null,
      {id:"mclaren",color:[1,.3,0],color2:[.1,.1,.1]},
    ] },
    Liveries: {forTeam: (team) => [{c1:team.color,c2:team.color2}]}, AppearanceOpts: {units:()=>"mph"},
    MutationObserver: class { constructor(fn){mutations.push(fn);} observe(){} }, race });
  vm.runInContext(read("js/camera/cockpit-opts.js") + ";this.opts=CockpitOpts",ctx, { filename: absSrc("js/camera/cockpit-opts.js") });
  vm.runInContext(read("js/car/car-materials.js") + ";this.materials=CarMaterials",ctx, { filename: absSrc("js/car/car-materials.js") });
  vm.runInContext(read("js/camera/cockpit-finishes.js") + ";this.finishes=CockpitFinishes",ctx, { filename: absSrc("js/camera/cockpit-finishes.js") });
  ctx.document = dom.document; ctx.window = ctx;
  const create = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = create(tag); el.ownerDocument = dom.document;
    if (tag === "iframe") el.contentWindow = {CockpitPreviewFrame:{set:(state)=>delivered.push(state),dispose:()=>disposed.push(el)}};
    return el;
  };
  loadDom(ctx);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(read("js/camera/cockpit-preview.js") + ";this.preview=CockpitPreview",ctx, { filename: absSrc("js/camera/cockpit-preview.js") });
  const fold = create("details"); fold.open=true; dom.body.appendChild(fold);
  const host = create("div"); host.ownerDocument=dom.document; fold.appendChild(host);
  const api = ctx.preview.mount(host);
  return {ctx,disk,dom,host,fold,api,mutations,delivered,disposed,race};
}

test("preview open, angle changes and close preserve race state and custom saved choices", () => {
  const s=setup(), {opts}=s.ctx;
  opts.setWheel("yoke"); opts.setBody("wide"); opts.setInterior("suede"); opts.setSeat("low"); opts.setHalo("slim");
  const beforeDisk=[...s.disk], beforeRace={...s.race};
  s.api.open(); const frame=s.host.querySelector("iframe"); frame.onload();
  assert.equal(frame.src,"cockpit-view.html?cockpitpreview=1");
  assert.equal(s.delivered.at(-1).wheel,"yoke"); assert.equal(s.delivered.at(-1).units,"mph");
  for (const button of s.host.querySelector("#ckpreview-angles").querySelectorAll("button").filter(b => b.dataset.angle)) button.onclick();
  assert.equal(s.delivered.at(-1).angle,"above");
  const editor=s.dom.document.body.appendChild(s.dom.makeElement("dialog","screen-arranger"));
  s.dom.document._listeners.get("keydown")[0]({key:"Escape",target:editor});
  assert.equal(s.host.querySelector("iframe"),frame,"closing the arranger retains the player’s live cockpit preview");
  s.api.close(true);
  assert.equal(s.disposed.length,1); assert.equal(s.host.querySelector("iframe"),null);
  assert.deepEqual([...s.disk],beforeDisk); assert.deepEqual(s.race,beforeRace);
  assert.equal(s.dom.document.activeElement.id,"pm-ckpreview");
});

test("changing options and coordinated presets repaints the same iframe and remains persisted after close", () => {
  const s=setup(); s.api.open(); const frame=s.host.querySelector("iframe"); frame.onload();
  s.ctx.opts.setPreset("historic");
  assert.equal(s.host.querySelector("iframe"),frame);
  assert.equal(s.delivered.at(-1).wheel,"round"); assert.equal(s.delivered.at(-1).halo,0);
  s.api.close(); s.api.open();
  assert.equal(s.delivered.at(-1).interior,"classic"); assert.equal(s.ctx.opts.preset(),"historic");
  s.ctx.opts.setPreset("modern"); assert.equal(s.delivered.at(-1).body,"sculpted");
});

test("collapse and Escape dispose the frame, stale load callbacks cannot reopen it, mount is idempotent", () => {
  const s=setup(); assert.equal(s.ctx.preview.mount(s.host),null);
  s.api.open(); const old=s.host.querySelector("iframe"), oldLoad=old.onload;
  s.fold.open=false; s.mutations[0](); assert.equal(s.disposed.length,1);
  const count=s.delivered.length; oldLoad(); assert.equal(s.delivered.length,count);
  s.fold.open=true; s.api.open();
  const event={key:"Escape",preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}};
  s.dom.document._listeners.get("keydown")[0](event);
  assert.equal(event.prevented,true); assert.equal(event.stopped,true); assert.equal(s.disposed.length,2);
});

test("bound player car reader supplies exact paint and parts without a settings write", () => {
  const s=setup(), car={teamId:"ferrari",livery:{c1:[.8,0,0],c2:[.1,.1,.1]},parts:{aero:4},units:"kmh"};
  s.ctx.preview.bind(()=>car); const state=s.ctx.preview.snapshot("rear");
  assert.equal(state.livery,car.livery); assert.equal(state.parts,car.parts); assert.equal(state.teamId,"ferrari");
  assert.equal(state.angle,"rear"); assert.equal(s.disk.size,0);
});

test("finish changes repaint the existing preview with independent resolved body, halo and wheel choices", () => {
  const s = setup(), f = s.ctx.finishes, m = s.ctx.materials;
  const liv = Object.freeze({ c1: [0.8, 0.1, 0.1], c2: [0.1, 0.1, 0.1], finish: "satin", noseFinish: "brushed", haloFinish: "carbon" });
  const car = { teamId: "ferrari", livery: liv, parts: { aero: 4 }, units: "kmh" }, original = JSON.stringify(car), beforeRace = { ...s.race };
  s.ctx.preview.bind(() => car);
  s.api.open(); const frame = s.host.querySelector("iframe"); frame.onload();
  const first = s.delivered.at(-1);
  assert.equal(first.livery, liv); assert.equal(first.cockpitLivery, liv);
  assert.equal(first.cockpitHalo.surface, m.FINISH_SURFACE.carbon);
  assert.equal(first.wheelFinish, "carbon");
  const count = s.delivered.length;
  f.set("body", "matte");
  let state = s.delivered.at(-1);
  assert.equal(s.delivered.length, count + 1, "a finish change triggers the subscribed preview update");
  assert.equal(s.host.querySelector("iframe"), frame);
  assert.equal(state.cockpitLivery.finish, "matte");
  assert.equal(state.cockpitLivery.noseFinish, "matte");
  assert.equal(state.cockpitHalo.surface, m.FINISH_SURFACE.carbon, "body override does not replace inherited halo finish");
  assert.equal(state.livery, liv, "original livery remains available for independent wheel paint");
  f.set("halo", "chrome"); f.set("wheel", "livery");
  state = s.delivered.at(-1);
  assert.equal(state.cockpitLivery.finish, "matte");
  assert.equal(state.cockpitHalo.surface, m.FINISH_SURFACE.chrome);
  assert.equal(state.wheelFinish, "livery");
  assert.equal(state.parts, car.parts);
  assert.equal(JSON.stringify(car), original);
  assert.deepEqual(s.race, beforeRace);
  const persisted = [...s.disk];
  s.api.close(); s.api.open(); s.host.querySelector("iframe").onload();
  assert.equal(s.delivered.at(-1).wheelFinish, "livery");
  assert.equal(s.delivered.at(-1).cockpitHalo.surface, m.FINISH_SURFACE.chrome);
  assert.deepEqual([...s.disk], persisted, "opening and closing do not write settings");
  const reloaded = setup(s.disk);
  reloaded.ctx.preview.bind(() => car);
  const restored = reloaded.ctx.preview.snapshot("front");
  assert.equal(restored.wheelFinish, "livery");
  assert.equal(restored.cockpitLivery.finish, "matte");
  assert.equal(restored.cockpitHalo.surface, m.FINISH_SURFACE.chrome);
  assert.deepEqual(reloaded.race, beforeRace);
});

// #11118: cockpit-view.html opened on its own boots its frame (path match, late eval) and seeds a default view;
// inside the settings iframe (self !== top) the parent's set() stays the only writer.
{
  const { readFileSync } = await import("node:fs");
  const { default: vmod } = await import("node:vm");
  const { join } = await import("node:path");
  const { ROOT } = await import("../helpers/root.mjs");
  const { absSrc: abs } = await import("../helpers/abs-src.mjs");
  const frameBoot = ({ top, search = "", path = "/cockpit-view.html", readyState = "complete" }) => {
    const seen = [], listeners = [], el = () => ({ hidden: false, style: {}, addEventListener() {} });
    const els = { view: el(), hud: el(), tip: el(), err: el() };
    const ctx = vmod.createContext({
      document: { readyState, getElementById: (id) => els[id] || null, addEventListener: (t) => listeners.push(t) },
      location: { search, pathname: path }, addEventListener() {}, removeEventListener() {}, Float32Array,
      M4: { ident: () => new Float32Array(16) }, GLX: { init: () => true }, CarMesh: { init() {} },
      Teams: { LIST: [{ id: "a" }, { id: "b" }, { id: "c" }] }, Liveries: { forTeam: (t) => [{ id: t.id + "-l" }] },
    });
    ctx.window = ctx; ctx.self = ctx; ctx.top = top ? ctx : {};
    let frame = null;
    Object.defineProperty(ctx, "CockpitPreviewFrame", { get: () => frame, set(v) { frame = v; v.set = (s) => seen.push(s); } });
    vmod.runInContext(readFileSync(join(ROOT, "js/camera/cockpit-preview.js"), "utf8"), ctx, { filename: abs("js/camera/cockpit-preview.js") });
    return { seen, listeners, booted: !!frame };
  };
  test("cockpit-view.html on its own seeds a default front view", () => {
    const a = frameBoot({ top: true });
    assert.equal(a.booted, true, "the path alone boots the frame, after DOMContentLoaded too");
    assert.equal(a.seen.length, 1);
    assert.equal(a.seen[0].teamId, "c"); assert.equal(a.seen[0].livery.id, "c-l"); assert.equal(a.seen[0].angle, "front");
  });
  test("the embedded frame is not seeded, and a loading or interactive page waits for DOMContentLoaded", () => {
    const f = frameBoot({ top: false, search: "?cockpitpreview=1" });
    assert.equal(f.booted, true); assert.equal(f.seen.length, 0, "the parent's set() is the only writer");
    const l = frameBoot({ top: true, readyState: "loading" });
    assert.equal(l.booted, false); assert.deepEqual(l.listeners, ["DOMContentLoaded"]);
    const d = frameBoot({ top: true, readyState: "interactive" });   // a defer script: later defer scripts not yet run
    assert.equal(d.booted, false, "booted before the later defer scripts"); assert.deepEqual(d.listeners, ["DOMContentLoaded"]);
    assert.equal(frameBoot({ top: true, path: "/index.html" }).booted, false, "the game shell never boots the frame");
  });
}

// #12955: an F2/F3 wheel sends its trim/grip/dash profile, so the frame draws the race's class wheel (CockpitRig).
test("an F2 / F3 wheel pick sends its dressing profile and repaints on a change", () => {
  const s=setup(); s.api.open(); s.host.querySelector("iframe").onload();
  s.ctx.opts.setWheel("f2");
  assert.equal(s.delivered.at(-1).wheel,"f2");
  assert.equal(s.delivered.at(-1).wheelProfile.key,"standard|standard|standard");
  const n=s.delivered.length;
  s.ctx.opts.setWheel("f3");
  assert.ok(s.delivered.length>n);
  assert.equal(s.delivered.at(-1).wheel,"f3");
});

// #14202: the preview frame takes the rim in the garage's order (tint, WHEELS rim, brakes rim) through
// CarWheels.rimOf; it used to skip the WHEELS part, so a wheels rim with no brakes rim drew the default.
test("the preview frame passes the WHEELS part's rim when the brakes carry none", async () => {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { ROOT } = await import("../helpers/root.mjs");
  const el = () => ({ hidden: false, style: {}, addEventListener() {} });
  const els = { view: el(), hud: el(), tip: el(), err: el() };
  const rims = [], STOP = new Error("stop after the wheel build");
  const ctx = vm.createContext({
    document: { readyState: "complete", getElementById: (id) => els[id] || null, addEventListener() {} },
    location: { search: "?cockpitpreview=1", pathname: "/cockpit-view.html" }, addEventListener() {}, removeEventListener() {},
    Float32Array, Math, JSON, Object, Array, WeakMap,
    M4: { ident: () => new Float32Array(16) },
    GLX: { init: () => true, resize() {}, freeMesh() {}, createMesh: (m) => m },
    CarMesh: { init() {} },
    Car3D: { build: () => ({}), TYRE_BAND: [0, [1, 1, 1]], BRAKE_CALIPER: [0, [1, 0, 0]],
             buildWheelLayers: (r, band, cal, rim) => { rims.push(rim); throw STOP; } },
  });
  ctx.window = ctx; ctx.self = ctx; ctx.top = {};
  for (const f of ["js/car/car-wheels.js", "js/camera/cockpit-preview.js"])
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const GOLD = [0.9, 0.7, 0.1], BRONZE = [0.5, 0.3, 0.1];
  const send = (visual) => {
    const s = { teamId: "a", livery: { c1: [1, 0, 0], c2: [0, 0, 0] }, parts: { tyres: 1, brakes: 1, _visual: visual },
                body: "standard", halo: 2, layout: {} };
    assert.throws(() => ctx.CockpitPreviewFrame.set(s), (e) => e === STOP);
  };
  send({ wheels: { rim: GOLD } });
  assert.deepEqual(rims.at(-1), GOLD, "the WHEELS rim reaches the preview's wheel build");
  send({ wheels: { rim: GOLD }, brakes: { rim: BRONZE } });
  assert.deepEqual(rims.at(-1), GOLD, "WHEELS outranks BRAKES, the garage's order");
  send({ brakes: { rim: BRONZE } });
  assert.deepEqual(rims.at(-1), BRONZE, "no WHEELS rim falls back to the brakes rim");
});
