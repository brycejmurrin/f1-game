import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";
const root = new URL("../../", import.meta.url);
function setup(options = {}) {
  const ctx = vm.createContext({ PhysicsConsts,Math:options.math || Math,Number,Object,WeakMap,
    Log:{info(){},enabled(){return false;}},
    IncidentSim:{owns:c=>!!c.owned,notifyCar:options.onIncident || (()=>{})},
    DebrisWorld:{active:()=>false}, Tracks:{wallAt:()=>100}});
  for(const path of ["js/core/mat4.js","js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js","js/physics/contact-geometry.js","js/physics/collide.js"])
    vm.runInContext(readFileSync(new URL(path,root),"utf8"),ctx);
  const geometry=vm.runInContext("ContactGeometry",ctx);
  const ai=vm.runInContext("AiDrive",ctx);
  const Collide=vm.runInContext("Collide",ctx);
  const G={track:{total:1000},player:null,netPlay:{owns:c=>!!c.remote},PACE: 1, pace: { k: Math.max(1, 0.05) },raceT:0,
    wrapS:s=>(s%1000+1000)%1000,worldFromTrack:(s,x)=>({x,z:s})};
  const collision=Collide.create(G,options.onEffect || (()=>{}));
  return {geometry,collision,G,ai,Collide};
}
const {geometry:C,Collide}=setup();
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
test("SAT rejects rotated bounding-box overlap without touching bodywork",()=>{
  assert.equal(C.overlap(3,-3,Math.PI/3,Math.PI/3),null);
  const hit=C.overlap(0,2.8,Math.PI/2,0);
  assert.ok(hit);close(hit.depth,.6);
});
test("manifold normal reverses with the pair and rotates with the geometry",()=>{
  const h=C.overlap(3,.5,.5,-.2), swap=C.overlap(-3,-.5,-.2,.5);
  assert.ok(h&&swap);close(h.depth,swap.depth);close(h.nx,-swap.nx);close(h.ny,-swap.ny);
  const rot=.7,c=Math.cos(rot),s=Math.sin(rot);
  const turned=C.overlap(3*c-.5*s,3*s+.5*c,.5+rot,-.2+rot);
  close(turned.depth,h.depth);close(turned.nx,h.nx*c-h.ny*s);close(turned.ny,h.nx*s+h.ny*c);
});
test("linear sweep catches a fast crossing and rejects a parallel near miss",()=>{
  const hit=C.sweep(-9,0,9,0,0,0);assert.ok(hit);close(hit.time,(9-4.8)/18);
  assert.equal(C.sweep(-9,2.1,9,2.1,0,0),null);
  assert.equal(C.sweep(-9,0,-10,0,0,0),null);
  assert.equal(C.sweep(0,0,1,0,0,0),null,"initial overlap belongs to the discrete solver");
});
test("inelastic oblique impulses conserve momentum and do not create kinetic energy",()=>{
  for(let i=0;i<100;i++){
    const a={angle:.45,invMass:.5,invInertia:.5/C.INERTIA,vx:10+i*.4,vy:i%5-2,omega:.1};
    const b={angle:-.2,invMass:1,invInertia:1/C.INERTIA,vx:5,vy:1,omega:-.2};
    const h=C.overlap(-3,.7,a.angle,b.angle);assert.ok(h);
    const j=C.impulse(a,b,-3,.7,h);
    const energy=(v)=>.5*((v.vx*v.vx+v.vy*v.vy)/v.invMass+v.omega*v.omega/v.invInertia);
    const aa={...a,vx:a.vx+j.ax,vy:a.vy+j.ay,omega:a.omega+j.aw};
    const bb={...b,vx:b.vx+j.bx,vy:b.vy+j.by,omega:b.omega+j.bw};
    close(j.ax/a.invMass+j.bx/b.invMass,0);close(j.ay/a.invMass+j.by/b.invMass,0);
    assert.ok(energy(aa)+energy(bb)<=energy(a)+energy(b)+1e-8);
    assert.ok(j.magnitude>0);
  }
});
test("an unyawed pair takes neither bounce nor side grip",()=>{
  // The gate that keeps the shipped field bit-identical (contact-geometry.js,
  // "CONTACT MATERIAL"): 20 m/s of closing and 6 m/s of slide, and the pair
  // still ends at one speed with its lateral velocities untouched.
  const a={angle:0,invMass:1,invInertia:0,vx:30,vy:3,omega:0};
  const b={angle:0,invMass:1,invInertia:0,vx:10,vy:-3,omega:0};
  const h=C.overlap(-4,.5,0,0);assert.ok(h);close(h.nx,-1);close(h.ny,0);
  const j=C.impulse(a,b,-4,.5,h);
  close(j.slide,0);close(j.ay,0);close(j.by,0);
  close(a.vx+j.ax,b.vx+j.bx);
});
// The normals below are handed in rather than taken from overlap(), so the
// arithmetic is checkable by hand: a pure longitudinal normal on a pair whose
// only closing motion is along it.
test("a yawed pair separates at the restitution fraction of its closing speed",()=>{
  const n={nx:-1,ny:0};
  const a={angle:.6,invMass:1,invInertia:0,vx:30,vy:0,omega:0};
  const b={angle:.6,invMass:1,invInertia:0,vx:10,vy:0,omega:0};
  const j=C.impulse(a,b,-4,0,n);
  close(j.closing,20);close(j.slide,0);
  close((b.vx+j.bx)-(a.vx+j.ax),C.bumpRestitution(20)*20);
  assert.ok(C.bumpRestitution(20)>0,"the shared ramp is what supplies e");
  // Under the ramp's floor a pair leaning on each other must not be pushed
  // apart at all, or a settled contact jitters for as long as it lasts.
  const s={angle:.6,invMass:1,invInertia:0,vx:11,vy:0,omega:0};
  const t={angle:.6,invMass:1,invInertia:0,vx:10,vy:0,omega:0};
  const k=C.impulse(s,t,-4,0,n);
  close((t.vx+k.bx)-(s.vx+k.ax),0);
});
test("friction opposes the slide, clamps at the Coulomb limit, and yaws both cars",()=>{
  const n={nx:-1,ny:0};
  const mk=(angle,vx,vy)=>({angle,invMass:1,invInertia:1/C.INERTIA,vx,vy,omega:0});
  // A 40 m/s slide against 2 m/s of closing: the clamp is what binds.
  const a=mk(.6,12,20),b=mk(0,10,-20);
  const j=C.impulse(a,b,-4,.5,n);
  close(Math.abs(j.slide),C.FRICTION*j.magnitude);
  assert.ok(j.ay<0&&j.by>0,"the impulse pulls the two lateral velocities together");
  close(j.ay/a.invMass+j.by/b.invMass,0);
  assert.ok(j.aw!==0&&j.bw!==0,"a rub yaws BOTH bodies, not only the one that is turned");
  // A slide the normal impulse can afford is solved exactly instead.
  const c=mk(.6,30,6),d=mk(0,10,5.4);
  const k=C.impulse(c,d,-4,.5,n);
  assert.ok(Math.abs(k.slide)<C.FRICTION*k.magnitude);
});
function car(prog,speed,x=0){return {prog,s:prog,x,speed,human:false,yawVis:0};}
test("actual resolver stops a fast car crossing through another between steps",()=>{
  const {collision,G}=setup(),a=car(0,600),b=car(9,0);
  collision.resolveCollisions([a,b],.03);a.prog=a.s=18;G.raceT=.03;
  collision.resolveCollisions([a,b],.03);
  assert.ok(a.prog<b.prog);close(b.prog-a.prog,4.8);close(a.speed,b.speed);
});
// yawVis lives in (-π, π]. A spun player turning through ±π between two steps
// changes it by ~2π while its body turned 0.04 rad; the unwrapped rotation
// guard read that as a fast spin and skipped the swept test, so a car facing
// back up the road could tunnel through another at speed.
test("a spun car turning through ±π still gets its swept contact",()=>{
  const {collision,G}=setup(),a=car(0,600),b=car(9,0);
  a.human=true;a.yawVis=Math.PI-0.02;
  collision.resolveCollisions([a,b],.03);a.prog=a.s=18;a.yawVis=-Math.PI+0.02;G.raceT=.03;
  collision.resolveCollisions([a,b],.03);
  assert.ok(a.prog<b.prog,`tunnelled: a at ${a.prog}, b at ${b.prog}`);
});
test("sweep ignores teleports and cars owned by another simulator",()=>{
  for(const owned of ["remote","owned"]){
    const {collision}=setup(),a=car(0,600),b=car(9,0);b[owned]=true;
    collision.resolveCollisions([a,b],.03);a.prog=a.s=18;
    collision.resolveCollisions([a,b],.03);close(a.prog,18);close(b.prog,9);close(b.speed,0);
  }
  const {collision}=setup(),a=car(0,40),b=car(9,0);
  collision.resolveCollisions([a,b],1/60);a.prog=a.s=18;
  collision.resolveCollisions([a,b],1/60);close(a.prog,18);
});
// c.vLat is +RIGHT of the nose (PlayerForces' frame; game.js writes it back
// along (-fz, fx)). In the contact plane (prog, x) a body at angle θ has
// forward (cos θ, sin θ) and RIGHT (-sin θ, cos θ). A player yawed 90° (nose
// toward +x) sliding RIGHT is therefore moving toward -prog, into a car parked
// behind it, and the impulse must take that slide off. Until 2026-10-04
// body()/pushVelocity() used the LEFT vector: the same slide read as moving
// AWAY, no impulse fired, and the world kept carrying the car into the other.
test("a yawed player's right slide is a closing contact, a left slide is not",()=>{
  for(const [vLat,closing] of [[5,true],[-5,false]]){
    const {collision}=setup(),a=car(10,0),b=car(7,0);
    a.human=true;a.yawVis=Math.PI/2;a.vLat=vLat;a.yawRateCur=0;
    collision.resolveCollisions([a,b],1/60);
    assert.ok(a.contactT>0||b.contactT>0,"anti-vacuity: the pair overlapped");
    if(closing)assert.ok(a.vLat<4,`a right slide into the car behind kept vLat ${a.vLat}`);
    else close(a.vLat,vLat);
  }
});
test("a rotated remote contact only changes the locally owned car",()=>{
  const {collision}=setup(),a=car(0,30),b=car(0,20,2.8);
  a.human=b.human=true;a.yawVis=Math.PI/2;b.remote=true;
  const before=JSON.stringify(b);
  collision.resolveCollisions([a,b],1/60);
  const after=JSON.parse(before);
  for(const k of ["prog","s","x","speed","yawVis"])assert.equal(b[k],after[k]);
  assert.ok(a.x<0 || a.prog!==0);
});

