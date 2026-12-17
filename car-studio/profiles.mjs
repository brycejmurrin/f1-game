// Hardware stays with its team and class, separate from owned parts and paint.
// Store both snapshots under the existing key so Garage exports include them.
const packages = ['standard','sprint','endurance'];
export const choices = {
  front:packages, rear:packages, body:packages,
  rim:['standard','silver','gold','black'], band:['standard','red','yellow','white'],
  trim:['standard','ice','ember','lime'], wheel:['standard','sport','endurance'],
  dash:['standard','contrast','minimal']
};

function normalise(source) {
  const result = {};
  for (const [field,values] of Object.entries(choices)) {
    const value = source?.[field];
    result[field] = values.includes(value) ? value : values[0];
  }
  return Object.freeze(result);
}

export const presets = {
  Sprint: normalise({front:'sprint',rear:'sprint',body:'sprint',rim:'black',band:'red',
    trim:'ember',wheel:'sport',dash:'minimal'}),
  Endurance: normalise({front:'endurance',rear:'endurance',body:'endurance',rim:'silver',
    band:'white',trim:'ice',wheel:'endurance',dash:'contrast'})
};

const same = (a,b) => Object.keys(choices).every(k=>a[k]===b[k]);
export function profiles(store) {
  let lastKey, revision, value, slots;
  function key(id,team) {
    if (!['F2','F3','GT'].includes(id) || !team) throw new Error('Missing class or team');
    return 'carDesign.' + id + '.' + team;
  }
  function read(id,team) {
    const k=key(id,team), rev=store.keyRevision(k);
    if (lastKey!==k || revision!==rev) {
      const record=store.get(k,null);
      const next=normalise(record);
      // Saving a snapshot alone does not invalidate a running preview.
      if (lastKey!==k || !same(value,next)) value=next;
      slots={};
      for (const name of ['A','B']) {
        const item=record?.slots?.[name];
        if (item && typeof item==='object' && !Array.isArray(item)) slots[name]=normalise(item);
      }
      lastKey=k;
      revision=rev;
    }
    return value;
  }
  function change(id,team,patch) {
    const current=read(id,team);
    const next=normalise(patch===null ? null : {...current,...patch});
    return store.set(key(id,team),{...next,slots});
  }

  // The 'before' view is scoped to one open dialog. It never touches the save.
  function edit(id,team) {
    const opening=read(id,team), undo=[];
    let comparing=false;
    const current=()=>read(id,team);
    function apply(patch) {
      const before=current();
      comparing=false;
      const ok=change(id,team,patch);
      if (!same(before,current())) {
        undo.push(before);
        if (undo.length>24) undo.shift();
      }
      return ok;
    }
    return {
      id,team,apply,
      preview:()=>comparing ? opening : current(),
      compare(){ comparing=!comparing && !same(opening,current()); },
      undo(){ comparing=false; return undo.length ? change(id,team,undo.pop()) : true; },
      save(name){
        if (!['A','B'].includes(name)) return false;
        const active=current();
        return store.set(key(id,team),{...active,slots:{...slots,[name]:active}});
      },
      load(name){
        current();
        return ['A','B'].includes(name) && !!slots[name] && apply(slots[name]);
      },
      state(){
        const active=current();
        return {comparing,changed:!same(opening,active),canUndo:!!undo.length,
          A:slots.A,B:slots.B,standard:same(active,normalise(null))};
      }
    };
  }
  return {read,change,edit};
}
