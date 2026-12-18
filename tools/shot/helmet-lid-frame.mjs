#!/usr/bin/env node
// Helmet-lid studio frame (#12966 follow-up from #12968).
// Race cameras crop the lid, so this 852×393 studio (front and rear) is where the
// visor peak and the rear spoiler are judged. Offline mesh raster, no browser.
// @doc 852×393 helmet-lid studio: front and rear panels, pixel counts for the visor peak and rear spoiler.
//
//   node tools/shot/helmet-lid-frame.mjs [out-dir]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");

// 852×393 landscape, two studio panels. The front panel is the lid Bryce reads;
// the rear panel is the only angle the spoiler and endplates can occupy.
export const LID_FRAME = Object.freeze({ w: 852, h: 393 });
export const LID_VIEWS = Object.freeze({
  front: Object.freeze({ w: 426, h: 393, eye: [0.16, 0.05, 0.38], target: [0, 0.012, 0.04], vFov: 36 }),
  rear: Object.freeze({ w: 426, h: 393, eye: [0.10, 0.10, -0.55], target: [0, 0.00, 0], vFov: 30 }),
});

export function loadHelmets() {
  return new Function(readFileSync(resolve(ROOT, "js/car/helmets.js"), "utf8") + "; return Helmets;")();
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (v) => { const m = Math.hypot(...v) || 1; return v.map((x) => x / m); };

function basis(frame) {
  const fwd = norm(sub(frame.target, frame.eye));
  const right = norm(cross(fwd, [0, 1, 0]));
  const up = cross(right, fwd);
  const tV = Math.tan(frame.vFov * Math.PI / 360);
  return { fwd, right, up, tV, tH: tV * (frame.w / frame.h) };
}

// peak: the lip over the visor. spoiler: the rear blade, tips included.
// endplate stays a counted region so a fin that stands off the blade shows up green.
export function lidRegion(x, y, z) {
  if (z > 0.09 && y < 0.08 && Math.abs(x) < 0.13) return "peak";
  if (z < -0.05 && y > -0.02) return "spoiler";
  if (Math.abs(x) > 0.12 && y > 0.02 && z < 0.04) return "endplate";
  return "other";
}

function raster(mesh, frame, bareVerts) {
  const { w, h } = frame, cam = basis(frame), { eye } = frame;
  const rgb = new Uint8Array(w * h * 3);
  rgb.fill(18);
  const depth = new Float32Array(w * h);
  depth.fill(1e9);
  const parts = { peak: 0, endplate: 0, spoiler: 0, other: 0, lid: 0 };
  const pos = mesh.pos, idx = mesh.idx, col = mesh.col;
  const project = (vi) => {
    const i = vi * 3;
    const vx = pos[i] - eye[0], vy = pos[i + 1] - eye[1], vz = pos[i + 2] - eye[2];
    const z = vx * cam.fwd[0] + vy * cam.fwd[1] + vz * cam.fwd[2];
    if (z < 0.04) return null;
    const x = (vx * cam.right[0] + vy * cam.right[1] + vz * cam.right[2]) / (z * cam.tH);
    const y = (vx * cam.up[0] + vy * cam.up[1] + vz * cam.up[2]) / (z * cam.tV);
    return { x: (x * 0.5 + 0.5) * w, y: (1 - (y * 0.5 + 0.5)) * h, z };
  };
  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t], ib = idx[t + 1], ic = idx[t + 2];
    const A = project(ia), B = project(ib), C = project(ic);
    if (!A || !B || !C) continue;
    const minX = Math.max(0, Math.floor(Math.min(A.x, B.x, C.x)));
    const maxX = Math.min(w - 1, Math.ceil(Math.max(A.x, B.x, C.x)));
    const minY = Math.max(0, Math.floor(Math.min(A.y, B.y, C.y)));
    const maxY = Math.min(h - 1, Math.ceil(Math.max(A.y, B.y, C.y)));
    if (maxX < minX || maxY < minY) continue;
    const den = (B.y - C.y) * (A.x - C.x) + (C.x - B.x) * (A.y - C.y);
    if (Math.abs(den) < 1e-4) continue;
    const aero = ia >= bareVerts || ib >= bareVerts || ic >= bareVerts;
    const cx = (pos[ia * 3] + pos[ib * 3] + pos[ic * 3]) / 3;
    const cy = (pos[ia * 3 + 1] + pos[ib * 3 + 1] + pos[ic * 3 + 1]) / 3;
    const cz = (pos[ia * 3 + 2] + pos[ib * 3 + 2] + pos[ic * 3 + 2]) / 3;
    const region = aero ? lidRegion(cx, cy, cz) : null;
    const cr = (col[ia * 3] + col[ib * 3] + col[ic * 3]) / 3;
    const cg = (col[ia * 3 + 1] + col[ib * 3 + 1] + col[ic * 3 + 1]) / 3;
    const cb = (col[ia * 3 + 2] + col[ib * 3 + 2] + col[ic * 3 + 2]) / 3;
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const a = ((B.y - C.y) * (x - C.x) + (C.x - B.x) * (y - C.y)) / den;
      const b = ((C.y - A.y) * (x - C.x) + (A.x - C.x) * (y - C.y)) / den;
      const c = 1 - a - b;
      if (a < -0.001 || b < -0.001 || c < -0.001) continue;
      const z = a * A.z + b * B.z + c * C.z;
      const p = y * w + x;
      if (z >= depth[p]) continue;
      depth[p] = z;
      const o = p * 3;
      if (!region) { rgb[o] = cr * 255; rgb[o + 1] = cg * 255; rgb[o + 2] = cb * 255; }
      else if (region === "peak") { rgb[o] = 220; rgb[o + 1] = 60; rgb[o + 2] = 50; }
      else if (region === "endplate") { rgb[o] = 40; rgb[o + 1] = 190; rgb[o + 2] = 80; }
      else if (region === "spoiler") { rgb[o] = 50; rgb[o + 1] = 110; rgb[o + 2] = 230; }
      else { rgb[o] = 230; rgb[o + 1] = 180; rgb[o + 2] = 40; }
    }
  }
  for (let i = 0; i < depth.length; i++) if (depth[i] < 1e8) {
    parts.lid++;
    const o = i * 3;
    if (rgb[o] === 220 && rgb[o + 1] === 60) parts.peak++;
    else if (rgb[o + 1] === 190 && rgb[o] === 40) parts.endplate++;
    else if (rgb[o + 2] === 230 && rgb[o] === 50) parts.spoiler++;
    else if (rgb[o] === 230 && rgb[o + 1] === 180) parts.other++;
  }
  return { rgb, parts, lidFraction: parts.lid / (w * h) };
}

