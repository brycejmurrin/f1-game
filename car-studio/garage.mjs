// The bay draws one indexed, vertex-coloured mesh per parked car. Bake the
// hierarchy once on a GarageScene cache miss, using its existing GPU lifetime.
export function geometry(root, surfaces) {
  const data = {pos:[], nrm:[], col:[], idx:[], mat:[]};
  root.updateMatrixWorld(true);
  root.traverse(node => {
    if (!node.isMesh) return;
    // The opaque bay pass has no alpha blending. Leave the windows open.
    if (node.material.transparent) return;
    const geo = node.geometry.clone().applyMatrix4(node.matrixWorld);
    const {position, normal} = geo.attributes;
    const surface = node.material.metalness > .5 ? surfaces.metal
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

export function install(bay, speed, legendCode) {
  const picker = document.createElement('select');
  picker.id = 'cs-model';
  picker.className = 'cs-view-btn';
  picker.style.colorScheme = 'dark';
  picker.setAttribute('aria-label','Player car for this session');
  picker.title = 'Drive this car until you change it or reload. Experimental cars share F1 handling.';
  picker.add(new Option('F1',''));
  const previews = document.createElement('optgroup');
  previews.label = 'Drive with F1 handling';
  picker.add(previews);
  for (const id of ['F2','F3','GT']) previews.append(new Option(id,id));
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
  let model = null;
  function reset() {
    model?.release();
    model = null;
    picker.value = '';
    cockpit.hidden = true;
    aero.hidden = false;
  }
  // A selection survives closing the setup sheet, including a quick race start.
  picker.onchange = async () => {
    const id = picker.value;
    reset();
    if (!id) return;
    picker.value = id;
    try {
      const {raceModel} = await import('./race.mjs');
      if (picker.value !== id) return;
      model = raceModel(id, {surfaces:CarMaterials.SURFACES, helmets:Helmets,
        engine:PhysicsConsts, wheelKit:Car3D, wheels:CarWheels, roll:CarMesh.cockpitWheelRoll, mul:M4.mulTo, legendCode, speed:v=>HudReadouts.spdDigits(speed(v))});
      cockpit.href = 'car-studio/studio.html?cockpit=' + id;
      cockpit.hidden = false;
      cockpit.textContent = id + ' SELECTED · COCKPIT ↗';
      aero.hidden = true;
    } catch (error) {
      if (picker.value !== id) return;
      Log.warn('game','Experimental car unavailable',error);
      reset();
      picker.options[0].text = 'F1 · Car unavailable';
    }
  };
  return () => model;
}
