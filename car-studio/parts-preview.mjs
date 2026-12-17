// One still per edit, from the race meshes. A small depth buffer lets the
// editor coexist with the active game renderer without a second GPU context.
// The thumbnail deliberately omits the track, reflections and decal pass.
const identity=Float32Array.of(1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1);
export function renderParts(canvas,model,inside) {
  const ctx=canvas.getContext('2d');
  const {width:w,height:h}=canvas;
  const image=ctx.createImageData(w,h), pixels=image.data;
  const depth=new Float32Array(w*h);
  const {right,up,forward}=model.seat;
  const [ex,ey,ez]=inside ? [right,up,forward] : [4.95,2.7,4.4];
  const yaw=inside ? 0 : Math.atan2(-ex,-ez);
  const tilt=inside ? (model.id==='GT' ? .421 : .329) : .309;
  const c=Math.cos(yaw), s=Math.sin(yaw), u=Math.cos(tilt), v=Math.sin(tilt);
  const lens=inside ? h*1.22 : w*1.05;

  function draw({pos,nrm,col,idx},m=identity,material={}) {
    const projected=new Float32Array(pos.length);
    for(let i=0;i<pos.length;i+=3) {
      const x=pos[i], y=pos[i+1], z=pos[i+2];
      const dx=m[0]*x+m[4]*y+m[8]*z+m[12]-ex;
      const dy=m[1]*x+m[5]*y+m[9]*z+m[13]-ey;
      const dz=m[2]*x+m[6]*y+m[10]*z+m[14]-ez;
      const ahead=s*dx+c*dz;
      // Clamp straddling surfaces to the near plane. The footprint of each
      // visible control is well beyond it, only the tub crosses the camera.
      const d=u*ahead-v*dy, q=1/Math.max(.045,d);
      projected[i]=w*.5+lens*(c*dx-s*dz)*q;
      projected[i+1]=h*.5-lens*(u*dy+v*ahead)*q;
      projected[i+2]=d>0 ? q : 0;
    }
    for(let t=0;t<idx.length;t+=3) {
      const a=idx[t]*3,b=idx[t+1]*3,k=idx[t+2]*3;
      const az=projected[a+2],bz=projected[b+2],cz=projected[k+2];
      if (!az || !bz || !cz) continue;
      const ax=projected[a],ay=projected[a+1],bx=projected[b],by=projected[b+1],cx=projected[k],cy=projected[k+1];
      const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx))),x1=Math.min(w-1,Math.floor(Math.max(ax,bx,cx)));
      const y0=Math.max(0,Math.ceil(Math.min(ay,by,cy))),y1=Math.min(h-1,Math.floor(Math.max(ay,by,cy)));
      if (x1<x0 || y1<y0) continue;
      const dx=bx-ax,dy=by-ay,rx=cx-ax,ry=cy-ay;
      const determinant=dx*ry-dy*rx;
      if (Math.abs(determinant)<.001) continue;
      const brightness=material.emissive===1 ? 255 :
        255*(.78+.47*Math.max(0,nrm[a+1]*.78-nrm[a]*.37-nrm[a+2]*.50));
      const red=col[a]*brightness,green=col[a+1]*brightness,blue=col[a+2]*brightness;
      for(let y=y0;y<=y1;y++) {
        for(let x=x0;x<=x1;x++) {
          const p=((x-ax)*ry-(y-ay)*rx)/determinant;
          const q=((y-ay)*dx-(x-ax)*dy)/determinant;
          if(p<0 || q<0 || p+q>1) continue;
          const z=az+p*(bz-az)+q*(cz-az), i=y*w+x;
          if(z<=depth[i]) continue;
          depth[i]=z;
          pixels[i*4]=red;
          pixels[i*4+1]=green;
          pixels[i*4+2]=blue;
          pixels[i*4+3]=255;
        }
      }
    }
  }
  if (inside) {
    const gfx={draw,createMesh:data=>data,freeMesh(){}};
    // Example telemetry lights the display without advancing the simulation.
    model.draw(gfx,{speed:34,gear:3,rpm:12200},identity,identity,0,{},true,{});
  } else draw(model.build());
  ctx.putImageData(image,0,0);
}
