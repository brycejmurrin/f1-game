import {choices,presets} from './profiles.mjs';
// Only model-specific hardware lives here. Paint uses the Garage Livery tab.
const css = `
.cs-profile {
  --ink:#f6f8ff; --muted:#c0c8d8; --line:#394150; --control:#222936;
  --pad-x:14px; --hit:var(--tap,44px);
  box-sizing:border-box; display:flex; flex-direction:column; pointer-events:auto;
  inline-size:366px; max-inline-size:100%; max-block-size:calc(100dvh - 20px);
  min-block-size:0;
  background:#141922; color:var(--ink); color-scheme:dark; text-align:start;
  font:600 var(--fs-2,15px)/1.25 "Titillium Web",sans-serif;
  border:1px solid var(--line); border-radius:var(--r-md,8px); overflow:hidden;
}
.cs-profile * { box-sizing:border-box; }
.cs-profile :is(button,select) {
  color:inherit; font:inherit; min-inline-size:0; min-block-size:var(--hit);
  border:1px solid var(--line); border-radius:6px; background:var(--control);
  padding:4px 8px; cursor:pointer; touch-action:manipulation;
}
.cs-profile :is(button,select):hover { border-color:#8898af; }
.cs-profile :is(button,select):focus-visible { outline:2px solid #89ebff; outline-offset:2px; }
.cs-profile .cp-head {
  display:flex; align-items:center; justify-content:space-between; gap:10px;
  padding:11px var(--pad-x); border-bottom:1px solid var(--line);
  border-top:4px solid transparent;
  background:linear-gradient(110deg,var(--cp-main) 69%,#141922 69% 71%,var(--cp-accent) 71%) top/100% 4px no-repeat border-box;
}
.cs-profile .cp-head div { min-width:0; }
.cs-profile h2 { margin:2px 0 0; font:italic 700 1.46em/1.06 "Titillium Web",sans-serif; text-transform:uppercase; }
.cs-profile .cp-team, .cs-profile h3 {
  margin:0; font-weight:700; font-size:.88em; text-transform:uppercase; letter-spacing:.1em;
}
.cs-profile .cp-team { color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.cs-profile .cp-close { flex:none; min-width:var(--hit); font:normal 25px/1 sans-serif; }
.cs-profile .cp-fields {
  min-height:0; overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin;
  padding:0 var(--pad-x) 12px; touch-action:pan-y;
}
.cs-profile h3 { padding:12px 0 5px; color:#91e7fa; }
.cs-profile h3:not(:first-child) { margin-block-start:12px; border-top:1px solid var(--line); }
.cs-profile .cp-row {
  display:grid; grid-template-columns:1fr minmax(0,1.38fr);
  align-items:center; gap:6px; margin-top:6px;
}
.cs-profile select { width:100%; }
.cs-profile .cp-help { color:var(--muted); font-size:.91em; margin:5px 0 8px; }
.cs-profile .cp-preview { flex:none; background:#0c1017; border-bottom:1px solid var(--line); }
.cs-profile .cp-preview canvas {
  position:static; display:block; width:100%; height:auto; max-height:25dvh;
  object-fit:contain; pointer-events:none; background:linear-gradient(#2e415c,#737e91 62%,#354050);
}
.cs-profile .cp-actions {
  display:flex; flex-wrap:wrap; gap:5px; margin-top:5px;
}
.cs-profile .cp-actions button { flex:auto; font-size:.93em; padding-inline:5px; }
.cs-profile .cp-actions button:disabled { color:#929caf; background:#161c25; cursor:default; }
.cs-profile button[aria-pressed=true] { border-color:#91e7fa; color:#91e7fa; background:#183445; }
.cs-profile .cp-preview .cp-actions { margin:6px var(--pad-x); }
.cs-profile .cp-caption { margin:0 4px 6px; font-size:12px; color:var(--muted); text-align:center; }
.cs-profile .cp-caption[data-before] { color:#91e7fa; }
.cs-profile .cp-fields { padding-top:10px; }
@media(max-height:410px) {
  .cs-profile .cp-preview canvas { max-height:19dvh; }
  .cs-profile .cp-caption { display:none; }
}
@media(max-height:320px) {
  .cs-profile { overflow-y:auto; }
  .cs-profile .cp-fields { overflow:visible; }
}
@media(max-height:490px) {
  .cs-profile { --pad-x:11px; }
  .cs-profile .cp-head { padding-block:5px; }
  .cs-profile h2 { font-size:1.22em; }
}
@media(max-width:340px) {
  .cs-profile { --pad-x:9px; }

}
`;

const packages = choices.front;
const formulaParts = {
  front: ['Flat blades and short endplates', 'Curled tips and stacked vanes'],
  rear: ['Short endplates and an open slot', 'Full endplates and a T-wing'],
  body: ['Slim sidepods and flush outlets', 'Broad shoulders and raised ducts']
};
const gtParts = {
  front: ['Extended splitter with three dive planes', 'Amber headlamps and auxiliary lights'],
  rear: ['High double-plane wing', 'Low wing with a deck lip'],
  body: ['Flared arches and skirt fins', 'Roof scoop and quarter vents']
};

function rgbHex(rgb, fallback) {
  if (!rgb || rgb.length < 3) return fallback;
  return '#' + Array.from(rgb).slice(0,3).map(v =>
    Math.round(Math.min(1,Math.max(0,v))*255).toString(16).padStart(2,'0')).join('');
}