// The middle car is swept once as a target, then as the next outer-loop car.
// Its second time-of-impact must use the pose written by the first response.
// For the first pair: relative travel = 18 - (-1), first contact gap = 10 - 4.8.
// The middle car therefore travels only -t1 before its next sweep.
test("successive swept contacts use the middle car's updated motion",()=>{
  const effects=[];
  const {collision,G}=setup({onEffect:(a,b)=>effects.push([a.id,b.id])});
  const a={...car(0,180),id:0},b={...car(10,10),id:1};
  const c={...car(20,200),id:2,human:true,yawVis:Math.PI};
  collision.resolveCollisions([a,b,c],.1);
  a.prog=a.s=18;b.prog=b.s=9;c.prog=c.s=0;G.raceT=.1;
  collision.resolveCollisions([a,b,c],.1);
  const t1=(10-4.8)/19, t2=(10-4.8)/(20-t1);
  close(a.prog,18*t1);
  close(b.prog,10-t1*t2);
  close(c.prog,20-20*t2);
  close(c.prog-b.prog,4.8);
  assert.deepEqual(effects,[[0,1],[1,2]],"both crossings must produce their own response");
});

test("ownership acquired during a swept response excludes later cars immediately",()=>{
  const effects=[];
  const a={...car(0,180),id:0},b={...car(10,10),id:1};
  const c={...car(20,200),id:2,human:true,yawVis:Math.PI};
  const {collision,G}=setup({
    onEffect:(a,b)=>effects.push([a.id,b.id]),
    onIncident:()=>{a.owned=b.owned=c.owned=true;},
  });
  collision.resolveCollisions([a,b,c],.1);
  a.prog=a.s=18;b.prog=b.s=9;c.prog=c.s=0;G.raceT=.1;
  collision.resolveCollisions([a,b,c],.1);
  close(a.prog,18*(10-4.8)/19);
  close(b.prog,10-(10-4.8)/19);
  close(c.prog,0);
  close(c.speed,200);
  assert.deepEqual(effects,[[0,1]],"the newly owned target must not receive a second response");
});

