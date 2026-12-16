// Driver-only surfaces. Formula stations use native Car3D coordinates before
// the same chassis fit as the shell, steering column, mirror glass and seat.
export function cabin({T,root,mesh,box,rod,carbon,rubber,metal,mat},id) {
  const graphite=mat(0x131821,.16,.53), edge=mat(0x414954,.42,.48);
  const safety=mat(0xd93826,.2,.35), green=mat(0x71e3bc,.1,.32);
  const bolt=(x,y,z,r=.004)=>{
    rod([x,y,z],[x,y,z-.003],r,metal);
    box(x,y,z-.003,r*.9,r*.28,.001,graphite).rotation.z=.55;
  };
  if(id==='GT'){
    // Close the pedal box back to the seat and behind both front arches.
    box(0,.139,.02,1.64,.035,1.99,carbon);
    box(0,.372,.895,1.62,.49,.045,graphite);
    for(const s of [-1,1]){
      box(s*.795,.407,.047,.055,.556,1.78,rubber);
      box(s*.686,.37,.642,.235,.46,.59,carbon);
      rod([s*.737,.602,-.59],[s*.737,.602,.57],.027,graphite);
      for(const z of [-.19,.32]) box(s*.735,.603,z,.059,.059,.018,edge);
    }
    // Raised instrument hood, recessed demister grille and quarter-turn fasteners.
    box(.355,.774,.598,.40,.045,.245,graphite);
    box(.355,.784,.472,.416,.017,.018,carbon);
    for(let i=-7;i<=7;i++) box(.355+i*.022,.798,.606,.010,.004,.103,rubber);
    for(const x of [.172,.538]) bolt(x,.771,.474,.006);
    return;
  }

  // A sealed dash bulkhead overlaps the lower tub and the padded coaming.
  // The opening behind the steering rack must never expose the inboard hubs.
  box(0,.472,.462,.615,.454,.036,graphite);
  box(0,.693,.435,.468,.021,.055,carbon);
  rod([0,.677,.271],[0,.62,.457],.032,graphite);
  rod([0,.671,.289],[0,.665,.311],.038,metal);
  const f3=id==='F3';
  const trim=mat(f3 ? 0x20c7d2 : 0xf3592b,.22,.36);
  const suede=mat(0x242933,.06,.74);
  const alloy=mat(0x65717c,.62,.34);
  const recess=mat(0x080b10,.08,.73);

  // Extrude in the direction of travel. Shearing a constant section along
  // the tub keeps the pads flush as the shoulders narrow towards the nose.
  function mould(points,depth,bevel,finish) {
    const shape=new T.Shape(points.map(([x,y])=>new T.Vector2(x,y)));
    return mesh(new T.ExtrudeGeometry(shape,{depth,bevelSize:bevel,
      bevelThickness:bevel,bevelSegments:1,bevelEnabled:bevel>0}),finish);
  }
  function pad(s) {
    const section=f3
      ? [[.25,.595],[.244,.677],[.246,.699],[.26,.713],[.28,.712],[.28,.60]]
      : [[.246,.59],[.241,.648],[.24,.687],[.248,.708],[.26,.717],[.28,.716],[.28,.59]];
    const rail=mould(section.map(([x,y])=>[x*s,y]),.57,.004,suede);
    rail.geometry.applyMatrix4(new T.Matrix4().makeShear(0,0,0,0,-s*.018,-.023));
    rail.position.z=-.105;
    // Piping follows the inboard bevel. A short class-coloured pull tab
    // interrupts the seam at the removable head surround's front catch.
    const seam=z=>[s*((f3 ? .241 : .236)-.018*(z+.105)),(f3 ? .695 : .686)-.023*(z+.105),z];
    rod(seam(-.1),seam(.422),.0026,edge);
    rod(seam(.23),seam(.286),.0035,trim);
    for(const z of [.16,.318]){
      const [x,y]=seam(z);
      rod([x+s*.009,y-.019,z],[x-s*.001,y-.019,z],.006,graphite);
      rod([x,y-.019,z],[x-s*.002,y-.019,z],.003,alloy);
    }
  }
  function dial(y,a) {
    rod([0,y,0],[0,y,-.004],.018,alloy);
    rod([0,y,-.004],[0,y,-.014],.015,rubber);
    rod([0,y,-.014],[0,y,-.016],.012,trim);
    box(0,y,-.018,.007,.024,.005,graphite).rotation.z=-a;
    box(.008*Math.sin(a),y+.008*Math.cos(a),-.021,.002,.006,.001,metal).rotation.z=-a;
    for(let i=-4;i<=4;i++) {
      const t=i*.51;
      box(.022*Math.sin(t),y+.022*Math.cos(t),-.001,.0018,i ? .004 : .006,.001,metal).rotation.z=-t;
    }
  }
  function bank(s) {
    // Build about each panel's face then cant the entire bank towards
    // the driver's eye. Keep the controls outboard of the rotating grips.
    const start=root.children.length;
    const outline=f3
      ? [[-.03,.044],[-.02,.054],[.02,.054],[.03,.044],[.03,-.055],[-.03,-.055]]
      : [[-.034,.048],[-.023,.062],[.023,.062],[.034,.048],[.034,-.036],[.02,-.064],[-.02,-.064],[-.034,-.036]];
    mould(outline,.108,.004,graphite).position.z=.008;
    mould(outline,.005,.001,edge).position.z=.002;
    const face=mould(outline,.003,0,recess);
    face.scale.set(.92,.95,1);
    for(const d of [-1,1]) bolt(.022*d,.039,0,.003);
    dial(f3 ? -.025 : -.029,s*.51);
    if(f3){
      // Compact guarded toggle, with a coloured sleeve above its pivot.
      for(const d of [-1,1]) {
        box(d*.016,.023,-.009,.004,.032,.018,alloy);
        rod([d*.016,.007,-.018],[d*.016,.039,-.018],.0025,edge);
      }
      rod([0,.021,0],[0,.021,-.006],.009,alloy);
      rod([0,.021,-.006],[0,.029,-.023],.003,metal);
      rod([0,.027,-.018],[0,.032,-.029],.005,s>0?safety:green);
    } else {
      // Recessed push buttons with raised annular guards.
      rod([0,.024,0],[0,.024,-.008],.021,alloy);
      rod([0,.024,-.008],[0,.024,-.009],.018,graphite);
      rod([0,.024,-.009],[0,.024,-.015],.014,s>0?safety:green);
      box(0,.024,-.016,.014,.003,.001,graphite);
      if(s<0) box(0,.024,-.016,.003,.014,.001,graphite);
    }
    const panel=new T.Group();
    panel.add(...root.children.slice(start));
    panel.position.set(s*.197,f3 ? .619 : .616,f3 ? .35 : .341);
    panel.rotation.set(.23,s*.26,0);
    root.add(panel);
  }
  for(const s of [-1,1]){
    box(s*.254,.51,.21,.03,.326,.508,carbon).rotation.z=-s*.09;
    pad(s);
    bank(s);
    box(s*.17,.692,.406,.058,.003,.002,trim);
    for(const dx of [.096,.221]) bolt(s*dx,.689,.406);
  }
}