function composite(shots) {
  const { w, h } = LID_FRAME;
  const rgb = new Uint8Array(w * h * 3);
  rgb.fill(12);
  let x0 = 0;
  const parts = { peak: 0, endplate: 0, spoiler: 0, other: 0, lid: 0 };
  for (const shot of shots) {
    for (let y = 0; y < shot.frame.h; y++) {
      rgb.set(shot.rgb.subarray(y * shot.frame.w * 3, (y * shot.frame.w + shot.frame.w) * 3), (y * w + x0) * 3);
    }
    x0 += shot.frame.w;
    for (const k of Object.keys(parts)) parts[k] += shot.parts[k];
  }
  return { rgb, parts, lidFraction: parts.lid / (w * h) };
}

export function frameLid(Helmets = loadHelmets()) {
  const design = Helmets.designFor(44, null);
  const S = { paint: 7, glass: 9, maxSplit: 0 };
  const bare = { pos: [], nrm: [], col: [], mat: [], idx: [] };
  const full = { pos: [], nrm: [], col: [], mat: [], idx: [] };
  Helmets.build(bare, 0, 0, 0, design, { ...S, aero: false });
  Helmets.build(full, 0, 0, 0, design, S);
  const bareVerts = bare.pos.length / 3;
  const shot = composite([
    { ...raster(full, LID_VIEWS.front, bareVerts), frame: LID_VIEWS.front },
    { ...raster(full, LID_VIEWS.rear, bareVerts), frame: LID_VIEWS.rear },
  ]);
  return {
    frame: { ...LID_FRAME, views: LID_VIEWS },
    tris: (full.idx.length - bare.idx.length) / 3,
    ...shot.parts,
    lidFraction: shot.lidFraction,
    rgb: shot.rgb,
  };
}

export async function writeLidPng(dir, shot = frameLid()) {
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, "helmet-lid-852x393.png");
  await sharp(Buffer.from(shot.rgb), { raw: { width: LID_FRAME.w, height: LID_FRAME.h, channels: 3 } }).png().toFile(file);
  const note = {
    frame: LID_FRAME, tris: shot.tris, lidFraction: shot.lidFraction,
    peak: shot.peak, endplate: shot.endplate, spoiler: shot.spoiler, other: shot.other, lid: shot.lid,
    legend: "red visor peak, green endplates, blue rear spoiler, amber chin/HANS/tear-off, shell in its paint",
  };
  writeFileSync(resolve(dir, "helmet-lid-frame.json"), JSON.stringify(note, null, 2));
  return { file, note };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log("Usage: node tools/shot/helmet-lid-frame.mjs [out-dir]\nWrites helmet-lid-852x393.png and helmet-lid-frame.json. --help prints this and exits 0.");
    process.exit(0);
  }
  const dir = process.argv[2] || resolve(ROOT, "artifacts/helmet-lid");
  const { file, note } = await writeLidPng(dir);
  console.log(file);
  console.log(JSON.stringify(note));
}
