// Static garage telemetry. The plane faces the driver (-Z), with +X on their left.
function screen(T, id) {
  const material = new T.MeshBasicMaterial({color: 0x112432, toneMapped: false});
  if (typeof document === 'undefined') return material;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return material;
  // Mirror the same two instrument cells and colour coding as the race mesh.
  ctx.fillStyle = '#04090f';
  ctx.fillRect(0, 0, 512, 256);
  ctx.textAlign = 'center';
  function label(text, x, y, size, color = '#fbffff') {
    ctx.fillStyle = color;
    ctx.font = 'bold ' + size + 'px sans-serif';
    ctx.fillText(text, x, y);
  }
  const amber = '#ffa437', cyan = '#48dbff';
  ctx.fillStyle = '#362419';
  ctx.fillRect(8,8,153,240);
  ctx.fillStyle = '#102332';
  ctx.fillRect(172,8,332,240);
  label('GEAR',84,49,36,amber);
  label('N',84,206,178);
  label(id,221,49,36,cyan);
  label('KPH',435,49,36,cyan);
  label('0',443,206,164);
  ctx.fillStyle = amber;
  ctx.fillRect(12,231,146,10);
  ctx.fillStyle = cyan;
  ctx.fillRect(176,231,324,10);
  material.map = new T.CanvasTexture(canvas);
  material.map.colorSpace = T.SRGBColorSpace;
  material.color.set(0xffffff);
  return material;
}

// The race renderer bakes the glyph meshes once, then selects instances per frame.
// Coordinates here are from the driver's point of view, so screen right is -X.
function instruments(T, width, cy, gearColor, minimal) {
  const material = new T.MeshBasicMaterial({color:0xffffff, toneMapped:false});
  const strokes = [
    [-.18,.44,.18,.44], [-.215,.38,-.215,.055], [-.215,-.055,-.215,-.38],
    [-.18,-.44,.18,-.44], [.215,-.38,.215,-.055], [.215,.055,.215,.38],
    [-.18,0,.18,0], [.205,.43,-.205,-.43], [.045,0,-.21,-.43]
  ];
  const digits = ['012345','12','01643','01623','5612','05623','056234','012',
    '0123456','015623','54127','501648'].map(code => {
    const group = new T.Group();
    for (const index of code) {
      const [x,y,u,v] = strokes[index];
      const bar = new T.Mesh(new T.PlaneGeometry(Math.hypot(u-x,v-y)+.048,.109),material);
      bar.geometry.rotateY(Math.PI);
      bar.rotation.z = Math.atan2(v-y,u-x);
      bar.position.set((x+u)/2+(code === '12' ? .215 : 0),(y+v)/2,0);
      group.add(bar);
    }
    return group;
  });
  const gear = new T.MeshBasicMaterial({color:gearColor,toneMapped:false});
  const gears = digits.map(g=>{
    const glyph=g.clone();
    for (const segment of glyph.children) segment.material=gear;
    return glyph;
  });
  const slots = [.31,.035,-.15,-.335].map((x,i) => ({
    x:x*width*.001, y:cy*.001, z:-.022,
    size:(i===0 ? (minimal ? .40 : .315) : minimal ? .29 : .245)*width*.001
  }));
  return {digits,gears,slots};
}

// The same anodised hardware and suede palette fits the formula yoke and the GT rim.
// Keep instrument and switch colours independent of the cosmetic finish.
const trims = {
  ice:   {grip:0x183659, plate:0x1b3049, tape:0x45ddff, stripe:0xe6faff},
  ember: {grip:0x5a161a, plate:0x39191d, tape:0xff5423, stripe:0xffc051},
  lime:  {grip:0x193d36, plate:0x172c29, tape:0xb8fa2b, stripe:0x36e6ae}
};

export function trimPalette(profile) {
  return Object.hasOwn(trims,profile?.trim) ? trims[profile.trim] : null;
}

