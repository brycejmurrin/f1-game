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

export function install(bay) {
  const picker = document.createElement('select');
  picker.id = 'cs-model';
  picker.className = 'cs-view-btn';
  picker.style.colorScheme = 'dark';
  picker.setAttribute('aria-label','Garage model preview');
  picker.title = 'Experimental models are for viewing only. Setup and races use your F1 car.';
  picker.add(new Option('F1',''));
  const previews = document.createElement('optgroup');
  previews.label = 'Experimental previews';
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
    model = null;
    picker.value = '';
    cockpit.hidden = true;
    aero.hidden = false;
  }
  new MutationObserver(() => { if (bay.hidden) reset(); }).observe(bay,{attributes:true,attributeFilter:['hidden']});
  picker.onchange = async () => {
    const id = picker.value;
    reset();
    if (!id) return;
    picker.value = id;
    try {
      const {build} = await import('./models.mjs');
      if (bay.hidden || picker.value !== id) return;
      const key = 'concept/' + id;
      model = {key, build: () => geometry(build(id).root, CarMaterials.SURFACES)};
      cockpit.href = 'car-studio/studio.html?cockpit=' + id;
      cockpit.hidden = false;
      cockpit.textContent = id + ' PREVIEW · COCKPIT ↗';
      aero.hidden = true;
    } catch {
      reset();
      picker.options[0].text = 'F1 · Preview unavailable';
    }
  };
  return () => model;
}
