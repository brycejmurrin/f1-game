#!/usr/bin/env node
/*
 * @doc Batch glTF → AX26 model importer for real CC0 model PACKS (directories of .gltf + .bin + textures).
 * @skill asset-pack
 * Apex 26 — batch glTF -> AX26 model importer.
 *
 * WHY THIS IS SEPARATE FROM assets.mjs bake-model. bake-model takes one local
 * .glb and leans on the game's OWN js/render/shared/gltf.js (GLB-only, no external
 * .bin). Real CC0 model PACKS are directories of .gltf + sidecar .bin + a
 * texture, dozens of files, and they arrive on a GitHub Actions runner rather
 * than a dev machine — because the runner has open network and CORS does not
 * exist server-side, which is the only thing that can reach itch.io / Kenney /
 * Quaternius when neither the browser (CORS) nor this sandbox (proxy 403) can.
 * So this reads glTF directly, in node, with no browser and no game globals.
 *
 * SCOPE, deliberately narrow: static meshes, POSITION / NORMAL / TEXCOORD_0 /
 * indices, hierarchical node transforms, colour from baseColorFactor OR a
 * per-vertex sample of a palette texture (the low-poly convention — Quaternius
 * "Simple" packs use flat factors, the atlas ones a small gradient png). No
 * skins, animations, Draco, sparse accessors. Anything unsupported is skipped
 * with a reason, never a crash — a pack is dozens of models and one bad file
 * must not sink the rest. When EVERY file is skipped the run exits 2
 * (importExitCode), so import-models.yml commits nothing.
 *
 *   node tools/gen/import-models.mjs <dir> [--mat CONCRETE] [--height 12 | --scale 5] [--prefix q_]
 *
 * Writes assets/pack/models/<name>.bin (the format js/render/shared/assets.js parses)
 * and updates the manifest. --height normalises each model to that many metres
 * tall, because pack authors use wildly different unit scales.
 */
import { exitIfHelp } from "../lib/cli-args.mjs";
exitIfHelp(process.argv[1]?.endsWith("/import-models.mjs") ? process.argv.slice(2) : [], "Usage: node tools/gen/import-models.mjs [options]\nBatch glTF → AX26 model importer for real CC0 model PACKS (directories of .gltf + .bin + textures).\n--help prints this and exits 0.");
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
// ONE writer for the AX26 model format, shared with assets.mjs bake-model and
// bake-synthetic-models. This file used to carry its own copy; a v2 packing
// that landed in one of three writers would have shipped a pack whose models
// disagreed about their own layout.
import { writeAX26 } from "./assets.mjs";
import { isMain } from "../lib/is-main.mjs";
import { walkSource } from "../lib/walk-source.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PACK = process.env.APEX_PACK_DIR ? path.resolve(process.env.APEX_PACK_DIR)
                                       : path.join(ROOT, "assets", "pack");
const MAT = { FLAT: 0, CONCRETE: 1, BRICK: 2, GLASS: 3, METAL: 4, WOOD: 5, FOLIAGE: 6,
              FABRIC: 7, SAND: 8, GRASS: 9, ROCK: 10, SNOW: 11, ROOF: 12, STONE: 13,
              RUST: 14, FLAG: 15, ASPHALT: 16 };

const COMP = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2],
               5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const NUM = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/**
 * Resolve `rel` against `base` and refuse a result outside `root`. A glTF uri
 * and the --prefix are pack-author/CLI text; joined raw, `../` walks out of the
 * pack (#10824).
 * @param {string} root directory the result must stay inside
 * @param {string} base directory `rel` is relative to
 * @param {string} rel the relative path to resolve
 */
export function confinedPath(root, base, rel) {
  const r = path.resolve(root), out = path.resolve(base, rel);
  const outside = (from, to) => {
    const back = path.relative(from, to);
    return !back || back === ".." || back.startsWith(".." + path.sep) || path.isAbsolute(back);
  };
  // Lexical first, then through symlinks (#10993): a link inside the root that points out of it passes the
  // lexical test and is followed by read/write, so the real paths must agree too.
  let real;
  try { real = outside(realish(r), realish(out)); } catch { real = true; }   // ELOOP, EACCES: refuse, same message
  if (outside(r, out) || real) throw new Error(`path escapes ${r}: ${rel}`);
  return out;
}

