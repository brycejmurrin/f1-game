// Inverted aerofoil sections, swept in X. Each station sets the leading edge,
// chord and rise so that the flaps can curl up into the endplates.
function foil(T, stations) {
  const vertices = [], triangles = [];
  const profile = [[0,0],[.07,.052],[.3,.061],[.65,.046],[1,0],
    [.65,-.052],[.3,-.084],[.07,-.058]];
  const n = profile.length;
  for (const [x,y,z,chord,rise] of stations) {
    const offset = vertices.length / 3;
    for (let i = 0; i < n; i++) {
      const [u,v] = profile[i];
      vertices.push(x, y + rise * u * u + chord * v, z - chord * u);
      const a = offset + i, b = offset + (i + 1) % n;
      if (offset) triangles.push(a-n, a, b, a-n, b, b-n);
    }
  }
  const end = vertices.length / 3 - n;
  for (let i = 1; i < n - 1; i++) {
    triangles.push(0,i,i+1, end,end+i+1,end+i);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  geo.setIndex(triangles);
  geo.computeVertexNormals();
  return geo;
}

// Body panels lofted from superellipses. Stations run from tail to nose
// and give z, lower and upper heights, half beam and lateral offset.
export function formula(kit, junior) {
  const { T, paint, accent, carbon, rubber, metal, box, rod, mesh, mat } = kit;
  const front = junior ? 1.46 : 1.53, rear = junior ? -1.54 : -1.605;
  const tip = junior ? 2.4825 : 2.6425;
  const dark = mat(0x08090c, 0, .84), lamp = mat(0xff2512);
  const sides = [-1,1];
  function panel(material, sections, power = .62) {
    const points = [], indices = [], n = 24;
    const curve = x => Math.sign(x) * Math.pow(Math.abs(x),power);
    for (const [z,low,high,w,x = 0] of sections) {
      const base = points.length / 3;
      for (let i = 0; i < n; i++) {
        const a = i * Math.PI * 2 / n;
        points.push(x+w*curve(Math.cos(a)), (low+high+(high-low)*curve(Math.sin(a)))/2, z);
        const j = base+i, k = base+(i+1)%n;
        if (base) indices.push(j-n,k-n,k, j-n,k,j);
      }
    }
    const end = points.length/3-n;
    for (let i = 1; i < n-1; i++) indices.push(0,i+1,i, end,end+i,end+i+1);
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(points,3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return mesh(geo,material);
  }

  // Flat cut plates also serve as vector decals. Both the bay and the race
  // renderer consume baked vertex colours, without the studio texture pass.
  function plate(x, thickness, outline, material) {
    const shape = new T.Shape(outline.map(([z,y]) => new T.Vector2(-z,y)));
    const g = new T.ExtrudeGeometry(shape,{depth:thickness,bevelEnabled:false});
    g.rotateY(Math.PI/2);
    mesh(g,material).position.x = x-thickness/2;
  }
  function number(s, span, y, z) {
    // Slanted championship class identifier, read outwards on either side.
    const marks = [
      [[0,0],[.17,1],[.63,1],[.607,.79],[.35,.79],[.31,.59],[.55,.59],
        [.51,.39],[.27,.39],[.2,0]],
      junior ? [[.71,1],[1.38,1],[1.31,.59],[1.2,.5],[1.27,.415],[1.2,0],[.54,0],[.58,.2],
        [1.03,.2],[1.06,.39],[.76,.39],[.8,.59],[1.1,.59],[1.13,.8],[.68,.8]] :
        [[.71,1],[1.38,1],[1.28,.44],[.815,.35],[.79,.2],[1.24,.2],[1.2,0],[.54,0],[.63,.51],
          [1.095,.6],[1.13,.8],[.68,.8]]
    ];
    for (const path of marks) plate(s*(span+.013),.002,path.map(([u,v]) =>
      [z-s*(u-.69)*.165,y+.165*v]),dark);
  }

  // Floor, diffuser, transmission and rollover structure.
  panel(carbon, [[-tip+.37,.15,.2,.46],[rear,.055,.12,.49],[-1.12,.045,.09,.69],
    [.56,.045,.09,.79],[.79,.06,.09,.59],[1.16,.07,.11,.18]], .28);
  panel(carbon, [[-tip+.32,.2,.45,.12],[rear,.1,.54,.21],[-.78,.09,.62,.29]]);
  panel(paint, [[rear-.18,.34,.51,.082],[rear+.18,.2,.66,.17],[-.9,.09,.88,.32],
    [-.45,.09,.95,.34],[-.29,.1,.8,.325]]);
  const top = junior ? 1.043 : 1.097;
  panel(paint, [[rear,.52,.62,.038],[-1,.65,.932,.087],[-.56,.72,top,.138],
    [-.32,.81,top,.133]], junior ? .55 : 1);
  panel(dark,[[-.321,.88,top-.018,.109],[-.317,.88,top-.018,.109]],junior ? .55 : 1);
  plate(0,.018,[[rear-.16,.49],[rear-.16,junior ? .61 : .78],
    [-.6,top-.014],[-.54,.76],[-1,.59]],junior ? carbon : paint);
  plate(0,.02,[[rear-.16,junior ? .61 : .78],[-.6,top-.014],[-.74,top-.089],
    [rear-.16,junior ? .57 : .68]],accent);
  // Roll hoop camera pod, exhaust heat shield and rear rain-light array.
  box(0,top-.006,-.474,.214,.037,.061,carbon);
  box(0,top+.01,-.474,.214,.009,.061,accent);
  box(0,top-.005,-.44,.036,.024,.007,dark);
  box(0,.292,-tip+.311,.106,.145,.049,carbon);
  lamp.emissive.setHex(0x9b0c01);
  for (let i=0;i<5;i++) box(0,.244+i*.024,-tip+.282,.079,.015,.009,lamp);
  rod([0,.46,rear],[0,.502,-tip+.185],.063,metal);
  rod([0,.502,-tip+.183],[0,.502,-tip+.18],.053,dark);

  // Hollow cockpit and padded seat, clear of the eye and steering display.
  box(0,.21,.09,.54,.24,.88,dark);
  box(0,.483,.48,.41,.353,.036,dark);
  rod([0,.58,.48],[0,.655,.395],.036,carbon);
  box(0,.53,-.265,.48,.54,.102,rubber).rotation.x = -.18;
  box(0,.788,-.27,.268,.186,.092,dark);
  panel(paint, [[.5,.09,.672,.31],[.93,.115,.608,.266],[front,.252,.49,.155],
    [tip-.345,.224,.34,.103],[tip-.16,.155,.263,.092],[tip-.097,.131,.21,.072],
    [tip-.078,.148,.183,.051]], junior ? .79 : .55);
  panel(accent,[[.59,.63,.669,.022],[.93,.577,.612,.049],
    [front,.454,.494,.053],[tip-.345,.313,.344,.039],[tip-.16,.245,.267,.023],
    [tip-.088,.173,.195,.014]]);
  rod([0,.65,.555],[0,.982,.549],.021,carbon);

  for (const s of sides) {
    const side = (material,rows,power) => panel(material,rows.map(([z,l,h,w,x]) => [z,l,h,w,x*s]),power);
    side(paint,[[-.36,.08,.806,.072,.272],[-.125,.09,.731,.064,.269],
      [.255,.09,.665,.06,.27],[.545,.09,.671,.064,.245]]);
    side(carbon,[[-.33,.41,.817,.067,.212],[-.135,.39,.746,.044,.232],
      [.24,.384,.671,.042,.242],[.505,.398,.68,.063,.233]]);
    rod([s*.09,.3,.07],[s*.116,.672,-.245],.028,accent);
    const hoop = [[0,.98,.549],[s*.203,.984,.47],[s*.294,.99,.28],
      [s*.307,.951,.025],[s*.281,.797,-.232]].map(p => new T.Vector3(...p));
    mesh(new T.TubeGeometry(new T.CatmullRomCurve3(hoop),24,.026,10,false),junior ? carbon : paint);
    rod([s*.279,.746,-.245],[s*.285,.861,-.155],.041,carbon);

    // Undercut radiator pods, intake lips, and contrasting shoulder flashes.
    const lip = junior ? .345 : .468, edge = junior ? .684 : .739;
    // Continuous shoulder crease and a deep lower cutaway under the
    // F2 radiator. The F3 pod holds its volume further down the floor.
    const stations = junior ? [
      [-1.28,.331,.296,.12],[-.91,.545,.428,.095],[-.48,.678,.523,.117],
      [-.185,.706,.561,.166],[.112,.7,.568,.224],[lip,edge,.541,.279]
    ] : [
      [-1.32,.318,.27,.124],[-.94,.465,.344,.095],[-.59,.673,.452,.123],
      [-.2,.741,.536,.168],[.19,.757,.578,.273],[lip,edge,.557,.335]
    ];
    const rings = stations.map(([z,w,h,l]) => {
      const beam=w-.239, height=h-l;
      return [[0,0],[.55,0],[junior ? .875 : .708,.14],[1,.57],[1,.79],
        [.935,.944],[.714,1],[.34,.972],[0,.82]].map(([a,b]) => [s*(.239+a*beam),l+height*b,z]);
    });
    function skin(material, first, last) {
      const vertices=[],indices=[];
      for (const ring of rings) {
        const n=last-first+1;
        const base=vertices.length/3;
        for (let j=first;j<=last;j++) {
          vertices.push(...ring[j]);
          const k=base+j-first;
          if (base && j>first) {
            if (s===1) indices.push(k-n-1,k-n,k,k,k-1,k-n-1);
            else indices.push(k-n-1,k,k-n,k,k-n-1,k-1);
          }
        }
      }
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
      g.setIndex(indices);
      g.computeVertexNormals();
      mesh(g,material);
    }
    for (const cap of [rings[0],rings.at(-1)]) {
      const g = new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(cap.flat(),3));
      const idx=[];
      for (let i=1;i<cap.length-1;i++) {
        if ((cap===rings[0]) === (s>0)) idx.push(0,i+1,i);
        else idx.push(0,i,i+1);
      }
      g.setIndex(idx);
      g.computeVertexNormals();
      mesh(g,carbon);
    }
    skin(carbon,0,2);
    skin(paint,2,4);
    skin(accent,4,5);
    skin(junior ? carbon : paint,5,8);
    const mouth = edge-.238;
    side(paint,[[lip-.015,junior ? .283 : .339,.54,mouth*.493,.239+mouth/2],
      [lip+.022,junior ? .297 : .35,.534,mouth*.462,.239+mouth/2]],.43);
    side(dark,[[lip+.021,junior ? .31 : .364,.52,mouth*.426,.239+mouth/2],
      [lip+.024,junior ? .31 : .364,.52,mouth*.426,.239+mouth/2]],.47);
    for (const dx of [.38,.67]) box(s*(.239+mouth*dx),junior ? .412 : .442,
      lip+.027,.012,junior ? .211 : .159,.016,carbon);
    // Louver blades follow the downwash slope between adjacent stations.
    for (let i=0;i<5;i++) {
      const t=i*.192+.073;
      const a=rings[3][6], b=rings[2][6];
      const pos=a.map((v,k)=>v+(b[k]-v)*t);
      const blade=box(pos[0]-s*.046,pos[1]-.005,pos[2],.143,.016,.036,carbon);
      blade.rotation.x=-.23;
      blade.rotation.y=s*.145;
    }
    rod([s*.286,.612,.283],[s*.494,.72,.362],.014,carbon);
    side(accent,[[.33,.691,.764,.095,.52],[.382,.691,.764,.093,.52],[.423,.708,.751,.071,.52]]);
    box(s*.52,.727,.328,.159,.055,.008,metal);

    for (const z of [front,rear]) {
      const hub = s*(z===front ? .678 : .627);
      // Uprights, brake scoops, wishbones and pushrods.
      const knuckle=s*(z===front ? .612 : .562);
      rod([knuckle,.35,z],[hub,.35,z],.124,carbon);
      box(knuckle,.382,z+.096,.072,.125,.109,carbon);
      box(knuckle,.385,z+.153,.057,.099,.008,dark);
      for (const y of [.232,.469]) {
        for (const delta of [-.32,.32]) {
          const anchor=[s*.097,z===front ? Math.max(.286,Math.min(y,.39)) : y,z+delta];
          rod(anchor,[knuckle,y-.022,z],.016,carbon);
        }
      }
      rod([s*.1,z===front ? .45 : .497,z-.13],[knuckle,.221,z],.015,metal);
      rod([s*.123,.34,z-.097],[knuckle,.334,z-.063],.013,carbon);
    }
    rod([s*.104,.347,rear],[s*.589,.347,rear],.025,metal);
    for (let i=1;i<=3;i++) box(s*i*.139,.156,-tip+.623,.016,.123,.49,carbon).rotation.x=.14;
    box(s*.747,.094,-.054,.028,.063,1.204,carbon).rotation.y=s*.06;
  }

  const sweep = rows => [...rows.slice(1).reverse().map(([x,...rest]) => [-x,...rest]),...rows];
  const span = junior ? .921 : .929;
  mesh(foil(T,sweep([[0,.115,tip,.36,.026],[.26,.106,tip-.02,.34,.035],
    [.68,.092,tip-.052,.315,.056],[span,.116,tip-.097,.31,.024]])),carbon);
  for (let i=0; i<(junior ? 2 : 3); i++) {
    mesh(foil(T,sweep([[0,.138+i*.034,tip-.205-i*.069,.123,.035],
      [.35,.156+i*.041,tip-.234-i*.069,.119,.042],
      [.707,.154+i*.045,tip-.257-i*.071,.124,.048],
      [span,.136+i*.032,tip-.284-i*.07,.12,.031]])),i===1 ? accent : paint);
  }
  const wing = junior ? .547 : .62;
  const curl = junior ? .029 : .14;
  for (const s of sides) {
    // Swept dive planes with a narrow footplate and cut-out trailing edge.
    const frontPlate = (path,m,depth) => plate(s*span,depth,path.map(([d,y])=>[tip-d,y]),m);
    frontPlate([[.066,.088],[.102,.16],[.217,.199],[.431,junior ? .267 : .303],
      [.565,.268],[.55,.159],[.49,.138],[.526,.086]],paint,.023);
    frontPlate([[.104,.141],[.26,.173],[.51,.25],[.53,.231],[.264,.141]],accent,.026);
    frontPlate([[.06,.078],[.066,.101],[.461,.098],[.552,.116],[.56,.09]],carbon,.041);
    // Slotted rear wing mounting pylons rise out of the crash structure.
    const tailPlate = (x,path,m,depth) => plate(s*x,depth,path.map(([d,y])=>[-tip+d,y]),m);
    tailPlate(.094,[[.257,.394],[.167,.742],[.167,.844],[.319,.78],
      [.284,.725],[.413,.394]],carbon,.027);
    tailPlate(wing,[[.007,.73],[.008,junior ? .988 : 1.086],[.319,junior ? .973 : 1.048],
      [.394,.871],[.364,.673],[.354,.517],[.279,.493],[.225,.631]],paint,.024);
    tailPlate(wing,[[.007,.737],[.008,.775],[.364,.697],[.351,.614]],accent,.026);
    tailPlate(wing,[[.009,junior ? .951 : 1.033],[.009,junior ? .99 : 1.088],
      [.32,junior ? .975 : 1.05],[.346,junior ? .934 : 1.011]],accent,.026);
    number(s,wing,junior ? .767 : .803,-tip+.183);
    rod([s*.12,.343,-tip+.359],[s*wing,.56,-tip+.313],.018,carbon);
  }
  mesh(foil(T,sweep([[0,.512,-tip+.35,.196,.094],[wing,.549,-tip+.376,.176,.099]])),carbon);
  for (let i=0; i<2; i++) {
    const y=.765+i*.096, z=-tip+.393-i*.192;
    mesh(foil(T,sweep([[0,y,z,.201,.08],[wing*.44,y+.006,z,.201,.08],
      [wing*.69,y+curl*.11,z,.201,.08],[wing*.86,y+curl*.36,z,.201,.08],
      [wing*.96,y+curl*.68,z,.201,.08],[wing,y+curl,z,.201,.08]])),i ? accent : carbon);
  }
  // DRS actuator and linkage.
  panel(carbon,[[-tip+.039,.893,.94,.019],[-tip+.292,.799,.871,.034],
    [-tip+.434,.791,.82,.013]]);
  rod([0,.919,-tip+.092],[0,.871,-tip+.201],.012,metal);
}
