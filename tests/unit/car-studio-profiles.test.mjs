import test from 'node:test';
import assert from 'node:assert/strict';
import {makeDom} from '../helpers/mini-dom.mjs';
import {profiles,presets} from '../../car-studio/profiles.mjs';
import {createPanel} from '../../car-studio/profile-panel.mjs';

function memory() {
  const saved=new Map();
  return {rev:0,get:(k,d)=>saved.get(k)??d,
    set(k,v){ saved.set(k,structuredClone(v)); this.rev++; return true; },
    keyRevision(){return this.rev;}};
}

test('parts snapshots persist per team and class, while compare and undo stay in the editing session',()=>{
  const store=memory();
  const session=profiles(store).edit('F3','mercedes');
  const original=session.preview();
  session.apply(presets.Sprint);
  session.save('A');
  const revision=store.rev;
  session.compare();
  assert.equal(session.preview(),original);
  assert.equal(store.rev,revision);
  assert.deepEqual(profiles(store).read('F3','mercedes'),presets.Sprint);
  session.apply(presets.Endurance);
  session.save('B');
  assert.equal(session.state().comparing,false);
  session.apply(null);
  assert.deepEqual(session.preview(),original);
  session.undo();
  assert.deepEqual(session.preview(),presets.Endurance);
  const other=profiles(store);
  assert.equal(other.edit('F2','mercedes').load('B'),false);
  assert.equal(other.edit('F3','ferrari').load('A'),false);
  const reopened=other.edit('F3','mercedes');
  assert.equal(reopened.state().canUndo,false);
  assert.equal(reopened.load('A'),true);
  assert.deepEqual(reopened.preview(),presets.Sprint);
  reopened.apply(null);
  assert.equal(reopened.load('B'),true);
  assert.deepEqual(reopened.preview(),presets.Endurance);
});

test('parts panel keeps its steering selector and offers the correct preview and slot actions',t=>{
  const dom=makeDom();
  const previous=globalThis.document;
  globalThis.document=dom.document;
  t.after(()=>{ if(previous) globalThis.document=previous; else delete globalThis.document; });
  const session=profiles(memory()).edit('GT','ferrari');
  const panel=createPanel({onChange:session.apply,onAction:(action,name)=>session[action](name)});
  const show=()=>panel.paint('GT',session.preview(),{},session.state());
  const button=name=>panel.element.querySelectorAll('button').find(b=>b.textContent===name);
  const wheel=()=>panel.element.querySelectorAll('select').find(s=>s.name==='wheel');
  show();
  const initial=wheel();
  assert.equal(button('Load A').disabled,true);
  dom.dispatch(button('Sprint'),{type:'click'});
  show();
  assert.equal(wheel(),initial);
  assert.equal(initial.value,'sport');
  dom.dispatch(button('Save A'),{type:'click'});
  show();
  assert.equal(button('Load A').disabled,false);
  dom.dispatch(button('Before'),{type:'click'});
  show();
  assert.equal(button('Replace A').disabled,true);
  assert.equal(button('Now').disabled,false);
});

// mini-dom lacks ChildNode.before/after and HTMLSelectElement.add: enough of each.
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

async function installFixture(t) {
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
  const frames=[];
  Object.assign(globalThis,{document,GameStore:{store:memory(),seasonDriverId:()=>'d'},
    SettingRow:{tiles:row,build:row,paint(){},wire(){}},
    MutationObserver:class{constructor(f){this.f=f;} observe(el){ watch.set(el,this.f); }},
    Option:class{constructor(text,value){this.text=text;this.value=value;}},
    requestAnimationFrame:f=>frames.push(f),cancelAnimationFrame(){},
    CustomLiveries:{create:()=>({resolveLivery:()=>({c1:[1,0,0],c2:[0,0,1]})})},
    Parts:{getVisualTiers:()=>({})},CarMaterials:{SURFACES:{}},Helmets:{},PhysicsConsts:{},
    Car3D:{appearanceParts:()=>({_ids:''})},CarWheels:{},CarMesh:{},M4:{},HudReadouts:{},Log:{warn(){}},Tracks:{LIST:[]}});
  // The garage shell: the bay with its aero button and stats, race settings with its laps row.
  const bay=document.getElementById('carsetup');
  for (const id of ['cs-titlebar','cs-aero','cs-stats-inner']) bay.appendChild(document.getElementById(id));
  document.getElementById('race-settings').appendChild(document.getElementById('rs-laps'));
  const options=document.getElementById('cs-options');
  const team={id:'ferrari',name:'Ferrari',color:[1,0,0],color2:[1,1,1]};
  const calls={paint:[],openPaint:0,released:0,on:true};
  // A stand-in for js/garage/setup-sheet.js: setModelPaint keeps the pane, and the PARTS
  // tab's build mounts it into the one tabpanel, #cs-options.
  const sheet={pane:null,open(){ options.replaceChildren(); sheet.pane.build(options); },
    leave(){ options.replaceChildren(); sheet.pane.leave(); }};
  const setup={game:{},team:()=>team,garageSeat:()=>({num:16}),previewKey:()=>'k',getTeamParts:()=>({}),
    draft:()=>null,fixed:()=>false,classOn:()=>calls.on,
    setModelPaint(paint,id,pane){ calls.paint.push([id,pane]); sheet.pane=pane; return true; },
    openPaint(){ calls.openPaint++; }};
  const raceModel=id=>({id,key:id,drive:{description:id+' car'},release(){ calls.released++; }});
  const {install}=await import('../../car-studio/garage.mjs');
  install(bay,v=>v,setup,raceModel);
  return {d,document,bay,options,sheet,setup,calls,frames,tiles,reopen:()=>watch.get(bay)()};
}

