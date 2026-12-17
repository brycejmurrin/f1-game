// Use the game's actual tyre lettering, brake geometry, materials and hubs.
// Preserve the outside diameter and remap the bead to the class rim diameter.
function fit({pos,nrm}, radius, rim, stock, sipes) {
  // The native wheel's bead is .68 R. Raised wet-tread blocks extend
  // another .004 R, so use their tips as the rolling surface when fitted.
  const bead = stock*.68;
  const hubScale = rim/bead;
  const tyreScale = (radius-rim)/(stock*(sipes ? 1.004 : 1)-bead);
  for (let i=0; i<pos.length; i+=3) {
    const y=pos[i+1], z=pos[i+2], r=Math.hypot(y,z);
    const inside = r<=bead+1e-8;
    const scale = inside ? hubScale : (rim+(r-bead)*tyreScale)/r;
    pos[i+1]=y*scale;
    pos[i+2]=z*scale;

    // Inverse transpose in axle, radial and tangential directions, scaled
    // by the tangent factor before normalizing. Keep the native hard edges.
    const nx=nrm[i]*scale, ny=nrm[i+1], nz=nrm[i+2];
    const shift=inside ? 0 : (scale/tyreScale-1)*(ny*y+nz*z)/(r*r);
    const fy=ny+y*shift, fz=nz+z*shift;
    const length=Math.hypot(nx,fy,fz) || 1;
    nrm[i]=nx/length;
    nrm[i+1]=fy/length;
    nrm[i+2]=fz/length;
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

// Vertex colours for the existing alloy and rubber materials. Standard
// (or an unknown stored preset) falls through to the fitted wheel recipe.
const rimColours = new Map([
  ['silver', [.86,.89,.94]],
  ['gold', [.94,.61,.19]],
  ['black', [.085,.095,.12]]
]);
const bandColours = new Map([
  ['red', [1,.055,.085]],
  ['yellow', [1,.87,.025]],
  ['white', [1,1,1]]
]);

// Keep the native tyre scuff, groove depth and front flat spot. Dust settles
// most heavily on the inner barrel, leaving the lettering and tyre band clean.
function brakeDust({pos,col},rim,front) {
  for (let i=0;i<pos.length;i+=3) {
    const r=Math.hypot(pos[i+1],pos[i+2])/rim;
    if (r>1) continue;
    const dust=(front ? .47 : .32)*(1-.65*r*r);
    col[i]+=(.105-col[i])*dust;
    col[i+1]+=(.084-col[i+1])*dust;
    col[i+2]+=(.073-col[i+2])*dust;
  }
}

export function runningGear(api,id,spec,parked,parts) {
  const gt=id==='GT', junior=id==='F3';
  const kit=api.wheelKit;
  const fitted=parts?._visual || {};
  const tint=api.wheels.tints(api.livery);
  const brakes=fitted.brakes || {};
  const rim=gt ? [.52,.45,.31] : junior ? [.61,.63,.67] : [.28,.29,.33];
  const band=gt ? [.96,.78,.15] : junior ? [.96,.96,.92] : [.95,.19,.12];
  // A single compound band like the F1 defaults. Split lettering, guards
  // and sidewall rings belong to the selected tyre or livery.
  const tyre={bandWidth:.065,...fitted.tyres};
  const style={spokeSplit:!junior,gunNut:true,tape:true,...fitted.wheels};
  // A zero spoke count delegates the open face to the tyre or class.
  if (!style.spokes && !tyre.spokes && !style.cover && !tyre.cover) style.spokes=gt?6:junior?8:5;
  const rimColour=rimColours.get(api.profile?.rim) || tint.rim || style.rim || brakes.rim || rim;
  const bandColour=bandColours.get(api.profile?.band) || tyre.band || band;
  const axles=[];
  for (const front of [true,false]) {
    const [z,track,y,width]=front?spec.front:spec.rear;
    const bead=spec.rim*.0127;
    const hardware=gt ? brakes : {
      rotor:junior?1:2, discFace:junior?1:2, caliper:junior?1:2,
      caliperPos:front ? 4.6 : 1.7, ...brakes,
      rotorScale:(junior ? .97 : 1.27)*(front?1:.91)*(brakes.rotorScale||1)
    };
    function build(wear) {
      const layers=kit.buildWheelLayers(width,bandColour,
        tint.cal||brakes.cal||[.78,.19,.07],rimColour,false,
        tyre,hardware,style,tint.ink,tint.surf,api.rival ? 0 : 1,wear);
      fit(layers.rotating,y,bead,kit.AXLES.wheelY,tyre.sipes);
      if (wear&1) brakeDust(layers.rotating,bead,front);
      return layers;
    }
    const {rotating,fixed}=build(0);
    fit(fixed,y,bead,kit.AXLES.wheelY,tyre.sipes);
    // At most four front and two rear variants, shared across both sides.
    // Use the same quality gate and thresholds as CarWheels' player path.
    const variants=[rotating];
    function tread(c) {
      if (api.rival || (typeof GfxQuality!=='undefined' && !GfxQuality.feature('tyreWearVisual'))) return rotating;
      const worn=((front?c.tyreWearF:c.tyreWearR) ?? c.tyreWear)>=.5;
      const wear=Number(worn)+(front && c.flatSpot>=.18 ? 2 : 0);
      return variants[wear] ??= build(wear).rotating;
    }
    for (const x of [-track,track]) {
      if (parked) for (const layer of [rotating,fixed]) attach(parked,layer,x,y,z);
      axles.push({front,x,y,z,rotating,fixed,tread});
    }
  }
  return axles;
}
