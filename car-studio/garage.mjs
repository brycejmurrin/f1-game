import {profiles} from './profiles.mjs';
import {createPanel} from './profile-panel.mjs';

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
  let model, stamp, paint, previous, design;
  return () => {
    const key = setup.previewKey(), base = setup.livery(), team = setup.team();
    const profile = setup.profiles?.read(id,team.id);
    if (model && stamp === key && paint === base && design === profile) return model;
    const livery = base, num = setup.garageSeat()?.num;
    const fitted = api.parts.getVisualTiers(setup.getTeamParts(team.id),team);
    const parts = api.wheelKit.appearanceParts(fitted,livery);
    const variant = JSON.stringify([key,team.id,parts._ids,livery,num,profile]);
    if (previous !== variant) {
      const next = make(id,{...api,team,num,livery,profile},parts);
      next.key += '/' + variant;
      model?.release();
      model = next;
      previous = variant;
    }
    stamp = key;
    paint = base;
    design = profile;
    return model;
  };
}

export function install(bay, speed, setup, raceModel) {
  setup.profiles=profiles(GameStore.store);
  const picker = document.createElement('select');
  picker.id = 'cs-model';
  picker.className = 'cs-view-btn';
  picker.style.colorScheme = 'dark';
  picker.setAttribute('aria-label','Player car for this session');
  picker.title = 'Drive this car until you change it or reload.';
  const choices = [['','F1'],['F2','F2'],['F3','F3'],['GT','GT']];
  for (const [id,name] of choices) picker.add(new Option('CAR · ' + name,id));
  const {row,sel} = SettingRow.build('rs-model','CAR MODEL',choices);
  const help = document.createElement('p');
  help.id = 'rs-model-help';
  help.className = 'adv-help';
  help.setAttribute('aria-live','polite');
  const description = 'F1 · 8 speeds · Hybrid boost and active aero.';
  const note=document.createElement('span');
  note.textContent=description;
  help.append(note);
  sel.setAttribute('aria-describedby',help.id);
  row.append(help);
  document.getElementById('rs-laps').before(row);
  const settings = document.getElementById('race-settings');
  const syncLock = () => { row.hidden = setup.fixed(); };
  new MutationObserver(syncLock).observe(settings,{attributeFilter:['hidden']});
  syncLock();
  bay.querySelector('#cs-titlebar').append(picker);
  const aero = bay.querySelector('#cs-aero');
  const edit = document.createElement('button');
  edit.type='button';
  edit.className='cs-view-btn';
  edit.textContent='PARTS';
  edit.style.cssText='flex:1;letter-spacing:normal;padding-inline:5px';
  edit.setAttribute('aria-haspopup','dialog');
  edit.hidden=true;
  aero.after(edit);
  const quick=edit.cloneNode(true);
  quick.style.cssText='margin-top:5px;min-height:var(--tap,44px);width:100%';
  quick.textContent='MODEL PARTS';
  help.append(quick);
  const dialog=document.createElement('dialog');
  dialog.id='cs-design';
  dialog.setAttribute('aria-labelledby','cs-profile-title');
  dialog.style.cssText='background:transparent;padding:0;border:0;pointer-events:auto;width:min(366px,calc(100vw - 20px));max-width:none;max-height:calc(100dvh - 20px);color-scheme:dark';
  const style=document.createElement('style');
  style.textContent='#cs-design::backdrop{background:rgba(0,0,0,.32)} #cs-design[data-bay]::backdrop{background:rgba(0,0,0,.12)}';
  dialog.append(style);
  document.body.append(dialog);
  const status=document.createElement('p');
  status.setAttribute('role','status');
  status.style.cssText='font-size:13px;line-height:1.35;margin:0 0 8px;color:#c0c8d8';
  const saved='Auto-saved for this team and model. Visual changes only.';
  const paintDoor=edit.cloneNode(true);
  paintDoor.hidden=false;
  paintDoor.textContent='EDIT LIVERY';
  paintDoor.removeAttribute('aria-haspopup');
  paintDoor.style.cssText='width:100%;min-height:var(--tap,44px);margin:8px 0';
  paintDoor.onclick=()=>{dialog.close();setup.openPaint();};
  const concept=document.createElement('a');
  concept.target='_blank';
  concept.rel='noopener';
  concept.style.cssText='display:block;color:#c0c8d8;padding:12px 0;text-align:center';
  const panel=createPanel({
    onClose:()=>dialog.close(),
    onChange:patch=>{
      const ok=setup.profiles.change(picker.value,setup.team().id,patch);
      status.textContent=ok ? saved : 'Storage unavailable. Changes apply to this session.';
      paintPanel();
    }
  });
  dialog.append(panel.element);
  const fields=panel.element.querySelector('.cp-fields');
  fields.prepend(status,paintDoor);
  fields.append(concept);
  function paintPanel() {
    const team=setup.team(), base=setup.livery();
    panel.paint(picker.value,setup.profiles.read(picker.value,team.id),{
      name:team.name,color:base?.c1 ?? team.color,color2:base?.c2 ?? team.color2
    });
  }
  function openDesign(event) {
    if (!picker.value || setup.fixed()) return;
    const garage=event.currentTarget===edit;
    paintDoor.hidden=!garage;
    dialog.toggleAttribute('data-bay',garage);
    dialog.style.margin=garage ? 'auto 10px auto auto' : 'auto';
    status.textContent=saved+(garage ? '' : ' Edit paint in Garage → Livery.');
    paintPanel();
    dialog.showModal();
    panel.element.querySelector('.cp-close').focus({preventScroll:true});
    fields.scrollTop=0;
  }
  edit.onclick=quick.onclick=openDesign;
  dialog.addEventListener('click',e=>{if(e.target===dialog) dialog.close();});
  dialog.addEventListener('close',()=>{if (refresh) updateModel();});
  // The game listens at window level for Back. Consume Escape here before
  // it can also dismiss the underlying garage or race setup.
  window.addEventListener('keydown',event=>{
    if (!dialog.open || event.key!=='Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    dialog.close();
  },true);
  let model = null, refresh = null;
  function reset() {
    model?.release();
    model = refresh = null;
    picker.value = '';
    SettingRow.paint(row,'');
    edit.hidden = quick.hidden = true;
    if (dialog.open) dialog.close();
    aero.hidden = false;
  }
  function unavailable(error) {
    Log.warn('game','Experimental car unavailable',error);
    setup.setModelPaint(null);
    reset();
    picker.options[0].text = 'F1 · Car unavailable';
    note.textContent = 'Car unavailable. Using F1.';
  }
  // The model module is ready before either selector is enabled. Commit
  // synchronously so Start Race immediately after a change uses the new seat.
  function choose(id) {
    const paint=id ? CustomLiveries.create({store:GameStore.store,model:id}) : null;
    if (!setup.setModelPaint(paint,id)) {
      picker.value=model?.id || '';
      setup.openPaint();
      picker.setCustomValidity('Save or cancel this livery before changing car.');
      picker.reportValidity();
      picker.setCustomValidity('');
      return;
    }
    reset();
    picker.options[0].text = 'CAR · F1';
    note.textContent=description;
    if (!id) return;
    picker.value = id;
    SettingRow.paint(row,id);
    try {
      const api = {parts:Parts, surfaces:CarMaterials.SURFACES, helmets:Helmets,
        engine:PhysicsConsts, wheelKit:Car3D, wheels:CarWheels, roll:CarMesh.cockpitWheelRoll, mul:M4.mulTo,
        legendCode:()=>setup.garageSeat()?.code, speed:v=>HudReadouts.spdDigits(speed(v))};
      const livery=()=>{
        paint.livDraftOverride=setup.draft();
        return paint.resolveLivery(setup.team());
      };
      setup.livery=livery;
      refresh = fittedModel(raceModel,setup,api,id);
      model = refresh();
      note.textContent=model.drive.description + " Solo driving · no hybrid boost.";
      edit.hidden = quick.hidden = false;
      edit.title=quick.title='Edit '+id+' parts';
      concept.href='car-studio/studio.html?cockpit='+id;
      concept.textContent='View original '+id+' design study ↗';
      aero.hidden = true;
    } catch (error) {
      unavailable(error);
    }
  }
  picker.onchange = () => choose(picker.value);
  SettingRow.wire(row,{read:()=>picker.value,write:choose});
  // Camera, shadow and car passes share the last committed garage model.
  // Only a garage preview or race handoff reads the fitting state.
  function updateModel() {
    try { model = refresh(); }
    catch (error) { unavailable(error); }
  }
  return update => {
    if (setup.fixed()) return null;
    if (update && refresh) updateModel();
    return model;
  };
}
