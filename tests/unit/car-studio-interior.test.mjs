// Run with node --test tests/unit/car-studio-interior.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as T from '../../vendor/three-0.187.0/three.webgpu.min.js';
import {runFiles} from '../helpers/camera-rig.mjs';
import {cabinTrim} from '../../car-studio/models.mjs';
import {geometry} from '../../car-studio/garage.mjs';

const context=vm.createContext({});
runFiles(context,['js/car/car-materials.js','js/car/cockpit-rig.js']);
const {rig,surfaces}=vm.runInContext('({rig:CockpitRig,surfaces:CarMaterials.SURFACES})',context);
rig.init({createMesh:data=>data});
const {pos,idx}=rig.getCockpitCabin('team',{c1:[1,0,0]});
const backing=new T.Mesh(new T.BufferGeometry());
backing.geometry.setAttribute('position',new T.Float32BufferAttribute(pos,3));
backing.geometry.setIndex([...idx]);
backing.material.side=T.DoubleSide;

for (const id of ['F2','F3']) {
  test(`${id} covers native tub behind shoulder pockets and switch banks`,()=>{
    const root=cabinTrim(id);
    root.updateMatrixWorld();
    // Sample horizontal sections through both known intersections in
    // native space, before applying the shared class transform.
    for(const s of [-1,1]) for(const y of [.49,.50,.52,.54,.65]){
      for(const z of [.30,.32,.33,.34,.36]){
        const ray=new T.Raycaster(new T.Vector3(s*.16,y,z),new T.Vector3(s,0,0),0,.15);
        const hit=ray.intersectObjects([backing,root])[0];
        assert.ok(hit && hit.object!==backing,'Exposed backing at '+[s,y,z]);
      }
    }
  });
  test(`${id} bakes local pocket shading without the exterior carbon weave`,()=>{
    const root=cabinTrim(id);
    root.updateMatrixWorld();
    const ray=new T.Raycaster(new T.Vector3(.16,.52,.32),new T.Vector3(1,0,0));
    const wall=ray.intersectObject(root)[0].object;
    const baked=geometry(wall,surfaces);
    assert.ok(!baked.mat.includes(surfaces.carbon));
    const red=baked.col.filter((_,i)=>i%3===0);
    assert.ok(Math.min(...red)>0 && Math.max(...red)>2*Math.min(...red));
  });
}
