import * as T from '../vendor/three-0.187.0/three.webgpu.min.js';
import {cars,build} from './models.mjs';

const el = selector => document.querySelector(selector);
const canvas = el('canvas');
const scene = new T.Scene(), camera = new T.PerspectiveCamera(30,1,.012,80);
const renderer = new T.WebGPURenderer({canvas,alpha:true,antialias:true,forceWebGL:true});
const cache = new Map();
let id, view, yaw, pitch, zoom, frame;
const cockpit = () => view === 'Cockpit';

function light(x,y,z,intensity) {
  const lamp=new T.DirectionalLight(0xfffaf3,intensity);
  lamp.position.set(x,y,z);
  scene.add(lamp);
}
scene.add(new T.HemisphereLight(0xf5faff,0xb4bac6,1.6));
light(4,7,2,2.1);
light(-4,3,-6,2.6);
light(-3,1,5,.65);

// Layer broad occlusion beneath the floorpan with tight tyre contact patches.
function shadow(x,z,w,d,opacity) {
  const image=document.createElement('canvas');
  image.width=image.height=128;
  const ctx=image.getContext('2d');
  const g=ctx.createRadialGradient(64,64,0,64,64,64);
  g.addColorStop(0,'#030615'); g.addColorStop(.52,'#030615b0'); g.addColorStop(1,'#03061500');
  ctx.fillStyle=g;
  ctx.fillRect(0,0,128,128);
  const plane=new T.Mesh(new T.PlaneGeometry(w,d),new T.MeshBasicMaterial({
    map:new T.CanvasTexture(image),transparent:true,opacity,depthWrite:false
  }));
  plane.position.set(x,0,z);
  plane.rotation.x=-Math.PI/2;
  return plane;
}

function draw() {
  frame=0;
  const a=canvas.clientWidth/canvas.clientHeight;
  camera.aspect=a;
  camera.clearViewOffset();
  if(cockpit()) {
    camera.position.set(...(id==='GT'?[.355,1.043,-.23]:[0,.89,-.125]));
    camera.rotation.set(pitch,Math.PI+yaw,0,'YXZ');
    camera.fov=Math.min(98,Math.max(61,89/a))/zoom;
  } else {
    const radius=9;
    const mid=id==='GT'?.64:.47;
    const height=Math.max(4.2,7.15/a);
    camera.fov=T.MathUtils.radToDeg(2*Math.atan(height/(2*radius*zoom)));
    camera.position.set(radius*Math.sin(yaw)*Math.cos(pitch),mid+radius*Math.sin(pitch),
      radius*Math.cos(yaw)*Math.cos(pitch));
    camera.lookAt(0,mid,0);
    camera.setViewOffset(a,1,0,-.042,a,1);
  }
  camera.updateProjectionMatrix();
  renderer.render(scene,camera);
}

function refresh() {
  if(!frame) frame=requestAnimationFrame(draw);
}
function resize() {
  renderer.setPixelRatio(Math.min(2,window.devicePixelRatio));
  renderer.setSize(canvas.clientWidth,canvas.clientHeight,false);
  refresh();
}
function select(group,label) {
  for(const b of document.querySelectorAll(group+' button'))
    b.setAttribute('aria-pressed',String(b.textContent===label));
}
function cameraView(label) {
  view=label;
  document.body.classList.toggle('inside',cockpit());
  select('#views',view);
  [yaw,pitch]=({Exterior:[-.84,.27],Side:[-Math.PI/2,.07],Rear:[-2.48,.23],Cockpit:[0,-.22]})[view];
  zoom=1;
  refresh();
}

function show(label) {
  if(id) scene.remove(cache.get(id).root);
  id=label;
  const spec=cars[id];
  if(!cache.has(id)) {
    const model=build(id);
    model.root.add(shadow(0,0,3.9,7,.45),shadow(0,0,2.45,6,.83));
    for(const [z,x] of [spec.front,spec.rear])
      for(const s of [1,-1]) model.root.add(shadow(s*x,z,.73,1.06,.95));
    cache.set(id,model);
  }
  const {root,paint}=cache.get(id);
  scene.add(root);
  select('#classes',id);
  el('h1').textContent=spec.name;
  el('#category').textContent=spec.type+'  /  Concept';
  el('#stats').textContent=Math.round((spec.front[0]-spec.rear[0])*1000)+' mm wheelbase   ·   '+spec.rim+'″ rims';
  el('section').replaceChildren();
  for(const [name,color] of [['Launch colour',spec.paint],['Pearl',0xeaecef],['Graphite',0x363b46],['Cobalt',0x2358eb]]) {
    const b=document.createElement('button');
    b.title=name;
    b.setAttribute('aria-label',name);
    b.style.background='#'+new T.Color(color).getHexString();
    el('section').append(b);
    b.onclick=()=>{
      paint.color.set(color);
      root.traverse(o=>{
        if (o.isMesh && o.material?.userData?.paintSkin) o.material.color.copy(paint.color);
      });
      document.body.style.setProperty('--paint',b.style.background);
      for(const other of el('section').children) other.setAttribute('aria-pressed',String(other===b));
      refresh();
    };
    if(color===paint.color.getHex()) b.click();
  }
  refresh();
}

function move(dx,dy,scale=1) {
  yaw+=dx;
  if(cockpit()) yaw=T.MathUtils.clamp(yaw,-1.1,1.1);
  pitch=T.MathUtils.clamp(pitch+dy,cockpit()?-.85:.015,cockpit() ? .32:1.56);
  zoom=T.MathUtils.clamp(zoom*scale,.85,2.4);
  refresh();
}

async function init() {
  await renderer.init();
  renderer.setClearColor(0x000000,0);
  const initial=new URLSearchParams(location.search).get('cockpit');
  const inside=Object.hasOwn(cars,initial);
  cameraView(inside?'Cockpit':'Exterior');
  show(inside?initial:'F2');
  resize();
  window.addEventListener('resize',resize);
  for(const b of document.querySelectorAll('#classes button')) b.onclick=()=>show(b.textContent);
  for(const b of document.querySelectorAll('#views button')) b.onclick=()=>cameraView(b.textContent);
  el('#reset').onclick=()=>cameraView(view);
  canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId);
  canvas.onpointermove=e=>{
    if(canvas.hasPointerCapture(e.pointerId)) move(-e.movementX*.007,e.movementY*.005);
  };
  canvas.onwheel=e=>move(0,0,Math.exp(-e.deltaY*.001));
  canvas.onkeydown=e=>{
    const delta={ArrowLeft:[.1,0],ArrowRight:[-.1,0],ArrowUp:[0,.07],ArrowDown:[0,-.07],
      '+':[0,0,1.1],'-':[0,0,.9]}[e.key];
    if(delta) { e.preventDefault(); move(...delta); }
  };
  el('p').hidden=true;
}
init().catch(error=>{
  el('p').textContent='Could not load Car Studio. Check that WebGL 2 is enabled.';
  throw error;
});
