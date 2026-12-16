import {handling} from './handling.mjs';
import {Matrix4} from '../vendor/three-0.187.0/three.webgpu.min.js';
import {build, cars, cabinTrim} from './models.mjs';
import {classParts} from './native-parts.mjs';
import {fitChassis} from './native-body.mjs';
import {runningGear,attach} from './running-gear.mjs';
import {driver} from './driver.mjs';
import {geometry} from './garage.mjs';

// Race coordinates use +X right, while the model viewer looks down +Z with
// +X left. Mirror local meshes once, including their winding and digit faces.
function bake(group, surfaces, exterior=false) {
  const data = geometry(group,surfaces,exterior);
  for (let i=0; i<data.pos.length; i+=3) {
    data.pos[i] *= -1;
    data.nrm[i] *= -1;
  }
  for (let i=0; i<data.idx.length; i+=3) {
    const a = data.idx[i];
    data.idx[i] = data.idx[i+1];
    data.idx[i+1] = a;
  }
  return data;
}

export function raceModel(id, api, parts) {
  const {surfaces,helmets,wheels,roll,mul,speed} = api;
  const spec = cars[id];
  const tiers=classParts(id,parts,api.profile);
  const fit=id==='GT' ? null : fitChassis(id,spec,api,tiers);
  // Reuse the renderer’s isolated livery path for the class-specific sponsor
  // atlas. A bounded per-team prefix entry keeps the F1 and AI caches intact.
  if (fit?.decals.classLivery && api.team) {
    const peerLivery=fit.decals.classLivery;
    const peerKey=api.team.id+'~'+id;
    const peerTag='~'+id+'-'+peerLivery.id;
    fit.decals.classTeam={...api.team,peerLivery,peerKey,peerTag,classPaint:true};
  }
  const eye=fit?.point(.82,-.20);
  const seat = id === 'GT'
    ? {right:-.355, up:1.043, forward:-.23, hood:.98, roof:1.65, back:.68, drop:2.3}
    : {right:0, up:eye[1], forward:eye[2], hood:.55, roof:1.38, back:1.17, drop:3.55};
  const tint=api.livery?.c1 ?? api.team?.color;
  const accent=api.livery?.c2 ?? api.team?.color2;
  const {root,dash} = build(id,{race:true,column:fit?.point(.68,.26),paint:tint,accent,profile:api.profile,livery:api.livery});
  const suit=tint ? tint.reduce((c,x)=>c*256+Math.round(Math.max(0,Math.min(x,1))*255),0) : spec.paint;
  const {body,head,hands} = driver(id,suit,fit);
  const steering = root.children.find(o=>o.userData.steering);
  const parked = bake(root,surfaces,true);
  const exterior=fit?.shell(false);
  if (fit) attach(parked,exterior);
  root.remove(steering);
  // Both first-person views share the unoccupied cabin and bare wheel.
  const cabin=fit ? fit.shell(true) : bake(root,surfaces);
  attach(cabin,bake(cabinTrim(id,fit?.transform,api.profile),surfaces));
  root.add(body);
  const shell = bake(root,surfaces,true);
  if (fit) attach(shell,exterior);
  const meshes = new Map();
  let backend, driverCar, lid, front=0, rear=0;
  const local = new Matrix4(), column = new Matrix4();
  const world = new Float32Array(16), hub = new Float32Array(16);
  const digits = new Float32Array(16);
  const wheelPaint = {doubleSided:true};
  const display = {emissive:1, doubleSided:true};
  const offsets = dash.slots.map(({x,y,z,size}) =>
    new Matrix4().makeScale(size,size,size).setPosition(-x,y,z).elements);

  // Bake about the steering column origin.
  function moving(group) {
    const {x,y,z} = group.position;
    const tilt = group.rotation.x;
    group.position.set(0,0,0);
    group.rotation.set(0,0,0);
    return {x:-x,y,z,tilt,data:bake(group,surfaces)};
  }
  const axles = runningGear(api,id,spec,parked,parts);
  const controls = moving(steering);
  steering.add(hands);
  const outsideWheel = bake(steering,surfaces);
  const lights = dash.lights.map(g=>bake(g,surfaces));
  const glyphs = dash.digits.map(g=>bake(g,surfaces));

  function release() {
    for (const mesh of meshes.values()) backend.freeMesh(mesh);
    meshes.clear();
    driverCar = backend = lid = null;
  }
  function upload(gfx,data) {
    if (backend !== gfx) { release(); backend = gfx; }
    let mesh = meshes.get(data);
    if (!mesh) {
      mesh = gfx.createMesh(data);
      if (mesh) meshes.set(data,mesh);
    }
    return mesh;
  }
  function helmet(c,livery) {
    if (driverCar === c && c !== leaving) return lid;
    if (c === leaving && driverCar?.team === c.team && driverCar.num === c.num) return lid;
    if (lid && meshes.has(lid)) {
      backend.freeMesh(meshes.get(lid));
      meshes.delete(lid);
    }
    const {team,num} = c;
    const design = helmets.styled(helmets.designFor(num,team.color,team.id === "legends" ? api.legendCode?.() : undefined),
      livery.helmetStyle,livery.helmetBase,livery.helmetAccent);
    const {x,y,z} = head.position;
    lid = helmets.build({pos:[],nrm:[],col:[],idx:[],mat:[]},-x,y,z,design,
      {paint:surfaces.paint,glass:surfaces.visor});
    driverCar = c === leaving ? {...c} : c;
    return lid;
  }

  // The garage consumes metres travelled from its animation, not race time.
  const leaving = {};
  function departure(gfx,base,paint,team,seat,livery,distance,steer) {
    leaving.team = team;
    leaving.num = seat?.num;
    leaving.steerVis = steer/.36;
    front = rear = distance/spec.front[2];
    draw(gfx,leaving,base,base,0,paint,false,livery);
  }

  function draw(gfx,c,base,ground,dt,paint,inside,livery) {
    gfx.draw(upload(gfx,inside ? cabin : shell),base,paint);
    if (!inside) gfx.draw(upload(gfx,helmet(c,api.livery ?? livery)),base,paint);
    const steer = Math.max(-1,Math.min(1,c.steerVis || 0));
    const phase = wheels.phaseStep(c.speed,dt,spec.front[2],c.wheelLock || 0);
    front = wheels.wrapPhase(front+phase.front);
    rear = wheels.wrapPhase(rear+phase.rear);
    if (Object.getPrototypeOf(wheelPaint)!==paint) Object.setPrototypeOf(wheelPaint,paint);
    for (const axle of axles) {
      if (inside && (!fit || !axle.front)) continue;
      local.makeRotationY(axle.front ? steer*.36 : 0).setPosition(axle.x,axle.y,axle.z);
      mul(world,ground,local.elements);
      gfx.draw(upload(gfx,axle.fixed),world,wheelPaint);
      local.multiply(column.makeRotationX(axle.front ? front : rear));
      mul(world,ground,local.elements);
      gfx.draw(upload(gfx,axle.rotating),world,wheelPaint);
    }
    // The hands and screen ride the tilted column. Keep the wrists within
    // reach of the seated driver's forearms even at full steering lock.
    local.makeRotationX(controls.tilt).multiply(column.makeRotationZ(roll(steer)*.22))
      .setPosition(controls.x,controls.y,controls.z);
    mul(hub,base,local.elements);
    gfx.draw(upload(gfx,inside ? controls.data : outsideWheel),hub,paint);
    if (!inside) return;
    const {IDLE_RPM, MAX_RPM}=api.engine;
    const rpm=((c.rpm || IDLE_RPM)-IDLE_RPM)/(MAX_RPM-IDLE_RPM);
    const count=Math.min(15,Math.round(15*rpm));
    if (count>0) gfx.draw(upload(gfx,lights[count-1]),hub,display);
    const v = Math.max(0,Math.min(999,Math.round(speed(c.speed))));
    for (let i=0; i<4; i++) {
      if ((i===1 && v<100) || (i===2 && v<10)) continue;
      const n = i===0 ? (c.speed < -.1 ? 11 : c.gear || 10) : Math.floor(v/10**(3-i))%10;
      mul(digits,hub,offsets[i]);
      gfx.draw(upload(gfx,glyphs[n] || glyphs[10]),digits,display);
    }
  }
  // Rear-view panel sits 1 mm ahead of the GT mirror backing, facing the seat.
  const mirror=fit ? null : [[[-.139,1.07,.154],[.139,1.07,.154],[.139,1.132,.154],[-.139,1.132,.154]]];
  return {id,drive:handling[id],seat,mirror,decals:fit?.decals,transform:fit?.transform,key:'concept/'+id,build:()=>parked,draw,departure,release,shadow:gfx=>upload(gfx,parked)};
}
