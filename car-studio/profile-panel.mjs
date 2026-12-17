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
.cs-profile .cp-reset { width:100%; margin-top:14px; }
@media(max-height:490px) {
  .cs-profile { --pad-x:11px; }
  .cs-profile .cp-head { padding-block:5px; }
  .cs-profile h2 { font-size:1.22em; }
}
@media(max-width:340px) {
  .cs-profile { --pad-x:9px; }

}
`;

const packages = ['standard','sprint','endurance'];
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

export function createPanel({onChange,onClose}) {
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
  const fields=add(element,'div','cp-fields');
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
  choice('rim','Rims',['standard','silver','gold','black']);
  choice('band','Tyre band',['standard','red','yellow','white']);
  choice('trim','Cockpit trim',['standard','ice','ember','lime']);
  button(fields,'cp-reset','Restore standard parts',()=>onChange(null));

  function paint(id,profile={},team={}) {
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
  return {element,paint};
}
