// Each row describes a span station [x, leading height, leading z, chord, rise].
// Sweep the complete section (including its pressure face) so light catches
// the rounded leading edge even in the vertex-coloured garage and race meshes.
function foil(T, rows) {
  const section = [[0,0],[.02,.031],[.09,.05],[.27,.055],[.56,.041],[.84,.018],
    [1,.006],[1,-.006],[.84,-.021],[.56,-.053],[.27,-.084],[.09,-.068],[.02,-.033]];
  const positions=[], triangles=[], n=section.length;
  for (const [x,y,z,chord,rise] of rows) {
    const base=positions.length/3;
    for (const [i,[u,v]] of section.entries()) {
      positions.push(x,y+rise*u*u+chord*v,z-u*chord);
      const a=base+i, b=base+(i+1)%n;
      if (base) triangles.push(a-n,a,b, a-n,b,b-n);
    }
  }
  // Pair upper and lower points at equal chord lengths. A single fan
  // would cut through the concave face of high-incidence flaps.
  for (const end of [0,rows.length-1]) {
    const base=positions.length/3;
    const [x,y,z,chord,rise]=rows[end];
    for (const [u,v] of section) positions.push(x,y+rise*u*u+chord*v,z-u*chord);
    function cap(a,b,c) {
      if (end) triangles.push(base+a,base+c,base+b);
      else triangles.push(base+a,base+b,base+c);
    }
    cap(0,1,n-1);
    for (let i=1;i<6;i++) {
      cap(i,i+1,n-i-1);
      cap(i,n-i-1,n-i);
    }
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geo.setIndex(triangles);
  geo.computeVertexNormals();
  return geo;
}

export function wings(kit,junior) {
  const {T,parts,mesh,rod,mat,carbon,paint,metal,accent}=kit;
  const aero=parts?._visual?.aero || {};
  const load=Math.min(4,Math.max(0,aero.lvl ?? ((parts?.aero ?? 1)*2)))/4;
  const tip=junior ? 2.4825 : 2.6425;
  const span=junior ? .916 : .924;
  const tail=junior ? .543 : .615;
  const ink=mat(0x0c1019,0,.55);
  const mirror=rows=>rows.slice().reverse().map(([x,...r])=>[-x,...r]);
  const across=(rows,m)=>mesh(foil(T,[...mirror(rows.slice(1)),...rows]),m);
  function plate(x,width,path,m) {
    const shape=new T.Shape(path.map(([z,y])=>new T.Vector2(-z,y)));
    const geo=new T.ExtrudeGeometry(shape,{depth:width,bevelEnabled:false});
    geo.rotateY(Math.PI/2);
    mesh(geo,m).position.x=x-width/2;
  }

  // Three elements on both cars. Curl the F2 tip up and leave a longer
  // unloaded section either side of the F3 nose.
  const sweep=.056+.42*(aero.frontSweep ?? .04);
  const flapCount=2;
  const gap=aero.fwGap ?? (junior ? .012 : .016);
  const root=junior ? .146 : .101;
  const cuts=[root,.19,.29,.43,.58,.69,.77,.84,.89,span];
  function main(x) {
    const t=x/span;
    return [x,.117-.035*Math.sin(t*Math.PI)+(junior ? .007 : .035)*t*t,tip-sweep*t*t,
      (.231-.029*t)*(1+t*((aero.frontTaper ?? .98)-1)),.016+.025*Math.sin(t*Math.PI)];
  }
  across([0,...cuts].map(main),carbon);
  function flap(x,i) {
    const [,y,z,chord,rise]=main(x);
    const t=(x-root)/(span-root);
    const arch=Math.sin(t*Math.PI)**(junior ? 1.5 : .75);
    const step=(junior ? .112 : .124)*(1-.24*t*t);
    const lift=(.052+.06*load+.28*(aero.frontRise ?? .04)+.07*arch)/flapCount;
    return [x,y+rise+gap+i*(lift+gap),z-chord+.019-step*i,step+.018,lift-.006];
  }
  for (let i=0;i<flapCount;i++) {
    const rows=cuts.map(x=>flap(x,i));
    const m=i===flapCount-1 ? accent : paint;
    mesh(foil(T,rows),m);
    mesh(foil(T,mirror(rows)),m);
  }

  // Swan-neck pylons, beam elements and rake follow the fitted aero recipe.
  // Crown the F2 section over the rear support, level at the endplates.
  // The F3 has straighter shoulders and a shorter span.
  const bow=junior ? 0 : .131;
  const rearRise=.058+.046*load;
  const rearChord=.345+.046*load;
  const rearY=junior ? .748 : .764;
  const rearGap=aero.rwGap ?? (junior ? .033 : .012);
  const endY=rearY+rearRise*2+rearGap+.022;
  const rearCuts=[0,.18,.38,.56,.68,.77,.85,.91,.95,.98,1];
  function rear(t,upper) {
    const curl=bow*(1-t*t);
    const c=rearChord*(1+t*t*((aero.rearTaper ?? .98)-1));
    const z=-tip+c+.009+(aero.rearSweep ?? .03)*.22*t*t;
    return [tail*t,rearY+curl+(upper ? rearRise+rearGap : 0),
      upper ? z-.585*c : z,upper ? .415*c : .605*c,rearRise];
  }
  across(rearCuts.map(t=>rear(t,false)),paint);
  across(rearCuts.map(t=>rear(t,true)),accent);
  across([[0,.513,-tip+.354,.169,.057],[tail*.72,.531,-tip+.361,.162,.078],
    [tail,.57,-tip+.371,.14,.068]],carbon);
  if (aero.beam || aero.beam2) across([[0,.611,-tip+.23,.124,.049],[tail,.65,-tip+.29,.119,.052]],paint);

  for (const s of [-1,1]) {
    const nose=(x,width,path,m)=>plate(x*s,width,path.map(([d,h])=>[tip-d,h]),m);
    const aft=(x,width,path,m)=>plate(x*s,width,path.map(([d,h])=>[-tip+d,h]),m);
    nose(.054,.018,[[.108,.113],[.126,.192],[.206,.196],[.192,.124]],carbon);
    // Slot-gap separators bridge the independently swept flap sections.
    for (const x of [root,.43,.77]) for (let i=0;i<flapCount;i++) {
      const [,y,z,chord,lift]=flap(x,i);
      plate(s*x,.008,[[z+.012,y-.027],[z+.006,y+.002],[z-chord,y+lift+.004],
        [z-chord+.013,y+lift-.01],[z-.018,y-.016]],carbon);
    }
    const h=(junior ? .268 : .294)+.052*load+.012*(aero.plate ?? 0);
    const d=junior ? .5 : .53;
    nose(span,.022,[[sweep-.015,.085],[sweep-.013,.136],[sweep+.035,.18],[.205,h-.084],
      [.338,h-.018],[d-.05,h],[d,h-.027],[d-.012,.187],[d-.084,.146],[d-.015,.082]],paint);
    nose(span,.05,[[sweep-.024,.077],[sweep-.006,.096],[d-.118,.1],[d,.127],[d,.084]],carbon);
    nose(span,.025,[[.113,.107],[.256,.15],[d-.024,h-.077],[d-.025,h-.052],[.257,.184]],accent);
    // Contrasting endplate cap and offset footboard cascade.
    nose(span,.025,[[.236,h-.07],[.338,h-.018],[d-.05,h],[d,h-.027],[.365,h-.043]],carbon);
    for (let j=0;j<(aero.casc ?? 0);j++) {
      const y=.115+.026*j;
      nose(span+.012,.027,[[.225,y],[.4,y+.045],[.391,y+.058],[.231,y+.01]],carbon);
    }
    if (aero.swan) {
      aft(.091,.026,[[.31,.363],[.435,.775+bow],[.43,.837+bow],[.307,.845+bow],[.258,.808+bow],[.356,.793+bow],[.208,.363]],carbon);
    } else {
      aft(.091,.026,[[.307,.35],[.157,.771+bow],[.292,.814+bow],[.288,.72+bow],[.403,.35]],carbon);
    }
    rod([s*.117,.337,-tip+.372],[s*tail,.577,-tip+.305],.013,carbon);
    aft(tail,.022,[[.003,endY-.008],[.04,endY],[rearChord-.031,endY-.018],
      [rearChord+.04,endY-.091],[rearChord+.047,.73],[.353,.537],[.249,.518],
      [.189,.659],[.006,.719]],paint);
    aft(tail,.026,[[.005,.719],[.191,.658],[.249,.518],[.353,.537],[.37,.615],[.29,.6],[.196,.731],[.006,.755]],carbon);
    aft(tail,.026,[[.005,endY-.008],[.04,endY],[rearChord-.031,endY-.018],
      [rearChord+.04,endY-.091],[rearChord-.042,endY-.056],[.005,endY-.047]],accent);
    // Slanted class marks in the same baked geometry as the endplate.
    const marks=[
      [[0,0],[.17,1],[.63,1],[.607,.79],[.35,.79],[.303,.59],[.55,.59],[.51,.39],[.27,.39],[.2,0]],
      junior ? [[.71,1],[1.38,1],[1.31,.59],[1.2,.5],[1.27,.415],[1.2,0],[.54,0],[.58,.2],
        [1.03,.2],[1.06,.39],[.76,.39],[.8,.59],[1.1,.59],[1.13,.8],[.68,.8]] :
        [[.71,1],[1.38,1],[1.28,.44],[.815,.35],[.79,.2],[1.24,.2],[1.2,0],[.54,0],[.63,.51],
          [1.095,.6],[1.13,.8],[.68,.8]]
    ];
    const scale=junior ? .115 : .166;
    for (const path of marks) aft(tail+.012,.002,path.map(([u,v])=>
      [.191-s*(u-.69)*scale,endY-.075-scale*(1-v)]),ink);
    const [,pivot,z]=rear(.98,true);
    rod([s*(tail-.041),pivot+.04,z-.091],[s*(tail+.015),pivot+.04,z-.091],.012,metal);
    if (aero.tvane) aft(.19,.014,[[.321,.655],[.39,.668],[.338,.803],[.297,.811]],carbon);
  }
  if (aero.tvane) across([[0,.674,-tip+.41,.113,.028],[.39,.672,-tip+.392,.091,.043]],carbon);
  if (aero.drs!==0) {
    const y=rearY+bow+rearRise+rearGap;
    plate(0,.046,[[.035,y+.086],[.071,y+.112],[.39,rearY+bow+.059],[.426,rearY+bow+.01],
      [.292,rearY+bow+.019],[.139,y+.047]].map(([d,h])=>[-tip+d,h]),carbon);
    rod([0,y+.095,-tip+.061],[0,y+.019,-tip+.142],.012,metal);
  }
}
