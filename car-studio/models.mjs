import * as T from '../vendor/three-0.187.0/three.webgpu.min.js';
import {chassis} from './chassis.mjs';
import {formula} from './formula.mjs';
import {cabin} from './cabin.mjs';
import {column as steeringColumn} from './column.mjs';
import {gt} from './gt.mjs';
import {steering,trimPalette} from './steering.mjs';

export const cars = {
  F2: {name:'Vector 02',type:'Formula 2',paint:0xff4827,accent:0xf6f6ed,
    front:[1.53,.80,.36,.305],rear:[-1.605,.76,.36,.38],rim:18},
  F3: {name:'Flux 03',type:'Formula 3',paint:0x14ced6,accent:0xdcff46,
    front:[1.46,.795,.32,.250],rear:[-1.54,.76,.32,.290],rim:16},
  GT: {name:'Nova GT',type:'Grand touring',paint:0x938bff,accent:0xdcff46,
    front:[1.37,.836,.345,.31],rear:[-1.37,.836,.345,.31],rim:18}
};

function geometryKit(root) {
  function mesh(geometry,material) {
    const m=new T.Mesh(geometry,material);
    root.add(m);
    return m;
  }
  function box(x,y,z,w,h,d,material) {
    const m=mesh(new T.BoxGeometry(w,h,d),material);
    m.position.set(x,y,z);
    return m;
  }
  function rod(a,b,r,material) {
    const dir=new T.Vector3(...b).sub(new T.Vector3(...a));
    const m=mesh(new T.CylinderGeometry(r,r,dir.length(),12),material);
    m.position.set(...a).addScaledVector(dir,.5);
    m.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),dir.normalize());
    return m;
  }
  return {mesh,box,rod};
}

function kit(root,spec) {
  const mat = (color,metalness=.25,roughness=.4) => new T.MeshStandardMaterial({color,metalness,roughness});
  const glass=mat(0x213447,.2,.14);
  Object.assign(glass,{transparent:true,opacity:.36,depthWrite:false,side:T.DoubleSide});
  return {T,root,...geometryKit(root),mat,glass,paint:mat(spec.paint,.32,.23),
    accent:mat(spec.accent,.15,.29),rubber:mat(0x19191d,0,.76),
    carbon:mat(0x222631,.23,.44),metal:mat(0xabb4c0,.63,.28)};
}

function wheels({root,mat,rubber,metal,carbon,accent},spec,id) {
  const rim=spec.rim*.0127;
  const hub=mat(0xc34825,.45), alloy=mat(0x444750,.56,.29);
  for (const axle of ['front','rear']) {
    const [z,x,r,w]=spec[axle];
    const contour=[[rim,-w/2],[r-.04,-w/2],[r-.015,-w/2+.008],[r-.003,-w/2+.023],
      [r,-w/2+.045],[r,w/2-.045],[r-.003,w/2-.023],[r-.015,w/2-.008],[r-.04,w/2],[rim,w/2]];
    for(const side of [-1,1]) {
      const wheel=new T.Group();
      wheel.userData.axle=axle;
      wheel.position.set(side*x,r,z);
      root.add(wheel);
      const {mesh,box}=geometryKit(wheel);
      const tire=mesh(new T.LatheGeometry(contour.map(p=>new T.Vector2(...p)),64),rubber);
      tire.rotation.z=Math.PI/2;
      const face=w/2;
      function disk(rad,depth,offset,m) {
        const d=mesh(new T.CylinderGeometry(rad,rad,depth,56),m);
        d.rotation.z=Math.PI/2;
        d.position.set(side*(face-offset),0,0);
      }
      disk(rim,w-.04,w/2+.018,carbon);
      disk(rim*.75,.014,.031,alloy);
      for(const [radius,tube,m] of [[rim,.007,metal],[r-.038,.0035,accent],[rim+.025,.002,alloy]]) {
        const ring=mesh(new T.TorusGeometry(radius,tube,8,64),m);
        ring.rotation.y=Math.PI/2;
        ring.position.set(side*face,0,0);
      }
      const count=id==='GT'?12:10;
      for(let i=0;i<count;i++) {
        const a=i*2*Math.PI/count;
        box(side*(face-.014),Math.cos(a)*rim*.58,Math.sin(a)*rim*.58,
          .024,rim*.85,.021,id==='F3'?metal:alloy).rotation.x=a+.12;
      }
      disk(.059,.027,.008,carbon);
      disk(.031,.024,-.009,hub);
    }
  }
}

export function cabinTrim(id,transform,profile) {
  const root=new T.Group();
  const k=kit(root,cars[id]);
  const finish=trimPalette(profile);
  cabin(k,id,finish);
  if (id!=='GT') steeringColumn(k,id,finish);
  if(transform) root.applyMatrix4(new T.Matrix4().fromArray(transform(new T.Matrix4().elements)));
  return root;
}

export function build(id,{race=false,rival=false,parts,num,column,paint,accent,profile,livery}={}) {
  const spec=cars[id], root=new T.Group(), k=kit(root,spec);
  if(id==='GT') {
    // The race and garage use the selected team. Standalone study keeps its palette.
    if(paint) k.paint.color.setRGB(...paint,T.SRGBColorSpace);
    if(accent) k.accent.color.setRGB(...accent,T.SRGBColorSpace);
    gt(k,profile,livery);
  }
  else if (!race) {
    k.parts=parts;
    k.num=num;
    formula(k,id==='F3');
    chassis(k,spec,id==='F3');
  }
  if (rival) {
    // A fixed suit and yoke occupy the cockpit at field distances. The helmet
    // is fitted separately per driver, so teammates can share this mesh.
    const [x,y,z]=column ?? [.355,.795,.325];
    const shoulder=id==='GT' ? [.82,-.286] : [.56,-.08];
    k.box(x,shoulder[0]-.075,shoulder[1],.29,.18,.15,k.rubber);
    k.box(x,y,z,.245,.064,.028,k.carbon);
    for (const side of [-1,1]) {
      k.rod([x+side*.11,...shoulder],[x+side*.10,y,z],.035,k.rubber);
    }
    return {root};
  }
  if (!race) wheels(k,spec,id);
  const wheel=new T.Group();
  wheel.userData.steering=true;
  wheel.position.set(...(column ?? (id==='GT'?[.355,.795,.325]:[0,.655,.395])));
  wheel.rotation.x=.30;
  const dash=steering(kit(wheel,spec),id,race,profile);
  root.add(wheel);
  return {root,paint:k.paint,dash};
}
