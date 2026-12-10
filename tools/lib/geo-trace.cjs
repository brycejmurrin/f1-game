"use strict";
// One home for the lon/lat → metres projection the circuit-trace tools share
// @doc Equirectangular lon/lat → metres projection and point-to-segment clamp shared by the circuit-trace tools.
// @skill new-track
// (import-circuit-path.mjs, startline-snap.cjs, stitch-osm-ring.mjs). Before
// this file each carried its own copy of the earth radius and the projection,
// and startline-snap's header said "identical to" import-circuit-path (#7408
// row 11).

/** WGS-84 equatorial radius, metres. */
const R = 6378137;
const RAD = Math.PI / 180;

/** Metres per degree of longitude (`kx`) and latitude (`kz`) at `lat`. */
function metresPerDeg(lat) {
  // `(lat * PI) / 180`, not `lat * RAD`: the committed traces were made with
  // this rounding, and --self-check compares them to 0.1 m.
  return { kx: RAD * R * Math.cos((lat * Math.PI) / 180), kz: RAD * R };
}

/** Flat-earth distance in metres between two `{lat, lon}` points, scaled at `a`. */
function metres(a, b) {
  const { kx, kz } = metresPerDeg(a.lat);
  return Math.hypot((b.lon - a.lon) * kx, (b.lat - a.lat) * kz);
}

/** Round to 0.1 m without ever emitting -0. */
function round1(v) {
  const r = Math.round(v * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

/**
 * The def.path projector for one GeoJSON [lon, lat] ring: centred on the mean
 * vertex, x mirrored (the game's +x is west), the closing duplicate dropped
 * (def.path is an OPEN loop) and recentred on the bounding box.
 * Returns `pts` (rounded to 0.1 m, the committed-trace convention) and `at`,
 * which maps any lon/lat (not just a vertex) into exactly that frame, unrounded.
 */
function projector(coords) {
  const n = coords.length;
  let lon0 = 0, lat0 = 0;
  for (const [lon, lat] of coords) { lon0 += lon; lat0 += lat; }
  lon0 /= n; lat0 /= n;
  const { kx, kz } = metresPerDeg(lat0);
  const raw = ([lon, lat]) => [-(lon - lon0) * kx, (lat - lat0) * kz];

  let pts = coords.map(raw);
  const last = pts[pts.length - 1];
  if (Math.hypot(last[0] - pts[0][0], last[1] - pts[0][1]) < 1) pts = pts.slice(0, -1);
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const cz = (Math.max(...zs) + Math.min(...zs)) / 2;

  return {
    pts: pts.map(([x, z]) => [round1(x - cx), round1(z - cz)]),
    at: (lon, lat) => { const [x, z] = raw([lon, lat]); return [x - cx, z - cz]; },
  };
}

/**
 * Nearest point on segment a→b to p (all [x, z]): `t` in [0, 1] along the
 * segment, `q` the point, `d` the distance. A zero-length segment gives t = 0.
 */
function segmentNearest(p, a, b) {
  const vx = b[0] - a[0], vz = b[1] - a[1], l2 = vx * vx + vz * vz;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vz) / l2)) : 0;
  const q = [a[0] + t * vx, a[1] + t * vz];
  return { t, q, d: Math.hypot(p[0] - q[0], p[1] - q[1]) };
}

/** The shoelace sum of an ordered 2D ring: twice its signed area. */
function shoelaceSum(points) {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area;
}

module.exports = { R, metresPerDeg, metres, round1, projector, segmentNearest, shoelaceSum };