// fs.realpathSync of the nearest existing ancestor, with the not-yet-existing tail re-appended (a write target).
// A DANGLING symlink on the way is followed to its target (a write through it would create that target), not
// mistaken for a missing name; `hops` bounds a link cycle.
function realish(p, hops = 0) {
  let head = p, tail = "";
  for (;;) {
    try { return path.join(fs.realpathSync(head), tail); } catch (e) {
      if (e.code !== "ENOENT" && e.code !== "ENOTDIR") throw e;
      let link = null;
      try { if (fs.lstatSync(head).isSymbolicLink()) link = fs.readlinkSync(head); } catch { /* truly missing */ }
      if (link != null) {
        if (hops > 32) throw Object.assign(new Error("symlink loop: " + p), { code: "ELOOP" });
        return realish(path.join(path.resolve(path.dirname(head), link), tail), hops + 1);
      }
      const up = path.dirname(head);
      if (up === head) return p;
      tail = path.join(path.basename(head), tail); head = up;
    }
  }
}

// A model palette is a few hundred pixels; 8192² is far past any real atlas and
// bounds the w*h*4 output buffer (256 MiB) and the inflated scanlines.
export const PNG_MAX_DIM = 8192;
// --prefix becomes part of a file name under assets/pack/models/.
const PREFIX_RE = /^[a-z0-9_-]*$/i;

// ── minimal PNG decoder (palette textures are PNG; canvas-emitted, 8-bit) ─────
// Colour types: 2 = RGB, 6 = RGBA, 3 = indexed (PLTE). Kenney City Kit Roads /
// Modular Buildings ship indexed colormaps — without type-3 support those
// imports silently fall back to flat 0.75 grey (materialColour catches the
// throw) and barriers/cones arrive colourless.
export function decodePNG(buf) {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let off = 8, w = 0, h = 0, colour = 0; const idat = [];
  let plte = null, trns = null;
  while (off < buf.length) {
    if (off + 12 > buf.length) throw new Error("truncated PNG chunk");
    const len = buf.readUInt32BE(off), type = buf.toString("ascii", off + 4, off + 8);
    if (off + 12 + len > buf.length) throw new Error("truncated PNG chunk");
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") { if (len < 13) throw new Error("short IHDR");
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      if (!w || !h || w > PNG_MAX_DIM || h > PNG_MAX_DIM)
        throw new Error(`PNG ${w}x${h} outside 1..${PNG_MAX_DIM}`);
      if (data[8] !== 8) throw new Error("bit depth"); colour = data[9];
      if (colour !== 2 && colour !== 6 && colour !== 3) throw new Error("colour type"); }
    else if (type === "PLTE") plte = Buffer.from(data);
    else if (type === "tRNS") trns = Buffer.from(data);
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (!w || !h) throw new Error("PNG missing IHDR");
  if (colour === 3 && (!plte || plte.length < 3)) throw new Error("indexed PNG missing PLTE");
  const ch = colour === 6 ? 4 : colour === 3 ? 1 : 3;
  const stride = w * ch, rawLen = (stride + 1) * h;
  // maxOutputLength bounds a deflate bomb to the size the header promises.
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: rawLen }); }
  catch (e) { throw new Error(e.code === "ERR_BUFFER_TOO_LARGE" ? "PNG data larger than its IHDR" : `PNG inflate: ${e.message}`); }
  if (raw.length < rawLen) throw new Error("PNG data shorter than its IHDR");
  const out = Buffer.alloc(w * h * 4); let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? line[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0;
      let v = line[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); }
      line[i] = v & 0xff;
    }
    for (let x = 0; x < w; x++) {
      const d = (y * w + x) * 4;
      if (colour === 3) {
        const idx = line[x], po = idx * 3;
        out[d] = plte[po]; out[d + 1] = plte[po + 1]; out[d + 2] = plte[po + 2];
        out[d + 3] = trns && idx < trns.length ? trns[idx] : 255;
      } else {
        const s = x * ch;
        out[d] = line[s]; out[d + 1] = line[s + 1]; out[d + 2] = line[s + 2];
        out[d + 3] = ch === 4 ? line[s + 3] : 255;
      }
    }
    prev = line;
  }
  return { w, h, rgba: out };
}