export function steering(kit, id, race=false, profile) {
  const {T, mesh, paint, carbon, rubber, metal, mat} = kit;
  const gt = id === 'GT';
  const sport = profile?.wheel==='sport', endurance = profile?.wheel==='endurance';
  const contrast = profile?.dash==='contrast', minimal = profile?.dash==='minimal';
  const signature = gt ? 0xcbff63 : id==='F3' ? 0x4ce7ff : 0xff9745;
  const trim = trimPalette(profile);
  const suede = trim ? mat(trim.grip,0,.85) : rubber;
  const tape = trim ? mat(trim.tape,.08,.38) : gt ? kit.accent : paint;
  const stripe = trim ? mat(trim.stripe,.1,.39) : kit.accent;
  const anodised = trim ? mat(trim.tape,.45,.31) : null;
  const shell = mat(0x273039, .45, .37);
  const caps = [0xff3732, 0x42bcff, 0xffc428, 0x32ed96].map(color => mat(color));
  // Local dimensions in millimetres, independent of the parent steering column.
  function part(geometry, material, x, y, z) {
    geometry.scale(.001, .001, .001);
    const object = mesh(geometry, material);
    object.position.set(x * .001, y * .001, z * .001);
    return object;
  }
  function disc(x, y, z, radius, depth, material) {
    const geometry = new T.CylinderGeometry(radius, radius, depth, 20);
    part(geometry.rotateX(Math.PI / 2), material, x, y, z);
  }
  function rim(points, radius, material, closed = false) {
    const path = new T.CatmullRomCurve3(points.map(([x,y]) => new T.Vector3(x,y,0)), closed);
    part(new T.TubeGeometry(path, points.length * 6, radius, 12, closed), material, 0, 0, 0);
    return path;
  }
  // Lay each tape band along the actual grip curve. Arc lengths in mm keep
  // the twin pinstripes the same gauge on both wheel shapes.
  function wrap(path, radius, from, to, material) {
    const length = path.getLength();
    const steps = Math.max(2,Math.ceil((to-from)/6));
    const points = Array.from({length:steps+1},(_,i) =>
      path.getPointAt((from+(to-from)*i/steps+length)%length/length));
    const curve = new T.CatmullRomCurve3(points);
    part(new T.TubeGeometry(curve,steps,radius+.8,12),material,0,0,0);
  }
  // Pad-printed legends and detent marks share one flat mesh. The garage and
  // race passes both bake vertex colours, so these marks must survive without UVs.
  const ink = [];
  function mark(x,y,z,w,h,a=0) {
    const c = Math.cos(a), s = Math.sin(a);
    for (const [u,v] of [[-1,1],[1,1],[1,-1],[-1,1],[1,-1],[-1,-1]]) {
      ink.push(x+(u*w*c-v*h*s)/2,y+(v*h*c+u*w*s)/2,z);
    }
  }
  const letters = {
    A:'25755',B:'65656',C:'34443',D:'65556',E:'74647',F:'74644',
    G:'34553',I:'72227',L:'44447',M:'57755',N:'57555',O:'25552',
    P:'65644',R:'65655',S:'34216',T:'72222',U:'55557',V:'55552',H:'55755',K:'55655'
  };
  function legend(word,x,y,z,size) {
    for (let i=0; i<word.length; i++) {
      const rows = letters[word[i]];
      for (let row=0; row<5; row++) for (let col=0; col<3; col++) {
        if (rows[row] & (4 >> col)) {
          mark(x+((word.length-1)*2-4*i+1-col)*size,y+(2-row)*size,z,size,size);
        }
      }
    }
  }
  function panel(outline,depth,bevel,material,x,y,z) {
    const shape = new T.Shape(outline.map(([a,b]) => new T.Vector2(a,b)));
    return part(new T.ExtrudeGeometry(shape, {depth, bevelSize:bevel,
      bevelThickness:bevel, bevelSegments:2}),material,x,y,z);
  }
  const outline = gt
    ? [[-105,30],[-65,30],[-55,52],[55,52],[65,30],[105,30],[105,-19],[57,-35],[43,-78],[27,-91],[-27,-91],[-43,-78],[-57,-35],[-105,-19]]
    : [[-93,23],[-71,55],[71,55],[93,23],[93,-28],[53,-64],[-53,-64],[-93,-28]];
  panel(outline,19,3,trim ? mat(trim.plate,.3,.46) : carbon,0,0,-10);
  const bezel = mat(0x10141b,.38,.34);
  const alloy = mat(0x757d86,.64,.27);
  // The splined coupling sits inside a pair of flanged quick-release collars.
  disc(0,0,28,32,33,metal);
  disc(0,0,18,36,8,bezel);
  disc(0,0,40,35,6,anodised ?? alloy);
  disc(0,0,49,25,8,shell);
  disc(0,0,73,20,60,carbon);
  if (gt && sport) {
    // Open-top rim with two capped horns and a flat heel.
    const path=rim([[114,68],[135,32],[137,-20],[105,-76],[0,-94],
      [-105,-76],[-137,-20],[-135,32],[-114,68]],15,suede);
    for (const side of [-1,1]) {
      part(new T.SphereGeometry(15,16,10),suede,114*side,68,0);
      const offset=side>0 ? 0 : path.getLength()-23;
      wrap(path,15,offset+3,offset+20,tape);
    }
  } else if (gt) {
    const points=endurance
      ? [[0,104],[97,90],[137,33],[133,-47],[87,-102],[0,-103],[-87,-102],[-133,-47],[-137,33],[-97,90]]
      : [[0,117],[91,95],[138,25],[125,-48],[68,-97],[0,-99],[-68,-97],[-125,-48],[-138,25],[-91,95]];
    const path = rim(points, 15, suede, true);
    if (trim) {
      wrap(path,15,-14,14,tape);
      for (const s of [-1,1]) {
        wrap(path,15,18*s-2,18*s+2,stripe);
        wrap(path,15,124*s-17,124*s+17,tape);
      }
    } else wrap(path,15,-10,10,kit.accent);
  }
  for (const side of [-1, 1]) {
    if (!gt) {
      // F3 2025 uses the F2 wheel. Keep class colours on the grip tape.
      const grip = sport ? [[58,40],[107,42],[121,24],[120,-22],[106,-43],[60,-41]]
        : endurance ? [[58,44],[102,62],[121,30],[120,-24],[100,-69],[44,-58]]
        : [[58,40],[106,53],[121,30],[120,-24],[112,-55],[56,-49]];
      const path = rim(grip.map(([x,y]) => [x * side,y]), 14, suede);
      if (trim) {
        wrap(path,14,22,49,tape);
        wrap(path,14,52,56,stripe);
        wrap(path,14,-47,-43,stripe);
        wrap(path,14,-40,-19,tape);
      } else for (const [a,b,m] of [[.11,.18,paint],[.19,.21,kit.accent]]) {
        const p = path.getPoint(a).multiplyScalar(.001);
        const q = path.getPoint(b).multiplyScalar(.001);
        kit.rod(p.toArray(),q.toArray(),.0146,m);
      }
    } else {
      kit.box(.112 * side,0,0,.049,.038,.022,anodised ?? shell);
    }
    if (endurance) {
      // Guarded thumb roller just inboard of each grip.
      const x=side*(gt ? 111 : 99);
      kit.box(x*.001,0,0,.021,.036,.025,bezel);
      kit.rod([x*.001,-.012,-.012],[x*.001,.012,-.012],.007,anodised ?? alloy);
      for (let i=-2;i<=2;i++) kit.box(x*.001,i*.0045,-.019,.009,.0016,.002,bezel);
    }
    // Shift paddles sit forward of the thumb controls.
    kit.box(side * .071,0,.034,.088,.017,.008,metal);
    panel([[-12,-34],[-8,-41],[8,-41],[12,-34],[12,35],[7,41],[-7,41],[-12,35]],
      5,1.5,carbon,side*108,0,30).rotation.z = side*.12;
    if (!gt) {
      // Formula cars have three pairs of paddles. Either side can operate
      // the clutch below the shifters or the DRS triggers above them.
      for (const up of [-1,1]) {
        kit.box(side*.044,up*.032,.032,.012,.058,.008,alloy).rotation.z = -up*side*.44;
        const length = up>0 ? 49 : 64;
        const paddle = [[0,-7],[length-5,-7],[length,0],[length-5,7],[0,7]];
        panel(paddle.map(([x,y])=>[side*x,y]),4,1.2,bezel,side*53,up*55,31);
      }
    }
    // Recessed control islands separate the thumb buttons from the carbon.
    const island = gt ? [[59,25],[84,25],[100,9],[97,-16],[61,-25]]
      : [[57,42],[74,42],[91,20],[91,-26],[76,-34],[57,-18]];
    panel(island.map(([x,y])=>[x*side,y]),1,.55,shell,0,0,-14);
    const keys = gt ? [[72,16],[89,3],[69,-10]] : [[66,30],[79,12],[66,-5],[81,-21]];
    keys.forEach(([x,y], i) => {
      disc(side*x,y,-14.5,8.2,3.5,anodised ?? alloy);
      disc(side*x,y,-16,7.3,2.6,bezel);
      const cap = new T.CylinderGeometry(6,5.2,4,16).rotateX(Math.PI/2);
      part(cap,caps[(i + side + 1) % 4],side*x,y,-18);
      if (!i) legend(side>0 ? 'P' : 'R',side*x,y,-20.2,1.2);
      if (i===2) legend(side>0 ? 'L' : 'T',side*x,y,-20.2,1.2);
      if (i===3) legend(side>0 ? 'V' : 'S',side*x,y,-20.2,1.2);
      if (i===1) {
        mark(side*x,y,-20.2,6,1.4);
        if (side<0) mark(side*x,y,-20.2,1.4,6);
      }
    });
  }
  // A 4.3-inch diagonal, 2:1 active area for both formula classes.
  const cy = gt ? 9 : 12, width = gt ? 104 : 98;
  const w = width/2, h = width/4;
  panel([[-w-3,h],[-w,h+3],[w,h+3],[w+3,h],[w+3,-h],[w,-h-3],[-w,-h-3],[-w-3,-h]],
    5,1.5,bezel,0,cy,-19);
  for (const side of [-1,1]) {
    for (const y of [cy-h+1,cy+h-1]) {
      disc(side*(w+2),y,-20.6,1.5,.5,metal);
      disc(side*(w+2),y,-21,.75,.4,bezel);
    }
  }
  if (trim) {
    // Mill a coloured line into each horizontal lip of the LCD bezel.
    for (const sign of [-1,1]) kit.box(0,(cy+sign*(h+1.7))*.001,-.0206,.096,.0018,.0005,anodised);
  }
  const display = race ? new T.MeshBasicMaterial({color:0x09131e}) : screen(T,id);
  part(new T.PlaneGeometry(width, width/2).rotateY(Math.PI), display, 0,cy,-21);
  if (race) {
    // Preserve a unit mark in every layout, even with the optional legends hidden.
    if (minimal) {
      kit.box(.015,cy*.001,-.0213,.001,.037,.0003,shell);
    } else {
      for (const [x,len,color] of [[.31,.30,0x342217],[-.165,.62,0x102535]]) {
        const cell = new T.MeshBasicMaterial({color:contrast ? 0x010205 : color,toneMapped:false});
        part(new T.PlaneGeometry(width*len,width*.46).rotateY(Math.PI),cell,x*width,cy,-21.15);
      }
      legend('GEAR',.31*width,cy+.192*width,-21.6,.011*width);
      legend(gt ? 'GT' : 'SPD',.041*width,cy+.192*width,-21.6,.011*width);
      for (const [x,len,color] of [[.31,.24,signature],[-.15,.52,0x42d7ff]]) {
        const strip = new T.MeshBasicMaterial({color:contrast ? 0xffffff : color,toneMapped:false});
        kit.box(x*width*.001,(cy-.211*width)*.001,-.02135,len*width*.001,.0016,.0003,strip);
      }
    }
  }
  const leds = [0x3bff90,0x34404e,0x606575].map(color => new T.MeshBasicMaterial({color, toneMapped:false}));
  const row = gt ? 44 : 48;
  kit.box(0,row*.001,-.015,.103,.008,.005,bezel);
  for (let i = -7; i <= 7; i++) disc(i*6.6,row,-18,2.35,2,leds[!race && i < -5 ? 0 : i < 4 ? 1 : 2]);
  // F2/F3 share clutch and engine maps plus paired race start buttons.
  // The GT spoke instead carries separate traction and anti-lock selectors.
  if (!gt) {
    for (const side of [-1,1]) {
      disc(side*10,-35,-15,8,5,alloy);
      disc(side*10,-35,-19,6,5,caps[3]);
      mark(side*10,-35,-21.7,5,1.5);
    }
    legend('START',0,-51,-13.3,1.18);
  }
  const dials = gt ? [[-21,-49,'ABS'],[21,-49,'TC']] : [[-39,-35,'MAP'],[39,-35,'CLUTCH']];
  for (const [x,y,label] of dials) {
    const r = 13;
    disc(x,y,-14.5,r+1,4,alloy);
    disc(x,y,-17,r,3.5,anodised ?? caps[x < 0 ? 1 : 2]);
    // Scalloped knob body gives the light a real alternating edge.
    const knurl = Array.from({length:24},(_,i)=>{
      const a=i*Math.PI/12, radius=i%2 ? r-4.8 : r-2.6;
      return [radius*Math.sin(a),radius*Math.cos(a)];
    });
    panel(knurl,7,.55,rubber,x,y,-25);
    for (let i=0; i<12; i++) {
      const a = i*Math.PI/6;
      mark(x-(r+3.5)*Math.sin(a),y+(r+3.5)*Math.cos(a),-14,1.2,i%3 ? 2 : 4,a);
    }
    const angle = x < 0 ? -.52 : 1.05;
    kit.box(.001*x,.001*y,-.027,.005,.00145*r,.005,shell).rotation.z = angle;
    mark(x-r*.36*Math.sin(angle),y+r*.36*Math.cos(angle),-29.7,2.4,r*.62,angle);
    legend(label,x,y-r-9,-14,1.04);
  }
  const decals = new T.BufferGeometry();
  decals.setAttribute('position',new T.Float32BufferAttribute(ink,3));
  decals.computeVertexNormals();
  part(decals,new T.MeshBasicMaterial({color:0xcad5df}),0,0,0);
  if (!race) return;
  // Overlay the lit lenses in one draw, leaving the unlit bezels on the wheel.
  const lamps = [0x28ff78,0xff3426,0x429bff].map(color=>new T.MeshBasicMaterial({color}));
  const lens = new T.CircleGeometry(.00232,12).rotateY(Math.PI);
  const strip = new T.Group();
  const lights = Array.from({length:15},(_,i)=>{
    const lamp = new T.Mesh(lens,lamps[Math.floor(i/5)]);
    lamp.position.set((7-i)*.0066,row*.001,-.0192);
    strip.add(lamp);
    return strip.clone();
  });
  const dash = instruments(T,width,cy,contrast ? 0xffef57 : signature,minimal);
  // These small legends ride on the last digit in digit-local coordinates.
  // Keep the units on the same emissive pass so night lighting cannot hide them.
  const units = {};
  const slot=dash.slots[3];
  for (const label of ['KPH','MPH']) {
    ink.length=0;
    legend(label,0,.193*width,0,.0125*width);
    const glyph=new T.BufferGeometry();
    glyph.setAttribute('position',new T.Float32BufferAttribute(ink,3));
    glyph.computeVertexNormals();
    const scale=.001/slot.size;
    glyph.scale(scale,scale,scale);
    units[label]=new T.Mesh(glyph,new T.MeshBasicMaterial({color:0xf6faff}));
  }
  return {...dash,lights,units};
}
