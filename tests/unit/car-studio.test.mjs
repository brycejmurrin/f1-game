// Car Studio concepts fit the garage, sit on four tyres and include a steering wheel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3 } from '../../vendor/three-0.187.0/three.webgpu.min.js';
import { build, cars } from '../../car-studio/models.mjs';
import { geometry } from '../../car-studio/garage.mjs';

for (const id of Object.keys(cars)) {
  test(id + ' concept has finite geometry, grounded tyres and an in-cabin wheel', () => {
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
      if (m.material===paint) panels.push(m);
    });
    assert.equal(wheels.length,4);
    for (const wheel of wheels) assert.ok(Math.abs(new Box3().setFromObject(wheel,true).min.y)<1e-6);
    assert.ok(panels.some(m=>m.geometry.type==='BufferGeometry'));
    const controls = root.children.find(m=>m.isGroup);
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
