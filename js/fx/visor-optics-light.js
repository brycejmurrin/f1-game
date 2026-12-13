/* Apex 26 — VisorLight: the light model on the inside of the HELMET visor (#9278 m2, carved from js/fx/visor-optics.js).
 *
 * The lighting→visor mapping (lightMap: sun glint, ghost, rays, Fresnel rim, lamp glints, fringe, haze), the source
 * visibility it rays against the cockpit halo and the track's binned occluders, the smoothed coverage records, and the
 * shared light field Droplets reads for water highlights. Pure apart from its pools and caches; no DOM and no settings.
 * VisorOptics (the shell: DOM, cadence, paint) re-exports lightMap / lightField / sunFacing / lampAdapt / MAX_GLINTS /
 * peekGlintPool / peekCoverage under their old names; tests/unit/visor-optics.test.mjs pins lightMap and lightField. */
const VisorLight = (function () {
  "use strict";

  const MAX_GLINTS = 8;              // the brightest lamps in view
  const LAMP_GAIN = 1.5;             // glint = GAIN·√(energy/d²)·beam: a Bahrain flood (12 000) at 50 m saturates, a Monaco soffit (40) at 10 m ≈ 0.9
  // An eye adapted to daylight sees a lamp's reflection against the light already in the scene, not against black:
  // glints scale by 1/(1 + ADAPT·max(0, daylight − DARK)). Night (moon key + sky ≈ 0.14) keeps every glint; a dusk
  // sky (≈ 0.95) keeps ≈ 0.3 — eight pit-lane lamps at full night strength washed the dusk view amber (A·W46).
  const LAMP_ADAPT = 3, LAMP_DARK = 0.2;
  const LIGHT_STRIDE = 15;           // gfx.js §frame: [x,y,z, r,g,b, rad, dirX,dirY,dirZ, cosInner,cosOuter, bleed, volW, glareW]
  // The visibility counters VisorOptics.stats() reports (the shell owns the paint counters).
  const _stats = { msVisibility: 0, visibilityRays: 0, visibilityCandidates: 0 };
  const _tmpSun = [0, 0, 0], _sunRgb = [0, 0, 0], _glintBuf = [], _glintCandPool = [];
  const glintSort = (a, b) => b.k - a.k;
  const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);   // V8 allocates on 3-arg Math.hypot (#7478)
  const _sunOut = { x: 0, y: 0, k: 0, r: 0, rgb: [0, 0, 0] };
  const _ghostOut = { x: 0, y: 0, k: 0, r: 0, rgb: [0, 0, 0] };
  const _raysOut = { x: 0, y: 0, k: 0, len: 0, rgb: [0, 0, 0], short: false };
  const _rimOut = { k: 0, dx: 0, dy: 0, rgb: [0, 0, 0] };
  const _glintOutPool = Array.from({ length: MAX_GLINTS }, () => ({ x: 0, y: 0, k: 0, r: 0, rgb: [0, 0, 0], beam: null, star: null }));
  const _beamOutPool = Array.from({ length: MAX_GLINTS }, () => ({ dx: 0, dy: 0, len: 0, k: 0 }));
  const _starOutPool = Array.from({ length: MAX_GLINTS }, () => ({ len: 0, k: 0, short: false }));
  const _mapOut = { sun: null, ghost: null, rays: null, rim: null, glints: [], fringe: 0, haze: 0, bloom: 0 };
  function resetMapOut() {
    _mapOut.sun = _mapOut.ghost = _mapOut.rays = _mapOut.rim = null;
    _mapOut.glints.length = 0;
    _mapOut.fringe = _mapOut.haze = 0;
    _mapOut.bloom = 0;
  }
  function copySpot(s) {
    if (!s) return null;
    const spot = { x: s.x, y: s.y, k: s.k, r: s.r, rgb: s.rgb.slice() };
    if (s.len != null) { spot.len = s.len; spot.short = s.short; }
    if (s.dx != null) { spot.dx = s.dx; spot.dy = s.dy; }
    return spot;
  }
  function copyGlint(g) {
    const dst = { x: g.x, y: g.y, k: g.k, r: g.r, rgb: g.rgb.slice(), beam: null, star: null };
    if (g.beam) dst.beam = { dx: g.beam.dx, dy: g.beam.dy, len: g.beam.len, k: g.beam.k };
    if (g.star) dst.star = { len: g.star.len, k: g.star.k, short: !!g.star.short };
    return dst;
  }
  function exportLightMap(out) {
    return { sun: copySpot(out.sun), ghost: copySpot(out.ghost), rays: copySpot(out.rays),
      rim: out.rim ? { k: out.rim.k, dx: out.rim.dx, dy: out.rim.dy, rgb: out.rim.rgb.slice() } : null,
      glints: out.glints.map(copyGlint), fringe: out.fringe, haze: out.haze, bloom: out.bloom };
  }
  function copyLightMap(m) {
    const glints = m.glints.map((g) => {
      const dst = { x: g.x, y: g.y, k: g.k, r: g.r, rgb: g.rgb.slice(), beam: null, star: null };
      if (g.beam) dst.beam = { ...g.beam };
      if (g.star) dst.star = { ...g.star };
      return dst;
    });
    return { sun: copySpot(m.sun), ghost: copySpot(m.ghost), rays: copySpot(m.rays), rim: copySpot(m.rim),
      glints, fringe: m.fringe, haze: m.haze, bloom: m.bloom };
  }
  const _basis = { fwd: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0] };
  // CPU halo geometry is retained once when the cockpit mesh is built. Its actual draw matrix is published
  // before Droplets.tick; no depth readback, screen-space pillar guess or duplicate cockpit rig is needed.
  const _cockpitBlocker = { triangles: null, positions: null, indices: null, nodes: null, bounds: null, inverse: new Float32Array(12) };
  let _rayStack = new Int32Array(64);
  const _occluderMatrix = new Float32Array(16);
  let _occluderGeometry = null;
  const _rayOrigin = [0, 0, 0], _rayDirection = [0, 0, 0];
  let _cockpitBlocked = false;

  const clampTo = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lum = (c) => (c ? 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] : 0);

  /** The cockpit halo's ray blocker for this draw. Returns a bitmask of what the shell must redo: bit 0 (1) =
   *  repaint (settings dirty), bit 1 (2) = paint now (cadence reset). 0 = nothing changed; 1 = the same geometry
   *  under a moved matrix; 3 = a new geometry, or the blocker dropped (cleared or singular) after one was set. */
  function setOccluder(geometry, matrix) {
    const was = _cockpitBlocked;
    _cockpitBlocked = false;
    if (!geometry || !(geometry.triangles?.length >= 9 || (geometry.positions?.length >= 9 && geometry.indices?.length >= 3)) || !geometry.bounds || !matrix) {
      dropOccluder();
      return was ? 3 : 0;
    }
    // Invert the affine model transform once per draw. Preserve ray parameters even for scaled geometry.
    const a = matrix[0], b = matrix[4], c = matrix[8], d = matrix[1], e = matrix[5], f = matrix[9],
      g = matrix[2], h = matrix[6], i = matrix[10];
    const det = a * (e * i - f * h) + b * (f * g - d * i) + c * (d * h - e * g);
    if (!Number.isFinite(det) || Math.abs(det) < 1e-10) {
      dropOccluder();
      return was ? 3 : 0;
    }
    const sameGeometry = geometry === _occluderGeometry, geometryChanged = !was || !sameGeometry;
    let matrixChanged = false;
    for (let j = 0; j < 16; j++) {
      if (_occluderMatrix[j] !== matrix[j]) matrixChanged = true;
      _occluderMatrix[j] = matrix[j];
    }
    _occluderGeometry = geometry;
    const flags = (geometryChanged ? 2 : 0) | (geometryChanged || matrixChanged ? 1 : 0);
    // unblock() keeps the geometry, matrix and inverse: a cockpit or hood frame re-sets the same blocker each draw
    // after tick() unblocked it, so only a new geometry or a moved matrix pays for the inverse (#11671 C1b).
    if (sameGeometry && !matrixChanged) { _cockpitBlocked = true; return flags; }
    const inv = _cockpitBlocker.inverse, k = 1 / det;
    inv[0] = (e * i - f * h) * k; inv[1] = (c * h - b * i) * k; inv[2] = (b * f - c * e) * k;
    inv[4] = (f * g - d * i) * k; inv[5] = (a * i - c * g) * k; inv[6] = (c * d - a * f) * k;
    inv[8] = (d * h - e * g) * k; inv[9] = (b * g - a * h) * k; inv[10] = (a * e - b * d) * k;
    for (let row = 0; row < 12; row += 4)
      inv[row + 3] = -(inv[row] * matrix[12] + inv[row + 1] * matrix[13] + inv[row + 2] * matrix[14]);
    _cockpitBlocker.triangles = geometry.triangles; _cockpitBlocker.bounds = geometry.bounds;
    _cockpitBlocker.positions = geometry.positions; _cockpitBlocker.indices = geometry.indices; _cockpitBlocker.nodes = geometry.nodes;
    if (geometry.nodes && geometry.nodes.length / 10 > _rayStack.length) _rayStack = new Int32Array(geometry.nodes.length / 10);
    _cockpitBlocked = true;
    return flags;
  }
  // A null or singular call releases the last mesh's CPU arrays (#11671 C2); unblock() keeps them for the reuse above.
  function dropOccluder() {
    _occluderGeometry = null;
    _cockpitBlocker.triangles = _cockpitBlocker.positions = _cockpitBlocker.indices = _cockpitBlocker.nodes = _cockpitBlocker.bounds = null;
  }
  function unblock() { _cockpitBlocked = false; }
  function occluder() { return _cockpitBlocked ? _cockpitBlocker : null; }

  /** The live scene object sceneFromG refills each frame; worldIndex never bins in place for it. */
  const _sceneLive = {};
  Object.defineProperties(_sceneLive, {
    eye: { value: null, writable: true, enumerable: true, configurable: true },
    tgt: { value: null, writable: true, enumerable: true, configurable: true },
    fov: { value: 0, writable: true, enumerable: true, configurable: true },
    roll: { value: 0, writable: true, enumerable: true, configurable: true },
    sunDir: { value: null, writable: true, enumerable: true, configurable: true },
    sunColor: { value: null, writable: true, enumerable: true, configurable: true },
    exposure: { value: 1, writable: true, enumerable: true, configurable: true },
    ambientSky: { value: null, writable: true, enumerable: true, configurable: true },
    lights: { value: null, writable: true, enumerable: true, configurable: true },
    tailStart: { value: 0, writable: true, enumerable: true, configurable: true },
    floodEmit: { value: 0, writable: true, enumerable: true, configurable: true },
    fogDensity: { value: 0, writable: true, enumerable: true, configurable: true },
    fogHeight: { value: 0, writable: true, enumerable: true, configurable: true },
    track: { value: null, writable: true, enumerable: false, configurable: true },
    occluder: { value: null, writable: true, enumerable: false, configurable: true },
  });

  function rayBox(bounds, offset, maxT) {
    let near = 0, far = maxT;
    for (let axis = 0; axis < 3; axis++) {
      const o = _rayOrigin[axis], d = _rayDirection[axis];
      if (Math.abs(d) < 1e-10) {
        if (o < bounds[offset + axis] || o > bounds[offset + axis + 3]) return false;
      } else {
        const t0 = (bounds[offset + axis] - o) / d, t1 = (bounds[offset + axis + 3] - o) / d;
        near = Math.max(near, Math.min(t0, t1)); far = Math.min(far, Math.max(t0, t1));
        if (near > far) return false;
      }
    }
    return true;
  }
  function rayTriangle(p, a, b, c, maxT) {
    const o = _rayOrigin, ray = _rayDirection;
    const ex = p[b] - p[a], ey = p[b + 1] - p[a + 1], ez = p[b + 2] - p[a + 2];
    const fx = p[c] - p[a], fy = p[c + 1] - p[a + 1], fz = p[c + 2] - p[a + 2];
    const px = ray[1] * fz - ray[2] * fy, py = ray[2] * fx - ray[0] * fz, pz = ray[0] * fy - ray[1] * fx;
    const det = ex * px + ey * py + ez * pz;
    if (Math.abs(det) < 1e-10) return false;
    const tx = o[0] - p[a], ty = o[1] - p[a + 1], tz = o[2] - p[a + 2];
    const u = (tx * px + ty * py + tz * pz) / det;
    if (u < 0 || u > 1) return false;
    const qx = ty * ez - tz * ey, qy = tz * ex - tx * ez, qz = tx * ey - ty * ex;
    const v = (ray[0] * qx + ray[1] * qy + ray[2] * qz) / det;
    if (v < 0 || u + v > 1) return false;
    const t = (fx * qx + fy * qy + fz * qz) / det;
    return t > 1e-6 && t < maxT - 1e-6;
  }
  function cockpitBlocks(scene, dx, dy, dz, maxT) {
    const blocker = scene.occluder;
    if (!blocker) return false;
    const inv = blocker.inverse, eye = scene.eye;
    for (let axis = 0; axis < 3; axis++) {
      const r = axis * 4;
      _rayOrigin[axis] = inv[r] * eye[0] + inv[r + 1] * eye[1] + inv[r + 2] * eye[2] + inv[r + 3];
      _rayDirection[axis] = inv[r] * dx + inv[r + 1] * dy + inv[r + 2] * dz;
    }
    if (!rayBox(blocker.bounds, 0, maxT)) return false;
    if (blocker.nodes && blocker.positions && blocker.indices) {
      const nodes = blocker.nodes, indices = blocker.indices, positions = blocker.positions;
      let top = 1; _rayStack[0] = 0;
      while (top) {
        const n = _rayStack[--top] * 10;
        if (!rayBox(nodes, n, maxT)) continue;
        const count = nodes[n + 9] | 0;
        if (count) {
          const start = nodes[n + 8] | 0;
          for (let t = start; t < start + count; t++) {
            const j = t * 3;
            if (rayTriangle(positions, indices[j] * 3, indices[j + 1] * 3, indices[j + 2] * 3, maxT)) return true;
          }
        } else { _rayStack[top++] = nodes[n + 6]; _rayStack[top++] = nodes[n + 7]; }
      }
      return false;
    }
    const triangles = blocker.triangles;
    if (triangles) for (let n = 0; n + 8 < triangles.length; n += 9)
      if (rayTriangle(triangles, n, n + 3, n + 6, maxT)) return true;
    return false;
  }
  // The track's binned occluder index (#7885: the build defers the binning). A live frame never
  // bins in place: tick() warms it a slice per paint, and until then only the cockpit occludes.
  // A photo's snapshot scene bins it to the end, so a capture keeps exact world occlusion.
  function worldIndex(scene) {
    const held = scene.track && scene.track._lightOccluders;
    if (!held || !held.boxes?.length) return null;
    if (held.cells !== null) return held;   // binned (or a caller-made index)
    return scene === _sceneLive || typeof TrackGeom === "undefined" ? null : TrackGeom.lightIndexReady(held);
  }
  const _bins = new WeakMap();   // deferred index -> its part-done binning
  function warmWorld(held, ms) {
    let bins = _bins.get(held);
    if (!bins) _bins.set(held, bins = TrackGeom.lightBinSteps(held.boxes));
    const t0 = performance.now();
    for (;;) {
      const r = bins.next();
      if (r.done) { _bins.delete(held); if (held.cells === null) Object.assign(held, r.value); return; }
      if (performance.now() - t0 >= ms) return;
    }
  }
  function sourceBlocked(scene, dx, dy, dz, maxT) {
    _stats.visibilityRays++;
    if (cockpitBlocks(scene, dx, dy, dz, maxT)) return true;
    return !!(worldIndex(scene) && TrackGeom.lightBlocked(scene.track, scene.eye, dx, dy, dz, maxT));
  }
  const _expandedBounds = new Float64Array(6);
  function coneBox(bounds, radius, maxT) {
    const distance = len3((bounds[0] + bounds[3]) * 0.5 - _rayOrigin[0],
      (bounds[1] + bounds[4]) * 0.5 - _rayOrigin[1], (bounds[2] + bounds[5]) * 0.5 - _rayOrigin[2]);
    const extent = len3(bounds[3] - bounds[0], bounds[4] - bounds[1], bounds[5] - bounds[2]) * 0.5;
    const length = len3(_rayDirection[0], _rayDirection[1], _rayDirection[2]);
    if (radius >= length) return true;
    const margin = radius * Math.min(maxT, (distance + extent) / Math.max(1e-6, length - radius));
    for (let i = 0; i < 3; i++) { _expandedBounds[i] = bounds[i] - margin; _expandedBounds[i + 3] = bounds[i + 3] + margin; }
    return rayBox(_expandedBounds, 0, maxT);
  }
  function possibleOcclusion(scene, dx, dy, dz, maxT, radius) {
    const b = scene.occluder, eye = scene.eye;
    if (b) {
      const inv = b.inverse;
      let stretch = 0;
      for (let axis = 0; axis < 3; axis++) {
        const r = axis * 4;
        _rayOrigin[axis] = inv[r] * eye[0] + inv[r + 1] * eye[1] + inv[r + 2] * eye[2] + inv[r + 3];
        _rayDirection[axis] = inv[r] * dx + inv[r + 1] * dy + inv[r + 2] * dz;
        stretch += inv[r] * inv[r] + inv[r + 1] * inv[r + 1] + inv[r + 2] * inv[r + 2];
      }
      // Frobenius norm bounds any affine stretch, so this early-out cannot clip a real disk intersection.
      if (coneBox(b.bounds, radius * Math.sqrt(stretch), maxT)) return true;
    }
    const world = worldIndex(scene);
    if (!world || !world.bounds) return false;
    _rayOrigin[0] = eye[0]; _rayOrigin[1] = eye[1]; _rayOrigin[2] = eye[2];
    _rayDirection[0] = dx; _rayDirection[1] = dy; _rayDirection[2] = dz;
    return coneBox(world.bounds, radius, maxT);
  }
  // Fixed disk samples: a solar half-angle of 0.266 degrees, and a nominal 0.15m lamp aperture.
  // This is bounded source-coverage sampling, not a full optical simulation. Low keeps one centre ray.
  const DISK = [[0, 0], [-0.85, 0], [0.85, 0], [0, -0.85], [0, 0.85], [-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]];
  // A perpendicular disk around the source direction, independent of camera roll: right is horizontal, and
  // up = dir × right / |dir| = (dy·rz, dz·rx − dx·rz, −dy·rx) / d stays perpendicular at every elevation (#10661 F1).
  const _disk = { rx: 1, rz: 0, ux: 0, uy: 1, uz: 0 };
  function diskBasis(dx, dy, dz) {
    const d = len3(dx, dy, dz) || 1;
    let rx = -dz, rz = dx;
    const rl = Math.hypot(rx, rz);
    if (rl < 1e-6) { rx = 1; rz = 0; } else { rx /= rl; rz /= rl; }
    _disk.rx = rx; _disk.rz = rz;
    _disk.ux = dy * rz / d; _disk.uy = (dz * rx - dx * rz) / d; _disk.uz = -dy * rx / d;
    return _disk;
  }
  function sourceVisibility(scene, dx, dy, dz, maxT, radius, samples) {
    if ((!scene.occluder && !scene.track?._lightOccluders) || !possibleOcclusion(scene, dx, dy, dz, maxT, radius)) return 1;
    const started = typeof performance !== "undefined" && performance.now ? performance.now() : 0;
    const count = samples >= 9 ? 9 : samples >= 5 ? 5 : 1;
    const { rx, rz, ux, uy, uz } = diskBasis(dx, dy, dz);
    let visible = 0;
    for (let i = 0; i < count; i++) {
      const x = DISK[i][0] * radius, y = DISK[i][1] * radius;
      if (!sourceBlocked(scene, dx + rx * x + ux * y, dy + uy * y, dz + rz * x + uz * y, maxT)) visible++;
    }
    if (started) _stats.msVisibility += performance.now() - started;
    return visible / count;
  }
  // Bounded records keyed by source coordinates, never culled-list rank. Fully hidden sources snap to zero
  // immediately; smoothing only softens partially covered samples and cannot trail glare through a blocker.
  const _coverage = Array.from({ length: 9 }, () => ({ x: NaN, y: 0, z: 0, value: 1, age: -1 }));
  let _coverageEpoch = 0;
  function smoothCoverage(raw, x, y, z, dt, smooth) {
    if (!smooth) return raw;
    let slot = null, oldest = _coverage[0];
    for (const rec of _coverage) {
      if (rec.age >= 0 && rec.x === x && rec.y === y && rec.z === z) { slot = rec; break; }
      if (rec.age < oldest.age) oldest = rec;
    }
    if (!slot) {
      if (raw <= 0) return raw;
      slot = oldest; slot.x = x; slot.y = y; slot.z = z; slot.value = raw;
    }
    const v = raw <= 0 || raw >= 1 || !(dt > 0) ? raw : slot.value + (raw - slot.value) * (1 - Math.exp(-Math.min(dt, 0.1) * 30));
    slot.value = v; slot.age = _coverageEpoch;
    return v;
  }
  function resetCoverage() { for (const rec of _coverage) rec.age = -1; }

  // Shared analytical lighting for water highlights: normalized screen positions and radius/minDim.
  // Slots and RGB arrays are reused; consumers read once per water paint and never read scene pixels.
  const _lightField = { active: false, width: 0, height: 0, count: 0, revision: 0,
    ambient: [0, 0, 0], ambientStrength: 0,
    sources: Array.from({ length: 9 }, () => ({ x: 0, y: 0, r: 0, k: 0, rgb: [0, 0, 0] })) };
  function lightField() { return _lightField; }
  function clearLightField() {
    if (_lightField.active || _lightField.count) _lightField.revision++;
    _lightField.active = false; _lightField.count = 0; _lightField.ambientStrength = 0;
    _lightField.ambient[0] = _lightField.ambient[1] = _lightField.ambient[2] = 0;
  }
  function publishLightField(m, scene, w, h) {
    const f = _lightField, base = Math.max(1, Math.min(w, h));
    f.active = true; f.width = w; f.height = h; f.count = 0; f.revision++;
    const exp = scene.exposure > 0 ? scene.exposure : 1, amb = scene.ambientSky;
    f.ambientStrength = clampTo(lum(amb) * exp, 0, 1);
    for (let i = 0; i < 3; i++) f.ambient[i] = clampTo((amb ? amb[i] : 0) * exp, 0, 1);
    for (let i = -1; i < m.glints.length && f.count < f.sources.length; i++) {
      const source = i < 0 ? m.sun : m.glints[i];
      if (!source || !(source.k > 0)) continue;
      const dst = f.sources[f.count++];
      dst.x = source.x / w; dst.y = source.y / h; dst.r = source.r / base; dst.k = source.k;
      for (let c = 0; c < 3; c++) dst.rgb[c] = source.rgb[c] / 255;
    }
  }

  // ---------- camera (pure) ----------

  // `roll` (G.camRoll, rad) tilts the basis as game.js's view matrix does (#5018).
  function camBasis(eye, tgt, out, roll) {
    const o = out || { fwd: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0] };
    let fx = tgt[0] - eye[0], fy = tgt[1] - eye[1], fz = tgt[2] - eye[2];
    const fl = len3(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
    // right = fwd × worldUp; up = right × fwd  (+Y up; a straight-down look keeps the last right)
    let rx = -fz, rz = fx;
    const rl = Math.hypot(rx, rz);
    if (rl > 1e-6) { rx /= rl; rz /= rl; } else { rx = o.right[0]; rz = o.right[2]; }
    o.fwd[0] = fx; o.fwd[1] = fy; o.fwd[2] = fz;
    o.right[0] = rx; o.right[1] = 0; o.right[2] = rz;
    o.up[0] = -rz * fy; o.up[1] = rz * fx - rx * fz; o.up[2] = rx * fy;
    const sr = roll ? Math.sin(roll) : 0;
    if (sr && rl > 1e-6) {
      const ux = rx * sr, uz = rz * sr;                                  // u = worldUp + right·sin(roll)
      let sx = fy * uz - fz, sy = fz * ux - fx * uz, sz = fx - fy * ux;   // right' = fwd × u
      const sl = len3(sx, sy, sz) || 1; sx /= sl; sy /= sl; sz /= sl;
      o.right[0] = sx; o.right[1] = sy; o.right[2] = sz;
      o.up[0] = sy * fz - sz * fy; o.up[1] = sz * fx - sx * fz; o.up[2] = sx * fy - sy * fx;   // up' = right' × fwd
    }
    return o;
  }

  /** A world DIRECTION (unit) into screen px through a vertical-FOV pinhole. z is the forward component; a point
   *  behind the eye (z <= 0) keeps x/y at the frame centre and the caller reads z. */
  function projectDir(d, basis, fovDeg, w, h, out) {
    const o = out || { x: 0, y: 0, z: 0 };
    const f = (h / 2) / Math.tan((fovDeg || 62) * Math.PI / 360);
    const x = d[0] * basis.right[0] + d[1] * basis.right[1] + d[2] * basis.right[2];
    const y = d[0] * basis.up[0] + d[1] * basis.up[1] + d[2] * basis.up[2];
    const z = d[0] * basis.fwd[0] + d[1] * basis.fwd[1] + d[2] * basis.fwd[2];
    o.x = w / 2 + (z > 1e-3 ? f * x / z : 0);
    o.y = h / 2 - (z > 1e-3 ? f * y / z : 0);
    o.z = z; o.sx = x; o.sy = y;
    return o;
  }

  /** How much of a key light reaches the shield from its direction, by z = the sun direction's forward component
   *  (1 ahead, 0 level with the eye, −1 behind): 1 for z ≥ 0.2, falling to 0 at z = −0.5 (~120° off the nose). */
  function sunFacing(z) { return clampTo((z + 0.5) / 0.7, 0, 1); }
  /** A lamp glint's visibility against the daylight the eye is adapted to (key·sunUp + sky, exposed units). */
  function lampAdapt(daylight) { return 1 / (1 + LAMP_ADAPT * Math.max(0, (daylight || 0) - LAMP_DARK)); }

  // ---------- lighting → visor (pure) ----------

  /** What the shield shows for one scene. `scene` is __apex.visorScene()'s shape: eye, tgt, fov, sunDir,
   *  sunColor, exposure, ambientSky, lights (stride-15 or null), tailStart, floodEmit. `level` scales everything
   *  (VISOR REFLECTIONS); `fringe` is the chromatic rim amount (VISOR REFRACTION); `smoke` marks the tinted lens
   *  (its inner reflections read stronger against the darker transmitted scene). Every intensity is 0..~1.5 and
   *  proportional to light actually reaching the shield: a dark scene returns zeros. The live tick reads the result
   *  synchronously, so it is the POOLED map, overwritten by the next call; `detach` returns a fresh copy (#10661 F3). */
  function lightMap(scene, w, h, { level = 1, fringe = 0, smoke = false, tint = null, bloom = 1, glare = 0.12, beams = 1, glintLimit = MAX_GLINTS, style = "classic", visibilitySamples = 1, smoothVisibility = false, visibilityDt = 0, detach = false } = {}) {
    resetMapOut();
    const out = _mapOut;
    out.bloom = clampTo(bloom, 0, 2.5);
    if (!scene || !scene.eye || !scene.tgt || !(level > 0)) return detach ? exportLightMap(out) : out;
    // VISOR BEAMS: one scale for every streak — the lamps' beams, the sun's rays, the star flares; 0 keeps the glints alone.
    const bm = Number.isFinite(beams) ? clampTo(beams, 0, 2) : 1;
    if (smoothVisibility) _coverageEpoch++;
    const basis = camBasis(scene.eye, scene.tgt, _basis, scene.roll);
    const exp = scene.exposure > 0 ? scene.exposure : 1;
    const gain = level * (smoke ? 1.25 : 1);
    const base = Math.max(1, Math.min(w, h));

    // The key light: the sun (or the night's moon key — tiny). Brightness in exposed units.
    const key = clampTo(lum(scene.sunColor) * exp, 0, 4);
    const sd = scene.sunDir;
    // Horizon fade, not elevation: a sun just above the horizon is the one that blinds a driver, so full strength
    // from ~3° up; only the set sun (below −1°) adds nothing.
    const sunUp = sd ? clampTo((sd[1] + 0.02) / 0.08, 0, 1) : 0;
    let sceneLight = 0;
    const sunVisible = sd && key > 0.02 && sunUp > 0.01
      ? smoothCoverage(sourceVisibility(scene, sd[0], sd[1], sd[2], Infinity, 0.00465, visibilitySamples), Infinity, 0, 0, visibilityDt, smoothVisibility) : 0;
    if (sunVisible > 0) {
      const p = projectDir(sd, basis, scene.fov, w, h, _tmpSun);
      const warm = scene.sunColor;
      const wm = Math.max(1e-3, Math.max(warm[0], warm[1], warm[2])), rgb = _sunRgb;
      rgb[0] = clampTo(warm[0] / wm, 0, 1) * 255; rgb[1] = clampTo(warm[1] / wm, 0, 1) * 255; rgb[2] = clampTo(warm[2] / wm, 0, 1) * 255;
      // The glint: the sun's own reflection, seen near its direction. The shield wraps past the frame, so a sun
      // just outside the view (the usual high sun) still lights the rim nearest it: the glint clamps to that
      // edge and spreads into a broad glow, fading out once the sun is ~45° past the frame.
      if (p.z > 0.02) {
        const halfY = (scene.fov || 62) * Math.PI / 360, halfX = Math.atan(Math.tan(halfY) * w / h);
        const over = Math.max(Math.abs(Math.atan2(p.sx, p.z)) - halfX, Math.abs(Math.atan2(p.sy, p.z)) - halfY, 0);
        const fade = 1 - clampTo(over / (45 * Math.PI / 180), 0, 1);
        if (fade > 0.01) {
          const k = clampTo(2.0 * key * sunUp * gain * fade, 0, 1.4) * sunVisible;
          const x = clampTo(p.x, -0.08 * w, 1.08 * w), y = clampTo(p.y, -0.08 * h, 1.08 * h);
          const sun = out.sun = _sunOut;
          sun.x = x; sun.y = y; sun.k = k; sun.r = base * 0.12 * (1 + 0.5 * (1 - fade));
          sun.rgb[0] = rgb[0]; sun.rgb[1] = rgb[1]; sun.rgb[2] = rgb[2];
          // Fade the scratch rays and ghost over six degrees beyond the view instead of popping at its edge.
          // Keep their true projected source: the clamped rim glow must never drag a ray origin onto the frame.
          const edge = clampTo(over / (6 * Math.PI / 180), 0, 1);
          const rayFade = 1 - edge * edge * (3 - 2 * edge);
          if (rayFade > 0) {
            const ghost = out.ghost = _ghostOut;
            ghost.x = w - p.x; ghost.y = h - p.y; ghost.k = k * 0.15 * rayFade; ghost.r = base * 0.18;
            ghost.rgb[0] = rgb[0]; ghost.rgb[1] = rgb[1]; ghost.rgb[2] = rgb[2];
          } else out.ghost = null;
          // These are visor diffraction spokes, independent of the world's volumetric god-ray pass.
          if (rayFade > 0 && bm > 0) {
            const rays = out.rays = _raysOut;
            rays.x = p.x; rays.y = p.y; rays.k = k * bm * 0.35 * rayFade; rays.len = Math.hypot(w, h) * 0.35 * (0.7 + 0.3 * bm);
            rays.short = false;
            rays.rgb[0] = rgb[0]; rays.rgb[1] = rgb[1]; rays.rgb[2] = rgb[2];
          } else out.rays = null;
        }
      }
      // Fresnel rim sheen: the inner rim is seen at grazing angles, where reflectance climbs, and it is lit on
      // the sun's side of the view. Only light coming in through the shield reaches it: the helmet shell shades
      // the visor from a sun behind the eye, so the sheen is full with the sun ahead or level with the eye and
      // fades to nothing once it is ~120° behind (sunFacing). It used to peak with the sun behind (A·W46).
      const side = Math.hypot(p.sx, p.sy);
      const rake = sunFacing(p.z) * (0.35 + 0.3 * side);
      const rk = clampTo(1.0 * key * sunUp * rake * gain, 0, 1) * sunVisible;
      if (rk > 0.004) {
        const rim = out.rim = _rimOut;
        rim.k = rk; rim.dx = side > 1e-3 ? p.sx / side : 0; rim.dy = side > 1e-3 ? -p.sy / side : -1;
        rim.rgb[0] = rgb[0]; rim.rgb[1] = rgb[1]; rim.rgb[2] = rgb[2];
      }
      sceneLight += key * sunUp * sunVisible;
    }

    // Sky haze on the brow: the sky reflected in the top of the shield; only a daylight sky is bright enough.
    const amb = clampTo(lum(scene.ambientSky) * exp, 0, 2);
    out.haze = clampTo(0.12 * amb * gain, 0, 0.16);
    const lampVis = lampAdapt(key * sunUp + amb);
    sceneLight += amb * 0.5;

    // Lamp glints: each light in this frame's culled list, projected; the brightest MAX_GLINTS kept.
    const L = scene.lights;
    if (L && L.length >= LIGHT_STRIDE) {
      const eye = scene.eye, f = (h / 2) / Math.tan((scene.fov || 62) * Math.PI / 360);
      _glintBuf.length = 0;
      let nCand = 0;
      for (let i = 0; i + LIGHT_STRIDE <= L.length; i += LIGHT_STRIDE) {
        // Match the world's fixture halo contract: synthetic road fills have no visible lens to reflect.
        const glareW = L[i + 14];
        if (!(glareW > 0) || !Number.isFinite(glareW)) continue;
        const dx = L[i] - eye[0], dy = L[i + 1] - eye[1], dz = L[i + 2] - eye[2];
        const z = dx * basis.fwd[0] + dy * basis.fwd[1] + dz * basis.fwd[2];
        if (z < 1) continue;                                  // behind, or at the eye
        let x = w / 2 + f * (dx * basis.right[0] + dy * basis.right[1] + dz * basis.right[2]) / z;
        let y = h / 2 - f * (dx * basis.up[0] + dy * basis.up[1] + dz * basis.up[2]) / z;
        // A fixture just past the frame (the soffit lamp overhead, the mast beside you) still smears into the
        // nearest rim: clamp it there and fade it out over the next third of a frame.
        const over = Math.max(-x / w, (x - w) / w, -y / h, (y - h) / h, 0);
        if (over > 0.35) continue;
        const edgeFade = 1 - over / 0.35;
        x = clampTo(x, -0.08 * w, 1.08 * w); y = clampTo(y, -0.08 * h, 1.08 * h);
        const d2 = Math.max(100, dx * dx + dy * dy + dz * dz);
        // A cone's lens is bright inside its beam and still glows outside it (the fixture itself). The record's
        // colour is the fixture's ENERGY (track-lights.js ePhys: a flood mast in the thousands, a tunnel soffit
        // in the tens, each sized so its pool on the road reads right), so what reaches the eye is energy / d²,
        // the law the road obeys; the square root compresses a 100× energy range into glints of one family.
        const dl = Math.sqrt(d2), cosT = -(dx * L[i + 7] + dy * L[i + 8] + dz * L[i + 9]) / dl;
        const beam = clampTo((cosT - L[i + 11]) / Math.max(1e-3, L[i + 10] - L[i + 11]), 0, 1);
        const energy = LAMP_GAIN * Math.sqrt(Math.max(0, (0.2126 * L[i + 3] + 0.7152 * L[i + 4] + 0.0722 * L[i + 5]) * exp) / d2) * (0.5 + 0.5 * beam) * glareW;
        // Compress fixture energy BEFORE the user's gain, so bright floods retain distinct strength settings.
        // Adaptation and edge fading follow the compression so they can still extinguish a very bright source.
        const fogDistance = dl * Math.max(0, scene.fogDensity || 0) * Math.exp(-Math.max(0, dy) * Math.max(0, scene.fogHeight || 0));
        const transmission = Math.exp(-fogDistance * fogDistance);
        const kl = energy / (1 + energy) * edgeFade * lampVis * transmission;
        if (kl < 0.15) continue;                                // distant fixtures disappear into the same fog as the world
        const m = Math.max(1e-3, L[i + 3], L[i + 4], L[i + 5]);
        // The fixture's aim on screen (its cone): a faint beam leaves each glint that way — the floods' light
        // seen in the haze and on the shield, pointing where the lamp points.
        const bx = L[i + 7] * basis.right[0] + L[i + 8] * basis.right[1] + L[i + 9] * basis.right[2];
        const by = -(L[i + 7] * basis.up[0] + L[i + 8] * basis.up[1] + L[i + 9] * basis.up[2]);
        const bl = Math.hypot(bx, by);
        const vol = Number.isFinite(L[i + 13]) ? clampTo(L[i + 13], 0, 2) : 0;
        // Candidates are pooled: this loop runs at paint cadence over hundreds of night lamps.
        const c = _glintCandPool[nCand] || (_glintCandPool[nCand] = { x: 0, y: 0, k: 0, d: 0, source: 0, rgb: [0, 0, 0], bx: 0, by: 0, beam: 0, vol: 0 });
        nCand++;
        c.x = x; c.y = y; c.k = kl; c.d = dl; c.source = i;
        c.rgb[0] = L[i + 3] / m * 255; c.rgb[1] = L[i + 4] / m * 255; c.rgb[2] = L[i + 5] / m * 255;
        c.bx = bl > 1e-3 ? bx / bl : 0; c.by = bl > 1e-3 ? by / bl : 1; c.beam = beam; c.vol = vol;
        _glintBuf.push(c);
      }
      _glintBuf.sort(glintSort);
      const n = Math.min(MAX_GLINTS, Math.max(0, glintLimit | 0), _glintBuf.length);
      // Look beyond blocked bright lamps, but cap visibility work even when the whole city is occluded.
      // Full detail examines at most 32 candidates; reduced/minimal examine 16. A dimmer source past the
      // ceiling is omitted rather than inventing visibility or spending unbounded ray queries to find it.
      const candidateLimit = Math.min(_glintBuf.length, Math.max(16, n * 4));
      for (let i = 0; i < candidateLimit && out.glints.length < n; i++) {
        const g = _glintBuf[i];
        _stats.visibilityCandidates++;
        const sx = L[g.source], sy = L[g.source + 1], sz = L[g.source + 2];
        const visible = smoothCoverage(sourceVisibility(scene, sx - eye[0], sy - eye[1], sz - eye[2], 1, 0.15, visibilitySamples), sx, sy, sz, visibilityDt, smoothVisibility);
        if (!(visible > 0)) continue;
        const k = clampTo(g.k * gain * (0.7 + 0.3 * clampTo(glare / 0.12, 0, 2.5)), 0, 1.2) * visible;   // LENS GLARE lifts the cores
        // Nearer fixtures smear wider across the curved shield; far ones stay small.
        const r = base * clampTo(0.035 + 1.5 / Math.max(8, g.d), 0.035, 0.10) * (0.8 + 0.2 * out.bloom);
        const gi = _glintOutPool[out.glints.length];
        gi.x = g.x; gi.y = g.y; gi.k = k; gi.r = r;
        gi.rgb[0] = g.rgb[0]; gi.rgb[1] = g.rgb[1]; gi.rgb[2] = g.rgb[2];
        // The fixture's beam, seen in the air and on the shield: longer and brighter the harder the lamp hits the eye.
        if (bm > 0 && k > 0.25 && g.vol > 0) {
          const beam = gi.beam = _beamOutPool[out.glints.length];
          beam.dx = g.bx; beam.dy = g.by;
          beam.len = base * (0.16 + 0.24 * g.beam) * clampTo(k, 0, 1) * (0.6 + 0.4 * bm);
          beam.k = k * 0.24 * bm * g.vol;
        } else gi.beam = null;
        // A star flare on the brightest three: the shield's micro-scratches split a hard point source into spokes.
        if (bm > 0 && out.glints.length < 3 && k > 0.45) {
          const star = gi.star = _starOutPool[out.glints.length];
          star.len = r * 2.8 * (0.7 + 0.3 * bm); star.k = k * 0.2 * bm; star.short = false;
        } else gi.star = null;
        out.glints.push(gi);
        sceneLight += g.k * visible * 0.6;
      }
    }

    // Chromatic fringe: a lens property, but ADDED colour, so it needs light in the scene to show.
    out.fringe = clampTo(fringe * clampTo(sceneLight, 0, 1) * 0.22 * level, 0, 0.28);
    if (tint && out.sun) { const t = tint, s = out.sun; s.rgb[0] = (s.rgb[0] * 2 + t[0]) / 3; s.rgb[1] = (s.rgb[1] * 2 + t[1]) / 3; s.rgb[2] = (s.rgb[2] * 2 + t[2]) / 3; }
    if (style === "compact" || style === "scratches") {
      // Fixed per-source attenuation: a new lamp cannot dim another one. Eight bounded 1.2 cores sum to
      // at most 2.4 after this scale; this is an amplitude limit, not a physical energy-conservation model.
      out.bloom *= 0.5;
      out.ghost = null;
      if (out.sun) { out.sun.k *= 0.8; out.sun.r *= 0.7; }
      if (style === "scratches" && out.rays) {
        out.rays.k *= 0.18;
        out.rays.len = base * 0.22 * (0.7 + 0.3 * bm);
        out.rays.short = true;
      } else out.rays = null;
      for (let i = 0; i < out.glints.length; i++) {
        const g = out.glints[i];
        g.k *= 0.25; g.r *= 0.7; g.beam = null;
        // Every selected fixture gets the same response; no top-three rank bonus that jumps between lamps.
        if (style === "scratches" && bm > 0) {
          const star = g.star = _starOutPool[i];
          star.len = g.r * 1.7 * (0.7 + 0.3 * bm); star.k = g.k * 0.25 * bm; star.short = true;
        } else g.star = null;
      }
    }
    return detach ? exportLightMap(out) : out;
  }

  function peekGlintPool(i) { return _glintOutPool[i | 0]; }
  function peekCoverage(x, y, z) {
    for (const rec of _coverage) if (rec.age >= 0 && rec.x === x && rec.y === y && rec.z === z) return rec.value;
    return null;
  }
  return { MAX_GLINTS, clampTo, setOccluder, unblock, occluder, liveScene: _sceneLive, warmWorld, resetCoverage, lightField, clearLightField, publishLightField,
    lightMap, copyLightMap, diskBasis, sunFacing, lampAdapt, counters: _stats, peekGlintPool, peekCoverage };
})();
Object.freeze(VisorLight);
