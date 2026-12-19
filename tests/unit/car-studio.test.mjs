// Car Studio concepts fit the garage, sit on four tyres and include a steering wheel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, BufferGeometry, DoubleSide, Float32BufferAttribute, FrontSide, Mesh, Raycaster, Vector3 } from '../../vendor/three-0.187.0/three.webgpu.min.js';
import { build, cars, cabinTrim } from '../../car-studio/models.mjs';
import { geometry, fittedModel } from '../../car-studio/garage.mjs';

for (const id of Object.keys(cars)) {
  test(`${id} concept has finite geometry, grounded tyres and an in-cabin wheel`, () => {
    const {root,paint} = build(id);
    const bounds = new Box3().setFromObject(root,true);
    assert.ok(Math.abs(bounds.min.y)<1e-6);
    assert.ok(bounds.max.y>1 && bounds.max.y<1.4);
    assert.ok(bounds.max.z>2.3 && bounds.min.z< -2.3);
    const wheels=[], panels=[];
    root.traverse(m=>{
      if (!m.isMesh) return;
      m.geometry.computeBoundingSphere();
      assert.ok(Number.isFinite(m.geometry.boundingSphere.radius));
      if (m.geometry.type==='LatheGeometry') wheels.push(m);
      if (m.material===paint || m.material?.userData?.paintSkin) panels.push(m);
    });
    assert.equal(wheels.length,4);
    for (const wheel of wheels) assert.ok(Math.abs(new Box3().setFromObject(wheel,true).min.y)<1e-6);
    assert.ok(panels.some(m=>m.geometry.type==='BufferGeometry'));
    const controls = root.children.find(m=>m.userData.steering);
    assert.ok(bounds.containsPoint(controls.position));
    assert.equal(controls.position.x>0,id==='GT');
    const {pos,nrm,col,mat,idx} = geometry(root,{paint:20,carbon:21,rubber:22,metal:23});
    assert.ok(pos.length > 0 && idx.length > 0);
    assert.equal(pos.length,nrm.length);
    assert.equal(pos.length,col.length);
    assert.equal(pos.length,mat.length*3);
    assert.ok(idx.every(n=>Number.isInteger(n) && n>=0 && n<mat.length));
    assert.ok([pos,nrm,col].every(values=>values.every(Number.isFinite)));
  });
}

// Exercise the same indexed meshes and helmet generator that the live renderer receives.
import vm from 'node:vm';
import {fitChassis} from '../../car-studio/native-body.mjs';
import {raceModel} from '../../car-studio/race.mjs';
import {loadElevationRig,makeElevationTrack,runFiles} from '../helpers/camera-rig.mjs';

const context = vm.createContext({});
runFiles(context, ['js/core/log.js','js/core/mat4.js','js/data/teams.js','js/car/parts.js','js/car/car-materials.js','js/car/helmets.js','js/car/car-wheels.js','js/car/cockpit-rig.js',
  'js/car/car-geometry.js','js/car/car-material-shade.js','js/car/car-shade.js',
  'js/car/car-body-geom.js','js/car/car3d.js']);
const api = vm.runInContext('({parts:Parts, teams:Teams.LIST, wheelKit:Car3D, surfaces:CarMaterials.SURFACES, helmets:Helmets, wheels:CarWheels, roll:CockpitRig.cockpitWheelRoll, mul:M4.mulTo})',context);
api.engine={IDLE_RPM:5000,MAX_RPM:15000};
api.speed = v=>v*3.6;

