/* Timed garage service: blanket handlers, a rolling front jack and garage support.
 * Shared articulated bodies and cached props; no mesh rebuilds during playback. */
const GarageCrewService = (function () {
  "use strict";
  const { block, tube } = GaragePrims;
  const acc = GarageCrewDraw.acc;
  const ease = GarageCrewDraw.ease;
  const place = GarageCrewDraw.place;
  const phase = (t, a, b) => ease((t - a) / (b - a));
  // [side (+1 is +x), z, wheel |x|] per corner: the fronts at z 1.7, the rears at -1.6.
  const WHEELS = [[1, 1.7, .79], [-1, 1.7, .79], [1, -1.6, .76], [-1, -1.6, .76]];
  // Actors 0-3 handle the blankets, 4 runs the front jack, 5 plugs the
  // umbilical in, 6 is the engineer at the desk.
  function actors() {
    return Array.from({ length: 7 }, () => ({
      x: 0, z: 0, yaw: 0, door: 1, seconds: 0, calm: true, crouch: 0, lean: 0, hipLean: 0, handY: .85, reach: .03,
      walkDistance: 0, feet: null, footYaw: null, stance: new Float32Array(6), stanceYaw: new Float32Array(2),
    }));
  }

  // Writes into preallocated actors. Equipment crosses the lane only while
  // the car is parked; every actor and prop is back at the sides before roll-out.
  function layout(pose, out = actors()) {
    const t = Number.isFinite(pose.serviceTime) ? pose.serviceTime : 0, leaving = pose.direction === "out";
    layoutBlankets(out, pose, t, leaving);
    layoutJack(out[4], pose, t, leaving);
    layoutUmbilical(out[5], pose, t, leaving);
    layoutEngineer(out[6], pose);
    return out;
  }
  // Move each boot only during its own swing. The full approach
  // ends in double support so the blanket can be lifted or put down.
  function blanketSteps(a,distance,side) {
    a.tyreHandler=true;
    a.feet=a.stance;
    const u=distance/.225;
    for(let k=0;k<2;k++){
      const sign=k ? -1 : 1;
      const first=sign===side ? 0 : 1;
      const step=first+2*Math.max(0,Math.ceil((u-first-1)/2));
      const f=phase(u,step,step+1);
      const from=step===first ? 0 : step>=6 ? 6 : step-.5;
      const to=step>=4 ? 6 : step+1.5;
      a.stance[3*k]=sign*.207;
      a.stance[3*k+1]=.08+.045*4*f*(1-f);
      a.stance[3*k+2]=.225*(from+(to-from)*f)-distance;
    }
  }
  // The 1.35 m departure approach has six steps in 1.1 seconds. Keep
  // the middle strides even, braking into the shared blanket pickup.
  function approachTyre(t, lead) {
    if (t <= 0) return 0;
    if (t >= 1.1) return 1;
    const q = t / 1.1, ramp = .14;
    const travel = q < ramp ? .5 * q * q / ramp :
      q > 1 - ramp ? 1 - ramp - .5 * (1 - q) ** 2 / ramp : q - .5 * ramp;
    return travel / (1 - ramp) + .026 * (lead / .14) * Math.sin(Math.PI * q) ** 2;
  }
  function layoutBlankets(out, pose, t, leaving) {
    // The midpoint and both ends of travel are double-support marks.
    for (let i = 0; i < 4; i++) {
      // Independent weight transfer, with exact shared attach and clear marks.
      const lead = i === 0 ? -.13 : i === 1 ? .14 : i === 2 ? .065 : -.07;
      const approach = phase(t, leaving ? 0 : .3, leaving ? 1.1 : 1.9);
      const slide = phase(t, leaving ? 1.1 : 2.7, leaving ? 1.9 : 3.5);
      const lower = leaving ? 1 - phase(t, 1.9, 2.6) : phase(t, 1.9, 2.7);
      const retreat = phase(t, leaving ? 2.6 : 4, leaving ? 4.8 : 5.8);
      const u = approach + slide + retreat + (leaving ? 1-lower : lower);
      const clock = t + .72 * lead * Math.sin(Math.PI * u) ** 2;
      const arrive = leaving ? approachTyre(t, lead) : phase(clock, .3, 1.9);
      const pull = phase(clock, leaving ? 1.1 : 2.7, leaving ? 1.9 : 3.5);
      const lift = leaving ? 1 - phase(clock, 1.9, 2.6) : phase(clock, 1.9, 2.7);
      const back = phase(clock, leaving ? 2.6 : 4, leaving ? 4.8 : 5.8);
      const w = WHEELS[i], side = w[0], z = w[1], wx = w[2], a = out[i];
      const distance = leaving ? 1.35 * arrive - .675 * pull - .675 * back : .675 * arrive + .675 * pull - 1.35 * back;
      a.x = side * (2.8 - distance); a.z = z; a.yaw = -side * Math.PI / 2; a.walkDistance = -distance;
      blanketSteps(a,distance,side);
      const grasp = leaving ? phase(clock, .7, 1.1) : 1 - phase(clock, 3.5, 3.9);
      a.crouch = .16 * lift * grasp; a.lean = .16 * lift * grasp; a.hipLean = 0;
      a.handY = .85 + (.88 - .51 * lift + .35 - .85) * grasp;
      a.reach = .03 + (1.45 - wx - .215 - .03) * grasp;
      a.coverY = .88 - .51 * lift; a.coverAttached = leaving ? t >= 1.1 : t < 3.5;
      // Eyes find the grip before the weight shifts. The gaze comes
      // back to the bay once the tyre blanket clears the rim.
      const watch=pose.calm ? 0 : phase(t,leaving ? .34:.92,leaving ? .76:1.44)*
        (1-phase(t,leaving ? 1.5+lead:3.62+lead,leaving ? 2.24+lead:4.21+lead));
      a.nod = .14*grasp + .07*lift + .16*watch;
      a.turn = side * (.29*back + lead*(1-grasp) - .12*watch);
      // Shift toward the planted boot while its partner swings.
      const weight = pose.calm ? 0 : .016 * (a.stance[4] - a.stance[1]) / .045;
      a.transfer = lead * .22 * grasp + weight;
      // Counter-rotate the shoulders against the pelvis. Hands stop
      // swinging as they take the handles, before the cover moves.
      const stride = pose.calm ? 0 : (a.stance[2] - a.stance[5]) / .45;
      a.perform = !pose.calm;
      a.prop = "none";
      a.twist = stride * (.105 - .074 * grasp);
      a.swing = -.096 * stride * (1 - grasp);
      a.offset = .7 * weight * (1 - grasp);
      a.settle = grasp;
      a.coverX = side * wx; a.coverZ = z; a.coverReach = 1.45 - wx;
      a.seconds = pose.seconds; a.calm = pose.calm;
    }
  }
  // The jack runs in from the +x side, turns to face the nose and slides under
  // it, pumps while parked, and reverses that path on the way out.
  function layoutJack(j, pose, t, leaving) {
    j.z = 0; j.crouch = .08; j.lean = .14; j.hipLean = .14; j.handY = .92; j.reach = .52;
    if (leaving) {
      const back = phase(t, 0, 1.2), turn = phase(t, 1.2, 1.8), side = phase(t, 1.8, 4.8);
      j.x = 4.05 * side; j.z = 1.35 * back; j.yaw = -Math.PI + Math.PI / 2 * turn;
      j.walkDistance = side > 0 ? 4.05 * side : 1.35 * back;
      j.pump = 0; turning(j, turn, -Math.PI, -Math.PI / 2);
    } else {
      const travel = phase(t, .3, 2), turn = phase(t, 2, 2.7), insert = phase(t, 2.7, 3.8);
      j.x = 4.05 * (1 - travel); j.z = 1.35 * (1 - insert); j.yaw = -Math.PI / 2 - Math.PI / 2 * turn;
      j.walkDistance = insert > 0 ? -1.35 * insert : -4.05 * travel;
      turning(j, turn, -Math.PI / 2, -Math.PI);
      j.pump = t > 4 && t < 5.2 ? Math.sin(Math.PI * (t - 4) / 1.2) ** 2 : 0;
    }
    // Look through the turn, then follow the saddle as the jack seats.
    const anticipate = leaving ? phase(t,.90,1.42)-phase(t,1.42,1.97)
      : phase(t,1.66,2.15)-phase(t,2.15,2.89);
    j.turn = pose.calm ? 0 : (leaving ? .52 : -.52)*anticipate;
    j.nod = .14 + (leaving ? .20*(1-phase(t,.03,.8)) : .20*phase(t,2.5,3.1)) + .08*j.pump;
    j.transfer = pose.calm ? 0 : (leaving ? -.026 : .026)*anticipate;
    j.seconds = pose.seconds; j.calm = pose.calm;
  }
  // Side service umbilical: walk in after parking; unplug and retreat before roll-out.
  function layoutUmbilical(cable, pose, t, leaving) {
    const travel = leaving ? 1 - phase(t, .8, 2.5) : phase(t, .5, 2.4);
    const connect = leaving ? 1 - phase(t, 0, .8) : phase(t, 2.4, 3.2);
    cable.x = 3 - 1.35 * travel; cable.z = -.3; cable.yaw = -Math.PI / 2;
    cable.walkDistance = -1.35 * travel; cable.crouch = .16 * connect; cable.lean = .17 * connect; cable.hipLean = 0;
    cable.handY = .94 - .16 * connect; cable.reach = .34 + .24 * connect;
    cable.nod = .13 + .18*travel;
    cable.turn = pose.calm ? 0 : -.39*(1-travel);
    cable.transfer = pose.calm ? 0 : .026*connect;
    cable.seconds = pose.seconds; cable.calm = pose.calm; cable.connected = connect;
  }
  // Work at the existing monitor bank, clear of all tyre-handler routes.
  function layoutEngineer(engineer, pose) {
    const time = pose.seconds || 0;
    const typing = pose.calm ? 0 : .007*(Math.sin(time*13)+.44*Math.sin(time*23.5));
    engineer.x = -4.38; engineer.z = .6; engineer.yaw = -Math.PI / 2; engineer.walkDistance = 0;
    engineer.crouch = .1; engineer.lean = .18; engineer.hipLean = 0; engineer.handY = .964; engineer.reach = .46;
    const t = pose.serviceTime || 0;
    const check = pose.calm ? 0 : phase(t,1.12,1.67)*(1-phase(t,2.42,3.09));
    engineer.radio = "engineer";
    engineer.turn = .94*check;
    engineer.nod = .12-.34*check;
    engineer.transfer = -.032*check;
    engineer.offset = typing*(1-check);
    engineer.swing = pose.calm ? 0 : .022*Math.sin(3.9*time)*(1-check);
    engineer.seconds = pose.seconds; engineer.calm = pose.calm;
  }
  // Each foot lifts, turns and plants in world space in its own half-step.
  // Inverse yaw supplies 3D ankle targets while the torso keeps turning.
  function turning(actor, u, start, end) {
    actor.feet = null; actor.footYaw = null;
    if (u <= 0 || u >= 1) return;
    actor.feet = actor.stance; actor.footYaw = actor.stanceYaw;
    const c = Math.cos(actor.yaw), s = Math.sin(actor.yaw);
    for (let i = 0; i < 2; i++) {
      const x = i === 0 ? .1 : -.1, t = Math.max(0, Math.min(1, u * 2 - i)), e = ease(t);
      const ax = Math.cos(start) * x + Math.sin(start) * .03, az = -Math.sin(start) * x + Math.cos(start) * .03;
      const bx = Math.cos(end) * x + Math.sin(end) * .03, bz = -Math.sin(end) * x + Math.cos(end) * .03;
      const wx = ax + (bx - ax) * e, wz = az + (bz - az) * e;
      actor.stance[i * 3] = c * wx - s * wz;
      actor.stance[i * 3 + 1] = .08 + .065 * Math.sin(Math.PI * t) ** 2;
      actor.stance[i * 3 + 2] = s * wx + c * wz;
      actor.stanceYaw[i] = start + (end - start) * e;
    }
  }

  // Annular cloth shell: the wheel centre remains visible through the cover.
  function blanket(out, stripe) {
    const cloth = [.075, .085, .10], n = 20;
    function quad(points, normal, col) {
      const b = out.pos.length / 3;
      for (const p of points) { out.pos.push(...p); out.nrm.push(...normal); out.col.push(...col); out.mat.push(0); }
      const u = points[1].map((v, i) => v - points[0][i]), v = points[2].map((v, i) => v - points[0][i]);
      const dot = (u[1] * v[2] - u[2] * v[1]) * normal[0] + (u[2] * v[0] - u[0] * v[2]) * normal[1] + (u[0] * v[1] - u[1] * v[0]) * normal[2];
      if (dot > 0) out.idx.push(b, b + 1, b + 2, b, b + 2, b + 3); else out.idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
    }
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2, b = (i + 1) / n * Math.PI * 2, p = (r, t, z) => [r * Math.cos(t), r * Math.sin(t), z];
      const outward = [Math.cos((a + b) / 2), Math.sin((a + b) / 2), 0];
      // Three bands round the tread, the middle one in the team stripe.
      for (const [lo, hi] of [[-.235, -.055], [-.055, .055], [.055, .235]])
        quad([p(.37, a, lo), p(.37, b, lo), p(.37, b, hi), p(.37, a, hi)], outward, lo === -.055 ? stripe : i%5===0 ? [.109,.119,.14] : cloth);
      for (const z of [-.235, .235]) quad([p(.368, a, z), p(.37, a, z), p(.37, b, z), p(.368, b, z)], [0, 0, Math.sign(z)], cloth);
      quad([p(.368, a, -.235), p(.368, b, -.235), p(.368, b, .235), p(.368, a, .235)], [-Math.cos((a + b) / 2), -Math.sin((a + b) / 2), 0], cloth);
    }
    for (const s of [-1, 1]) {
      // Handles sit where the glove actually closes over the cover.
      block(out,s*.22,.317,-.239,.048,.04,.018,stripe);
      block(out,s*.22,.35,-.241,.041,.014,.022,[.036,.042,.05]);
    }
  }
  // Two-hand connector grip and keyed nose; the hose attaches behind it.
  function plugProp(out, stripe) {
    block(out, 0, 0, 0, .27, .035, .045, stripe);
    tube(out, [0, 0, -.08], [0, 0, .35], .038, [.12, .13, .15], 8);
    block(out, 0, 0, .30, .065, .055, .05, stripe);
    for (const side of [-1,1])
      tube(out,[side*.163,0,0],[side*.267,0,0],.046,[.043,.05,.059],8);
    tube(out,[0,0,.22],[0,0,.25],.054,[.43,.47,.50],8);
  }
  // Power/data service unit and a keyboard on the existing engineers' desk.
  function serviceStation(out, stripe) {
    block(out, 3.95, .35, -.3, .22, .30, .25, [.12, .14, .17]);
    block(out, 3.95, .67, -.3, .23, .02, .26, stripe);
    block(out, 3.72, .48, -.3, .015, .09, .14, [.05, .4, .3]);
    for (const x of [3.78, 4.12]) for (const z of [-.5, -.1]) block(out, x, .025, z, .035, .025, .035, [.06, .07, .08]);
    block(out, -4.87, .91, .6, .15, .02, .30, [.06, .07, .08]);
    // Only key tops are visible on the desk. Spend the saved faces
    // on the service grips and connector instead.
    for (let row=0;row<4;row++) for(let key=0;key<10;key++) {
      const i=out.mat.length, x=-4.98+row*.065, z=.35+key*.055;
      for (const [u,v] of [[-1,-1],[-1,1],[1,1],[1,-1]]) {
        out.pos.push(x+u*.022,.931,z+v*.018);
        out.nrm.push(0,1,0); out.mat.push(0);
        out.col.push(...(key===9 ? stripe : [.30,.32,.34]));
      }
      out.idx.push(i,i+1,i+2,i,i+2,i+3);
    }
  }
  // frontJack is GarageCrew's chassis-aware jack builder; its handle is drawn
  // separately here so a pump can tilt it about the pivot.
  // Uploads go through GarageCrewDraw.uploadMeshes: a throw mid-build frees the
  // meshes already made, since the caller never sees a half-built rig to free.
  function create(gfx, nose, frontJack, stripe) {
    return GarageCrewDraw.uploadMeshes(gfx, (upload) => {
      let a = acc();
      const gripZ = frontJack(a, nose, false), rootZ = gripZ + .52, pivotZ = Math.max(2.72, nose.z) + .14, pivotY = nose.under - .03;
      // The bay-metres jack turned into operator-local +z.
      for (let i = 0; i < a.pos.length; i += 3) {
        a.pos[i] = -a.pos[i]; a.pos[i + 2] = rootZ - a.pos[i + 2];
        a.nrm[i] = -a.nrm[i]; a.nrm[i + 2] = -a.nrm[i + 2];
      }
      const base = upload(a);
      a = acc();
      tube(a, [0, 0, 0], [0, .92 - pivotY, -1.06], .03, [.62, .63, .66], 8);
      block(a, 0, .92 - pivotY, -1.06, .27, .025, .025, [.72, .12, .08]);
      const handle = upload(a);
      a = acc(); blanket(a, stripe);
      const cover = upload(a);
      a = acc(); plugProp(a, stripe);
      const plug = upload(a);
      a = acc(); tube(a, [0, 0, 0], [0, 1, 0], .018, [.45, .23, .07], 8);
      const cable = upload(a);
      a = acc(); serviceStation(a, stripe);
      return { base, handle, cover, plug, cable, station: upload(a), rootZ, pivotZ: rootZ - pivotZ, pivotY, actors: actors(), m: new Float32Array(16) };
    });
  }
  // Reuse one unit cylinder and matrix for the hanging hose's three spans.
  function cableSpan(rig, gfx, x, y, z, tx, ty, tz, opts) {
    const m = rig.m, dx = tx - x, dy = ty - y, dz = tz - z, d = Math.sqrt(dx * dx + dy * dy + dz * dz), h = Math.sqrt(dx * dx + dy * dy);
    m[0] = dy / h; m[1] = -dx / h; m[2] = 0; m[3] = 0;
    m[4] = dx; m[5] = dy; m[6] = dz; m[7] = 0;
    m[8] = -dx * dz / (h * d); m[9] = -dy * dz / (h * d); m[10] = h / d; m[11] = 0;
    m[12] = x; m[13] = y; m[14] = z; m[15] = 1;
    gfx.draw(rig.cable, m, opts);
  }
  function draw(rig, body, gfx, pose, opts) {
    const people = layout(pose, rig.actors), m = rig.m;
    for (let i = 0; i < 4; i++) {
      const a = people[i];
      GarageCrewMotion.draw(body, gfx, a.x, a.z, a.yaw, a, i, opts);
      const cx = a.coverAttached ? a.x + Math.sin(a.yaw) * a.coverReach : a.coverX;
      gfx.draw(rig.cover, place(m, cx, a.coverAttached ? a.coverY : .37, a.coverZ, a.yaw), opts);
    }
    // The jack man's hands ride the handle as the pump tilts it about the pivot.
    const j = people[4], z = rig.rootZ + j.z, angle = -.16 * j.pump, c = Math.cos(angle), s = Math.sin(angle), dy = .92 - rig.pivotY;
    j.handY = rig.pivotY + dy * c + 1.06 * s; j.reach = rig.pivotZ + dy * s - 1.06 * c; j.crouch = .08 + .12 * j.pump;
    GarageCrewMotion.draw(body, gfx, j.x, z, j.yaw, j, 4, opts);
    gfx.draw(rig.base, place(m, j.x, 0, z, j.yaw), opts);
    gfx.draw(rig.handle, place(m, j.x + Math.sin(j.yaw) * rig.pivotZ, rig.pivotY, z + Math.cos(j.yaw) * rig.pivotZ, j.yaw, angle), opts);
    const a = people[5], px = a.x - a.reach;
    GarageCrewMotion.draw(body, gfx, a.x, a.z, a.yaw, a, 5, opts);
    gfx.draw(rig.plug, place(m, px, a.handY, a.z, a.yaw), opts);
    // Station → floor → the plug's tail → the hands.
    cableSpan(rig, gfx, 3.72, .48, -.3, 3.4, .06, -.65, opts);
    cableSpan(rig, gfx, 3.4, .06, -.65, px + .30, .06, -.65, opts);
    cableSpan(rig, gfx, px + .30, .06, -.65, px + .08, a.handY, a.z, opts);
    const e = people[6];
    GarageCrewMotion.draw(body, gfx, e.x, e.z, e.yaw, e, 6, opts);
    gfx.draw(rig.station, place(m, 0, 0, 0, 0), opts);
  }
  function free(rig, gfx) {
    if (!rig) return 0;
    for (const mesh of [rig.base, rig.handle, rig.cover, rig.plug, rig.cable, rig.station]) gfx.freeMesh(mesh);
    return 6;
  }
  return GarageCrewDraw.registerService(Object.freeze({ create, draw, free, layout }));
})();