test("a quiet 22-car sweep does not repeat each car's movement check for every pair",()=>{
  let calls=0;
  const math=Object.create(Math);
  math.hypot=(...args)=>{calls++;return Math.hypot(...args);};
  const {collision,G}=setup({math});
  const cars=Array.from({length:22},(_,id)=>car(id*25,35+id*2));
  collision.resolveCollisions(cars,1/60);
  for(const c of cars){const d=c.speed/60;c.prog+=d;c.s+=d;}
  const expected=cars.map(c=>[c.prog,c.s,c.x,c.speed]);
  calls=0;G.raceT=1/60;
  collision.resolveCollisions(cars,1/60);
  assert.deepEqual(cars.map(c=>[c.prog,c.s,c.x,c.speed]),expected,"a separated moving field is untouched");
  // D·DP7: sweep motion/relative-travel gates use squared compares, so a quiet
  // field pays zero Math.hypot. The old pairwise hypot path was 231+22.
  assert.equal(calls,0,`quiet sweep still called Math.hypot: ${calls}`);
});

test("SAT reuses body trigonometry without changing axis construction",()=>{
  let calls=0;
  const math=Object.create(Math);
  for(const name of ["sin","cos"])math[name]=x=>{calls++;return Math[name](x);};
  const {geometry}=setup({math});
  calls=0;
  const overlap=geometry.overlap(0,0,.3,-.4);
  assert.ok(overlap&&overlap.depth>0);
  assert.ok(calls<=12,`four SAT axes repeated body trigonometry: ${calls}`);
  calls=0;
  const swept=geometry.sweep(-9,0,9,0,0,0);
  assert.ok(swept);close(swept.time,(9-4.8)/18);
  assert.ok(calls<=12,`four swept axes repeated body trigonometry: ${calls}`);
});