// Cast from the driver to the road and front hubs. The upper tyre shoulders
// should still be visible above the coaming on open-wheel cars.
function checkEnclosure(id,model,interior) {
  const panels=[];
  function panel({pos,idx},transform) {
    const geo=new BufferGeometry();
    geo.setAttribute('position',new Float32BufferAttribute(pos,3));
    geo.setIndex([...idx]);
    const mesh=new Mesh(geo);
    if(transform) mesh.matrixWorld.fromArray(transform(mesh.matrix.elements));
    panels.push(mesh);
  }
  panel(interior);
  if(model.transform) {
    const rig=vm.runInContext('CockpitRig',context);
    rig.init({createMesh:data=>data});
    panel(rig.getCockpitCabin('team',{c1:[1,0,0]}),model.transform);
  }
  const {right,up,forward}=model.seat;
  const eye=new Vector3(right,up,forward);
  const [z,x,y,width]=cars[id].front;
  function blocked(target,limit=Infinity) {
    const ray=new Raycaster(eye,target.clone().sub(eye).normalize(),.04,Math.min(limit,eye.distanceTo(target)-.08));
    return ray.intersectObjects(panels).length>0;
  }
  // Check both shoulder pockets when the driver leans across the seat.
  // The cockpit itself must stop rays to the inboard hub, before a brake
  // duct or suspension link outside the tub can conceal a gap.
  for(const lean of [-.045,0,.045]) {
    eye.set(right+lean,up,forward);
    for(const s of [-1,1]) {
      const label=id+' lean '+lean+' side '+s;
      assert.ok(blocked(new Vector3(s*x,y,z)),label+' front hub hidden');
      assert.ok(blocked(new Vector3(right+s*.17,0,forward+.22)),label+' opaque floor');
      for(const dz of [-.09,0,.09]) {
        const hub=new Vector3(s*(x-width/2),y,z+dz);
        assert.ok(blocked(hub,1.05),label+' opening towards inboard hub at '+dz);
      }
      const crown=new Vector3(s*x,2*y,z);
      assert.equal(blocked(crown),id==='GT',label+' tyre crown visibility');
      assert.ok(!blocked(new Vector3(right+s*.25,up,forward+3)),label+' clear road ahead');
    }
  }
}

for (const id of Object.keys(cars)) {
  test(`${id} races with planted wheels, animated steering, native helmet and live dash`,()=>{
    const model = raceModel(id,api);
    assert.equal(model.drive,handling[id]);
    const calls = [], live = new Set();
    const gfx = {
      createMesh(data) {
        assert.ok(data.pos.length && data.pos.every(Number.isFinite));
        live.add(data);
        return data;
      },
      freeMesh(mesh) { assert.ok(live.delete(mesh)); },
      draw(mesh,mat) { assert.ok(live.has(mesh)); calls.push({mesh,mat:[...mat]}); }
    };
    const car = {speed:0,gear:1,num:16,team:{color:[1,0,0]}};
    const ground = Float32Array.of(1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1);
    const chassis = ground.slice();
    chassis[13] = .05;
    const render = inside => {
      calls.length=0;
      model.draw(gfx,car,chassis,ground,1/60,{},inside,{});
      return calls.slice();
    };
    model.departure(gfx,ground,{},car.team,car,{},3,.2);
    assert.ok(calls.every(call=>call.mat.every(Number.isFinite)));
    const exterior = render(false);
    const helmet = exterior.find(call=>call.mesh.mat.includes(api.surfaces.visor));
    assert.ok(helmet);
    assert.equal(exterior[2].mat[13],Math.fround(cars[id].front[2]));
    assert.equal(exterior[3].mesh,exterior[5].mesh);
    assert.notEqual(exterior[2].mesh,exterior[3].mesh);
    assert.ok(exterior[3].mesh.mat.includes(api.surfaces.rubber));
    car.speed=20;
    const straight=render(false);
    assert.deepEqual(straight[2].mat,exterior[2].mat);
    assert.notDeepEqual(straight[3].mat,exterior[3].mat);
    car.speed=0;
    const seated = render(true);
    assert.ok(!seated.some(call=>call.mesh===helmet.mesh));
    assert.notEqual(seated[0].mesh, exterior[0].mesh);
    checkEnclosure(id,model,seated[0].mesh);
    if (id==='GT') {
      assert.ok(exterior[0].mesh.mat.includes(api.surfaces.glass));
      assert.ok(model.build().mat.includes(api.surfaces.glass));
      assert.ok(!seated[0].mesh.mat.includes(api.surfaces.glass));
    }
    assert.equal(seated.length,id === 'GT' ? 4 : 8);
    assert.equal(!!model.mirror,id === 'GT');
    const bareWheel=seated.at(-3);
    assert.deepEqual(bareWheel.mat,exterior.at(-1).mat);
    assert.ok(bareWheel.mesh.pos.length < exterior.at(-1).mesh.pos.length);
    assert.equal(seated.filter(call=>call.mesh===seated.at(-1).mesh).length,1);
    Object.assign(car,{steerVis:.7,speed:35,gear:4,rpm:15000});
    const rolling = render(false);
    assert.notDeepEqual(rolling[2].mat,exterior[2].mat);
    assert.notDeepEqual(rolling.at(-1).mat,exterior.at(-1).mat);
    const moving = render(true);
    assert.equal(moving.length,seated.length+3);
    assert.equal(moving.at(-5).mesh.mat.length,15*14);
    assert.notEqual(moving.at(-1).mesh,seated.at(-1).mesh);
    assert.notEqual(moving.at(-4).mesh,seated.at(-2).mesh);
    assert.ok(moving.every(call=>call.mat.every(Number.isFinite)));
    assert.equal(model.shadow(gfx),model.build());
    model.release();
    assert.equal(live.size,0);
  });
}

