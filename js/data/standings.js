const DataStandings = (function () {
  "use strict";

  function create({ el, emptyMsg, teamChip, findTeam, cssColor }) {
    // A row's team colour goes out as --row-team so the stylesheet owns HOW it
    // is used (edge bar; the leader row mixes it down to 16%) and a row with no
    // matching team falls back to `transparent` without a JS branch.
    function rowTeam(row, teamName) {
      const t = findTeam(teamName);
      if (!t || !t.color) return;
      row.style.setProperty("--row-team", cssColor(DataTabUtils.teamShade(t.color, t)));
    }

    // `name` can be null independently of `code` (api.js maps both from
    // possibly-absent fields), so guard the .slice fallback — a nameless,
    // codeless entry must not throw and blank the whole STANDINGS tab.
    const abbr = (d) => d.code || (d.name ? d.name.slice(0, 3).toUpperCase() : "—");

    // Points gap to the leader. Every row gets the cell so the points column lines up (P1 sat
    // ~36 px off it, #14168); no gap (P1, tied on points: never "−0") is an empty, hidden cell.
    function gapSpan(leaderPts, s) {
      if (leaderPts === null || s.pos === 1 || !(leaderPts > s.points)) {
        const blank = el("span", "dh-gap", "");
        blank.setAttribute("aria-hidden", "true");
        return blank;
      }
      return el("span", "dh-gap", `−${leaderPts - s.points}`);
    }

    function posText(pos) { return pos != null ? pos : "—"; }

    // `tag` labels a table that is not this year's ("LAST SEASON · 2025 FINAL").
    function driverRows(drivers, tag) {
      const sec = el("div", "dh-standings-col");
      sec.dataset.hubPart = "drivers";
      sec.appendChild(el("h3", "dh-section", tag ? "DRIVERS — " + tag : "DRIVERS"));
      if (!drivers.length) {
        sec.appendChild(emptyMsg("No driver standings yet — season hasn't started."));
        return sec;
      }
      const leaderPts = drivers[0].pos === 1 ? drivers[0].points : null;
      for (const s of drivers) {
        const row = el("div", "dh-row");
        rowTeam(row, s.team);
        if (s.pos === 1) row.classList.add("dh-row-lead");
        row.appendChild(el("span", "dh-pos", posText(s.pos)));
        row.appendChild(teamChip(s.code, s.team));
        row.appendChild(el("span", "dh-name", s.name || "—"));
        if (s.wins > 0) row.appendChild(el("span", "dh-wins", `${s.wins}W`));
        row.appendChild(el("span", "dh-pts", s.points));
        row.appendChild(gapSpan(leaderPts, s));
        sec.appendChild(row);
      }
      return sec;
    }

    // #15792: the feed's driver points are whole-season totals, so points scored for
    // an earlier team (and any other driver or penalty) make them differ from the
    // constructor's total. The share bar is drawn only when the two add up to it.
    function h2hBar(d1, d2, teamPoints) {
      const shares = d1.points + d2.points === teamPoints;
      const h2hWrap = el("div", "dh-h2h-wrap");
      h2hWrap.appendChild(el("div", "dh-lr-meta", shares ? "CURRENT DRIVERS’ SEASON POINTS"
        : "CURRENT DRIVERS’ SEASON POINTS, ALL TEAMS — NOT THE TEAM TOTAL"));
      if (shares) {
        const h2h = el("div", "dh-h2h-bar");
        for (const [d, cls] of [[d1, "dh-h2h-fill"], [d2, "dh-h2h-fill dh-h2h-alt"]]) {
          const fill = el("div", cls);
          fill.style.width = `${(d.points / teamPoints) * 100}%`;
          fill.title = `${d.code || d.name || "—"}: ${d.points} pts`;
          h2h.appendChild(fill);
        }
        h2hWrap.appendChild(h2h);
      }

      const labels = el("div", "dh-h2h-labels");
      labels.appendChild(el("span", null, `${abbr(d1)} ${d1.points}`));
      labels.appendChild(el("span", null, `${abbr(d2)} ${d2.points}`));
      h2hWrap.appendChild(labels);
      return h2hWrap;
    }

    function constructorRows(cons, drivers, tag) {
      const sec = el("div", "dh-standings-col");
      sec.dataset.hubPart = "constructors";
      sec.appendChild(el("h3", "dh-section", tag ? "CONSTRUCTORS — " + tag : "CONSTRUCTORS"));
      if (!cons.length) {
        sec.appendChild(emptyMsg("No constructor standings yet."));
        return sec;
      }
      const teamDrivers = new Map();
      for (const d of drivers) {
        if (!d.team) continue;
        if (!teamDrivers.has(d.team)) teamDrivers.set(d.team, []);
        teamDrivers.get(d.team).push(d);
      }

      const leaderPts = cons[0].pos === 1 ? cons[0].points : null;
      for (const s of cons) {
        const row = el("div", "dh-row dh-row-cons");
        rowTeam(row, s.name);
        if (s.pos === 1) row.classList.add("dh-row-lead");

        const mainInfo = el("div", "dh-cons-main");
        mainInfo.appendChild(el("span", "dh-pos", posText(s.pos)));
        const ct = findTeam(s.name);
        mainInfo.appendChild(teamChip(ct ? ct.short : (s.name ? s.name.slice(0, 3).toUpperCase() : "?"), s.name));
        mainInfo.appendChild(el("span", "dh-name", s.name || "—"));
        if (s.wins > 0) mainInfo.appendChild(el("span", "dh-wins", `${s.wins}W`));
        mainInfo.appendChild(el("span", "dh-pts", s.points));
        mainInfo.appendChild(gapSpan(leaderPts, s));
        row.appendChild(mainInfo);

        const myDrivers = teamDrivers.get(s.name) || [];
        if (myDrivers.length >= 2 && s.points > 0) {
          myDrivers.sort((a, b) => b.points - a.points);
          row.appendChild(h2hBar(myDrivers[0], myDrivers[1], s.points));
        }

        sec.appendChild(row);
      }
      return sec;
    }

    const both = (year) => Promise.all([F1API.driverStandings(year), F1API.constructorStandings(year)])
      .then((res) => ({ drivers: res[0] || [], cons: res[1] || [], year }));
    const any = (t) => t.drivers.length > 0 || t.cons.length > 0;

    // FROM JANUARY TO THE OPENER the current year has no table (api.js reads
    // the year off the clock), and the tab read "season hasn't started" for
    // ten weeks. Then the FINAL table of last season is the useful answer —
    // labelled as such on both headings, never passed off as this year's. A
    // failed fallback fetch leaves the empty current table as it was.
    function loadStandings() {
      return both().then((cur) => {
        const y = F1API.season ? +F1API.season() : NaN;
        if (any(cur) || !(y > 1950)) return cur;
        return both(y - 1).then((prev) => (any(prev) ? prev : cur), (err) => {
          if (err && err.cancelled) throw err;   // not an answer: the hub loads the tab again (#16185)
          return cur;
        });
      }).then((t) => {
        const tag = t.year != null ? "LAST SEASON · " + t.year + " FINAL" : "";
        const wrap = el("div", "dh-tabbody dh-standings");
        wrap.appendChild(driverRows(t.drivers, tag));
        wrap.appendChild(constructorRows(t.cons, t.drivers, tag));
        // Last season's final table stands in until the opener: re-ask soon (hunt #5694 B5).
        if (t.year != null) wrap.nextFlipAt = Date.now() + 30 * 60 * 1000;
        // This year's table goes stale at New Year: rebuild at the next local 1 Jan (#11370 D3).
        else wrap.nextFlipAt = new Date(new Date().getFullYear() + 1, 0, 1).getTime();
        return wrap;
      });
    }
    return { loadStandings };
  }
  return { create };
})();
Object.freeze(DataStandings);
