import * as T from '../vendor/three-0.187.0/three.webgpu.min.js';

// The driver is visible only from outside the car. All dimensions are in metres.
export function driver(id, color, fit) {
  const gt = id === 'GT';
  const body = new T.Group(), head = new T.Group();
  const x = gt ? .355 : 0;
  head.position.set(...(gt ? [x,1.026,-.304] : fit.point(.715,-.075)));
  const finish = (color, metalness, roughness) => new T.MeshStandardMaterial({color,metalness,roughness});
  const paint = finish(color,.22,.2), white = finish(0xf9faf5,.14,.34);
  const fabric = finish(0x303441,0,.81), black = finish(0x0c101a,.06,.55);
  function add(parent, geometry, material, px=0, py=0, pz=0) {
    const m = new T.Mesh(geometry,material);
    m.position.set(px,py,pz);
    parent.add(m);
    return m;
  }
  const sphere = new T.SphereGeometry(1,20,14);
  function oval(parent, material, center, w,h,d) {
    const m = add(parent,sphere,material,...center);
    m.scale.set(w,h,d);
    return m;
  }

  const [,shoulderY,shoulderZ] = gt ? [x,.818,-.286] : fit.point(.556,-.08);
  oval(body,fabric,[x,shoulderY-.165,shoulderZ+.045],.169,.246,.116).rotation.x = gt ? -.22 : -.43;
  oval(body,black,[x,shoulderY+.072,shoulderZ],.083,.088,.082);
  const hands = new T.Group();
  const column = new T.Vector3(...(gt ? [x,.795,.325] : fit.point(.68,.26)));
  const tilt = new T.Euler(.30,0,0);
  const grip = gt ? .137 : id==='F3' ? .115 : .12;
  const up = new T.Vector3(0,1,0);
  function segment(start,end,r0,r1,material) {
    const mesh = add(body,new T.CylinderGeometry(r1,r0,1,16),material);
    const direction = end.clone().sub(start);
    mesh.scale.y = direction.length();
    mesh.position.copy(start).addScaledVector(direction,.5);
    mesh.quaternion.setFromUnitVectors(up,direction.normalize());
  }
  for (const s of [-1,1]) {
    const shoulder = new T.Vector3(x+s*.14,shoulderY,shoulderZ);
    const elbow = new T.Vector3(x+s*(gt ? .19 : .154),gt ? .64 : .49,gt ? .008 : .012);
    oval(body,fabric,shoulder.toArray(),.062,.071,.071);
    segment(shoulder,elbow,.061,.047,fabric);
    oval(body,fabric,elbow.toArray(),.047,.047,.047);
    const strap = add(body,new T.BoxGeometry(.046,.255,.018),paint,x+s*.087,shoulderY-.06,shoulderZ+.12);
    strap.rotation.x = -.34;

    // Wrap the fingers around each rim and place the thumb on the inner edge.
    oval(hands,black,[s*(grip+.012),0,-.012],.035,.05,.03);
    oval(hands,white,[s*(grip+.015),0,-.036],.026,.041,.009);
    oval(hands,paint,[s*(grip+.015),0,-.044],.009,.026,.003);
    oval(hands,black,[s*(grip-.016),.019,-.024],.025,.014,.014).rotation.z = s*.34;
    for (let i=0;i<4;i++) oval(hands,black,[s*grip,.03-.02*i,.016],.026,.0095,.013);

    const wrist = new T.Vector3(s*(grip+.013),-.012,-.049);
    oval(hands,paint,wrist.toArray(),.038,.041,.035);
    wrist.applyEuler(tilt).add(column);
    segment(elbow,wrist,.047,.034,fabric);
    const cuff=t=>elbow.clone().lerp(wrist,t);
    segment(cuff(.63),cuff(.96),.041,.036,black);
    segment(cuff(.65),cuff(.70),.0415,.041,paint);
    for (const t of [.74,.78]) segment(cuff(t),cuff(t+.012),.0408,.0406,white);
    for (let i=0;i<3;i++) {
      const pad=add(hands,new T.BoxGeometry(.026,.002,.002),fabric,
        s*(grip+.015),.024-i*.009,-.044);
      pad.rotation.z=-s*.19;
    }
  }
  return {body,head,hands};
}
