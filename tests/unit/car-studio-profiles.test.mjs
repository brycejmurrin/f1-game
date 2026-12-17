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

test('parts snapshots persist per team and class, while compare and undo stay in the dialog',()=>{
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
