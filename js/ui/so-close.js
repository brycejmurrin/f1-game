/* Apex 26 — SO CLOSE (#15054): up to three medals the player only just missed, on the plain Time Trial picker, nearest
   first; one tap starts that time trial. LAZY_UI_PRESETS: js/ui/title-menu.js loads it the first time that picker opens. */
const SoClose = Object.freeze((function () {
  "use strict";
  const MAX_ROWS = 3;
  // The widest step of Quali.MEDALS (bronze 1.07 to silver 1.03), as a share of the medal pole. A lap that holds a medal
  // is always inside it; one much slower than bronze is not "so close" and gets no row.
  const NEAR = 0.04;
  // A tap starts a fresh Time Trial draft, and that is always dry (race-settings.js stageDraft) in the F1 car (game.js classOn).
  const WEATHER = "dry";
  const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  // An unknown tier is a newer build's (#14984): it ranks above every known one, so it never reads as "not won yet".
  function rank(medal) {
    if (typeof medal !== "string" || !medal) return 0;
    return own(Quali.MEDAL_RANK, medal) ? Quali.MEDAL_RANK[medal] : Infinity;
  }
  /** The comparable class behind a key "<circuit>:{...}", parsed, or null. */
  function classOf(circuit, json) {
    try {
      const c = JSON.parse(json);
      return isObj(c) && c.circuit === circuit ? c : null;
    } catch (_) { return null; }
  }
  // The medal pole follows these, not the team or the controls, so a medal or a lap counts only when they match what a tap races.
  function comparable(G, c, def) {
    return c.physics === PhysicsConsts.REVISION && Array.isArray(c.layout) && c.layout[0] === (def.revision || 1)
      && (!c.vehicle || c.vehicle === "F1") && c.weather === WEATHER && !c.weatherPlan
      && Array.isArray(c.tune) && c.tune[0] === G.PACE && c.difficulty === G.difficulty;
  }
  function usable(G, lap) {
    const m = isObj(lap) && isObj(lap.meta) ? lap.meta : null;
    return !!m && lap.time > 0 && Number.isFinite(lap.time) && m.pole > 0 && Number.isFinite(m.pole)
      && m.pace === G.PACE && m.difficulty === G.difficulty && m.weather === WEATHER;
  }
  /** The best medal ever won there in a comparable class: it outlives a ghost that was cleared or trimmed away (#9564). */
  function wonAt(G, medals, def) {
    const won = isObj(medals) && own(medals, def.id) && isObj(medals[def.id]) ? medals[def.id] : {};
    let top = 0;
    for (const [json, medal] of Object.entries(won)) {
      const c = classOf(def.id, json);
      if (c && comparable(G, c, def)) top = Math.max(top, rank(medal));
    }
    return top;
  }
  /** [{ id, name, medal, gap }], nearest first: per circuit, the gap from the best comparable saved lap to the next medal. */
  function rows(G) {
    const laps = G.store.get("ghost.v1", null), medals = G.store.get("ttMedals.v1", null);
    if (!isObj(laps)) return [];
    const best = new Map();
    for (const [key, lap] of Object.entries(laps)) {
      const at = key.indexOf(":{");
      if (!key.startsWith("v2:") || at < 0 || !usable(G, lap)) continue;   // a plain id is a lap from before the class keys
      const def = Tracks.LIST.find((t) => t.id === key.slice(3, at)), c = def && classOf(def.id, key.slice(at + 1));
      if (!c || def.custom || !comparable(G, c, def)) continue;   // a player's own circuit can change shape under its laps
      const e = best.get(def.id) || { def, time: Infinity, pole: 0, held: wonAt(G, medals, def) };
      e.held = Math.max(e.held, rank(lap.meta.medal), rank(Quali.medalFor(lap.time, lap.meta.pole, { platinum: true })));
      if (lap.time < e.time) { e.time = lap.time; e.pole = lap.meta.pole; }
      best.set(def.id, e);
    }
    const out = [];
    for (const e of best.values()) {
      const next = Quali.MEDALS.slice().reverse().find(([m]) => Quali.MEDAL_RANK[m] > e.held);
      const gap = next ? e.time - e.pole * next[1] : 0;
      if (gap > 0 && gap <= e.pole * NEAR) out.push({ id: e.def.id, name: e.def.name, medal: next[0], gap });
    }
    return out.sort((a, b) => a.gap - b.gap || (a.name < b.name ? -1 : 1)).slice(0, MAX_ROWS);
  }
  /** Rounded up, so a missed medal never reads 0.00 s away. */
  function label(row) { return row.name + ", " + row.medal + ", " + (Math.ceil(row.gap * 100 - 1e-6) / 100).toFixed(2) + " s away"; }

  /** Mounts the list in the picker. `pick(index)` is TitleMenu's write of the selected circuit. */
  function create(G, pick) {
    const { select, selTitle, selTrackSection, selGo } = G.els;
    const box = document.createElement("section");
    box.id = "so-close";
    box.hidden = true;
    box.setAttribute("aria-labelledby", "so-close-title");
    const title = document.createElement("h3");
    title.id = "so-close-title";
    title.className = "sel-label";
    title.textContent = "SO CLOSE";
    selTrackSection.insertBefore(box, selTrackSection.firstChild);

    // The same taps a player makes, as GhostChallengeCard's START: SESSION SETUP, then START, on a fresh draft.
    function start(row) {
      const index = Tracks.LIST.findIndex((t) => t.id === row.id);
      if (index < 0 || select.hidden) return;
      pick(index);
      G.resetRaceDraft();
      G.buildSelect({ stagedTrackId: row.id });   // also clears a search that matched nothing, which disables SESSION SETUP
      if (selGo.disabled) return;
      selGo.click();
      // A pasted ghost link can stage its own weather for this circuit: then the setup sheet stays up for the player to decide.
      if (G.raceWeather === WEATHER) RaceSettings.startStaged();
    }
    function paint(list) {
      box.replaceChildren(title, ...list.map((row) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "sel-chip";
        b.dataset.track = row.id;
        b.textContent = label(row);
        b.setAttribute("aria-label", label(row) + ". Start this time trial");
        b.onclick = () => start(row);
        return b;
      }));
    }
    // Read once per visit. The title is rewritten by every picker rebuild, which is how a Daily picked or left shows here.
    let open = false, count = 0;
    function sync() {
      if (select.hidden || !G.timeTrial) { open = false; box.hidden = true; return; }
      if (!open) {
        open = true;
        const list = rows(G);
        count = list.length;
        paint(list);
      }
      box.hidden = !count || !!G.daily.current() || UiExperience.isPracticePick();
    }
    const watch = new MutationObserver(sync);
    watch.observe(select, { attributes: true, attributeFilter: ["hidden"] });
    watch.observe(selTitle, { childList: true });
    sync();
    return { sync };
  }
  return { create, rows, label };
})());
