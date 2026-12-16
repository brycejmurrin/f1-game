import {handling} from './handling.mjs';

const classes = Object.keys(handling);
const points = [25,18,15,12,10,8,6,4,2,1];

// Sort identities, not grid positions. Qualifying must never move a team
// into a different class on Sunday.
export function field(cars,player,id,mode) {
  const teams = [...new Set(cars.map(c=>c.team.id))].sort();
  const offset = classes.indexOf(id)-teams.indexOf(player.team.id);
  const entries = new Map();
  for (const c of cars) {
    const index = (teams.indexOf(c.team.id)+offset+teams.length*3)%3;
    if (c===player || mode!=='open') entries.set(c.driverId,handling[mode==='mixed' ? classes[index] : id]);
  }
  return c=>c?.driverId == null ? handling[id] : entries.get(c.driverId);
}

export function score(previous,cars,track) {
  const table = new Map(previous?.table?.map(row=>[row.id,{...row}]));
  for (const [i,c] of cars.entries()) {
    const id=c.driverId;
    const result=table.get(id) || {id,name:c.name || c.code,points:0,wins:0};
    if (!c.retired && !c.dsq) {
      result.points+=points[i] || 0;
      if (!i) result.wins++;
    }
    table.set(id,result);
  }
  return {tracks:[...previous?.tracks || [],track],table:[...table.values()].sort((a,b)=>
    b.points-a.points || b.wins-a.wins || String(a.id).localeCompare(String(b.id)))};
}

function report(title,lines) {
  const box=document.createElement('section');
  box.style.cssText='padding:12px;border-left:3px solid currentColor;margin-bottom:12px;background:#101821;color:#ecf6ff;font:14px/1.6 system-ui';
  const name=document.createElement('strong');
  name.textContent=title;
  box.append(name);
  for (const line of lines) {
    const row=document.createElement('div');
    row.textContent=line;
    box.append(row);
  }
  document.getElementById('results-table').prepend(box);
}

// Three one-off races, independent of season/career saves. Each class and
// seat has its own standings. A rematch at the same venue cannot farm points.
function cupKey(id,player) { return 'classCup1/'+id+'/'+player.driverId; }
function cupResult(id,player,cars,track) {
  const key=cupKey(id,player);
  const savedCup=GameStore.store.get(key,null);
  const prev=savedCup?.tracks?.length===3 ? null : savedCup;
  const repeated=prev?.tracks?.includes(track.id);
  const cup=repeated ? prev : score(prev,cars,track.id);
  const saved=repeated || GameStore.store.set(key,cup);
  const rows=cup.table.flatMap((r,i)=>i<3 || r.id===player.driverId ? [`P${i+1} ${r.name} · ${r.points} pts`] : []);
  if (repeated) rows.push('Already scored here. Choose another circuit.');
  if (!saved) rows.push('Standings could not be saved.');
  else if (cup.tracks.length===3) rows.push('Cup complete · '+cup.table[0].name+' wins');
  report(id+' CUP · '+cup.tracks.length+' / 3',rows);
}

export function createSeries(anchor,setup,make) {
  let id='',api,selected='same';
  const choices=[['same','SAME CLASS'],['mixed','MULTICLASS'],['cup','3-RACE CUP'],['open','F1 RIVALS']];
  const {row}=SettingRow.build('rs-class-grid','RACE FIELD',choices);
  const help=document.createElement('p');
  help.className='adv-help';
  row.append(help);
  anchor.after(row);
  function sync() {
    row.hidden=!id || setup.fixed();
    if (row.hidden) return;
    SettingRow.paint(row,selected);
    const hint=selected==='mixed' ? 'F2, F3 and GT · separate class results.'
      : selected==='cup' ? 'Score in 3 one-off races on different circuits with the same driver. Select another field to pause.'
      : selected==='open' ? 'Take on the faster F1 field.' : 'All teams race '+id+'.';
    help.textContent=hint+' '+(id==='GT' ? 'Try the Endurance preset.' : 'Full Weekend includes qualifying.')+
      ' Time Trial · set three clean laps for a consistency score.';
  }
  SettingRow.wire(row,{read:()=>selected,write:value=>{selected=value;sync();}});
  function start(cars,player,season,tt) {
    const car=id, kit=api, mode=season || tt ? 'same' : selected;
    const get=field(cars,player,car,mode);
    const rivals=new Map(), laps=[];
    let scored=false;
    return {
      get,
      model(c) {
        const drive=get(c);
        if (!drive || c.human || !c.team) return null;
        const {team,num}=c;
        if (!rivals.has(team.id)) {
          const livery=setup.factoryLivery(team);
          const fitted=kit.parts.getVisualTiers(c.visualSetup || kit.parts.getFactorySetup(team),team);
          const parts=kit.wheelKit.appearanceParts(fitted,livery);
          rivals.set(team.id,make(drive.id,{...kit,team,num,livery,rival:true},parts));
        }
        return rivals.get(team.id);
      },
      release() { for (const rival of rivals.values()) rival.release(); rivals.clear(); },
      lap(t) { if (t>0 && laps.length<3) laps.push(t); },
      report() {
        const spread=Math.max(...laps)-Math.min(...laps);
        report(car+' · CONSISTENCY · '+laps.length+' / 3',laps.length===3 ?
          [laps.map(t=>t.toFixed(3)+' s').join(' · '),'Spread '+spread.toFixed(3)+' s · '+(spread<=1?'Within one second':'Target one second')] :
          ['Complete three clean laps in one session.']);
      },
      finish(order,track) {
        if (scored) return;
        scored=true;
        if (mode==='cup') cupResult(car,player,order,track);
        if (mode!=='mixed') return;
        const rows=[];
        for (const label of [car,...classes.filter(k=>k!==car)]) {
          const group=order.filter(c=>get(c)?.id===label);
          if (!group.length) continue;
          rows.push(label+' · '+group.map((c,i)=>(c.dsq?'DSQ':c.retired?'DNF':'P'+(i+1))+' '+(c===player?'YOU':c.code || c.name)).join('   ·   '));
        }
        report('CLASS RESULTS',rows);
      }
    };
  }
  const series={sync,start,key:()=>id+'/'+selected,fit(model,kit) {
    const changed=id!==(model?.id || '');
    id=model?.id || '';
    api=kit;
    if (model) model.series=series;
    if (changed) sync();
  }};
  return series;
}
