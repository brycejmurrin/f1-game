// Visual overrides are independent of the driver's purchased parts and F1 setup.
// Paint lives in the native CustomLiveries catalogue for this model.
const packages = ['standard','sprint','endurance'];
const choices = {
  front:packages, rear:packages, body:packages,
  rim:['standard','silver','gold','black'], band:['standard','red','yellow','white'],
  trim:['standard','ice','ember','lime']
};

function normalise(source) {
  const result = {};
  for (const [field,values] of Object.entries(choices)) {
    const value = source?.[field];
    result[field] = values.includes(value) ? value : values[0];
  }
  return Object.freeze(result);
}

export function profiles(store) {
  let lastKey, revision, value;
  function key(id,team) {
    if (!['F2','F3','GT'].includes(id) || !team) throw new Error('Missing class or team');
    return 'carDesign.' + id + '.' + team;
  }
  function read(id,team) {
    const k=key(id,team), rev=store.keyRevision(k);
    if (lastKey!==k || revision!==rev) {
      value=normalise(store.get(k,null));
      lastKey=k;
      revision=rev;
    }
    return value;
  }
  function change(id,team,patch) {
    const current=read(id,team);
    const next=patch===null ? null : normalise({...current,...patch});
    return store.set(key(id,team),next);
  }
  return {read,change};
}
