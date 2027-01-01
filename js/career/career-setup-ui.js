/* Apex 26 — the NEW CAREER setup panes (LAZY_CAREER_UI, #7879 m3): CAREER TYPE, the team or hire grid, the driver
 * form, THE SEAT, YOUR PROMISE, CALENDAR and BEFORE YOU START. Carved out of career-ui.js; CareerScreen owns the draft
 * and the #career DOM and hands the two columns in through build(ctx). Read at call time only, so no eval-time edge. */
const CareerSetupUI = (function () {
  "use strict";

  // ONE PICKER, TWO SCREENS — the new-career form and the offers sheet — because
  // it is the same decision in both: what you promise the team you are about to
  // sign for. Built from cr-seats/cr-seat, the control the seat picker and the
  // hire market already use, so it costs no CSS class and no shell node. That is
  // not thrift for its own sake: tree ratchets cssClasses (566) and shellNodes
  // (1695) both sit EXACTLY on their ceiling, so a new class or a new static
  // node fails the gate outright.
  function ambitionPicker(G, cur, onPick) {
    const el = Dom.el;
    const wrap = el("div", "cr-seats");
    Career.AMBITION.forEach((a, i) => {
      const b = el("button", `cr-seat${i === cur ? " active" : ""}`);
      Dom.paintPressed(b, i === cur);
      // Relative, never an absolute P-number: expectedFinish() reads the career's
      // reputation, and on the setup form the career being configured does not
      // exist yet. The offers sheet, where one certainly does, prints the real
      // target on the button beside it.
      b.append(el("span", "cr-seat-role", a.name),
        el("span", "cr-seat-who",
          (a.delta === 0 ? "the finish they expect"
            : a.delta < 0 ? `${-a.delta} places better than expected`
            : `${a.delta} places softer`) + ` · \u00b1${a.rep} REP`));
      b.onclick = () => { onPick(i); if (G.soundOn) GameAudio.uiTick(); };
      wrap.appendChild(b);
    });
    return wrap;
  }

  // A real team's driver or a free agent already races this number (the helmet is picked by number). New careers only:
  // a saved one keeps its own.
  function numberTaken(n) {
    const held = (d) => d.num === n;
    return Teams.LIST.some((t) => Teams.isReal(t) && t.drivers.some(held)) || Career.freeAgents().some(held);
  }

  // NEW CAREER validates the draft before Career.start can fill defaults.
  function draftErrors(d) {
    const out = {};
    if (!d || !String(d.name || "").trim()) out.name = "Enter a name";
    const grid = typeof DriverRatings !== "undefined";   // Teams, DriverRatings and Career load together; a bare VM has none
    const code = String(d && d.code || "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) out.code = "Code must be 3 letters";
    // Ratings are keyed by code: a grid or hire code would race on that driver's ratings.
    else if (grid && (Object.hasOwn(DriverRatings.BASE, code) || Object.hasOwn(DriverRatings.HIRES, code))) out.code = "Code already on the grid";
    const n = d && d.num;
    if (!Number.isInteger(n) || n < 1 || n > 99) out.num = "Number must be 1–99";
    else if (grid && numberTaken(n)) out.num = "Number already on the grid";
    return out;
  }

  /** ctx: { G, left, right, head, draft, fieldErr: () => the inline errors or null, rebuild, freshTeamId, starterTeams,
   *  teamById, openGuide }. CareerScreen owns the #career DOM: it hands in the two cleared columns and writes the header. */
  function build(ctx) {
    const { G, left, right, head, draft, rebuild, starterTeams, teamById, openGuide } = ctx;
    const el = Dom.el;

    left.appendChild(head("CAREER TYPE"));
    const flavours = el("div", "cr-flavours");
    for (const [id, label, blurb] of [
      ["driver", "DRIVER", "Sign for a team, hit your targets, earn a better seat."],
      ["myteam", "MY TEAM", `Own the ${CareerGuide.customTeamOrdinal()} team. Run the money, run the drivers.`],
    ]) {
      const b = el("button", `cr-flavour${draft.flavour === id ? " active" : ""}`);
      Dom.paintPressed(b, draft.flavour === id);
      b.append(el("span", "cr-flavour-name", label), el("span", "cr-flavour-blurb", blurb));
      b.onclick = () => {
        if (draft.flavour === id) return;
        draft.flavour = id;
        if (id === "myteam") { draft.teamId = "custom"; draft.amb = 1; }
        else if (draft.teamId === "custom") draft.teamId = ctx.freshTeamId();
        // A different mode owns a different set of slots.
        const free = Career.firstFree(id);
        if (free >= 0) draft.slot = free;
        else delete draft.slot;
        rebuild();
        if (G.soundOn) GameAudio.uiTick();
      };
      flavours.appendChild(b);
    }
    left.appendChild(flavours);

    if (draft.flavour === "driver") {
      left.appendChild(head("WHO WILL HAVE YOU"));
      left.appendChild(el("div", "cr-note",
        "Nobody at the front signs a rookie. Beat the car you are given and the offers improve."));
      const grid = el("div", "cr-teamgrid");
      for (const t of starterTeams()) {
        const b = el("button", `cr-teamtile${draft.teamId === t.id ? " active" : ""}`);
        Dom.paintPressed(b, draft.teamId === t.id);
        const sw = el("span", "cr-teamtile-sw");
        sw.style.background = G.cssCol(Teams.ink(t));
        sw.style.borderColor = G.cssCol(t.color2);
        // Salary is a function of tier, so the four tier-3 teams all offer the
        // same number and a salary-only line reads as a bug. The car rating is
        // what actually separates them, and it is the thing you are choosing.
        const car = Math.round((t.stats.speed + t.stats.accel + t.stats.cornering + t.stats.braking) / 4);
        b.append(sw, el("span", "cr-teamtile-name", t.name),
          el("span", "cr-teamtile-meta",
            `${t.engine} · CAR ${car} · ${I18n.n(Career.salaryFor(t, 30))} cr / round`));
        b.onclick = () => {
          // Keep the pressed tile and its focus in place when the choice is unchanged.
          if (draft.teamId === t.id) return;
          draft.teamId = t.id;
          rebuild();
          if (G.soundOn) GameAudio.uiTick();
        };
        grid.appendChild(b);
      }
      left.appendChild(grid);
    }

    if (draft.flavour === "myteam") {
      left.appendChild(head("YOUR SECOND DRIVER"));
      left.appendChild(el("div", "cr-note",
        "You own the team and drive one of its two cars. The other seat is a hire, "
        + "and you pay their salary every round out of the same balance that "
        + "develops the car — a quick team-mate costs you upgrades."));
      const list = el("div", "cr-teamgrid");
      for (const a of Career.freeAgents()) {
        const b = el("button", `cr-teamtile${draft.hire === a.code ? " active" : ""}`);
        Dom.paintPressed(b, draft.hire === a.code);
        const sw = el("span", "cr-teamtile-sw");
        // Their pace, asked the way the race asks (driverSkill passes the TEAM's
        // tier, a custom team's is 2; DriverRatings.HIRES makes the answer the
        // same whatever tier), so the number on the tile is the number you get.
        const custom = teamById("custom");
        const r = DriverRatings.get(a.code, custom ? custom.tier : 2);
        sw.style.background = G.cssCol([0.2 + r.pace / 200, 0.5, 0.9 - r.pace / 300]);
        b.append(sw, el("span", "cr-teamtile-name", a.name),
          el("span", "cr-teamtile-meta",
            `PACE ${r.pace} · CRAFT ${r.craft} · ${I18n.n(a.ask)} cr / round`));
        b.onclick = () => { draft.hire = a.code; rebuild(); if (G.soundOn) GameAudio.uiTick(); };
        list.appendChild(b);
      }
      left.appendChild(list);
    }

    right.appendChild(head(draft.flavour === "myteam" ? "TEAM PRINCIPAL" : "YOUR DRIVER"));
    const form = el("div", "cr-form");
    const err = ctx.fieldErr() || {};
    const addField = (label, value, maxlen, onInput, type, errKey) => {
      const wrap = el("label", "cr-field");
      wrap.appendChild(el("span", "cr-field-lbl", label));
      const input = document.createElement("input");
      input.type = type || "text";
      input.value = value;
      input.setAttribute("aria-label", label);
      if (maxlen) input.maxLength = maxlen;
      input.className = "cr-input";
      const msg = errKey && err[errKey];
      if (msg) input.setAttribute("aria-invalid", "true");
      input.oninput = () => {
        onInput(input.value);
        const live = errKey && ctx.fieldErr();
        if (live) delete live[errKey];
      };
      wrap.appendChild(input);
      if (msg) {
        const note = el("div", "cr-note", msg), group = el("div");
        note.id = `cr-error-${errKey}`;
        input.setAttribute("aria-describedby", note.id);
        note.setAttribute("role", "alert");
        group.append(wrap, note); // Keep the description outside the input's label.
        form.appendChild(group);
      } else form.appendChild(wrap);
      return input;
    };
    addField("NAME", draft.name, 22, (v) => { draft.name = v; }, "text", "name");
    addField("CODE", draft.code, 3, (v) => { draft.code = v.toUpperCase(); }, "text", "code");
    const numIn = addField("NUMBER", draft.num == null || Number.isNaN(draft.num) ? "" : String(draft.num), 2, (v) => {
      const t = String(v).trim();
      if (!t) { draft.num = null; return; }
      // Read the whole numeric value: parseInt turned 1e2 and 1.5 into 1,
      // bypassing draftErrors' integer/range gate. Integral 1e1 means 10.
      const n = Number(t);
      draft.num = Number.isFinite(n) ? n : null;
    }, "number", "num");
    numIn.min = "1"; numIn.max = "99";
    right.appendChild(form);

    if (draft.flavour === "driver") {
      const team = teamById(draft.teamId);
      if (team) {
        right.appendChild(head("THE SEAT"));
        const seats = el("div", "cr-seats");
        team.drivers.forEach((d, i) => {
          const b = el("button", `cr-seat${draft.seat === i ? " active" : ""}`);
          Dom.paintPressed(b, draft.seat === i);
          b.append(el("span", "cr-seat-role", i === 0 ? "LEAD SEAT" : "SECOND SEAT"),
            el("span", "cr-seat-who", `replaces ${d.name}`));
          b.onclick = () => { draft.seat = i; rebuild(); if (G.soundOn) GameAudio.uiTick(); };
          seats.appendChild(b);
        });
        right.appendChild(seats);
        const mate = team.drivers[draft.seat === 0 ? 1 : 0];
        if (mate) right.appendChild(el("div", "cr-note",
          `Your team-mate will be ${mate.name}. Most of your race objectives are measured against them.`));

        right.appendChild(head("YOUR PROMISE"));
        right.appendChild(el("div", "cr-note",
          "Tell them where you will finish this season. A bolder promise pays more "
          + "reputation when you keep it and costs more when you miss — and reputation "
          + "is what decides which seats will talk to you next winter."));
        right.appendChild(ambitionPicker(G, draft.amb, (i) => { draft.amb = i; rebuild(); }));
      }
    }

    // THE CALENDAR every season of this save races (Career.start stamps it as
    // calSet): the real 2026 season by default, the original 24-round list on request.
    right.appendChild(head("CALENDAR"));
    const cals = el("div", "cr-seats");
    const realN = typeof SeasonCal !== "undefined" && SeasonCal.presetIds ? SeasonCal.presetIds("real2026").length : 0;
    for (const [id, label, who] of [
      ["real2026", "2026 REAL", `${realN} rounds, as the 2026 season ran`],
      ["24", "24-ROUND", `${Tracks.SEASON.length} rounds, the original Apex 26 calendar`],
    ]) {
      if (id === "real2026" && (!realN || realN !== SeasonCal.REAL_2026.length)) continue;   // whole, or not offered
      const on = (draft.calendar === "24" ? "24" : "real2026") === id;
      const b = el("button", `cr-seat${on ? " active" : ""}`);
      b.type = "button";
      Dom.paintPressed(b, on);
      b.append(el("span", "cr-seat-role", label), el("span", "cr-seat-who", who));
      b.onclick = () => { draft.calendar = id; rebuild(); if (G.soundOn) GameAudio.uiTick(); };
      cals.appendChild(b);
    }
    right.appendChild(cals);

    right.appendChild(head("BEFORE YOU START"));
    const learn = el("button", "cr-card cr-record");
    learn.id = "cr-learn";
    const learnCopy = CareerGuide.CARD[draft.flavour === "myteam" ? "myteam" : "driver"]; // #12467 D1
    learn.append(el("span", "cr-record-line", learnCopy.line), el("span", "cr-record-cta", learnCopy.cta));
    learn.onclick = () => { if (G.soundOn) GameAudio.uiSelect(); openGuide(draft.flavour); };
    right.appendChild(learn);
  }

  return Object.freeze({ ambitionPicker, build, draftErrors });
})();