test('cockpit, helmet, bonnet and roof cameras follow the selected seat and reset on F1',()=>{
  const rig = loadElevationRig(), track = makeElevationTrack(()=>0);
  const pose = {att:{isPlayer:true},reduceMotion:true,bankDy:0,carPos:[0,500],carHead:0};
  function eye(mode,seat) {
    return [...rig.vantage(track,mode,500,0,0,0,pose,seat).eye];
  }
  const factory = eye('cockpit');
  for (const id of Object.keys(cars)) {
    const {seat} = raceModel(id,api);
    const [x,y,z] = eye('cockpit',seat);
    assert.ok(Math.abs(x+seat.right)<1e-6 && Math.abs(y-seat.up)<1e-6);
    assert.ok(Math.abs(z-500-seat.forward)<1e-6);
    const helmet = eye('helmet',seat);
    assert.equal(helmet[0],x);
    assert.ok(helmet[2]>z && helmet[2]<z+.1);
    assert.ok(eye('hood',seat)[2]>500);
    assert.ok(eye('tcam',seat)[1]>seat.up);
    assert.deepEqual(eye('cockpit'),factory);
  }
});

for (const id of ['F2','F3']) {
  test(`${id} refreshes the on-track and parked model when fitted parts change`,()=>{
    const team=api.teams.find(t=>t.id==='mercedes');
    const factory=api.parts.getFactorySetup(team);
    let selected=factory, livery={};
    const setup={
      team:()=>team,garageSeat:()=>({num:63}),livery:()=>livery,
      getTeamParts:()=>selected,previewKey:()=>JSON.stringify(selected)
    };
    const fit=fittedModel(raceModel,setup,api,id);
    const stock=fit();
    const parked=stock.build();
    const freed=[];
    const gfx={createMesh:data=>data,freeMesh:mesh=>freed.push(mesh)};
    assert.equal(stock.shadow(gfx),parked);
    assert.equal(fit(),stock);
    assert.equal(freed.length,0);
    for (const [category,option] of Object.entries({
      suspension:'standard',brakes:'standard',tyres:'intermediate',wheels:'aero_disc',aero:'minimal',floor:'stripped'
    })) {
      selected={...factory,[category]:option};
      const model=fit(), data=model.build();
      assert.notEqual(model.key,stock.key);
      assert.ok(data.pos.length!==parked.pos.length || data.pos.some((p,i)=>p!==parked.pos[i]),category);
      assert.ok(data.pos.every(Number.isFinite) && data.nrm.every(Number.isFinite));
      assert.ok(data.idx.every(i=>i>=0 && i<data.mat.length));
      assert.equal(fit(),model);
    }
    assert.equal(freed.length,1);
    assert.equal(freed[0],parked);
    const prev=fit();
    livery={rimTint:'#ff3322'};
    const tinted=fit();
    assert.notEqual(tinted.key,prev.key);
    assert.ok(tinted.build().col.some((c,i)=>c!==prev.build().col[i]));
    tinted.release();
  });
}

