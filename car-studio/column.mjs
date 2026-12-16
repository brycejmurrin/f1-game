// Fixed half of the column in native chassis coordinates. Build in the
// inclined bearing plane, then let cabinTrim apply the car's axle fit.
export function column({T,root,mesh,rod,box,mat,rubber,metal,carbon},id,finish) {
  if (id!=='F2' && id!=='F3') return;
  const junior=id==='F3', start=root.children.length;
  const dark=mat(0x080c12,.12,.55), edge=mat(0x3c454e,.47,.36);
  const steel=mat(0x77828a,.68,.28);
  const marker=mat(finish?.tape ?? (junior ? 0x20c7d2 : 0xf3592b),.22,.36);

  // True through-bore. The stationary sleeve clears the rotating shaft
  // (20 mm radius, ending 103 mm behind the wheel face) even after fitting.
  function flange(points,bore,z,depth,finish,bevel) {
    const shape=new T.Shape(points.map(p=>new T.Vector2(...p)));
    const hole=new T.Path();
    hole.absarc(0,0,bore,0,2*Math.PI,true);
    shape.holes.push(hole);
    const part=mesh(new T.ExtrudeGeometry(shape,{
      depth,bevelThickness:bevel,bevelSize:bevel,bevelSegments:1,curveSegments:16
    }),finish);
    part.position.z=z;
  }
  function sleeve(radius,bore,z,depth,finish) {
    const circle=Array.from({length:32},(_,i)=>{
      const a=i*Math.PI/16;
      return [radius*Math.cos(a),radius*Math.sin(a)];
    });
    flange(circle,bore,z,depth,finish,.0006);
  }
  function fastener(x,y,z,r) {
    rod([x,y,z],[x,y,z-.002],r,steel);
    const head=mesh(new T.CylinderGeometry(r*.72,r*.72,.003,6),metal);
    head.rotation.x=Math.PI/2;
    head.position.set(x,y,z-.003);
    rod([x,y,z-.004],[x,y,z-.005],r*.32,dark);
  }

  // The outer moulding seats in the bulkhead. A stepped lip leaves the
  // bearing carrier recessed behind the glare shield and its return edge.
  const half=junior ? .137 : .146;
  const crown=junior ? .077 : .084;
  const side=[[.044,crown],[half-.029,.061],[half,.033],
    [half,-.041],[.087,-.083],[.054,-.104]];
  const outline=side.concat(side.map(([x,y])=>[-x,y]).reverse());
  flange(outline,.061,.003,.112,carbon,.002);
  flange(outline.map(([x,y])=>[x*.97,y*.96]),.061,0,.004,dark,.001);
  sleeve(.063,.055,-.003,.009,edge);
  sleeve(.055,.053,.005,.033,rubber);
  sleeve(.056,.027,.038,.011,steel);
  sleeve(.036,.024,.026,.014,dark);
  sleeve(.032,.024,.017,.01,steel);
  sleeve(.029,.025,-.026,.044,edge);
  rod([0,0,.012],[0,0,.102],.017,edge);
  for (let i=0;i<6;i++) {
    const a=i*Math.PI/3;
    fastener(.045*Math.cos(a),.045*Math.sin(a),.037,.0045);
  }

  // Reinforcement follows the upper mould line. The indexing mark over
  // the centreline stays fixed when the wheel rotates beneath it.
  for (const s of [-1,1]) {
    const rail=side.slice(0,3).map(([x,y])=>[s*x,y,-.001]);
    rod(rail[0],rail[1],.0035,edge);
    rod(rail[1],rail[2],.0035,edge);
    fastener(s*(half-.016),.029,0,.006);
    fastener(s*(half-.016),-.031,0,.006);
    const x=s*(half-.045);
    box(x,-.004,-.002,.042,.008,.005,edge).rotation.z=s*.55;
  }
  box(0,crown,-.001,.09,.007,.007,edge);
  box(0,crown,-.002,.012,.008,.008,marker);

  const assembly=new T.Group();
  assembly.add(...root.children.slice(start));
  assembly.rotation.x=.28;
  assembly.position.set(0,.646,.378);
  root.add(assembly);
}
