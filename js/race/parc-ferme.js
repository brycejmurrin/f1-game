/* Apex 26 — PARC FERMÉ beat (ceremony plan slice 3 / #4069).
 * Park poses / pit subject, aimed orbit (or one frozen park pose on mobile /
 * PerfGov.tier() >= 2), dim "PARC FERMÉ" caption, wall timer + SKIP.
 *
 * RaceCeremony (slice 1 / #4067) owns phase transitions and calls this module
 * once the ceremony enters `parcFerme`. It never reaches into game.js: it
 * publishes G.dbgCam with `_parcFerme: true` (ResultsCam.orbitPose when loaded).
 * One `create(G)`; pure helpers are exported for unit tests.
 *
 * Plan: docs/plans/2026-10-27-cooldown-podium.md */
"use strict";

var ParcFerme = (function () {
  const PARC_S = 8;                 // wall seconds; plan band 6–10
  const ORBIT_PERIOD_S = 22;        // slower than results orbit — park inspect
  const ORBIT_RADIUS = 14;
  const ORBIT_HEIGHT = 5;
  const CAPTION = "PARC FERMÉ";
  const SKIP_LABEL = "SKIP";

  /** Pure: mobile or high PerfGov → timers + SKIP only, no live orbit redraw. */
  function frozenPath(G) {
    const g = G && G.gfx;
    if (g && g.isMobile) return true;
    if (typeof PerfGov !== "undefined" && PerfGov.tier && PerfGov.tier() >= 2) return true;
    return false;
  }

  /** Pure: car to frame — prefer the human/player (parked after cooldown), else P1. */
  function pitSubject(G, hint) {
    if (hint && (hint.px != null || hint.s != null)) return hint;
    const cars = (G && G.cars) || [];
    const player = G && G.player;
    if (player && !player.retired) return player;
    let best = null;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (!c || c.retired) continue;
      if (!best || (c.finPos > 0 && (!best.finPos || c.finPos < best.finPos))) best = c;
    }
    return best || player || cars[0] || null;
  }

  /**
   * Pure: world anchor for the park orbit. The pit-box sample for a subject in
   * the pit window; otherwise where the subject stands. Fills `out`/`scratch` if given (#11574 H8).
   */
  function parkAnchor(G, car, out, scratch) {
    const c = car || pitSubject(G);
    if (!c) return null;
    const track = G && G.track;
    const anchor = scratch || { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
    let x = c.px, y = c.py || 0, z = c.pz;
    if (track && typeof Tracks !== "undefined" && Tracks.sample) {
      let s = c.s;
      const L = track.total;
      // The pit-box arc only for a car that IS in the pit window: nothing moves
      // the car there, so mid-circuit the orbit framed an empty box (#5557).
      if (L > 0 && s != null && typeof PitGeom !== "undefined" && PitGeom.zoneOf) {
        // The pit window is fixed for the beat. zoneOf builds a new object on each call.
        if (anchor.zoneTrack !== track) {
          anchor.zone = PitGeom.zoneOf(track);
          anchor.zoneTrack = track;
        }
        const zz = anchor.zone;
        if (zz && zz.sBox != null && PitGeom.inWindow(zz, s, L)) s = zz.sBox;
      }
      if (s != null) {
        Tracks.sample(track, s, anchor);
        const lat = (c.x != null ? c.x : 0);
        x = anchor.p[0] + (anchor.r[0] || 0) * lat;
        y = anchor.p[1];
        z = anchor.p[2] + (anchor.r[2] || 0) * lat;
        if (Tracks.banking) {
          const bank = Tracks.banking(track, s, lat, anchor.bank);
          if (bank) y += bank.dy || 0;
        }
      }
    }
    if (x == null || z == null) return null;
    const o = out || {};
    o.x = x || 0; o.y = y || 0; o.z = z || 0; o.car = c;
    return o;
  }

  /** Aimed orbit eye/target around a park anchor (ResultsCam.orbitPose when loaded). Pure without `out`; with it,
   *  writes into out.eye/out.target (3-arrays) and returns out, so the live tick allocates no pose of its own. */
  function parkPose(cx, cy, cz, yaw, out) {
    const o = out || { eye: [0, 0, 0], target: [0, 0, 0], fov: 52 };
    let ty = cy + 1.0;
    // ResultsCam's orbit (when loaded) sets the aim height; its eye lies on this yaw, tightened to ORBIT_RADIUS.
    if (typeof ResultsCam !== "undefined" && ResultsCam.orbitPose) ty = ResultsCam.orbitPose(cx, cy, cz, yaw, o).target[1];
    const ex = cx + Math.sin(yaw) * ORBIT_RADIUS, ez = cz + Math.cos(yaw) * ORBIT_RADIUS;
    o.eye[0] = ex; o.eye[1] = cy + ORBIT_HEIGHT; o.eye[2] = ez;
    o.target[0] = cx; o.target[1] = ty; o.target[2] = cz;
    o.fov = 52;
    return o;
  }

  function beat(t, a, b, c, d) {
    return M4.smoothstep((t-a)/(b-a)) - M4.smoothstep((t-c)/(d-c));
  }
  function create(G) {
    Log.info("game", "ParcFerme.create");
    let phase = "idle";   // idle | parcFerme | done
    let age = 0, orbitYaw = 0;
    let frozen = false;
    let subjectCar = null;
    let /** @type {null | (() => void)} */ skipFn = null;
    const anchorOut = { x: 0, y: 0, z: 0, car: null };
    const sampleScratch = { bank: { dy: 0, roll: 0 }, zoneTrack: null, zone: null,
      p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
    const poseScratch = { eye: [0, 0, 0], target: [0, 0, 0], fov: 52 };

    // The field is stationary during this beat. Reserve the whole swept
    // footprint once, using the same grounded car frame as the renderer.
    let rig, backend, side = 0, attempted = false;
    const kit = { roughness: .74, metalness: .06, doubleSided: true };
    const pair = ["chief", null].map(radio => ({
      radio, feet: new Float32Array(6), door: 1, hipLean: 0,
      prop: "none", perform: true, relax: 1, walkDistance: 0,
    }));
    function release() {
      if (rig && backend === G.gfx) GarageCrewMotion.free(rig, backend);
      rig = backend = null;
      side = 0;
      attempted = false;
    }
    function clear(car, base, road, sign) {
      // The car can stop at any heading: measure its flank across the road, not along its own axis.
      const across = base[0]*road.r[0] + base[2]*road.r[2];
      if (!(Math.abs(car.x + sign*1.96*across) + .83 < road.hw)) return false;
      for (const other of G.cars || []) {
        if (other === car || !other) continue;
        const dx = other.px - base[12] - sign*1.96*base[0];
        const dz = other.pz - base[14] - sign*1.96*base[2];
        if (!(dx*dx + dz*dz > 4.1*4.1)) return false;
      }
      return true;
    }
    function drawCrew(car, base, road) {
      if (!live() || car !== subjectCar || !car.team || car.retired || car.pitState === "box") return;
      const g = G.gfx;
      if (!g?.createMesh || !g.freeMesh || g.ctxLost?.()) return;
      if (!attempted) {
        attempted = true;
        const eye = G.dbgCam.eye;
        const near = (eye[0]-base[12])*base[0] + (eye[2]-base[14])*base[2] < 0 ? -1 : 1;
        side = clear(car, base, road, near) ? near : clear(car, base, road, -near) ? -near : 0;
        if (!side) return;
        backend = g;
        try {
          rig = GarageCrewMotion.create(g, car.team.color, car.team.color2, GarageCrew.helmet, "choreo");
        } catch (err) {
          Log.warn("game", "Parc fermé crew unavailable", err);
          return;
        }
      }
      if (!rig || backend !== g) return;
      const podium = car.finPos > 0 && car.finPos <= 3;
      const still = frozen || TitleFx.mode() === "reduce";   // the player's REDUCE MOTION choice, else the OS
      const t = still ? (podium ? 1.48 : 2) : age;
      const press = podium ? beat(t,2.35,3.13,4.46,5.3) : 0;
      rig.parent = base;
      try {
        for (let i = 0; i < 2; i++) {
          const a = pair[i], dir = i ? -1 : 1, toward = -side*dir;
          const u = t - i*.16;
          const greet = podium ? beat(u,.54,1.18,1.6,2.19) : 0;
          const cheer = podium ? beat(u,5.47,6.15,7.03,7.83) : 0;
          const point = podium ? 0 : beat(u,1.31,2.28,3.19,4.24);
          const watch = beat(u,.15,1,4.66,5.69);
          const listen = i ? 0 : beat(u,podium ? 6.51 : 4.29,podium ? 6.92 : 4.83,podium ? 7.33 : 5.74,podium ? 7.91 : 6.33);
          // One foot moves at a time. On release retrace the same two plants.
          const front = M4.smoothstep(2*press), rear = M4.smoothstep(2*press-1);
          const stride = .22*(front+rear)/2;
          for (let j = 0; j < 2; j++) {
            const f = j ? rear : front;
            a.feet[j*3] = j ? -.19 : .19;
            a.feet[j*3+1] = .08 + .18*f*(1-f);
            a.feet[j*3+2] = .22*f-stride + (j ? -.048 : .048);
          }
          a.seconds = t;
          a.calm = still;
          a.transfer = .15*press + .018*(front-rear);
          a.crouch = .024*press + .047*beat(u,.31,.52,.57,.87)*(podium ? 1 : 0);
          a.lean = .05 + .102*press + .038*point;
          a.turn = toward*(.8 - .77*watch) + .26*press;
          a.nod = .07 - .24*greet + .08*press - .16*cheer + .14*beat(u,2.98,3.31,3.4,3.78);
          a.ear = -toward;
          a.listen = listen;
          a.signalArm = press ? -1 : toward;
          a.handY = .86 + .80*greet + .52*press + .99*cheer + (i ? .21 : .49)*point;
          a.reach = .075 + .399*greet + .33*press + .22*cheer + .21*Math.sin(Math.PI*cheer) + .36*point;
          a.relax = Math.min(1, 3*(press+greet+cheer+point));
          a.open = greet + press + point;
          a.palmWidth = .22 + .14*press;
          GarageCrewMotion.draw(rig, g, side*1.96, -dir*(.51-stride), i*Math.PI, a, i, kit);
        }
      } finally { rig.parent = null; }
    }

    function live() { return phase === "parcFerme"; }

    function status() {
      return {
        phase: phase === "parcFerme" ? "parcFerme" : phase,
        age,
        live: live(),
        frozen,
        remaining: live() ? Math.max(0, PARC_S - age) : 0,
        caption: CAPTION,
      };
    }

    /** Our own cam (still `_parcFerme`) is updated in place: no copies or object per tick (#12506 R4). */
    function publish(pose) {
      if (!pose || !pose.eye) return;
      const cam = G.dbgCam && G.dbgCam._parcFerme ? G.dbgCam
        : { eye: [0, 0, 0], target: [0, 0, 0], fov: 52, far: 6000, _parcFerme: true, _resultsCam: false };
      for (let i = 0; i < 3; i++) { cam.eye[i] = pose.eye[i]; cam.target[i] = pose.target[i]; }
      cam.drawPark = drawCrew;
      cam.fov = pose.fov || 52;
      G.dbgCam = cam;
    }

    // Returns the shared poseScratch: publish it at once, never hold it across ticks.
    function poseNow() {
      const a = parkAnchor(G, subjectCar, anchorOut, sampleScratch);
      if (!a) return null;
      return parkPose(a.x, a.y, a.z, orbitYaw, poseScratch);
    }

    function ensureHost() {
      if (typeof document === "undefined") return null;
      // Literal ids only — dynamicIdReads is shrink-only (shell-ids.mjs).
      let host = document.getElementById("ceremony-parc");
      if (host) {
        if (typeof TopModal !== "undefined" && TopModal.wireLayer) TopModal.wireLayer(host);
        return host;
      }
      host = document.createElement("div");
      host.id = "ceremony-parc";
      host.hidden = true;
      host.setAttribute("data-ceremony-phase", "parcFerme");
      host.setAttribute("role", "region");
      host.setAttribute("aria-label", CAPTION);
      host.setAttribute("data-esc-close", "ceremony-parc-skip");
      host.style.cssText = [
        "position:fixed", "inset:auto 0 0 0", "z-index:40",
        "display:flex", "flex-direction:column", "align-items:center", "gap:0.6rem",
        "padding:calc(var(--gap, 8px) * 1.5)", "padding-bottom:max(calc(var(--gap, 8px) * 1.5), env(safe-area-inset-bottom, 0px))",
        "pointer-events:none", "background:linear-gradient(transparent, rgba(0,0,0,0.55))",
      ].join(";");
      const cap = document.createElement("p");
      cap.setAttribute("data-parc-caption", "");
      cap.textContent = CAPTION;
      cap.style.cssText = "margin:0;letter-spacing:0.18em;font-weight:700;font-size:var(--fs-title, 1.1rem);color:#fff;text-shadow:0 1px 4px #000;opacity:0.9";
      const skip = Dom.skipButton({ id: "ceremony-parc-skip", cls: "bigbtn", label: SKIP_LABEL, onClick: () => { if (skipFn) skipFn(); } });
      skip.style.cssText = "pointer-events:auto;min-height:var(--tap, 44px);min-width:calc(var(--tap, 44px) * 2.5)";
      host.appendChild(cap);
      host.appendChild(skip);
      (document.body || document.documentElement).appendChild(host);
      if (typeof TopModal !== "undefined" && TopModal.wireLayer) TopModal.wireLayer(host);
      return host;
    }

    function showHost(on) {
      const host = ensureHost();
      if (!host) return;
      host.hidden = !on;
      if (on) host.setAttribute("data-ceremony-phase", "parcFerme");
    }

    function clearCam() {
      if (G.dbgCam && G.dbgCam._parcFerme) G.dbgCam = null;
    }

    function finish(reason) {
      if (phase !== "parcFerme") return false;
      release();
      phase = "done";
      age = PARC_S;
      showHost(false);
      // Leave a frozen park pose on mobile so the next beat (podium/results)
      // inherits a still rather than a null cam; live path clears for ResultsCam.
      if (!frozen) clearCam();
      Log.debug("game", "ParcFerme.end reason=" + (reason || "timer"));
      return true;
    }

    function start(opts) {
      const o = opts || {};
      release();
      subjectCar = pitSubject(G, o.subject || o.car || null);
      frozen = o.frozen != null ? !!o.frozen : frozenPath(G);
      skipFn = typeof o.onSkip === "function" ? o.onSkip : () => skip();
      phase = "parcFerme";
      age = 0; orbitYaw = 0;
      sampleScratch.zoneTrack = null;
      showHost(true);
      const pose = poseNow();
      if (pose) publish(pose);
      // Frozen path: one static park pose (or keep prior dbgCam if pose failed).
      Log.info("game", "ParcFerme.start frozen=" + frozen);
      return true;
    }

    function skip() {
      if (!live()) return false;
      return finish("skip");
    }

    function tick(dt) {
      if (!live()) return false;
      age += dt;
      if (!frozen) {
        orbitYaw += (Math.PI * 2 / ORBIT_PERIOD_S) * dt;
        const pose = poseNow();
        if (pose) publish(pose);
      }
      if (age >= PARC_S) return finish("timer") && false;
      return true;
    }

    function reset() {
      release();
      phase = "idle";
      age = 0; orbitYaw = 0;
      frozen = false; subjectCar = null; skipFn = null;
      anchorOut.car = null;
      sampleScratch.zoneTrack = sampleScratch.zone = null;
      showHost(false);
      clearCam();
    }

    return {
      start, skip, tick, live, status, reset,
      ensureHost, frozenPath: () => frozenPath(G), staticView: () => frozen,
      poseNow, anchor: () => anchorOut,
    };
  }

  return {
    create, PARC_S, ORBIT_PERIOD_S, ORBIT_RADIUS, ORBIT_HEIGHT,
    CAPTION, SKIP_LABEL,
    frozenPath, pitSubject, parkAnchor, parkPose,
  };
})();
Object.freeze(ParcFerme);
