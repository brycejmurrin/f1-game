// Season race settings lock the CAR MODEL row to F1 (#15664).
import test from 'node:test';
import assert from 'node:assert/strict';
import {makeDom} from '../helpers/mini-dom.mjs';

function memory() {
  const saved=new Map();
  return {rev:0,get:(k,d)=>saved.get(k)??d,
    set(k,v){ saved.set(k,structuredClone(v)); this.rev++; return true; },
    keyRevision(){return this.rev;}};
}

function dom() {
  const d=makeDom(), {document}=d, create=document.createElement, byId=document.getElementById;
  const extend=el=>{
    if (el.after) return el;
    const sibling=offset=>node=>{
      const parent=el.parentNode, at=parent.children.indexOf(el)+offset;
      parent.children.splice(at,0,node); node.parentNode=node.parentElement=parent;
    };
    el.after=sibling(1); el.before=sibling(0);
    el.options=[]; el.add=option=>el.options.push(option);
    el.getContext=()=>null;
    return el;
  };
  document.createElement=tag=>extend(create(tag));
  document.getElementById=id=>extend(byId(id));
  return d;
}

const GLOBALS=['document','GameStore','SettingRow','MutationObserver','Option','requestAnimationFrame','cancelAnimationFrame',
  'CustomLiveries','Parts','CarMaterials','Helmets','PhysicsConsts','Car3D','CarWheels','CarMesh','M4','HudReadouts','Log','Tracks'];

async function installFixture(t, extra={}) {
  const d=dom(), {document}=d, previous={};
  for (const k of GLOBALS) previous[k]=globalThis[k];
  t.after(()=>{ for (const k of GLOBALS) { if (previous[k]===undefined) delete globalThis[k]; else globalThis[k]=previous[k]; } });
  const tiles={};
  const row=(id,_label,values)=>{
    const group=document.createElement('div');
    for (const [value] of values || []) { const b=document.createElement('button'); b.dataset.value=value; group.appendChild(b); }
    return tiles[id]={row:document.createElement('div'),group,paint(v){ this.value=v; }};
  };
  const watch=new Map();
  Object.assign(globalThis,{document,GameStore:{store:memory(),seasonDriverId:()=>'d'},
    SettingRow:{tiles:row,build:row,paint(){},wire(){}},
    MutationObserver:class{constructor(f){this.f=f;} observe(el){ watch.set(el,this.f); }},
    Option:class{constructor(text,value){this.text=text;this.value=value;}},
    requestAnimationFrame:()=>0,cancelAnimationFrame(){},
    CustomLiveries:{create:()=>({resolveLivery:()=>({c1:[1,0,0],c2:[0,0,1]})})},
    Parts:{getVisualTiers:()=>({})},CarMaterials:{SURFACES:{}},Helmets:{},PhysicsConsts:{},
    Car3D:{appearanceParts:()=>({_ids:''})},CarWheels:{},CarMesh:{},M4:{},HudReadouts:{},Log:{warn(){}},Tracks:{LIST:[]}});
  const bay=document.getElementById('carsetup');
  for (const id of ['cs-titlebar','cs-aero','cs-stats-inner']) bay.appendChild(document.getElementById(id));
  document.getElementById('race-settings').appendChild(document.getElementById('rs-laps'));
  const team={id:'ferrari',name:'Ferrari',color:[1,0,0],color2:[1,1,1]};
  const calls={on:true,season:false,flow:'gp'};
  const setup={game:{get flow(){ return calls.flow; }},team:()=>team,garageSeat:()=>({num:16}),previewKey:()=>'k',getTeamParts:()=>({}),
    draft:()=>null,fixed:()=>false,classOn:()=>calls.on,season:()=>calls.season,
    setModelPaint(){ return true; }, openPaint(){}};
  const raceModel=id=>({id,key:id,drive:{description:id+' car'},release(){}});
  const garage=await import('../../car-studio/garage.mjs');
  if (extra.installFrom) {
    garage.installFrom(bay,{get flow(){ return calls.flow; },dashKph:v=>v,teamIdx:0,daily:{current:()=>null},livDraftOverride:null},
      {classOn:setup.classOn,factoryLivery(){},setModelPaint:setup.setModelPaint,openPaint:setup.openPaint},
      {previewKey:setup.previewKey,garageSeat:setup.garageSeat,getTeamParts:setup.getTeamParts,raceModel});
  } else {
    garage.install(bay,v=>v,setup,raceModel);
  }
  const settings=document.getElementById('race-settings');
  const live=()=>tiles['rs-model'].group.children.filter(b=>!b.disabled).map(b=>b.dataset.value);
  return {document,tiles,calls,setup,live,sync:()=>watch.get(settings)(),picker:document.getElementById('cs-model')};
}

test('season race settings lock the class row to F1 (#15664)', async t=>{
  const {tiles,calls,live,sync,picker}=await installFixture(t);
  assert.deepEqual(live(),['','F2','F3','GT'], 'free play keeps every class tile live');
  picker.value='F2'; picker.onchange();
  assert.equal(tiles['rs-model'].value,'F2');
  calls.season=true; calls.on=false; calls.flow='season'; sync();
  assert.deepEqual(live(),[''], 'a season leaves only the F1 tile live');
  assert.equal(tiles['rs-model'].value,'', 'the row paints F1 while a season is on');
  picker.value='GT'; picker.onchange();
  assert.equal(picker.value,'F2', 'a season cannot pick GT from race settings');
  assert.equal(tiles['rs-model'].value,'');
  calls.season=false; calls.on=true; calls.flow='gp'; sync();
  assert.deepEqual(live(),['','F2','F3','GT'], 'leaving the season restores the other class tiles');
});

test('career, time trial and free play still offer the class row (#15664)', async t=>{
  const {calls,live,sync,picker}=await installFixture(t);
  calls.on=false; calls.flow='career'; sync();
  assert.deepEqual(live(),['','F2','F3','GT'], 'career race settings stay unchanged');
  picker.value='F3'; picker.onchange();
  assert.equal(picker.value,'F3');
  calls.flow='gp'; sync();
  assert.deepEqual(live(),['','F2','F3','GT'], 'time trial / F1-set modes keep the pick (#14592)');
});

test('installFrom reads G.flow so a season locks the row without a setup.season stub (#15664)', async t=>{
  const {calls,live,sync}=await installFixture(t,{installFrom:true});
  assert.deepEqual(live(),['','F2','F3','GT']);
  calls.flow='season'; calls.on=false; sync();
  assert.deepEqual(live(),[''], 'installFrom locks non-F1 tiles when G.flow is season');
  calls.flow='career'; sync();
  assert.deepEqual(live(),['','F2','F3','GT'], 'career flow does not lock the row');
});
