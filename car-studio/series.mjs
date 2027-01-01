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

// Count back through wins, seconds and lower finishes. Older saves only
// recorded wins, so retain those without inventing missing classifications.
function compare(a,b) {
  const diff=b.points-a.points || b.wins-a.wins;
  if (diff) return diff;
  for (let i=1;i<Math.max(a.finishes.length,b.finishes.length);i++) {
    const places=(b.finishes[i] || 0)-(a.finishes[i] || 0);
    if (places) return places;
  }
  return 0;
}

export function score(previous,cars,track) {
  if (previous?.tracks.includes(track)) return previous;
  const table=new Map(previous?.table.map(row=>[row.id,{...row,finishes:[...row.finishes || []]}]));
  for (const [i,c] of cars.entries()) {
    const id=c.driverId;
    const result=table.get(id) || {id,name:c.name || c.code,points:0,wins:0,finishes:[]};
    if (!c.retired && !c.dsq) {
      result.points+=points[i] || 0;
      if (!i) result.wins++;
      result.finishes[i]=(result.finishes[i] || 0)+1;
    }
    table.set(id,result);
  }
  const rows=[...table.values()].sort(compare);
  rows.forEach((row,i)=>{ row.rank=i && !compare(rows[i-1],row) ? rows[i-1].rank : i+1; });
  return {tracks:[...previous?.tracks || [],track],table:rows};
}

export function classPosition(ranked,player,get) {
  const drive=get(player);
  if (!drive || player.retired || player.dsq) return '';
  let pos=0;
  for (const c of ranked) {
    if (get(c)!==drive || c.retired || c.dsq) continue;
    pos++;
    if (c===player) return drive.id+' P'+pos;
  }
  return '';
}

// Keep the main number and its position-change flash in overall race order.
// The short label above it gives the class place or accepted trial lap count.
function timing(game,player,get,mode,laps,tt) {
  const label=(tt || mode==='mixed') && document.querySelector('#hud-box-pos .hud-label');
  if (!label) return {};
  const original=label.textContent;
  let last=original;
  function paint(text) {
    if (text!==last) label.textContent=last=text;
  }
  return {
    hud() {
      if (tt) paint(laps.length+'/3');
      else paint(game.session==='race' && !game.practice ? classPosition(game.ranked,player,get) || original : original);
    },
    restore() { if (label.textContent===last) paint(original); }
  };
}

