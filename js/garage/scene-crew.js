/* Apex 26 — GarageCrew: the pit crew in the garage on an arrival and the RACE!
   drive-out. Two mechanics beside the car's nose who step back as the shutter
   lifts, and a lollipop man out in the working lane on the camera's side who
   holds his board across the car's path and lifts it as the car rolls. Built
   from GarageCrewDraw.body (Blender-authored lofts), in the active livery's
   overalls, and drawn only while a pose is playing — a parked setup preview has
   no crew. GarageScene.draw calls draw(). */
const GarageCrew = (function () {
  "use strict";
  const { block, tube, rgb } = GaragePrims;

  const OPTS = { roughness: 0.9, metalness: 0.02, specular: 0.12, clearcoat: 0 };
  const VISOR = [0.05, 0.06, 0.08];
  // WHERE THEY STAND (bay metres: x right, z toward the door at 6.4).
  const MECH_X0 = 1.55, MECH_X1 = 2.9, MECH_Z0 = 2.6;   // beside the nose → stepped back
  const LOLLI_X = 2.2, LOLLI_Z = 8.6;                                 // working lane, camera side
  const RAISED = 1.35, LOWERED = 0.05;                                // board pole angle above horizontal

  let gfx = null, key = null, mechMesh = null, bodyMesh = null, poleMesh = null;
  const _m = new Float32Array(16);

  // The full-face shell every posed crew style wears; choreographed and service crews add bare-faced radio staff (GarageCrewDraw.body's Blender-authored
  // loft: chin bar, visor, crown stripe, trim neck roll); +z is forward.
  function helmet(out, H, c1, c2) { return GarageCrewDraw.body.helmet(out, H, c1, c2); }

  /* Crew LOOKS: alternative crews, picked on the setup sheet's CREW row
   * (GarageCrew.setLook(id), saved as apex26.crewLook).
   * "classic" is two mechanics and the lollipop man, standing.
   * "sculpted" draws GarageCrewMotion articulated guides (no baked look mesh);
   * pitstop / workshop / welcome bake posed figures + props into ONE static
   * mesh in bay metres, plus the lollipop. */
  const LOOKS = ["classic", "sculpted", "pitstop", "workshop", "welcome"];
  const RUBBER = [0.035, 0.035, 0.04], ALLOY = [0.62, 0.63, 0.66];
  const GUN = [0.10, 0.10, 0.11], HOSE = [0.08, 0.08, 0.09], JACK = [0.72, 0.12, 0.08], BLANKET = [0.16, 0.16, 0.18];
  let look = "pitstop", lookMesh = null, motionRig = null, serviceRig = null, choreoProps = null;
  const J0 = { foot: [.11, .05, .03], knee: [.11, .5, .02], hip: [.1, .92, 0], pelvis: [0, .95, 0],
    neck: [0, 1.46, 0], head: [0, 1.62, 0], shoulder: [.22, 1.38, 0],
    elbow: [.26, 1.10, 0], hand: [.27, .84, .03] };
  // A pose: the stand with overrides; a [l, r] pair is per side, else mirrored in x.
  const POSES = {
    stand: {},
    kneel: { footL: [.14, .05, .4], kneeL: [.14, .52, .38], footR: [-.12, .07, -.36], kneeR: [-.12, .09, .06],
      hip: [.1, .55, .04], pelvis: [0, .58, .03], neck: [0, 1.02, .2], head: [0, 1.16, .24],
      shoulder: [.22, .95, .16], elbow: [.25, .62, .3], hand: [.07, .42, .46] },
    jack: { neck: [0, 1.38, .22], head: [0, 1.53, .27], shoulder: [.22, 1.30, .16],
      elbow: [.22, 1.08, .36], hand: [.08, .92, .5], footL: [.12, .05, .22], kneeL: [.12, .5, .18] },
    carry: { shoulder: [.22, 1.38, .02], elbow: [.3, 1.08, .18], hand: [.36, .88, .48] },
    lean: { pelvis: [0, .95, -.06], hip: [.1, .92, -.06], neck: [0, 1.30, .47], head: [0, 1.40, .58],
      shoulder: [.22, 1.26, .36], elbow: [.27, 1.00, .52], hand: [.26, .76, .64], foot: [.12, .05, -.04] },
    crouch: { foot: [.15, .05, .14], knee: [.17, .52, .3], hip: [.11, .52, -.1], pelvis: [0, .55, -.12],
      neck: [0, 1.04, .1], head: [0, 1.19, .14], shoulder: [.22, .96, .05],
      elbow: [.26, .7, .24], hand: [.2, .48, .42] },
    tablet: { elbowL: [.25, 1.10, .12], handL: [.1, 1.12, .3], elbowR: [-.25, 1.12, .1], handR: [-.06, 1.16, .3] },
    cheer: { elbow: [.34, 1.64, .02], hand: [.28, 1.92, .06] },
    clap: { elbow: [.28, 1.14, .16], hand: [.04, 1.30, .32] },
  };
  function joints(name) {
    const J = { ...J0, ...POSES[name] };
    for (const k of ["foot", "knee", "hip", "shoulder", "elbow", "hand"]) {
      const both = J[k];
      J[k + "L"] ||= both;
      J[k + "R"] ||= [-both[0], both[1], both[2]];
    }
    return J;
  }
  // One helmeted figure into `out`, facing +z, from GarageCrewDraw.body's parts
  // baked between the pose's joints (rest lengths THIGH 0.43, SHIN 0.44, ARM
  // 0.30, torso pelvis→neck 0.51); noArmR leaves the lollipop man's pole arm off.
  function rig(out, J, c1, c2, noArmR) {
    const B = GarageCrewDraw.body;
    for (const s of ["L", "R"]) {
      const f = J["foot" + s], ankle = [f[0], f[1] + 0.03, f[2]];   // the sole on the floor (f.y 0.05)
      B.segment(out, "thigh", J["hip" + s], J["knee" + s], c1, c2, 0.43);
      B.segment(out, "shin", J["knee" + s], ankle, c1, c2, 0.44);
      B.boot(out, f, c1, c2, 0.03);
    }
    B.segment(out, "torso", J.pelvis, J.neck, c1, c2, 0.51, 0.95);
    for (const s of noArmR ? ["L"] : ["L", "R"]) {
      B.segment(out, "upper", J["shoulder" + s], J["elbow" + s], c1, c2, 0.30);
      B.segment(out, "fore", J["elbow" + s], J["hand" + s], c1, c2, 0.30);
    }
    helmet(out, J.head, c1, c2);
  }

  // Props, figure-local (the figure's +z), at the hands of their pose.
  function wheelGun(out) {
    const g = [0, 0.42, 0.52];
    block(out, g[0], g[1], g[2], 0.06, 0.075, 0.11, GUN);
    block(out, g[0], g[1] - 0.10, g[2] - 0.04, 0.03, 0.06, 0.035, GUN);              // grip
    tube(out, [g[0], g[1], g[2] + 0.1], [g[0], g[1], g[2] + 0.3], 0.042, ALLOY, 8);  // socket
    tube(out, [g[0], g[1], g[2] - 0.1], [g[0], 0.06, -0.15], 0.022, HOSE, 6);        // air line
    tube(out, [g[0], 0.03, -0.15], [g[0] + 0.4, 0.03, -1.6], 0.022, HOSE, 6);
  }
  // A manual jack from the hands to a saddle at height sy, 1.5 m ahead: the
  // saddle's face stops at local z 1.62, so the figure stands 1.62 m off the
  // front wing's leading edge or the rear crash structure and the jack touches it, never enters.
  function jack(out, sy) {
    tube(out, [0, 0.92, 0.52], [0, sy, 1.46], 0.03, ALLOY, 8);                       // the long handle
    block(out, 0, 0.92, 0.52, 0.16, 0.025, 0.025, JACK);                             // its T-bar
    block(out, 0, sy, 1.52, 0.2, 0.06, 0.10, JACK);                                  // lift saddle
    tube(out, [0, sy - 0.06, 1.46], [0, 0.07, 1.36], 0.03, JACK, 6);                 // its leg to the axle
    for (const s of [-1, 1]) tube(out, [s * 0.17, 0.07, 1.36], [s * 0.23, 0.07, 1.36], 0.07, RUBBER, 10);
  }
  // The garage jack follows the same styled stations as the rendered chassis.
  const NOSE_DEFAULT = [{ z: 2.60, y: 0.245, h: 0.072 }, { z: 2.00, y: 0.315, h: 0.235 }], NO_STYLE = {};
  let _noseN = null, _noseSt = null, _nose = null;
  function noseTip(teamId, liv) {
    const C = typeof Car3D !== "undefined" ? Car3D : null;
    const N = C && C.CHASSIS ? C.CHASSIS.nose : NOSE_DEFAULT;
    const st = C && C.teamStyleOf ? C.teamStyleOf(C.bodyStyleKey ? C.bodyStyleKey(teamId, liv && liv.bodyStyle) : teamId) : NO_STYLE;
    if (_nose && N === _noseN && st === _noseSt) return _nose;
    const stations = C && C.styledNoseStations ? C.styledNoseStations(st) : N;
    const bottom = (station) => station.y - station.h * 0.5;
    const tip = stations[0], under = bottom(tip);
    const at = (z) => {
      if (z >= tip.z) return under;
      for (let i = 1; i < stations.length; i++) {
        const b = stations[i];
        if (z < b.z) continue;
        const a = stations[i - 1], low = bottom(a);
        return low + (bottom(b) - low) * (a.z - z) / (a.z - b.z);
      }
      return bottom(stations[stations.length - 1]);
    };
    _noseN = N; _noseSt = st;
    return (_nose = Object.freeze({ z: tip.z, under, at }));
  }
  // A manual front jack in bay metres: its frame stands on two wheels just
  // ahead of the front wing's leading edge (z 2.72, every chassis) or of the
  // nose if that leads, and a short arm reaches back over the main plane so the
  // saddle's top sits ON the nose's underside — touching, never inside, and
  // never through the wing. Returns where the jack man's hands hold the bar.
  const WING_LE = 2.72;
  function frontJack(out, nose, handle = true) {
    const pz = Math.max(WING_LE, nose.z) + 0.14, py = nose.under - 0.03;
    const sz0 = nose.z - 0.10, sz1 = nose.z - 0.015;                          // saddle, under the tip
    // Move the tube axis along the section normal so each top ring point
    // contacts the nose at its intended station, including a sloped nose.
    const R = 0.024, sy0 = nose.at(sz0), sy1 = nose.at(sz1);
    const dy = sy1 - sy0, dz = sz1 - sz0, scale = R / Math.hypot(dy, dz);
    tube(out, [0, sy0 - dz * scale, sz0 + dy * scale], [0, sy1 - dz * scale, sz1 + dy * scale], R, JACK, 12);
    tube(out, [0, py, sz1], [0, py, pz], 0.022, ALLOY, 8);                     // the arm, above the wing
    tube(out, [0, py, pz], [0, 0.07, pz + 0.06], 0.026, JACK, 6);              // the frame to the axle
    for (const s of [-1, 1]) tube(out, [s * 0.10, 0.07, pz + 0.06], [s * 0.16, 0.07, pz + 0.06], 0.07, RUBBER, 10);
    const hz = pz + 1.06;
    if (handle) {
      tube(out, [0, py, pz], [0, 0.92, hz], 0.03, ALLOY, 8);                   // the long handle
      block(out, 0, 0.92, hz, 0.16, 0.025, 0.025, JACK);                       // its T-bar
    }
    return hz;
  }
  // A tyre about centre c, half-width ax along x (on the car) or along z (held
  // face-on toward the hub, the way the tyre-on man offers it).
  function tyre(out, c, ax, blanket, mark, alongZ) {
    const at = (w) => alongZ ? [c[0], c[1], c[2] + w] : [c[0] + w, c[1], c[2]];
    const a = at(-ax), b = at(ax);
    if (blanket) {
      tube(out, a, b, 0.355, BLANKET, 16);
      tube(out, at(-(ax * 0.25)), at(ax * 0.25), 0.36, mark, 16);    // the compound band
    } else {
      tube(out, a, b, 0.35, RUBBER, 16);
      tube(out, at(-(ax - 0.006)), at(ax + 0.006), 0.26, mark, 14);  // sidewall stripe
      tube(out, at(-(ax - 0.01)), at(ax + 0.01), 0.2, ALLOY, 12);
    }
  }
  function tablet(out) {
    block(out, 0.02, 1.15, 0.33, 0.13, 0.085, 0.012, VISOR);
    block(out, 0.02, 1.15, 0.342, 0.11, 0.07, 0.002, [0.25, 0.45, 0.7]);   // the screen
  }
  // Copy `src` into `dst` turned by yaw about y and moved to (x, 0, z).
  function place(dst, src, x, z, yaw) {
    const c = Math.cos(yaw), s = Math.sin(yaw), base = dst.pos.length / 3;
    for (let i = 0; i < src.pos.length; i += 3) {
      const px = src.pos[i], pz = src.pos[i + 2], nx = src.nrm[i], nz = src.nrm[i + 2];
      dst.pos.push(x + c * px + s * pz, src.pos[i + 1], z - s * px + c * pz);
      dst.nrm.push(c * nx + s * nz, src.nrm[i + 1], -s * nx + c * nz);
    }
    for (const v of src.col) dst.col.push(v);
    for (const v of src.mat) dst.mat.push(v);
    for (const v of src.idx) dst.idx.push(base + v);
  }
  const crew = [], gait = new Float32Array(8);
  const FACE_X = (s) => -s * Math.PI / 2;   // a figure at side s facing the car's centreline
  const SOFT_MARK = [.95, .8, .1], MEDIUM_MARK = [.95, .95, .95];
  const WHEELS = [[.79, 1.7], [-.79, 1.7], [.76, -1.6], [-.76, -1.6]];
  const heldTyre = (blanket) => (o) => tyre(o, [0, .88, .5], .17, blanket, SOFT_MARK, true);
  // THE LOOKS: who stands where, holding what (bay metres, car parked at 0,0).
  function buildLook(id, c1, c2, nose) {
    const m = GarageCrewDraw.acc();
    // Remember the very same stations for the drive-out. Tools are stowed
    // before the shutter opens, so the static props only appear on arrival.
    function person(name, x, z, yaw, prop) {
      const f = GarageCrewDraw.acc(), J = joints(name);
      rig(f, J, c1, c2);
      if (prop) prop(f);
      place(m, f, x, z, yaw);
      if (id !== "welcome") crew.push({ x, z, yaw, hipLean: 0, drop: .95 - J.pelvis[1], startLean: J.neck[2], feet: [.1, .08, 0, -.1, .08, 0] });
    }
    if (id === "pitstop") {
      for (const [wx, wz] of WHEELS) {
        const s = Math.sign(wx);
        person("kneel", wx + s * 1.05, wz, FACE_X(s), wheelGun);                // gunner
        person("carry", wx + s * 1.25, wz + (wz > 0 ? .95 : -.95), FACE_X(s), heldTyre(false));   // tyre on
        person("stand", wx + s * 1.55, wz + (wz > 0 ? -.9 : .9), FACE_X(s));    // tyre off
      }
      person("jack", 0, frontJack(m, nose) + .52, Math.PI);                 // hands on the T-bar
      person("jack", 0, -2.69 - 1.62, 0, (o) => jack(o, .34));             // crash structure
      for (const s of [-1, 1]) person("crouch", s * 1.35, .1, FACE_X(s));        // stabilisers
    } else if (id === "workshop") {
      for (const [wx, wz] of WHEELS) tyre(m, [wx, .36, wz], .215, true, wz > 0 ? SOFT_MARK : MEDIUM_MARK);   // blankets on, resting on the floor
      person("lean", 1.25, .3, -Math.PI / 2);                                        // in the cockpit
      person("crouch", -1.55, 1.9, Math.PI / 2);                                      // at the front corner
      person("tablet", -2.4, -1.4, Math.PI / 2 - .5, tablet);                        // engineer
      person("carry", 2.6, -2.8, -Math.PI / 2 - .6, heldTyre(true));
      person("stand", 3.6, 2.2, -Math.PI / 2 - .4);
    } else if (id === "welcome") {
      for (const s of [-1, 1]) for (let i = 0; i < 3; i++)
        person(i === 1 ? "clap" : "cheer", s * (2.0 + i * .62), 5.4 - i * .55, s > 0 ? Math.PI + .5 : Math.PI - .5);
      for (const s of [-1, 1]) person("clap", s * 3.6, -3.6, FACE_X(s) + s * .4);
    }
    return m;
  }
  const C1_DEFAULT = Object.freeze([0.30, 0.32, 0.36]), C2_DEFAULT = Object.freeze([0.85, 0.86, 0.88]);   // hoisted: a literal default was two arrays a frame
  function build(liv, teamId, style = look) {
    const c1 = rgb(liv && liv.c1, C1_DEFAULT);
    const c2 = rgb(liv && (liv.c2 || liv.accent || liv.stripe), C2_DEFAULT);
    const nose = noseTip(teamId, liv);
    // Snapshot components rather than a weighted sum: distinct palettes can
    // share a numeric hash, and the editor can mutate a colour array in place.
    // The mechanics, body and lollipop depend only on the palette; a style (or nose) change
    // rebuilds just the look and its rigs (#12477 R8).
    const baseSame = mechMesh && key && key[0] === c1[0] && key[1] === c1[1] && key[2] === c1[2] &&
      key[3] === c2[0] && key[4] === c2[1] && key[5] === c2[2];
    if (baseSame && key[6] === style && key[7] === nose) return;
    if (baseSame) freeLook(); else free();
    // EXTREME (crewHi): GaragePrims.run builds dense in GarageHiPrims' scope (its landing frees this crew
    // so it rebuilds); a throw there frees the half-made meshes and builds today's crew.
    GaragePrims.run("crew", () => {
      const { acc } = GarageCrewDraw, all = !baseSame || !mechMesh;   // mechMesh: a crewHi throw frees all and reruns this
      if (all) {
        const J = joints("stand");
        const m = acc(); rig(m, J, c1, c2, false);
        mechMesh = gfx.createMesh(m);
        const b = acc(); rig(b, J, c1, c2, true);
        bodyMesh = gfx.createMesh(b);
      }
      const L = style === "classic" ? null : buildLook(style, c1, c2, nose);
      lookMesh = L && L.idx.length ? gfx.createMesh(L) : null;
      if (all) {
        // The lollipop: arm and pole along local +x from the shoulder, the round
        // board at the end facing ±z (toward the car), raised by a turn about z.
        const p = acc();
        block(p, 0.16, 0, 0, 0.16, 0.05, 0.06, c1);                          // upper arm
        tube(p, [0.30, 0, 0], [1.75, 0, 0], 0.016, [0.85, 0.85, 0.88], 6);   // pole
        tube(p, [1.95, 0, -0.012], [1.95, 0, 0.012], 0.24, [0.95, 0.95, 0.96], 16);   // board
        tube(p, [1.95, 0, -0.016], [1.95, 0, 0.016], 0.17, [0.86, 0.10, 0.08], 16);   // its red face
        poleMesh = gfx.createMesh(p);
      }
      if (style !== "classic" && style !== "welcome" && typeof GarageCrewMotion !== "undefined")
        motionRig = GarageCrewMotion.create(gfx, c1, c2, helmet, style);
      if (style === "service") serviceRig = GarageCrewDraw.service.create(gfx, nose, frontJack, c2);
      if (style === "choreo") choreoProps = GarageCrewChoreo.createProps(gfx, c2, c1);
    }, free);
    key = [...c1, ...c2, style, nose];
  }
  // The style-dependent half: the look mesh and the motion, service and choreo rigs.
  function freeLook() {
    crew.length = 0;
    if (!gfx || !gfx.freeMesh) return 0;
    let n = lookMesh ? (gfx.freeMesh(lookMesh), 1) : 0;
    // A rig is non-null only if its module was loaded when build made it.
    if (motionRig) n += GarageCrewMotion.free(motionRig, gfx);
    if (serviceRig) n += GarageCrewDraw.service.free(serviceRig, gfx);
    if (choreoProps) n += GarageCrewChoreo.freeProps(choreoProps, gfx);
    motionRig = serviceRig = choreoProps = lookMesh = null;
    if (key) key[6] = null;   // a throw before the rebuild finishes must not read as this look built
    return n;
  }
  function free() {
    if (!gfx || !gfx.freeMesh) return 0;
    let n = freeLook();
    for (const mesh of [mechMesh, bodyMesh, poleMesh]) if (mesh) { gfx.freeMesh(mesh); n++; }
    mechMesh = bodyMesh = poleMesh = key = null;
    return n;
  }
  // Column-major T * Ry(ay) * Rz(az) into _m (scene.js mk's convention).
  function mk(tx, ty, tz, ay, az) {
    const cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
    _m[0] = cy * cz; _m[1] = sz; _m[2] = -sy * cz; _m[3] = 0;
    _m[4] = -cy * sz; _m[5] = cz; _m[6] = sy * sz; _m[7] = 0;
    _m[8] = sy; _m[9] = 0; _m[10] = cy; _m[11] = 0;
    _m[12] = tx; _m[13] = ty; _m[14] = tz; _m[15] = 1;
    return _m;
  }
  const ease = (x) => M4.smoothstep(x);

  /** Where everyone stands for a pose: pure, so it is testable. `cam` is the
   *  side of the bay the camera stands on (sign of the eye's x). */
  const freshLayout = () => ({ mechanics: [[0, 0, Math.PI / 2], [0, 0, -Math.PI / 2]], lollipop: { x: 0, z: LOLLI_Z, yaw: 0, raise: 0 } });
  const _layout = freshLayout();   // draw()'s: rewritten every frame (#4974)
  function layout(pose, cam, out = freshLayout()) {
    const back = ease(pose.door), moved = pose.z > 0.3 || Math.abs(pose.x || 0) > 0.3;
    const mx = MECH_X0 + (MECH_X1 - MECH_X0) * back, mz = MECH_Z0;
    const raise = Number.isFinite(pose.crewClear) ? LOWERED + (RAISED - LOWERED) * pose.crewClear : moved ? RAISED : LOWERED;
    const M = out.mechanics, lp = out.lollipop;   // mechanics [x, z, yaw]: facing the car
    M[0][0] = -mx; M[0][1] = mz; M[1][0] = mx; M[1][1] = mz;
    lp.x = cam * LOLLI_X; lp.yaw = cam > 0 ? Math.PI : 0; lp.raise = raise;
    return out;
  }
  function init(g) {
    if (g !== gfx) { free(); gfx = g; }
    try {
      const saved = typeof GameStore !== "undefined" && GameStore.store
        ? GameStore.store.raw("crewLook")
        : typeof localStorage !== "undefined" && localStorage.getItem("apex26.crewLook");
      if (LOOKS.includes(saved)) look = saved;
    } catch (_) { /* no storage */ }
  }
  /** The garage CREW picker (and the dev hook): one of LOOKS, saved; returns the look in force. */
  function setLook(id) {
    if (LOOKS.includes(id) && id !== look) {
      look = id; free();
      try { if (typeof GameStore !== "undefined" && GameStore.store) GameStore.store.rawSet("crewLook", id); else localStorage.setItem("apex26.crewLook", id); } catch (_) { /* private mode */ }
    }
    return look;
  }
  // A pose's crew override picks the style for that animation only; it never
  // changes the saved Team-tab look.
  const POSE_STYLE = Object.freeze({ __proto__: null, service: "service", guides: "sculpted", welcome: "welcome" });
  // teamId (optional): the car's team, so the pit-stop jack seats on its nose.
  function draw(liv, eye, pose, opts, teamId) {
    if (!gfx || !pose || pose.crew === "none") return;
    const o = opts || OPTS;
    const choreo = typeof GarageCrewChoreo !== "undefined" && GarageCrewChoreo.has(pose.crew);
    // Keep the guides visible on a cold load. A separate cache key makes
    // the service rig build as soon as the retry succeeds.
    const pending = pose.crew === "service" && !GarageCrewDraw.service;
    const style = pending ? "sculpted" : choreo ? "choreo" : POSE_STYLE[pose.crew] || look;
    build(liv, teamId, style);
    const L = layout(pose, eye && eye[0] > 0 ? 1 : -1, _layout);
    // A Blender variant (GarageCrewChoreo) is the whole crew bar the lollipop.
    if (choreo && motionRig) {
      const t = pose.crewTime ?? (pose.seconds || 0);
      GarageCrewChoreo.draw(motionRig, choreoProps, gfx, pose.crew, t, pose.side, t, !!pose.calm, o);
    }
    else if (motionRig && crew.length && pose.direction === "out") {
      // Half or whole planted strides, keyed to shutter travel for seeking.
      // Jack operators face across the bay and back to opposite sides.
      // The cockpit and stabiliser roles need a full stride, wheel crews half,
      // while the workshop staff already outside 2.4 m hold their stations.
      const u = pose.x || pose.z ? 1 : pose.door || 0, weight = 1 - ease(u * 2);
      for (let i = 0; i < crew.length; i++) {
        const p = crew[i], x = Math.abs(p.x), side = Math.sign(p.x || p.z * (pose.side || 1));
        const travel = !x ? 2.025 : x < 1.6 ? 1.35 : x < 2.4 ? .675 : 0;
        p.walkDistance = u * travel;
        // A half stride ends with a boot in the air: lower it over the last 17 cm.
        // The phase is GarageCrewMotion's walk clock (smoothstep, inverted).
        const air = ease((travel - p.walkDistance) / .17);
        GarageCrewMotion.sample(.5 - Math.sin(Math.asin(1 - 2 * (p.walkDistance / 1.35 % 1)) / 3), gait);
        for (let j = 0; j < 2; j++) {
          p.feet[j * 3 + 1] = .08 + (gait[j * 2] - .08) * air;
          p.feet[j * 3 + 2] = gait[j * 2 + 1];
        }
        // The clip's hands dart 27 cm at each stride. Swing them gently against
        // the feet instead, into the same standing pose the clip ends in.
        p.swing = (gait[3] - gait[1]) * .25 * air;
        const rest = ease((u - .8) * 5);
        GarageCrewMotion.sample(pose.calm ? 0 : i * .17 % 1, gait);
        const rise = pose.calm ? 0 : Math.abs(gait[7]) * .12 * rest;
        p.reach = .1 + ((gait[4] + gait[5]) * .5 - .1) * rest;
        p.handY = .85 + rise;
        p.door = u; p.calm = pose.calm;
        p.crouch = p.drop * weight - rise;
        p.lean = p.startLean * weight || 1e-9;   // never 0: crew-motion.js would snap to the clip's own lean
        GarageCrewMotion.draw(motionRig, gfx, p.x + side * p.walkDistance, p.z, x ? p.yaw : FACE_X(side), p, i, o);
      }
    }
    else {
      const moving = Math.abs(pose.z) > 1e-6 || Math.abs(pose.x) > 1e-6;
      // Service tools and people leaning into the cockpit belong to a parked
      // car. The already-built guides cover the reverse arrival.
      const guides = style === "service" || style === "classic" || style === "sculpted" || (moving && crew.length);
      if (guides)
        for (let i = 0; i < L.mechanics.length; i++) {
          const p = L.mechanics[i];
          if (motionRig) GarageCrewMotion.draw(motionRig, gfx, p[0], p[1], p[2], pose, i, o);
          else gfx.draw(mechMesh, mk(p[0], 0, p[1], p[2], 0), o);
        }
      if (serviceRig && motionRig) GarageCrewDraw.service.draw(serviceRig, motionRig, gfx, pose, o);
      if (lookMesh && !guides) gfx.draw(lookMesh, mk(0, 0, 0, 0, 0), o);
    }
    const lp = L.lollipop;
    gfx.draw(bodyMesh, mk(lp.x, 0, lp.z, lp.yaw + Math.PI, 0), o);   // facing the garage
    // The pole from the right shoulder, across the car's path, lifted by `raise`.
    const sx = lp.x + (lp.yaw === 0 ? .25 : -.25);
    gfx.draw(poleMesh, mk(sx, 1.38, lp.z, lp.yaw, lp.raise), o);
  }
  return Object.freeze({ init, draw, layout, free, setLook, noseTip, helmet, look: () => look, LOOKS, RAISED, LOWERED });
})();
