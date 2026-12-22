/* Apex 26 — RESULTS CAM (ResultsCam.create(G)): chequered-flag finish cut,
 * slow orbit behind the results sheet, and a short highlights montage from the
 * solo ReplayBuf tags. Solo presentation only — never touches netplay authority
 * or career settlement. Off on mobile / PerfGov.tier() >= 2. Flag/orbit
 * poses cap at 30 fps; highlights re-pose every frame. Curvature only via G.camVantage (broadcast-only). */
"use strict";
const ResultsCam = (function () {
  const CHEQ_S = 2.2;
  const ORBIT_PERIOD_S = 28;
  const ORBIT_RADIUS = 18;
  const ORBIT_HEIGHT = 6;
  const HIGHLIGHT_CLIP_S = 4;
  const HIGHLIGHT_MAX_S = 45;
  const FRAME_DT = 1 / 30;

  function enabled(G) {
    if (G.gfx?.isMobile) return false;
    return !(typeof PerfGov !== "undefined" && PerfGov.tier?.() >= 2);
  }

  /** Orbit eye/target around a world point (winner), written into o.eye/o.target (3-arrays): no per-frame pose (#12575). */
  function orbitPose(cx, cy, cz, yaw, o) {
    const e = o.eye, t = o.target, r = ORBIT_RADIUS;
    e[0] = cx + Math.sin(yaw) * r; e[1] = cy + ORBIT_HEIGHT; e[2] = cz + Math.cos(yaw) * r;
    t[0] = cx; t[1] = cy + 1.2; t[2] = cz;
    o.fov = 55;
    return o;
  }

  /** Pure: pick highlight windows from ReplayBuf-shaped tags inside [t0,t1]. */
  function highlightsReel(tags, t0, t1, maxS) {
    if (!(t1 > t0) || !(maxS > 0)) return [];
    const list = (tags || []).filter((g) => g && Number.isFinite(g.t) && g.t >= t0 && g.t <= t1)
      .slice().sort((a, b) => a.t - b.t);
    const merged = [];
    for (const g of list) {
      const dur = Math.min(HIGHLIGHT_CLIP_S, t1 - t0);
      const start = Math.min(Math.max(t0, g.t - dur * 0.55), t1 - dur);
      const clip = { kind: g.kind || "tag", t0: start, t1: start + dur, car: g.car | 0 };
      // Repeated tags on one subject should not rewind the same incident.
      // Other subjects keep their own shots, even when the time windows overlap.
      let prev = null;
      for (let i = merged.length - 1; i >= 0; i--) {
        const p = merged[i];
        if (p.car === clip.car && Math.min(p.t1, clip.t1) - Math.max(p.t0, clip.t0) >= Math.min(p.t1 - p.t0, dur) * 0.5) { prev = p; break; }
      }
      if (prev) {
        if (!prev.events) prev.events = [{ kind: prev.kind, t: prev._tagT, car: prev.car }];
        prev.events.push({ kind: clip.kind, t: g.t, car: clip.car });
        prev.t0 = Math.min(prev.t0, clip.t0); prev.t1 = Math.max(prev.t1, clip.t1);
      } else { clip._tagT = g.t; merged.push(clip); }
    }
    const out = [];
    let budget = maxS;
    for (let i = merged.length - 1; i >= 0 && budget > 0; i--) {
      const clip = merged[i], dur = Math.min(clip.t1 - clip.t0, budget);
      const kept = { kind: clip.kind, t0: clip.t1 - dur, t1: clip.t1, car: clip.car };
      if (clip.events) kept.events = clip.events;
      out.push(kept); budget -= dur;
    }
    return out.reverse().sort((a, b) => a.t0 - b.t0);
  }

  function create(G, eligible) {
    Log.info("game", "ResultsCam.create");
    let phase = "idle";   // idle | chequered | orbit | highlights | done
    let age = 0, orbitYaw = 0, frameAcc = 0;
    let reel = [], reelIdx = 0, clipAge = 0;
    const _cam = { eye: [0, 0, 0], target: [0, 0, 0], fov: 55, far: 900, fog: 1, _resultsCam: true };   // publish()'s pooled dbgCam; no fog field = the dev hook's 0.15 (#4957, #14453)
    let replayApi = null;
    const anchor = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
    const bankScratch = { dy: 0, roll: 0 };
    const _cx = { carPos: null, carHead: 0, noLook: true, frameSubject: true, snap: true, bankDy: 0 }, _cq = [0, 0], _ct = [0, 0, 0];
    const _cp = { eye: null, target: null, fov: 58 };   // cheqPose pools (#12886)
    const allowed = () => enabled(G) && (!eligible || eligible()) && podiumAllowed();
    function highlightsPresentation(playing) {
      if (typeof document === "undefined") return;
      const results = document.getElementById("results"), button = document.getElementById("res-highlights");
      if (results) {
        if (playing) results.dataset.resultsPlayback = "playing";
        else delete results.dataset.resultsPlayback;
      }
      if (button) button.textContent = playing ? "BACK TO RESULTS" : "HIGHLIGHTS";
    }
    function endHighlights() {
      if (phase === "highlights" && replayApi) replayApi.endScrub();
      highlightsPresentation(false);
    }

    function attachReplay(api) { replayApi = api || null; }

    function live() {
      return phase === "chequered" || phase === "orbit" || phase === "highlights" || phase === "podium";
    }
    function reduceMotion() {
      try {
        if (typeof TitleFx !== "undefined" && TitleFx.mode) return TitleFx.mode() === "reduce";
      } catch (_) { /* title bundle absent in unit boots */ }
      try {
        return globalThis.matchMedia && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;
      } catch (_) { return false; }
    }
    function podiumAllowed() {
      return !(G.netPlay && G.netPlay.active && G.netPlay.active());
    }
    function status() {
      return { phase, age, live: live(), clips: reel.length, clip: reelIdx };
    }
    function reset() {
      endHighlights();
      phase = "idle"; age = 0; orbitYaw = 0; frameAcc = 0;
      reel = []; reelIdx = 0; clipAge = 0;
      if (G.dbgCam && G.dbgCam._resultsCam) G.dbgCam = null;
      if (typeof document !== "undefined") {
        const b = document.getElementById("res-highlights");
        if (b) b.hidden = true;
      }
    }
    function publish(pose) {
      if (!pose || !pose.eye) return;
      // Pooled (#7678): publish runs every live frame; G.dbgCam identity is only compared.
      const c = _cam;
      for (let i = 0; i < 3; i++) { c.eye[i] = pose.eye[i]; c.target[i] = pose.target[i]; }
      c.far = G.gfx?.isMobile ? 1100 : 900;   // Director's TV lens
      c.fov = pose.fov || 55; c.roll = 0; c.onboard = undefined; c.cine = undefined; c.dof = null;   // FreeCam decorate() may write these
      G.dbgCam = c;
    }
    function subject() {
      const cars = G.cars || [];
      let best = G.player;
      for (const c of cars) {
        if (!c || c.retired) continue;
        if (!best || (c.finPos > 0 && (!best.finPos || c.finPos < best.finPos))) best = c;
      }
      return best || cars[0] || null;
    }
    function cheqPose(p = subject()) {
      if (!p || !G.camVantage) return null;
      const pose = G.camPoseOf ? G.camPoseOf(p) : null;
      const extra = _cx, q = _cq, pp = pose && pose.carPos ? pose : null;
      extra.carPos = pp ? pp.carPos : p.px != null ? (q[0] = p.px, q[1] = p.pz, q) : null;
      extra.carHead = pp ? pp.carHead : p.head;
      const s = pose ? pose.s : (p.s || 0), x = pose ? pose.x : (p.x || 0);
      // Match the side rig's smooth bank lift, including replayed highlight poses.
      const bank = G.track && typeof Tracks !== "undefined" && Tracks.banking ? Tracks.banking(G.track, s, x, bankScratch, true) : null;
      extra.bankDy = bank ? bank.dy : 0;
      const v = G.camVantage("side", s, x, p.speed || 0, 0, extra);
      if (!v || !v.eye) return null;
      const t = _ct, o = _cp;
      o.eye = v.eye; o.target = v.tgt || v.target || (t[0] = p.px, t[1] = p.py || 1, t[2] = p.pz, t); o.fov = v.fov || 58;
      return o;
    }
    function doOrbit(p = subject()) {
      if (!p) return null;
      const pose = G.camPoseOf ? G.camPoseOf(p) : null;
      let y = p.py || 0;
      if (G.track && typeof Tracks !== "undefined") {
        const s = pose ? pose.s : p.s, x = pose ? pose.x : p.x;
        Tracks.sample(G.track, s, anchor);
        const bank = Tracks.banking ? Tracks.banking(G.track, s, x) : null;
        y = anchor.p[1] + (bank ? bank.dy : 0);
      }
      const pos = pose && pose.carPos;
      return orbitPose(pos ? pos[0] : (p.px || 0), y, pos ? pos[1] : (p.pz || 0), orbitYaw, _cam);   // publish() self-copies
    }
    function onFlag() {
      reset();
      if (!allowed()) return false;
      phase = "chequered"; age = 0;
      const pose = cheqPose();
      publish(pose);
      ensureHighlightsButton();
      return true;
    }
    function startOrbit() {
      if (!live() || !allowed()) return false;
      endHighlights();
      phase = "orbit"; age = 0; orbitYaw = 0;
      const pose = doOrbit();
      publish(pose);
      return true;
    }
    /** Podium beat camera: works on phones (ResultsCam's finish cut stays desktop-only). */
    function startPodium() {
      if (!podiumAllowed()) return false;
      endHighlights();
      phase = "podium"; age = 0; orbitYaw = 0; frameAcc = 0;
      const pose = doOrbit();
      publish(pose);
      return !!pose;
    }
    function startHighlights() {
      if (!live() || !allowed() || phase === "highlights") return false;
      const buf = replayApi;
      if (!buf || !buf.window) return false;
      const w = buf.window();
      const tags = (buf.tags && buf.tags()) || [];
      reel = highlightsReel(tags, w.t0, w.t1, HIGHLIGHT_MAX_S);
      if (!reel.length && w.frames > 2 && w.t1 > w.t0) {
        const dur = Math.min(HIGHLIGHT_CLIP_S, w.t1 - w.t0);
        reel = [{ kind: "window", t0: w.t1 - dur, t1: w.t1, car: -1 }];   // no tagged car: film the winner
      }
      if (!reel.length || !buf.beginScrub(false)) return false;
      phase = "highlights"; reelIdx = 0; clipAge = 0; age = 0;
      highlightsPresentation(true);
      applyHighlightFrame();
      return true;
    }
    function applyHighlightFrame() {
      const buf = replayApi;
      const clip = reel[reelIdx];
      if (!buf || !clip) return;
      const t = clip.t0 + Math.min(clip.t1 - clip.t0, clipAge);
      buf.apply(t);
      // A retirement remains the subject of its clip; winner selection is
      // only for the flag/orbit and tags whose car is no longer available.
      const p = (G.cars || [])[clip.car] || subject();
      const pose = cheqPose(p) || doOrbit(p);
      publish(pose);
    }
    function tick(dt) {
      if (!live()) return false;
      if (phase === "podium") {
        if (!podiumAllowed()) { reset(); return false; }
      } else if (!allowed()) { reset(); return false; }
      frameAcc += dt;
      // Highlights re-pose every rendered frame: a 30 Hz pose under a 60/120 Hz render stepped the cars (#5030).
      if (phase !== "highlights" && frameAcc < FRAME_DT) return true;   // still live, but skip work
      const step = frameAcc; frameAcc = 0;
      age += step;
      if (phase === "chequered") {
        const pose = cheqPose();
        publish(pose);
        if (age >= CHEQ_S) startOrbit();
        return true;
      }
      if (phase === "orbit" || phase === "podium") {
        if (!(phase === "podium" && reduceMotion())) {
          orbitYaw += (Math.PI * 2 / ORBIT_PERIOD_S) * step;
        }
        const pose = doOrbit();
        publish(pose);
        return true;
      }
      if (phase === "highlights") {
        clipAge += step;
        const clip = reel[reelIdx];
        if (!clip || clipAge >= (clip.t1 - clip.t0)) {
          reelIdx++; clipAge = 0;
          if (reelIdx >= reel.length) return startOrbit();
        }
        applyHighlightFrame();
        return true;
      }
      return false;
    }
    /** True when ReplayBuf has a scrubbable window startHighlights can acquire. */
    function footageReady() {
      const buf = replayApi;
      if (!buf || !buf.window) return false;
      const w = buf.window();
      return !!(w && w.frames > 2 && w.t1 > w.t0);
    }
    function ensureHighlightsButton() {
      if (typeof document === "undefined") return;
      const show = live() && allowed() && footageReady();
      const existing = document.getElementById("res-highlights");
      if (existing) {
        existing.hidden = !show;
        existing.disabled = !show;
        existing.title = show ? "" : "No recorded footage for highlights";
        highlightsPresentation(phase === "highlights");
        return;
      }
      const menu = document.getElementById("res-menu");
      if (!menu || !menu.parentNode) return;
      const b = document.createElement("button");
      b.id = "res-highlights";
      b.hidden = !show;
      b.disabled = !show;
      b.title = show ? "" : "No recorded footage for highlights";
      b.type = "button";
      b.textContent = "HIGHLIGHTS";
      b.onclick = () => { if (phase === "highlights") startOrbit(); else startHighlights(); };
      menu.parentNode.insertBefore(b, menu);
    }

    return {
      onFlag, startOrbit, startPodium, startHighlights, tick, live, status, reset,
      ensureHighlightsButton, attachReplay, enabled: () => enabled(G),
    };
  }

  // ORBIT_RADIUS / ORBIT_HEIGHT / HIGHLIGHT_* / FRAME_DT / enabled
  // stay module-local — no external readers (tests pin
  // create / orbitPose / highlightsReel / CHEQ_S / ORBIT_PERIOD_S).
  return {
    create, CHEQ_S, ORBIT_PERIOD_S, orbitPose, highlightsReel,
  };
})();
Object.freeze(ResultsCam);