function report(title,lines,extra=[]) {
  const box=document.createElement('section');
  box.style.cssText='padding:12px;border-left:3px solid currentColor;margin-bottom:12px;background:#101821;color:#ecf6ff;font:14px/1.6 system-ui';
  const name=document.createElement('strong');
  name.textContent=title;
  box.append(name);
  let parent=box;
  for (const [i,line] of [...lines,...extra].entries()) {
    if (i===lines.length) {
      parent=document.createElement('details');
      const toggle=document.createElement('summary');
      toggle.textContent='Full standings';
      toggle.style.cursor='pointer';
      parent.append(toggle);
      box.append(parent);
    }
    const row=document.createElement('div');
    row.textContent=line;
    parent.append(row);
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
  const lines=cup.table.map((r,i)=>`P${r.rank || i+1} ${r.name}${r.id===player.driverId?' (YOU)':''} · ${r.points} pts`);
  const rows=lines.filter((_,i)=>i<3 || cup.table[i].id===player.driverId);
  rows.push(cup.tracks.map(t=>Tracks.LIST.find(track=>track.id===t)?.name || t).join(' · '));
  if (repeated) rows.push('Already scored here. Choose another circuit.');
  if (!saved) rows.push('Standings could not be saved.');
  if (cup.tracks.length===3) {
    const leaders=cup.table.filter(r=>r.rank===1);
    rows.push(leaders.length>1 ? 'Joint winners · '+leaders.map(r=>r.name).join(', ') : 'Cup complete · '+cup.table[0].name+' wins');
  }
  report(id+' CUP · '+cup.tracks.length+' / 3',rows,lines);
}

export function createSeries(anchor,setup,make) {
  let id='',api;
  const game=setup.game, choicesByClass=new Map();
  const selected=()=>choicesByClass.get(id) || 'same';
  const modeForSession=()=>game.seasonMode || game.timeTrial ? 'same' : selected();
  function cupHint() {
    const driver=GameStore.seasonDriverId(setup.team().id,game.driverIdx);
    const cup=GameStore.store.get(cupKey(id,{driverId:driver}),null);
    if (!cup?.tracks?.length) return 'Score on three different circuits with the same driver. Change field to pause.';
    if (cup.tracks.length===3) return 'Cup complete. Your next cup race starts a fresh competition.';
    const current=Tracks.LIST[game.trackIdx];
    const points=cup.table.find(r=>r.id===driver)?.points || 0;
    const venues=cup.tracks.map(t=>Tracks.LIST.find(track=>track.id===t)?.name || t);
    return cup.tracks.length+'/3 · '+points+' pts · '+venues.join(', ')+
      (cup.tracks.includes(current?.id) ? ' · Already scored here. Choose another circuit.' : ' · Next round available.');
  }
  const choices=[['same','SAME CLASS'],['mixed','MULTICLASS'],['cup','3-RACE CUP'],['open','F1 RIVALS']];
  const {row}=SettingRow.build('rs-class-grid','RACE FIELD',choices);
  const help=document.createElement('p');
  help.className='adv-help';
  row.append(help);
  anchor.after(row);
  function sync() {
    row.hidden=!id || setup.fixed() || game.seasonMode || game.timeTrial || game.netPlay?.active() || game.daily?.isActive();
    if (row.hidden) return;
    const choice=selected();
    SettingRow.paint(row,choice);
    const hint=choice==='mixed' ? 'F2, F3 and GT · separate class results.'
      : choice==='cup' ? cupHint()
      : choice==='open' ? 'Take on the faster F1 field.' : 'All teams race '+id+'.';
    help.textContent=hint+' '+(id==='GT' ? 'Try the Endurance preset.' : 'Full Weekend includes qualifying.')+
      ' Time Trial · set three clean laps for a consistency score.';
  }
  SettingRow.wire(row,{read:selected,write:value=>{choicesByClass.set(id,value);sync();}});
  function start(cars,player,season,tt) {
    const car=id, kit=api, mode=season || tt ? 'same' : selected();
    const get=field(cars,player,car,mode);
    const rivals=new Map(), laps=[];
    const clock=timing(game,player,get,mode,laps,tt);
    let scored=false;
    return {
      get, hud:clock.hud || (()=>{}),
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
      release() { clock.restore?.(); for (const rival of rivals.values()) rival.release(); rivals.clear(); },
      lap(t) { if (Number.isFinite(t) && t>0 && laps.length<3) laps.push(t); },
      report() {
        const spread=Math.max(...laps)-Math.min(...laps);
        report(car+' · CONSISTENCY · '+laps.length+' / 3',laps.length===3 ?
          [laps.map(t=>t.toFixed(3)+' s').join(' · '),'Spread '+spread.toFixed(3)+' s · '+(spread<=1?'Within one second':'Target one second')] :
          ['Complete three clean laps in one session.']);
      },
      finish(order,track) {
        if (scored) return;
        scored=true;
        // A THIS WEEKEND sprint stores nothing, and a JUMP IN is a real race from its own script (#16438): neither is a cup round.
        const event=typeof RealWeekend==='undefined' ? null : RealWeekend.running();
        if (mode==='cup' && !event && !game.realRace?.isActive()) cupResult(car,player,order,track);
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
  const series={sync,start,key:()=>id+'/'+modeForSession(),fit(model,kit) {
    const changed=id!==(model?.id || '');
    id=model?.id || '';
    api=kit;
    if (model) model.series=series;
    if (changed) sync();
  }};
  return series;
}