test("a proven near miss is checked once in small and bucketed fields", () => {
  for (const count of [2, 22]) {
    let trig = 0;
    const math = Object.create(Math);
    for (const key of ["sin", "cos"]) math[key] = angle => { trig++; return Math[key](angle); };
    const { collision } = setup({ math });
    const field = Array.from({ length: count }, (_, i) => car(i * 30, 25));
    const [a, b] = field;
    a.human = true; a.yawVis = 0.8;
    b.prog = b.s = 1; b.x = 6;  // same longitudinal bucket, clear laterally
    collision.resolveCollisions([], 1 / 60);
    trig = 0;
    assert.equal(collision.pairContact(a, b), null);
    const oneCheck = trig;
    assert.ok(oneCheck > 0);
    trig = 0;
    collision.resolveCollisions(field, 1 / 60);
    assert.equal(trig, oneCheck, `unmoved near miss rechecked in a ${count}-car field`);
  }
});

test("pair extents share trig while preserving nonfinite yaw semantics",()=>{
  let calls=0;
  const math=Object.create(Math);
  for(const name of ["sin","cos"])math[name]=x=>{calls++;return Math[name](x);};
  const {collision}=setup({math});
  collision.resolveCollisions([],1/60);
  const a=car(0,30),b=car(1,20,.5);
  a.human=true;a.yawVis=-0;
  calls=0;
  const contact=collision.pairContact(a,b);
  assert.ok(contact);assert.equal(contact.penLong,4.8-1);assert.equal(contact.penLat,2-.5);
  // D·DP7: unyawed pairs take the LCAR/WCAR closed form — zero trig, same pens.
  assert.equal(calls,0,`unyawed pair still paid extent trigonometry: ${calls}`);
  // bodyAngle's Number.isFinite gate sizes the extents too: Infinity is not a
  // yaw, so the pair stays on the unyawed closed form (finite pens). The old
  // `yawVis || 0` kept Infinity and wrote NaN into penLong/penLat.
  a.yawVis=Infinity;
  const nonfinite=collision.pairContact(a,b);
  assert.ok(nonfinite);assert.equal(nonfinite.penLong,4.8-1);assert.equal(nonfinite.penLat,2-.5);
  assert.equal(nonfinite.oriented,false);
});