// ── glTF reader ───────────────────────────────────────────────────────────────
// `root` confines every external uri (buffers, images): the pack directory.
function parseGLTF(file, root = path.dirname(file)) {
  const dir = path.dirname(file);
  let json, bins = [];
  if (file.toLowerCase().endsWith(".glb")) {
    const buf = fs.readFileSync(file);
    if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error("bad GLB magic");
    let o = 12, bin = null;
    while (o < buf.length) {
      const len = buf.readUInt32LE(o), type = buf.readUInt32LE(o + 4);
      const data = buf.subarray(o + 8, o + 8 + len);
      if (type === 0x4e4f534a) json = JSON.parse(data.toString("utf8"));
      else if (type === 0x004e4942) bin = data;
      o += 8 + len;
    }
    bins = [bin];
  } else {
    json = JSON.parse(fs.readFileSync(file, "utf8"));
    bins = (json.buffers || []).map((b) => {
      if (!b.uri) throw new Error("buffer with no uri in a .gltf");
      if (b.uri.startsWith("data:")) return Buffer.from(b.uri.split(",")[1], "base64");
      return fs.readFileSync(confinedPath(root, dir, decodeURIComponent(b.uri)));
    });
  }
  return { json, bins, dir, root };
}

// glTF 2.0 §3.11: a `normalized` integer accessor maps to [0, 1] (unsigned) or
// [-1, 1] (signed, max(c / MAX, -1)). TEXCOORD_0 as UNSIGNED_BYTE/SHORT is
// legal and common in quantized exports; read raw, a UV of 255 samples the
// palette at u = 255 (wrapped to 0) instead of 1.
const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

export function accessor(gltf, idx) {
  const { json, bins } = gltf;
  const a = json.accessors[idx];
  const bv = json.bufferViews[a.bufferView];
  const [Ctor, csz] = COMP[a.componentType];
  const n = NUM[a.type];
  const base = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const bin = bins[bv.buffer];
  const out = new Float32Array(a.count * n);
  const stride = bv.byteStride || csz * n;
  const max = a.normalized ? NORM[a.componentType] : 0;
  if (a.normalized && !max) throw new Error(`accessor ${idx}: normalized needs a byte or short component type`);
  for (let i = 0; i < a.count; i++) {
    const view = new Ctor(bin.buffer, bin.byteOffset + base + i * stride, n);
    for (let j = 0; j < n; j++) out[i * n + j] = max ? Math.max(view[j] / max, -1) : view[j];
  }
  return { data: out, n, count: a.count };
}

// Compose the world transform of a node chain (translation/rotation/scale or a
// matrix). Quaternius rigs are shallow, but ignoring transforms would scatter
// parts, so this walks the scene graph properly.
function nodeMatrix(node) {
  if (node.matrix) return node.matrix.slice();
  const t = node.translation || [0, 0, 0], r = node.rotation || [0, 0, 0, 1], s = node.scale || [1, 1, 1];
  const [x, y, z, w] = r;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}
function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
function xform(m, p) {
  return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
          m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
          m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
}
// A normal transforms by the inverse-transpose of the upper 3x3, not by the
// matrix itself: under a non-uniform scale (a box squashed to a wall) the plain
// matrix tilts a slanted face's normal toward the stretched axis. The cofactor
// matrix is det * inverse-transpose; the caller normalises, so only det's SIGN
// matters (a mirrored node must not flip its normals inward). For a rotation
// with uniform scale the cofactor is parallel to the matrix: same direction.
export function xformDir(m, p) {
  const a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9], g = m[2], h = m[6], k = m[10];
  const c00 = e * k - f * h, c01 = f * g - d * k, c02 = d * h - e * g;
  const c10 = c * h - b * k, c11 = a * k - c * g, c12 = b * g - a * h;
  const c20 = b * f - c * e, c21 = c * d - a * f, c22 = a * e - b * d;
  const s = a * c00 + b * c01 + c * c02 < 0 ? -1 : 1;
  return [s * (c00 * p[0] + c01 * p[1] + c02 * p[2]),
          s * (c10 * p[0] + c11 * p[1] + c12 * p[2]),
          s * (c20 * p[0] + c21 * p[1] + c22 * p[2])];
}

// The importer's per-node handle on xformDir: `mirrored` (negative determinant)
// tells the caller to swap triangle winding back to front faces. At zero
// determinant the cofactors still transform oriented surface area, so a
// flattened plane keeps a usable normal.
function normalTransform(m) {
  const a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9], g = m[2], h = m[6], k = m[10];
  const det = a * (e * k - f * h) + b * (f * g - d * k) + c * (d * h - e * g);
  return { mirrored: det < 0, apply: (p) => xformDir(m, p) };
}

