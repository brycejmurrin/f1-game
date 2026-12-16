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
  if (!junior) panel(accent,[[rear,.56,.76,.008],[-.55,.8,1.073,.012]]);
  box(0,.313,-tip+.31,.082,.084,.035,lamp);
  box(0,.478,-tip+.31,.12,.105,.22,metal);
  box(0,.478,-tip+.197,.092,.081,.01,dark);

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
    side(paint,[[-1.32,.105,.365,.079,.243],[-1.08,.095,.386,.157,.318],
      [-.7,.122,.458,.22,.423],[-.355,.142,.532,.236,edge-.228],
      [.085,.206,.571,.235,edge-.235],[lip,.319,.547,.209,edge-.236]],junior ? .48 : .69);
    side(accent,[[-1.09,.299,.317,.055,.448],[-.7,.357,.394,.081,.586],
      [-.355,.412,.478,.081,edge-.07],[.085,.475,.545,.077,edge-.075],
      [lip+.009,.503,.556,.183,edge-.23]]);
    side(dark,[[lip,.339,.506,.185,edge-.237],[lip+.012,.344,.504,.18,edge-.237]],.56);
    for (let i=0;i<4;i++) {
      const z = -.13-i*.108;
      box(s*(edge-.196),.56-i*.017,z,.174,.012,.04,carbon).rotation.y = s*.2;
    }
    rod([s*.286,.612,.283],[s*.494,.72,.362],.014,carbon);
    side(accent,[[.33,.691,.764,.095,.52],[.382,.691,.764,.093,.52],[.423,.708,.751,.071,.52]]);
    box(s*.52,.727,.328,.159,.055,.008,metal);

    for (const z of [front,rear]) {
      const hub = s*(z===front ? .678 : .627);
      for (const y of [.232,.469]) {
        for (const delta of [-.32,.32]) rod([s*.097,z===front ? Math.min(y,.39) : y,z+delta],[hub,y-.022,z],.018,carbon);
      }
      rod([s*.1,z===front ? .45 : .497,z-.13],[hub,.221,z],.019,metal);
    }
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
  const curl = junior ? .01 : .123;
  for (const s of sides) {
    box(s*span,.179,tip-.353,.023,.195,.542,paint);
    box(s*span,.089,tip-.353,.041,.031,.564,accent);
    box(s*.129,.657,-tip+.248,.027,.523,.11,carbon).rotation.x=.127;
    box(s*wing,.74,-tip+.205,.024,.478,.389,paint);
    box(s*wing,.968,-tip+.205,.026,.044,.39,accent);
  }
  for (let i=0; i<2; i++) {
    const y=.765+i*.096, z=-tip+.393-i*.192;
    mesh(foil(T,sweep([[0,y,z,.201,.08],[wing*.55,y+.006,z,.201,.08],
      [wing*.84,y+curl*.27,z,.201,.08],[wing,y+curl,z,.201,.08]])),i ? accent : carbon);
  }
}
