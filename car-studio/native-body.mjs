// Select existing F1 body profiles when the paint has no custom silhouette.
// The exterior, cockpit and decal anchors must all see the same profile.
function profile(id,api) {
  const selected=api.livery?.bodyStyle;
  if (selected && api.wheelKit.BODY_STYLES[selected]) return selected;
  return id==='F2' ? 'vantrel' : 'lowline';
}

// Build the same chassis as the garage, including the closed wing elements.
// The class fit runs on F1 coordinates before the driver and moving wheels join.
export function nativeBody(id, api, parts, cockpit=false) {
  const {wheelKit:car,team,num}=api;
  const livery={...(api.livery ?? team?.livery),bodyStyle:profile(id,api)};
  // The garage has already resolved these onto the fitted parts. Replaying
  // them inside Car3D would overwrite the subsequent F2/F3 adjustments.
  for(const key of Object.keys(car.PART_STYLE_FIELDS)) delete livery[key];
  const primary=livery.c1 ?? team?.color ?? (id==='F3' ? [.078,.808,.839] : [1,.282,.153]);
  const secondary=livery.c2 ?? team?.color2 ?? (id==='F3' ? [.863,1,.275] : [.965,.965,.929]);
  const {pos,nrm,idx,mat,col}=car.buildComplete(primary,secondary,{
    teamId:team?.id ?? "custom", num:num ?? team?.drivers?.[0]?.num ?? (id==="F3" ? 3 : 2), livery, parts,
    noWheels:true, noDriver:true, cockpit, halo:cockpit, ...car.garageDetail()
  });
  return {pos,nrm,idx,mat,col};
}

// Map both axle centres exactly. Use the same transform for the decal pass
// so numbers and livery art still follow the game's native surface anchors.
export function fitChassis(id,spec,api,parts) {
  const {frontZ,rearZ,wheelY}=api.wheelKit.AXLES;
  const length=(spec.front[0]-spec.rear[0])/(frontZ-rearZ);
  const offset=spec.rear[0]-rearZ*length;
  const width=id==='F3' ? .965 : 1;
  const height=spec.front[2]/wheelY;
  const matrix=Float32Array.of(width,0,0,0, 0,height,0,0, 0,0,length,0, 0,0,offset,1);
  const world=new Float32Array(16);
  function transform(base) {
    api.mul(world,base,matrix);
    return world;
  }
  function point(y,z) { return [0,y*height,z*length+offset]; }
  function shell(cockpit) {
    const data=nativeBody(id,api,parts,cockpit);
    const {pos,nrm}=data;
    for (let i=0;i<pos.length;i+=3) {
      pos[i]*=width;
      pos[i+1]*=height;
      pos[i+2]=pos[i+2]*length+offset;
      const x=nrm[i]/width, y=nrm[i+1]/height, z=nrm[i+2]/length;
      const d=Math.hypot(x,y,z)||1;
      nrm[i]=x/d; nrm[i+1]=y/d; nrm[i+2]=z/d;
    }
    return data;
  }
  return {shell,point,transform,decals:{classBody:profile(id,api),parts,val:api.wheelKit.aeroLevelOf(parts)}};
}