// Load a material's base colour, and — when it points at a texture — the decoded
// pixels so a vertex can be tinted by its UV (the low-poly palette convention).
function materialColour(gltf, matIdx, images) {
  const { json, dir, root } = gltf;
  const m = json.materials && json.materials[matIdx];
  const pbr = (m && m.pbrMetallicRoughness) || {};
  const factor = pbr.baseColorFactor || [0.75, 0.75, 0.75, 1];
  let tex = null;
  if (pbr.baseColorTexture && json.textures) {
    try {
      const t = json.textures[pbr.baseColorTexture.index];
      const img = json.images[t.source];
      if (img && img.uri && !img.uri.startsWith("data:") && /\.png$/i.test(img.uri)) {
        const file = confinedPath(root, dir, decodeURIComponent(img.uri));
        if (!images.has(file)) {
          // The decoded palette is read-only: material factors apply only to
          // vertex colours below. Cache failed reads too, for factor fallback.
          images.set(file, null);
          images.set(file, decodePNG(fs.readFileSync(file)));
        }
        tex = images.get(file);
      }
      // JPG and embedded images are skipped — factor colour is used instead.
    } catch (_) { tex = null; }
  }
  return { factor, tex };
}

function importFile(file, opts) {
  const gltf = parseGLTF(file, opts && opts.root);
  const { json } = gltf;
  const pos = [], nrm = [], col = [], idx = [];
  // A model owns its material/image caches. Distinct factors share immutable
  // pixels, while the next file starts fresh even when it uses the same URI.
  const materials = new Map(), images = new Map();

  const walk = (nodeIdx, parent) => {
    const node = json.nodes[nodeIdx];
    const world = mul(parent, nodeMatrix(node));
    if (node.mesh != null) {
      const normal = normalTransform(world);
      for (const prim of json.meshes[node.mesh].primitives) {
        if (prim.mode != null && prim.mode !== 4) continue;   // triangles only
        const P = accessor(gltf, prim.attributes.POSITION);
        const N = prim.attributes.NORMAL != null ? accessor(gltf, prim.attributes.NORMAL) : null;
        const UV = prim.attributes.TEXCOORD_0 != null ? accessor(gltf, prim.attributes.TEXCOORD_0) : null;
        if (!materials.has(prim.material))
          materials.set(prim.material, materialColour(gltf, prim.material, images));
        const { factor, tex } = materials.get(prim.material);
        const I = accessor(gltf, prim.indices);
        // Emit only the vertices THIS primitive references. A kit GLB shares one
        // POSITION accessor across its primitives (one per material), so copying
        // the accessor whole per primitive baked every vertex once per material:
        // the 41 Racing Kit models carried 53,995 vertices for 15,822 referenced
        // (k_grandstandcoveredround 11,425 for 2,387; measured 2026-10-02). The
        // game's compaction hid the waste on the GPU, the pack and an instanced
        // upload did not. `remap` is source index -> local index, in first-use
        // order, so the output is deterministic for a given file. Missing
        // NORMAL instead splits corners: glTF requires implicit flat normals.
        const base = pos.length / 3, firstIndex = idx.length;
        const remap = new Map();
        const local = [];
        for (let i = 0; i < I.count; i++) {
          const src = I.data[i];
          let li = N ? remap.get(src) : undefined;
          if (li === undefined) { li = local.length; remap.set(src, li); local.push(src); }
          idx.push(base + li);
        }
        for (const i of local) {
          const wp = xform(world, [P.data[i * 3], P.data[i * 3 + 1], P.data[i * 3 + 2]]);
          pos.push(wp[0], wp[1], wp[2]);
          if (N) { const wn = normal.apply([N.data[i * 3], N.data[i * 3 + 1], N.data[i * 3 + 2]]);
            const l = Math.hypot(wn[0], wn[1], wn[2]) || 1; nrm.push(wn[0] / l, wn[1] / l, wn[2] / l); }
          else nrm.push(0, 0, 0);
          if (tex && UV) {
            // Nearest-sample the palette; low-poly UVs point at solid regions so
            // nearest is exact and avoids bleeding between palette cells.
            const u = UV.data[i * 2] - Math.floor(UV.data[i * 2]);
            const v = UV.data[i * 2 + 1] - Math.floor(UV.data[i * 2 + 1]);
            const px = Math.min(tex.w - 1, Math.floor(u * tex.w));
            const py = Math.min(tex.h - 1, Math.floor(v * tex.h));
            const o = (py * tex.w + px) * 4;
            col.push(tex.rgba[o] / 255 * factor[0], tex.rgba[o + 1] / 255 * factor[1], tex.rgba[o + 2] / 255 * factor[2]);
          } else col.push(factor[0], factor[1], factor[2]);
        }
        // Reflections reverse geometric winding; restore front faces before
        // deriving implicit flat normals on the independent emitted corners.
        for (let t = firstIndex; t < idx.length; t += 3) {
          if (normal.mirrored) [idx[t+1], idx[t+2]] = [idx[t+2], idx[t+1]];
          if (N) continue;
          const [a,b,c] = idx.slice(t,t+3).map(i => i*3);
          const u = [0,1,2].map(k => pos[b+k]-pos[a+k]), v = [0,1,2].map(k => pos[c+k]-pos[a+k]);
          const face = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
          const len = Math.hypot(...face) || 1;
          for (const off of [a,b,c]) for (let k=0;k<3;k++) nrm[off+k] = face[k]/len;
        }
      }
    }
    for (const c of node.children || []) walk(c, world);
  };
  const scene = json.scenes[json.scene || 0];
  for (const n of scene.nodes) walk(n, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  if (!pos.length || !idx.length) throw new Error("no triangle geometry");

  // Normalise: centre on the ground footprint (x/z centred, y min at 0), then
  // scale so the model is --height metres tall — or, for a KIT whose pieces
  // must keep their relative sizes (a grandstand beside a cone), by a uniform
  // --scale (metres per source unit; measured 2026-10-01: Kenney's Racing Kit is
  // a toy scale, a 1.49-unit car and 0.9–1.4-unit grandstands, so ×5 lands
  // 4.5–7 m stands). --height wins when both are given. Pack authors use every
  // unit convention going, so an un-normalised import lands the wrong size or buried.
  let mnx = 1e9, mny = 1e9, mnz = 1e9, mxx = -1e9, mxy = -1e9, mxz = -1e9;
  for (let i = 0; i < pos.length; i += 3) {
    mnx = Math.min(mnx, pos[i]); mxx = Math.max(mxx, pos[i]);
    mny = Math.min(mny, pos[i + 1]); mxy = Math.max(mxy, pos[i + 1]);
    mnz = Math.min(mnz, pos[i + 2]); mxz = Math.max(mxz, pos[i + 2]);
  }
  const cx = (mnx + mxx) / 2, cz = (mnz + mxz) / 2;
  const rawH = Math.max(1e-4, mxy - mny);
  const s = opts.height ? opts.height / rawH : (opts.scale > 0 ? opts.scale : 1);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = (pos[i] - cx) * s; pos[i + 1] = (pos[i + 1] - mny) * s; pos[i + 2] = (pos[i + 2] - cz) * s;
  }
  return { pos, nrm, col, idx,
           sizeM: [+((mxx - mnx) * s).toFixed(2), +(rawH * s).toFixed(2), +((mxz - mnz) * s).toFixed(2)] };
}


