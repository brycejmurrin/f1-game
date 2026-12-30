/* Solo instant replay keeps 20 s of field poses at 30 Hz in a bounded RAM ring.
 * Breaks and teleports snap to a recorded sample and cut the playback camera.
 * Auxiliary bytes carry aero, pedals, brake heat, slide, wheel lock, slip, acceleration and pit-stop progress.
 * Scrubbing leaves network authority, classification and saved ghosts alone. */
"use strict";
const ReplayBuf = (function () {
  const clamp = M4.clamp, wrapDelta = M4.wrapDelta;
  // Audio and pit presentation only: live retirement/classification remains authoritative.
  const scrubPoseByCar = new WeakMap();
  function audioRetired(car) {
    const row = audioPose(car);
    return row ? !!(row.status & RETIRED) : !!car.retired;
  }
  /** The replayed stop's progress (PitLane.stopAnim's u, 0..1) for a car a scrub shows in its box; -1 otherwise. */
  function boxU(car) {
    return audioPose(car)?.box ?? -1;
  }
  /** The replayed pose row behind a car a scrub shows; undefined otherwise (a row means "this car is replayed"). */
  function audioPose(car) {
    const entry = scrubPoseByCar.get(car);
    if (!entry || entry.owner.valid(car, entry.slot)) return entry;
    entry.owner.release();   // a stale mapping goes at the first read
  }
  const HZ = 30;
  const WINDOW_S = 20;
  const MAX_FRAMES = HZ * WINDOW_S;           // 600
  const FLOATS = 10;                          // s, x, yaw, speed, px, py, pz, steer, yawVis, steerVis
  // 0..1 render, effect and audio cues, one byte each.
  const AUX = ["aeroX", "brakeHeat", "throttleDemand", "brakeDemand", "skidIntensity", "wheelLock"];
  // Signed cues, one byte each: square-root coded, so 0 is exact and the steps are finest around it.
  const SIGNED = ["vLat", "axEstSm"], SIGNED_MAX = [40, 60];   // m/s (the sim's own slip clamp), m/s²
  const BOX = AUX.length + SIGNED.length, AUXN = BOX + 1;   // + one byte: 0 not in its pit box, else 1 + stopAnim u * 254
  const RETIRED = 1, FINISHED = 2, DEPLOYING = 4, OFFROAD = 8;   // status bits: a flag costs no byte
  function signedByte(v, max) {
    if (!Number.isFinite(v)) return 128;
    return 128 + Math.sign(v) * Math.round(Math.sqrt(Math.min(1, Math.abs(v) / max)) * 127);
  }
  function signedValue(b, max) {
    const q = (b - 128) / 127;
    return q * Math.abs(q) * max;
  }
  const MAX_CARS = 24;                         // MY TEAM / LEGENDS grids run 23-24 cars
  const MAX_BYTES = 720 * 1024;               // ring typed-array cap; fixed scratch/status reported separately
  const TAG_CAP = 64;
  const JUMP_M = 50;                          // pose jump past speed*dt that no car drives: a teleport
  const RATES = [0.25, 0.5, 1];
  // The scrub's live-pose schema is CarFields.SNAPSHOT.POSE (one home, #7931 m5). CarFields loads after this file,
  // so it is read at scrub time, never at eval.
  const poseFields = () => CarFields.SNAPSHOT.POSE;

  function frameBytes(nCars) {
    return 8 + nCars * FLOATS * 4 + nCars * AUXN + nCars + 1; // Float64 timestamp + poses + cues and stop + status + break
  }
  function budgetOk(nCars, frames) {
    return frameBytes(nCars) * frames <= MAX_BYTES;
  }
  /** Largest frame count that fits under MAX_BYTES for nCars (≤ MAX_FRAMES). */
  function capacityFor(nCars) {
    const n = clamp(nCars | 0, 1, MAX_CARS);
    let frames = MAX_FRAMES;
    while (frames > 8 && !budgetOk(n, frames)) frames = (frames * 3 / 4) | 0;
    return frames;
  }

  // Pure: interpolate one car's floats between two frames (Ghost.at shape).
  // `L` (the lap length, G.track.total) makes arc `s` wrap-aware: a car
  // crossing the line goes L-1.3 -> 1.37, and a plain lerp swept it (and the
  // camera on it) through the whole lap the other way in one sample. Without L
  // (or L <= 0) `s` lerps plainly, as before.
  function lerpCar(out, a, b, u, L) {
    for (let i = 0; i < FLOATS; i++) out[i] = a[i] + (b[i] - a[i]) * u;
    if (L > 0) {
      let ds = b[0] - a[0];
      if (ds > L * 0.5) ds -= L; else if (ds < -L * 0.5) ds += L;
      let s = a[0] + ds * u;
      if (s < 0) s += L; else if (s >= L) s -= L;
      out[0] = s;
    }
    // Heading (2) and mesh yaw (8), without allocating per sampled car.
    for (let i = 2; i <= 8; i += 6) {
      const delta = wrapDelta(b[i] - a[i], 2 * Math.PI);
      out[i] = a[i] + delta * u;
    }
    return out;
  }

  // The caller can reserve pose ownership (for example, a recorded WATCH).
  function create(G, eligible, photoState) {
    Log.info("game", "ReplayBuf.create");
    let audioCars = null;
    // valid() runs per car per frame (rivals audio, pit boxes) while a replay scrubs: walk
    // the field once per epoch (bumped by apply/tickScrub/begin/end), and again only when
    // G.cars' identity or length changes in between (#12888). A per-car lookup passes its
    // car and slot: an in-place swap of that car is caught at once, O(1).
    let validEpoch = 0, validAt = -1, validCars = null, validLen = -1, validOk = false;
    const revalidate = () => { validEpoch++; };
    const audioOwner = {
      valid: (car, slot) => {
        if (!audioCars || !G.cars) return false;
        if (validAt !== validEpoch || validCars !== G.cars || validLen !== G.cars.length) {
          validAt = validEpoch; validCars = G.cars; validLen = G.cars.length;
          validOk = validLen === audioCars.length && audioCars.every((c, i) => G.cars[i] === c);
        }
        if (validOk && car !== undefined && G.cars[slot] !== car) validOk = false;
        return validOk;
      },
      release: () => {
        if (audioCars) for (const c of audioCars) {
          const entry = scrubPoseByCar.get(c);
          if (entry && entry.owner === audioOwner) scrubPoseByCar.delete(c);
        }
        audioCars = null; validCars = null; revalidate();
      },
    };
    const allowed = () => (!eligible || eligible()) && !(G.netPlay && G.netPlay.active && G.netPlay.active());
    let nCars = 0, cap = 0, head = 0, count = 0, lastSlot = -1;
    let times = null, data = null, aux = null, status = null, brk = null, breakPending = false;
    let tags = [], tagsRev = 0, tagPicker = null, tagOptionsKey = null;
    // paintDock runs every rendered frame while scrubbing (tickScrub): cached element refs,
    // writes only on change, and the slider's input coalesced to one apply per frame (#5694 I5).
    let dockRefs = null, scrubInputRaf = 0, scrubInputU = null;
    const painted = new Map();
    let scrubbing = false, liveSnap = null;
    let scrubT = 0, scrubRate = 1, scrubPlaying = true;
    let prevStatus = null, sheetBusy = false, sheetGeneration = 0, sheetCancelled = false;

    function alloc(n) {
      nCars = clamp(n | 0, 1, MAX_CARS);
      cap = capacityFor(nCars);
      times = new Float64Array(cap);
      data = new Float32Array(cap * nCars * FLOATS);
      aux = new Uint8Array(cap * nCars * AUXN);
      status = new Uint8Array(cap * nCars);
      brk = new Uint8Array(cap);   // brk[f] = 1: frame f opens a new segment, never blended from the one before
      prevStatus = new Uint8Array(nCars);
    }
    function clear() {
      sheetGeneration++; sheetBusy = false; scrubInputU = null;
      head = 0; count = 0; lastSlot = -1; tags = []; breakPending = false;
      scrubbing = false; liveSnap = null; scrubPlaying = true; scrubRate = 1;
      // Keep prevStatus on same-field rewinds to avoid duplicate retirements. reset() clears it for replaced car identities.
      audioOwner.release();
      hideDock();
    }
    function reset(cars) {
      const n = Math.min(MAX_CARS, (cars && cars.length) || (G.cars && G.cars.length) || 1);
      if (n !== nCars) alloc(n);
      else prevStatus.fill(0);
      clear();
    }
    function release() {
      clear();
      times = data = aux = status = brk = prevStatus = null;
      nCars = cap = 0;
    }
    function discardTimeline(time) {
      if (!count || !Number.isFinite(time)) return;
      const newest = times[(head + count - 1) % cap];
      if (time < newest || time - newest > WINDOW_S) clear();
    }
    /** Explicit timeline break that keeps the history: the next recorded frame
     *  opens a new segment and at() never interpolates into it. For a re-grid
     *  with the clock unchanged (red-flag restart), which the time heuristics
     *  above cannot see. Deliberately untagged: every tag becomes a results
     *  highlight clip, and one straddling the break would show the cut. */
    function breakTimeline() {
      if (count) breakPending = true;
    }
    function poseValue(v, previous, lane) {
      if (Number.isFinite(v)) return v;
      return v == null || v === false || previous < 0 ? 0 : data[previous + lane];
    }
    function writeCar(slot, previous, c) {
      const o = slot * FLOATS, po = previous * FLOATS;
      data[o] = poseValue(c.s, po, 0);
      data[o + 1] = poseValue(c.x, po, 1);
      data[o + 2] = poseValue(c.head, po, 2);
      data[o + 3] = poseValue(c.speed, po, 3);
      data[o + 4] = poseValue(c.px, po, 4);
      data[o + 5] = poseValue(c.py, po, 5);
      data[o + 6] = poseValue(c.pz, po, 6);
      data[o + 7] = poseValue(c.steer, po, 7);
      data[o + 8] = poseValue(c.yawVis, po, 8);
      data[o + 9] = poseValue(c.steerVis, po, 9);
      const q = slot * AUXN;
      for (let k = 0; k < AUX.length; k++) aux[q + k] = Math.round(clamp(+c[AUX[k]] || 0, 0, 1) * 255);
      for (let k = 0; k < SIGNED.length; k++) aux[q + AUX.length + k] = signedByte(c[SIGNED[k]], SIGNED_MAX[k]);
      const stop = c.pitState === "box" ? (G.pits && G.pits.stopAnim ? G.pits.stopAnim(c).u : 0) : -1;
      aux[q + BOX] = stop >= 0 ? 1 + Math.round(clamp(stop, 0, 1) * 254) : 0;
      status[slot] = (c.retired ? RETIRED : 0) | (c.finished ? FINISHED : 0) | (c.deploying ? DEPLOYING : 0) | (c.offroad ? OFFROAD : 0);
    }
    function readCar(out, frame, i) {
      const o = (frame * nCars + i) * FLOATS;
      for (let k = 0; k < FLOATS; k++) out[k] = data[o + k];
      return out;
    }
    function sample(raceT, cars) {
      if (scrubbing || !allowed()) return false;
      if (!cars || !cars.length) return false;
      // a stored Infinity made the next sample a rewind that cleared the ring (#8343)
      if (!Number.isFinite(raceT)) return false;
      if (!data || Math.min(MAX_CARS, cars.length) !== nCars) reset(cars);   // >MAX_CARS must not reset every sample
      discardTimeline(raceT);   // Practice rewind or a mid-race JUMP IN starts a new timeline.
      // Slot gate (not wall-delta). Rounding can leave a tick just under its slot (123 / 30 * 30 < 123), so allow
      // 1e-5 of a slot (0.33 us): above the clock's summed error over 6 h, far below a 120 Hz step (0.25).
      const slot = Math.floor(raceT * HZ + 1e-5);
      if (slot === lastSlot) return false;
      lastSlot = slot;
      const frame = count < cap ? count : head;
      times[frame] = raceT;
      brk[frame] = breakPending ? 1 : 0;
      breakPending = false;
      const n = Math.min(nCars, cars.length);
      const first = frame * nCars, prevFirst = count ? ((head + count - 1) % cap) * nCars : -1;
      for (let i = 0; i < n; i++) {
        writeCar(first + i, prevFirst < 0 ? -1 : prevFirst + i, cars[i]);
        const st = status[first + i];
        const prev = prevStatus[i];
        // Independent: a retire and a finish in one slot (0→3) tag both.
        if ((st & RETIRED) && !(prev & RETIRED)) pushTag("retirement", raceT, i);
        if ((st & FINISHED) && !(prev & FINISHED)) pushTag("chequered", raceT, i);
        prevStatus[i] = st;
      }
      if (count < cap) count++;
      else head = (head + 1) % cap;
      return true;
    }
    function pushTag(kind, t, carIdx) {
      if (tags.length >= TAG_CAP) tags.shift();
      tagsRev++;
      tags.push({ kind: String(kind || ""), t: +t || 0, car: carIdx | 0 });
    }
    function windowInfo() {
      const allocatedBytes = (times ? times.byteLength : 0) + (data ? data.byteLength : 0)
        + (aux ? aux.byteLength : 0) + (status ? status.byteLength : 0) + (brk ? brk.byteLength : 0);
      const fixedBytes = _a.byteLength + _b.byteLength + _o.byteLength + (prevStatus ? prevStatus.byteLength : 0);
      // bytes = populated ring lanes; allocatedBytes = reserved ring capacity.
      // Dynamic JS objects (tags/live snapshots) are outside this typed-array budget.
      // One scratch result, refilled per call (several per scrub frame): a caller that keeps it across calls copies it.
      const w = winInfo;
      w.t0 = count ? times[head] : 0; w.t1 = count ? times[(head + count - 1) % cap] : 0; w.frames = count;
      w.cars = nCars; w.bytes = count ? frameBytes(nCars) * count : 0; w.allocatedBytes = allocatedBytes; w.fixedBytes = fixedBytes;
      return w;
    }
    const winInfo = { t0: 0, t1: 0, frames: 0, cars: 0, bytes: 0, allocatedBytes: 0, fixedBytes: 0 };
    // Chronological ring order, so the last sample at or before t is a binary search (ties keep the later one).
    function frameIndexAt(t) {
      let lo = 0, hi = count - 1, k = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (times[(head + mid) % cap] <= t) { k = mid; lo = mid + 1; } else hi = mid - 1;
      }
      return k < 0 ? -1 : (head + k) % cap;
    }
    const _a = new Float32Array(FLOATS), _b = new Float32Array(FLOATS), _o = new Float32Array(FLOATS);
    // `out` (apply's pooled snapshot) reuses its cars array and rows; the public at() passes none and gets fresh ones.
    function at(t, out) {
      // NaN survives the clamp below and would pose every car at NaN (hunt #5694 B10).
      if (!count || !Number.isFinite(t)) return null;
      const w = windowInfo();
      const tt = clamp(t, w.t0, w.t1);
      let i0 = frameIndexAt(tt);
      if (i0 < 0) i0 = head;
      let i1 = i0, u = 0;
      const k0 = (i0 - head + cap) % cap;
      if (k0 < count - 1) i1 = (i0 + 1) % cap;
      const t0 = times[i0], t1 = times[i1];
      if (i1 !== i0 && t1 > t0) u = (tt - t0) / (t1 - t0);
      // Across a break or a teleport there is no motion to blend: snap to the
      // nearer real sample (ties keep the earlier one).
      const snapU = u > 0.5 ? 1 : 0, cut = i1 !== i0 && brk[i1] === 1;
      const cars = out ? out.cars : [], L = (G.track && G.track.total) || 0;
      if (out) cars.length = nCars;
      for (let c = 0; c < nCars; c++) {
        readCar(_a, i0, c);
        readCar(_b, i1, c);
        let snap = cut;
        if (!cut && i1 !== i0) {
          // Per-car teleport (RECOVER, an AI rescue, a debug jump): a world-space
          // step past anything its recorded speed covers in the gap. Never
          // clears the ring — the crash that led to a RECOVER stays watchable.
          const reach = JUMP_M + Math.max(Math.abs(_a[3]), Math.abs(_b[3])) * Math.max(0, t1 - t0);
          snap = Math.hypot(_b[4] - _a[4], _b[6] - _a[6]) > reach;
        }
        if (snap) _o.set(snapU ? _b : _a);   // the recorded floats, bit-exact
        else lerpCar(_o, _a, _b, u, L);
        const st = status[(snap && snapU ? i1 : i0) * nCars + c];
        let row = out ? cars[c] : null;
        if (!row) { row = {}; cars[c] = row; }
        row.s = _o[0]; row.x = _o[1]; row.head = _o[2]; row.speed = _o[3];
        row.px = _o[4]; row.py = _o[5]; row.pz = _o[6]; row.steer = _o[7]; row.yawVis = _o[8];
        row.steerVis = _o[9];
        row.status = st;
        row.deploying = !!(st & DEPLOYING); row.offroad = st & OFFROAD ? 1 : 0;
        const qa = (i0 * nCars + c) * AUXN, qb = (i1 * nCars + c) * AUXN, ua = snap ? snapU : u;
        for (let k = 0; k < AUX.length; k++) row[AUX[k]] = (aux[qa + k] + (aux[qb + k] - aux[qa + k]) * ua) / 255;
        for (let k = 0; k < SIGNED.length; k++) {
          const m = SIGNED_MAX[k], va = signedValue(aux[qa + AUX.length + k], m), vb = signedValue(aux[qb + AUX.length + k], m);
          row[SIGNED[k]] = va + (vb - va) * ua;
        }
        // The stop blends only between two in-box samples: across its first or last frame it takes the
        // shown sample's, as status does, so the jacks never flash through a blend with "not in the box".
        const ba = aux[qa + BOX], bb = aux[qb + BOX];
        const bv = ba && bb ? ba + (bb - ba) * ua : (snap && snapU ? bb : ba);
        row.box = bv ? (bv - 1) / 254 : -1;
      }
      // k: the chronological frame the shown pose belongs to (the far side of a break once it is shown).
      if (out) { out.t = tt; out.k = k0 + (cut && snapU ? 1 : 0); return out; }
      return { t: tt, cars };
    }
    function snapLive(cars) {
      return (cars || []).map((c) => {
        const p = {};
        for (const k of poseFields()) if (Object.prototype.hasOwnProperty.call(c, k)) p[k] = c[k];
        return p;
      });
    }
    function restoreLive(cars, poses) {
      const fields = poseFields();
      for (let i = 0; i < Math.min(cars.length, poses.length); i++) {
        for (const k of fields) {
          if (Object.prototype.hasOwnProperty.call(poses[i], k)) cars[i][k] = poses[i][k];
          else delete cars[i][k];
        }
      }
    }
    function applyPose(cars, poses) {
      const n = Math.min(cars.length, poses.length);
      for (let i = 0; i < n; i++) {
        const c = cars[i], p = poses[i];
        c.s = p.s; c.x = p.x; c.head = p.head; c.speed = p.speed;
        c.px = p.px; c.py = p.py; c.pz = p.pz; c.steer = p.steer;
        c.steerVis = p.steerVis; c._whlVis = clamp(p.steerVis, -1, 1);
        // Paused frames retain renderAlpha: both interpolation endpoints must
        // belong to this recorded pose, never the live frame we paused from.
        c.yawVis = p.yawVis;
        c.rPrevS = p.s; c.rPrevX = p.x; c.rPrevPx = p.px; c.rPrevPz = p.pz;
        c.rPrevHead = p.head; c.rPrevYawVis = p.yawVis;
        // What the effects and cameras read: the paused moment's slide, lock or boost must not play over the footage.
        for (let k = 0; k < AUX.length; k++) c[AUX[k]] = p[AUX[k]];
        for (let k = 0; k < SIGNED.length; k++) c[SIGNED[k]] = p[SIGNED[k]];
        c.deploying = p.deploying; c.offroad = !!p.offroad;
        // The recorded stop, not the live one: a car paused in its box replays its lap on its wheels.
        const inBox = p.box >= 0;
        if (inBox) c.pitState = "box"; else if (c.pitState === "box") c.pitState = "none";
        // Private pose rows refresh in place on every apply. Register once per
        // car and reclaim the mapping if another replay took ownership.
        if (scrubPoseByCar.get(c) !== p) { p.owner = audioOwner; scrubPoseByCar.set(c, p); }
        p.slot = i;
      }
      if (typeof GameAudio !== "undefined" && GameAudio.syncReplayRpms) GameAudio.syncReplayRpms(cars);   // revs follow the replayed speed
    }
    function beginScrub(showControls = true) {
      if (!allowed()) return false;
      if (!scrubbing) discardTimeline(G.raceT);   // a paused clock jump can precede the next sample
      if (scrubbing || count < 2) return false;
      liveSnap = snapLive(G.cars);
      audioCars = G.cars.slice(); revalidate();
      scrubbing = true; shownK = -1;
      scrubPlaying = true;
      scrubRate = 1;
      const w = windowInfo();
      const last = lastRecordedTag(w);
      scrubT = last ? last.t : Math.max(w.t0, w.t1 - 5);
      apply(scrubT);
      if (showControls) { showDock(); paintDock(); }
      return true;
    }
    function snapCamera(paint) {
      // Photo/tools and results/director shots own dbgCam; a scrub must not
      // reseed their camera or clear their look state. The live rig uses the
      // same complete reset as WATCH seeks (including its outer anchor).
      snapped = !photoState.mode && !G.dbgCam && !!G.snapGameCam;
      if (snapped) G.snapGameCam(paint);
    }
    const _applySnap = { t: 0, k: 0, cars: [] };   // private rows also back the active audio and pit lookup
    let snapped = false;   // last apply() ran snapGameCam, which already resets the follows (no second reset)
    let shownK = -1;       // out.k of the last applied pose
    function apply(t, continuous = false) {
      if (!scrubbing) return false;
      revalidate();   // a seek re-checks the field; tickScrub already did for its frame
      return applyFrame(t, continuous);
    }
    function applyFrame(t, continuous) {
      // Indexed footage belongs to the captured field, never replacement cars.
      // The field was replaced mid-scrub: end the scrub (no live restore — the
      // snapshot belongs to the old cars), or tickScrub keeps advancing the
      // clock over a frozen field (hunt #5694 B8).
      if (!audioOwner.valid()) { endScrub(); return false; }
      const snap = at(t, _applySnap);
      if (!snap) return false;
      // PLAYBACK keeps the damping except across a timeline break or the followed car's teleport (#5021).
      const f = G.player && G.cars.indexOf(G.player) >= 0 ? G.player : G.cars[0];
      const fx = f ? f.px : 0, fz = f ? f.pz : 0, fv = f ? Math.abs(f.speed || 0) : 0, gap = Math.abs(snap.t - scrubT);
      let jump = false;
      if (continuous && shownK >= 0) for (let k = shownK + 1; k <= snap.k && !jump; k++) jump = brk[(head + k) % cap] === 1;
      scrubT = snap.t;
      applyPose(G.cars, snap.cars);
      if (continuous && !jump && f) jump = Math.hypot(f.px - fx, f.pz - fz) > JUMP_M + Math.max(fv, Math.abs(f.speed || 0)) * gap;
      shownK = snap.k;
      snapped = false;
      if (!continuous || jump) snapCamera();   // public apply / slider / LAST are seeks
      return true;
    }
    // Pick recorded timestamps, not +/-1/HZ: a slow frame may skip samples. Chronological
    // ring order (frameIndexAt), so a binary search: paintDock asks twice per scrub frame (#5694 I5).
    function adjacentFrame(t, direction) {
      if (direction !== -1 && direction !== 1) return null;   // an empty ring falls through to null
      let lo = 0, hi = count - 1, k = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1, time = times[(head + mid) % cap];
        if (direction < 0) { if (time < t - 1e-9) { k = mid; lo = mid + 1; } else hi = mid - 1; }
        else if (time > t + 1e-9) { k = mid; hi = mid - 1; } else lo = mid + 1;
      }
      return k < 0 ? null : times[(head + k) % cap];
    }
    function stepFrame(direction) {
      if (!scrubbing || sheetBusy || !allowed() || (direction !== -1 && direction !== 1)) return false;
      flushScrubInput();
      scrubPlaying = false;
      const t = adjacentFrame(scrubT, direction);
      if (t === null) { paintDock(); return false; }
      const ok = apply(t);
      if (ok && !snapped) {
        // A seek is a cut; never ease from the unrelated pre-step framing.
        if (typeof CamFeel !== "undefined") CamFeel.resetFollow();
        if (typeof GameCams !== "undefined") GameCams.resetSmoothing();
      }
      paintDock();
      return ok;
    }
    function endScrub() {
      if (!scrubbing) return false;
      // Exit can precede the first tick after a field change. Both the live snapshot
      // and the indexed recording belong exclusively to the previous cars.
      revalidate();
      if (audioOwner.valid()) {
        sheetGeneration++; sheetBusy = false; scrubInputU = null;
        audioOwner.release();
        restoreLive(G.cars, liveSnap);
        scrubbing = false; liveSnap = null; scrubPlaying = true;
        hideDock();
      } else reset();
      snapCamera(!!G.paused);   // restore the live timeline before the next rendered frame; a paused game draws none, so paint it (#14771)
      return true;
    }
    function isScrubbing() { return scrubbing; }
    // PLAY at t1 restarts from t0 (#11165).
    function togglePlay() {
      if (!scrubbing || sheetBusy) return false;
      flushScrubInput();
      scrubPlaying = !scrubPlaying;
      if (scrubPlaying) { const w = windowInfo(); if (scrubT >= w.t1 - 1e-9) apply(w.t0); }
      paintDock();
      return scrubbing && scrubPlaying;
    }
    function lastTag() {
      return tags[tags.length - 1] || null;
    }
    function tagsOf() {
      return tags.map((g) => ({ kind: g.kind, t: g.t, car: g.car }));
    }
    function lastRecordedTag(w) {
      for (let i = tags.length - 1; i >= 0; i--) {
        if (tags[i].t >= w.t0 && tags[i].t <= w.t1) return tags[i];
      }
      return null;
    }
    function jumpLastTag() {
      if (!scrubbing) return false;
      const tag = lastRecordedTag(windowInfo());
      if (!tag) return false;
      scrubInputU = null;
      return apply(tag.t);
    }
    function tickScrub(dt) {
      if (!scrubbing) return false;
      revalidate();   // one field walk per rendered scrub frame, shared by apply and every per-car lookup
      if (!sheetBusy && scrubPlaying && dt > 0) {
        const w = windowInfo();
        scrubT = Math.min(w.t1, scrubT + dt * scrubRate);
        applyFrame(scrubT, true);   // playback retains normal rig damping
        if (scrubT >= w.t1) scrubPlaying = false;
      }
      paintDock();
      return true;
    }
    function statusOf() {
      return Object.assign({
        scrubbing, scrubT, scrubRate, scrubPlaying, tags: tags.length,
      }, windowInfo());
    }

    async function contactSheet(tagIndex) {
      if (sheetBusy || !allowed() || !G.paused || !scrubbing || typeof PhotoStudio === "undefined") return false;
      const tag = tags[tagIndex], w = windowInfo();
      if (!tag || tag.t < w.t0 || tag.t > w.t1 || w.t1 - w.t0 < 2 / HZ) return false;
      flushScrubInput();
      const moment = clamp(tag.t, w.t0, w.t1);
      const times = [Math.max(w.t0, moment - 1), moment, Math.min(w.t1, moment + 1)];
      const photoPose = () => photoState.cam ? JSON.stringify([photoState.cam.pos, photoState.cam.yaw, photoState.cam.pitch, photoState.cam.fov]) : null;
      const debugPose = () => G.dbgCam ? JSON.stringify([G.dbgCam.eye, G.dbgCam.target, G.dbgCam.fov, G.dbgCam.roll]) : null;
      // The cold Studio stub omits generation until the first capture loads its closed session (generation 0).
      const studioOwner = () => { if (typeof PhotoStudio.state !== "function") return null; const state = PhotoStudio.state(); return JSON.stringify([state.open, state.generation ?? 0]); };
      const saved = { t: scrubT, playing: scrubPlaying, rate: scrubRate, paused: G.paused, mode: G.camMode,
        dbg: G.dbgCam, player: G.player, photo: photoState.cam, photoMode: photoState.mode,
        photoPose: photoPose(), dbgPose: debugPose(), studio: studioOwner() };
      let ownedT = scrubT;
      const generation = ++sheetGeneration; sheetBusy = true; sheetCancelled = false; scrubPlaying = false; paintDock();
      // Check camera INPUTS/identities, not rendered eye/FOV damping outputs.
      // A user acquiring a camera or moving the scrub owns the newer state.
      const owns = () => generation === sheetGeneration && scrubbing && allowed() && G.paused === saved.paused &&
        G.camMode === saved.mode && (G.dbgCam === saved.dbg || saved.photoMode && debugPose() === saved.dbgPose) && G.player === saved.player && photoState.mode === saved.photoMode &&
        photoState.cam === saved.photo && photoPose() === saved.photoPose && debugPose() === saved.dbgPose && studioOwner() === saved.studio &&
        scrubT === ownedT && !scrubPlaying && scrubRate === saved.rate;
      const cancelled = () => sheetCancelled || !owns();
      const seek = (t) => {
        if (!owns()) throw new Error("Contact sheet ownership changed");
        if (!apply(t)) throw new Error("Replay frame unavailable");
        ownedT = scrubT;
        if (snapped) return;
        if (typeof CamFeel !== "undefined") { CamFeel.resetFollow(); CamFeel.resetFreeLook(); CamFeel.resetLatch(); }
        if (typeof GameCams !== "undefined") GameCams.resetSmoothing();
      };
      const say = (text) => { if (generation === sheetGeneration && typeof document !== "undefined") { const el = document.getElementById("pm-replay-sheet-status"); if (el) el.textContent = text; } };
      say("Capturing before, moment and after…");
      try { const ok = await PhotoStudio.contactSheet(times, seek, cancelled); if (cancelled()) return false; say("Contact sheet PNG download requested."); return ok; }
      catch (e) { say(sheetCancelled || (typeof PhotoStudio.shareCancelled === "function" && PhotoStudio.shareCancelled(e)) ? "Capture cancelled." : "Contact sheet unavailable. Try again."); Log.warn("ui", "Contact sheet failed", e); return false; }
      finally {
        // A throwing restore seek must not skip the dock reset (#11403 F1).
        try {
          if (owns()) { seek(saved.t); scrubPlaying = saved.playing; scrubRate = saved.rate; }
        } catch (e) { Log.warn("ui", "Contact sheet restore failed", e); }
        if (generation === sheetGeneration) { sheetBusy = false; paintDock(); }
      }
    }

    function cancelContactSheet() { sheetCancelled = true; }

    // Pause-card REPLAY + scrub dock (JS-built — no shell-node growth).
    function ensureButton() {
      if (typeof document === "undefined") return;
      if (document.getElementById("pm-replay")) return;
      const resume = document.getElementById("pm-resume");
      if (!resume || !resume.parentNode) return;
      const b = document.createElement("button");
      b.id = "pm-replay";
      b.type = "button";
      b.textContent = "INSTANT REPLAY";
      b.title = "Instant replay · up to 20 seconds of recent driving";
      b.hidden = true;
      b.onclick = () => {
        if (!beginScrub()) return;
        const menu = document.getElementById("pausemenu");
        if (menu) menu.hidden = true;
        document.getElementById("pm-replay-scrub")?.focus();
        Log.info("game", "ReplayBuf.scrub t=" + scrubT.toFixed(2));
      };
      // First tile of the pause card's RACE TOOLS tray when it exists.
      const tray = document.getElementById("pm-quick-doors");
      if (tray) tray.insertBefore(b, tray.firstChild);
      else resume.parentNode.insertBefore(b, resume.nextSibling);
    }
    function flushScrubInput() {
      const u = scrubInputU;
      scrubInputU = null;
      if (u === null || sheetBusy || !scrubbing) return;
      const w = windowInfo();
      apply(w.t0 + (w.t1 - w.t0) * u);
    }
    function ensureDock() {
      if (typeof document === "undefined") return null;
      let dock = document.getElementById("pm-replay-dock");
      if (dock) return dock;
      dock = document.createElement("div");
      dock.id = "pm-replay-dock";
      dock.hidden = true;
      // Styled by `#pm-replay-dock` in css/dialogs.css (safe-area, wrap, tokens).
      dock.setAttribute("role", "group");
      dock.setAttribute("aria-label", "Instant replay");
      dock.innerHTML =
        '<button type="button" id="pm-replay-exit">BACK TO PAUSE</button>' +
        '<button type="button" id="pm-replay-play">PAUSE</button>' +
        '<button type="button" id="pm-replay-last" aria-describedby="pm-replay-event-help">LAST MARKED EVENT</button>' +
        '<span id="pm-replay-event-help">No marked event in this replay.</span>' +
        '<button type="button" id="pm-replay-prev" aria-label="Previous recorded frame">← FRAME</button>' +
        '<button type="button" id="pm-replay-next" aria-label="Next recorded frame">FRAME →</button>' +
        '<button type="button" id="pm-replay-rate">1×</button>' +
        '<input id="pm-replay-scrub" type="range" min="0" max="1000" value="1000" aria-label="Replay position">' +
        '<span id="pm-replay-label">0.0</span>' +
        '<select id="pm-replay-tag" aria-label="Contact sheet moment"></select>' +
        '<button type="button" id="pm-replay-sheet">CONTACT SHEET PNG</button>' +
        '<button type="button" id="pm-replay-sheet-cancel" hidden>CANCEL CAPTURE</button>' +
        '<span id="pm-replay-sheet-status" role="status"></span>';
      (document.body || document.documentElement).appendChild(dock);
      dock.querySelector("#pm-replay-sheet-cancel").onclick = cancelContactSheet;
      dock.querySelector("#pm-replay-sheet").onclick = () => contactSheet(+dock.querySelector("#pm-replay-tag").value);
      dock.querySelector("#pm-replay-exit").onclick = () => {
        endScrub();
        const menu = document.getElementById("pausemenu");
        if (menu && G.paused) {
          menu.hidden = false;
          document.getElementById("pm-replay")?.focus();
        }
      };
      dock.querySelector("#pm-replay-play").onclick = togglePlay;
      dock.querySelector("#pm-replay-prev").onclick = () => stepFrame(-1);
      dock.querySelector("#pm-replay-next").onclick = () => stepFrame(1);
      dock.querySelector("#pm-replay-last").onclick = () => { if (!sheetBusy) { jumpLastTag(); paintDock(); } };
      dock.querySelector("#pm-replay-rate").onclick = () => {
        if (sheetBusy) return;
        const i = RATES.indexOf(scrubRate);
        scrubRate = RATES[(i + 1) % RATES.length];
        paintDock();
      };
      dock.querySelector("#pm-replay-scrub").oninput = (ev) => {
        if (sheetBusy) return;
        scrubPlaying = false;
        scrubInputU = (+ev.target.value || 0) / 1000;
        if (scrubInputRaf) return;
        const flush = () => {
          scrubInputRaf = 0;
          if (scrubInputU === null) return;
          flushScrubInput();
          paintDock();
        };
        if (typeof requestAnimationFrame === "function") scrubInputRaf = requestAnimationFrame(flush);
        else flush();
      };
      return dock;
    }
    function showDock() {
      const d = ensureDock();
      if (d) { d.hidden = false; dockMover(d); }
    }
    // MOVE / FOLD (#10923): PanelDock (lazy, js/ui/panel-dock.js) adds the grip and fold buttons; attach is idempotent.
    function dockMover(d) {
      const go = () => PanelDock.attach(d, { id: "replay", label: "replay controls" });
      if (typeof PanelDock !== "undefined") return go();
      if (typeof ScriptLoader === "undefined") return;
      ScriptLoader.create().load(["js/ui/panel-dock.js"], [], { strict: true })
        .then(() => typeof PanelDock !== "undefined" && go(), (e) => Log.warn("game", "replay dock mover did not load: " + (e && e.message || e)));
    }
    function hideDock() {
      if (typeof document === "undefined") return;
      const d = document.getElementById("pm-replay-dock");
      if (d) d.hidden = true;
      const message = document.getElementById("pm-replay-sheet-status");
      if (message) message.textContent = "";
    }
    // One getElementById per frame (the dock itself); the rest re-resolve only when the dock is replaced.
    const DOCK_IDS = { play: "pm-replay-play", rate: "pm-replay-rate", scrub: "pm-replay-scrub", label: "pm-replay-label",
      prev: "pm-replay-prev", next: "pm-replay-next", picker: "pm-replay-tag", sheet: "pm-replay-sheet",
      cancel: "pm-replay-sheet-cancel", last: "pm-replay-last", eventHelp: "pm-replay-event-help" };
    function dockEls() {
      const dock = document.getElementById("pm-replay-dock");
      if (!dockRefs || dockRefs.dock !== dock || !dock) {
        dockRefs = { dock };
        for (const k in DOCK_IDS) dockRefs[k] = document.getElementById(DOCK_IDS[k]);
        painted.clear();
      }
      return dockRefs;
    }
    function put(el, prop, value) {
      if (!el) return;
      const slot = painted.get(el) || (painted.set(el, {}), painted.get(el));
      if (slot[prop] === value && el[prop] === value) return;
      el[prop] = value; slot[prop] = value;
    }
    function paintDock() {
      if (typeof document === "undefined" || !scrubbing) return;
      const w = windowInfo();
      const { play, rate, scrub, label, prev: prevFrame, next: nextFrame, picker, sheet, cancel, last, eventHelp } = dockEls();
      put(play, "textContent", scrubPlaying ? "PAUSE" : "PLAY");
      put(rate, "textContent", scrubRate + "×");
      // A finger on the slider owns its value until the coalesced apply lands.
      if (scrub && w.t1 > w.t0 && scrubInputU === null) {
        const u = (scrubT - w.t0) / (w.t1 - w.t0);
        put(scrub, "value", String(Math.round(clamp(u, 0, 1) * 1000)));
      }
      put(label, "textContent", scrubT.toFixed(3) + "s");
      put(prevFrame, "disabled", sheetBusy || adjacentFrame(scrubT, -1) === null);
      put(nextFrame, "disabled", sheetBusy || adjacentFrame(scrubT, 1) === null);
      if (picker && !sheetBusy) {
        // The tag list changes only on pushTag or a moved window: no per-frame stringify.
        const key = tagsRev + "|" + tags.length + "|" + w.t0 + "|" + w.t1;
        if (picker !== tagPicker || key !== tagOptionsKey) {
          const visible = tags.map((tag, i) => [i, tag]).filter(([, tag]) => tag.t >= w.t0 && tag.t <= w.t1);
          const selected = picker.value; picker.replaceChildren();
          visible.forEach(([i, tag]) => {
            const option = document.createElement("option"); option.value = String(i); option.textContent = tag.kind + " · " + tag.t.toFixed(1) + "s"; picker.appendChild(option); });
          if (Array.from(picker.options || picker.children).some((o) => o.value === selected)) picker.value = selected;
          tagPicker = picker; tagOptionsKey = key;
        }
      }
      put(cancel, "hidden", !sheetBusy);
      put(picker, "disabled", sheetBusy);
      if (sheet) {
        put(sheet, "disabled", sheetBusy || !allowed() || !G.paused || !picker || !picker.children.length || w.t1 - w.t0 < 2 / HZ);
        put(sheet, "textContent", sheetBusy ? "CAPTURING…" : "CONTACT SHEET PNG");
      }
      const hasEvent = !!lastRecordedTag(w);
      put(last, "disabled", sheetBusy || !hasEvent);
      put(eventHelp, "hidden", hasEvent);
      for (const el of [play, rate, scrub]) put(el, "disabled", sheetBusy);
    }
    function refreshButton() {
      if (!scrubbing) discardTimeline(G.raceT);
      ensureButton();
      const b = typeof document !== "undefined" ? document.getElementById("pm-replay") : null;
      if (!b) return;
      const w = windowInfo();
      b.hidden = !allowed() || w.frames < HZ * 3;   // need ~3 s before offering
    }
    /** game.js call-site helpers — keep the entry thin. */
    function onRaceStart(cars) { if (allowed()) reset(cars); else release(); }
    function onTick(raceT, cars, st) {
      if (st !== "race" && st !== "count") return;
      sample(raceT, cars);
    }
    function onPause(p) {
      endScrub();
      if (p) refreshButton();
    }

    return {
      sample, clear, release, breakTimeline, reset, pushTag, window: windowInfo, at,
      beginScrub, apply, endScrub, contactSheet, cancelContactSheet, isScrubbing, lastTag, jumpLastTag, tags: tagsOf,
      tickScrub, stepFrame, togglePlay, adjacentFrame, status: statusOf,
      refreshButton, ensureButton,
      onRaceStart, onTick, onPause,
    };
  }

  return {
    create, audioRetired, audioPose, boxU, HZ, WINDOW_S, FLOATS, MAX_CARS, MAX_FRAMES, MAX_BYTES,
    frameBytes, budgetOk, capacityFor, lerpCar,
  };
})();
Object.freeze(ReplayBuf);
