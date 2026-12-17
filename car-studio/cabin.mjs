// Driver-only surfaces. Formula stations use native Car3D coordinates before
// the same chassis fit as the shell, steering column, mirror glass and seat.
export function cabin({T,root,mesh,box,rod,carbon,rubber,metal,mat},id,finish) {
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
  // The exterior carbon shader resolves as centimetre-scale checks from
  // this close. Use a matte liner with baked recess shadows inside the tub.
  const liner=mat(0x202630,.09,.77), flock=mat(0x10151c,.05,.84);
  const bulkhead=box(0,.472,.462,.615,.454,.036,flock);
  const corners=bulkhead.geometry.attributes.position;
  const depth=Array.from({length:corners.count},(_,i)=>corners.getY(i)>0 ? .82 : .32);
  bulkhead.geometry.setAttribute('cabinShade',new T.Float32BufferAttribute(depth,1));
  box(0,.693,.435,.468,.021,.055,liner);
  const f3=id==='F3';
  const trim=mat(finish?.tape ?? (f3 ? 0x20c7d2 : 0xf3592b),.22,.36);
  const suede=mat(finish?.plate ?? 0x242933,.06,.74);
  const alloy=mat(0x65717c,.62,.34);
  const recess=mat(0x080b10,.08,.73);

  function mould(points,depth,bevel,finish) {
    const shape=new T.Shape(points.map(([x,y])=>new T.Vector2(x,y)));
    return mesh(new T.ExtrudeGeometry(shape,{depth,bevelSize:bevel,
      bevelThickness:bevel,bevelSegments:1,bevelEnabled:bevel>0}),finish);
  }
  // The 2025 F3 uses the F2 seating envelope. Sweep both surrounds from
  // the head restraint through the shoulder pocket into the dash corners.
  // Each station gives Z, inner lip X, crown Y, lower edge Y and shell X.
  const surround=[
    [-.42,.184,.902,.658,.307],[-.28,.176,.896,.643,.299],
    [-.19,.178,.872,.626,.293],[-.132,.191,.822,.612,.289],
    [-.092,.211,.783,.604,.286],[-.04,.225,.756,.598,.282],
    [.021,.228,.746,.595,.28],[.08,.221,.742,.598,.278],
    [.133,.21,.737,.607,.275],[.174,.205,.732,.619,.273],
    [.21,.205,.729,.636,.271],[.25,.21,.726,.652,.269],
    [.302,.22,.723,.664,.266],[.345,.22,.72,.673,.264],
    [.385,.21,.717,.676,.262],[.417,.188,.712,.68,.26],
    [.451,.153,.705,.673,.258]
  ];
  function pad(s) {
    // Cross-section winds from the footwell up the carbon shell, into
    // the undercut, over the padded roll and down into the painted sill.
    const rings=surround.map(([z,x,y,b,w])=>{
      // The native lower liner tapers inwards behind the switches. Limit
      // pocket depth independently of the upper pad, leaving the seat
      // buckle near z=.17 exposed and the backing shell fully covered.
      const h=y-b, pocket=Math.max(0,1-((z-.20)/.17)**2);
      const shoulder=Math.min(.222,x+.012);
      return [[.20,.257],[.201,.405],[.211,.45],[.213,.476],
        [.212,.488],[.217,.494],[.221+pocket*.011,.509],
        [.223+pocket*.014,b-.055],[.221+pocket*.008,b-.042],
        [shoulder,b-.031],[shoulder-.002,b-.017],[shoulder+.002,b-.01],
        [shoulder+.003,b],[shoulder,b+.025*h],[x+.004,b+.085*h],
        [x,b+.21*h],[x-.002,b+.54*h],[x,b+.77*h],[x+.004,b+.86*h],
        [x+.009,b+.90*h],[x+.012,b+.877*h],[x+.014,b+.935*h],
        [x+.021,b+.98*h],[x+.031,y],[w-.006,y-.003],
        [w+.008,y-.014],[w+.014,y-.044],[w+.014,.25],[.20,.257]]
        .map(([u,v])=>[s*u,v,z]);
    });
    // Share vertices within each finish so curved highlights flow fore to
    // aft. Break normals at the recessed welt and the lower return.
    function sweep(from,finish,exposure) {
      const pos=[],idx=[],shades=[],stride=exposure.length;
      for(const ring of rings) {
        const z=ring[0][2];
        // The scuttle and switch banks shade the forward end of the roll.
        const shelter=1-.35*Math.max(0,(z-.235)/.216);
        for(let i=0;i<stride;i++){
          pos.push(...ring[from+i]);
          shades.push(exposure[i]*shelter);
        }
      }
      for(let i=0;i<rings.length-1;i++) for(let j=0;j<stride-1;j++) {
        const a=i*stride+j,b=a+stride;
        if(s>0) idx.push(a,b,a+1,a+1,b,b+1);
        else idx.push(a,a+1,b,a+1,b+1,b);
      }
      const geo=new T.BufferGeometry();
      geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
      geo.setAttribute('cabinShade',new T.Float32BufferAttribute(shades,1));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      mesh(geo,finish);
    }
    // Darken returns and seams, leave the rounded high points exposed.
    sweep(0,liner,[.27,.43,.54,.75,.85,.55,.41,.34,.52,.66,.35]);
    sweep(10,recess,[.58,.27,.35,.56]);
    sweep(13,suede,[.35,.51,.68,.77,.89,.96,.71]);
    sweep(19,flock,[.57,.26,.64]);
    sweep(21,rubber,[.77,.95,1,.86]);
    sweep(24,flock,[.73,.63,.47,.39,.26]);
    // Removable side pad catches. The fastener sits inside a black socket
    // and the short webbing tab folds over the rounded leading shoulder.
    for(const i of [7,11]){
      const [x,y,z]=rings[i][16];
      rod([x+s*.003,y,z],[x-s*.002,y,z],.009,recess);
      rod([x-s*.002,y,z],[x-s*.003,y,z],.005,alloy);
      rod([x-s*.003,y-.002,z],[x-s*.003,y+.002,z],.001,graphite);
    }
    const tab=[],faces=[];
    for(const [x,y,z] of rings[9].slice(16,24)){
      const n=tab.length/3;
      tab.push(x-s*.003,y+.003,z-.006,x-s*.003,y+.003,z+.006);
      if(n) faces.push(n-2,n-1,n,n,n-1,n+1);
    }
    const strap=new T.BufferGeometry();
    strap.setAttribute('position',new T.Float32BufferAttribute(tab,3));
    strap.setIndex(s>0 ? faces : faces.reverse());
    strap.computeVertexNormals();
    mesh(strap,trim);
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
    pad(s);
    bank(s);
    box(s*.17,.692,.406,.058,.003,.002,trim);
    for(const dx of [.096,.221]) bolt(s*dx,.689,.406);
  }
}