export function createPanel({onChange,onClose,onAction}) {
  function add(parent,tag,cls='',text='') {
    const node=document.createElement(tag);
    if (cls) node.className=cls;
    if (text) node.textContent=text;
    parent.appendChild(node);
    return node;
  }
  function button(parent,cls,text,action) {
    const b=add(parent,'button',cls,text);
    b.type='button';
    b.addEventListener('click',action);
    return b;
  }
  const element=document.createElement('section');
  element.className='cs-profile';
  add(element,'style','',css);
  const head=add(element,'div','cp-head');
  const titles=add(head,'div');
  const teamName=add(titles,'div','cp-team');
  const heading=add(titles,'h2');
  heading.id='cs-profile-title';
  const close=button(head,'cp-close','×',()=>onClose());
  close.setAttribute('aria-label','Close parts');
  const viewer=add(element,'div','cp-preview');
  const canvas=add(viewer,'canvas');
  canvas.width=640;
  canvas.height=300;
  canvas.setAttribute('role','img');
  const toolbar=add(viewer,'div','cp-actions');
  const exterior=button(toolbar,'','Exterior',()=>onAction('exterior'));
  const cockpit=button(toolbar,'','Cockpit',()=>onAction('cockpit'));
  const compare=button(toolbar,'','Before',()=>onAction('compare'));
  const undo=button(toolbar,'','Undo',()=>onAction('undo'));
  const caption=add(viewer,'p','cp-caption');
  const fields=add(element,'div','cp-fields');
  const status=add(fields,'div','cp-help');
  status.setAttribute('role','status');
  const summary=add(fields,'p','cp-help');
  const kits=add(fields,'div','cp-actions');
  for (const [name,patch] of Object.entries(presets)) button(kits,'',name,()=>onChange(patch));
  const reset=button(kits,'','Restore standard parts',()=>onChange(null));
  const snapshots=add(fields,'div','cp-actions');
  const slots=['A','B'].map(name=>({
    name,
    save:button(snapshots,'','Save '+name,()=>onAction('save',name)),
    load:button(snapshots,'','Load '+name,()=>onAction('load',name))
  }));
  const paintSlot=add(fields,'div');
  const bindings=[];
  function choice(key,label,options,gtLabel=label) {
    const row=add(fields,'label','cp-row');
    const title=add(row,'span','',label);
    const select=add(row,'select');
    select.name=key;
    for (const value of options) add(select,'option','',value[0].toUpperCase()+value.slice(1)).value=value;
    select.addEventListener('change',()=>onChange({[key]:select.value}));
    const help=gtParts[key] ? add(fields,'p','cp-help') : null;
    if (help) {
      help.id='cs-profile-help-'+key;
      select.setAttribute('aria-describedby',help.id);
    }
    bindings.push((id,profile)=>{
      const gt=id==='GT', name=gt ? gtLabel : label;
      if (title.textContent!==name) title.textContent=name;
      const value=profile[key] || options[0];
      if (select.value!==value) select.value=value;
      if (!help) return;
      const copy=(gt ? gtParts : formulaParts)[key][packages.indexOf(value)-1];
      if (help.textContent!==(copy || '')) help.textContent=copy || '';
      if (help.hidden!==!copy) help.hidden=!copy;
    });
  }

  add(fields,'h3','','Body & aero');
  choice('front','Front wing',packages,'Front aero');
  choice('rear','Rear wing',packages);
  choice('body','Bodywork',packages);
  add(fields,'h3','','Wheels & cockpit');
  choice('rim','Rims',choices.rim);
  choice('band','Tyre band',choices.band);
  choice('trim','Cockpit trim',choices.trim);
  choice('wheel','Steering wheel',choices.wheel);
  choice('dash','Dashboard',choices.dash);

  function paint(id,profile={},team={},state={}) {
    const {inside,comparing}=state;
    summary.textContent=state.description || '';
    compare.disabled=!state.changed;
    compare.textContent=comparing ? 'Now' : 'Before';
    compare.setAttribute('aria-label',comparing ? 'Show current parts' : 'Show parts from when the editor opened');
    undo.disabled=!state.canUndo;
    reset.disabled=!!state.standard;
    exterior.setAttribute('aria-pressed',String(!inside));
    cockpit.setAttribute('aria-pressed',String(!!inside));
    canvas.setAttribute('aria-label',id+(inside?' cockpit':' exterior')+(comparing?' before editing':' with current parts'));
    caption.toggleAttribute('data-before',!!comparing);
    caption.textContent=(comparing?'Before editing':'Current parts')+(inside?' · Sample telemetry':' · Preview without decals');
    for(const {name,save,load} of slots) {
      load.disabled=!state[name];
      save.disabled=!!comparing;
      save.textContent=(state[name]?'Replace ':'Save ')+name;
    }
    const title=id+' parts';
    if (heading.textContent!==title) {
      heading.textContent=title;
      fields.scrollTop=0;
    }
    const name=team?.name || 'Team';
    if (teamName.textContent!==name) teamName.textContent=name;
    const colours={primary:rgbHex(team?.color,'#ffffff'),accent:rgbHex(team?.color2,'#161820')};
    for (const [key,variable] of [['primary','--cp-main'],['accent','--cp-accent']]) {
      const resolved=colours[key];
      if (element.style.getPropertyValue(variable)!==resolved) element.style.setProperty(variable,resolved);
    }
    for (const sync of bindings) sync(id,profile,colours);
  }
  return {element,paint,canvas,status,paintSlot};
}
