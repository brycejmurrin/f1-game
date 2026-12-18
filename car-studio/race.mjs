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

// The wheel's instrument meshes: shift lights, gear and speed glyphs, unit-labelled last digits.
function gauges(dash, surfaces) {
  const glyphs = dash.digits.map(g=>bake(g,surfaces));
  // The units digit is always lit. Combine it with the label so a live
  // unit change needs neither a wheel rebuild nor an extra draw call.
  function labelledDigits(label) {
    const type=bake(label,surfaces);
    return glyphs.slice(0,10).map(g=>{
      const copy={pos:[],nrm:[],idx:[],mat:[],col:[]};
      attach(copy,g);
      attach(copy,type);
      return copy;
    });
  }
  return {lights:dash.lights.map(g=>bake(g,surfaces)), glyphs, gears:dash.gears.map(g=>bake(g,surfaces)),
    metric:labelledDigits(dash.units.KPH), imperial:labelledDigits(dash.units.MPH),
    offsets:dash.slots.map(({x,y,z,size}) => new Matrix4().makeScale(size,size,size).setPosition(-x,y,z).elements)};
}
// s: rpm 0..1, v the shown speed 0..999, gear (10 neutral, 11 reverse), mph.
const digitHub = new Float32Array(16);
function drawGauges(gfx, upload, g, mul, hub, display, s) {
  const count=Math.min(15,Math.round(15*s.rpm));
  if (count>0) gfx.draw(upload(gfx,g.lights[count-1]),hub,display);
  const v=s.v, last=s.mph ? g.imperial : g.metric;
  for (let i=0; i<4; i++) {
    if ((i===1 && v<100) || (i===2 && v<10)) continue;
    const n = i===0 ? s.gear : Math.floor(v/10**(3-i))%10;
    mul(digitHub,hub,g.offsets[i]);
    const bank=i===0 ? g.gears : i===3 ? last : g.glyphs;
    gfx.draw(upload(gfx,bank[n] || g.gears[10]),digitHub,display);
  }
}

// THE F1 COCKPIT'S F2 / F3 WHEEL (#12955, CockpitRig.classWheel): the class wheel alone, baked about its hub
// with no column tilt, and its live instruments. The caller supplies the hub matrix and the readouts.
export function cockpitWheel(id, {surfaces, profile}) {
  const {root,dash} = build(id,{race:true,column:[0,0,0],profile});
  const steering = root.children.find(o=>o.userData.steering);
  steering.rotation.set(0,0,0);
  const data = bake(steering,surfaces), g = gauges(dash,surfaces);
  const meshes = new Map();
  let backend = null;
  function release() {
    for (const mesh of meshes.values()) backend.freeMesh(mesh);
    meshes.clear();
    backend = null;
  }
  function upload(gfx,d) {
    if (backend !== gfx) { if (backend) release(); backend = gfx; }
    let mesh = meshes.get(d);
    if (!mesh) {
      mesh = gfx.createMesh(d);
      if (mesh) meshes.set(d,mesh);
    }
    return mesh;
  }
  return {id, data, release, draw(gfx, hub, paint, display, mul, s) {
    gfx.draw(upload(gfx,data),hub,paint);
    drawGauges(gfx,upload,g,mul,hub,display,s);
  }};
}

