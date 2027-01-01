import test from 'node:test';
import assert from 'node:assert/strict';
import {field,score,classPosition,createSeries} from '../../car-studio/series.mjs';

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

test('equal points use finishing positions and shared ranks, never driver IDs',()=>{
  const [a,b,c,d]=cars;
  const first=score(null,[d,b,a,c],'spa');
  // P2 + P4 ties P3 + P3 on 30 points. The runner-up finish breaks the tie.
  const next=score(JSON.parse(JSON.stringify(first)),[d,c,a,b],'monza');
  assert.deepEqual(next.table.map(r=>r.id),[d,b,c,a].map(r=>r.driverId));
  assert.deepEqual(next.table.map(r=>r.rank),[1,2,2,4]);
  assert.equal(score(next,cars,'spa'),next);
  assert.equal(first.table[0].wins,1);
  const legacy=score({tracks:['spa'],table:[{id:b.driverId,wins:1,points:25}]},[a],'monza');
  assert.deepEqual(legacy.table.map(r=>r.rank),[1,1]);
});

test('class position responds to overtakes, retirement and disqualification',()=>{
  const p=cars[0], get=field(cars,p,'GT','mixed');
  assert.equal(classPosition([cars[2],cars[1],p],p,get),'GT P2');
  assert.equal(classPosition([p,cars[2],cars[1]],p,get),'GT P1');
  assert.equal(classPosition([{...cars[1],retired:true},{...cars[6],dsq:true},p],p,get),'GT P1');
  assert.equal(classPosition([],p,get),'');
});

test('field choices follow the car, season qualifying and HUD use the effective field',t=>{
  const label={textContent:'POS'},row={append(){}};
  let controls;
  globalThis.SettingRow={build:()=>({row}),wire:(_,c)=>controls=c,paint(){}};
  globalThis.document={createElement:()=>({}),querySelector:()=>label};
  t.after(()=>{ delete globalThis.document; delete globalThis.SettingRow; });
  const game={session:'race',ranked:[cars[1],cars[0]]};
  const series=createSeries({after(){}},{game,fixed:()=>false});
  series.fit({id:'F3'});
  controls.write('mixed');
  series.fit({id:'GT'});
  assert.equal(controls.read(),'same');
  series.fit({id:'F3'});
  assert.equal(controls.read(),'mixed');
  const race=series.start(cars,cars[0],false,false);
  race.hud();
  assert.equal(label.textContent,'F3 P2');
  race.release();
  assert.equal(label.textContent,'POS');
  game.seasonMode=true;
  series.sync();
  assert.equal(row.hidden,true);
  assert.equal(series.key(),'F3/same');
  game.seasonMode=false;
  assert.equal(series.key(),'F3/mixed');
  const trial=series.start(cars,cars[0],false,true);
  [65,0,Infinity,61].forEach(trial.lap);
  trial.hud();
  assert.equal(label.textContent,'2/3');
  trial.release();
  assert.equal(label.textContent,'POS');
});

test('a THIS WEEKEND sprint is not a cup round, and the next ordinary race still is',t=>{
  const saved=new Map(), row={append(){}};
  const node=()=>({style:{},append(){},prepend(){}});
  let controls;
  globalThis.SettingRow={build:()=>({row}),wire:(_,c)=>controls=c,paint(){}};
  globalThis.document={createElement:node,getElementById:node,querySelector:()=>null};
  globalThis.GameStore={seasonDriverId:()=>'car0',store:{get:(k,d)=>saved.get(k) ?? d,set:(k,v)=>{saved.set(k,v);return true;}}};
  globalThis.Tracks={LIST:[{id:'monza',name:'MONZA'}]};
  let event={kind:'sprint'};
  globalThis.RealWeekend={running:()=>event};
  t.after(()=>{ for (const k of ['SettingRow','document','GameStore','Tracks','RealWeekend']) delete globalThis[k]; });
  const series=createSeries({after(){}},{game:{session:'race',trackIdx:0,driverIdx:0},fixed:()=>false,team:()=>({id:'team0'})});
  series.fit({id:'GT'});
  controls.write('cup');
  const race=()=>series.start(cars,cars[0],false,false).finish(cars,{id:'monza'});
  race();
  assert.equal(saved.size,0);
  event=null;
  race();
  assert.deepEqual(saved.get('classCup1/GT/car0').tracks,['monza']);
});

test('a JUMP IN real race is not a cup round, and the next ordinary race still is (#16438)',t=>{
  const saved=new Map(), row={append(){}};
  const node=()=>({style:{},append(){},prepend(){}});
  let controls, live=true;
  globalThis.SettingRow={build:()=>({row}),wire:(_,c)=>controls=c,paint(){}};
  globalThis.document={createElement:node,getElementById:node,querySelector:()=>null};
  globalThis.GameStore={seasonDriverId:()=>'car0',store:{get:(k,d)=>saved.get(k) ?? d,set:(k,v)=>{saved.set(k,v);return true;}}};
  globalThis.Tracks={LIST:[{id:'monza',name:'MONZA'}]};
  t.after(()=>{ for (const k of ['SettingRow','document','GameStore','Tracks']) delete globalThis[k]; });
  const game={session:'race',trackIdx:0,driverIdx:0,realRace:{isActive:()=>live}};
  const series=createSeries({after(){}},{game,fixed:()=>false,team:()=>({id:'team0'})});
  for (const id of ['F2','F3','GT']) {
    live=true;
    series.fit({id});
    controls.write('cup');
    const race=()=>series.start(cars,cars[0],false,false).finish(cars,{id:'monza'});
    race();
    assert.equal(saved.has(`classCup1/${id}/car0`),false,id+': the real race stores nothing');
    live=false;
    race();
    assert.deepEqual(saved.get(`classCup1/${id}/car0`).tracks,['monza'],id+': the ordinary race counts');
  }
});
