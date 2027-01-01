/* Blender-authored guide motion: the KEYS block is written by
 * tools/garage/author-crew-motion.py --write-runtime; the rest is hand code.
 * Rigid articulated meshes share the garage's livery materials; no skinning,
 * asynchronous asset load, or per-frame mesh generation is needed. */
const GarageCrewMotion = (function () {
  "use strict";
  // @blender-motion:start
  // Blender 4.2; tools/garage/author-crew-motion.py; 24 fps / 2; footLY,footLZ,footRY,footRZ,handLZ,handRZ,lean,sway
  // Source SHA256: 35aa912190d9d127cd38bf901ed594913b6525dbed6aea510aa572cb277bddbb
  const KEYS = [[0.08,0.03,0.08,0.03,0.1,0.1,0.028,0.0],[0.08,0.0368,0.08,0.0368,0.0994,0.0931,0.029,0.0],[0.08,0.0566,0.08,0.0566,0.0976,0.0732,0.032,0.0],[0.1185,0.0509,0.08,0.088,0.1135,0.0431,0.0363,-0.0161],[0.1431,-0.0171,0.08,0.13,0.1626,0.0083,0.0404,-0.0206],[0.08,-0.0386,0.0804,0.181,0.177,-0.0223,0.0418,0.0017],[0.08,0.0209,0.1515,0.1225,0.42,0.42,0.0384,0.0219],[0.1067,0.0561,0.08,0.0875,0.0821,0.0719,0.0306,-0.0134],[0.1094,-0.0851,0.08,0.16,0.1312,0.0606,0.023,-0.0141],[0.08,-0.0429,0.1486,0.1264,0.1014,0.0856,0.0221,0.0215],[0.101,0.0169,0.08,0.0378,0.0925,0.1103,0.0304,-0.0119],[0.1056,-0.0934,0.08,0.1208,0.1902,0.0278,0.0426,-0.0131],[0.08,-0.035,0.1517,0.0778,0.42,0.42,0.049,0.022],[0.127,-0.0176,0.08,0.0492,0.1485,0.0672,0.0448,-0.0178],[0.08,-0.1778,0.08,0.1322,0.1997,0.0584,0.0348,-0.0001],[0.08,-0.0971,0.1363,-0.0117,0.1313,0.1616,0.0287,0.0195],[0.1467,-0.1309,0.08,-0.02,0.1564,0.1596,0.0317,-0.0212],[0.0802,-0.2473,0.0805,0.0519,0.249,0.0915,0.0412,0.0006],[0.08,-0.1809,0.1502,-0.0536,0.372,0.372,0.0508,0.0217],[0.08,-0.1214,0.08,-0.1214,0.2225,0.144,0.0558,0.0],[0.08,-0.07,0.08,-0.07,0.1917,0.1183,0.0557,0.0],[0.08,-0.028,0.08,-0.028,0.1569,0.1069,0.0527,0.0],[0.08,0.0034,0.08,0.0034,0.1268,0.1024,0.0493,0.0],[0.08,0.0232,0.08,0.0232,0.1069,0.1006,0.0469,0.0],[0.08,0.03,0.08,0.03,0.372,0.372,0.046,0.0]];
  // @blender-motion:end
  const acc = GarageCrewDraw.acc;
  const THIGH = 0.43, SHIN = 0.44, ARM = 0.30;
  // The eight channels at u in [0, 1] (non-finite reads as 1), linear between keys.
  function sample(u, out) {
    const p = Math.max(0, Math.min(1, Number.isFinite(u) ? u : 1)) * (KEYS.length - 1);
    const a = Math.floor(p), b = Math.min(a + 1, KEYS.length - 1), f = p - a;
    for (let i = 0; i < 8; i++) out[i] = KEYS[a][i] + (KEYS[b][i] - KEYS[a][i]) * f;
    return out;
  }
  // Replay the authored planted gait over arbitrary travel, in 1.35 m cycles.
  // Positive distance retreats along local -z; negative distance walks forward.
  // The clip is authored on a smoothstep clock, so the cycle phase is inverted
  // through smoothstep (16 bisection steps) to find the clip time.
  function walking(distance, out) {
    const v = ((distance / 1.35) % 1 + 1) % 1;
    let lo = 0, hi = 1;
    for (let i = 0; i < 16; i++) {
      const u = (lo + hi) / 2;
      if (u * u * (3 - 2 * u) < v) lo = u; else hi = u;
    }
    return sample((lo + hi) / 2, out);
  }
  // The parts are GarageCrewDraw.body's lofts (tools/gen/blender/crew-body.py), in
  // the frames part() places: the fore carries the glove and fist past the wrist.
  // Share wrist flex and finger extension across the team. The cuff stays
  // fixed. Every shape has the original index count and material boundaries.
  function flex(d, amount) {
    for(let i=0;i<d.pos.length;i+=3) {
      const y=d.pos[i+1]-.29, z=d.pos[i+2];
      if(y<=0)continue;
      const tip=Math.min(1,Math.max(0,(y-.05)/.066));
      const a=amount*(.26+.38*tip), c=Math.cos(a), s=Math.sin(a);
      d.pos[i+1]=.29+y*c+z*s+.022*amount*tip;
      d.pos[i+2]=z*c-y*s;
      const ny=d.nrm[i+1], nz=d.nrm[i+2];
      d.nrm[i+1]=ny*c+nz*s; d.nrm[i+2]=nz*c-ny*s;
    }
    return d;
  }
  const HANDS = Object.freeze(["fore", "palm1", "palm2", "palm3", "palm4", "palm5", "palm6"]);
  function create(gfx, c1, c2, helmet, style) {
    return GarageCrewDraw.uploadMeshes(gfx, upload => {
      const mesh = {}, pad = [];
      function add(name, data) {
        const fitted=GarageCrewDraw.body.fittings(data, name, c2);
        if(name==="shin") {
          const a=fitted.pos;
          for(let i=0;i<a.length;i+=3) if(a[i+1]<.105) pad.push(a[i],a[i+1],a[i+2]);
        }
        mesh[name] = upload(fitted);
      }
      for (const name of ["torso", "upper", "fore", "thigh", "shin", "boot"]) add(name, GarageCrewDraw.body.build(acc(), name, c1, c2));
      const a = acc(); helmet(a, [0, 0, 0], c1, c2); add("head", a);
      if (style === "choreo" || style === "service")
        mesh.engineer = upload(GarageCrewDraw.body.radioHead(c1,c2,false));
      if (style === "choreo")
        mesh.chief = upload(GarageCrewDraw.body.radioHead(c1,c2,true));
      if (style==="choreo") for(let i=1;i<=6;i++)
        mesh[HANDS[i]]=upload(flex(GarageCrewDraw.body.fittings(GarageCrewDraw.body.build(acc(),"fore",c1,c2),"fore",c2),i/6));
      // Scratch buffers reused every frame: matrices, sampled channels, IK outputs.
      return { mesh, pad, m: new Float32Array(16), pm: new Float32Array(16), parent: null, walk: new Float32Array(8), signal: new Float32Array(8),
        joint: new Float32Array(2), knee: new Float32Array(3), x: 0, z: 0, cy: 1, sy: 0 };
    });
  }
  function free(rig, gfx) {
    if (!rig) return 0;
    const names = Object.keys(rig.mesh);
    for (const name of names) gfx.freeMesh(rig.mesh[name]);
    return names.length;
  }
  // sqrt, not Math.hypot: V8's makes an array per call (#5462).
  // The arm halves are equal, so the elbow lies on the perpendicular
  // bisector of the shoulder–wrist line in the arm's YZ plane.
  function joint(y, z, ty, tz, span, out) {
    const dy = ty - y, dz = tz - z, raw = Math.sqrt(dy * dy + dz * dz);
    const half = .5 * Math.max(.001, Math.min(2 * span - .0001, raw));
    const uy = raw > .001 ? dy / raw : -1, uz = raw > .001 ? dz / raw : 0;
    const h = Math.sqrt(Math.max(0, span * span - half * half));
    out[0] = y + uy * half - uz * h; out[1] = z + uz * half + uy * h;
    return out;
  }
  // Three-dimensional knee solve keeps an ankle planted as the torso turns: from
  // hip (x, y, z) to ankle (tx, ty, tz) the knee bends along the part of the outward pole
  // (forward) perpendicular to the hip-ankle line.
  function leg(x, y, z, tx, ty, tz, pole, out) {
    const dx = tx - x, dy = ty - y, dz = tz - z, raw = Math.sqrt(dx * dx + dy * dy + dz * dz), d = Math.max(.001, Math.min(THIGH + SHIN - .0001, raw));
    const ux = dx / raw, uy = dy / raw, uz = dz / raw;
    const along = (THIGH * THIGH - SHIN * SHIN + d * d) / (2 * d), h = Math.sqrt(Math.max(0, THIGH * THIGH - along * along));
    const dot = pole * ux + uz, scale = h / Math.sqrt(Math.max(.000001, 1 + pole * pole - dot * dot));
    out[0] = x + ux * along + (pole - dot * ux) * scale;
    out[1] = y + uy * along - dot * uy * scale;
    out[2] = z + uz * along + (1 - dot * uz) * scale;
    return out;
  }
  // Draw part `name` from its proximal joint (x, y, z) along (dx, dy, dz), the
  // span scaled to `length`, in the figure's frame (rig.x/z, yaw cos/sin cy/sy).
  // footYaw (a boot) replaces the rotation with a plain yaw.
  function part(rig, gfx, name, x, y, z, dy, dz, length, opts, dx = 0, footYaw = null, pitch = 0, roll = 0) {
    const m = rig.m, cy = rig.cy, sy = rig.sy, d = Math.sqrt(dx * dx + dy * dy + dz * dz), nx = dx / d, ny = dy / d, nz = dz / d;
    // Project the actor's lateral axis onto the plane normal to the arm.
    // A basis built from the sign of dy flips the glove at horizontal reach.
    const arm = name === "upper" || name === "fore" || name.startsWith("palm");
    const h = arm ? Math.sqrt(ny * ny + nz * nz) : Math.sqrt(dx * dx + dy * dy);
    let xx = 1, xy = 0, xz = 0;
    if (arm) {
      if (h > .00001) {
        xx = h; xy = -nx * ny / h; xz = -nx * nz / h;
      } else {
        xx = 0; xy = 1;
      }
    } else if (h > .00001) {
      xx = Math.abs(dy) / h; xy = -(dy < 0 ? -1 : 1) * dx / h;
    }
    const zx = xy * nz - xz * ny, zy = xz * nx - xx * nz, zz = xx * ny - xy * nx;
    m[0] = cy * xx + sy * xz; m[1] = xy; m[2] = -sy * xx + cy * xz; m[3] = 0;
    m[4] = (cy * dx + sy * dz) / length; m[5] = dy / length; m[6] = (-sy * dx + cy * dz) / length; m[7] = 0;
    m[8] = cy * zx + sy * zz; m[9] = zy; m[10] = -sy * zx + cy * zz; m[11] = 0;
    m[12] = rig.x + cy * x + sy * z; m[13] = y; m[14] = rig.z - sy * x + cy * z; m[15] = 1;
    if (footYaw !== null) {
      const c = Math.cos(footYaw), s = Math.sin(footYaw);
      m[0] = c; m[1] = 0; m[2] = -s; m[4] = 0; m[5] = 1; m[6] = 0; m[8] = s; m[9] = 0; m[10] = c;
    }
    if (pitch) {
      const c = Math.cos(pitch), s = Math.sin(pitch);
      m[4] = sy * s; m[5] = c; m[6] = cy * s;
      m[8] = sy * c; m[9] = -s; m[10] = cy * c;
    }
    // Rotate the forearm around its length without disturbing the wrist target.
    if (roll && name!=="head" && name!=="chief" && name!=="engineer") {
      const c=Math.cos(roll), s=Math.sin(roll);
      for(let j=0;j<3;j++){
        const x=m[j],z=m[8+j];m[j]=c*x+s*z;m[8+j]=c*z-s*x;
      }
    } else if (roll) {
      const c=Math.cos(roll),s=Math.sin(roll);
      for(let k=0;k<3;k++){
        const x=m[k], y=m[4+k];
        m[k]=c*x+s*y; m[4+k]=c*y-s*x;
      }
    }
    // rig.parent (GarageCrewChoreo.draw): the in-race stop places the crew in the car's grounded basis.
    gfx.draw(rig.mesh[name], rig.parent ? GarageCrewDraw.mul(rig.pm, rig.parent, m) : m, opts);
  }
  // The actors of a show share the rig's seven meshes: on a backend that coalesces (TLX) an opaque bag goes out
  // through a sibling carrying `coalesce`, one instanced run per mesh. Refreshed per call, as car-wheels.js coOpt
  // is (the pit stop's bag moves its emissive); GLX, WGX and an alpha < 1 bag get the caller's bag.
  const coSib = new WeakMap();
  function coBag(gfx, o) {
    if (!o || o.coalesce || gfx.coalesce !== true || o.alpha < 1) return o;
    let s = coSib.get(o);
    if (!s) coSib.set(o, s = {});
    Object.assign(s, o).coalesce = true;
    return s;
  }
  function draw(rig, gfx, x, z, yaw, pose, side, opts) {
    opts = coBag(gfx, opts);
    rig.x = x; rig.z = z; rig.cy = Math.cos(yaw); rig.sy = Math.sin(yaw);
    const walk = Number.isFinite(pose.walkDistance) ? walking(pose.walkDistance, rig.walk) : sample(pose.door, rig.walk);
    const time = Number.isFinite(pose.seconds) ? pose.seconds : 0;
    const cue = sample(pose.calm ? 0 : (time / 2 + side * .17) % 1, rig.signal);
    const ready = Math.max(0, Math.min(1, (pose.door - .8) * 5)), custom = Number.isFinite(pose.handY);
    const guide = !custom && !pose.calm && pose.crew === "guides";
    const notice = guide ? ready * Math.sin(time*(1.38 + .16*side) + side*2.13) : 0;
    // One guide raises a hand to clear the lane. The other follows
    // with a lower, delayed sweep and checks behind the car.
    const phase = guide ? time*(side%2?2.14:1.72) + .92*side : 0;
    const sweep = guide ? ready * Math.max(0,Math.sin(phase))**2 : 0;
    // walk[6]=lean, walk[7]=sway. Sway shifts hips only so planted feet stay put.
    // pose.lean 0 from choreo still takes gait lean; crouch/custom keep pose lean.
    let drop = Number.isFinite(pose.crouch) ? pose.crouch : 0;
    const leanLock = custom || drop > 0 || (Number.isFinite(pose.lean) && pose.lean !== 0);
    const sway = leanLock ? (pose.transfer || 0) : walk[7] + .024*notice, bob = pose.calm || custom ? 0 : Math.abs(cue[7]) * .12 * ready;
    const lean = leanLock ? (Number.isFinite(pose.lean) ? pose.lean : 0) : walk[6], hipLean = Number.isFinite(pose.hipLean) ? pose.hipLean : lean;
    const feet = pose.feet, live = pose.perform && !pose.calm;
    const support=live && feet ? Math.max(-1,Math.min(1,(feet[4]-feet[1])/.056)) : 0;
    const bias=live ? pose.workSide||0 : 0;
    const bankHip=.011*support+.009*bias*(pose.settle||0);
    const strideYaw=live && feet && !pose.footYaw ? .032*(feet[2]-feet[5])*(1-(pose.roll||0)) : 0;
    // Absorb the reach of a long plant in the pelvis, never the shin.
    if (feet) for (let j = 0; j < 6; j += 3) {
      const x = feet[j] - (j ? -.10 : .10) - sway, z = feet[j+2] - hipLean - (j ? -strideYaw : strideYaw);
      const span = Math.sqrt(Math.max(0, .865 * .865 - x*x - z*z));
      drop = Math.max(drop, .91 + (j ? -bankHip : bankHip) - feet[j+1] - span);
    }
    // Project the actual pad vertices using the shin basis from part().
    // Fade the correction in over the last few degrees of the toe roll.
    if (pose.inspect && pose.roll>.93 && feet && rig.pad.length) {
      const side=-pose.inspect, j=side===1?0:3, u=pose.roll;
      const fx=feet[j], fy=feet[j+1]+.204*Math.sin(u*Math.PI/2)+.07*Math.cos(u*Math.PI/2)-.08;
      const fz=feet[j+2]-.275*u, fade=(u-.93)/.07;
      for(let pass=0;pass<3;pass++) {
        const k=leg(side*.10+sway,.91+bob-drop+side*bankHip,hipLean+side*strideYaw,
                    fx,fy,fz,side*(.14-.34*u),rig.knee);
        const x=fx-k[0], y=fy-k[1], z=fz-k[2], h=Math.sqrt(x*x+y*y);
        const xy=(y<0?x:-x)/h, zy=-Math.abs(y)*z/(h*SHIN);
        let gap=1;
        for(let n=0;n<rig.pad.length;n+=3)
          gap=Math.min(gap,k[1]+xy*rig.pad[n]+y/SHIN*rig.pad[n+1]+zy*rig.pad[n+2]);
        drop+=Math.max(-.012,Math.min(.012,(gap-.0003)*1.18))*fade*fade;
      }
    }
    const bend = Math.asin(Math.max(-.9, Math.min(.9, (lean - hipLean) / .43))), bc = Math.cos(bend), bs = Math.sin(bend);
    // Shoulder girdle counter-rotates about the pelvis. Rotate the
    // tilted torso's origin about this same pivot to avoid drifting.
    const twist=pose.twist || -.12*notice + .08*sweep, ct=Math.cos(twist), st=Math.sin(twist);
    const rootC=rig.cy, rootS=rig.sy;
    rig.cy=rootC*ct-rootS*st; rig.sy=rootS*ct+rootC*st;
    part(rig, gfx, "torso", sway*ct-hipLean*st, bob - drop + .95 * (1 - bc), hipLean*ct+sway*st - .95 * bs, bc, bs, 1, opts);
    rig.cy=rootC; rig.sy=rootS;
    // Carry the base of the neck with the shoulder line, then nod
    // about the skull base. An aimed head counter-rotates as the back
    // folds over the wheel. No history is needed when scrubbing.
    const radio=pose.radio && rig.mesh[pose.radio], listening=pose.listen || 0;
    const look=pose.turn || .29*notice, nod=pose.nod || .09*notice;
    const relative=look-twist;
    const headYaw=twist+1.16*Math.tanh(relative/1.16);
    const gaze=pose.inspect ? .65 : radio ? .54 : .72 - .13*Math.abs(pose.brace || 0);
    const pitchHead=.98*Math.tanh((gaze*bend+nod)/.98);
    const neckPitch=bend+.38*(pitchHead-bend);
    const neckYaw=twist+.42*(headYaw-twist);
    const extent=radio ? .132 : .121;
    const lift=extent*Math.cos(neckPitch), advance=extent*Math.sin(neckPitch);
    const forward=radio ? .027 : .024;
    const hx=sway+.53*bs*st+advance*Math.sin(neckYaw)+forward*Math.sin(headYaw)*Math.cos(pitchHead);
    const hyHead=.95+.53*bc+bob-drop+lift-forward*Math.sin(pitchHead);
    const hzHead=hipLean+.53*bs*ct+advance*Math.cos(neckYaw)+forward*Math.cos(headYaw)*Math.cos(pitchHead);
    const bank=pose.calm ? 0 : -.052*Math.sin(relative)*(1-listening) + .024*(pose.ear||0)*listening;
    rig.cy=Math.cos(yaw+headYaw);rig.sy=Math.sin(yaw+headYaw);
    // part rotates both the orientation and the origin. Undo the extra yaw
    // on the root-space origin so looking sideways cannot orbit the hips.
    const ch=Math.cos(headYaw), sh=Math.sin(headYaw);
    part(rig,gfx,radio ? pose.radio : "head",ch*hx-sh*hzHead,hyHead,sh*hx+ch*hzHead,
      Math.cos(pitchHead),Math.sin(pitchHead),1,opts,0,null,0,bank);
    rig.cy=rootC; rig.sy=rootS;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? 1 : -1, hipX = s * .10 + sway;
      const hipY=.91+bob-drop+s*bankHip, hipZ=hipLean+s*strideYaw;
      const brace = pose.brace || 0, work = pose.prop ? Math.min(1, drop / .36) : 0;
      const tuck = !feet && pose.prop === "gun" && i === 0 ? work : 0;
      // Roll the trailing boot onto its toe. The sole is 80 mm below
      // the ankle and the toe projects 204 mm forward in the exported loft.
      const kneel = pose.inspect === -s ? pose.roll : 0, pitch = kneel ? Math.PI * .5 * kneel : tuck * Math.PI / 2, spread = .10 + .162 * work + .087 * Math.abs(brace);
      const fx = feet ? feet[i * 3] : s * spread;
      const sin = Math.sin(pitch), cos = Math.cos(pitch);
      const fy = feet ? feet[i * 3 + 1] + Math.max(.198 * sin + .08 * cos, .204 * sin + .07 * cos) - .08
        : walk[i * 2] + .204 * sin + .08 * (cos - 1);
      const fz = feet ? feet[i * 3 + 2] - .275 * kneel : walk[i * 2 + 1] - .252 * tuck + .12 * s * brace;
      // Keep the working knees tracking outward as the pelvis lowers.
      // These roles retain separate bend directions from the kneeling crew.
      const pole = pose.pusher ? s*(.265+.125*Math.abs(brace)) :
        pose.tyreHandler ? s*(.25+.065*Math.min(1,drop/.16)) :
        feet && pose.inspect ? s * (.14 - .34 * kneel) : feet && pose.prop === "none" ? s * .11 : s * (.34 * work + .22 * Math.abs(brace) - .576 * tuck + (pose.prop ? 0 : .7 * drop));
      const knee = leg(hipX, hipY, hipZ, fx, fy, fz, pole, rig.knee), kx = knee[0], ky = knee[1], kz = knee[2];
      part(rig, gfx, "thigh", hipX, hipY, hipZ, ky - hipY, kz - hipZ, THIGH, opts, kx - hipX);
      part(rig, gfx, "shin", kx, ky, kz, fy - ky, fz - kz, SHIN, opts, fx - kx);
      // Trail toe-down, then lead with the heel. Rotate about the animated
      // ankle only in swing. Even at the 204 mm toe, 4 rad/m of clearance
      // leaves the sole above ground. Pivots have no stride yaw.
      const swingPitch = !pitch && strideYaw ? -4*Math.max(0,fy-.08)*Math.tanh(140*s*strideYaw) : 0;
      part(rig, gfx, "boot", fx, fy, fz, 1, 0, 1, opts, 0, pose.footYaw ? pose.footYaw[i] : null, pitch || swingPitch);
      const active=pose.signalArm===s;
      const lift=live ? (active ? .034*(pose.relax||0) : 0)+.024*(pose.ear===s ? listening : 0)
        -.010*s*support-.017*s*bias*(pose.settle||pose.load||0)+.012*(pose.load||0) : 0;
      const sy = .95 + .43 * bc + bob - drop + lift, hzG = walk[4 + i], hzC = (cue[4] + cue[5]) * .5;
      let hy = custom ? pose.handY : .85 + bob, hz = custom ? pose.reach : hzG + (hzC - hzG) * ready;
      if (guide) {
        const arm = s === (side%2 ? -1 : 1);
        hy += ready * (arm ? .31 + .11*notice + (side%2?.12:.27)*sweep : .04);
        hz += ready * (arm ? .16 + .075*notice + .084*sweep : -.045);
      }
      hy += s * (pose.offset || 0);
      hz += s * (pose.swing || 0);
      if (pose.signalArm === -s) {
        hy += (.86 - hy) * pose.relax;
        hz += (.075 - hz) * pose.relax;
      }
      if (pose.inspect === -s) { hy += .115 * pose.roll; hz -= .12 * pose.roll; }
      // The coordinator briefly cups one ear to listen. Move the
      // wrist toward the ear, allowing the elbow to open outwards.
      const listen = pose.ear === s ? pose.listen : 0;
      if (listen) {
        hy += (hyHead - .087 - hy)*listen;
        hz += (hzHead + (pose.closeGrip ? .045 : pose.signalArm ? .065 : .079) - s*.14*Math.sin(headYaw) - hz)*listen + (pose.signalArm || pose.handY<1.1 ? .27 : .06)*Math.sin(Math.PI*listen);
      }
      const ax = s*.22*ct + sway + .43*bs*st;
      const shoulder = hipLean + .43*bs*ct - s*.22*st + (live ? .022*(pose.load||0)+.015*s*bias*(pose.settle||0) : 0);
      // Share the inward reach across both arm segments. The wrist
      // stops short of the prop because the glove extends past the joint.
      const inset = pose.prop === "gun" ? .135 : pose.prop === "tablet" ? .069 : pose.prop === "jack" ? .108 : 0;
      const palm = s*((pose.palmWidth || .22)-inset);
      const dx = .5*(palm-ax + (listen ? (s*(pose.closeGrip ? .164 : pose.signalArm ? .170 : .174)*Math.cos(headYaw)+hx-palm)*listen : 0));
      const span = Math.sqrt(ARM * ARM - dx * dx);
      const wrist = hz - inset * .31;
      const elbow = joint(sy, shoulder, hy, wrist, span, rig.joint);
      let ey = elbow[0], ez = elbow[1], ex = dx;
      if (listen) {
        // Rotate the elbow about the shoulder-wrist line so the upper
        // arm clears the jaw without changing either bone length.
        const y=hy-sy, z=wrist-shoulder, r=Math.sqrt(y*y+z*z);
        const a=.51*listen, L=Math.sqrt(r*r+4*dx*dx);
        if (r>.001 && L<2*ARM) {
          const h=Math.sqrt(ARM*ARM-.25*L*L), outward=s*h*Math.sin(a);
          const mid=outward*2*dx/L, front=h*Math.cos(a);
          ex+=outward*r/L;
          ey=sy+.5*y-(front*z+mid*y)/r;
          ez=shoulder+.5*z+(front*y-mid*z)/r;
        }
      }
      part(rig, gfx, "upper", ax, sy, shoulder, ey - sy, ez - shoulder, ARM, opts, ex);
      const openness=live && (!pose.signalArm || active) && !listen ? pose.open||0 : 0;
      const shape=Math.round(6*openness);
      const key = HANDS[shape], hand = rig.mesh[key] ? key : "fore";
      const pronation=live && !listen && pose.prop==="none" ? s*(.46*openness+.14*(pose.settle||0)) : 0;
      part(rig, gfx, hand, ax + ex, ey, ez, hy - ey, wrist - ez, ARM, opts, 2*dx-ex,null,0,pronation);
    }
  }
  return Object.freeze({ create, free, draw, coBag, sample, sampleCount: KEYS.length });
})();
