/* Apex 26 — DrillCard: a LEARN drill's result card and its one medal store (#6559 §1b, step 2; #7039).
   medalOf(r, tiers) is pure. tiers = {bronze, silver, gold, goldClean} in the result's own unit, better = "high"
   (metres closed). goldClean: gold also needs a clean run; allClean: every medal does. Tiers come from VM rollouts
   (tests/data/learn-drill-refs.json) and are re-tuned from Bryce's phone runs (#6559 decision 5).
   record(store, key, r) keeps {best, medal, n} per "<drill>|<variant>" under apex26.learnMedals.v1. It is LEARN-only:
   no career currency, and it never writes circuitMastery.
   show(r, {retry, back, next?}) builds the card over the race. It is one column with at most 6 metric rows, and its
   buttons are RETRY (focused), next.label (the drill's next variant: "RE-RUN IN CFD AIR", #6559 A6) and BACK TO LESSON (min-height var(--tap), 44 px or more on a phone: css/overlays.css
   #drill-card). Like the thumb drill's lap card it is not a modal layer: the race and its pause menu stay as they were.
   R retries, Esc or Enter on BACK goes back. LAZY_LEARN, with registry.js. */
const DrillCard = (function () {
  "use strict";

  const KEY = "learnMedals.v1";
  const RANK = { gold: 3, silver: 2, bronze: 1 };
  const LABEL = { gold: "GOLD", silver: "SILVER", bronze: "BRONZE" };

  /** The medal a run earns: "gold" | "silver" | "bronze" | null. The one tier rule: tiers.goldClean, gold needs a
   *  clean run; tiers.allClean, every medal does (an unclean run earns nothing however quick: Charge, #8338 m3). */
  function medalOf(r, tiers) {
    const v = r && Number.isFinite(r.value) ? r.value : -Infinity;
    if (!tiers) return null;
    const clean = !!(r && r.clean);
    if (tiers.allClean && !clean) return null;
    if (v >= tiers.gold && (!tiers.goldClean || clean)) return "gold";
    if (v >= tiers.silver) return "silver";
    if (v >= tiers.bronze) return "bronze";
    return null;
  }

  function read(store) {
    const all = store && store.get(KEY, null);
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  }

  /** Persist one run. Returns the saved row and whether it beat the old best. `again`: a re-score of a run this key
   *  already recorded (Telemetry's THIS CORNER pick): best and medal update, the run count n does not. */
  function record(store, key, r, again) {
    const all = read(store), old = all[key];
    if (!Number.isFinite(r.value)) return { row: old || null, improved: false };   // NaN/Infinity would store null and wipe the best
    const hadBest = !!(old && Number.isFinite(old.best));
    const best = hadBest ? Math.max(old.best, r.value) : r.value;
    const oldMedal = old && RANK[old.medal] ? old.medal : null;
    const medal = (RANK[r.medal] || 0) > (RANK[oldMedal] || 0) ? r.medal : oldMedal;
    const row = { best: +best.toFixed(2), medal, n: Math.min(9999, ((old && old.n) | 0) + (again && old ? 0 : 1)) };
    store.set(KEY, { ...all, [key]: row });
    // Compare at the stored precision so a replay of the same score cannot set a new best.
    return { row, improved: hadBest && row.best > +old.best.toFixed(2) };
  }

  /** The best medal saved for any variant of these drills (the LEARN index). */
  function bestMedal(store, drillIds) {
    let top = null;
    for (const [key, row] of Object.entries(read(store))) {
      if (!drillIds.includes(key.split("|")[0]) || !RANK[row && row.medal]) continue;
      if (!top || RANK[row.medal] > RANK[top]) top = row.medal;
    }
    return top;
  }

  let card = null;
  let voided = false;   // the open card is a NOT SCORED one
  let onKey = null;

  function hide() {
    if (onKey) document.removeEventListener("keydown", onKey, true);
    onKey = null;
    if (card) card.remove();
    card = null;
  }

  /** The medal line: "SILVER · 2 / 3 · NEW BEST". A count ("of 3", "/ 3") prints whole, a measure to 0.1. */
  function paintMedal(el, r) {
    if (r.voided) { el.dataset.medal = "none"; el.textContent = "NOT SCORED"; return; }   // registry.js voidRun()
    // r.display {unit, k}: the value and best are in r.unit (the medal tiers' unit), printed as value x k in display.unit.
    const k = r.display ? r.display.k : 1, unit = r.display ? r.display.unit : r.unit;
    const dp = /^(of|\/) \d+$/.test(unit) ? 0 : 1, text = v => (v * k).toFixed(dp) + " " + unit;
    el.dataset.medal = r.medal || "none";
    el.textContent = (r.medal ? LABEL[r.medal] : "NO MEDAL") + " · " + (Number.isFinite(r.value) ? text(r.value) : "—")
      + (r.improved ? " · NEW BEST" : Number.isFinite(r.best) ? " · best " + text(r.best) : "");
  }
  /** Repaint the open card's medal and verdict after a re-score (Racing Lines' answer). No card, or a NOT SCORED one (r is an earlier run's): nothing to do. */
  function refresh(r) {
    if (!card || voided) return;
    paintMedal(document.getElementById("drill-card-medal"), r);
    const v = document.getElementById("drill-card-verdict");
    v.textContent = r.verdict || "";
    if (v.scrollIntoView) v.scrollIntoView({ block: "nearest" });   // the card's body may be scrolled
  }

  /** r: {title, value, unit, display?: {unit, k}, clean, reason, medal, metrics: [[label, value, unit]], verdict, improved, best},
   *  or {title, voided: true, verdict}: a run that is not scored. */
  function show(r, actions) {
    hide();
    voided = !!r.voided;
    card = document.createElement("div");
    card.id = "drill-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-labelledby", "drill-card-title");
    card.setAttribute("data-esc-close", "drill-card-back");
    const title = document.createElement("strong");
    title.id = "drill-card-title";
    title.textContent = (r.title || "Drill").toUpperCase();
    const medal = document.createElement("p");
    medal.id = "drill-card-medal";
    medal.setAttribute("role", "status");
    paintMedal(medal, r);
    const rows = document.createElement("dl");
    rows.id = "drill-card-metrics";
    for (const [label, value, unit] of (r.metrics || []).slice(0, 6)) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value + (unit ? " " + unit : "");
      rows.append(dt, dd);
    }
    const verdict = document.createElement("p");
    verdict.id = "drill-card-verdict";
    verdict.textContent = r.verdict || "";
    const buttons = document.createElement("div");
    buttons.id = "drill-card-actions";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.id = "drill-card-retry";
    retry.textContent = "RETRY";
    const back = document.createElement("button");
    back.type = "button";
    back.id = "drill-card-back";
    back.textContent = "BACK TO LESSON";
    retry.addEventListener("click", () => { hide(); actions.retry(); });
    back.addEventListener("click", () => { hide(); actions.back(); });
    buttons.append(retry);
    if (actions.next) {
      const next = document.createElement("button");
      next.type = "button";
      next.id = "drill-card-next";
      next.textContent = actions.next.label;
      next.addEventListener("click", () => { hide(); actions.next.run(); });
      buttons.append(next);
    }
    buttons.append(back);
    // The part that scrolls when the card is taller than the screen: the medal line and the buttons stay in view.
    const body = document.createElement("div");
    body.id = "drill-card-body";
    body.append(...(r.voided ? [] : [rows]), verdict);
    card.append(title, medal, body, buttons);
    document.body.append(card);
    // Desktop keys (#6559 §1e rule 5): R retries, Esc goes back to the lesson. Capture phase, before the race's
    // Escape-to-pause, only while the card is up.
    onKey = (e) => {
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ""))) return;   // typing, not the card
      const pm = document.getElementById?.("pausemenu");
      if ((pm && !pm.hidden) || (actions.paused && actions.paused())) return;   // the pause menu owns Escape and R
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); back.click(); }
      else if ((e.key === "r" || e.key === "R") && !e.repeat) { e.preventDefault(); e.stopPropagation(); retry.click(); }
    };
    document.addEventListener("keydown", onKey, true);
    retry.focus();
    return card;
  }

  /** An on-track drill's live card chrome (#8338 m5): a hidden #learn-<name>-guide root on the body holding a
   *  280×148 aria-hidden canvas and a copy column (a role=status task line, a readout span), plus an unplaced RETRY
   *  button #learn-<name>-retry wired to port.retry (a null port makes it inert). The drill places RETRY and its own controls in `copy`, and owns
   *  its paint and its draw/hide/remove. */
  function liveCard(name, port) {
    const root = document.createElement("div");
    root.id = "learn-" + name + "-guide";
    root.hidden = true;
    const scope = document.createElement("canvas");
    scope.width = 280; scope.height = 148;
    scope.setAttribute("aria-hidden", "true");
    const ctx = scope.getContext("2d");
    const task = document.createElement("strong");
    task.setAttribute("role", "status");
    const readout = document.createElement("span");
    const retry = document.createElement("button");
    retry.type = "button";
    retry.id = "learn-" + name + "-retry";
    retry.textContent = "RETRY";
    retry.addEventListener("click", () => { if (port) port.retry(); });
    const copy = document.createElement("div");
    copy.append(task, readout);
    root.append(scope, copy);
    document.body.append(root);
    return { root, scope, ctx, task, readout, retry, copy };
  }

  /* brief — the one pre-start briefing every LEARN in-car drill shows (Bryce, 2026-12-18: "they don't
     explain what to do before you begin"). A descriptor's optional `brief` field, validated by DrillRegistry.define():
       brief: { title, goal, steps: [1..5 strings], scoring, tiers: {bronze, silver, gold}, controls?: {touch, keys},
                variants?: {<variant id>: "the variant's own line"} }
     DrillRegistry.define() checks the shape (registry.js briefError: LAZY_LEARN evaluates in arrival order, so the
     check cannot live here). show(d, variant, {mode, start, back, paused?}) builds #drill-brief over the race: the goal, WHAT TO DO (numbered),
     SCORING with the three medal lines, CONTROLS (touch and keys; a drill without its own gets the driving or the
     decision default) and two buttons, START (focused; Enter or Space) and BACK (Esc). mode "start" is the first
     launch, held at `staging` by the host (registry.js brief()), "next" a NEXT-variant run and "howto" the mid-run
     chip (#drill-brief-chip, chip()), both with the race frozen by the host: their buttons read RESUME and BACK TO
     LESSON. Phone first: 852x393 at 3x fits with no scroll (two columns under max-height 500px, css/overlays.css).
     Render-only: it reads the descriptor, never a car. LAZY_LEARN, after registry.js. */
  const brief = (function () {
    const MEDALS = ["bronze", "silver", "gold"];
    const DRIVE = Object.freeze({ touch: "GAS and BRAKE pedals; steer as you set it in CONTROLS", keys: "↑ gas · ↓ brake · ← → steer · R retry" });
    const DECIDE = Object.freeze({ touch: "Tap the big buttons at the bottom corners", keys: "The letter shown on each button · Enter for NEXT",
      pad: "D-pad to move or adjust · A to press" });
    /** The controls a brief shows: its own, else the decision default for a kind "sim" drill, else the driving one. */
    const controlsOf = d => d.brief.controls || (d.kind === "sim" ? DECIDE : DRIVE);

    let card = null, onKey = null, chipEl = null;

    function hide() {
      if (onKey) removeEventListener("keydown", onKey, true);
      onKey = null;
      if (card) card.remove();
      card = null;
    }

    function el(tag, props, ...kids) {
      const e = document.createElement(tag);
      for (const k in props || {}) { if (k === "text") e.textContent = props[k]; else e.setAttribute(k, props[k]); }
      e.append(...kids);
      return e;
    }

    /** The card. opts: {mode: "start" | "next" | "howto", start(), back(), paused?()}. Returns the element. */
    function show(d, variant, opts) {
      hide();
      const b = d.brief, v = (d.variants || []).find(x => x.id === variant) || null;
      const vLine = v && b.variants && b.variants[v.id];
      const first = opts.mode === "start";
      const steps = el("ol", { id: "drill-brief-steps" }, ...b.steps.map(s => el("li", { text: s })));
      const tiers = el("ul", { id: "drill-brief-tiers" }, ...MEDALS.map(m => el("li", { "data-medal": m }, el("b", { text: m.toUpperCase() }), " " + b.tiers[m])));
      const c = controlsOf(d);
      const start = el("button", { type: "button", id: "drill-brief-start", text: first ? "START" : "RESUME" });
      const back = el("button", { type: "button", id: "drill-brief-back", text: first ? "BACK" : "BACK TO LESSON" });
      card = el("div", { id: "drill-brief", role: "dialog", "aria-modal": "true", "aria-labelledby": "drill-brief-title",
        "aria-describedby": "drill-brief-goal", "data-mode": opts.mode, "data-drill": d.id, "data-esc-close": "drill-brief-back" },
        el("header", {}, el("strong", { id: "drill-brief-title", text: b.title.toUpperCase() }),
          v ? el("span", { id: "drill-brief-variant", text: v.label.toUpperCase() }) : ""),
        el("p", { id: "drill-brief-goal" }, el("b", { text: "GOAL " }), b.goal),
        vLine ? el("p", { id: "drill-brief-vline", text: vLine }) : "",
        el("div", { id: "drill-brief-cols" },
          el("section", { "aria-labelledby": "drill-brief-h-do" }, el("h3", { id: "drill-brief-h-do", text: "WHAT TO DO" }), steps),
          el("section", { "aria-labelledby": "drill-brief-h-score" }, el("h3", { id: "drill-brief-h-score", text: "SCORING" }),
            el("p", { id: "drill-brief-scoring", text: b.scoring }), tiers,
            el("h3", { text: "CONTROLS" }), el("p", { id: "drill-brief-controls" }, el("b", { text: "Touch " }), c.touch, el("br"), el("b", { text: "Keys " }), c.keys,
              ...(c.pad ? [el("br"), el("b", { text: "Gamepad " }), c.pad] : [])))),
        el("div", { id: "drill-brief-actions" }, start, back));
      start.addEventListener("click", () => { hide(); opts.start(); });
      back.addEventListener("click", () => { hide(); opts.back(); });
      document.body.append(card);
      // While the card is up it owns the keys (capture on window, before the race's own handlers: Space is BOOST and
      // Enter skips to results there). Enter or Space presses the focused button (START unless Tab moved), Esc is BACK.
      onKey = (e) => {
        const pm = document.getElementById?.("pausemenu");
        if ((pm && !pm.hidden) || (opts.paused && opts.paused())) return;   // the pause menu owns the keys
        if (e.key === "Tab") return;
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); back.click(); }
        else if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); (document.activeElement === back ? back : start).click(); }
      };
      addEventListener("keydown", onKey, true);
      start.focus();
      return card;
    }

    /** The mid-run HOW TO chip (one per page): onOpen() reopens the brief. chip(null) removes it. */
    function chip(onOpen) {
      if (chipEl) chipEl.remove();
      chipEl = null;
      if (!onOpen) return null;
      chipEl = el("button", { type: "button", id: "drill-brief-chip", "aria-label": "How to: this drill's briefing", text: "HOW TO" });
      chipEl.addEventListener("click", () => onOpen());
      document.body.append(chipEl);
      return chipEl;
    }

    return Object.freeze({ show, hide, chip, controlsOf, open: () => !!card, node: () => card, DRIVE, DECIDE });
  })();

  /** The card a gamepad or a paired phone walks (js/input/pad-menu.js), or null: the briefing, the result card or a
   *  strategy drill's panel with controls (SimDrill.padNode, #14838). None is a UiLayers layer (#14759). */
  const padCard = () => brief.node() || card || (typeof SimDrill === "undefined" ? null : SimDrill.padNode());
  /** The card's enabled controls in walking order. A panel's thumb buttons sit at the screen's corners, and COPY,
   *  added last, between them: left to right as they are drawn. */
  function controls(up) {
    const list = Array.from(up.querySelectorAll("button, input")).filter(b => !b.disabled);
    return list.every(b => b.dataset.simKey) ? list.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left) : list;
  }
  /** One pad act on that card: a direction moves between its controls, "seed" focuses the first when none is, "press"
   *  clicks the focused one (or seeds; false when guard(el) refuses it), "back" clicks its data-esc-close button.
   *  With a direction, `by` is pad-menu.js padStepValue(el, dir): a slider's left and right are its value, so they
   *  never move the focus onto one. With "press" it is the guard. */
  function pad(act, by) {
    const up = padCard();
    if (!up) return;
    const list = controls(up), i = list.indexOf(document.activeElement);
    if (act === "back") list.find(b => b.id && b.id === up.getAttribute("data-esc-close"))?.click();
    else if (i < 0) list[0]?.focus();
    else if (act === "press") { if (by && by(list[i])) return false; if (list[i].tagName !== "INPUT") list[i].click(); }
    else if (act !== "seed" && !(by && by(list[i], act))) {
      const to = list[Math.max(0, Math.min(list.length - 1, i + (act === "up" || act === "left" ? -1 : 1)))];
      if (to.tagName !== "INPUT" || act === "up" || act === "down") to.focus();
    }
  }

  return { KEY, medalOf, read, record, bestMedal, show, refresh, hide, liveCard, brief, open: () => !!card, padCard, pad };
})();
Object.freeze(DrillCard);
