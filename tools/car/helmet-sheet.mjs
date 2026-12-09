#!/usr/bin/env node
// helmet-sheet — a contact sheet of every driver's helmet design.
// @doc Rasterises each js/car/helmets.js design onto the real shell and writes a labelled contact-sheet PNG.
// @skill playwright-probe
//
//   node tools/car/helmet-sheet.mjs                  # all 22, front-3/4
//   node tools/car/helmet-sheet.mjs --view=front,side,rear,top
//   node tools/car/helmet-sheet.mjs --only=44,1,33 --cell=220
//
// No browser and no 3D pipeline: the designs are pure functions of (latitude,
// azimuth), so the honest preview is to march the same painter over a sphere
// and shade it. One second for the whole grid, against ~90 s for a single
// in-game shot on this box's software renderer — which is what makes it
// possible to actually ITERATE on a design rather than admire one render.
//
// It previews the PAINT, not the car: the dome here is a whole sphere at a
// fixed light, where the game shows the top two thirds of one inside a halo,
// lit by the circuit. Judge the design here; judge whether it READS in-game
// (tools/shot/shot.mjs, a chase or cockpit view).
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import sharp from "sharp";
import { argReader } from "../lib/cli-args.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");

const HELP = `Usage: node tools/car/helmet-sheet.mjs [--view=front,side,…] [--only=44,1] [--cell=200]

Rasterises each helmets.js design onto the real shell and writes a labelled
contact-sheet PNG. Offline — no browser.
`;
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(HELP.trim());
  process.exit(0);
}
// `--name=v` as before; the space form `--name v` is now read too (argReader).
const flag = argReader(process.argv.slice(2), { prefix: "--", emptyEq: "empty" });

const Helmets = new Function(readFileSync(resolve(ROOT, "js/car/helmets.js"), "utf8") + "; return Helmets;")();
const Teams = new Function(readFileSync(resolve(ROOT, "js/core/mat4.js"), "utf8") + ";\n" + readFileSync(resolve(ROOT, "js/data/teams.js"), "utf8") + "; return Teams;")();

// number -> { code, name, team, teamC } for the label and the blend check
const ROSTER = new Map();
for (const t of Teams.LIST) for (const d of t.drivers) ROSTER.set(d.num, { code: d.code, name: d.name, team: t.short, teamC: t.color });

// Camera azimuths: which way the helmet faces the viewer. 0 puts the nose at
// the centre of the disc, 90 shows the driver's right temple.
const VIEWS = { front: 0, side: 90, rear: 180, left: 270, quarter: 40, top: null };
const views = String(flag("view", "quarter")).split(",").map((v) => v.trim()).filter((v) => v in VIEWS);
const cell = Math.max(80, parseInt(flag("cell", "200"), 10) || 200);
const only = String(flag("only", "")).split(",").map((s) => s.trim()).filter(Boolean).map(Number);
const nums = (only.length ? only : Object.keys(Helmets.DESIGNS).map(Number).sort((a, b) => a - b));

// A directional light over the viewer's left shoulder, plus a little ambient
// so the unlit side keeps its colour instead of going to black.
const LIGHT = (() => { const v = [-0.45, 0.75, 0.5]; const m = Math.hypot(...v); return v.map((x) => x / m); })();
const AMB = 0.45, BG = [0.10, 0.11, 0.13];

/* One helmet, orthographic, `camAz` degrees around it, seen from EL above.
   The shell is js/car/helmets.js's own surface — an ovoid with a chin bar —
   so this previews the shape the car actually carries, not a sphere standing
   in for it. `Helmets.pointAt` gives a point for any (t, azimuth), and the
   profile's height is monotonic, so "is this point inside the shell?" is: find
   the ring at that height, ask the profile how wide it is there, compare. A
   short ray march down that test finds the surface; a second difference of it
   gives the normal.  */
