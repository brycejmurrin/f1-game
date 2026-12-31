/* Apex 26 — GarageCrewChoreo: Blender-authored crew choreography. The garage's
 * extra ENTER / LEAVE crews and the in-race pit-stop crew, each a clip of crew
 * members whose channels are eased key tables exported by
 * tools/gen/blender/crew-choreo.py (SINE ease-in-out, the curve Blender plays).
 * Bodies are GarageCrewMotion's shared articulated rig in the livery; props are
 * a wheel gun, a tablet and a manual jack. No mesh is built during playback,
 * nothing reads or writes the simulation, and a clip is a pure function of its
 * clock, so the same time always draws the same crew. */
const GarageCrewChoreo = (function () {
  "use strict";
  const { block, tube } = GaragePrims;
  // @blender-choreo-index:start
  // tools/gen/blender/crew-choreo.py: each clip's direction, timing and label; the key tables are js/garage/garage-data.js (lazy).
  const CLIPS = {"marshal":{"dir":"in","extra":1.6,"len":10.3,"label":"MARSHAL CREW"},"inspect":{"dir":"in","extra":4.2,"len":12.9,"label":"INSPECTION CREW"},"debrief":{"dir":"in","extra":3.4,"len":12.1,"label":"DEBRIEF CREW"},"sendoff":{"dir":"out","extra":0.6,"len":11.159,"label":"SEND-OFF CREW"},"pushout":{"dir":"out","extra":0,"len":10.559,"label":"PUSH-OUT CREW"},"check":{"dir":"out","extra":3.0,"len":13.559,"label":"FINAL CHECK CREW"},"pit":{"dir":"pit","extra":0,"len":2.2,"label":"PIT STOP CREW"},"celebrate":{"dir":"in","extra":2.6,"len":15.11,"label":"CELEBRATION CREW","result":"win","mix":false},"applause":{"dir":"in","extra":2.4,"len":13.52,"label":"PODIUM CREW","result":"podium","mix":false},"recover":{"dir":"in","extra":3.0,"len":17.06,"label":"RECOVERY CREW","result":"dnf","mix":false},"console":{"dir":"in","extra":3.6,"len":12.3,"label":"CONSOLATION CREW","result":"finish","mix":false}};
  // @blender-choreo-index:end
  const acc = GarageCrewDraw.acc;
  const place = GarageCrewDraw.place;
  const mul = GarageCrewDraw.mul;
  const IDS = { in: [], out: [], pit: [] };
  for (const id of Object.keys(CLIPS)) IDS[CLIPS[id].dir].push(id);
  // THE PER-VISIT ROTATION ("mix"): the shipped crews and the Blender variants,
  // one after another, so consecutive visits never repeat a crew. A clip with
  // mix false (an AFTER THE RACE result crew) is never dealt.
  const dealt = (ids) => ids.filter((id) => CLIPS[id].mix !== false);
  const MIX = { in: ["current"].concat(dealt(IDS.in), ["service"]), out: ["current"].concat(dealt(IDS.out), ["service"]) };
  function pick(dir, visit) {
    const list = MIX[dir === "out" ? "out" : "in"], n = Number.isFinite(visit) ? Math.floor(visit) : 0;
    return list[((n % list.length) + list.length) % list.length];
  }
  // CLIPS above is the eager index (pickers, labels, timing); a clip PLAYS once
  // its key tables (the lazy js/garage/garage-data.js) have landed. has() tests
  // that, known() only the index.
  const known = (id) => typeof id === "string" && Object.prototype.hasOwnProperty.call(CLIPS, id);
  const keys = (id) => known(id) && typeof GarageData !== "undefined" && GarageData.CLIPS ? GarageData.CLIPS[id] || null : null;
  const has = (id) => !!keys(id);
  const extra = (id) => has(id) ? CLIPS[id].extra : 0;
  const label = (id) => known(id) ? CLIPS[id].label : "";
  // One channel at t: Blender's SINE ease-in-out between keys, or linear for a
  // member baked off the car (lin). Flat [t0, v0, t1, v1, …]; before the first
  // key and after the last the channel holds.
  function value(k, t, lin) {
    const n = k.length;
    if (!(t > k[0])) return k[1];
    if (t >= k[n - 2]) return k[n - 1];
    let i = 2;
    while (k[i] < t) i += 2;
    const f = (t - k[i - 2]) / (k[i] - k[i - 2]), e = lin ? f : (1 - Math.cos(Math.PI * f)) / 2;
    return k[i - 1] + (k[i + 1] - k[i - 1]) * e;
  }
  function actors(n = 10) {
    return Array.from({ length: n }, () => ({ x: 0, z: 0, yaw: 0, door: 1, seconds: 0, calm: false, crouch: 0, lean: 0, hipLean: 0,
      handY: .85, reach: .03, walkDistance: 0, feet: null, steps: new Float32Array(6), footYaw: null, pivot: new Float32Array(2), wave: 0, hold: 0, prop: "none" }));
  }
  // Distance-driven footfalls. Each stance is fixed in bay space between
  // swings. The two ends use explicit marks so pausing never freezes a stride.
  const ramp = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
  function stride(o, travel, length, count, lead, start, end, width, goal) {
    const u = Math.min(count, Math.max(0, travel / length * count)), step = length / count;
    for (let i = 0; i < 2; i++) {
      const side = i ? -1 : 1, first = side === lead ? 0 : 1;
      const k = first + 2 * Math.max(0, Math.ceil((u - first - 1) / 2));
      const f = ramp(u - k), j = 3 * i;
      const from = k === first ? start * side : k >= count ? length + end * side : (k - .5) * step;
      const to = k >= count - 2 ? length + end * side : (k + 1.5) * step;
      o.steps[j] = side * (width + (goal - width) * (k === first ? f : 1));
      o.steps[j + 1] = .08 + .056 * 4 * f * (1 - f);
      o.steps[j + 2] = from + (to - from) * f - travel;
    }
    o.feet = o.steps;
  }
  // In-place turns use two short steps per quarter turn. Counter-rotate
  // each support foot into the current body frame to keep its bay mark.
  function pivot(o,t,start,end,from,to,mirror,width,stagger=0) {
    if (t<start-.14 || t>end) return;
    // Preview the coming heading before shifting onto the first foot.
    if (!o.calm) {
      const ahead=ramp((t-start+.14)/(end-start)), body=ramp((t-start)/(end-start));
      o.turn+=.65*Math.tanh(mirror*(to-from)*(ahead-body)/.65);
    }
    if (t<start) return;
    const u=(t-start)/(end-start), delta=mirror*(to-from);
    const pairs=Math.ceil(Math.abs(delta)/1.55), phase=u*2*pairs;
    o.yaw=mirror*from+delta*ramp(u);
    o.feet=o.steps; o.footYaw=o.pivot;
    for (let i=0;i<2;i++) {
      const side=i ? -1 : 1, first=side*delta>0 ? 0 : 1;
      const k=Math.min(pairs-1,Math.floor(phase/2));
      const f=ramp(phase-2*k-first);
      const angle=mirror*from+delta*(k+f)/pairs;
      const rel=angle-o.yaw;
      o.pivot[i]=angle;
      o.steps[3*i]=side*(width*Math.cos(rel)+stagger*Math.sin(rel));
      o.steps[3*i+1]=.08+.044*4*f*(1-f);
      o.steps[3*i+2]=side*(stagger*Math.cos(rel)-width*Math.sin(rel));
    }
    if (!o.calm) {
      o.transfer+=.027*Math.sign(delta)*Math.sin(phase*Math.PI);
    }
  }
  // Smooth the abrupt reach keys without moving the car, props or route.
  // Map the short channel interval [a,b] into a longer anticipation window.
  function reachClock(t, a, b, start, end) {
    if (t < start) return Math.min(t,a);
    if (t > end) return Math.max(b,t);
    return a + (b-a) * (t-start)/(end-start);
  }
  const REACT = [.04, .18, .10, .27, .06, .21];
  const SETTLE = [.47, .43, .68, .51];
  const WALK = {check: [-1.8,-1.8,-1.45,2.154], debrief: [4.261,2.246,2.417,0], marshal: [11.653,8.031,2.358]};
  function performancePose(o, id, i, t, mirror) {
    o.feet = o.footYaw = null;
    o.load = o.open = o.workSide = o.settle = 0;
    o.pusher = id === "pushout" && i < 2;
    o.perform = id !== "pit" && !o.calm;
    o.twist = 0;
    o.swing = o.offset = o.nod = o.turn = o.signalArm = o.relax = o.inspect = o.roll = o.transfer = 0;
    const beat = o.calm ? 0 : .68 * Math.sin((2.3 + .19*i)*t + 2.4*i) + .32 * Math.sin(4.1*t + i);
    const lead = (i % 2 ? -1 : 1) * mirror, d = -o.walkDistance;
    if (id === "inspect" && i < 4) {
      const at = t - .15*i, delay = REACT[i]*.45;
      const down = ramp((at - 9.7 - delay) / SETTLE[i]) * (1 - ramp((at - 10.61 - delay) / (.75 + .04*i)));
      const reach = ramp((at - 9.77 - delay) / (SETTLE[i]+.04)) * (1-ramp((at - 10.52 - delay)/.72));
      if (at <= 11.6) stride(o, d, 1.7, 6, -lead, 0, .145 * lead, .14, .187);
      else stride(o, d - 1.7, -1, 4, lead, .145 * lead, 0, .187, .14);
      o.inspect = lead;
      o.roll = down;
      // Unweight the back foot as it travels back onto its toe.
      o.steps[lead === 1 ? 4 : 1] += .14 * down * (1 - down);
      // Seat the knee before working. Let the hips rise before recovering the boot.
      const seat = ramp((at-9.69-delay)/SETTLE[i]) * (1-ramp((at-10.59-delay)/(.75+.04*i)));
      o.crouch = (.4195 + .002 * (i >> 1)) * down;
      o.settle = seat;
      o.workSide = lead;
      o.open = .62*ramp((at-9.42-delay)/.27)*(1-reach);
      o.lean = .294 * down;
      o.hipLean = -.026 * down;
      o.handY = .85 - (.405 + .018 * beat) * (.78*down + .22*reach);
      o.reach = .03 + (.49 + .016 * beat) * (.34*down + .66*reach);
      // Pick up the hub before the hands go down. Hold attention
      // through contact, then look up just before standing.
      const acquire=ramp((at-9.18-delay)/.38);
      const clear=ramp((at-10.43-delay)/.48);
      o.nod = .26*acquire - .155*down - .20*clear + .105*clear*down + .018*beat*(1-down);
      o.turn = lead * (.09 + .09 * beat);
      o.transfer = lead * (.036 + .006*beat) * down;
      if (!o.calm) {
        const pull = ramp((at-10.48-delay)/.23)*(1-ramp((at-10.72-delay)/.39));
        o.transfer += lead*.037*pull;
        o.nod -= .07*pull;
        o.handY += .035*pull;
      }
      if (!o.calm) {
        const prep=ramp((at-9.48-delay)/.2)*(1-ramp((at-9.7-delay)/.24));
        o.transfer+=lead*.014*prep;
        o.crouch+=.012*prep;
      }
      o.offset = lead * .052 * reach;
      o.swing = .095 * (o.steps[1]-o.steps[4]) / .056;
    } else if (id === "pushout" && i < 2) {
      if (t <= 2.917) stride(o, d, 1.25, 4, -lead, 0, lead * .125, .14, .226);
      else stride(o, d - 1.25, .961, 3, -lead, lead * .125, -lead * .104, .226, .163);
      const load = o.brace * lead, release = ramp((t - 3.7 - .09 * i) / (.39 + .105*i));
      // Palms stay on the authored marks through the drive.
      o.load = load;
      o.open = ramp((t-.34-.055*i)/.57)*(1-release);
      const drive = ramp((t-1.37-.045*i)/.42)*(1-release);
      o.hipLean = -.045 * load + .032 * drive;
      o.lean += .025*drive;
      const catchStep = ramp((t-3.7-.06*i)/.32)*(1-ramp((t-4.04-.06*i)/.38));
      o.transfer = lead * (.019 * load + .023 * Math.sin(9*d) + .037*catchStep);
      o.turn = lead * (.065 + .12 * release) + .032 * beat;
      o.nod = -.22 * load + .022 * beat;
      if (t >= 3.7) {
        o.crouch = .10 * (1 - release) + .052 * catchStep;
        o.lean = .22 * (1 - release) + .025*drive + .054 * catchStep;
        o.reach = .03 + .47 * (1 - release) + Math.max(0,o.reach-.03)*ramp((t-4.2)/.22);
        o.handY = Math.max(o.handY, .85 + .07 * (1 - release));
        o.signalArm = lead;
        o.relax = release;
        o.offset = lead * .076 * catchStep;
        if (i === 1) o.handY -= .49 * ramp((t-4.2)/.5)*(1-ramp((t-6.4)/.4));
      }
    } else if (id === "sendoff") {
      const side = Math.sign(o.x), at = t - REACT[i];
      const follow = ramp((at - 4.1 - .11*(i%3)) / 1.95);
      const cue = at - 2.24 - .11*(i%3) - .048*(i>2);
      const call = ramp(cue / (.73 + .045*(i%3)));
      const lower = ramp((at - 5.05 - .32*(i%3)) / (.64 + .05*i));
      const gesture = call * (1-lower);
      o.open = i===5 ? 0 : ramp((cue+.16)/.48)*(1-lower);
      // Front pair give clearance, middle pair acknowledge, rear pair track.
      const pulse = o.calm ? 0 : ramp((at-4.32-.08*i)/.3)*(1-ramp((at-4.7-.08*i)/.43));
      o.turn = side * (-.69 + 1.01*follow + .058*beat);
      o.nod = .17 - .12*follow + .05*beat + .09*pulse;
      o.transfer = side * (.066*(follow-.5) + .017*beat);
      o.lean = .042*gesture + .028*pulse;
      // Keep the lane observer quiet. Let the other arms settle separately
      // after the common release, with the wrist trailing the elbow.
      const finish = at - 5.05 - .32*(i%3) - .09*(i%2);
      o.signalArm = lead;
      o.relax = i===5 ? 0 : call*(1-ramp((finish-.07)/(.68+.05*i)));
      if (!o.calm && i!==5) {
        const settle = ramp((finish-.24)/.33)*(1-ramp((finish-.6)/(.4+.04*i)));
        o.transfer -= side*(.019+.006*(i%3))*settle;
        o.open = ramp((cue+.16)/.48)*(1-ramp((finish-.12)/(.75+.05*i)));
      }
      o.handY = .85 + gesture * (.92 - .19*(i%3) + .07*beat - .12*pulse);
      o.reach = .05 + gesture * (.18 + .07*(i%3) + .09*pulse);
      if (!o.calm) {
        // Reach through an arc, with a shoulder follow-through. The far
        // observer keeps their hands down and acknowledges with a nod.
        const sweep = 4*(call*(1-call)+lower*(1-lower));
        o.reach += .18*sweep;
        o.twist = -lead*(.16*gesture+.09*sweep);
        if (i===5) {
          const lane=ramp((at-2)/.63)*(1-ramp((at-4.1)/.68));
          o.turn += side*.84*lane;
          o.nod += .19*pulse-.09*lane;
          o.reach = .045 + .085*gesture;
          o.handY = .86 + .085*gesture;
          o.twist = side*.15*gesture;
        }
        if (i===1 || i===4) {
          const acknowledge = ramp((at-3.59-.11*i)/.49)*(1-ramp((at-4.25-.11*i)/.38));
          o.handY -= .27*acknowledge;
          o.reach += .059*acknowledge;
        }
      }
    } else if (id === "check" || id === "marshal" || id === "debrief") {
      const path = WALK[id][i], tablet = o.prop === "tablet";
      if (path) {
        if (id === "marshal" && i === 0 && d > 5.289)
          stride(o,d-5.289,6.364,21,-lead,0,0,.15,.15);
        else {
          const length = id === "marshal" && i === 0 ? 5.289 : path;
          stride(o,d,length,Math.ceil(Math.abs(length)/.31),lead,0,0,.15,.15);
        }
        // Convert the diagonal route to foot-local cross travel.
        if (id==="check" && i<2) {
          const cross = mirror/9;
          o.steps[0] += cross*o.steps[2];
          o.steps[3] += cross*o.steps[5];
        }
        if (!tablet) o.swing = .085 * (o.steps[1]-o.steps[4]) / .056;
      }
      const work = ramp(o.crouch/.32), signal = ramp((o.handY-.85)/.55);
      const look = id === "check" ? ramp((t-2.25-REACT[i])/.54) : ramp((t-8.96-REACT[i])/.64);
      o.turn = lead*(.23*look + .064*beat - .11*work);
      o.nod = tablet ? .29 - .21*look + .05*beat : .15 - .16*look + .04*beat;
      o.transfer = lead*(.026*work + .015*beat);
      if (!tablet) {
        o.signalArm = lead; o.relax = signal;
        o.offset = lead*.062*work;
      }
    } else if (o.prop === "tablet") {
      if (id === "inspect") stride(o, d, 5.212, 16, lead, 0, .055 * lead, .13, .145);
      o.nod = .31 + .045 * beat;
    }
    if (id==="check" && i===3) {
      pivot(o,t,2.32,2.90,-3.142,1.19-2*Math.PI,mirror,.15);
      pivot(o,t,4,4.78,1.19-2*Math.PI,-1.571-2*Math.PI,mirror,.15);
    }
    // Preserve the split stance at the end of the tablet walk.
    if (id==="inspect" && i===4) {
      pivot(o,t,10.2,10.73,.489,1.571,mirror,.145,.055*mirror);
      if (t>=10.2 && !o.calm) o.twist=.121*.11*mirror/.45;
    }
    if (id==="debrief" && i===2) pivot(o,t,9.6,10.06,-1.997,3.142-2*Math.PI,mirror,.15);
    if (id==="debrief" && i===0) pivot(o,t,9.9,10.39,.627,1.571,mirror,.15);
    if (id==="marshal" && i===0) {
      pivot(o,t,3.4,3.92,.268,-1.1,mirror,.15);
      // Face down the aisle before moving. Rotating while travelling
      // pulled the planted feet around the car instead of along the path.
      if (t>=3.92 && t<5.2) {
        const scan = (o.yaw + 1.1*mirror)*(1-ramp((t-4.91)/.29));
        o.yaw = -1.1*mirror;
        o.turn += scan;
        o.twist += .45*scan;
      }
      pivot(o,t,5.2,5.9,-1.1,-3,mirror,.15);
      pivot(o,t,8.8,9.39,-3,-1.571,mirror,.15);
    }
    if (id==="marshal" && i===1) pivot(o,t,7.9,8.49,.087,1.571,mirror,.15);
    if (id==="marshal" && i===2) pivot(o,t,9.4,9.89,-.559,-1.571,mirror,.15);
    if (o.calm || id==="pit") return;
    if (o.feet && !o.footYaw && !o.brace) {
      // The forward foot pairs with the opposite arm. Weight settles
      // over the supporting hip as the other boot leaves the floor.
      const free = 1-ramp(o.crouch/.15);
      const gait = Math.max(-1,Math.min(1,(o.steps[2]-o.steps[5])/.45))*free;
      const shift = (o.steps[4]-o.steps[1])/.056*free;
      o.transfer += .024*shift;
      o.twist += .121*gait;
      if (o.prop==="none" && id!=="pushout") {
        o.swing = -.108*gait;
        o.offset += .015*shift;
      }
    }
    if (o.inspect) o.twist += lead*(.07+.022*i)*o.roll;
    if (id==="marshal" || id==="check" || id==="debrief") {
      o.open = o.relax;
      const arc = o.relax*(1-o.relax);
      o.reach += .13*arc*4;
      o.twist -= lead*.105*o.relax;
    }
  }
  /** Every member of clip `id` at clip time t, into `out` (preallocated).
   *  side -1 mirrors a garage clip across the bay (the lane runs the other way);
   *  `seconds` drives the hand calls, which `calm` (reduce motion) stills. */
  // Start walking sooner along the existing side aisles. Preserve every
  // arrival mark. Head and hand channels stay on the garage clock.
  function routeTime(id,i,t) {
    if (id==="check" && i===3 && t>=2.9 && t<4) {
      // Keep the existing aisle and arrival mark. Spend more time at
      // walking speed rather than sprinting halfway through the move.
      const u=(t-2.9)/1.1, a=.17;
      const q=(u<a ? .5*u*u/a : u>1-a ? 1-a-.5*(1-u)*(1-u)/a : u-.5*a)/(1-a);
      return 3.05+.95*Math.acos(1-2*Math.min(1,Math.max(0,q)))/Math.PI;
    }
    if (id==="marshal") {
      if (i===1 && t<7.9) return 6.65 + 1.25*Math.max(0,(t-3.05)/4.85);
      if (i===0 && t<3.4) return 1.85 + 1.55*Math.max(0,(t-.3)/3.1);
      if (i===0 && t>=5.9 && t<8.8) return 7.65 + 1.15*(t-5.9)/2.9;
      if (i===2 && t<9.4) return 8.65 + .75*Math.max(0,(t-8.04)/1.36);
    }
    if (id==="debrief") {
      if (i===0 && t<9.9) return 8.75 + 1.15*Math.max(0,(t-7.25)/2.65);
      if (i===1 && t<9.6) return 8.75 + .85*Math.max(0,(t-8.06)/1.54);
      if (i===2 && t<9.6) return 8.85 + .75*Math.max(0,(t-8.38)/1.22);
    }
    return t;
  }
  function sample(id, t, side = 1, out = actors(), seconds = t, calm = false) {
    const clip = keys(id);
    if (!clip) return 0;
    const s = side < 0 ? -1 : 1, list = clip.actors;
    for (let i = 0; i < list.length && i < out.length; i++) {
      const a = list[i], c = a.ch, o = out[i];
      // The tablet carrier has over five metres to cover. Start along the
      // same clear aisle earlier, retaining the inspection and turn marks.
      const travel = id === "inspect" && a.prop === "tablet" && t < 10.2
        ? 8.85 + 1.35 * Math.max(0, (t - 6.4) / 3.8) : routeTime(id,i,t);
      o.x = s * value(c.x, travel, a.lin); o.z = value(c.z, travel, a.lin); o.yaw = s * value(c.yaw, travel, a.lin);
      // These two exported yaw intervals cross the +/-pi boundary.
      if (id==="debrief" && i===2 && t>9.6)
        o.yaw = s*(-1.997 + (3.142-2*Math.PI+1.997)*ramp((t-9.6)/.46));
      if (id==="check" && i===3 && t<4) {
        const u = ramp((t-2.32)/.58);
        o.yaw = s*(-3.142+(1.19-2*Math.PI+3.142)*u);
      }
      if (id==="check" && i===3 && t>=4) o.yaw -= s*2*Math.PI;
      if (id==="marshal" && i===0 && t>=5.9 && t<8.8)
        o.yaw = s * -3;
      o.walkDistance = value(c.walk, travel, a.lin);
      let action = t;
      if (id === "debrief" && (i === 1 || i === 2))
        action = reachClock(t,9.95,10, i===1 ? 9.63 : 9.81, i===1 ? 10.21 : 10.47);
      if (id === "marshal" && i===2) action = reachClock(t,9.75,9.8,9.42,10.14);
      if (id === "marshal" && i===0) action = t<8.8
        ? (t<5.7 ? reachClock(t,3.75,3.8,3.44,3.97) : reachClock(t,6.8,7.2,6.45,7.26))
        : reachClock(t,9.15,9.3,8.97,9.62);
      if (id === "check" && i!==2) {
        const start = i===3 ? 2.4 : 2.6+.30*i;
        action = t<3.8 ? reachClock(t,start,start+.3,start-.23-.06*i,start+.34)
          : i===3 ? (t>4.99 ? 4.6+1.2*Math.min(1,(t-4.99)/.88) : reachClock(t,4.35,4.6,4.32,4.99))
          : reachClock(t,4.2+.3*i,4.6+.3*i,4.11+.27*i,4.78+.32*i);
      }
      o.crouch = value(c.crouch, action, 0); o.lean = value(c.lean, action, 0); o.hipLean = 0;
      o.wave = calm ? 0 : value(c.wave, t, 0); o.hold = value(c.hold, t, 0);
      const waveRate = id === "pit" ? 1.7 : 1.05 + .13*(i%4);
      const w = o.wave * Math.sin(Math.PI * 2 * waveRate * seconds + i * 1.9);
      o.handY = value(c.handY, action, 0) + 0.10 * w; o.reach = value(c.reach, action, 0) + 0.05 * w;
      // Opposite lead feet for the two pushers. Clear on every sample
      // because every clip reuses the same actor records.
      o.brace = id === "pushout" && i < 2 ? (i ? -s : s) * Math.min(1, o.crouch * 10) : 0;
      o.seconds = seconds; o.calm = calm; o.prop = a.prop; o.door = 1;
      performancePose(o, id, i, t, s);
      if (a.prop === "tablet") {
        // Follow the sternum while bending. Ease through the clearance
        // limit so both palms and the case stay on the same trajectory.
        const clearance = .264 + .83*o.lean, delta = o.reach-clearance;
        o.reach = clearance + .5*(delta+Math.sqrt(delta*delta+.0016));
      }
      o.radio = o.prop === "tablet" ? "engineer" :
        (id==="debrief" && i===3 || id==="sendoff" && i===2 || id==="pushout" && i===2) ? "chief" : null;
      o.ear = o.listen = 0;
      // The rear observer listens upright, with the elbow closer to the body.
      o.closeGrip = id==="debrief" && o.radio==="chief";
      if (!calm && id!=="pit") {
        const lead = (i%2 ? -1 : 1)*s;
        const at = t - .083*i;
        // Attention leads the hands, then settles as the job finishes.
        if (o.radio==="engineer") {
          const u=t-(id==="check"?2.14:id==="inspect"?9.71:9.32);
          const glance=ramp(u/.37)*(1-ramp((u-1.02)/.52));
          o.turn += lead*.44*glance;
          o.nod += -.22*glance+.095*ramp((u-.49)/.23)*(1-ramp((u-.72)/.32));
          o.transfer += lead*.014*glance;
        } else if (o.radio==="chief") {
          const u=at-(id==="sendoff"?3.67:id==="debrief"?8.65:2.18);
          o.ear = o.signalArm ? -o.signalArm : lead;
          o.listen = ramp(u/.53)*(1-ramp((u-.98-.04*i)/.54));
          o.nod += .13*o.listen;
          o.turn += lead*.27*ramp((u+.21)/.4)*(1-ramp((u-1.2)/.63));
        } else if (id==="inspect") {
          const u=at-9.88-.065*i;
          const check=ramp(u/.31)*(1-ramp((u-.44)/.36));
          o.turn += lead*.26*check;
          o.offset += lead*.043*check;
          o.swing += lead*.045*check;
        } else if (id==="sendoff") {
          const u=at-4.05-.12*(i%3);
          const release=ramp(u/.23)*(1-ramp((u-.3)/.37));
          o.reach += .071*release;
          o.handY -= .092*release;
        }
      }
    }
    return Math.min(list.length, out.length);
  }
  // PROPS, member-local (+z forward). The jack's handle is a unit span drawn
  // from the hands to its pivot, so a pump is the hands moving, not a mesh.
  // Garage-only hardware. Coordinates are in the operator's frame, +Z
  // forward. Both grips share a transverse axis at the two wrist targets.
  function supportGear(mesh, paint, accent) {
    const dark=[.043,.048,.057], steel=[.45,.49,.54], rim=[.15,.17,.20];
    const yellow=[1,.73,.09], tyre=[.076,.082,.09];
    const trolley=mesh(a=>{
      // Four casters and the welded lower cradle.
      for (const s of [-1,1]) {
        for (const z of [.575,1.16]) {
          tube(a,[s*.25,.068,z],[s*.318,.068,z],.068,dark,8);
          tube(a,[s*.319,.068,z],[s*.325,.068,z],.033,steel,6);
          block(a,s*.258,.129,z,.024,.051,.034,rim);
        }
        block(a,s*.284,.178,.868,.034,.034,.365,paint);
        tube(a,[s*.268,.189,.528],[s*.268,1.045,.425],.019,steel,6);
        tube(a,[s*.268,1.045,.425],[s*.148,1.045,.425],.031,dark,8);
      }
      tube(a,[-.16,1.045,.425],[.16,1.045,.425],.019,paint,6);
      for(const z of [.585,1.15])block(a,0,.183,z,.31,.025,.036,steel);
      // Turn an open-centre slick profile. A shared ring at each edge
      // keeps both tyres compact while giving the shoulders a bevel.
      function wheel(y,band) {
        const n=20;
        let last;
        for(const [r,h,col] of [[.213,0,dark],[.327,.006,tyre],[.358,.036,tyre],
          [.358,.243,dark],[.342,.269,tyre],[.320,.276,band],[.299,.276,band],
          [.287,.276,tyre],[.218,.276,dark],[.208,.267,steel],[.208,0,rim]]){
          const k=a.mat.length;
          for(let i=0;i<n;i++){
            const u=2*Math.PI*i/n,x=Math.cos(u),z=Math.sin(u);
            const ny=h===.276?1:h<=.006?-.86:h===.269?.67:h===.036?-.45:0;
            const radial=Math.sqrt(1-ny*ny)*(r<.215?-1:1);
            a.pos.push(x*r,y+h,.868+r*z);a.nrm.push(x*radial,ny,z*radial);
            a.col.push(...col);a.mat.push(0);
            if(last!==undefined){
              const j=(i+1)%n;
              a.idx.push(last+i,k+i,k+j,last+i,k+j,last+j);
            }
          }
          last=k;
        }
      }
      wheel(.208,yellow);wheel(.486,yellow);
      tube(a,[0,.642,.868],[0,.736,.868],.073,rim,10);
      tube(a,[0,.737,.868],[0,.75,.868],.039,steel,8);
      for(let i=0;i<8;i++){
        const u=i*Math.PI/4;
        tube(a,[0,.689,.868],[.214*Math.cos(u),.739,.868+.214*Math.sin(u)],.019,rim,4);
      }
      block(a,0,.19,1.218,.182,.042,.012,accent);
    });
    const cooler=mesh(a=>{
      // Battery pack, rubberised hand rails, intake grille and outlet.
      block(a,0,-.126,.018,.124,.052,.116,dark);
      block(a,0,-.152,.018,.127,.013,.117,accent);
      for(const s of [-1,1]){
        tube(a,[s*.133,0,0],[s*.262,0,0],.028,dark,8);
        tube(a,[s*.257,0,0],[s*.272,0,0],.034,paint,8);
      }
      tube(a,[0,0,-.115],[0,0,.102],.161,paint,16);
      tube(a,[0,0,-.122],[0,0,-.104],.164,rim,16);
      tube(a,[0,0,-.126],[0,0,-.123],.143,dark,16);
      tube(a,[0,0,.10],[0,0,.145],.142,accent,16);
      tube(a,[0,0,.143],[0,0,.273],.103,rim,12);
      tube(a,[0,0,.272],[0,0,.305],.11,dark,12);
      tube(a,[0,0,.305],[0,0,.307],.085,[.016,.019,.023],12);
      for(let i=-2;i<=2;i++){
        const y=i*.048,w=Math.sqrt(.142*.142-y*y);
        block(a,0,y,-.15,w,.004,.004,steel);
      }
      block(a,0,.16,-.018,.067,.011,.049,dark);
      for(let i=0;i<3;i++)block(a,.03*(i-1),.173,-.02,.009,.003,.019,i===2?yellow:[.17,.85,.56]);
    });
    const rotor=mesh(a=>{
      tube(a,[0,0,-.144],[0,0,-.13],.038,steel,8);
      for(let i=0;i<5;i++){
        const ang=i*2*Math.PI/5, c=Math.cos(ang),s=Math.sin(ang),k=a.mat.length;
        for(const [x,y] of [[.024,-.011],[.026,.013],[.115,.052],[.134,.014]]){
          a.pos.push(c*x-s*y,s*x+c*y,-.136);a.nrm.push(0,0,-1);
          a.col.push(...(i===0?yellow:rim));a.mat.push(0);
        }
        a.idx.push(k,k+1,k+2,k,k+2,k+3);
      }
    });
    return {trolley,cooler,rotor,staff:actors(2)};
  }

  // A staggered arrival after the car settles, reversed before departure.
  function support(body,p,gfx,id,t,side,calm,opts) {
    if(!p || !p.staff || (id!=="inspect" && id!=="check" && id!=="pushout" && id!=="sendoff"))return 0;
    const mirror=side<0?-1:1, enter=id==="inspect";

    for(let i=0;i<2;i++){
      const a=p.staff[i], sign=(i?1:-1)*mirror;
      const start=enter?(i?8.94:8.41):id==="pushout"?(i ? .10:.32):id==="check"?(i?1.64:1.23):(i?1.89:1.54);
      const u=ramp((t-start)/(i?1.52:1.83)), near=enter?u:1-u;
      const work=enter?ramp((t-10.22)/.56):1-ramp((t-start+.28)/.52);
      const travel=(i?1.50:1.12)*near;
      a.x=sign*((i?3.42:3.91)-travel);
      a.z=i ? .02:id==="sendoff"?1.71:3.06;
      a.yaw=-sign*Math.PI/2;
      a.seconds=t;a.calm=calm;a.prop="none";a.hipLean=0;
      stride(a,travel,i?1.50:1.12,i?6:4,sign,0,sign*.075,.166,.188);
      const weight=(a.steps[4]-a.steps[1])/.056;
      a.perform=!calm;
      a.transfer=calm?0:.033*weight;
      // Let the operator sink into the lift and recover under the tool.
      const effort=calm?0:4*work*(1-work);
      a.workSide=sign*effort;
      a.load=i ? effort : 4*u*(1-u);
      a.open=0;
      a.twist=calm?0:.042*weight;
      a.crouch=i ? .038+.164*work+.036*effort:.026+.018*a.load;
      a.lean=i ? .08+.126*work+.024*effort:.105+.046*u*(1-u)*4;
      a.nod=i ? .16+.089*work:.16+.08*near;
      a.turn=calm?0:sign*(i ? .24*(1-near):-.52*(1-4*u*(1-u)));
      a.reach=i ? .366+.126*work:.425;
      a.handY=i?1.037-.185*work+(calm?0:.017*Math.sin(5.1*t)*work):1.045;
      GarageCrewMotion.draw(body,gfx,a.x,a.z,a.yaw,a,i+8,opts);
      if(!i)put(p,gfx,p.trolley,a.x,0,a.z,a.yaw,null,opts);
      else {
        const angle=.24-.085*work+(calm?0:.05*Math.sin(3.7*t)*work);
        const m=place(p.m,a.x-sign*a.reach,a.handY,a.z,a.yaw,angle);
        gfx.draw(p.cooler,m,opts);
        // Rotate just the blades about local +Z. Keep both grips fixed.
        const spin=calm?0:19*(enter?Math.max(0,t-10.15):Math.min(t,start+.18));
        const c=Math.cos(spin),s=Math.sin(spin);
        for(let k=0;k<3;k++){
          const x=m[k],y=m[k+4];
          m[k]=x*c+y*s;m[k+4]=y*c-x*s;
        }
        gfx.draw(p.rotor,m,opts);
      }
    }
    return 2;
  }

  function createProps(gfx, stripe, paint) {
    return GarageCrewDraw.uploadMeshes(gfx, upload => buildProps(upload, stripe, paint));
  }
  function buildProps(upload, stripe, paint) {
    const GUN = [0.10, 0.10, 0.11], ALLOY = [0.62, 0.63, 0.66], RED = [0.72, 0.12, 0.08], RUBBER = [0.035, 0.035, 0.04];
    const mesh = (build) => { const a = acc(); build(a); return upload(a); };
    const gun = mesh((a) => {
      block(a, 0, 0, .02, .055, .07, .10, GUN);                        // body
      block(a, 0, -.09, -.03, .028, .055, .03, GUN);                   // grip
      tube(a, [0, 0, .11], [0, 0, .30], .04, ALLOY, 8);                // socket
      block(a, 0, .075, 0, .03, .008, .06, stripe);
    });
    const tablet = mesh((a) => {
      // Centre of the case is the two-hand grip. The operator sees -Z.
      const polymer=[.062,.076,.092], edge=[.19,.22,.25], glass=[.024,.052,.078];
      block(a,0,0,0,.134,.087,.011,polymer);
      block(a,0,0,-.011,.116,.071,.001,glass);
      for (const side of [-1,1]) {
        block(a,side*.131,0,0,.007,.076,.016,RUBBER);
        block(a,0,side*.084,0,.114,.003,.012,edge);
      }
      // Flush pixels, two triangles each. Avoid boxes for screen graphics.
      function strip(x,y,w,h,col) {
        const i=a.pos.length/3;
        for (const [u,v] of [[x,y],[x,y+h],[x+w,y+h],[x+w,y]]) {
          a.pos.push(u,v,-.0125); a.col.push(...col); a.nrm.push(0,0,-1); a.mat.push(0);
        }
        a.idx.push(i,i+1,i+2,i,i+2,i+3);
      }
      strip(-.105,.049,.21,.011,stripe);
      for(let i=0;i<4;i++) {
        strip(-.104,-.052+i*.024,.028,.012,ALLOY);
        strip(-.068,-.052+i*.024,.062+.021*((i*3)%4),.012,i===1?[.98,.55,.11]:[.12,.73,.68]);
      }
      block(a,0,0,.012,.044,.035,.002,edge);
      block(a,0,0,.015,.033,.027,.002,polymer);
      block(a,0,.055,.012,.078,.005,.001,stripe);
    });
    const base = mesh((a) => {                                         // the jack's wheels and frame
      for (const x of [-.17, .17]) tube(a, [x - .04, .07, 1.12], [x + .04, .07, 1.12], .07, RUBBER, 10);
      tube(a, [-.17, .07, 1.12], [.17, .07, 1.12], .02, ALLOY, 6);
      block(a, 0, .12, 1.12, .06, .06, .05, RED);
    });
    const saddle = mesh((a) => {
      block(a, 0, 0, 0, .2, .04, .09, RED);
      tube(a, [0, -.04, -.06], [0, -.14, -.16], .028, RED, 6);
    });
    const span = mesh((a) => tube(a, [0, 0, 0], [0, 1, 0], .026, ALLOY, 8));
    return { ...(paint ? supportGear(mesh,paint,stripe) : {}), gun, tablet, base, saddle, span, m: new Float32Array(16), w: new Float32Array(16) };
  }
  function freeProps(p, gfx) {
    if (!p) return 0;
    for (const k of ["gun", "tablet", "base", "saddle", "span"]) gfx.freeMesh(p[k]);
    if(p.staff){
      for(const k of ["cooler","trolley","rotor"])gfx.freeMesh(p[k]);
      return 8;
    }
    return 5;
  }
  function put(p, gfx, mesh, x, y, z, yaw, parent, opts) {
    const m = place(p.m, x, y, z, yaw);
    gfx.draw(mesh, parent ? mul(p.w, parent, m) : m, opts);
  }
  // A unit +y tube stretched from a to b (member-local points turned by yaw).
  function spanTo(p, gfx, ox, oz, yaw, ax, ay, az, bx, by, bz, parent, opts) {
    const c = Math.cos(yaw), s = Math.sin(yaw), m = p.m;
    const x0 = ox + c * ax + s * az, z0 = oz - s * ax + c * az, x1 = ox + c * bx + s * bz, z1 = oz - s * bx + c * bz;
    const dx = x1 - x0, dy = by - ay, dz = z1 - z0, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, h = Math.sqrt(dx * dx + dz * dz);
    // Columns: an x axis across the span, the span itself (length d) and their cross.
    const ux = h > 1e-6 ? -dz / h : 1, uz = h > 1e-6 ? dx / h : 0;
    m[0] = ux; m[1] = 0; m[2] = uz; m[3] = 0; m[4] = dx; m[5] = dy; m[6] = dz; m[7] = 0;
    m[8] = (-uz * dy) / d; m[9] = (uz * dx - ux * dz) / d; m[10] = (ux * dy) / d; m[11] = 0;
    m[12] = x0; m[13] = ay; m[14] = z0; m[15] = 1;
    gfx.draw(p.span, parent ? mul(p.w, parent, m) : m, opts);
  }
  /** Draw clip `id` at clip time t: bodies on GarageCrewMotion rig `body`,
   *  props on `props`. `parent` (a 4x4, or null for bay metres) places the
   *  whole crew — the in-race stop passes the car's grounded basis; `lift`
   *  raises the jack saddles with the car. Returns the members drawn. */
  function draw(body, props, gfx, id, t, side, seconds, calm, opts, parent = null, lift = 0) {
    const out = body.choreo || (body.choreo = actors(12)), n = sample(id, t, side, out, seconds, calm);
    body.parent = parent;
    opts = GarageCrewMotion.coBag(gfx, opts);   // the props join runs too (#14451)
    for (let i = 0; i < n; i++) {
      const a = out[i];
      GarageCrewMotion.draw(body, gfx, a.x, a.z, a.yaw, a, i, opts);
      if (!props || a.hold < 0.5) continue;
      const c = Math.cos(a.yaw), s = Math.sin(a.yaw), hx = a.x + s * a.reach, hz = a.z + c * a.reach;
      if (a.prop === "gun") put(props, gfx, props.gun, hx, a.handY, hz, a.yaw, parent, opts);
      else if (a.prop === "jack") {
        put(props, gfx, props.base, a.x, 0, a.z, a.yaw, parent, opts);
        put(props, gfx, props.saddle, a.x + s * 1.34, 0.21 + lift, a.z + c * 1.34, a.yaw, parent, opts);
        spanTo(props, gfx, a.x, a.z, a.yaw, 0, a.handY, a.reach, 0, 0.14, 1.12, parent, opts);
      } else if (a.prop === "tablet") {
        const pitch = .27 + .39*ramp((1.4-a.handY)/.34) + .26*a.nod;
        const m = place(props.m,hx,a.handY,hz,a.yaw,pitch);
        gfx.draw(props.tablet,parent ? mul(props.w,parent,m) : m,opts);
      }
    }
    body.parent = null;
    return n + (parent ? 0 : support(body,props,gfx,id,t,side,calm,opts));
  }
  return Object.freeze({ CLIPS, IDS, MIX, pick, known, has, extra, label, value, actors, sample, createProps, freeProps, draw });
})();
