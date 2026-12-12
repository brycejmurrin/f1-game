/*
 * @doc Procedural AX26 model catalog for `assets.mjs bake-synthetic-models` — buildings, grandstands, industrial; no network.
 * @skill asset-pack
 * Apex 26 — procedural AX26 MeshBuilder.
 *
 * AUTHOR-TIME ONLY. The recipe catalog was emptied by #1617 (circuits place
 * the Racing Kit `k_*` or a procedural `building()`) and its unreachable
 * builders were deleted by #11447; `assets.mjs bake-synthetic-models` now only
 * prunes retired procedural bins. MeshBuilder stays for future AX26 recipes
 * (its winding is test-frozen in tests/unit/assets-pack.test.mjs).
 *
 * Models are authored facing +Z (toward the track after bakedModel yaw).
 * +Y is up. Origin sits on the ground plane at the footprint centre.
 */
export const MAT = {
  FLAT: 0, CONCRETE: 1, BRICK: 2, GLASS: 3, METAL: 4, WOOD: 5, FOLIAGE: 6,
  FABRIC: 7, SAND: 8, GRASS: 9, ROCK: 10, SNOW: 11, ROOF: 12, STONE: 13,
  RUST: 14, FLAG: 15, ASPHALT: 16,
};

/** Mutable triangle soup → AX26 buffers. */
export function MeshBuilder() {
  const pos = [], nrm = [], col = [], mat = [], idx = [];

  function vert(x, y, z, nx, ny, nz, rgb, mid) {
    const i = pos.length / 3;
    pos.push(x, y, z);
    nrm.push(nx, ny, nz);
    col.push(rgb[0], rgb[1], rgb[2]);
    mat.push(mid);
    return i;
  }

  // Counter-clockwise seen from outside (the face normal = (b-a)x(c-a) points
  // along the vertex normal), the box's and the renderers' front-face rule.
  // The angle runs +x toward +z, which is CLOCKWISE seen from above (+y), so a
  // ring's side and cap triangles list the later angle first.
  function tri(a, b, c) { idx.push(a, b, c); }

  /** Axis-aligned box centred at (cx,cy,cz). */
  function box(cx, cy, cz, w, h, d, rgb, mid) {
    const hx = w * 0.5, hy = h * 0.5, hz = d * 0.5;
    const faces = [
      [[0, 0, 1],  [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]]],
      [[0, 0, -1], [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]]],
      [[1, 0, 0],  [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]]],
      [[-1, 0, 0], [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]]],
      [[0, 1, 0],  [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]]],
      [[0, -1, 0], [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]]],
    ];
    for (const [N, Q] of faces) {
      const v = Q.map(([x, y, z]) => vert(cx + x, cy + y, cz + z, N[0], N[1], N[2], rgb, mid));
      tri(v[0], v[1], v[2]); tri(v[0], v[2], v[3]);
    }
  }

  /** Vertical cylinder; base on y=cy, height h, radius r. */
  function cyl(cx, cy, cz, r, h, rgb, mid, segs = 8) {
    const top = [], bot = [];
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const x0 = Math.cos(a0) * r, z0 = Math.sin(a0) * r;
      const x1 = Math.cos(a1) * r, z1 = Math.sin(a1) * r;
      const nx = Math.cos((a0 + a1) * 0.5), nz = Math.sin((a0 + a1) * 0.5);
      const b0 = vert(cx + x0, cy, cz + z0, nx, 0, nz, rgb, mid);
      const b1 = vert(cx + x1, cy, cz + z1, nx, 0, nz, rgb, mid);
      const t0 = vert(cx + x0, cy + h, cz + z0, nx, 0, nz, rgb, mid);
      const t1 = vert(cx + x1, cy + h, cz + z1, nx, 0, nz, rgb, mid);
      tri(b0, t1, b1); tri(b0, t0, t1);
      bot.push(b0); top.push(t0);
    }
    const bc = vert(cx, cy, cz, 0, -1, 0, rgb, mid);
    const tc = vert(cx, cy + h, cz, 0, 1, 0, rgb, mid);
    for (let i = 0; i < segs; i++) {
      tri(bc, bot[i], bot[(i + 1) % segs]);
      tri(tc, top[(i + 1) % segs], top[i]);
    }
  }

  /** Cone (or frustum if rTop > 0); base at y=cy. */
  function cone(cx, cy, cz, rBase, rTop, h, rgb, mid, segs = 8) {
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const b0 = vert(cx + Math.cos(a0) * rBase, cy, cz + Math.sin(a0) * rBase, Math.cos(a0), 0.2, Math.sin(a0), rgb, mid);
      const b1 = vert(cx + Math.cos(a1) * rBase, cy, cz + Math.sin(a1) * rBase, Math.cos(a1), 0.2, Math.sin(a1), rgb, mid);
      const t0 = vert(cx + Math.cos(a0) * rTop, cy + h, cz + Math.sin(a0) * rTop, Math.cos(a0), 0.2, Math.sin(a0), rgb, mid);
      const t1 = vert(cx + Math.cos(a1) * rTop, cy + h, cz + Math.sin(a1) * rTop, Math.cos(a1), 0.2, Math.sin(a1), rgb, mid);
      tri(b0, t1, b1); tri(b0, t0, t1);
    }
    if (rBase > 0.01) {
      const bc = vert(cx, cy, cz, 0, -1, 0, rgb, mid);
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
        const p0 = vert(cx + Math.cos(a0) * rBase, cy, cz + Math.sin(a0) * rBase, 0, -1, 0, rgb, mid);
        const p1 = vert(cx + Math.cos(a1) * rBase, cy, cz + Math.sin(a1) * rBase, 0, -1, 0, rgb, mid);
        tri(bc, p0, p1);
      }
    }
  }

  function sizeM() {
    let mnx = Infinity, mny = Infinity, mnz = Infinity;
    let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
    for (let i = 0; i < pos.length; i += 3) {
      mnx = Math.min(mnx, pos[i]); mxx = Math.max(mxx, pos[i]);
      mny = Math.min(mny, pos[i + 1]); mxy = Math.max(mxy, pos[i + 1]);
      mnz = Math.min(mnz, pos[i + 2]); mxz = Math.max(mxz, pos[i + 2]);
    }
    return [
      +(mxx - mnx).toFixed(2),
      +(mxy - mny).toFixed(2),
      +(mxz - mnz).toFixed(2),
    ];
  }

  function toMesh(defaultMat) {
    const nv = pos.length / 3;
    return {
      pos: Float32Array.from(pos),
      nrm: Float32Array.from(nrm),
      col: Float32Array.from(col),
      mat: Float32Array.from(mat.length ? mat : new Array(nv).fill(defaultMat)),
      idx: Uint32Array.from(idx),
      sizeM: sizeM(),
      verts: nv,
      tris: idx.length / 3,
    };
  }

  return { box, cyl, cone, toMesh, sizeM, vertCount: () => pos.length / 3 };
}
