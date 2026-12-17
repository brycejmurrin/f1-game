import test from 'node:test';
import assert from 'node:assert/strict';
import {Raycaster, Vector3} from '../../vendor/three-0.187.0/three.webgpu.min.js';
import {build, cabinTrim} from '../../car-studio/models.mjs';
import {geometry} from '../../car-studio/garage.mjs';

// Local +X is the driver's left. Include the steering wheel and inner liner
// so a later trim change cannot hide the controls or cover the door pocket.
function car() {
  const {root} = build('GT',{race:true});
  root.add(cabinTrim('GT'));
  root.updateMatrixWorld(true);
  return root;
}

function sightline(root,from,to) {
  const eye = new Vector3(...from);
  const direction = new Vector3(...to).sub(eye).normalize();
  return new Raycaster(eye,direction).intersectObjects(root.children);
}

test('GT door release is visible past the shoulder in both onboard seats',()=>{
  const root = car();
  for (const x of [.33,.355,.38]) for (const z of [-.23,-.18]) {
    for (const pullZ of [.198,.245]) {
      const [hit] = sightline(root,[x,1.043,z],[.625,.744,pullZ]);
      assert.equal(hit?.object.material.name,'GT door pulls');
    }
  }
});

test('GT webbing leaves the upper switch legends visible',()=>{
  const root = car();
  for (const target of [[.028,.728,.449],[-.047,.728,.413],[-.123,.728,.38]]) {
    const [hit] = sightline(root,[.355,1.043,-.23],target);
    assert.ok(hit && hit.point.distanceTo(new Vector3(...target))<.005);
  }
});

test('GT windscreen and side windows share a single transparent exterior layer',()=>{
  const root = car();
  const panes = root.children.filter(m=>m.userData.gtPane);
  assert.equal(panes.length,1);
  const [pane] = panes;
  assert.ok(pane.material.transparent && pane.material.opacity < 1);
  const surfaces = {glass:5};
  assert.equal(geometry(pane,surfaces).idx.length,0);
  const baked = geometry(pane,surfaces,true);
  assert.equal(baked.idx.length,pane.geometry.index.count);
  assert.ok(baked.mat.every(id=>id===surfaces.glass));
  for (const eye of [[.13,1.06,3],[1.7,1,.1]]) {
    const [hit,inside] = sightline(root,eye,[.355,.82,.325]);
    assert.equal(hit?.object,pane);
    assert.ok(inside && !inside.object.userData.gtGlass);
  }
});