// Infinity yawVis used to NaN both cars' prog/s through bodyAngle → pairContact
// → rear-end correction (cos/sin(Infinity)). Fixed dt, seeded poses.
test("Infinity yawVis does not NaN car positions",()=>{
  const {collision}=setup(),a=car(0,30),b=car(4,0,.5);
  a.human=true;a.yawVis=Infinity;
  collision.resolveCollisions([a,b],1/60);
  assert.ok(Number.isFinite(a.prog)&&Number.isFinite(a.s)&&Number.isFinite(a.x),`a became nonfinite: prog=${a.prog} s=${a.s} x=${a.x}`);
  assert.ok(Number.isFinite(b.prog)&&Number.isFinite(b.s)&&Number.isFinite(b.x),`b became nonfinite: prog=${b.prog} s=${b.s} x=${b.x}`);
});

// A large heading change in one step used to set sweepEligible=false and skip
// the whole sweep, so a fast car at low fps tunnelled through a parked rival.
// Twist now falls back to an axis-aligned TOI instead of skipping.
test("a large yaw step at low fps still catches a swept contact",()=>{
  const {collision,G}=setup(),a=car(0,600),b=car(9,0);
  a.human=true;a.yawVis=0.7;
  collision.resolveCollisions([a,b],0.05);
  a.prog=a.s=30;a.yawVis=0.9;G.raceT=0.05;
  collision.resolveCollisions([a,b],0.05);
  assert.ok(a.prog<b.prog,`tunnelled at 20 fps: a at ${a.prog}, b at ${b.prog}`);
  assert.ok(b.prog-a.prog>2,`pair still heavily overlapped: gap=${b.prog-a.prog}`);
  assert.ok(Number.isFinite(a.prog)&&Number.isFinite(b.prog));
});

// parkedAhead used to keep the minimum signed arc, so the retirement furthest
// behind inside the window always beat a nearer car ahead or beside. The AI
// then aimed around the wrong car. Nearest is absolute arc distance.
test("parkedAhead keeps the nearest retirement inside the window",()=>{
  const L=5000,reach=80,pk=s=>({s});
  const pick=(s,parked)=>Collide.parkedAhead({s},parked,L,reach);
  const farBehind=pk(100-4.5),nearBehind=pk(100-0.4),nearAhead=pk(102),farAhead=pk(140);
  assert.equal(pick(100,[farBehind,nearBehind]),nearBehind);
  assert.equal(pick(100,[nearBehind,farBehind]),nearBehind);
  assert.equal(pick(100,[farBehind,nearAhead]),nearAhead);
  assert.equal(pick(100,[nearAhead,farAhead]),nearAhead);
  assert.equal(pick(100,[nearBehind]),nearBehind);
  assert.equal(pick(100,[nearBehind,farAhead]),nearBehind);
  assert.equal(pick(100,[]),null);
  assert.equal(pick(100,[pk(100-Collide.LCAR)]),null,"a full car length behind is already past");
  assert.equal(pick(100,[pk(100+reach)]),null,"the reach bound is exclusive");
  const across=pk(L-1),justAhead=pk(4);
  assert.equal(pick(2,[across,justAhead]),justAhead,"a car across the start line must not hide a closer one ahead");
  assert.equal(pick(2,[justAhead,across]),justAhead);
});

