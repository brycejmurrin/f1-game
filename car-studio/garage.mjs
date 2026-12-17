import {createSeries} from './series.mjs';
import {renderParts} from './parts-preview.mjs';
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
    const {position, normal, cabinShade} = geo.attributes;
    const surface = node.userData.gtGlass ? surfaces.glass : node.material.metalness > .5 ? surfaces.metal
      : node.material.roughness > .65 ? surfaces.rubber
      : node.material.roughness > .4 ? surfaces.carbon : surfaces.paint;
    const base = data.pos.length / 3;
    const color = node.material.color.clone().convertLinearToSRGB();
    for (let i=0; i<position.count; i++) {
      data.pos.push(position.getX(i), position.getY(i), position.getZ(i));
      data.nrm.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      // Local occlusion is authored in the same sRGB space as the car palette.
      const shade = cabinShade?.getX(i) ?? 1;
      data.col.push(color.r*shade, color.g*shade, color.b*shade);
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
  // #cs-model stays the value model (select-screen.js reads .value); it is never shown.
  // Both pickers are the one shared tile row (SettingRow.tiles, #12919).
  const picker = document.createElement('select');
  picker.id = 'cs-model';
  picker.hidden = true;
  const choices = [['','F1','8 speeds · hybrid'],['F2','F2','Turbo · late brakes'],['F3','F3','Light · high revs'],['GT','GT','Heavy · brake early']];
  for (const [id,name] of choices) picker.add(new Option('CAR · ' + name,id));
  const bar = SettingRow.tiles('cs-model-tiles','Player car for this session',choices,{label:false,write:choose});
  bar.row.title = 'Drive this car until you change it or reload.';
  const field = SettingRow.tiles('rs-model','CAR MODEL',choices,{write:choose});
  const row = field.row;
  const show = id => { bar.paint(id); field.paint(id); };
  const help = document.createElement('p');
  help.id = 'rs-model-help';
  help.className = 'adv-help';
  help.setAttribute('aria-live','polite');
  const description = 'F1 · 8 speeds · Hybrid boost and active aero.';
  const note=document.createElement('span');
  note.textContent=description;
  help.append(note);
  field.group.setAttribute('aria-describedby',help.id);
  row.append(help);
  document.getElementById('rs-laps').before(row);
  const settings = document.getElementById('race-settings');
  const series=createSeries(row,setup,raceModel);
  const syncLock = () => { row.hidden = setup.fixed(); series.sync(); };
  new MutationObserver(syncLock).observe(settings,{attributeFilter:['hidden']});
  syncLock();
  bay.querySelector('#cs-titlebar').append(picker,bar.row);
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
  const stats=bay.querySelector('#cs-stats-inner');
  style.textContent+='#cs-stats-inner[data-summary]::before{content:attr(data-summary);grid-column:1/-1;font-weight:700;font-size:var(--label);color:#91e7fa}';
  dialog.append(style);
  document.body.append(dialog);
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
  let session, inside, makeSample, pending, sample, rendered, renderedInside;
  function releaseSample() {
    sample?.release();
    sample=rendered=null;
  }
  function report(ok,text=saved) {
    panel.status.textContent=ok ? text : 'Storage unavailable. Changes apply to this session.';
    paintPanel();
  }
  const panel=createPanel({
    onClose:()=>dialog.close(),
    onChange:patch=>{
      inside=!!patch && Object.keys(patch).every(k=>['trim','wheel','dash'].includes(k));
      report(session.apply(patch));
    },
    onAction:(action,name)=>{
      if (action==='save') return report(session.save(name),'Saved parts in slot '+name+'.');
      if (action==='load') return report(session.load(name),'Loaded parts from slot '+name+'.');
      if (action==='undo') return report(session.undo());
      if (action==='compare') session.compare();
      else inside=action==='cockpit';
      paintPanel();
    }
  });
  dialog.append(panel.element);
  const fields=panel.element.querySelector('.cp-fields');
  panel.paintSlot.append(paintDoor);
  fields.append(concept);
  function paintPanel() {
    const team=setup.team(), base=setup.livery();
    panel.paint(session.id,setup.profiles.read(session.id,team.id),{
      name:team.name,color:base?.c1 ?? team.color,color2:base?.c2 ?? team.color2
    },{...session.state(),inside,description:model.drive.description});
    cancelAnimationFrame(pending);
    const profile=session.preview();
    if (rendered===profile && renderedInside===inside) return;
    pending=requestAnimationFrame(()=>{
      if (!dialog.open || !session) return;
      try {
        // The running car owns GPU buffers. Never swap its graphics backend
        // for the small CPU preview, even while the game is paused.
        if (profile!==rendered) {
          releaseSample();
          sample=makeSample(profile);
        }
        renderParts(panel.canvas,sample,inside);
        rendered=profile;
        renderedInside=inside;
      } catch (error) {
        releaseSample();
        panel.canvas.getContext('2d')?.clearRect(0,0,panel.canvas.width,panel.canvas.height);
        panel.status.textContent='Parts preview unavailable.';
        Log.warn('game','Parts preview unavailable',error);
      }
    });
  }
  function openDesign(event) {
    if (!picker.value || setup.fixed()) return;
    const garage=event.currentTarget===edit;
    paintDoor.hidden=!garage;
    dialog.toggleAttribute('data-bay',garage);
    dialog.style.margin=garage ? 'auto 10px auto auto' : 'auto';
    session=setup.profiles.edit(picker.value,setup.team().id);
    inside=false;
    releaseSample();
    panel.canvas.getContext('2d')?.clearRect(0,0,panel.canvas.width,panel.canvas.height);
    panel.status.textContent=saved+(garage ? '' : ' Edit paint in Garage → Livery.');
    paintPanel();
    dialog.showModal();
    panel.element.querySelector('.cp-close').focus({preventScroll:true});
    fields.scrollTop=0;
  }
  edit.onclick=quick.onclick=openDesign;
  dialog.addEventListener('click',e=>{if(e.target===dialog) dialog.close();});
  dialog.addEventListener('close',()=>{
    if (dialog.open) return;
    cancelAnimationFrame(pending);
    releaseSample();
    session=null;
    if (refresh) updateModel();
  });
  // The game listens at window level for Back. Consume Escape here before
  // it can also dismiss the underlying garage or race setup.
  window.addEventListener('keydown',event=>{
    if (!dialog.open || event.key!=='Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    dialog.close();
  },true);
  let model = null, refresh = null, api = null;
  function reset() {
    model?.release();
    model = refresh = makeSample = null;
    series.fit(null);
    stats?.removeAttribute('data-summary');
    picker.value = '';
    show('');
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
      show(picker.value);
      note.textContent='Save or cancel this livery before changing car.';
      setup.openPaint();
      return;
    }
    reset();
    picker.options[0].text = 'CAR · F1';
    note.textContent=description;
    if (!id) return;
    picker.value = id;
    show(id);
    try {
      api = {parts:Parts, surfaces:CarMaterials.SURFACES, helmets:Helmets,
        engine:PhysicsConsts, wheelKit:Car3D, wheels:CarWheels, roll:CarMesh.cockpitWheelRoll, mul:M4.mulTo,
        wheelLambda:CarMesh.WHEEL_ROLL_LAMBDA, speedUnit:HudReadouts.spdUnit,
        legendCode:()=>setup.garageSeat()?.code, speed:v=>HudReadouts.spdDigits(speed(v))};
      const livery=()=>{
        paint.livDraftOverride=setup.draft();
        return paint.resolveLivery(setup.team());
      };
      setup.livery=livery;
      makeSample=profile=>fittedModel(raceModel,{...setup,profiles:{read:()=>profile}},api,id)();
      refresh = fittedModel(raceModel,setup,api,id);
      model = refresh(); series.fit(model,api);
      note.textContent=model.drive.description + ' No hybrid boost. Garage ratings cover the team and setup only.';
      const trait={F2:'Turbo V6',F3:'Light turn-in',GT:'Brake early'};
      stats?.setAttribute('data-summary',id+' · '+trait[id]+' / Ratings for team & setup only');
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
  show(picker.value);
  // Camera, shadow and car passes share the last committed garage model.
  // Only a garage preview or race handoff reads the fitting state.
  function updateModel() {
    try { model = refresh(); series.fit(model,api); }
    catch (error) { unavailable(error); }
  }
  return update => {
    if (setup.fixed()) return null;
    if (update && refresh) updateModel();
    return model;
  };
}