test('an F2/GT pick hands the sheet a PARTS pane and creates no dialog (#12952)',async t=>{
  // #12952: the parts editor is the Garage sheet's PARTS tab, beside LIVERY; never a dialog.
  const {document,bay,options,sheet,calls}=await installFixture(t);
  const tiles=document.getElementById('cs-model');
  assert.equal(tiles.tagName,'SELECT');
  tiles.value='F2';
  tiles.onchange();
  assert.deepEqual(calls.paint.map(([id,pane])=>[id,!!pane]),[['F2',true]]);
  assert.equal(sheet.pane.label,'PARTS');
  assert.equal(sheet.pane.sub(),'F2');
  assert.equal(sheet.pane.custom(),false,'standard parts are not flagged');
  sheet.open();
  const panel=options.querySelector('.cs-profile');
  assert.ok(panel,'the parts controls mount inside the sheet tabpanel');
  for (const name of ['Exterior','Cockpit','Before','Undo','Sprint','Endurance','Restore standard parts','Save A','Load A','Save B','Load B','EDIT LIVERY'])
    assert.ok(panel.querySelectorAll('button').some(b=>b.textContent===name),name+' is in the PARTS tab');
  assert.equal(panel.querySelectorAll('select').length,8,'every part field is in the tab');
  assert.equal(document.querySelectorAll('dialog').length,0,'no dialog anywhere');
  assert.equal(document.getElementById('cs-design').tagName,'DIV','no #cs-design was ever built (mini-dom auto-creates a div)');
  assert.equal(panel.querySelectorAll('.cp-close').length,0,'no close button: the sheet owns Back');
  // EDIT LIVERY switches the sheet's tab in place: it closes nothing first.
  panel.querySelectorAll('button').find(b=>b.textContent==='EDIT LIVERY').click();
  assert.equal(calls.openPaint,1);
  // A preset writes the save and flags the tab; the bay car refits behind the sheet.
  const released=calls.released;
  panel.querySelectorAll('button').find(b=>b.textContent==='Sprint').click();
  assert.equal(sheet.pane.custom(),true);
  assert.ok(calls.released>released,'the bay model refits on a parts change');
  // The bay's PARTS shortcut opens the sheet tab, not a popup.
  const parts=bay.querySelectorAll('button').find(b=>b.textContent==='PARTS');
  assert.equal(parts.hidden,false);
  assert.equal(parts.getAttribute('aria-haspopup'),null);
  let tabbed=0;
  document.getElementById('cs-tab-model').onclick=()=>tabbed++;
  parts.click();
  assert.equal(tabbed,1);
  sheet.leave();
  // Back to F1: the sheet drops the tab.
  tiles.value='';
  tiles.onchange();
  assert.deepEqual(calls.paint.at(-1),['',null]);
  assert.equal(parts.hidden,true);
});

test('a garage where the F1 set races names the F1 car, and the pick returns in free play (#14592)',async t=>{
  const {document,bay,calls,tiles,reopen}=await installFixture(t);
  const picker=document.getElementById('cs-model'), aero=document.getElementById('cs-aero');
  const stats=document.getElementById('cs-stats-inner'), bar=tiles['cs-model-tiles'];
  const parts=bay.querySelectorAll('button').find(b=>b.textContent==='PARTS');
  const state=()=>({tile:bar.value,caption:stats.getAttribute('data-summary') || null,parts:!parts.hidden,aero:!aero.hidden,
    live:bar.group.children.filter(b=>!b.disabled).map(b=>b.dataset.value)});
  const all=['','F2','F3','GT'], f1={tile:'',caption:null,parts:false,aero:true,live:['']};
  picker.value='F2'; picker.onchange();
  const free=state();
  assert.deepEqual(free,{tile:'F2',caption:'F2 · Turbo V6 / Ratings for team & setup only',parts:true,aero:false,live:all});
  calls.on=false; reopen();
  assert.deepEqual(state(),f1,'Time Trial, season, career or friend room');
  assert.equal(picker.value,'F2','the pick is kept');
  // Race settings can still change the pick while the F1 set is in force.
  picker.value='GT'; picker.onchange();
  assert.deepEqual(state(),f1,'a new pick does not leak into the F1 garage');
  calls.on=true; reopen();
  assert.deepEqual(state(),{tile:'GT',caption:'GT · Brake early / Ratings for team & setup only',parts:true,aero:false,live:all});
});
