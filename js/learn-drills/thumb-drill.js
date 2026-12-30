/* Apex 26 — THUMB DRILL, LEARN's on-track sequel to the Vegas Thumb Trainer (#6927). You drive a Las Vegas Time Trial
   on the real car, with your own touch dock and profile; each corner shows the trainer's script cues on a card and is
   scored live, brake, arrow and gas timing, by the trainer's own score() (ThumbTrainer.script/score: one copy of the
   SHAPES and the maths). The arrow is whatever presses it: the on-screen buttons, any bound steer key, a pad or an XR
   stick. Tilt and drag are no press, so a corner steered that way leaves its arrow out (#15378). A lap card sums the
   17 corners. R and RETRY LAP go to the drill's own start, pinned in the coach apart from the player's saved point (#14627); RESTORE STARTING POINT and REWIND are the coach's (pause menu). The
   drill sees the clock jump back and drops what the jump undid.
   THE ARC NEVER REACHES THE DRIVER: this file reads the player's inputs (Input), the car's arc position and speed, and
   the circuit's turn list. It reads no curvature or racing line and writes nothing to a car
   (tests/unit/thumb-drill.test.mjs forbids both). LAZY_LEARN; started from LEARN or the trainer's TRY IT ON TRACK.
   No game.js branch: it stages the session through G like the aero drill, and restores it when the state returns to
   the menu, which it watches from its own frame loop. */