test('formula cars derive their cockpit, paint and exterior from the same F1 team without mutating its setup',()=>{
  const team=api.teams.find(t=>t.id==='ferrari');
  const parts=api.parts.getVisualTiers(api.parts.getFactorySetup(team),team);
  const livery={c1:[.78,.02,.12],c2:[1,.98,.92],aeroShape:'fitted'};
  const before=JSON.stringify([parts,livery]);
  const profiles=[];
  for(const id of ['F2','F3']) {
    const builds=[];
    const wheelKit={...api.wheelKit,buildComplete(c1,c2,opts) {
      builds.push(opts);
      assert.deepEqual(c1,livery.c1);
      assert.deepEqual(c2,livery.c2);
      assert.equal(opts.teamId,team.id);
      assert.equal(opts.num,16);
      assert.ok(opts.noDriver && opts.noWheels);
      return api.wheelKit.buildComplete(c1,c2,opts);
    }};
    const model=raceModel(id,{...api,team,num:16,livery,wheelKit},parts);
    assert.deepEqual(builds.map(o=>o.cockpit),[false,true]);
    assert.equal(builds[1].parts,builds[0].parts);
    assert.equal(model.decals.parts,builds[0].parts);
    assert.equal(model.decals.classBody,builds[0].livery.bodyStyle);
    assert.equal(builds[1].livery.bodyStyle,id==='F2' ? 'vantrel' : 'lowline');
    assert.notEqual(builds[0].parts._visual.aero,parts._visual.aero);
    profiles.push(builds[0].parts._visual);
    const matrix=model.transform(Float32Array.of(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1));
    const axles=api.wheelKit.AXLES;
    const fit=fitChassis(id,cars[id],api,builds[0].parts);
    assert.equal(matrix[5],Math.fround(id==='F2'?1.03:1));
    assert.ok(profiles.at(-1).aero.lvl>=1 && profiles.at(-1).aero.lvl<3);
    for(const axle of ['front','rear']) {
      const [z,,y]=cars[id][axle];
      assert.ok(Math.abs(matrix[10]*axles[axle+'Z']+matrix[14]-z)<1e-6);
      const hub=fit.hubPoint(axle==='front'?.69:.67,axles.wheelY,axles[axle+'Z']);
      assert.ok(Math.abs(hub[1]-y)<1e-6);
    }
    assert.equal(JSON.stringify([parts,livery]),before);
    model.release();
  }
  assert.ok(profiles[0].aero.rwBowl < -.1);
  assert.equal(profiles[0].aero.rwPlanes,1);
  assert.equal(profiles[1].aero.rwBowl,0);
  assert.ok(profiles[1].floor.fences <= 2);
  assert.ok(profiles[0].aero.fwCurve > profiles[1].aero.fwCurve);
  assert.ok(profiles[0].engine.undercut>profiles[1].engine.undercut);
});

test('GT kit paint stays FrontSide; lofted skin may be double-sided', () => {
  const { root, paint } = build('GT');
  assert.equal(paint.side, FrontSide);
  let skinDouble = false;
  root.traverse(m => {
    if (!m.isMesh) return;
    if (m.geometry?.type === 'CylinderGeometry' && m.material === paint) {
      assert.equal(m.material.side, FrontSide, 'cylinder using kit paint');
    }
    if (m.material?.userData?.paintSkin) {
      assert.equal(m.material.side, DoubleSide);
      skinDouble = true;
    }
  });
  assert.ok(skinDouble);
  const next = 0x2358eb;
  paint.color.setHex(next);
  root.traverse(m => {
    if (m.isMesh && m.material?.userData?.paintSkin) m.material.color.copy(paint.color);
  });
  root.traverse(m => {
    if (m.isMesh && m.material?.userData?.paintSkin) {
      assert.equal(m.material.color.getHex(), next);
    }
  });
});

test('GT follows team changes and keeps glazing out of the cockpit',()=>{
  let team=api.teams.find(t=>t.id==='ferrari');
  const setup={
    team:()=>team,garageSeat:()=>team.drivers[0],livery:()=>team.livery,
    getTeamParts:()=>api.parts.getFactorySetup(team),previewKey:()=>team.id
  };
  const current=fittedModel(raceModel,setup,api,'GT');
  const first=current();
  assert.equal(first,current());
  const body=first.build();
  assert.ok(body.mat.includes(api.surfaces.glass));
  team=api.teams.find(t=>t.id==='mercedes');
  const next=current();
  assert.notEqual(next.key,first.key);
  const repainted=next.build();
  assert.ok(body.col.some((c,i)=>body.mat[Math.floor(i/3)]===api.surfaces.paint && c!==repainted.col[i]));
  next.release();
});

