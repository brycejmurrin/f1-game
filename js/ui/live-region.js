/* Apex 26 — LiveRegion: the ONE writer of #announce-live, the always-present
   polite region screen readers hear the race through. Four voices used to
   write it on their own handles — the radio card (js/race/announce-banner.js),
   the flag (js/ui/hud.js sayFlag), the spoken HUD (js/ui/hud-readouts.js
   speaker) and the SESSION ONLY warning (js/ui/select-screen.js) — each as
   "clear, then write 60 ms later". Two in one tick landed ~1 ms apart, so the
   first line was replaced before any reader saw it: a safety car and a radio
   call fired together spoke only one.
   Now: one timer, one short queue by priority. A line is written with the
   same clear-then-write BEAT (a repeated line is still a change); a written
   line then HOLDs the region for HOLD_MS before a queued one replaces it; a
   more urgent line jumps a less urgent one that has not been written yet, or
   cuts its hold short. Stale HUD lines (a position from five seconds ago) are
   dropped rather than read late. No DOM of its own, no state of the game. */
const LiveRegion = (function () {
  "use strict";

  // flag > penalty > save warning > radio > spotter > spoken HUD. Unknown kinds are radio.
  const PRIO = Object.freeze({ flag: 6, penalty: 5, save: 4, radio: 3, spotter: 2, hud: 1 });
  const BEAT_MS = 60;     // clear, then write: the beat every writer already used
  const HOLD_MS = 1200;   // how long a written line owns the region before the next
  const MAX_Q = 4;        // a burst past this drops its least urgent, oldest lines
  const STALE_MS = { spotter: 4000, hud: 4000, radio: 10000 };   // queued longer than this: not worth reading late

  let el = null, phase = "idle", current = null, timer = 0, seq = 0;
  const queue = [];
  const now = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());

  /* The dialog the reader is in. :modal lists DOM order, not opening order:
     #pausemenu precedes #standings/#results/#datahub in index.html, so with
     PAUSE over one of them the last :modal was the covered, inert one
     (#7497 row 1). UiLayers ranks modals by opening; then the deepest :modal
     inside it wins, so a nested popup (Data Hub telemetry) still gets the line. */
  function topModal(open) {
    // None or one leaves nothing to rank, and ranking reads computed styles: a restyle per spoken line (#16647 m1).
    if (!open[1]) return open[0];
    let top;
    try { top = UiLayers.top(); } catch { /* no layers.js */ }
    if (!open.includes(top)) top = open.at(-1);
    // A descendant follows its ancestor in DOM order, so index 0 never is one; top itself returns top.
    for (let i = open.length - 1; i >= 1; i--) if (top.contains(open[i])) return open[i];
    return top;
  }
  // An open modal makes #announce-live inert: speak through a polite twin inside the topmost one (UI hunt 3).
  // A fullscreen <html> matches :modal too but makes nothing inert: it is not a dialog (#15497).
  function modalRegion() {
    let top;
    try { top = topModal([...document.querySelectorAll(":modal")].filter((n) => n !== document.documentElement)); } catch { return null; }
    if (!top) return null;
    let r = top.querySelector(":scope > [data-announce-modal]");
    if (!r) {
      r = document.createElement("div");
      r.setAttribute("data-announce-modal", "");
      r.setAttribute("role", "status"); r.setAttribute("aria-live", "polite"); r.setAttribute("aria-atomic", "true");
      top.appendChild(r);
    }
    return r;
  }
  function region() {
    if (typeof document === "undefined") return null;
    const inModal = document.querySelectorAll && modalRegion();
    if (inModal) return inModal;
    if (!el && document.getElementById) el = document.getElementById("announce-live");
    return el;
  }
  // radioKind("penalty-hit") -> "penalty"; the radio card's other kinds are radio.
  function kindOf(k) { return PRIO[k] ? k : /^penalty/.test(String(k || "")) ? "penalty" : "radio"; }

  function enqueue(item) {
    // A newer FLAG, SPOTTER or HUD line supersedes a queued one of its kind (it is state,
    // not news); the same text twice is one line. NEWER, by seq: a line pushed
    // BACK by a preempting flag is the older reading, and it used to delete the
    // newer one queued behind it — the reader then heard the stale position.
    const superseding = item.kind === "flag" || item.kind === "spotter" || item.kind === "hud";
    if (superseding && queue.some((q) => q.kind === item.kind && q.seq > item.seq)) return;
    for (let i = queue.length - 1; i >= 0; i--) {
      const q = queue[i];
      if (q.text === item.text || (superseding && q.kind === item.kind)) queue.splice(i, 1);
    }
    queue.push(item);
    queue.sort((a, b) => b.p - a.p || a.seq - b.seq);
    // The queue is urgent-first, oldest-first within a priority, so the lowest priority's FIRST entry is the oldest to drop.
    while (queue.length > MAX_Q) queue.splice(queue.findIndex((q) => q.p === queue[queue.length - 1].p), 1);
  }
  function write(item) {
    const r = region();
    current = item;
    if (!r) { phase = "idle"; current = null; return; }
    r.textContent = "";
    phase = "beat";
    timer = setTimeout(() => {
      // A suspended tab can outlive the line's shelf life during the beat.
      if (now() > item.expiresAt) return pump();
      // The node captured at say() is wrong once a dialog opens or closes in
      // this beat: showModal() makes #announce-live inert, and a closed dialog
      // takes its twin with it. Speak on the region the reader is watching,
      // with a fresh clear-then-write so the change is announced.
      const live = region();
      if (live !== r) { r.textContent = ""; write(item); return; }
      r.textContent = item.text;
      phase = "hold";
      timer = setTimeout(pump, HOLD_MS);
    }, BEAT_MS);
  }
  function pump() {
    timer = 0; phase = "idle"; current = null;
    const t = now();
    while (queue.length) {
      const next = queue.shift();
      if (t > next.expiresAt) continue;
      write(next);
      return;
    }
  }

  /** Speak `text` on the polite region. `kind`: flag | penalty | save | radio | spotter | hud
   *  (a radio-card kind such as "penalty-hit" maps onto these). Returns true when
   *  the line starts now, false when it waits its turn. */
  function say(text, kind) {
    if (text == null || text === "") return false;
    const k = kindOf(kind);
    const item = { text: String(text), kind: k, p: PRIO[k], seq: seq++, expiresAt: now() + (STALE_MS[k] || Infinity) };
    if (phase === "idle") { write(item); return true; }
    if (current && item.p > current.p) {
      clearTimeout(timer);
      // Not yet on screen: it waits behind the urgent line. Already written:
      // the reader has had it; the hold just ends early.
      if (phase === "beat") enqueue(current);
      write(item);
      return true;
    }
    enqueue(item);
    return false;
  }

  /** A new session: nothing queued from the last one is read into this one.
   *  Clear every polite region. resetRace() runs while a dialog can still be
   *  :modal (RESTART leaves #pausemenu up until clearMenuScreens), and
   *  region() would blank only that dialog's twin — browse mode then kept the
   *  last race call in #announce-live, and a closed dialog kept its own. */
  function reset() {
    clearTimeout(timer);
    timer = 0; phase = "idle"; current = null; queue.length = 0;
    if (typeof document === "undefined") return;
    const live = document.getElementById && document.getElementById("announce-live");
    if (live) { live.textContent = ""; el = live; }
    if (!document.querySelectorAll) return;
    let twins = [];
    try { twins = document.querySelectorAll("[data-announce-modal]"); } catch (_) { twins = []; }
    // Every twin, open dialog or closed: [data-announce-modal] already finds each :modal's own.
    for (const n of twins) n.textContent = "";
  }

  /** Test / debug view of the announcer (never a source of game state). */
  function state() {
    return { phase, current: current ? current.text : null, queued: queue.map((q) => q.kind + ":" + q.text) };
  }

  return { say, reset, state };
})();
Object.freeze(LiveRegion);
