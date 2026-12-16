// The bay draws one indexed, vertex-coloured mesh per parked car. Bake the
// hierarchy once on a GarageScene cache miss, using its existing GPU lifetime.
export function geometry(root, surfaces, exterior=false) {
  const data = {pos:[], nrm:[], col:[], idx:[], mat:[]};
  root.updateMatrixWorld(true);
  root.traverse(node => {
    if (!node.isMesh) return;
    // Only exterior views use the smoked panes in the opaque car pass.
    if (node.material.transparent && !(exterior && node.userData.gtGlass)) return;
    const geo = node.geometry.clone().applyMatrix4(node.matrixWorld);
    const {position, normal} = geo.attributes;
    const surface = node.userData.gtGlass ? surfaces.glass : node.material.metalness > .5 ? surfaces.metal
      : node.material.roughness > .65 ? surfaces.rubber
      : node.material.roughness > .4 ? surfaces.carbon : surfaces.paint;
    const base = data.pos.length / 3;
    const color = node.material.color.clone().convertLinearToSRGB();
    for (let i=0; i<position.count; i++) {
      data.pos.push(position.getX(i), position.getY(i), position.getZ(i));
      data.nrm.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      data.col.push(color.r, color.g, color.b);
      data.mat.push(surface);
    }
    const indices = geo.index?.array;
    for (let i=0; i<(indices?.length ?? position.count); i+=3) {
      const a = base+(indices?.[i] ?? i);
      const b = base+(indices?.[i+1] ?? i+1);
      const c = base+(indices?.[i+2] ?? i+2);
      data.idx.push(a,b,c);
      if (node.material.side === 2) data.idx.push(c,b,a);
    }
  });
  return data;
}

// Share the F1 preview stamp, which already accounts for career fits, team,
// legality and seat. A paint draft can change the resolved recipe under the
// same livery ID, so also watch the memoised livery object.
export function fittedModel(make, setup, api, id) {
  let model, stamp, paint, previous;
  return () => {
    const key = setup.previewKey(), livery = setup.livery();
    if (model && stamp === key && paint === livery) return model;
    const team = setup.team(), num = setup.garageSeat()?.num;
    const fitted = api.parts.getVisualTiers(setup.getTeamParts(team.id),team);
    const parts = api.wheelKit.appearanceParts(fitted,livery);
    const variant = JSON.stringify([key,parts._ids,livery,num]);
    if (previous !== variant) {
      const next = make(id,{...api,team,num,livery},parts);
      next.key += '/' + variant;
      model?.release();
      model = next;
      previous = variant;
    }
    stamp = key;
    paint = livery;
    return model;
  };
}

export function install(bay, speed, setup, raceModel) {
  const picker = document.createElement('select');
  picker.id = 'cs-model';
  picker.className = 'cs-view-btn';
  picker.style.colorScheme = 'dark';
  picker.setAttribute('aria-label','Player car for this session');
  picker.title = 'Drive this car until you change it or reload. Experimental cars share F1 handling.';
  const choices = [['','F1'],['F2','F2'],['F3','F3'],['GT','GT']];
  for (const [id,name] of choices) picker.add(new Option('CAR · ' + name,id));
  const {row,sel} = SettingRow.build('rs-model','CAR MODEL',choices);
  const help = document.createElement('p');
  help.id = 'rs-model-help';
  help.className = 'adv-help';
  help.setAttribute('aria-live','polite');
  const description = 'Your car and cockpit for this session. F2, F3 and GT use F1 handling.';
  help.textContent = description;
  sel.setAttribute('aria-describedby',help.id);
  row.append(help);
  document.getElementById('rs-laps').before(row);
  const settings = document.getElementById('race-settings');
  const syncLock = () => { row.hidden = setup.fixed(); };
  new MutationObserver(syncLock).observe(settings,{attributeFilter:['hidden']});
  syncLock();
  const cockpit = document.createElement('a');
  cockpit.textContent = 'COCKPIT ↗';
  cockpit.className = 'cs-view-btn';
  cockpit.target = '_blank';
  cockpit.rel = 'noopener';
  cockpit.hidden = true;
  bay.querySelector('#cs-titlebar').append(picker);
  const aero = bay.querySelector('#cs-aero');
  aero.after(cockpit);
  cockpit.style.flex = '1';
  cockpit.style.textAlign = 'center';
  let model = null, refresh = null;
  function reset() {
    model?.release();
    model = refresh = null;
    picker.value = '';
    SettingRow.paint(row,'');
    cockpit.hidden = true;
    aero.hidden = false;
  }
  function unavailable(error) {
    Log.warn('game','Experimental car unavailable',error);
    reset();
    picker.options[0].text = 'F1 · Car unavailable';
    help.textContent = 'Car unavailable. Using F1.';
  }
  // The model module is ready before either selector is enabled. Commit
  // synchronously so Start Race immediately after a change uses the new seat.
  function choose(id) {
    reset();
    picker.options[0].text = 'CAR · F1';
    help.textContent = description;
    if (!id) return;
    picker.value = id;
    SettingRow.paint(row,id);
    try {
      const api = {parts:Parts, surfaces:CarMaterials.SURFACES, helmets:Helmets,
        engine:PhysicsConsts, wheelKit:Car3D, wheels:CarWheels, roll:CarMesh.cockpitWheelRoll, mul:M4.mulTo,
        legendCode:()=>setup.garageSeat()?.code, speed:v=>HudReadouts.spdDigits(speed(v))};
      refresh = fittedModel(raceModel,setup,api,id);
      model = refresh();
      cockpit.href = 'car-studio/studio.html?cockpit=' + id;
      cockpit.hidden = false;
      cockpit.textContent = id !== 'GT' ? 'CONCEPT ↗' : 'COCKPIT ↗';
      cockpit.setAttribute('aria-label',id + (id !== 'GT' ? ' design concept, new tab' : ' cockpit, new tab'));
      cockpit.title = id !== 'GT' ? 'See the original design study. The race car uses your team’s F1 chassis and fitted parts.' : 'View GT cockpit';
      aero.hidden = true;
    } catch (error) {
      unavailable(error);
    }
  }
  picker.onchange = () => choose(picker.value);
  SettingRow.wire(row,{read:()=>picker.value,write:choose});
  // Camera, shadow and car passes share the last committed garage model.
  // Only a garage preview or race handoff reads the fitting state.
  return update => {
    if (setup.fixed()) return null;
    if (update && refresh) {
      try { model = refresh(); }
      catch (error) { unavailable(error); }
    }
    return model;
  };
}
