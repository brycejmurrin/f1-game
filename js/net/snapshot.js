/* NetSnapshot — what actually goes on the wire, and how a rival is drawn smoothly from packets that arrive late, out of order, or not at all. WHY STATE AND NOT IN… */
"use strict";

const NetSnapshot = (function () {
  const TYPE_SNAPSHOT = 1;
  // A MULTI-ENTRY packet whose cars were posed at DIFFERENT moments: the host's
  // relay (every other guest's car in one datagram instead of one each) and,
  // later, its AI. Each entry is the 13-byte car plus a u16 AGE — milliseconds
  // it is older than the header tick — so every pose keeps its own stamp.
  // Type 2 is free (session.js: 3/4 are PING/PONG); a build that does not know
  // it drops it as an unknown type, and the handshake refuses mixed builds.
  const TYPE_AGED = 2;

  const CAR_BYTES = 13;
  const AGED_BYTES = CAR_BYTES + 2;
  const SNAP_HEADER = 6;             // type u8 + tick u32 + count u8
  const MAX_AGE_MS = 65535;

  const TAU = Math.PI * 2;
  const MAX_AHEAD_MS = 3000;         // createInterp().push refuses a tick further ahead than this
  // Adjacent samples farther apart than this are a dropout, not jitter: at()
  // snaps to the newer pose instead of lerping across the hole (#3288).
  // Well under netplay's STALE_MS (2000) and above a honest publish interval.
  const MAX_INTERP_GAP_MS = 500;
  const U16 = 65536;

  // Flags packed above the gear nibble.
  const F_DEPLOY = 0x10, F_OFFROAD = 0x20, F_KERB = 0x40, F_BRAKE = 0x80;

  const clamp = M4.clamp;                     // shared scalar helper (js/core/mat4.js)
  const i32 = (v) => (v | 0);

  const encS = (s) => clamp(Math.round(s * 100), 0, 4294967295) >>> 0;
  const decS = (v) => v / 100;
  const encX = (x) => clamp(Math.round(x * 100), -32768, 32767) | 0;
  const decX = (v) => v / 100;
  const encV = (v) => clamp(Math.round(v * 100), -32768, 32767) | 0;
  const decV = (v) => v / 100;
  const encH = (h) => (Math.round((((h % TAU) + TAU) % TAU) / TAU * U16) % U16) & 0xffff;
  const decH = (v) => (v / U16) * TAU;

  // `head` (optional): the heading to send when the car's own c.head is not one (an AI car, netplay.js relayPush).
  // `posed`: a guest's car the host passes on. Its brake is the flag that arrived (c.braking, poseRemote); a car
  // driven on this phone, the host's AI included, has c.brakeDemand, and c.braking only from an older pose (#16477).
  function writeCar(dv, off, id, c, head, posed) {
    dv.setUint8(off, id & 0xff);
    dv.setUint32(off + 1, encS(c.s || 0));
    dv.setInt16(off + 5, encX(c.x || 0));
    dv.setUint16(off + 7, encH((head == null ? c.head : head) || 0));
    dv.setInt16(off + 9, encV(c.speed || 0));
    let gf = clamp(i32(c.gear || 1), 0, 15);
    if (c.deploying) gf |= F_DEPLOY;
    if (c.offroad) gf |= F_OFFROAD;
    if (c.onKerb) gf |= F_KERB;
    if (posed ? c.braking : c.brakeDemand > 0) gf |= F_BRAKE;
    dv.setUint8(off + 11, gf);
    dv.setUint8(off + 12, clamp(i32(c.lap || 0), 0, 255));
    return off + CAR_BYTES;
  }
  // `age` is set in the literal, never added after: one hidden class for every
  // decoded car, plain or aged; interp re-reads these each frame (#12890 N7).
  function readCar(dv, off, age) {
    const gf = dv.getUint8(off + 11);
    return {
      id: dv.getUint8(off),
      s: decS(dv.getUint32(off + 1)),
      x: decX(dv.getInt16(off + 5)),
      head: decH(dv.getUint16(off + 7)),
      speed: decV(dv.getInt16(off + 9)),
      gear: gf & 0x0f,
      deploying: !!(gf & F_DEPLOY),
      offroad: !!(gf & F_OFFROAD),
      onKerb: !!(gf & F_KERB),
      braking: !!(gf & F_BRAKE),
      lap: dv.getUint8(off + 12),
      age,
    };
  }

  function wireId(id) {
    // null/false/"3"/1.5 all pass `id >= 0` in JS, then `id & 0xff` folds them
    // onto 0 (or another car). Only a true integer 0..255 is a wire id.
    return Number.isInteger(id) && id >= 0 && id <= 255;
  }

  // Both encoders count the valid entries first and write them in a second pass: the copied `list` they
  // built was one array per packet (20-40 a second per guest on a host).
  const validEntry = (e) => !!e && wireId(e.id);
  const validAged = (e) => !!e && wireId(e.id) && Number.isFinite(e.at);
  function encodeSnapshot(tick, entries) {
    const src = entries || [];
    let n = 0;
    for (let i = 0; i < src.length && n < 255; i++) if (validEntry(src[i])) n++;
    const buf = new ArrayBuffer(SNAP_HEADER + n * CAR_BYTES);
    const dv = new DataView(buf);
    dv.setUint8(0, TYPE_SNAPSHOT);
    dv.setUint32(1, tick >>> 0);
    dv.setUint8(5, n);
    let off = SNAP_HEADER;
    for (let i = 0, w = 0; w < n; i++) {
      const e = src[i];
      if (!validEntry(e)) continue;
      off = writeCar(dv, off, e.id, e.car); w++;
    }
    return new Uint8Array(buf);
  }

  // entries: [{ id, car, at, head?, posed? }] — `at` the moment that pose was true, in the
  // sender's clock. The header tick is the NEWEST at; each age is tick − at.
  function encodeAged(entries) {
    const src = entries || [];
    let tick = -Infinity, n = 0;
    for (let i = 0; i < src.length && n < 255; i++) {
      const e = src[i];
      if (!validAged(e)) continue;
      n++;
      if (e.at > tick) tick = e.at;
    }
    const buf = new ArrayBuffer(SNAP_HEADER + n * AGED_BYTES);
    const dv = new DataView(buf);
    const t = n ? Math.round(tick) : 0;
    dv.setUint8(0, TYPE_AGED);
    dv.setUint32(1, t >>> 0);
    dv.setUint8(5, n);
    let off = SNAP_HEADER;
    for (let i = 0, w = 0; w < n; i++) {
      const e = src[i];
      if (!validAged(e)) continue;
      off = writeCar(dv, off, e.id, e.car, e.head, e.posed);
      dv.setUint16(off, clamp(Math.round(t - e.at), 0, MAX_AGE_MS)); off += 2; w++;
    }
    return new Uint8Array(buf);
  }

  // Packets arrive at the publish rate, so a bad peer would flood: log the
  // first drop per reason, then every 256th.
  const dropCounts = Object.create(null);
  function dropped(reason) {
    const n = (dropCounts[reason] = (dropCounts[reason] || 0) + 1);
    if (n === 1 || n % 256 === 0) Log.debug("net", "snapshot dropped (" + reason + "), count " + n);
    return null;
  }

  function decodeSnapshot(bytes) {
    const dv = toView(bytes);
    if (!dv || dv.byteLength < SNAP_HEADER) return dropped("short or non-binary");
    const type = dv.getUint8(0);
    if (type !== TYPE_SNAPSHOT && type !== TYPE_AGED) return dropped("type " + type);
    const aged = type === TYPE_AGED;
    const n = dv.getUint8(5);
    const per = aged ? AGED_BYTES : CAR_BYTES;
    if (dv.byteLength < SNAP_HEADER + n * per) return dropped("truncated car list");
    const cars = [];
    let off = SNAP_HEADER;
    for (let i = 0; i < n; i++) {
      // age: ms older than the header tick (0 for a plain snapshot)
      cars.push(readCar(dv, off, aged ? dv.getUint16(off + CAR_BYTES) : 0)); off += per;
    }
    return { type, tick: dv.getUint32(1), cars };
  }

  function toView(bytes) {
    if (!bytes) return null;
    if (bytes instanceof DataView) return bytes;
    if (bytes instanceof ArrayBuffer) return new DataView(bytes);
    if (ArrayBuffer.isView(bytes)) return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return null;
  }

  function createInterp(opts) {
    return NetInterp.create(opts, { TAU, MAX_AHEAD_MS, MAX_INTERP_GAP_MS, dropped });
  }

  // Race-state digest (#7509 Ph8, D4 A). A simulating host and a posing guest
  // disagree on position by design, so s / x / speed / heading are not in it.
  // One row per wire id (lap, finished, retired) plus the caution level: equal
  // inputs compare equal, and any one of those fields changing does not.
  // `cars` entries carry `id` (the wire id); anything that is not 0..255 is omitted.
  function stateDigest(cars, caution) {
    const levelN = Number(caution);
    const level = Number.isFinite(levelN) ? clamp(Math.floor(levelN), 0, 4) : 0;
    const byId = new Map();
    const src = cars || [];
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (!c || !wireId(c.id)) continue;
      const lapN = Number(c.lap);
      byId.set(c.id, Object.freeze({
        id: c.id,
        lap: clamp(i32(Number.isFinite(lapN) ? lapN : 0), 0, 255),
        fin: c.finished ? 1 : 0,
        ret: c.retired ? 1 : 0,
      }));
    }
    const rows = [];
    for (const row of byId.values()) rows.push(row);
    rows.sort((a, b) => a.id - b.id);
    return Object.freeze({ caution: level, rows: Object.freeze(rows) });
  }

  return {
    TYPE_SNAPSHOT, TYPE_AGED, CAR_BYTES, AGED_BYTES, MAX_AHEAD_MS, MAX_INTERP_GAP_MS, encodeAged,
    encodeSnapshot, decodeSnapshot, stateDigest,
    // Shared with session.js, which decodes off the same channel.
    toView,
    createInterp,
  };
})();
Object.freeze(NetSnapshot);
