/* Apex 26 — column-major 4x4 matrix + vec3 helpers, plus the SCALAR helpers modules share (M4.clamp / lerp / wrapDelta / wrapIndex / clamp01 / smoothstep / smoothEdge, the seeded PRNG M4.rng32, the session predicates M4.isNight / isWet / isRain / isStorm, and THE object-record guard M4.isObj). ident() allocates; every *To variant writes into the caller's `out` and returns it. */
"use strict";

const M4 = (function () {
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function clamp01(v) { return v > 0 ? (v < 1 ? v : 1) : 0; }   // NaN -> 0
  // Hermite ease on the clamped t (NaN stays NaN, as every old copy did).
  function smoothstep(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  // GLSL's 3-arg smoothstep(e0, e1, x). A ZERO-WIDTH edge (e0 == e1, which GLSL
  // leaves undefined) is a hard step AT e1: 0 below, 1 from e1 up, never NaN.
  // (grip-steer.js keeps its own 1e-9-guarded copy until #6608 item 5.)
  function smoothEdge(e0, e1, x) {
    const d = e1 - e0;
    return smoothstep(d !== 0 ? (x - e0) / d : (x >= e1 ? 1 : 0));
  }
  // THE night / wet session predicates (#6858 item 1). Night is the session as
  // LIT: TIME NIGHT, or TIME DEFAULT on a night-authored circuit (`track` is the
  // circuit def or any record carrying its `night`). Dusk and dawn are not night
  // here (GarageExperience.isNight is the garage's broad twilight-inclusive one).
  // Wet is the wet family: wet, rain and STORM. Rain is falling rain (rain and
  // storm). Storm is the storm enum alone — a storm is rain and then some.
  // THE object-record guard (#7878): a non-null, non-array object. Not a
  // plain-object check: class instances, Date, Map and typed arrays pass, as
  // they did for every copy it replaced (save, wire and settings decoders).
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNight(tod, track) { return tod === "night" || (tod === "default" && !!(track && track.night)); }
  function isStorm(w) { return w === "storm"; }
  function isRain(w) { return w === "rain" || isStorm(w); }
  function isWet(w) { return w === "wet" || isRain(w); }
  // Deterministic PRNG (mulberry32): same seed, same stream, every platform.
  function rng32(seed) {
    let a = seed | 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // Round, then wrap into [0, n): n-0.5 -> 0.
  function wrapIndex(x, n) { return ((Math.round(x) % n) + n) % n; }
  // Floor-mod into [0, n) for a real v (lap distance): -1 -> n-1, n -> 0. No rounding (wrapIndex rounds).
  function wrapMod(v, n) { return ((v % n) + n) % n; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function wrapDelta(d, period) {
    const half = period * 0.5;
    if (d > half) return d - period;
    if (d < -half) return d + period;
    return d;
  }

  // Build the car frame on the local road plane. A change of heading rotates
  // around the banked surface normal, including when the car spins across a slope.
  function roadFrameAxes(right, forward, yaw, roll, outR, outU, outF) {
    const invF = 1 / (Math.hypot(forward[0], forward[1], forward[2]) || 1);
    const fx = forward[0] * invF, fy = forward[1] * invF, fz = forward[2] * invF;
    const nx = right[1] * fz - right[2] * fy;
    const ny = right[2] * fx - right[0] * fz;
    const nz = right[0] * fy - right[1] * fx;
    const invN = 1 / (Math.hypot(nx, ny, nz) || 1);
    const ux = nx * invN, uy = ny * invN, uz = nz * invN;
    // Interpolated track axes can lose both unit length and perpendicularity.
    const rx = fy * uz - fz * uy, ry = fz * ux - fx * uz, rz = fx * uy - fy * ux;
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const bx = rx * cr + ux * sr, by = ry * cr + uy * sr, bz = rz * cr + uz * sr;
    outU[0] = ux * cr - rx * sr; outU[1] = uy * cr - ry * sr; outU[2] = uz * cr - rz * sr;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    outF[0] = fx * cy + bx * sy; outF[1] = fy * cy + by * sy; outF[2] = fz * cy + bz * sy;
    outR[0] = bx * cy - fx * sy; outR[1] = by * cy - fy * sy; outR[2] = bz * cy - fz * sy;
  }

  function ident() {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  }

  // out may alias a or b (#7606): an aliased `a` is copied first, since every
  // output column reads all of a; an aliased b is safe (column c is read before written).
  const _mulA = new Float32Array(16);
  function mulTo(out, a, b) {
    if (out === a) { _mulA.set(a); a = _mulA; }
    for (let c = 0; c < 4; c++) {
      const b0=b[c*4],b1=b[c*4+1],b2=b[c*4+2],b3=b[c*4+3];
      out[c*4]  =a[0]*b0+a[4]*b1+a[8] *b2+a[12]*b3;
      out[c*4+1]=a[1]*b0+a[5]*b1+a[9] *b2+a[13]*b3;
      out[c*4+2]=a[2]*b0+a[6]*b1+a[10]*b2+a[14]*b3;
      out[c*4+3]=a[3]*b0+a[7]*b1+a[11]*b2+a[15]*b3;
    }
    return out;
  }
  function perspectiveTo(out, fovY, aspect, near, far) {
    const f = 1 / Math.tan(fovY / 2);
    out.fill(0);
    out[0]=f/aspect; out[5]=f;
    out[10]=(far+near)/(near-far); out[11]=-1;
    out[14]=(2*far*near)/(near-far);
    return out;
  }
  function lookAtTo(out, eye, target, up) {
    let zx=eye[0]-target[0],zy=eye[1]-target[1],zz=eye[2]-target[2];
    // hypot===0 (eye on target) used to keep a zero forward: `||1` only
    // saved the divide, so the basis collapsed to all zeroes and one bad
    // frame poisoned viewProj. Fall back to -Z (OpenGL forward).
    let l=Math.hypot(zx,zy,zz);
    if (l < 1e-12) { zx = 0; zy = 0; zz = 1; }
    else { zx/=l; zy/=l; zz/=l; }
    let xx=up[1]*zz-up[2]*zy,xy=up[2]*zx-up[0]*zz,xz=up[0]*zy-up[1]*zx;
    l=Math.hypot(xx,xy,xz)||1; xx/=l; xy/=l; xz/=l;
    const yx=zy*xz-zz*xy,yy=zz*xx-zx*xz,yz=zx*xy-zy*xx;
    out[0]=xx;out[1]=yx;out[2]=zx;out[3]=0;
    out[4]=xy;out[5]=yy;out[6]=zy;out[7]=0;
    out[8]=xz;out[9]=yz;out[10]=zz;out[11]=0;
    out[12]=-(xx*eye[0]+xy*eye[1]+xz*eye[2]);
    out[13]=-(yx*eye[0]+yy*eye[1]+yz*eye[2]);
    out[14]=-(zx*eye[0]+zy*eye[1]+zz*eye[2]);
    out[15]=1;
    return out;
  }
  function orthoTo(out, l, r, b, t, n, f) {
    out[0]=2/(r-l);out[1]=0;out[2]=0;out[3]=0;
    out[4]=0;out[5]=2/(t-b);out[6]=0;out[7]=0;
    out[8]=0;out[9]=0;out[10]=-2/(f-n);out[11]=0;
    out[12]=-(r+l)/(r-l);out[13]=-(t+b)/(t-b);out[14]=-(f+n)/(f-n);out[15]=1;
    return out;
  }
  function invertTo(out, m) {
    const a00=m[0],a01=m[1],a02=m[2],a03=m[3],a10=m[4],a11=m[5],a12=m[6],a13=m[7];
    const a20=m[8],a21=m[9],a22=m[10],a23=m[11],a30=m[12],a31=m[13],a32=m[14],a33=m[15];
    const b00=a00*a11-a01*a10,b01=a00*a12-a02*a10,b02=a00*a13-a03*a10;
    const b03=a01*a12-a02*a11,b04=a01*a13-a03*a11,b05=a02*a13-a03*a12;
    const b06=a20*a31-a21*a30,b07=a20*a32-a22*a30,b08=a20*a33-a23*a30;
    const b09=a21*a32-a22*a31,b10=a21*a33-a23*a31,b11=a22*a33-a23*a32;
    let det=b00*b11-b01*b10+b02*b09+b03*b08-b04*b07+b05*b06;
    if (!det) {
      out[0]=1;out[1]=0;out[2]=0;out[3]=0;
      out[4]=0;out[5]=1;out[6]=0;out[7]=0;
      out[8]=0;out[9]=0;out[10]=1;out[11]=0;
      out[12]=0;out[13]=0;out[14]=0;out[15]=1;
      return out;
    }
    det=1/det;
    out[0]=(a11*b11-a12*b10+a13*b09)*det;out[1]=(a02*b10-a01*b11-a03*b09)*det;
    out[2]=(a31*b05-a32*b04+a33*b03)*det;out[3]=(a22*b04-a21*b05-a23*b03)*det;
    out[4]=(a12*b08-a10*b11-a13*b07)*det;out[5]=(a00*b11-a02*b08+a03*b07)*det;
    out[6]=(a32*b02-a30*b05-a33*b01)*det;out[7]=(a20*b05-a22*b02+a23*b01)*det;
    out[8]=(a10*b10-a11*b08+a13*b06)*det;out[9]=(a01*b08-a00*b10-a03*b06)*det;
    out[10]=(a30*b04-a31*b02+a33*b00)*det;out[11]=(a21*b02-a20*b04-a23*b00)*det;
    out[12]=(a11*b07-a10*b09-a12*b06)*det;out[13]=(a00*b09-a01*b07+a02*b06)*det;
    out[14]=(a31*b01-a30*b03-a32*b00)*det;out[15]=(a20*b03-a21*b01+a22*b00)*det;
    return out;
  }
  return { ident, mulTo, perspectiveTo, lookAtTo, orthoTo, invertTo,
           clamp, lerp, wrapDelta, wrapIndex, wrapMod, roadFrameAxes, clamp01, smoothstep, smoothEdge, rng32, isNight, isWet, isRain, isStorm, isObj,
           isNum(v){return typeof v==="number"&&isFinite(v);},
           wrapAngle(a){return wrapDelta(a,Math.PI*2);} };
})();

const V3 = (function () {
  function len(a) { return Math.hypot(a[0], a[1], a[2]); }
  function norm(a) {
    const l = len(a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  }
  // Tilt world up toward the camera's right vector to roll into corners.
  function rolledUpTo(out, eye, target, roll) {
    const dx = eye[0] - target[0], dz = eye[2] - target[2];
    const scale = Math.sin(roll) / (Math.hypot(dx, dz) || 1);
    const x = dz * scale, z = -dx * scale, length = Math.hypot(x, 1, z);
    out[0] = x / length;
    out[1] = 1 / length;
    out[2] = z / length;
    return out;
  }
  return { norm, rolledUpTo };
})();
Object.freeze(M4);