test("unyawed pairContact matches the trig extents Object.is for a grid of poses",()=>{
  const {collision}=setup();
  collision.resolveCollisions([],1/60);
  const a=car(0,40),b=car(0,40);
  for(let dProg=0;dProg<=5;dProg+=0.5){
    for(let dX=0;dX<=2.5;dX+=0.5){
      a.prog=0;a.x=0;a.speed=40;b.prog=dProg;b.x=dX;b.speed=35;
      const ct=collision.pairContact(a,b);
      const eLong=4.8,eLat=2;
      const penLong=eLong-Math.abs(dProg),penLat=eLat-Math.abs(dX);
      if(penLong<=0||penLat<=0){assert.equal(ct,null);continue;}
      assert.ok(ct);
      assert.ok(Object.is(ct.penLong,penLong),`penLong ${ct.penLong} vs ${penLong} at dProg=${dProg}`);
      assert.ok(Object.is(ct.penLat,penLat),`penLat ${ct.penLat} vs ${penLat} at dX=${dX}`);
    }
  }
});
test("AI aim stays a pad inside the pit / exit wall line the contact clamp uses (#5997)",()=>{
  const ctx=vm.createContext({ PhysicsConsts,Math,Number,Object,WeakMap,TrackPit:{EXIT_WALL_W:.75},
    Tracks:{wallAt:()=>100,postLimits(){}}});
  vm.runInContext(readFileSync(new URL("js/physics/contact-geometry.js",root),"utf8"),ctx,{filename:absSrc("js/physics/contact-geometry.js")});
  const CG=vm.runInContext("ContactGeometry",ctx);
  const n=100,hw=new Array(n).fill(6),v=new Array(n).fill(0),w=new Array(n).fill(0);
  for(let k=10;k<20;k++)v[k]=1;                       // the pit wall beside the lane
  for(let k=20;k<30;k++){v[k]=.5;w[k]=1;}             // the exit road: wall still standing
  for(let k=30;k<40;k++){v[k]=.2;w[k]=.5;}            // the wall has ended
  const tr={total:1000,n,hw,pit:{painted:false,side:1,v,w,sOut:200,exitRoadM:150,bands:{verge:2},off:{fastIn:1}}};
  const lim={r:0,l:0,laneMin:0,side:0};
  for(const s of [150,250]){
    CG.wallLimits(tr,s,0,lim,null);
    close(CG.pitWallX(tr,s),lim.r);                    // the same line the clamp holds
    close(CG.pitWallAim(tr,s,s,lim.r+3),lim.r-.35);    // an aim across it comes back inside
    assert.equal(CG.pitWallAim(tr,s,s,-2),-2);         // the far side of the road is untouched
  }
  assert.equal(CG.pitWallX(tr,350),0);                 // no wall: no limit
  assert.equal(CG.pitWallAim(tr,350,350,5.9),5.9);
  close(CG.pitWallAim(tr,350,250,5.9),CG.pitWallX(tr,250)-.35);   // the wall a lead ahead counts
  tr.pit.side=-1;CG.wallLimits(tr,150,0,lim,null);
  close(CG.pitWallAim(tr,150,150,-9),-(lim.l-.35));    // mirrored on a left-hand pit
  tr.pit.painted=true;assert.equal(CG.pitWallAim(tr,150,150,5.9),5.9);   // painted lane: no wall
});
// Design checks moved with the functions from ai-drive.test.mjs (#6503).
test("rubDecel is a small absolute deceleration, a touch firmer on streets", () => {
  assert.equal(C.rubDecel(false), 3);
  assert.ok(C.rubDecel(true) > C.rubDecel(false));
  // Sanity: a second of rub at any speed costs a few m/s, not a third of it —
  // the proportional 0.995/frame it replaced took 26 % a second (x4 per pass).
  assert.ok(C.rubDecel(true) * 1 < 5);
});

