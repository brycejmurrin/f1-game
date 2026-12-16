import test from 'node:test';
import assert from 'node:assert/strict';
import {field,score} from '../../car-studio/series.mjs';

const cars=Array.from({length:22},(_,i)=>({team:{id:'team'+(i>>1)},driverId:'car'+i}));
test('mixed teams keep their class from qualifying to a reordered grid',()=>{
  for (const id of ['F2','F3','GT']) for (const player of cars) {
    const get=field(cars,player,id,'mixed');
    const race=field([...cars].reverse(),player,id,'mixed');
    assert.equal(get(player).id,id);
    assert.equal(new Set(cars.map(get)).size,3);
    for (const [i,c] of cars.entries()) {
      assert.equal(get(c),race({...c}));
      assert.equal(get(c),get(cars[i^1]));
    }
  }
});
test('same-class and F1 opponents use different drive maps',()=>{
  const same=field(cars,cars[1],'GT','same');
  const open=field(cars,cars[1],'GT','open');
  assert.ok(cars.every(c=>same(c).fixedWing));
  assert.deepEqual(cars.filter(open),[cars[1]]);
  assert.equal(open({}).id,'GT');
});
test('cup scores official order once per round, with no DNF or DSQ points',()=>{
  const first=score(null,[cars[1],cars[0],{...cars[2],retired:true},{...cars[3],dsq:true}],'monza');
  const second=score(first,cars,'spa');
  assert.deepEqual(first.table.map(r=>r.points),[25,18,0,0]);
  assert.deepEqual(second.tracks,['monza','spa']);
  assert.equal(second.table[0].points,43);
  assert.equal(second.table[0].wins,1);
});