const EL = 16;
const SH = Helmets.SHAPE;
const tab = (arr, t) => {
  const T = SH.T;
  if (t <= T[0]) return arr[0];
  for (let i = 1; i < T.length; i++) if (t <= T[i]) return arr[i - 1] + (arr[i] - arr[i - 1]) * ((t - T[i - 1]) / (T[i] - T[i - 1]));
  return arr[arr.length - 1];
};
// height -> the profile parameter at that height (Y descends, so bisect)
function tAtY(y) {
  let lo = 0, hi = 1;
  if (y >= tab(SH.Y, 0)) return 0;
  if (y <= tab(SH.Y, 1)) return 1;
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (tab(SH.Y, m) > y) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
// >0 inside the shell, in the same units the profile uses. The shell is a
// FLAT CUT at both ends — a helmet stops at the neck — so anything above the
// crown or below the rim is outside, not an extension of the end ring (which
// drew a stalk out of the top of every preview).
function inside(p) {
  const Y = SH.Y;
  if (p[1] > Y[0] || p[1] < Y[Y.length - 1]) return -1;
  const t = tAtY(p[1]);
  const a = Math.atan2(p[0], p[2]);
  const on = Helmets.pointAt(t, a);
  const rOn = Math.hypot(on[0], on[2]), rP = Math.hypot(p[0], p[2]);
  return rOn - rP;
}

/* WHAT THE MESH CARRIES, not what the design says. The ray-march below asks
   the design for a colour at every PIXEL, which is a fidelity the game never
   has: in a frame the colour exists only at the mesh's vertices and the GPU
   blends between them. Sampling the design on that grid and blending the same
   way is how a keyline thinner than the ring spacing shows up as missing here
   instead of as a surprise in-game. --mesh=1. */
function meshSkin(skin) {
  const R = Helmets.RINGS, S = Helmets.SLICES, rt = Helmets.ringT;
  const MAX = Helmets.MAX_SPLIT || 0;
  // The shell paints one colour per TRIANGLE at its centroid, and splits a quad
  // while its corners disagree — so the honest preview walks the SAME recursion
  // and samples the SAME centroid. Emulating only the base grid (what this did
  // before) makes the tool blind to subdivision: three depths rendered
  // identically and the preview looked like proof the split did nothing.
  const key = (t, az) => { const v = skin(Math.min(1, t), ((az % 360) + 360) % 360);
    return (v.glass ? "g" : "") + v.c.map((x) => Math.round(x * 255)).join(","); };
  return (t, az) => {
    let r = 0;
    while (r < R - 1 && rt(r + 1) < t) r++;
    const a = (((az % 360) + 360) % 360) / (360 / S);
    const sl = Math.floor(a) % S;
    let t0 = rt(r), t1 = rt(r + 1);
    let a0 = (sl / S) * 360, a1 = ((sl + 1) / S) * 360;
    for (let d = 0; d < MAX; d++) {
      const tm = (t0 + t1) / 2, am = (a0 + a1) / 2, k = key(t0, a0);
      if (key(t0, a1) === k && key(t1, a1) === k && key(t1, a0) === k && key(tm, am) === k) break;
      if (t < tm) t1 = tm; else t0 = tm;
      if (((((az % 360) + 360) % 360) - a0 + 360) % 360 < am - a0) a1 = am; else a0 = am;
    }
    const v = Math.min(1, Math.max(0, (t - t0) / (t1 - t0 || 1)));
    const u = Math.min(1, Math.max(0, ((((az % 360) + 360) % 360) - a0) / (a1 - a0 || 1)));
    const first = u >= v;                       // the quad splits on the a->c diagonal
    const ct = first ? (2 * t0 + t1) / 3 : (t0 + 2 * t1) / 3;
    const caz = first ? (a0 + 2 * a1) / 3 : (2 * a0 + a1) / 3;
    return skin(Math.min(1, ct), ((caz % 360) + 360) % 360);
  };
}

function drawHelmet(design, size, camAz) {
  const px = Buffer.alloc(size * size * 3);
  const skin = flag("mesh", "") ? meshSkin(Helmets.shell(design)) : Helmets.shell(design);
  const R = 0.200;                                   // the box the helmet lives in
  const scale = R / (size * 0.46), cx = size / 2, cy = size * 0.50;
  const az0 = (camAz == null ? 0 : camAz) * Math.PI / 180;
  const el = (camAz == null ? 88 : EL) * Math.PI / 180;
  const ca = Math.cos(az0), sa = Math.sin(az0), ce = Math.cos(el), se = Math.sin(el);
  // camera basis: forward into the screen, right, up — rotated by az then el
  const fwd = [-Math.sin(az0) * ce, -se, -Math.cos(az0) * ce];
  const right = [Math.cos(az0), 0, -Math.sin(az0)];
  const up = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
  const add = (p, v, k) => [p[0] + v[0] * k, p[1] + v[1] * k, p[2] + v[2] * k];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x - cx) * scale, v = -(y - cy) * scale;
      let p = add(add([0, 0, 0], right, u), up, v);
      p = add(p, fwd, -0.42);                        // start well outside
      let hit = null;
      for (let st = 0; st < 300; st++) {
        p = add(p, fwd, 0.0028);
        if (inside(p) > 0) { hit = p; break; }
      }
      let col = BG, shade = 1;
      if (hit) {
        const e = 0.0015;
        const n = [inside([hit[0] + e, hit[1], hit[2]]) - inside([hit[0] - e, hit[1], hit[2]]),
                   inside([hit[0], hit[1] + e, hit[2]]) - inside([hit[0], hit[1] - e, hit[2]]),
                   inside([hit[0], hit[1], hit[2] + e]) - inside([hit[0], hit[1], hit[2] - e])];
        const m = Math.hypot(...n) || 1;
        const nrm = [-n[0] / m, -n[1] / m, -n[2] / m];
        const t = tAtY(hit[1]);
        const az = (Math.atan2(hit[0], hit[2]) * 180 / Math.PI + 360) % 360;
        const sk = skin(Math.min(1, Math.max(0, t)), az);
        col = sk.c;
        const lam = Math.max(0, nrm[0] * LIGHT[0] + nrm[1] * LIGHT[1] + nrm[2] * LIGHT[2]);
        shade = AMB + (1 - AMB) * lam;
        if (sk.glass) shade = 0.5 + 1.9 * Math.pow(lam, 14);
      }
      const i = (y * size + x) * 3;
      for (let c = 0; c < 3; c++) px[i + c] = Math.round(255 * Math.pow(Math.max(0, Math.min(1, col[c] * shade)), 1 / 2.2));
    }
  }
  return sharp(px, { raw: { width: size, height: size, channels: 3 } });
}