test('2025 F3 tyres have 640 mm outside diameter and the F2 wheel fits both cars',()=>{
  const {front,rear,rim}=cars.F3;
  assert.deepEqual([front[2],rear[2],front[3],rear[3],rim],[.32,.32,.25,.29,16]);
  const wheel=id=>build(id,{race:true}).root.children.find(o=>o.userData.steering);
  const f2=wheel('F2'), f3=wheel('F3');
  assert.deepEqual(geometry(f2,api.surfaces).pos,geometry(f3,api.surfaces).pos);
});

import {profiles} from '../../car-studio/profiles.mjs';

function garageStore() {
  const saved=new Map();
  return {rev:0,get:(k,d)=>saved.get(k)??d,
    set(k,v){ saved.set(k,v); this.rev++; return true; },
    keyRevision(){return this.rev;}};
}

test('native livery save, fit, draft and deletion stay with the model and team',()=>{
  const store=garageStore();
  const ctx=vm.createContext({});
  runFiles(ctx,['js/car/liveries.js','js/car/custom-liveries.js']);
  const custom=vm.runInContext('CustomLiveries',ctx);
  const team=api.teams.find(t=>t.id==='ferrari');
  const open=model=>custom.create({store,model});
  const ids=['','F2','F3','GT'];
  for (const [i,id] of ids.entries()) {
    const paint=open(id);
    assert.equal(paint.getLiveryId(team.id),'default');
    assert.equal(paint.getCustomLiveries(team.id).length,0);
    const liv={id:'custom_one',name:id||'F1',c1:[i/4,.2,.1],c2:[.2,.3,.5]};
    assert.ok(paint.saveAndFitLivery(team.id,null,liv).ok);
    assert.equal(paint.getLiveryId('mercedes'),'default');
  }
  for (const [i,id] of ids.entries()) {
    const paint=open(id);
    assert.equal(paint.getCustomLiveries(team.id)[0].name,id||'F1');
    assert.equal(paint.resolveLivery(team).c1[0],i/4);
    paint.livDraftOverride={teamId:team.id,liv:{id:'draft',c1:[1,0,0],c2:[0,1,0]}};
    assert.equal(paint.resolveLivery(team).id,'draft');
    assert.equal(open(id).resolveLivery(team).id,'custom_one');
  }
  assert.ok(open('F3').removeCustomLivery(team.id,'custom_one'));
  assert.equal(open('F3').getLiveryId(team.id),'default');
  for (const id of ['','F2','GT']) assert.equal(open(id).getLiveryId(team.id),'custom_one');
});

test('class hardware reloads independently and invalidates a parked and playable build',()=>{
  const store=garageStore(), designs=profiles(store);
  const team=api.teams.find(t=>t.id==='mercedes');
  const parts=api.parts.getFactorySetup(team), original=JSON.stringify(parts);
  const setup={profiles:designs,team:()=>team,garageSeat:()=>team.drivers[0],
    getTeamParts:()=>parts,previewKey:()=>team.id,livery:()=>team.livery};
  for (const id of ['F2','F3','GT']) {
    const current=fittedModel(raceModel,setup,api,id);
    const standard=current();
    assert.equal(designs.read(id,team.id).front,'standard');
    designs.change(id,team.id,{front:'sprint',rear:'sprint',body:'endurance',trim:'lime',band:'red',rim:'gold'});
    const next=current();
    assert.notEqual(next.key,standard.key);
    assert.equal(current(),next);
    assert.equal(profiles(store).read(id,team.id).trim,'lime');
    assert.equal(designs.read(id,'ferrari').front,'standard');
    assert.notDeepEqual(next.build().pos,standard.build().pos);
    assert.ok(next.build().pos.every(Number.isFinite));
    next.release();
  }
  designs.change('GT',team.id,null);
  assert.equal(designs.read('GT',team.id).trim,'standard');
  assert.equal(designs.read('F2',team.id).trim,'lime');
  store.set('carDesign.F3.mercedes',{front:'bad',rim:42});
  assert.equal(designs.read('F3',team.id).front,'standard');
  assert.equal(designs.read('F3',team.id).rim,'standard');
  assert.equal(JSON.stringify(parts),original);
});

