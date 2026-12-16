// Use the game's actual tyre lettering, brake geometry, materials and hubs.
// Preserve the outside diameter and remap the bead to the class rim diameter.
function fit(data, radius, rim, stock) {
  const bead = stock*.68;
  for (let i=1; i<data.pos.length; i+=3) {
    const r = Math.hypot(data.pos[i],data.pos[i+1]);
    const k = r<=bead ? rim/bead : (rim+(r-bead)*(radius-rim)/(stock-bead))/r;
    data.pos[i]*=k;
    data.pos[i+1]*=k;
  }
}

// The turntable and shadow passes expect one combined mesh in car space.
export function attach(out, layer, x=0, y=0, z=0) {
  const offset=out.pos.length/3;
  for (let i=0;i<layer.pos.length;i+=3) {
    out.pos.push(layer.pos[i]+x,layer.pos[i+1]+y,layer.pos[i+2]+z);
  }
  for (const name of ['nrm','col','mat']) for (const value of layer[name]) out[name].push(value);
  for (const index of layer.idx) out.idx.push(offset+index);
}

export function runningGear(api,id,spec,parked,parts) {
  const gt=id==='GT', junior=id==='F3';
  const kit=api.wheelKit;
  const fitted=parts?._visual || {};
  const tint=gt ? {} : api.wheels.tints(api.livery);
  const brakes=fitted.brakes || {};
  const rim=gt ? [.52,.45,.31] : junior ? [.61,.63,.67] : [.28,.29,.33];
  const band=gt ? [.96,.78,.15] : junior ? [.96,.96,.92] : [.95,.19,.12];
  const tyre={shoulder:1,letters:2,bandArcs:2,sidewall:1,rimGuard:true,...fitted.tyres};
  const style={spokes:gt?6:junior?8:5,spokeSplit:!junior,gunNut:true,tape:true,...fitted.wheels};
  const axles=[];
  for (const front of [true,false]) {
    const [z,track,y,width]=front?spec.front:spec.rear;
    const {rotating,fixed}=kit.buildWheelLayers(width,tyre.band||band,
      tint.cal||brakes.cal||[.78,.19,.07],tint.rim||style.rim||brakes.rim||rim,false,
      tyre,{...brakes,rotorScale:(junior ? .92 : 1)*(brakes.rotorScale||1)},
      style,tint.ink,tint.surf,1);
    for (const layer of [rotating,fixed]) fit(layer,y,spec.rim*.0127,kit.AXLES.wheelY);
    for (const x of [-track,track]) {
      for (const layer of [rotating,fixed]) attach(parked,layer,x,y,z);
      axles.push({front,x,y,z,rotating,fixed});
    }
  }
  return axles;
}