const ThumbDrill = (function () {
  "use strict";

  const BUF_S = 5;            // seconds of samples kept: longer than the longest script (3 s) plus its lead
  const MIN_SAMPLES = 8;      // a window with fewer rows (a pause, a rewind) is not scored
  const JUMP_M = 200;         // more arc than any car covers between two frames: a teleport, not driving

  /** The Vegas apexes in arc metres, in CORNERS order (def.turns are racing-lap fractions). */
  function apexes(def, total, corners) {
    return corners.map((c, i) => ({ name: c.name, s: (def.turns[i] || 0) * total }));
  }
  const fwd = (a, b, total) => ((b - a) % total + total) % total;   // forward metres from a to b

  /** Pure: the scorer. TT is ThumbTrainer (script/score). step(sample) takes one frame,
   *  {t (race clock s), s (arc m), a (signed arrow -1..1), b (brake 0..1), g (gas 0..1), free (steered by tilt or drag)},
   *  and returns {scored: [{name, all, arrow, brake, gas, tips}], lap: null | {corners, all, whole, partial}, crossed, jumped}.
   *  A corner with a `free` frame scores without its arrow (arrow: null); `partial`: the lap holds one. `crossed`: this frame crossed
   *  the line. `whole`: the lap started at the line or holds every corner; a run-up or a rewound lap does not. */
  function createScorer(TT, marks, total) {
    let buf = [], pending = [], prev = null, results = new Map(), closing = null, whole = false;
    function reset() { buf = []; pending = []; prev = null; results = new Map(); closing = null; whole = false; }
    function windowFor(p) {
      const C = TT.script(p.name);
      return buf.map(r => ({ t: r.t - p.tApex + C.apex, s: r.a, b: r.b, g: r.g, free: r.free })).filter(r => r.t >= 0 && r.t <= C.dur);
    }
    function lapOf({ results: map, whole: started }) {
      const corners = marks.filter(m => map.has(m.name)).map(m => ({ name: m.name, ...map.get(m.name) }));
      return corners.length ? { corners, all: corners.reduce((a, c) => a + c.all, 0) / corners.length, whole: started || corners.length === marks.length, partial: corners.some(c => c.arrow == null) } : null;
    }
    function step(x) {
      const out = { scored: [], lap: null, crossed: false, jumped: false };
      if (prev && x.t <= prev.t) {
        if (x.t === prev.t) return out;    // paused: the clock stood still
        // RETRY / REWIND: the world went back. Drop the windows it undid and the corners after the car's new place.
        out.jumped = true;
        if (x.s > prev.s) whole = false;   // back over the line: the corners of the lap it re-enters are gone
        buf = []; pending = []; closing = null;
        for (const m of marks) if (results.has(m.name) && m.s > x.s) results.delete(m.name);
        prev = x; buf.push(x);
        return out;
      }
      if (prev) {
        const d = fwd(prev.s, x.s, total);
        if (d > total - JUMP_M) { if (x.s > prev.s) whole = false; prev = x; buf.push(x); return out; }   // rolled back a little (a spin, a reverse): no crossings
        if (d > JUMP_M) {   // a teleport forward (a debug jump, a reset to the road): no corner was driven through
          out.jumped = true;
          buf = []; pending = []; closing = null;
          prev = x; buf.push(x);
          return out;
        }
        for (const m of marks) {
          const to = fwd(prev.s, m.s, total);
          if (to > 0 && to <= d) pending.push({ name: m.name, tApex: prev.t + (x.t - prev.t) * to / Math.max(1e-6, d), lap: !!closing });
        }
        if (x.s < prev.s) {   // the line: a corner still open (T17's window runs past it) joins the lap it began in
          out.crossed = true;
          if (closing) { out.lap = lapOf(closing); }
          closing = { results, whole, open: new Set(pending.filter(p => !p.lap).map(p => p.name)) };
          for (const p of pending) p.lap = true;
          results = new Map(); whole = true;
        }
      }
      buf.push(x);
      while (buf.length && buf[0].t < x.t - BUF_S) buf.shift();
      pending = pending.filter(p => {
        const C = TT.script(p.name);
        if (x.t < p.tApex + (C.dur - C.apex)) return true;
        const rec = windowFor(p);
        const into = closing && closing.open.has(p.name) ? closing : null;
        if (rec.length >= MIN_SAMPLES) {
          const r = TT.score(p.name, rec, { arrow: !rec.some(x => x.free) });
          (into ? into.results : results).set(p.name, r);
          out.scored.push({ name: p.name, ...r });
        }
        if (into) into.open.delete(p.name);
        return false;
      });
      if (closing && !closing.open.size) { out.lap = lapOf(closing) || out.lap; closing = null; }
      prev = x;
      return out;
    }
    // live(): the scorer's own pending list, for cueAt's per-frame read (no copy, #12619); callers never mutate it.
    return { step, reset, results: () => new Map(results), pending: () => pending.slice(), live: () => pending };
  }

  /** Pure: the cue for where the car is. Ahead of an apex the script time is apex − (metres to go / speed); after it,
   *  apex + the time since. Display only. */
  function cueAt(TT, marks, total, s, speed, t, recent) {
    const v = Math.max(5, speed);
    let after = null, ahead = null;
    for (const p of recent) {
      const C = TT.script(p.name), u = C.apex + (t - p.tApex);
      if (u <= C.dur && (!after || u < after.u)) after = { name: p.name, C, u };
    }
    for (const m of marks) {
      const C = TT.script(m.name), toGo = fwd(s, m.s, total) / v;
      if (toGo > 0 && toGo <= C.apex + 0.6 && (!ahead || toGo < ahead.toGo)) ahead = { name: m.name, C, toGo, u: Math.max(0, C.apex - toGo) };
    }
    // A corner past its apex keeps the cue until its exit; then the next one's script takes over (T14 into T15).
    const pick = after && (after.u <= after.C.tOut || !ahead) ? after : ahead;
    if (pick) return { name: pick.name, text: lineAt(pick.C, pick.u), u: pick.u };
    let next = marks[0], nd = fwd(s, next.s, total);   // the nearest mark ahead: one fwd() per mark (#12619)
    for (const m of marks) { const d = fwd(s, m.s, total); if (d < nd) { next = m; nd = d; } }
    const C = TT.script(next.name);
    return { name: next.name, text: "Next: " + C.name + " " + (C.dir < 0 ? "◀" : "▶") + " " + C.label, u: null };
  }
  function lineAt(C, u) {
    let text = C.cues[0][1];
    for (const [at, cue] of C.cues) if (u >= at - 0.15) text = cue;
    return text;
  }

  const pct = v => Math.round(v * 100) + "%";
  const STICK_MIN = 0.05;     // a stick past this is steering: Input's own "engaged" threshold for a phone stick

  let live = null;

  /** Stage a Las Vegas Time Trial and drive it with the cues. onFail runs when it cannot start (it reopens LEARN). */
  function launch(G, { onFail } = {}) {
    if (live) return false;   // already driving: onFail would reopen LEARN over it
    if (typeof DrillRegistry !== "undefined" && DrillRegistry.registryHostBusy) {
      if (DrillRegistry.registryHostBusy(G)) return false;
    } else if (G.drills?.()?.active()) return false;
    if (G.state !== "menu" || G.netPlay?.active?.() || typeof ThumbTrainer === "undefined") { onFail?.(); return false; }
    const vegas = Tracks.LIST.findIndex(d => d.id === "vegas");
    if (vegas < 0) { onFail?.(); return false; }
    const previous = { flow: G.flow, session: G.session, track: G.trackIdx, goal: G.coach.practiceGoal() };
    const quitFlow = { flow: G.flow, session: G.session };
    if (typeof UiExperience !== "undefined" && UiExperience.leavePracticePick) UiExperience.leavePracticePick();
    GameModes.enter(G, "tt");
    G.trackIdx = vegas;
    if (typeof DrillRegistry !== "undefined") DrillRegistry.hold(true, () => !!live);
    const handle = live = run(G, onFail, () => {
      GameModes.restore(G, previous);   // through the setter, as the aero drill restores it
      G.trackIdx = previous.track;
      G.coach.setPracticeGoal(previous.goal);
      if (typeof MenuQuitTail !== "undefined") MenuQuitTail.keepFlow(quitFlow.flow, quitFlow.session);
    });
    Log.info("ui", "ThumbDrill launch vegas");
    // startRace is async: a rejection (circuit load, entry refused) never reaches a try/catch, so hook the promise.
    const failed = (e) => { Log.warn("ui", "ThumbDrill could not start: " + (e && e.message || e)); handle.fail(); };
    const settled = () => { handle.starting(false); };
    try {
      handle.starting(true);
      const p = G.startRace();
      if (p && typeof p.then === "function") {
        p.then(() => {
          settled();
          if (handle.left()) { if (typeof G.quitToMenu === "function") G.quitToMenu(); return; }
        }, (e) => { settled(); failed(e); });
      } else settled();
    } catch (e) {
      settled();
      failed(e);
      return false;
    }
    return true;
  }

  function run(G, onFail, restore) {
    const TT = ThumbTrainer;
    // Bests ride the trainer's own store (ThumbTrainer.readBest/writeBest), in their own `track` field: the on-track
    // numbers never overwrite the off-track ones.
    const best = Object.assign({}, TT.readBest().track);
    const keys = { left: false, right: false };
    let scorer = null, marks = null, total = 0, raf = 0, left = false, raced = false, marked = false, armedLap = false;
    let start = null;   // the coach's pin on the drill's start {saved}: saved = the player has saved a point of their own since
    let driven = null, heldT = null;   // the car this race belongs to; the old race's stopped clock while a RESTART stages
    let flash = null, cardUntil = 0, cueText = "", subText = "";
    const session = [];   // this launch's lap scores, oldest first; all with the arrow, or all without it
    let partialRun = false;
    let loadSeen = performance.now(), starting = false;
    const root = document.createElement("div");
    root.id = "thumb-drill";
    root.hidden = true;
    const cue = document.createElement("strong");
    cue.setAttribute("role", "status");
    const sub = document.createElement("span");
    root.append(cue, sub);
    const card = document.createElement("div");
    card.id = "thumb-drill-lap";
    card.hidden = true;
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "Thumb drill lap summary");
    const head = document.createElement("strong");
    const grid = document.createElement("div");
    grid.id = "td-corners";
    const bar = document.createElement("div");
    bar.id = "td-actions";
    const retry = document.createElement("button");
    retry.type = "button"; retry.id = "td-retry"; retry.textContent = "RETRY LAP";
    const onward = document.createElement("button");
    onward.type = "button"; onward.id = "td-drive"; onward.textContent = "DRIVE ON";
    bar.append(retry, onward);
    card.append(head, grid, bar);
    document.body.append(root, card);
    retry.onclick = () => { card.hidden = true; G.coach.retry({ drill: true }); };
    onward.onclick = () => { card.hidden = true; };

    // The arrows (← →) for an Input with no debugState(); the shipped one reports every bound key itself (steering()).
    function onKey(e) {
      if (e.key === "ArrowLeft") keys.left = e.type === "keydown";
      if (e.key === "ArrowRight") keys.right = e.type === "keydown";
    }
    // A keyup lost to a blur or a hidden tab (alt-tab, a system sheet) must not leave an arrow held (#7414, #7346).
    function clearKeys() { keys.left = keys.right = false; }
    function onVis() { if (document.hidden) clearKeys(); }
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", clearKeys);
    document.addEventListener("visibilitychange", onVis);

    let lone = 0;   // the arrow last held on its own: with both down the newer press steers, as in Input
    function pressed(l, r) {
      if (l && r) return lone > 0 ? -l : r;
      if (l || r) lone = l ? -1 : 1;
      return r - l;
    }
    /** "TILT" / "DRAG" when the hands steer without pressing anything, else "": Input.steer()'s own fall-through. */
    function freeHands(d) {
      if (d.steerMode === "buttons") return "";
      const touch = Input.touchDrivingControls();
      if (Input.tiltActive() && (touch || !Input.touchControlsNeeded())) return "TILT";
      return touch || d.touchActive ? "DRAG" : "";   // tilt with no sensor falls back to drag
    }
    /** The steering the game applies, in Input.steer()'s order, as {a: signed arrow, free}. It reads debugState(), never
     *  steer(), which would advance the release ramps. A key and a button count while held, not through the ramp
     *  (a d-pad's comes ramped: debugState() has no raw one). */
    function steering() {
      const d = Input.debugState ? Input.debugState() : null, key = d ? d.key : keys;
      if (key.left || key.right) return { a: pressed(key.left ? 1 : 0, key.right ? 1 : 0), free: "" };
      if (d) {
        for (const v of [d.remote.steers ? d.remote.stick : 0, d.pad.connected ? d.pad.steer : 0]) {
          if (Math.abs(v) > STICK_MIN) return { a: v, free: "" };
        }
        if (d.remote.steers && d.remote.stick == null) return { a: 0, free: "TILT" };   // a paired phone's roll; level, it yields to a pad
        const free = freeHands(d);
        if (free) return { a: 0, free };
      }
      const lv = Input.touchLevels ? Input.touchLevels() : { left: 0, right: 0 };
      return { a: pressed(lv.left, lv.right), free: "" };
    }
    function sample(c) {
      const { a, free } = steering();
      return { t: G.raceT, s: c.s, a, free, b: Input.brakeLevel(), g: Input.throttleLevel() };
    }
    /** Corner bests count from any lap; the lap best only from a whole one (#14486 R3). A score without its arrow is
     *  another measure: it saves no best (#15378). */
    function saveBests(lap) {
      for (const c of lap.corners) if (c.arrow != null) best[c.name] = Math.max(best[c.name] || 0, c.all);
      if (lap.whole && !lap.partial) best.lap = Math.max(best.lap || 0, lap.all);
      TT.writeBest(Object.assign(TT.readBest(), { track: best }));
    }
    function showLap(lap, prevBest) {
      // The session: every scored lap of this launch, so a lap reads against the average of the laps before it.
      if (lap.partial !== partialRun) { partialRun = lap.partial; session.length = 0; }   // another measure: no shared average
      session.push(lap.all);
      const n = session.length, avg = session.reduce((a, v) => a + v, 0) / n;
      head.textContent = `LAP THUMBS ${pct(lap.all)} · ${lap.corners.length}/${marks.length} corners · ${lap.partial ? "arrow not scored" : "best " + pct(best.lap)}`
        + (!lap.partial && lap.all > prevBest && prevBest ? " · NEW BEST" : "") + (n > 1 ? ` · lap ${n}, avg ${pct(avg)}` : "");
      grid.replaceChildren(...lap.corners.map(c => {
        const cell = document.createElement("span");
        cell.textContent = c.name + " " + pct(c.all);
        cell.dataset.grade = c.all >= 0.85 ? "good" : c.all >= 0.65 ? "ok" : "low";
        return cell;
      }));
      card.hidden = false;
      Log.info("ui", "ThumbDrill lap " + pct(lap.all));
    }
    /** Checkpoint here and pin it as the drill's start: a SAVE STARTING POINT later moves the player's point, not the pin. */
    function markStart() {
      if (!G.coach.mark()) return false;
      start = G.coach.mark({ drill: true, recover: true }) || null;
      return true;
    }
    /** RESTART built a new race: nothing scored or armed in the old one carries over (#14486 R4, R5). */
    function newRace() {
      scorer?.reset();
      marked = armedLap = false;
      start = null;
      flash = null; card.hidden = true;
      heldT = G.raceT;
    }
    function tick() {
      raf = requestAnimationFrame(tick);
      if (G.state === "menu") {
        // startRace is async: while its promise is in flight, #loading can drop before the state leaves "menu". The
        // 5 s start timeout keys off that promise (starting), not when #loading last hid (#12624).
        if (raced) stop();
        else if (!starting) {
          const loading = document.getElementById("loading");
          if (loading && !loading.hidden) loadSeen = performance.now();
          else if (performance.now() - loadSeen > 5000) fail();
        }
        return;
      }
      raced = true;
      const c = G.player;
      if (c && c !== driven) { if (driven) newRace(); driven = c; }   // each start makes its own cars
      if (G.state !== "race" || G.raceT !== heldT) heldT = null;
      // The state stays "race" while a RESTART stages, so a checkpoint set before its clock runs would hold a half-built grid.
      if (!c || !G.track || G.state !== "race" || heldT !== null) { root.hidden = true; return; }
      if (!scorer) {
        total = G.track.total;
        marks = apexes(G.track.def, total, TT.CORNERS);
        scorer = createScorer(TT, marks, total);
      }
      if (!marked && G.coach.canPractice && G.coach.canPractice()) {
        G.coach.setPracticeGoal("lap");
        marked = markStart();
      }
      const x = sample(c), r = scorer.step(x);
      if (r.jumped) { flash = null; card.hidden = true; }
      if (!card.hidden && x.t > cardUntil) card.hidden = true;
      for (const s of r.scored) flash = { s, until: x.t + 1.6 };
      // RETRY LAP returns to the start of a lap: move the checkpoint from the run-up to the first line crossed, once.
      // Not over a point the player saved on the run-up, which mark() would replace: the drill's start then stays on the run-up (#14627).
      if (r.crossed && !armedLap && !start?.saved && markStart()) armedLap = true;
      if (r.lap) {
        const prevBest = best.lap || 0;
        saveBests(r.lap);
        if (r.lap.whole) {   // the run-up over T17 is not a lap: no card, the cue carries on into T1
          showLap(r.lap, prevBest);
          cardUntil = x.t + 8;   // it steps aside for the next lap on its own
        }
      }
      root.hidden = !card.hidden;   // the lap card takes the cue card's place while it is up
      if (flash && x.t <= flash.until) {
        const s = flash.s;
        show(`${s.name} ${pct(s.all)} · arrow ${s.arrow == null ? "not scored" : pct(s.arrow)} · brake ${pct(s.brake)} · gas ${pct(s.gas)}`, s.tips[0] || "");
      } else {
        const q = cueAt(TT, marks, total, x.s, c.speed || 0, x.t, scorer.live());   // a corner past its apex keeps the cue
        const C = TT.script(q.name);
        show(q.text, q.u == null ? (x.free ? x.free + " steering: the arrow is not scored, only brake and gas." : "") : C.name + " " + (C.dir < 0 ? "◀ LEFT" : "▶ RIGHT") + " · " + C.label + (best[C.name] ? " · best " + pct(best[C.name]) : ""));
      }
    }
    /** The cue card's two lines, written only when they change: an unchanged frame touches no DOM (#12619). */
    function show(a, b) {
      if (a !== cueText) cue.textContent = cueText = a;
      if (b !== subText) sub.textContent = subText = b;
    }
    /** The start never became a race: restore, then reopen LEARN (once; a stop() that already ran owns the exit). */
    function fail() {
      if (left || raced) return;   // a rejection that lands after the race began is the game's own quit, not a failed start
      stop();
      onFail?.();
    }
    function setStarting(on) { starting = !!on; }
    function wasLeft() { return left; }
    function stop() {
      if (left) return;
      left = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", clearKeys);
      document.removeEventListener("visibilitychange", onVis);
      root.remove(); card.remove();
      live = null;
      if (typeof DrillRegistry !== "undefined") DrillRegistry.hold(false);
      restore();
      Log.info("ui", "ThumbDrill closed");
    }
    raf = requestAnimationFrame(tick);
    return { stop, fail, starting: setStarting, left: wasLeft, state: () => ({ cue: cue.textContent, sub: sub.textContent, lap: !card.hidden, laps: session.slice(), marked, arrow: Math.sign(steering().a), scored: scorer ? scorer.results().size : 0 }) };
  }

  const isLive = () => !!live;
  return Object.freeze({ launch, stop: () => live?.stop(), state: () => live?.state() || null, isLive, apexes, createScorer, cueAt });
})();
Object.freeze(ThumbDrill);