import {handling} from '../../car-studio/handling.mjs';

test('six-speed class gearboxes follow pace and retain working shift lights',()=>{
  for (const drive of Object.values(handling)) {
    for (const top of [32,72,96]) {
      assert.equal(drive.high(0,top),0);
      for(let g=1;g<=6;g++){
        const speed=drive.high(g,top);
        assert.ok(speed>drive.high(g-1,top));
        assert.equal(drive.gear(speed,top),g);
        assert.equal(drive.gear(speed+.1,top),Math.min(6,g+1));
        assert.equal(drive.rpm({gear:g,speed},top,5000,15000),15000);
        assert.ok(drive.pull({gear:g,speed,shiftT:.02},top)<.2);
      }
      assert.ok(drive.brakeLoad(top,top,1)>drive.brakeLoad(0,top,1));
      assert.ok(drive.brakeLoad(top,top,1)>drive.brakeLoad(top,top,.5));
    }
    const build=drive.fit({speed:1,accel:1,braking:1,cornering:1});
    assert.equal(build.drive,drive);
    assert.equal(structuredClone(build).drive,undefined);
  }
});

test('Formula trim changes the padded liner and column without moving the driver opening',()=>{
  for (const id of ['F2','F3']) {
    const bake=trim=>geometry(cabinTrim(id,undefined,{trim}),api.surfaces);
    const standard=bake('standard');
    for(const trim of ['ice','ember','lime']) {
      const custom=bake(trim);
      assert.deepEqual(custom.pos,standard.pos);
      assert.notDeepEqual(custom.col,standard.col);
      assert.ok(custom.nrm.every(Number.isFinite));
    }
  }
});

// occupy() is the first-person entry js/car/car-draw.js calls every cockpit / helmet frame for a class car.
// It read a `transform` binding that did not exist, so every class car (F2 / F3 / GT) threw ReferenceError there.
for (const id of Object.keys(cars)) {
  test(`${id} first-person occupy seals the fitted cabin and hands the lens its matrix`,()=>{
    const model = raceModel(id,api);
    const drawn = [], lens = [], kinds = [], cabinMesh = {cabin:true};
    const gfx = {createMesh:data=>data, freeMesh() {}, draw(mesh,mat) { drawn.push({mesh,mat:[...mat]}); }};
    const car = {speed:0,gear:1,num:16,team:{color:[1,0,0]}};
    const base = Float32Array.of(1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1);
    const had = Object.hasOwn(globalThis,'CockpitOpts'), prev = globalThis.CockpitOpts;
    globalThis.CockpitOpts = {interior:()=>'classic'};
    try {
      model.occupy(gfx,car,base,1/60,{},{},{},kind=>{ kinds.push(kind); return cabinMesh; },(fit,mirror)=>lens.push({fit:[...fit],mirror}));
    } finally {
      if (had) globalThis.CockpitOpts = prev; else delete globalThis.CockpitOpts;
    }
    const fitted = model.transform ? [...model.transform(base)] : [...base];
    assert.equal(lens.length,1,'the mirror lens is drawn once');
    assert.deepEqual(lens[0].fit,fitted,'the lens rides the fitted cabin');
    assert.equal(lens[0].mirror,model.mirror);
    if (model.transform) {
      assert.deepEqual(kinds,['team'],'the classic interior uses the team cabin');
      assert.equal(drawn[0].mesh,cabinMesh,'the F1 tub seals the footwell first');
      assert.deepEqual(drawn[0].mat,fitted);
      assert.ok(drawn.length>1,"then the class car's own draw");
    } else {
      assert.deepEqual(kinds,[],'an unfitted car draws no F1 cabin');
      assert.ok(drawn.length>0);
    }
  });
}
