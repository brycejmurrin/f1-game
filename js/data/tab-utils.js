/* Apex 26 — shared Data Hub driver colors, lane identity counts, the OpenF1 live-window test and the hub's DOM helpers. */
const DataTabUtils = (function () {
  "use strict";

  const TEAM_KEYS = [
    ["racing bulls", "RB"], ["rb f1", "RB"], ["visa", "RB"], ["alphatauri", "RB"],
    ["red bull", "RBR"],
    ["mercedes", "MER"],
    ["ferrari", "FER"],
    ["mclaren", "MCL"],
    ["alpine", "ALP"],
    ["haas", "HAA"],
    ["williams", "WIL"],
    ["audi", "AUD"], ["sauber", "AUD"], ["alfa romeo", "AUD"],   // Sauber raced as Alfa Romeo to 2023
    ["aston", "AMR"],
    ["cadillac", "CAD"]
  ];

  function findTeam(apiName) {
    if (!apiName || typeof Teams === "undefined" || !Teams.LIST) return null;
    let n = String(apiName).trim().toLowerCase();
    if (n === "rb") n = "racing bulls";   // OpenF1's 2024 name: whole-name only, "rb" sits inside other words
    for (let i = 0; i < TEAM_KEYS.length; i++) {
      if (n.indexOf(TEAM_KEYS[i][0]) !== -1) {
        for (let j = 0; j < Teams.LIST.length; j++) {
          if (Teams.LIST[j].short === TEAM_KEYS[i][1]) return Teams.LIST[j];
        }
      }
    }
    return null;
  }

  const NO_TEAM = [128 / 255, 128 / 255, 128 / 255];   // fallback grey
  function cssColor(c) {
    if (!c) return cssColor(NO_TEAM);
    return "rgb(" + Math.round(c[0] * 255) + "," + Math.round(c[1] * 255) + "," + Math.round(c[2] * 255) + ")";
  }

  // #15796: black or white, whichever has more WCAG contrast on the fill: at least 4.58:1 on any colour.
  function textColorOn(c) {
    const [r, g, b] = (c || NO_TEAM).map(function (v) {
      const u = Math.round(v * 255) / 255;
      return u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4);
    });
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return (lum + 0.05) / 0.05 > 1.05 / (lum + 0.05) ? "#000" : "#fff";
  }

  // Callers choose their existing missing-team fallback (LIVE: null;
  // TELEMETRY: gray). OpenF1's unprefixed six-digit color takes precedence.
  function driverColor(d, findTeam, fallback) {
    if (d && d.color && /^[0-9a-fA-F]{6}$/.test(d.color)) {
      return [parseInt(d.color.slice(0, 2), 16) / 255,
              parseInt(d.color.slice(2, 4), 16) / 255,
              parseInt(d.color.slice(4, 6), 16) / 255];
    }
    const team = findTeam(d && d.team);
    return team ? team.color : fallback;
  }

  // A near-black team colour (luminance < 0.10) reads as a hole on the dark
  // hub panel: swap in the team's second colour when it has one. One rule for
  // STANDINGS' row bar and LIVE's code chip (Bryce's pick, #7422 row 4).
  function teamShade(color, team) {
    if (!color || !team || !team.color2) return color;
    const lum = 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2];
    return lum < 0.10 ? team.color2 : color;
  }

  function countsByDriver(entries) {
    const counts = {};
    entries.forEach(function (entry) {
      counts[entry.d.num] = (counts[entry.d.num] || 0) + 1;
    });
    return counts;
  }

  // Save a Blob: NativeDownload when viable, else an <a download> click; revoke after 4 s (#7932).
  async function saveBlob(blob, name) {
    if (typeof NativeDownload !== "undefined" && NativeDownload.viable()) return void await NativeDownload.saveBlob(blob, name);
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  // num -> driver for one tab's roster; rows without a number are skipped.
  function driverIndex(drivers) {
    const byNum = {};
    (drivers || []).forEach(function (d) { if (d && d.num != null) byNum[d.num] = d; });
    return byNum;
  }

  // The code chip text: code, else "#num", else a dash. A null or undefined number both mean "none"
  // (live.js tested `!= null`, results.js `!== null`; rows carry null, so one rule serves both).
  function driverLabel(d, num) {
    return (d && d.code) || (num != null ? "#" + num : "—");
  }

  // Canvas backing-store ratio: zoom x devicePixelRatio, capped (replay 2, telemetry view 3) and floored.
  function canvasRatio(zoom, cap, floor) {
    return Math.min(cap, Math.max(floor || 0, (zoom || 1) * (window.devicePixelRatio || 1)));
  }

  // Stale-copy tracking: mark before a load, since() after it names the oldest stale copy used (or null).
  // Absent F1API or hand-made stubs without staleMark/staleSince track nothing.
  function staleTracker() {
    const api = typeof F1API !== "undefined" && F1API && typeof F1API.staleMark === "function" && typeof F1API.staleSince === "function" ? F1API : null;
    const mark = api ? api.staleMark() : 0;
    return { since: function () { return api ? api.staleSince(mark) : null; } };
  }

  // OpenF1's live window pad (30 min either side of a session, https://openf1.org/ FAQ) and the
  // length a race is allowed when no end is known (4 h, red flags included): live.js sessionStatus
  // and schedule.js NEXT read these one copies (#7932 member 3).
  const LIVE_PAD_MS = 30 * 60 * 1000;
  const RACE_MS = 4 * 3600 * 1000;

  // A second lane with the same car number shows its session; one lane does not.
  function sessionSuffix(counts, num, sessionLabel) {
    return counts && counts[num] > 1 && sessionLabel ? " " + sessionLabel : "";
  }

  // OPENF1'S LIVE WINDOW. The free tier refuses requests from 30 minutes
  // before a session until 30 minutes after it ends ("Data is considered live
  // from 30 minutes before a session starts until 30 minutes after it ends",
  // https://openf1.org/ FAQ). The refusal is HTTP 401/403, and the status is
  // the signal — js/data/api-transport.js keeps it on every wrapped error and
  // replaces the message with the server's `detail`, so text is not.
  function liveLockout(err) {
    const status = err && err.status;
    return status === 401 || status === 403;
  }
  const LOCKOUT_TITLE = "LIVE SESSION IN PROGRESS";
  const LOCKOUT_MSG = "OpenF1's free feed pauses from 30 minutes before a session until 30 minutes after it ends. " +
    "Sessions already loaded on this device still open; live timing returns after the session.";

  // OpenF1's feed starts in 2023. One season list, newest first, for the session picker and
  // EXPORT (#11694 S3). Per call, not at boot: a tab left open across New Year rolls over.
  const OPENF1_FIRST_YEAR = 2023;
  function openf1Years() {
    const out = [];
    for (let y = Math.max(new Date().getFullYear(), OPENF1_FIRST_YEAR); y >= OPENF1_FIRST_YEAR; y--) out.push(y);
    return out;
  }

  // THE HUB'S DOM HELPERS (#7932 member 1, moved from hub.js). Dom.el resolves per call: Dom
  // (js/ui/dom.js) is in the eager shell, and test harnesses that never paint need no stub.
  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function fmtDateTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return I18n.date(d, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }

  function teamChip(code, teamName) {
    const t = findTeam(teamName);
    const chip = Dom.el("span", "dh-codechip", code || "—");
    const col = t ? t.color : null;
    chip.style.background = cssColor(col);
    chip.style.color = textColorOn(col);
    return chip;
  }

  // role=status: the load / error state is announced to a screen reader
  // (polite live region) instead of the tab silently going blank.
  function spinner() {
    const w = Dom.el("div", "dh-loading");
    w.setAttribute("role", "status");
    w.appendChild(Dom.el("div", "dh-spinner"));
    w.appendChild(Dom.el("div", "dh-loading-text", "LOADING"));
    return w;
  }

  // OpenF1's live window refused the session read (ensureSession fell back to
  // the cached picker): the card above a session tab says why, keyed on
  // err.status (liveLockout), not on the server's wording.
  function lockoutBlock() {
    const w = Dom.el("div", "dh-error");
    w.setAttribute("role", "status");
    w.dataset.reason = "live-auth";
    const titleEl = Dom.el("div", "dh-error-msg", LOCKOUT_TITLE);
    titleEl.dataset.role = "title";
    w.appendChild(titleEl);
    w.appendChild(Dom.el("div", "dh-error-msg", LOCKOUT_MSG));
    return w;
  }

  return { findTeam, cssColor, textColorOn, driverColor, teamShade, countsByDriver, saveBlob, driverIndex, driverLabel, canvasRatio, staleTracker, LIVE_PAD_MS, RACE_MS, sessionSuffix, liveLockout, LOCKOUT_TITLE, LOCKOUT_MSG, openf1Years,
    clear, fmtDateTime, teamChip, spinner, lockoutBlock };
})();
Object.freeze(DataTabUtils);
