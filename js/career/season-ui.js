/* Apex 26 — the SEASON SETUP screen (#season-setup): the calendar the player races and the format they race it under. Opens over #select from the CUSTOMISE button… */
const SeasonUI = (function () {
  "use strict";

function create(G) {
  Log.info("ui", "SeasonUI.create");
  const { $, els } = G;

  let draft = null;
  let section = "calendar";
  // The calendar rows' controls, per row in draft order, from the LAST paint.
  // build() replaces every node, so the button that was just pressed is gone
  // and focus fell to <body>: a keyboard / screen-reader user reordering a
  // 24-round calendar lost their place on every press. Kept as an array, not
  // re-queried, so the refocus never depends on the pane's DOM shape.
  let calBtns = [];

  const el = Dom.el;   // js/ui/dom.js — the one createElement helper
  function head(text, id) {
    const h = el("h3", "sel-label", text);
    if (id) h.id = id;
    return h;
  }
  function tick() { if (G.soundOn) GameAudio.uiTick(); }
  function withDraft(fn) {
    return (...args) => {
      if (!draft) return;
      return fn(...args);
    };
  }

  // The six weekend-rule choices are SettingRows (LABEL ‹ VALUE ›), the same
  // control as Settings. `opts` is the old chip list, same order. The select
  // stores strings, so write() hands the typed value back (boolean, number,
  // or "rounds") before the draft is rebuilt.
  function ruleRow(parent, label, id, opts, current, pick) {
    const built = SettingRow.build(id, label, opts);
    SettingRow.wire(built.row, {
      values: opts,
      read: () => current,
      write: withDraft((v) => {
        const hit = opts.find((o) => String(o[0]) === String(v));
        pick(hit ? hit[0] : v);
        tick();
        build();
      }),
    });
    parent.appendChild(built.row);
  }

  function buildCalendar() {
    const pane = $("ss-cal");
    pane.textContent = "";
    pane.appendChild(head(`CALENDAR — ${draft.trackIds.length}`
      + (draft.trackIds.length === 1 ? " ROUND" : " ROUNDS")));
    const byId = new Map(Tracks.LIST.map((t) => [t.id, t]));
    calBtns = [];
    draft.trackIds.forEach((id, i) => {
      const t = byId.get(id);
      if (!t) return;
      const row = el("div", "season-upcoming-row");
      row.append(el("span", "sur-rnd", `R${i + 1}`), el("span", "sur-name", t.name));
      const perRound = draft.sprint === "rounds";
      const sprintHere = perRound && sprintIds().indexOf(id) >= 0;
      // Each action returns the row the SAME circuit sits on after it — or,
      // after a remove, the neighbour that took its place — for the refocus.
      const ctl = [
        ["↑", "Move up", i > 0, () => { swap(i, i - 1); return i - 1; }],
        ["↓", "Move down", i < draft.trackIds.length - 1, () => { swap(i, i + 1); return i + 1; }],
        ["✕", "Remove", draft.trackIds.length > 1,
          () => {
            draft.trackIds.splice(i, 1);
            // A removed round takes its sprint mark with it: re-adding it from the shelf is a GP.
            const at = sprintIds().indexOf(id);
            if (at >= 0) draft.sprintIds.splice(at, 1);
            return Math.min(i, draft.trackIds.length - 1);
          }],
      ];
      // SPRINT ROUNDS mode: each round says whether it sprints, and toggles.
      if (perRound) ctl.push([sprintHere ? "SPRINT" : "GP", "Sprint weekend", true, () => { toggleSprint(id); return i; }]);
      const btns = [];
      ctl.forEach(([glyph, label, on, act], k) => {
        const b = el("button", "sel-chip", glyph);
        b.type = "button";
        b.disabled = !on;
        b.setAttribute("aria-label", `${label} — ${t.name}`);
        if (k === 3) b.setAttribute("aria-pressed", sprintHere ? "true" : "false");
        b.onclick = withDraft(() => {
          const row = act(); tick(); build(); focusCal(row, k);
          // build() replaced the row the player was on: say what moved (hunt #5694 I3).
          say(k < 2 ? `${t.name} — round ${row + 1}` : k === 2 ? `${t.name} removed`
            : `${t.name} — ${sprintIds().indexOf(id) >= 0 ? "sprint weekend" : "Grand Prix"}`);
        });
        row.appendChild(b);
        btns.push(b);
      });
      calBtns.push(btns);
      pane.appendChild(row);
    });
  }
  // The same control on the row's new position; at either end of the list
  // that control is disabled, so the nearest enabled sibling; a one-round
  // calendar has none, and APPLY (a static node) is the next thing to do.
  function focusCal(row, k) {
    const btns = calBtns[row] || [];
    const b = btns[k] && !btns[k].disabled ? btns[k] : btns.find((x) => !x.disabled);
    (b || $("ss-apply")).focus();
  }
  function say(text, kind) { if (typeof LiveRegion !== "undefined" && LiveRegion.say) LiveRegion.say(text, kind || "hud"); }
  function sprintIds() { return Array.isArray(draft.sprintIds) ? draft.sprintIds : (draft.sprintIds = []); }
  function toggleSprint(id) {
    const ids = sprintIds();
    const at = ids.indexOf(id);
    if (at >= 0) ids.splice(at, 1);
    else ids.push(id);
  }
  function swap(a, b) {
    const ids = draft.trackIds;
    const t = ids[a];
    ids[a] = ids[b];
    ids[b] = t;
  }

  function buildPresets(pane) {

    pane.appendChild(head("PRESETS", "ss-presets-label"));
    // balanced-row: eight chips wrap from local space (css/race-setup.css
    // --balance-basis on #ss-presets) so REVERSE never sits alone on a line.
    const pre = el("div", "chip-row balanced-row");
    pre.id = "ss-presets";
    pre.setAttribute("role", "group");
    pre.setAttribute("aria-labelledby", "ss-presets-label");
    for (const p of SeasonCal.PRESETS) {
      const b = el("button", "sel-chip", p.label);
      b.type = "button";
      b.onclick = withDraft(() => {
        const next = SeasonCal.preset ? SeasonCal.preset(p.id) : { trackIds: SeasonCal.presetIds(p.id) };
        Object.assign(draft, next);
        if (next.sprintIds) draft.sprintIds = next.sprintIds.slice();
        tick(); build();
        say(`${p.label} — ${draft.trackIds.length} rounds`);
      });
      pre.appendChild(b);
    }
    for (const [label, act] of [
      ["SHUFFLE", () => { draft.trackIds = SeasonCal.shuffled(draft.trackIds); }],
      ["REVERSE", () => { draft.trackIds = draft.trackIds.slice().reverse(); }],
    ]) {
      const b = el("button", "sel-chip", label);
      b.type = "button";
      b.onclick = withDraft(() => { act(); tick(); build(); say(`${label} — ${draft.trackIds.length} rounds`); });
      pre.appendChild(b);
    }
    pane.appendChild(pre);
  }

  function buildRules(pane) {
    ruleRow(pane, "QUALIFYING", "ss-quali",
      [[true, "ON"], [false, "OFF"]], draft.quali, (v) => { draft.quali = v; });
    // ON is every round; SPRINT ROUNDS is only the rounds marked on the
    // calendar (2026 REAL marks the real six) — toggled per row there.
    ruleRow(pane, "SPRINT RACE", "ss-sprint",
      [[false, "OFF"], [true, "ON"], ["rounds", "SPRINT ROUNDS"]], draft.sprint, (v) => { draft.sprint = v; });
    // Units on the value, and no "(FULL)": the race-settings sibling's FULL is
    // the CIRCUIT's own distance (Monaco 78, Spa 44 — game.js buildRaceSettings),
    // while this 57 is a flat 57 laps preselected at every round — clamped down
    // to a shorter circuit's full distance there, never raised to a longer one's.
    ruleRow(pane, "RACE DISTANCE", "ss-laps",
      SeasonCal.LAP_OPTS.map((n) => [n, n + (n === 1 ? " LAP" : " LAPS")]),
      draft.laps, (v) => { draft.laps = v; });
    ruleRow(pane, "POINTS", "ss-points",
      [["modern", "25-18-15… (2010–)"], ["classic", "10-6-4… (1991–2002)"]],
      draft.points, (v) => { draft.points = v; });
    ruleRow(pane, "FASTEST LAP POINT", "ss-fl",
      [[false, "OFF"], [true, "+1 (2019–2024 RULE)"]],
      draft.flPoint, (v) => { draft.flPoint = v; });
    ruleRow(pane, "DROPPED SCORES", "ss-drop",
      SeasonCal.DROP_OPTS.map((n) => [n, n ? "DROP WORST " + n : "ALL COUNT"]),
      draft.drop, (v) => { draft.drop = v; });

    // What the two format switches actually cost, in the numbers SeasonCal will
    // pay out — so the screen answers "how long is a sprint" and "what does a
    // sprint win earn" without the player having to run one to find out.
    // .sur-country is "small dim text" and nothing else — reused rather than
    // minting a class, which the cssClasses ratchet (tests/data/ratchets.json) asks for by name.
    const note = el("div", "sur-country");
    note.id = "ss-note";
    const marked = draft.trackIds.filter((id) => sprintIds().indexOf(id) >= 0).length;
    note.textContent = (draft.sprint === "rounds"
      ? `${marked} of ${draft.trackIds.length} rounds are sprint weekends: a sprint runs a third of the `
        + `distance before the Grand Prix and pays ${SeasonCal.SPRINT_POINTS.join(" · ")} pts.`
      : draft.sprint
      ? `A sprint runs a third of the distance before the Grand Prix and pays `
        + `${SeasonCal.SPRINT_POINTS.join(" · ")} pts. Both legs score.`
      : "One race per round.")
      + (draft.flPoint ? " The fastest Grand Prix lap pays one point to a top-ten finisher." : "")
      + (draft.drop ? ` Only a driver's best ${Math.max(1, draft.trackIds.length - draft.drop)}`
        + ` of ${draft.trackIds.length} rounds count, as until 1990.` : "");
    pane.appendChild(note);
  }

  function buildShelf(pane) {
    // The shelf. Every circuit NOT already on the calendar, classics included —
    // a retired circuit is perfectly racable, it is simply never a round of the
    // built-in championship (js/track/tracks.js).
    const used = new Set(draft.trackIds);
    const rest = Tracks.LIST.filter((t) => !t.custom && !used.has(t.id));   // the player's own circuits race solo (v1)
    pane.appendChild(head(rest.length ? "ADD A CIRCUIT" : "EVERY CIRCUIT IS ON THE CALENDAR"));
    for (const t of rest) {
      const row = el("button", "track-row");
      row.type = "button";
      row.setAttribute("aria-label", `Add ${t.name} to the calendar`);
      const nm = el("span", "track-row-name", t.name);
      if (t.classic) nm.appendChild(el("span", "trb trb-classic", "CLASSIC"));
      row.append(nm, el("span", "track-row-meta", t.country || ""));
      row.onclick = withDraft(() => { draft.trackIds.push(t.id); tick(); build(); });
      pane.appendChild(row);
    }
  }

  function buildPool() {
    const pane = $("ss-pool");
    pane.textContent = "";
    const append = (kind, render) => {
      const group = el("div");
      group.dataset.seasonSection = kind;
      render(group);
      pane.appendChild(group);
    };
    append("calendar", buildPresets);
    append("rules", buildRules);
    append("calendar", buildShelf);
  }

  function updateSection() {
    const inner = $("ss-inner"), head = $("ss-title")?.parentElement;
    if (!inner || !head) return;
    inner.dataset.seasonSection = section;
    let nav = head.querySelector("#ss-sections");
    if (!nav) {
      nav = el("div", "chip-row");
      nav.id = "ss-sections";
      nav.setAttribute("role", "group");
      nav.setAttribute("aria-label", "Season setup section");
      for (const [id, label] of [["calendar", "CALENDAR"], ["rules", "WEEKEND RULES"]]) {
        const button = el("button", "sel-chip", label);
        button.type = "button";
        button.dataset.section = id;
        button.onclick = withDraft(() => {
          section = id;
          updateSection();
          $("ss-body").scrollTop = 0;
          tick();
          if (window.ScrollFade) ScrollFade.refresh();
        });
        nav.appendChild(button);
      }
      const summary = el("p", "sur-country");
      summary.id = "ss-summary";
      head.append(nav, summary);
    }
    for (const button of nav.children) {
      const selected = button.dataset.section === section;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    }
    const marked = draft.sprint === "rounds" ? draft.trackIds.filter((id) => sprintIds().includes(id)).length
      : draft.sprint ? draft.trackIds.length : 0;
    $("ss-summary").textContent = `${draft.trackIds.length} rounds · Qualifying ${draft.quali ? "on" : "off"} · ${marked} sprints · ${draft.laps} laps`;
  }

  function restartsProgress() {
    const season = G.season;
    // Qualifying is work to protect, but not scored standings (hasProgress).
    return !(SeasonCal.canRace(season) && SeasonCal.matchesConfig(season, draft)) && (SeasonCal.hasProgress(season)
      || !!(season && Array.isArray(season.qualiOrder) && season.qualiOrder.length));
  }

  function build() {
    if (!draft) return;
    // Every chip, preset and "Add" button repaints both panes and destroys
    // itself; keepFocus puts focus back on the same slot (the calendar's
    // arrows still refocus exactly via focusCal, which runs after this).
    const panes = () => { buildCalendar(); buildPool(); };
    if (window.TopModal && TopModal.keepFocus) TopModal.keepFocus($("season-setup"), panes);
    else panes();
    const live = restartsProgress();
    // #ss-apply is a STATIC shell node — unlike the rebuilt-per-paint confirm
    // buttons, node replacement never disarms it, so an armed RESTART could
    // survive close/reopen and fire without its warning. Every path repaints
    // through build(), so this is the one true disarm point.
    const ab = $("ss-apply");
    delete ab.dataset.armed;
    ab.classList.remove("armed");
    ab.textContent = live ? "APPLY — RESTART SEASON" : "APPLY";
    const bb = $("ss-back");   // static too: an armed DISCARD EDITS? dies with the next edit or visit
    delete bb.dataset.armed;
    bb.classList.remove("armed");
    bb.textContent = "BACK";
    updateSection();
    if (window.ScrollFade) ScrollFade.refresh();
  }

  function open() {
    // A COPY, and a fresh one every visit: BACK has to be able to discard.
    section = "calendar";
    draft = Object.assign({}, SeasonCal.config());
    draft.trackIds = draft.trackIds.slice();
    draft.sprintIds = Array.isArray(draft.sprintIds) ? draft.sprintIds.slice() : [];
    if (typeof LazyBundles !== "undefined" && LazyBundles.ensureRouteCss) LazyBundles.ensureRouteCss("career");
    build();
    $("season-setup").hidden = false;
    Log.info("ui", "SeasonUI.open");
    if (G.soundOn) GameAudio.uiSelect();
  }
  function close() {
    $("season-setup").hidden = true;
    draft = null;
    Log.info("ui", "SeasonUI.close");
  }

  function refreshTitle() {
    // The title door is <svg/><span>SEASON<span class="mb-sub">…</span></span>
    // (index.html): the label is the INNER span's own text node — the button
    // itself has none, so a direct-child search returned before writing anything.
    const btn = $("mb-season");
    const lab = btn && btn.querySelector && btn.querySelector("span");
    const textNode = lab && lab.childNodes ? Array.prototype.find.call(lab.childNodes, (x) => x.nodeType === 3) : null;
    if (!textNode) return;
    const season = G.season;
    const n = SeasonCal.rounds(season);
    const r = (SeasonCal.hasProgress(season) && n) ? Math.min((season.round || 0) + 1, n) : 0;
    // The trailing space is the gap between the label and the sub-line below it
    // (index.html writes it too): without it the visible text reads "SEASONA
    // CHAMPIONSHIP…" and the accessible name below cannot contain it (WCAG 2.5.3).
    textNode.nodeValue = (r ? `SEASON · R${r} OF ${n}` : "SEASON") + " ";
    // The accessible name overrides the text, so it carries the progress too;
    // with none it is the shell's own "Season — A championship, your rules".
    const sub = btn.querySelector(".mb-sub"), tag = sub ? String(sub.textContent || "") : "";
    btn.setAttribute("aria-label", (r ? `Season · R${r} of ${n}` : "Season")
      + (tag ? " — " + tag.charAt(0) + tag.slice(1).toLowerCase() : ""));
  }

  $("ss-back").onclick = withDraft(() => {
    const leave = () => { close(); if (G.soundOn) GameAudio.uiSelect(); };
    // Unapplied calendar or rule edits: BACK (and Esc, its data-esc-close)
    // arms first — the garage's DISCARD EDITS? idiom. build() disarms it.
    if (draft && !SeasonCal.matchesConfig({ config: SeasonCal.config() }, draft)) G.armConfirm($("ss-back"), "DISCARD EDITS?", leave);
    else leave();
  });
  $("ss-apply").onclick = withDraft(() => {
    const apply = withDraft(() => {
      Log.info("ui", "SeasonUI.apply");
      const result = SeasonCal.applyConfig(draft);
      if (!result.ok) {
        // A foreign write moved the save under us. "Reopen setup" never cured
        // it — open() does not reload, so APPLY failed for ever. Adopt the other
        // tab's season here (load() re-arms the revision guard), and repaint so
        // the APPLY label / RESTART confirm reflect ITS progress; the player's
        // draft is kept for them to review and apply again.
        G.season = SeasonCal.load();
        section = "rules";
        build();
        refreshTitle();
        const note = $("ss-note");
        if (note) {
          note.setAttribute("role", "status");
          note.textContent = "Season changed in another tab — loaded the latest save. Review, then APPLY again.";
          // build() just recreated this status node, so it is rarely heard, and at 844×390 it sits below the fold (hunt #5694 I4).
          say(note.textContent, "save");
          if (note.scrollIntoView) note.scrollIntoView({ block: "nearest" });
        }
        return;
      }
      G.season = result.season;
      if (!result.durable && G.announce) G.announce("SEASON IS SESSION ONLY — STORAGE IS FULL", 4, "race");
      G.trackIdx = SeasonCal.trackIndex(G.season.round);
      close();
      G.buildSelect();
      G.refreshCareerButton();
      if (G.soundOn) GameAudio.uiSelect();
    });
    // Changed rules restart both scored rounds and an unscored qualifying
    // session. Unchanged unfinished setups preserve either; completed seasons restart.
    // build() repaints the label and disarms any previous confirmation.
    if (restartsProgress()) {
      if (G.soundOn) GameAudio.uiTick();
      G.armConfirm($("ss-apply"), "RESTART? — SEASON IS LOST", apply);
    } else apply();
  });

  return { open, close, build, refreshTitle };
}

return { create };
})();
Object.freeze(SeasonUI);
