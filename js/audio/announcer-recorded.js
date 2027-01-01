"use strict";
/* A recorded read owns its pending load as well as its playing clips. Unknown
 * event copy stays on the card; never change speakers halfway through it. */
var RecordedAnnouncer = (() => {
  function create(G, duck = (_on) => {}) {
    let generation = 0, live = false, timer = null, deadline = null;
    const pack = () => G.radio && G.radio.pack;
    function planLine(p, id, text) {
      let spoken = text, plan = p.plan(id, spoken);
      if (!plan) {
        // Unbounded lap counts and duel names stay on the card. A recorded
        // generic session cue still gives the introduction its finish.
        spoken = text.replace(/^the sprint\.\s+\d+ laps,\s*/i, "the sprint, ")
          .replace(/^a duel with [^.]+\.\s*(?=just the two of you)/i, "a duel. ")
          .replace(/^\d+ laps\.\s*(?=let's go racing)/i, "")
          // The packs record the length alone; the corner count stays on the card.
          .replace(/^(\d+\.\d{3} kilometres), \d+ corners\.$/i, "$1.");
        if (spoken !== text) plan = p.plan(id, spoken);
      }
      return { text: spoken, original: text, plan };
    }
    // The loading card's caption ends with the read, however it ends (#10912 G189).
    const cap = () => (typeof Captions !== "undefined" ? Captions : {});
    const captionDone = () => { if (cap().announcerDone) cap().announcerDone(); };
    // duck(on) is Announcer's hold: from the first clip to the end of the read, never while the pack loads (#14757).
    function stop() {
      if (live) captionDone();
      generation++; live = false; duck(false);
      clearTimeout(timer); clearTimeout(deadline); timer = deadline = null;
      if (pack()) pack().stop("intro");
    }
    /** `unloaded(left)` runs instead of the read when the pack could not be loaded: nothing has been said, and
     *  `left` is the ms of budget still there (0: none was set). Never for a read stopped or replaced meanwhile. */
    function play(lines, budgetMs, landLast, options, unloaded) {
      stop();
      const p = pack();
      if (!p || !RadioVoice.canSpeak({ soundOn: G.soundOn })) return false;
      const id = G.radio.recordedPack ? G.radio.recordedPack("announcer") : G.radio.recordedVoice("announcer"), gen = generation;
      const end = budgetMs > 0 ? Date.now() + budgetMs : Infinity;
      live = true;
      if (budgetMs > 0) deadline = setTimeout(stop, budgetMs);
      // Retire an aborted read, including an unbudgeted preview. An older
      // callback must never release a newer read's channel or ownership.
      const valid = () => {
        if (gen !== generation) return false;
        // Explicit editor/settings auditions may run over a paused race.
        // Automatic introductions and results reads still end on pause.
        if (RadioVoice.canSpeak({ soundOn: G.soundOn, volume: G.radio.volume("announcer"), paused: G.paused,
          allowPaused: !!options && options.allowPaused === true, hidden: typeof document !== "undefined" && document.hidden })) return true;
        stop(); return false;
      };
      const failed = () => {
        const left = budgetMs > 0 ? Math.max(1, end - Date.now()) : 0;
        stop();
        if (unloaded) unloaded(left);
      };
      const ready = p.load ? p.load(id) : Promise.resolve(p.ready(id));
      ready.then((ok) => {
        if (!valid()) return;
        if (!ok) { failed(); return; }
        const queue = lines.map((text) => planLine(p, id, text)).filter((r) => r.plan);
        let i = 0;
        const next = () => {
          if (!valid()) return;
          if (i >= queue.length) { live = false; duck(false); clearTimeout(deadline); deadline = null; captionDone(); return; }
          const row = queue[i++], left = (end - Date.now()) / 1000;
          if (row.plan.secs > left) { next(); return; }
          const closing = queue[queue.length - 1];
          const reserve = landLast && closing.original === lines[lines.length - 1] && i < queue.length ? closing.plan.secs + 0.85 : 0;
          if (reserve && row.plan.secs + reserve > left) { next(); return; }
          const wait = landLast && i === queue.length && row.original === lines[lines.length - 1] && Number.isFinite(left)
            ? Math.max(0, (left - row.plan.secs - 0.6) * 1000) : 0;
          timer = setTimeout(() => {
            timer = null;
            if (!valid()) return;
            const volume = G.radio.volume("announcer");
            if (!(volume > 0)) { stop(); return; }
            let captioned = false;
            const ok = p.speak(id, row.text, { channel: "intro", fx: "announcer", volume,
              budgetS: (end - Date.now()) / 1000, valid,
              onStart: () => {
                if (!valid() || captioned) return;
                captioned = true;
                if (cap().onAnnouncerLine) cap().onAnnouncerLine(row.text, true, G.els && G.els.results);
              },
              onEnd: () => { if (valid()) timer = setTimeout(next, 250); } });
            if (!ok) next(); else if (gen === generation && live) duck(true);
          }, wait);
        };
        next();
      }).catch(() => { if (valid()) failed(); });
      return true;
    }
    function readMs(lines) {
      const p = pack();
      if (!p) return 0;
      const id = G.radio.recordedPack ? G.radio.recordedPack("announcer") : G.radio.recordedVoice("announcer");
      p.ensure(id);
      if (!p.ready(id)) return 0; // The loading screen keeps its normal flyby while loading.
      const covered = lines.map((text) => planLine(p, id, text).plan).filter(Boolean);
      return covered.length ? Math.round(covered.reduce((n, row) => n + row.secs + 0.25, 0) * 1000 + 600) : 0;
    }
    return { play, readMs, stop, speaking: () => live };
  }
  return Object.freeze({ create });
})();
