#!/usr/bin/env node
// @doc Garage arrival snap check (VM): flags a final pose step far larger than the clip's typical last-second step.
// @skill f1-animation-cameras
/* The f1-animation-cameras game.md recipe for "garage arrival ends short, then snaps": `create().step(dt)` calls
 * `finish()` (a jump to pose(duration)) once `active` drops, so a visible snap is a last stepped pose that was not
 * yet the parked one. This samples every clip with tools/garage/arrival-poses.mjs's `sample()` (the same VM load,
 * no browser) at --fps, and for each clip compares the FINAL step (car x/z metres, yaw radians, camera eye metres)
 * against the median step of the last second. A ratio over --ratio is a snap candidate.
 *
 *   node tools/garage/arrival-snap.mjs                     # dirs in,out,home x every angle, 60 fps
 *   node tools/garage/arrival-snap.mjs --dir in --angle cut --json
 *   node tools/garage/arrival-snap.mjs --calm --ratio 3
 *
 * Exit 1 when any clip is flagged. The pinned contracts stay in tests/unit/garage-arrival.test.mjs and
 * garage-entrance-motion.test.mjs: extend those when this finds a snap. */
import { isMain } from '../lib/is-main.mjs';
import { loadArrival, sample } from './arrival-poses.mjs';

const HELP = `arrival-snap — garage arrival final-step snap check (Node VM)

  node tools/garage/arrival-snap.mjs [--dir in|out|home|all] [--angle <a>|all] [--fps 60] [--ratio 4] [--calm] [--json]

  --ratio  flag a clip whose final step exceeds this multiple of its last-second median step (default 4)

Owned by f1-animation-cameras.`;

const hyp = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const median = (a) => { if (!a.length) return 0; const q = a.slice().sort((x, y) => x - y); const m = q.length >> 1; return q.length % 2 ? q[m] : (q[m - 1] + q[m]) / 2; };

/** Per-frame step sizes between consecutive frames: car (x,z) metres, |dyaw| radians, camera eye metres. */
export function steps(frames) {
  const out = [];
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1], b = frames[i];
    out.push({ t: b.t, car: Math.hypot(b.x - a.x, b.z - a.z), yaw: Math.abs(b.yaw - a.yaw), eye: a.eye && b.eye ? hyp(b.eye, a.eye) : 0 });
  }
  return out;
}

// A step under these is invisible at phone scale whatever its ratio (a 6 mm eye step on a smooth tail read as x4).
export const VISIBLE = { car: 0.02, yaw: 0.01, eye: 0.02 };

/** One clip -> {final, medianLastSecond, ratio, flagged}. Flagged = the final step is both VISIBLE and over
 *  `ratioLimit` x the last-second median; `floor` keeps a parked (zero-motion) tail from an infinite ratio. */
export function snapStats(frames, fps, ratioLimit = 4, floor = 1e-3) {
  const s = steps(frames);
  if (!s.length) return { final: null, ratio: 0, flagged: false };
  const tail = s.slice(Math.max(0, s.length - 1 - Math.round(fps)), s.length - 1);
  const final = s[s.length - 1];
  const out = { final: {}, medianLastSecond: {}, ratio: {} };
  let flagged = false;
  for (const k of ['car', 'yaw', 'eye']) {
    const med = median(tail.map((x) => x[k]));
    const r = final[k] / Math.max(med, floor);
    out.final[k] = +final[k].toFixed(4); out.medianLastSecond[k] = +med.toFixed(4); out.ratio[k] = +r.toFixed(2);
    if (final[k] > VISIBLE[k] && r > ratioLimit) flagged = true;
  }
  out.flagged = flagged;
  return out;
}

function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) { console.log(HELP); return; }
  const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
  const fps = Number(opt('fps', 60)), ratio = Number(opt('ratio', 4)), calm = argv.includes('--calm');
  const { Arrival } = loadArrival();
  const dirArg = opt('dir', 'all'), angleArg = opt('angle', 'all');
  const dirs = dirArg === 'all' ? ['in', 'out', 'home'] : [dirArg];
  const angles = angleArg === 'all' ? Arrival.ANGLES.filter((a) => a !== 'custom') : [angleArg];
  if (!dirs.every((d) => ['in', 'out', 'home'].includes(d)) || !angles.every((a) => Arrival.ANGLES.includes(a)) || !(fps > 0 && fps <= 240)) {
    console.error('arrival-snap: bad --dir / --angle / --fps; use --help'); process.exitCode = 2; return;
  }
  const rows = [];
  for (const dir of dirs) for (const angle of angles) {
    const clip = sample(Arrival, { dir, angle, fps, calm });
    rows.push({ dir, angle, length: clip.length, frames: clip.frames.length, ...snapStats(clip.frames, fps, ratio) });
  }
  if (rows.some((r) => r.flagged)) process.exitCode = 1;
  if (argv.includes('--json')) { console.log(JSON.stringify({ fps, ratio, calm, rows }, null, 2)); return; }
  console.log(`arrival-snap: ${rows.length} clip(s) at ${fps} fps, flag final step > ${ratio}x last-second median${calm ? ', calm' : ''}`);
  for (const r of rows) {
    console.log(`  ${r.flagged ? 'SNAP' : 'ok  '} ${r.dir.padEnd(4)} ${r.angle.padEnd(8)} ${String(r.length).padStart(6)} s  final car ${r.final.car} m (x${r.ratio.car})` +
      `  yaw ${r.final.yaw} rad (x${r.ratio.yaw})  eye ${r.final.eye} m (x${r.ratio.eye})`);
  }
}

if (isMain(import.meta.url)) main(process.argv.slice(2));
