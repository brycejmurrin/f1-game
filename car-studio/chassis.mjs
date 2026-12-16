// Inboard pickups on the tub, outboard joints on the upright. X spans
// the car, with the front of the airfoil facing +Z on both sides.
export function chassis(kit, spec, junior) {
  const { T, mesh, box, rod, mat, carbon, metal, rubber, accent } = kit;
  const { suspension = {}, brakes = {}, cockpit = {} } = kit.parts?._visual || {};
  const arm = (suspension.arm ?? 1) * (junior ? .011 : .013);
  const spread = (suspension.wishbone ?? 1) * (junior ? .22 : .25);
  const recessed = mat(0x07090d,0,.82);
  const alloy = mat(0x565861,.64,.31);
  function link(a,b,r) {
    // Fair the wishbones along the airflow, leaving round bearing ends.
    const u = new T.Vector3(...b).sub(new T.Vector3(...a));
    const deep = new T.Vector3(0,1,0).cross(u).normalize();
    if (deep.z<0) deep.negate();
    const high = u.clone().cross(deep).normalize();
    const pos = [], idx = [];
    const section = [[-1.9,0],[-1,.45],[.6,.66],[1.35,.39],[1.58,0],[1.35,-.39],[.6,-.66],[-1,-.45]];
    const n = section.length;
    for (const p of [a,b]) for (const [d,h] of section) {
      const v = new T.Vector3(...p).addScaledVector(deep,d*r).addScaledVector(high,h*r);
      pos.push(v.x,v.y,v.z);
    }
    for (let i=0;i<n;i++) {
      const j=(i+1)%n;
      idx.push(i,i+n,j,j,i+n,j+n);
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    g.setIndex(idx);
    g.computeVertexNormals();
    mesh(g,carbon);
  }
  for (const s of [-1,1]) {
    for (const front of [true,false]) {
      const [z,track,y,width] = front ? spec.front : spec.rear;
      const inner=track-width/2;
      const x=s*(inner-.025);
      const lo=[x,y-.119,z], hi=[x,y+.109+(suspension.upright||0)*.028,z];
      rod(lo,hi,.027,alloy);
      rod([x,y,z],[s*(inner+.05),y,z],.09,carbon);
      for (const joint of [lo,hi]) {
        const upper=joint===hi;
        rod([x-s*.021,joint[1],z],[x+s*.021,joint[1],z],.025,metal);
        for (const dir of [-1,1]) {
          const dz=dir*spread*(upper ? .91:1);
          const dive=front&&upper ? (suspension.antiDive||0)*dz*.12 : 0;
          const py=front ? (upper ? .397:.295)-dz*.091-dive : upper ? .432:.238;
          link([s*.063,py,z+dz],joint,arm);
        }
      }
      const pull=suspension.pull && suspension.pullAt!==(front?2:1);
      const mount=[s*.102,pull ? .252:front ? .475:.49,z-.158];
      rod(mount,pull?hi:lo,arm*.81,alloy);
      if (suspension.rocker) {
        rod(mount,[s*.175,mount[1]-.02,z-.158],.024,metal);
        rod([s*.147,mount[1]-.02,z-.158],[s*.139,mount[1]-.072,z-.256],.018,carbon);
      }
      link([s*.072,y-.018,z-.102],[x,y,z-.075],arm*.72*(suspension.toe||1));
      if (!front) {
        rod([0,y,z],[x,y,z],.021,alloy);
        for (let i=0;i<3;i++) rod([x-s*(.052+i*.013),y,z],[x-s*(.059+i*.013),y,z],.037,rubber);
      }
      // Staggered cutouts and a painted intake lip on each brake scoop.
      const h=.078*(brakes.duct??1);
      const cx=x-s*.037;
      box(cx,y,z+.094,.083,h+.02,.124,carbon);
      box(cx,y,z+.158,.072,h,.008,recessed);
      box(cx,y+h/2+.004,z+.154,.083,.006,.021,accent);
      const slats=brakes.scoop??1;
      for (let i=1;i<=slats;i++) box(cx,y+h*(i/(slats+1)-.5),z+.163,.073,.005,.018,alloy);
    }
    // Optional aerodynamic strips and camera modules, clear of the sight line.
    if (cockpit.haloWing) rod([s*.207,1.006,.455],[s*.28,1.014,.308],.01,carbon);
    if (cockpit.camPods) {
      box(s*.29,.722,.106,.042,.044,.076,carbon);
      rod([s*.29,.722,.14],[s*.29,.722,.15],.013,metal);
    }
  }
}