/** The pack id of a model file: the prefix plus its sanitised basename (no directory). */
export const modelId = (file, prefix = "") =>
  prefix + path.basename(file).replace(/\.(glb|gltf)$/i, "").replace(/[^a-z0-9_-]/gi, "_").toLowerCase();

/**
 * Ids that more than one file maps to, as [id, files] pairs in file order. Two `chair.glb` in different
 * subdirectories share an id, and the later write used to overwrite the earlier in filesystem order.
 * @param {string[]} files model paths
 * @param {string} [prefix]
 */
export function idCollisions(files, prefix = "") {
  const byId = new Map();
  for (const f of files) {
    const id = modelId(f, prefix);
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(f);
  }
  return [...byId].filter(([, list]) => list.length > 1);
}

const walkDir = (dir) => walkSource(dir, { match: (name) => /\.(glb|gltf)$/i.test(name) });

const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };

function main() {
  const dir = process.argv[2];
  if (!dir || dir.startsWith("--")) {
    console.error("usage: node tools/gen/import-models.mjs <dir> [--mat CONCRETE] [--height 12 | --scale 5] [--prefix q_] [--max-verts 40000]");
    process.exit(1);
  }
  const matName = (arg("--mat", "CONCRETE")).toUpperCase();
  if (!(matName in MAT)) { console.error(`--mat must be one of ${Object.keys(MAT)}`); process.exit(1); }
  // A non-numeric value used to fail open: `--max-verts abc` turned the cap off (nv > NaN is false) and
  // `--height`/`--scale abc` silently fell back to 0. Refuse it, naming the flag (exit 2).
  const num = (flag, d) => {
    const raw = arg(flag, d), v = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(v) || v < 0) {
      console.error(`${flag} must be a finite non-negative number, got ${JSON.stringify(raw)}`);
      process.exit(2);
    }
    return v;
  };
  const height = num("--height", "0");
  const scale = num("--scale", "0");   // uniform metres per source unit (--height wins)
  const prefix = arg("--prefix", "");
  if (!PREFIX_RE.test(prefix)) { console.error("--prefix may hold only letters, digits, _ and -"); process.exit(1); }
  const maxVerts = num("--max-verts", "40000");

  const srcRoot = path.resolve(dir);
  const files = walkDir(srcRoot).sort();
  if (!files.length) { console.error(`no .glb/.gltf under ${dir}`); process.exit(1); }
  const clash = idCollisions(files, prefix);
  if (clash.length) {
    for (const [id, paths] of clash) {
      console.error(`import-models: id "${id}" comes from ${paths.length} files: ${paths.map((f) => path.relative(srcRoot, f)).join(", ")}`);
    }
    console.error("import-models: rename one of each pair (ids are file basenames); nothing was imported");
    return 1;
  }
  console.log(`found ${files.length} model file(s)`);

  fs.mkdirSync(path.join(PACK, "models"), { recursive: true });
  const manFile = path.join(PACK, "manifest.json");
  const man = fs.existsSync(manFile) ? JSON.parse(fs.readFileSync(manFile, "utf8"))
                                     : { version: 1, materials: null, models: {}, env: {}, credits: [] };
  man.models = man.models || {};

  const rows = [];
  for (const f of files) {
    const id = modelId(f, prefix);
    try {
      const mesh = importFile(f, { height, scale, root: srcRoot });
      const nv = mesh.pos.length / 3;
      if (nv > maxVerts) { rows.push({ id, verts: nv, skipped: `over --max-verts ${maxVerts}` }); continue; }
      const buf = writeAX26(mesh, MAT[matName]);
      const rel = path.join("models", `${id}.bin`).split(path.sep).join("/");
      fs.writeFileSync(confinedPath(path.join(PACK, "models"), PACK, rel), buf);
      man.models[id] = { file: rel, verts: nv, tris: mesh.idx.length / 3, mat: matName,
        sizeM: mesh.sizeM, source: arg("--source", "quaternius (CC0)"),
        licence: "CC0", author: arg("--author", "Quaternius"),
        md5: crypto.createHash("md5").update(buf).digest("hex") };
      rows.push({ id, verts: nv, tris: mesh.idx.length / 3, sizeM: mesh.sizeM.join("x"),
        placed20x: nv * 20, verdict: nv * 20 > 300000 ? "TOO HEAVY" : nv * 20 > 80000 ? "heavy" : "fine" });
    } catch (e) { rows.push({ id, skipped: e.message }); }
  }
  fs.writeFileSync(manFile, JSON.stringify(man, null, 2) + "\n");
  console.table(rows);
  const ok = rows.filter((r) => !r.skipped).length;
  console.log(`imported ${ok}/${files.length} -> assets/pack/models/`);
  const code = importExitCode(rows);
  if (code) console.error(`import-models: none of the ${files.length} model file(s) imported; see the skipped reasons above`);
  return code;
}

/**
 * Exit status for an import run. A partial import exits 0: a pack is dozens of
 * models and one unsupported file is skipped with its reason in the table, the
 * rest still ship. An import where every file was skipped (unsupported, over
 * --max-verts, or a parse error) exits 2, so the workflow stops before it
 * commits a pack that gained nothing.
 * @param {{ skipped?: string }[]} rows one row per model file found
 */
export function importExitCode(rows) {
  const list = rows || [];
  return list.length && list.every((r) => r.skipped) ? 2 : 0;
}

if (isMain(import.meta.url)) process.exitCode = main();
