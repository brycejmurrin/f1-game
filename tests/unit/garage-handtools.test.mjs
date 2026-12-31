// Tool contact is checked on the drawn forearm transforms, including the
// glove extension beyond the wrist and both mirrored approaches.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { load, LIV } from "../helpers/garage-hi-harness.mjs";

function fixture() {
  const read = f => fs.readFileSync(path.join(ROOT,f),"utf8");
  const { ctx, gfx, meshes, get } = load(read);
  for (const f of ["js/garage/garage-data.js","js/garage/crew-choreo.js"])
    vm.runInContext(read(f),ctx,{filename:absSrc(f)});
  const clips=get("GarageCrewChoreo"), motion=get("GarageCrewMotion");
  const rig=motion.create(gfx,LIV.c1,LIV.c2,get("GarageCrewDraw").body.helmet,"choreo");
  const p=clips.createProps(gfx,LIV.c2,LIV.c1);
  const stream=[];
  gfx.draw=(mesh,m)=>stream.push([mesh,Array.from(m)]);
  function draw(id,t,side,calm) {
    stream.length=0;
    clips.draw(rig,p,gfx,id,t,side,t,calm,{});
    return stream;
  }
  return {draw,rig,meshes,p,clips};
}

test("the starter, cooling fan and thermal probe stay in both hands through the stroke",()=>{
  const {draw,rig,meshes,p,clips}=fixture(), uploads=meshes.length;
  const jobs=[["coldstart",0,0,p.gun,.085,.135],["coldstart",1,0,p.cooler,.22,0],["practice",3,8,p.tablet,.151,.069]];
  assert.ok(clips.has("cooling"));
  jobs.push(["cooling",0,8,p.cooler,.22,0],["cooling",1,8,p.cooler,.22,0],["cooling",2,8,p.tablet,.151,.069]);
  for(const [id,i,start,mesh,grip,inset] of jobs) for(const side of [1,-1]) for(const calm of [false,true]){
    for(let frame=0;frame<=150;frame++) {
      const t=start+frame/30, stream=draw(id,t,side,calm), a=rig.choreo[i];
      const j=stream.findIndex(([h,m])=>h===mesh && Math.abs(m[12]-a.x-a.reach*Math.sin(a.yaw))<1e-5 && Math.abs(m[14]-a.z-a.reach*Math.cos(a.yaw))<1e-5);
      const at=id+" "+i+" t="+t+" side="+side;
      assert.ok(j>=12,at);
      assert.ok(Math.abs(stream[j][1][13]-a.handY)<1e-5,at);
      for(const s of [1,-1]) {
        const [part,m]=stream[j-(s===1 ? 6 : 1)];
        assert.equal(part,rig.mesh.fore);
        const dx=m[12]+.30*m[4]-a.x, dz=m[14]+.30*m[6]-a.z;
        assert.ok(Math.abs(dx*Math.cos(a.yaw)-dz*Math.sin(a.yaw)-s*grip)<1e-5,at);
        assert.ok(Math.abs(dx*Math.sin(a.yaw)+dz*Math.cos(a.yaw)+inset*.31-a.reach)<1e-5,at);
        assert.ok(Math.abs(m[13]+.30*m[5]-a.handY)<1e-5,at);
        assert.ok(Math.abs(Math.hypot(m[4],m[5],m[6])-1)<.002,at+" forearm");
      }
    }
  }
  assert.equal(meshes.length,uploads);
});

test("the cold start driver clears the car and the fan blades seek and respect reduced motion",()=>{
  const {draw,rig,p}=fixture();
  function rotor(t,calm){
    const stream=draw("coldstart",t,1,calm), a=rig.choreo[0];
    assert.ok(a.z < -3.2 && a.x===0 && a.yaw===0);
    return stream.find(([mesh])=>mesh===p.rotor)[1];
  }
  const mark=rotor(0,false);
  assert.notDeepEqual(rotor(.25,false),mark);
  assert.deepEqual(rotor(0,false),mark);
  assert.deepEqual(rotor(.25,true),rotor(0,true));
  draw("inspect",10,1,false);
  assert.equal(rig.choreo[0].tool,null);
});

test("four blanket rolls lift in diagonal pairs and follow both aisles", () => {
  const { draw, rig, p } = fixture();
  for (const side of [1,-1]) {
    for (const t of [0,1.55,2.45,4.7]) {
      const rolls=draw("tyrepull",t,side,false).filter(([mesh])=>mesh===p.blanket);
      assert.equal(rolls.length,4);
      for (let i=0;i<4;i++) {
        const m=rolls[i][1], a=rig.choreo[i];
        if (!t) assert.ok(Math.abs(m[13]-.50)<1e-6);
        if (t>2.4) {
          assert.ok(Math.abs(m[13]-a.handY)<1e-6);
          assert.ok(Math.abs(m[12]-a.x-Math.sin(a.yaw)*a.reach)<1e-6);
        }
      }
      if (t===1.55) assert.ok(rolls[0][1][13]>.62 && rolls[3][1][13]===.5);
    }
  }
});
