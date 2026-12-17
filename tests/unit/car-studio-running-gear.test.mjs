import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadCar3D} from '../../tools/car/cockpit-pale-sweep.mjs';
import {runningGear} from '../../car-studio/running-gear.mjs';
import {cars} from '../../car-studio/models.mjs';
import {classParts} from '../../car-studio/native-parts.mjs';

const {Car3D,Teams,Parts}=loadCar3D();
const team=Teams.LIST[0];
const parts=Parts.getVisualTiers(Parts.getFactorySetup(team),team);
const api={wheelKit:Car3D,wheels:{tints:()=>({})}};
const empty=()=>({pos:[],nrm:[],col:[],idx:[],mat:[]});

for (const id of ['F2','F3','GT']) {
  test(`${id} shares wear variants per axle and restores the garage wheels after a stop`,()=>{
    const spec=cars[id];
    const [front,opposite,rear]=runningGear(api,id,spec,empty(),parts);
    const car={tyreWear:.7,tyreWearF:.49,tyreWearR:0};
    assert.equal(front.tread(car),front.rotating);
    car.tyreWearF=.5;
    const worn=front.tread(car);
    assert.equal(worn,opposite.tread(car));
    assert.equal(rear.tread(car),rear.rotating);
    let tread=false,dust=false;
    for (let i=0;i<worn.pos.length;i+=3) {
      const radius=Math.hypot(worn.pos[i+1],worn.pos[i+2]);
      assert.ok(radius<=spec.front[2]+1e-6);
      if (radius>spec.front[2]*.99 && worn.col[i]>front.rotating.col[i]) tread=true;
      if (radius<spec.rim*.0127 && worn.col[i]<front.rotating.col[i]) dust=true;
    }
    assert.ok(tread && dust);
    car.flatSpot=.18;
    const scar=front.tread(car);
    assert.ok(scar.pos.some((v,i)=>v!==worn.pos[i]));
    assert.equal(rear.tread(car),rear.rotating);
    assert.equal(front.tread({tyreWear:0}),front.rotating);
    assert.ok(rear.tread({tyreWear:.5})!==rear.rotating);
  });
}

test('feeder front and rear slot gaps change independently with the aero kit',()=>{
  for (const id of ['F2','F3']) {
    const wing=profile=>classParts(id,parts,profile)._visual.aero;
    const base=wing({}), front=wing({front:'sprint'}), rear=wing({rear:'sprint'});
    assert.ok(base.fwGap>0 && base.rwGap>0);
    assert.ok(front.fwGap>base.fwGap && rear.rwGap>base.rwGap);
    assert.equal(front.rwGap,base.rwGap);
    assert.equal(rear.fwGap,base.fwGap);
  }
});

test('field models omit the parked copy and dynamic wear meshes',()=>{
  const [front]=runningGear({...api,rival:true},'F2',cars.F2,null,parts);
  assert.ok(front.rotating.pos.length && front.fixed.pos.length);
  assert.equal(front.tread({tyreWear:1,flatSpot:1}),front.rotating);
});

test('the visible tyre wear switch disables both pickup and flat spots',t=>{
  const [front]=runningGear(api,'F2',cars.F2,empty(),parts);
  const before=Object.getOwnPropertyDescriptor(globalThis,'GfxQuality');
  t.after(()=>{
    if (before) Object.defineProperty(globalThis,'GfxQuality',before);
    else delete globalThis.GfxQuality;
  });
  globalThis.GfxQuality={feature:name=>name!=='tyreWearVisual'};
  assert.equal(front.tread({tyreWear:1,flatSpot:1}),front.rotating);
});
