// Static garage telemetry. The plane faces the driver (-Z), with +X on their left.
function screen(T, id) {
  const material = new T.MeshBasicMaterial({color: 0x112432, toneMapped: false});
  if (typeof document === 'undefined') return material;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return material;
  const tint = {F2: '#ff7541', F3: '#35faff', GT: '#dcff46'}[id];
  ctx.fillStyle = '#071019';
  ctx.fillRect(0, 0, 512, 256);
  ctx.textAlign = 'center';
  function label(text, x, y, size, color = '#fbffff') {
    ctx.fillStyle = color;
    ctx.font = 'bold ' + size + 'px sans-serif';
    ctx.fillText(text, x, y);
  }
  ctx.fillStyle = '#233649';
  ctx.fillRect(170, 0, 172, 256);
  ctx.fillStyle = tint;
  ctx.fillRect(170, 0, 172, 10);
  label('N', 256, 200, 202, tint);
  label('0', 85, 117, 108);
  label('km/h', 85, 167, 38, tint);
  label(id, 427, 103, 70);
  label('PIT', 427, 169, 48, tint);
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = i < 2 ? tint : '#405766';
    ctx.fillRect(i * 32 + 4, 224, 24, 22);
  }
  material.map = new T.CanvasTexture(canvas);
  material.map.colorSpace = T.SRGBColorSpace;
  material.color.set(0xffffff);
  return material;
}

export function steering(kit, id) {
  const {T, mesh, paint, carbon, rubber, metal, mat} = kit;
  const gt = id === 'GT', junior = id === 'F3';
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
  }
  const outline = gt
    ? [[-105,30],[-65,30],[-55,48],[55,48],[65,30],[105,30],[105,-19],[55,-34],[32,-91],[-32,-91],[-55,-34],[-105,-19]]
    : [[-93,23],[-71,50],[71,50],[93,23],[93,-28],[53,-58],[-53,-58],[-93,-28]];
  const shape = new T.Shape(outline.map(([x,y]) => new T.Vector2(x,y)));
  part(new T.ExtrudeGeometry(shape, {depth: 19, bevelSize: 3, bevelThickness: 3, bevelSegments: 3}), carbon, 0, 0, -10);
  disc(0,0,28,32,33,metal);
  disc(0,0,73,20,60,carbon);
  if (gt) {
    rim([[0,117],[91,95],[138,25],[125,-48],[68,-97],[0,-99],[-68,-97],[-125,-48],[-138,25],[-91,95]], 15, rubber, true);
    kit.rod([-.009,.117,0],[.009,.117,0],.016,kit.accent);
  }
  for (const side of [-1, 1]) {
    if (!gt) {
      const grip = junior
        ? [[66,36],[107,47],[116,5],[110,-44],[54,-51]]
        : [[58,40],[106,53],[121,30],[120,-24],[112,-55],[56,-49]];
      rim(grip.map(([x,y]) => [x * side,y]), 14, rubber);
      kit.box(side * .081, junior ? .042 : .048, 0, .009, .027, .023, paint).rotation.z = side * .25;
    } else {
      kit.box(.112 * side,0,0,.049,.038,.022,shell);
    }
    // Shift paddles sit forward of the thumb controls.
    kit.box(side * .071,0,.034,.088,.017,.008,metal);
    kit.box(side * .108,0,.032,.026,.083,.009,carbon).rotation.z = side * .12;
    const keys = gt ? [[75,16],[85,-5],[65,-13]] : [[66,30],[79,12],[66,-5],[81,-21]];
    keys.forEach(([x,y], i) => {
      disc(side*x,y,-15,8,5,shell);
      disc(side*x,y,-19,5.8,5,caps[(i + side + 1) % 4]);
    });
  }
  const cy = gt ? 9 : 12, width = junior ? 88 : 104;
  kit.box(0,cy*.001,-.016,(width+8)*.001,(width/2+8)*.001,.009,shell);
  part(new T.PlaneGeometry(width, width/2).rotateY(Math.PI), screen(T,id), 0,cy,-21);
  const leds = [0x3bff90,0x34404e,0x606575].map(color => new T.MeshBasicMaterial({color, toneMapped:false}));
  for (let i = -6; i <= 6; i++) disc(i*7,gt ? 42 : 46,-15,2.4,5,leds[i < -4 ? 0 : i < 4 ? 1 : 2]);
  const dials = gt ? [[0,-57]] : junior ? [[-22,-34],[22,-34]] : [[-37,-34],[0,-37],[37,-34]];
  for (const [x,y] of dials) {
    const r = gt ? 19 : 13;
    disc(x,y,-15,r,6,x === 0 ? paint : caps[x < 0 ? 1 : 2]);
    disc(x,y,-21,r-3,9,rubber);
    kit.box(.001*x,.001*y,-.027,.004,.0015*r,.005,metal).rotation.z = x < 0 ? -.5 : .36;
  }
}