const label = (text, sub, w, h) => Buffer.from(
  `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
     <text x="${w / 2}" y="${h * 0.42}" font-family="DejaVu Sans, sans-serif" font-size="${Math.round(h * 0.42)}"
           font-weight="700" fill="#e8e8ea" text-anchor="middle">${text}</text>
     <text x="${w / 2}" y="${h * 0.88}" font-family="DejaVu Sans, sans-serif" font-size="${Math.round(h * 0.32)}"
           fill="#8b8d94" text-anchor="middle">${sub}</text>
   </svg>`);

const cols = Math.min(6, Math.max(1, Math.ceil(Math.sqrt(nums.length))));
const rows = Math.ceil(nums.length / cols);
const lab = Math.round(cell * 0.20), pad = Math.round(cell * 0.06);
const tileW = cell * views.length + pad * 2, tileH = cell + lab + pad;
const W = cols * tileW, H = rows * tileH;

const composites = [];
for (let i = 0; i < nums.length; i++) {
  const num = nums[i];
  const who = ROSTER.get(num);
  let design = Helmets.designFor(num, who && who.teamC);
  // --plain strips the paint: judging the SHELL through a design's own stripes
  // is how a black centre stripe gets mistaken for the visor aperture.
  if (flag("plain", "")) design = { name: design.name, base: [0.80, 0.80, 0.83], visor: [0.07, 0.07, 0.09], zones: [] };
  const gx = (i % cols) * tileW, gy = Math.floor(i / cols) * tileH;
  for (let v = 0; v < views.length; v++) {
    const img = await drawHelmet(design, cell, VIEWS[views[v]]).png().toBuffer();
    composites.push({ input: img, left: gx + pad + v * cell, top: gy + pad });
  }
  const name = who ? `${who.code} ${num}` : `#${num}`;
  const sub = (who ? who.team : "generated") + (design.shifted ? " · lifted off the car" : "");
  composites.push({ input: label(name, sub, tileW, lab), left: gx, top: gy + pad + cell });
}

const outDir = resolve(ROOT, "scratch", "renders");
const out = resolve(outDir, flag("out", "helmet-sheet.png"));
// Nested --out (e.g. panels/car-survey/test/nested.png) needs every parent under
// scratch/renders — mkdir of outDir alone left those as ENOENT (#3427).
mkdirSync(dirname(out), { recursive: true });
const png = await sharp({ create: { width: W, height: H, channels: 3, background: { r: 20, g: 21, b: 25 } } })
  .composite(composites).png().toBuffer();
writeFileSync(out, png);
console.log(`${nums.length} helmets × ${views.join("/")} -> ${out} (${(png.length / 1024).toFixed(0)} KB)`);
