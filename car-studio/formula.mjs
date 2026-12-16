import {wings} from './wings.mjs';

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
  const {floor={},engine={},aero={}}=kit.parts?._visual || {};
  const ink=mat(0x121b2b,.1,.31);
  const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
  const mix=(a,b,t)=>a.map((v,k)=>v+t*(b[k]-v));

  // Sweep a patch over adjacent contours, keeping a crease at each paint break.
  // Sections run from the underside to the crown, back to front along the car.
  function skin(material, rings, s, first=0, last=rings[0].length-1) {
    const vertices=[],indices=[],n=last-first+1;
    for(const ring of rings) {
      const base=vertices.length/3;
      for(let j=first;j<=last;j++) {
        vertices.push(...ring[j]);
        const k=base+j-first;
        if(base && j>first) {
          if(s>0) indices.push(k-n-1,k-n,k,k,k-1,k-n-1);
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

  // Track the waist in plan view. The raised diffuser clears the rear tyres.
  const floorWidth=junior ? .757 : .807;
  const edgeHeight=.101+.049*(floor.edgeLip || 0);
  panel(carbon,[[-tip+.295,.224,.257,.477],[rear-.2,.106,.147,.492],
    [rear,.061,.11,.525],[-1.24,.047,.095,.564],[-1.12,.045,.09,.67],
    [-.83,.045,.09,floorWidth-.047],[.36,.045,.09,floorWidth],
    [.68,.061,.111,floorWidth-.025],[.76,.068,.101,.558],[1.16,.07,.11,.18]],.24);
  if(floor.plank) box(0,.041,-.12,.291,.016,2.28,ink);
  panel(carbon,[[-tip+.32,.2,.45,.12],[rear,.1,.54,.21],[-.78,.09,.62,.29]]);
  for(const s of sides) {
    const fences=clamp(Math.round(floor.fences ?? (junior ? 4 : 5)),0,8);
    for(let j=0;j<fences;j++) {
      const x=(j+.5)*.48/fences;
      const h=.124*(floor.fenceH || 1);
      plate(s*x,.013,[[-tip+.298,.244],[-tip+.345,.244-h], [rear+.05,.062],[rear,.085]],carbon);
    }
    const edge=[[-1.11,.659],[-.82,floorWidth-.05],[.32,floorWidth],[.69,floorWidth-.036]];
    panel(carbon,edge.map(([z,w])=>[z,.061,edgeHeight,.021,s*w]),.3);
    panel(accent,edge.map(([z,w])=>[z,edgeHeight-.002,edgeHeight+.006,.016,s*w]),.45);
    if(floor.gurney) panel(ink,edge.map(([z,w])=>[z,.092,edgeHeight+.024,.006,s*(w+.016)]),.3);
    if(floor.skid) for(let i=0;i<floor.skid;i++) box(s*.612,.05,.22-i*.78,.092,.03,.125,metal);
    for(let i=0;i<(junior ? 2 : 3);i++) {
      const x=.41+i*.126;
      plate(s*x,.012,[[.45,.083],[.68,.089],[.71,.17],[.645,.176],[.53,.153]],carbon);
    }
  }

  // A narrow waist behind the driver's shoulders, then a recessed roll-hoop inlet.
  const top=(junior ? 1.053 : 1.101)+clamp((engine.coverHeight ?? 1)-1,-.12,.14)*.16;
  const scoop=(junior ? .119 : .143)*clamp(.9+.1*(engine.in ?? 1),.91,1.12);
  panel(paint,[[rear-.12,.29,.482,.089],[rear+.084,.175,.578,.163],
    [-1.25,.093,.646,.206],[-1,.093,.741,.241],[-.73,.094,.807,.291],
    [-.523,.095,.859,.34],[-.34,.096,.85,.348],[-.28,.132,.78,.313]],.74);
  panel(junior ? ink : paint,[[rear,.46,.579,.048],[-1.22,.517,.731,.099],
    [-.93,.627,.874,.123],[-.702,.681,top-.068,scoop],[-.497,.714,top,scoop],
    [-.345,.812,top-.005,scoop]],junior ? .44 : .89);
  panel(accent,[[-.386,.817,top-.007,scoop+.001],[-.318,.83,top-.01,scoop+.005]],junior ? .44 : .89);
  panel(dark,[[-.32,.853,top-.027,scoop-.013],[-.315,.853,top-.027,scoop-.013]],junior ? .46 : .9);
  if(engine.twin) box(0,(top+.825)/2,-.311,.014,top-.862,.014,carbon);
  const finHeight=junior ? .688 : .843;
  plate(0,.019,[[rear-.208,.506],[rear-.204,finHeight],[-.72,top-.088],
    [-.495,top-.009],[-.61,.721],[rear+.385,.519]],junior ? paint : ink);
  plate(0,.022,[[rear-.204,finHeight],[rear-.168,finHeight-.068],
    [-.711,top-.12],[-.62,top-.055]],accent);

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
  // Compound-curvature crash structure. The F3 has a high trapezoidal bridge
  // with a short droop. The F2 tapers to a wider, lower blade over the wing.
  const nose=junior ? [
    [.495,.093,.672,.313],[.688,.108,.658,.286],[1.057,.205,.581,.232],
    [front,.278,.529,.181],[1.736,.277,.499,.139],[1.974,.244,.434,.109],
    [2.171,.19,.335,.088],[2.291,.136,.26,.077],[2.370,.121,.225,.072],
    [2.398,.144,.195,.054]
  ] : [
    [.495,.093,.672,.313],[.687,.106,.659,.3],[1.073,.198,.573,.255],
    [front,.236,.486,.188],[1.884,.224,.425,.155],[2.174,.187,.357,.132],
    [2.373,.15,.295,.116],[2.477,.127,.253,.109],[2.544,.119,.213,.099],
    [2.559,.131,.198,.078]
  ];
  for(const s of sides) {
    const rings=nose.map(([z,l,h,w])=>[[0,0],[.58,0],[.792,.131],[1,.37],
      [.98,.771],[.869,.94],[.75,1],[.57,1],[0,1]].map(([x,y])=>[s*x*w,l+(h-l)*y,z]));
    skin(carbon,rings,s,0,2);
    skin(junior ? ink : paint,rings,s,2,4);
    skin(paint,rings,s,4,6);
    skin(accent,rings,s,6,7);
    skin(junior ? paint : ink,rings,s,7,8);
    const cap=rings.at(-1), z=cap[0][2];
    // Nose cap uses its own normal so the paint stays crisp at the end.
    const shape=new T.Shape(cap.map(([x,y])=>new T.Vector2(x,y)));
    mesh(new T.ShapeGeometry(shape),carbon).position.z=z;
  }
  // Stencilled driver number on the level part of the nose cross-section.
  const start=nose[2],end=nose[3],run=end[0]-start[0];
  const slope=(end[2]-start[2])/run;
  const digits=String(kit.num ?? (junior ? '03' : '02'));
  const mask=['012345','12','01643','01623','5612','05623','056234','012','0123456','015623'];
  const bars=[[0,1,1,1],[1,1,1,.5],[1,.5,1,0],[0,0,1,0],[0,.5,0,0],[0,1,0,.5],[0,.5,1,.5]];
  const w=digits.length>1 ? .068 : .093;
  for(let i=0;i<digits.length;i++) {
    for(const part of mask[digits[i]] || '') {
      const [x,y,u,v]=bars[part],z=(start[0]+end[0])/2+(1-y-v)*.112;
      const px=(i-(digits.length-1)/2)*(w+.044)+(x+u-1)*w/2;
      const bar=box(px,start[2]+(z-start[0])*slope+.004,z,
        x===u ? .019 : w+.015,.004,x===u ? .122 : .026,junior ? ink : accent);
      bar.rotation.x=-Math.atan(slope);
    }
  }
  for(const t of [.19,.27,.35]) {
    const [z,,h,w]=mix(nose[1],nose[2],t);
    box(0,h+.002,z,w*.826,.005,.012,carbon).rotation.x=.20;
  }
  rod([-.122,.621,.97],[-.122,.764,.994],.005,carbon);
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

    // The F2 traps a pocket of air underneath an overhanging radiator lip.
    // The F3 has a tall square duct and a much longer near-vertical flank.
    const lip=junior ? .351 : .453;
    const width=clamp((engine.podWidth ?? 1)-1,-.16,.17)*.239;
    const height=clamp((engine.shoulderHeight ?? 1)-1,-.14,.18)*.224;
    const cut=clamp((engine.undercut ?? 1)-1,-.2,.25)*.24;
    const edge=(junior ? .701 : .734)+width;
    const stations=junior ? [
      [-1.305,.302,.274,.112],[-1.094,.471,.352,.097],[-.831,.605,.454,.095],
      [-.545,.687,.535,.105],[-.33,.71,.583,.129],[-.071,.717,.594,.146],
      [.138,.713,.593,.178],[.286,.711,.581,.222],[lip,.701,.562,.242]
    ] : [
      [-1.357,.296,.246,.111],[-1.116,.388,.284,.091],[-.905,.482,.347,.101],
      [-.674,.621,.442,.12],[-.473,.706,.537,.164],[-.232,.75,.588,.223],
      [.038,.754,.607,.263],[.269,.749,.611,.308],[lip,.734,.595,.33]
    ];
    const profile=[[0,0],[.51,0],[junior ? .867 : .682,.092],[.953,.256],
      [1,.349],[1,.758],[.96,.884],[.849,.957],[.664,1],[.294,.958],[.024,.88],
      [0,.399],[0,0]];
    const rings=stations.map(([z,w,h,l],index)=>{
      const factor=Math.min(1,index*.24);
      const low=l+cut*factor, beam=w+width*factor-.24;
      return profile.map(([a,b])=>[s*(.24+a*beam),low+(h+height*factor-low)*b,z]);
    });
    skin(carbon,rings,s,0,3);
    skin(junior ? accent : paint,rings,s,3,4);
    skin(junior ? ink : accent,rings,s,4,5);
    skin(paint,rings,s,5,7);
    skin(junior ? paint : ink,rings,s,7,8);
    skin(paint,rings,s,8,12);

    // Fold the inlet rim back into the duct, leaving the vertical vanes in
    // front of a recessed, black radiator core. Cross sections share the lip.
    const centre=[s*(.24+edge)/2,(stations.at(-1)[2]+stations.at(-1)[3]+height+cut)/2,lip];
    const section=(scale,z)=>rings.at(-1).map(p=>{
      const [x,y]=mix(centre,p,scale);
      return [x,y,z];
    });
    const rim=section(.948,lip+.04), opening=section(.807,lip+.043), core=section(.715,lip-.065);
    skin(paint,[rings.at(-1),rim],s);
    skin(junior ? accent : ink,[rim,opening],s);
    skin(carbon,[opening,core],s);
    for(const ring of [core,rings[0]]) {
      const facing=ring===core ? 1 : -1;
      const outline=new T.Shape(ring.slice(0,-1).map(([x,y])=>new T.Vector2(facing*x,y)));
      const g=new T.ShapeGeometry(outline);
      if(facing<0) g.rotateY(Math.PI);
      mesh(g,dark).position.z=ring[0][2];
    }
    const vanes=clamp(Math.round(engine.inlet ?? 2),1,3);
    for(let i=1;i<=vanes;i++) {
      const x=.24+(.13+.74*i/(vanes+1))*(edge-.24);
      box(s*x,centre[1],lip+.012,.009,(opening[8][1]-opening[1][1])*.936,.041,carbon);
    }
    // Cooling slots track the downwash, including any fitted shoulder height.
    const slots=clamp(Math.round(aero.gill ?? (junior ? 3 : 5)),0,6);
    for(let i=0;i<slots;i++) {
      const t=(i+.45)/slots*1.65;
      const j=5-Math.floor(t), u=t%1;
      const p=mix(rings[j][8],rings[j-1][8],u);
      const blade=box(p[0]-s*.053,p[1]-.003,p[2],.154,.017,.037,ink);
      blade.rotation.x=-.187;
      blade.rotation.y=s*.203;
    }

    // Stretch each stroke along the contour of the actual fitted sidepod.
    const strokes=junior ? [
      [0,0,0,1],[0,1,.61,1],[0,.55,.48,.55],[.83,1,.83,0],[.83,0,1.39,0],
      [1.6,1,1.6,0],[1.6,0,2.2,0],[2.2,0,2.2,1],[2.49,0,3.16,1],[2.49,1,3.16,0]
    ] : [
      [0,1,.28,0],[.28,0,.56,1],[.75,0,.75,1],[.75,1,1.25,1],[.75,.5,1.18,.5],[.75,0,1.25,0],
      [1.99,1,1.48,1],[1.48,1,1.48,0],[1.48,0,1.99,0],[2.18,1,2.8,1],[2.49,1,2.49,0],
      [3,0,3,1],[3,1,3.54,1],[3.54,1,3.54,0],[3.54,0,3,0],
      [3.78,0,3.78,1],[3.78,1,4.34,1],[4.34,1,4.34,.5],[4.34,.5,3.78,.5],[4.06,.5,4.38,0]
    ];
    function markPoint(x,y) {
      const z=-.056-s*(x-(junior ? 1.58 : 2.19)+.14*y)*(junior ? .145 : .103);
      const j=stations.findIndex(row=>row[0]>=z);
      const t=(z-stations[j-1][0])/(stations[j][0]-stations[j-1][0]);
      const at=r=>mix(r[4],r[5],.205+.59*y);
      const p=mix(at(rings[j-1]),at(rings[j]),t);
      p[0]+=s*.004;
      return p;
    }
    for(const [x,y,u,v] of strokes) {
      const k=.079/Math.hypot(u-x,v-y);
      const dx=(v-y)*k,dy=(x-u)*k;
      skin(junior ? accent : ink,[[markPoint(x-dx,y-dy),markPoint(x+dx,y+dy)],
        [markPoint(u-dx,v-dy),markPoint(u+dx,v+dy)]],1);
    }
    rod([s*.286,.612,.283],[s*.494,.72,.362],.014,carbon);
    side(accent,[[.33,.691,.764,.095,.52],[.382,.691,.764,.093,.52],[.423,.708,.751,.071,.52]]);
    box(s*.52,.727,.328,.159,.055,.008,metal);
  }
  wings(kit,junior);
}
