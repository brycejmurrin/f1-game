// Select existing F1 body profiles when the paint has no custom silhouette.
// The exterior, cockpit and decal anchors must all see the same profile.
function profile(id,api) {
  const selected=api.livery?.bodyStyle;
  if (selected && api.wheelKit.BODY_STYLES[selected]) return selected;
  return id==='F2' ? 'vantrel' : 'lowline';
}

// Keep the garage's resolved livery immutable. Native zones follow the fitted
// nose and sidepods, including Car3D's own near-camera stripe and glare rules.
function classPaint(id,api,parts) {
  const {team}=api;
  const livery={...(api.livery ?? team?.livery),bodyStyle:profile(id,api)};
  // The native horizontal outlets already occupy the flank. Give those
  // covers a spine slot, reserving the paired gill banks for raised exits.
  // An explicit livery choice (including "none") always wins.
  const outlet=parts?._visual?.engine?.outlet;
  livery.coverVents ??= !outlet ? 'none' : outlet===3 && id==='F2' ? 'gills' : 'spine';
  // The garage has already resolved these onto the fitted parts. Replaying
  // them inside Car3D would overwrite the subsequent F2/F3 adjustments.
  for(const key of Object.keys(api.wheelKit.PART_STYLE_FIELDS)) delete livery[key];
  const primary=livery.c1 ?? team?.color ?? (id==='F3' ? [.078,.808,.839] : [1,.282,.153]);
  const secondary=livery.c2 ?? team?.color2 ?? (id==='F3' ? [.863,1,.275] : [.965,.965,.929]);
  return {primary,secondary,livery};
}

// Build the same chassis as the garage, including the closed wing elements.
// The class fit runs on F1 coordinates before the driver and moving wheels join.
export function nativeBody(id, api, parts, cockpit=false, paint=classPaint(id,api,parts)) {
  const {wheelKit:car,team,num}=api;
  const {primary,secondary,livery}=paint;
  const {pos,nrm,idx,mat,col}=car.buildComplete(primary,secondary,{
    teamId:team?.id ?? "custom", num:num ?? team?.drivers?.[0]?.num ?? (id==="F3" ? 3 : 2), livery, parts,
    noWheels:true, noDriver:true, cockpit, feederCockpit:true, halo:cockpit,
    ...(api.rival ? {field:true} : car.garageDetail())
  });
  return {pos,nrm,idx,mat,col};
}

// Use one body transform for paint, cabin and silhouette. Changing wheel
// radius moves the uprights, never the driver's eye or the entire floor.
export function fitChassis(id,spec,api,parts) {
  const paint=classPaint(id,api,parts);
  const {frontZ,rearZ,wheelY}=api.wheelKit.AXLES;
  const length=(spec.front[0]-spec.rear[0])/(frontZ-rearZ);
  const offset=spec.rear[0]-rearZ*length;
  const width=id==='F3' ? .965 : 1;
  const height=id==='F3' ? 1 : 1.03;
  const frontDrop=spec.front[2]-wheelY*height;
  const rearDrop=spec.rear[2]-wheelY*height;
  // The snorkel carries the game's T-cam light at 1.170 m. Only compress
  // the tower above its inlet base, away from the halo, fin and paint zones.
  const tower=((id==='F3' ? 1.057 : 1.097)-.9*height)/(1.17-.9);
  function uprightShift(x,y,z) {
    if (y<.14 || y>.6 || Math.abs(x)<.27) return 0;
    const f=Math.abs(z-frontZ)<.31;
    if (!f && Math.abs(z-rearZ)>=.31) return 0;
    // Pivot the wishbones at the tub and translate the rigid end castings
    // (x=.69 front, .67 rear) and their brake ducts together.
    return Math.min(1,(Math.abs(x)-.27)/.27)*(f ? frontDrop : rearDrop);
  }
  function hubPoint(x,y,z) {
    return [x*width,y*height+uprightShift(x,y,z),z*length+offset];
  }
  const matrix=Float32Array.of(width,0,0,0, 0,height,0,0, 0,0,length,0, 0,0,offset,1);
  const world=new Float32Array(16);
  function transform(base) {
    api.mul(world,base,matrix);
    return world;
  }
  function point(y,z) { return [0,y*height,z*length+offset]; }
  function shell(cockpit) {
    const data=nativeBody(id,api,parts,cockpit,paint);
    const {pos,nrm}=data;
    // Some factory ride/plank combinations put the skid blocks below zero.
    // Fit that last 45 mm independently so the tyres remain the contact patch.
    let lowest=.001;
    for (let i=1;i<pos.length;i+=3) lowest=Math.min(lowest,pos[i]);
    const skid=height*.044/(.045-lowest);
    const snork=parts?._visual?.engine?.snork ?? (parts?.engine===2);
    for (let i=0;i<pos.length;i+=3) {
      const px=pos[i], py=pos[i+1], pz=pos[i+2];
      const high=snork && py>.9 && Math.abs(px)<.17 && pz>=-.69 && pz<-.07;
      const scale=high ? tower : py<.045 ? skid : height;
      pos[i]=px*width;
      pos[i+1]=high ? .9*height+(py-.9)*tower :
        py<.045 ? .045*height+(py-.045)*skid : py*height+uprightShift(px,py,pz);
      pos[i+2]=pz*length+offset;
      const x=nrm[i]/width, y=nrm[i+1]/scale, z=nrm[i+2]/length;
      const d=Math.hypot(x,y,z)||1;
      nrm[i]=x/d; nrm[i+1]=y/d; nrm[i+2]=z/d;
    }
    return data;
  }
  const decals={classBody:paint.livery.bodyStyle,parts,val:api.wheelKit.aeroLevelOf(parts)};
  decals.classLivery=paint.livery;
  return {shell,point,hubPoint,transform,decals};
}