export function raceModel(id, api, parts) {
  const {surfaces,helmets,wheels,roll,mul,speed,rival=false} = api;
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
  const {root,dash} = build(id,{race:true,rival,column:fit?.point(.68,.26),paint:tint,accent,profile:api.profile,livery:api.livery});
  const suit=tint ? tint.reduce((c,x)=>c*256+Math.round(Math.max(0,Math.min(x,1))*255),0) : spec.paint;
  const {body,head,hands} = rival ? {} : driver(id,suit,fit);
  const headPosition=head ? head.position.toArray() : fit ? fit.point(.715,-.075) : [.355,1.026,-.304];
  const steering = root.children.find(o=>o.userData.steering);
  const pane=root.children.find(m=>m.userData.gtPane);
  const glazing=pane ? bake(pane,surfaces,true) : null;
  if (pane) root.remove(pane);
  const exterior=fit?.shell(false);
  let parked,cabin;
  if (!rival) {
    parked=bake(root,surfaces,true);
    if (fit) attach(parked,exterior);
    root.remove(steering);
    // Both first-person views share the unoccupied cabin and bare wheel.
    cabin=fit ? fit.shell(true) : bake(root,surfaces);
    attach(cabin,bake(cabinTrim(id,fit?.transform,api.profile),surfaces));
    root.add(body);
  }
  const shell = bake(root,surfaces,true);
  if (fit) attach(shell,exterior);
  const meshes = new Map();
  let backend, driverCar, lid;
  const teamHelmets=rival ? new Map() : null;
  const phases=rival ? new WeakMap() : null;
  const playerPhase={front:0,rear:0};
  const local = new Matrix4(), column = new Matrix4();
  const world = new Float32Array(16), hub = new Float32Array(16);
  const wheelPaint = {doubleSided:true};
  const glassPaint = {alpha:.3,doubleSided:true};
  const display = {emissive:1, doubleSided:true};
  const readout = {rpm:0, v:0, gear:10, mph:false};

  // Bake about the steering column origin.
  function moving(group) {
    const {x,y,z} = group.position;
    const tilt = group.rotation.x;
    group.position.set(0,0,0);
    group.rotation.set(0,0,0);
    return {x:-x,y,z,tilt,data:bake(group,surfaces)};
  }
  const axles = runningGear(api,id,spec,parked,parts);
  const controls = rival ? null : moving(steering);
  if (!rival) steering.add(hands);
  const outsideWheel = rival ? null : bake(steering,surfaces);
  const instruments = dash && gauges(dash,surfaces);
  let wheelCar, angleInput;
  function drawGlass(gfx,base) {
    if (glazing) gfx.draw(upload(gfx,glazing),base,glassPaint);
  }

  function release() {
    for (const mesh of meshes.values()) backend.freeMesh(mesh);
    meshes.clear();
    teamHelmets?.clear();
    driverCar = backend = lid = wheelCar = null;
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
    const key = c.driverId ?? c.num;
    if (teamHelmets?.has(key)) return teamHelmets.get(key);
    if (driverCar === c && c !== leaving) return lid;
    if (c === leaving && driverCar?.team === c.team && driverCar.num === c.num) return lid;
    if (!rival && lid && meshes.has(lid)) {
      backend.freeMesh(meshes.get(lid));
      meshes.delete(lid);
    }
    const {team,num} = c;
    const code = team.id === 'legends' ? (rival ? c.code : api.legendCode?.()) : undefined;
    const design = helmets.styled(helmets.designFor(num,team.color,code),
      livery.helmetStyle,livery.helmetBase,livery.helmetAccent);
    const [x,y,z] = headPosition;
    lid = helmets.build({pos:[],nrm:[],col:[],idx:[],mat:[]},-x,y,z,design,
      {paint:surfaces.paint,glass:surfaces.visor});
    teamHelmets?.set(key,lid);
    driverCar = c === leaving ? {...c} : c;
    return lid;
  }

  // The garage consumes metres travelled from its animation, not race time.
  const leaving = {};
  function departure(gfx,base,paint,team,seat,livery,distance,steer) {
    leaving.team = team;
    leaving.num = seat?.num;
    leaving.steerVis = steer/.36;
    playerPhase.front = playerPhase.rear = distance/spec.front[2];
    draw(gfx,leaving,base,base,0,paint,false,livery);
  }

  function draw(gfx,c,base,ground,dt,paint,inside,livery) {
    gfx.draw(upload(gfx,inside ? cabin : shell),base,paint);
    if (!inside) gfx.draw(upload(gfx,helmet(c,api.livery ?? livery)),base,paint);
    const steer = Math.max(-1,Math.min(1,c.steerVis || 0));
    const phase = wheels.phaseStep(c.speed,dt,spec.front[2],c.wheelLock || 0);
    let spin=playerPhase;
    if (phases) {
      spin=phases.get(c);
      if (!spin) {
        spin={front:0,rear:0};
        phases.set(c,spin);
      }
    }
    spin.front = wheels.wrapPhase(spin.front+phase.front);
    spin.rear = wheels.wrapPhase(spin.rear+phase.rear);
    if (Object.getPrototypeOf(wheelPaint)!==paint) Object.setPrototypeOf(wheelPaint,paint);
    for (const axle of axles) {
      if (inside && (!fit || !axle.front)) continue;
      local.makeRotationY(axle.front ? steer*.36 : 0).setPosition(axle.x,axle.y,axle.z);
      mul(world,ground,local.elements);
      gfx.draw(upload(gfx,axle.fixed),world,wheelPaint);
      local.multiply(column.makeRotationX(axle.front ? spin.front : spin.rear));
      mul(world,ground,local.elements);
      gfx.draw(upload(gfx,axle.tread(c)),world,wheelPaint);
    }
    if (rival) return drawGlass(gfx,base);
    // Match F1's second damping stage in first person. Outside, keep the
    // driver's wrists within reach of the fixed forearms at full lock.
    if (inside) {
      if (wheelCar!==c) angleInput=steer;
      else angleInput+=(steer-angleInput)*(1-Math.exp(-(api.wheelLambda ?? 12)*dt));
      wheelCar=c;
    } else {
      wheelCar=null;
      drawGlass(gfx,base);
    }
    const angle=inside ? roll(angleInput) : roll(steer)*.22;
    local.makeRotationX(controls.tilt).multiply(column.makeRotationZ(angle))
      .setPosition(controls.x,controls.y,controls.z);
    mul(hub,base,local.elements);
    gfx.draw(upload(gfx,inside ? controls.data : outsideWheel),hub,paint);
    if (!inside) return;
    const {IDLE_RPM, MAX_RPM}=api.engine;
    readout.rpm=((c.rpm || IDLE_RPM)-IDLE_RPM)/(MAX_RPM-IDLE_RPM);
    readout.v=Math.max(0,Math.min(999,Math.round(speed(c.speed))));
    readout.gear=c.speed < -.1 ? 11 : c.gear || 10;
    readout.mph=api.speedUnit?.()==='MPH';
    drawGauges(gfx,upload,instruments,mul,hub,display,readout);
  }
  // Rear-view panel sits 1 mm ahead of the GT mirror backing, facing the seat.
  const mirror=fit ? null : [[[-.139,1.07,.154],[.139,1.07,.154],[.139,1.132,.154],[-.139,1.132,.154]]];
  // First-person class body: the F1 tub seals the footwell, then this model's own draw (#12725).
  function occupy(gfx, c, base, dt, paint, opt, liv, cabin, lens) {
    const transform = fit?.transform;
    const fitted = transform ? transform(base) : base;
    if (transform) {
      const kind = CockpitOpts.interior();
      gfx.draw(cabin(kind === "classic" ? "team" : kind, liv), fitted, opt);
    }
    lens(fitted, mirror);
    draw(gfx, c, base, base, dt, paint, true, liv);
  }
  if (rival) return {id,draw,release,decals:fit?.decals,transform:fit?.transform};
  return {id,drive:handling[id],seat,mirror,decals:fit?.decals,transform:fit?.transform,key:'concept/'+id,build:()=>parked,draw,drawGlass,departure,occupy,release,shadow:gfx=>upload(gfx,parked)};
}
