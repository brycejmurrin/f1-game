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
  let onKey = null;

  function hide() {
    if (onKey) document.removeEventListener("keydown", onKey, true);
    onKey = null;
    if (card) card.remove();
    card = null;
  }

  /** r: {title, value, unit, display?: {unit, k}, clean, reason, medal, metrics: [[label, value, unit]], verdict, improved, best}. */
  function show(r, actions) {
    hide();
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
    medal.dataset.medal = r.medal || "none";
    // r.display {unit, k}: the value and best are in r.unit (the medal tiers' unit), printed as value x k in display.unit.
    const k = r.display ? r.display.k : 1, unit = r.display ? r.display.unit : r.unit;
    medal.textContent = (r.medal ? LABEL[r.medal] : "NO MEDAL") + " · " + (Number.isFinite(r.value) ? (r.value * k).toFixed(1) + " " + unit : "—")
      + (r.improved ? " · NEW BEST" : Number.isFinite(r.best) ? " · best " + (r.best * k).toFixed(1) + " " + unit : "");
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
    card.append(title, medal, rows, verdict, buttons);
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

  return { KEY, medalOf, read, record, bestMedal, show, hide, liveCard, open: () => !!card };
})();
Object.freeze(DrillCard);