test("bumpRestitution: resting below 1 m/s, a tenth from 3 m/s, a ramp between", () => {
  assert.equal(C.bumpRestitution(0), 0);
  assert.equal(C.bumpRestitution(0.9), 0);
  assert.equal(C.bumpRestitution(2), 0.05);
  assert.equal(C.bumpRestitution(3), 0.1);
  assert.equal(C.bumpRestitution(30), 0.1, "never bouncier than a tenth");
  assert.equal(C.bumpRestitution(undefined), 0);
  assert.ok(C.humanPuntCap() >= 5 && C.humanPuntCap() <= 12, "a cap a player notices but is not launched by");
});

// #6503 pin: the player contact rules, bit for bit (Object.is), so moving them between modules
// cannot change a value. Characterization of the shipped numbers, not a design claim.
test("contact rules pin: bumpRestitution, rubDecel, humanPuntCap are bit-identical",()=>{
  const R=C;
  const table=[[0,0],[0.5,0],[1,0],[1.5,0.025],[2,0.05],[2.5,0.07500000000000001],[3,0.1],[5,0.1],[30,0.1],[-4,0],[undefined,0],[NaN,0]];
  for(const [v,e] of table) assert.ok(Object.is(R.bumpRestitution(v),e),`bumpRestitution(${v}) = ${R.bumpRestitution(v)}, pinned ${e}`);
  assert.ok(Object.is(R.rubDecel(false),3));assert.ok(Object.is(R.rubDecel(true),3.5));
  assert.ok(Object.is(R.rubDecel(0),3));assert.ok(Object.is(R.rubDecel(1),3.5));
  assert.ok(Object.is(R.humanPuntCap(),8));
});

// #7399 row 17: sweep() swapped lo/hi with an array literal on its per-axis path.
test("sweep swaps lo/hi without an array literal and still times a reversed crossing",()=>{
  const src=readFileSync(new URL("js/physics/contact-geometry.js",root),"utf8");
  const body=src.slice(src.indexOf("function sweep("),src.indexOf("function support("));
  assert.ok(!/\[\s*lo\s*,\s*hi\s*\]\s*=/.test(body),"array-literal swap in sweep()");
  const hit=C.sweep(9,0,-9,0,0,0);assert.ok(hit);close(hit.time,(9-4.8)/18);close(hit.nx,1);
  const diag=C.sweep(-9,-9,9,9,0.3,0.3),back=C.sweep(9,9,-9,-9,0.3,0.3);
  assert.ok(diag&&back);close(diag.time,back.time);
});
// tests-unit-01 F15: ai-stuck-vm's text pins also match the rear-end arm, so the SIDE arm's own gate
// (`corr > CORR_EPS` in _colResolvePair) could go back to `corr > 0` unseen. The real resolver on two AI
// cars side by side: a correction that is real but under CORR_EPS (penLat 2 mm past the 5 cm slop ->
// corr 0.7 mm) neither flags nor scrubs; 5 cm past it does both (anti-vacuity).
test("a side-by-side correction under CORR_EPS neither flags nor scrubs",()=>{
  const {collision}=setup();
  const a={s:500,prog:500},b={s:500.5,prog:500.5};
  const run=(penLat)=>{
    for(const [c,x] of [[a,1],[b,1-(Collide.WCAR-penLat)]]) Object.assign(c,{x,speed:40,vLat:0,contactT:0,finished:false,px:x,pz:c.s});
    collision.resolveCollisions([a,b],1/60);
    return {ct:[a.contactT,b.contactT],sp:[a.speed,b.speed]};
  };
  const dust=run(.05+.002);
  assert.deepEqual(dust.ct,[0,0],"a sub-millimetre side correction armed contactT");
  assert.deepEqual(dust.sp,[40,40],"a sub-millimetre side correction scrubbed speed");
  const real=run(.05+.05);
  assert.ok(real.ct.some(t=>t>0)&&real.sp.some(v=>v<40),`a real side rub must flag and scrub: ${JSON.stringify(real)}`);
});
