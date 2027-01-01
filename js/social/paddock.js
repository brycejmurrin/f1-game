/* Paddock: no-login mini-league via #paddock= links and compact APXP1 daily result codes. Local honour-system tables only. */
"use strict";

const Paddock = (function () {
  const STORE_KEY = "paddock.v1";
  const LINK_MAGIC = "APXP0";
  const RESULT_MAGIC = "APXP1";
  const MAX_NAME = 32;
  const MAX_TAG = 8;
  const CORRUPT = Object.freeze({ ok: false, reason: "corrupt" });
  const NOT_JOINED = Object.freeze({ ok: false, reason: "not-joined" });

  const MEDAL_TO = Object.freeze({ gold: "g", silver: "s", bronze: "b", platinum: "p" });
  const MEDAL_FROM = Object.freeze({ g: "gold", s: "silver", b: "bronze", p: "platinum" });

  // C0/C1 and bidi format chars; ZWSP/ZWNJ but not U+200D ZWJ (emoji joiner). #16310
  const CTRL = /[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
  function cleanName(text) {
    const s = String(text || "").replace(CTRL, "").replace(/\s+/g, " ").trim();
    return Array.from(s).slice(0, MAX_NAME).join("");
  }
  function nameTag(name) {
    return cleanName(name).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, MAX_TAG) || "DRV";
  }
  function validDay(day) {
    return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day);
  }
  function dayToCompact(day) {
    return validDay(day) ? day.replace(/-/g, "") : null;
  }
  function dayFromCompact(compact) {
    return typeof compact === "string" && /^\d{8}$/.test(compact)
      ? compact.slice(0, 4) + "-" + compact.slice(4, 6) + "-" + compact.slice(6) : null;
  }
  function leagueId(leagueName) {
    const raw = Hash32.fnv1a("paddock:id:" + cleanName(leagueName) + ":" + (Date.now() & 0xfffffff)).toString(36);
    const id = raw.replace(/[^a-z0-9]/gi, "").toLowerCase();
    return (id.slice(0, 8) || "pad1").padEnd(6, "0");
  }
  function memberIdFor(league, displayName) {
    // padStart: a small hash is 1-3 base-36 chars, and decodeResult needs 4-8; ids of 4+ chars stay as they were.
    return Hash32.fnv1a(league + ":member:" + cleanName(displayName).toUpperCase()).toString(36).slice(0, 6).padStart(4, "0");
  }
  function medalChar(medal) {
    return medal && MEDAL_TO[medal] ? MEDAL_TO[medal] : "-";
  }
  function medalFromChar(c) {
    return MEDAL_FROM[c] || null;
  }
  function ghostShort(hash) {
    const s = String(hash || "");
    return /^[a-z0-9]+$/i.test(s) ? s.slice(0, 6).toLowerCase() : "0";
  }
  function shareBase() {
    try {
      return (typeof Native !== "undefined" && Native.shareBase ? Native.shareBase() : location.origin + location.pathname);
    } catch (_) { return ""; }
  }
  function paddockUrl(code) {
    const base = shareBase();
    return base ? base + "#paddock=" + encodeURIComponent(code) : null;
  }

  function emptyRoot() {
    return { v: 1, leagues: {}, active: null };
  }
  function read(store) {
    const raw = store && store.get ? store.get(STORE_KEY, null) : null;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyRoot();
    const leagues = raw.leagues && typeof raw.leagues === "object" && !Array.isArray(raw.leagues) ? raw.leagues : {};
    return { v: 1, leagues, active: typeof raw.active === "string" ? raw.active : null };
  }
  function write(store, data) {
    if (!store || !store.set) return false;
    store.set(STORE_KEY, data);
    return true;
  }

  function normalizeLeague(row, id, fallbackName) {
    if (!row || typeof row !== "object" || Array.isArray(row)) row = {};
    const name = cleanName(row.name || fallbackName || id);
    const membersRaw = row.members && typeof row.members === "object" && !Array.isArray(row.members) ? row.members : {};
    const members = {};
    for (const key of Object.keys(membersRaw)) {
      const m = membersRaw[key];
      members[key] = m && typeof m === "object" && !Array.isArray(m)
        ? Object.assign({}, m, { name: cleanName(m.name || key) }) : m;
    }
    const posts = row.posts && typeof row.posts === "object" && !Array.isArray(row.posts) ? row.posts : {};
    const selfId = typeof row.selfId === "string" ? row.selfId : null;
    const selfName = cleanName(row.selfName || "");
    return { id, name, members, posts, selfId, selfName };
  }

  function encodeLink(leagueId, leagueName) {
    const id = String(leagueId || "").trim().toLowerCase();
    const name = cleanName(leagueName);
    if (!id || id.length > 12 || !name) return CORRUPT;
    // The tag alone is the old two-field code. Any other name rides whole in a third field, URI-encoded:
    // codeFromInput strips spaces, "~" is the separator, encodeURIComponent throws on half an emoji, and a
    // chat app may drop punctuation it leaves bare from the end of a tapped link.
    const tag = nameTag(name);
    const full = name === tag ? "" : encodeURIComponent(name.replace(/[\uD800-\uDFFF]/gu, ""))
      .replace(/[~.!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
    const code = LINK_MAGIC + ".l." + id + "~" + tag + (full ? "~" + full : "");
    return { ok: true, kind: "link", code, url: paddockUrl(code), leagueId: id, name };
  }
  function decodeLink(code) {
    const raw = String(code || "").trim();
    const m = new RegExp("^" + LINK_MAGIC + "\\.l\\.([a-z0-9]{4,12})~([A-Z0-9]{1," + MAX_TAG + "})(?:~([^~]+))?$").exec(raw);
    if (!m) return CORRUPT;
    let name = "";
    try { name = cleanName(decodeURIComponent(m[3] || "")); } catch (_) { /* a mangled name still joins under its tag */ }
    return { ok: true, kind: "link", code: raw, leagueId: m[1], nameTag: m[2], name: name || m[2] };
  }

  function encodeResult(payload) {
    const day = payload && payload.day;
    const league = payload && payload.leagueId;
    const member = payload && payload.memberId;
    const time = payload && payload.time;
    if (!validDay(day) || !league || !member || !(time > 0) || !Number.isFinite(time)) return CORRUPT;
    const ms = Math.round(time * 1000);
    if (ms <= 0 || ms >= 3600000) return CORRUPT;
    const compact = RESULT_MAGIC + ".r." + [
      dayToCompact(day), league, member, String(ms),
      medalChar(payload.medal), ghostShort(payload.ghostHash), nameTag(payload.memberName || ""),
    ].join("~");
    return { ok: true, kind: "result", code: compact, leagueId: league, memberId: member, day };
  }

  function decodeResult(code) {
    const raw = String(code || "").trim().replace(/\s+/g, "");
    const m = new RegExp("^" + RESULT_MAGIC + "\\.r\\.(\\d{8})~([a-z0-9]{4,12})~([a-z0-9]{4,8})~(\\d{1,7})~([gsbp-])~([a-z0-9]{1,6})~?([A-Z0-9]{0," + MAX_TAG + "})?$").exec(raw);
    if (!m) return CORRUPT;
    const day = dayFromCompact(m[1]);
    const ms = Number(m[4]);
    if (!day || !(ms > 0) || ms >= 3600000) return CORRUPT;
    return {
      ok: true, kind: "result", day, leagueId: m[2], memberId: m[3],
      time: ms / 1000, medal: medalFromChar(m[5]), ghostHash: m[6], nameTag: m[7] || "",
    };
  }

  function codeFromInput(value) {
    let input = String(value || "").trim();
    if (!input) return null;
    const hash = input.match(/(?:^|[#&])paddock=([^&]+)/);
    if (hash) {
      try { input = decodeURIComponent(hash[1]); }
      catch (_) { return null; }
    }
    input = input.replace(/\s+/g, "");
    if (input.startsWith(LINK_MAGIC) || input.startsWith(RESULT_MAGIC)) return input;
    return null;
  }

  function decode(value) {
    const code = codeFromInput(value);
    if (!code) return CORRUPT;
    if (code.startsWith(LINK_MAGIC)) return decodeLink(code);
    if (code.startsWith(RESULT_MAGIC)) return decodeResult(code);
    return CORRUPT;
  }

  function ensureMember(league, memberId, displayName) {
    if (!league.members[memberId]) {
      league.members[memberId] = { name: cleanName(displayName || league.members[memberId]?.name || "Driver"), joined: Date.now() };
    } else if (displayName) league.members[memberId].name = cleanName(displayName);
  }

  function createLeague(store, leagueName, selfDisplayName) {
    const name = cleanName(leagueName);
    const selfName = cleanName(selfDisplayName);
    if (!name || !selfName) return CORRUPT;
    const id = leagueId(name);
    const root = read(store);
    const selfId = memberIdFor(id, selfName);
    root.leagues[id] = normalizeLeague({
      name, selfId, selfName,
      members: { [selfId]: { name: selfName, joined: Date.now() } },
      posts: {},
    }, id, name);
    root.active = id;
    write(store, root);
    const link = encodeLink(id, name);
    return link.ok ? { ok: true, league: root.leagues[id], link } : CORRUPT;
  }

  function joinLeague(store, linkDecoded, selfDisplayName) {
    if (!linkDecoded || !linkDecoded.ok || linkDecoded.kind !== "link") return CORRUPT;
    const selfName = cleanName(selfDisplayName);
    if (!selfName) return CORRUPT;
    const root = read(store);
    const row = normalizeLeague(root.leagues[linkDecoded.leagueId], linkDecoded.leagueId, linkDecoded.name || linkDecoded.nameTag);
    const selfId = memberIdFor(row.id, selfName);
    ensureMember(row, selfId, selfName);
    row.selfId = selfId;
    row.selfName = selfName;
    root.leagues[row.id] = row;
    root.active = row.id;
    write(store, root);
    return { ok: true, league: row };
  }

  function applyResult(store, resultDecoded) {
    if (!resultDecoded || !resultDecoded.ok || resultDecoded.kind !== "result") return resultDecoded || CORRUPT;
    const root = read(store);
    const league = root.leagues[resultDecoded.leagueId];
    // Only a league this player joined takes results: a stranger's code must not add a stub league
    // (selfId null) or replace the active one (#13763 review).
    if (!league || !league.selfId) return NOT_JOINED;
    if (!league.members[resultDecoded.memberId]) {
      ensureMember(league, resultDecoded.memberId, resultDecoded.nameTag || "Driver");
    }
    const day = resultDecoded.day;
    const dayPosts = league.posts[day] || (league.posts[day] = {});
    const prev = dayPosts[resultDecoded.memberId];
    if (prev && prev.time <= resultDecoded.time) {
      return { ok: true, kind: "result", skipped: "slower-or-tie", league };
    }
    dayPosts[resultDecoded.memberId] = {
      time: resultDecoded.time,
      medal: resultDecoded.medal,
      gh: resultDecoded.ghostHash,
      at: Date.now(),
    };
    root.active = league.id;
    write(store, root);
    return { ok: true, kind: "result", league };
  }

  function importCode(store, value) {
    const decoded = decode(value);
    if (!decoded.ok) return decoded;
    if (decoded.kind === "link") return { ok: false, reason: "needs-display-name", link: decoded };
    return applyResult(store, decoded);
  }

  function pointsForDay(dayPosts) {
    const entries = Object.entries(dayPosts || {}).filter(([, row]) => row && row.time > 0);
    entries.sort((a, b) => a[1].time - b[1].time);
    const n = entries.length;
    const out = {};
    entries.forEach(([mid, row], i) => { out[mid] = { time: row.time, points: n - i }; });
    return out;
  }

  function weekOf(day) {
    return typeof DailyChallenge !== "undefined" && DailyChallenge.weekKey
      ? DailyChallenge.weekKey(new Date(day + "T12:00:00"))
      : day.slice(0, 7);
  }
  function seasonOf(day) {
    return day.slice(0, 4);
  }

  function standings(league, scope, refDay) {
    const day = validDay(refDay) ? refDay : (typeof DailyChallenge !== "undefined" ? DailyChallenge.dayKey() : "1970-01-01");
    const targetWeek = weekOf(day);
    const targetSeason = seasonOf(day);
    const totals = {};
    for (const [d, posts] of Object.entries(league.posts || {})) {
      if (!validDay(d)) continue;
      if (scope === "week" && weekOf(d) !== targetWeek) continue;
      if (scope === "season" && seasonOf(d) !== targetSeason) continue;
      const pts = pointsForDay(posts);
      for (const [mid, row] of Object.entries(pts)) {
        totals[mid] = (totals[mid] || 0) + row.points;
      }
    }
    return Object.entries(totals)
      .map(([memberId, points]) => ({
        memberId,
        name: league.members[memberId]?.name || memberId,
        points,
      }))
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  }

  function postedTodayNudge(league, day) {
    const members = Object.keys(league.members || {}).length;
    const posted = Object.keys((league.posts && league.posts[day]) || {}).length;
    return { posted, members, label: I18n.t("paddock.postedToday", { posted: I18n.n(posted), members: I18n.n(members) }, "{posted} of {members} posted today") };
  }

  function activeLeague(store) {
    const root = read(store);
    const id = root.active;
    if (!id || !root.leagues[id]) return null;
    return normalizeLeague(root.leagues[id], id);
  }

  function buildDailyResult(store, G, ghost) {
    const league = activeLeague(store);
    if (!league || !league.selfId || !G?.daily?.shareResult) return CORRUPT;
    const result = G.daily.shareResult();
    if (!result || !(result.best > 0)) return { ok: false, reason: "no-lap" };
    const gh = ghost && ghost.time > 0
      ? Hash32.fnv1a(result.day + ":" + result.track + ":" + ghost.time).toString(36).slice(0, 6)
      : Hash32.fnv1a(result.day + ":" + result.best).toString(36).slice(0, 6);
    return encodeResult({
      day: result.day,
      leagueId: league.id,
      memberId: league.selfId,
      memberName: league.selfName,
      time: result.best,
      medal: result.medal,
      ghostHash: gh,
    });
  }

  function hashFromLocation(hash) {
    const m = String(hash || "").match(/(?:^#|&)paddock=([^&]+)/);
    return m ? m[1] : null;
  }

  function stripHash() {
    try {
      const url = new URL(location.href);
      const next = String(url.hash || "").replace(/&?paddock=[^&]*/g, "").replace(/^#&/, "#").replace(/^#$/, "");
      url.hash = next === "#" ? "" : next;
      if (typeof history !== "undefined" && history.replaceState) history.replaceState(history.state, "", url.pathname + url.search + url.hash);
    } catch (_) { /* opaque */ }
  }

  // The invite on screen but not used yet. Its link stays in the URL, so a reload before JOIN offers it again.
  let stagedCode = null;
  function settleInvite() {
    if (!stagedCode) return;
    // A newer invite may have replaced the hash while the sheet was up: leave that one to be read next.
    const raw = hashFromLocation(typeof location !== "undefined" ? location.hash : "");
    if (raw && decode("#paddock=" + raw).code === stagedCode) stripHash();
    stagedCode = null;
  }

  async function consumeHash(store, hooks) {
    const raw = hashFromLocation(typeof location !== "undefined" ? location.hash : "");
    if (!raw) return null;
    const valid = hooks && hooks.valid ? hooks.valid : () => true;
    if (!valid()) return null;
    const decoded = decode("#paddock=" + raw);   // the prefix makes codeFromInput undo paddockUrl's encoding
    const isLink = decoded.ok && decoded.kind === "link";
    if (isLink && decoded.code === stagedCode) return null;   // every hash change lands here: do not reopen it
    const applied = isLink
      ? (hooks && hooks.onLink ? hooks.onLink(decoded) : joinLeague(store, decoded, hooks?.defaultName || "Friend"))
      : applyResult(store, decoded);
    if (applied && applied.reason === "needs-display-name") stagedCode = decoded.code;
    else stripHash();
    if (hooks && hooks.notify) hooks.notify(applied);
    return applied;
  }

  function create(store) {
    return {
      read: () => read(store),
      createLeague: (n, d) => createLeague(store, n, d),
      joinLeague: (link, d) => joinLeague(store, link, d),
      applyResult: (r) => applyResult(store, r),
      importCode: (v) => importCode(store, v),
      activeLeague: () => activeLeague(store),
      buildDailyResult: (G, ghost) => buildDailyResult(store, G, ghost),
      standings: (league, scope, day) => standings(league, scope, day),
      postedTodayNudge: (league, day) => postedTodayNudge(league, day),
      consumeHash: (h) => consumeHash(store, h),
    };
  }

  const Ui = (function () {
  let dialog = null, title = null, body = null, closeBtn = null;

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = Dom.el("dialog", "screen dim");
    dialog.id = "paddock-sheet";
    dialog.hidden = true;
    dialog.setAttribute("aria-labelledby", "paddock-sheet-title");
    dialog.setAttribute("data-esc-close", "paddock-close");
    // A platform close (Android back) skips the CLOSE button; a late event from an earlier close finds it open again.
    dialog.addEventListener("close", () => { if (!dialog.open) settleInvite(); });
    // Gamepad B sends a synthetic `cancel`, which no browser acts on: press CLOSE for it.
    dialog.addEventListener("cancel", (e) => { e.preventDefault(); document.getElementById("paddock-close")?.click(); });
    // Head / scrolling body / foot, as every other sheet: a phone reaches the whole form, and CLOSE never scrolls away (#15660).
    const sheet = Dom.el("div", "sheet"), head = Dom.el("div", "sheet-head"), foot = Dom.el("div", "sheet-foot");
    title = Dom.el("h2");
    title.id = "paddock-sheet-title";
    head.appendChild(title);
    body = Dom.el("div", "sheet-body pane");
    body.id = "paddock-body";
    closeBtn = Dom.el("button", "bigbtn alt");
    closeBtn.type = "button";
    closeBtn.id = "paddock-close";
    closeBtn.onclick = () => { settleInvite(); dialog.hidden = true; if (typeof dialog.close === "function") dialog.close(); };
    foot.appendChild(closeBtn);
    sheet.append(head, body, foot);
    dialog.appendChild(sheet);
    document.body.appendChild(dialog);
    return dialog;
  }

  function row(label, value) {
    const wrap = Dom.el("div", "res-row");
    wrap.append(Dom.el("strong", "", label), Dom.el("span", "", value));
    return wrap;
  }

  /** Why a code was refused, or that a good one changed nothing. "" when it was added, or is an invite to stage. */
  function resultNotice(res) {
    if (res.ok) return res.skipped ? I18n.t("paddock.timeKept", null, "Existing time kept: that lap is not faster.") : "";
    if (res.reason === "needs-display-name") return "";
    return res.reason === "not-joined" ? I18n.t("paddock.notJoined", null, "Join that league first: open its invite link.") : I18n.t("paddock.codeBad", null, "That code is incomplete or invalid.");
  }

  function standingRow(e, i) {
    return row(I18n.n(i + 1), I18n.t("paddock.standing", { name: e.name, points: I18n.n(e.points) }, "{name} · {points} pts"));
  }

  /** Paint again after a button press. That removes the pressed button, so focus moves to one in the new view. */
  function repaint(G, paddock, imported) {
    paint(G, paddock);
    const next = imported ? document.getElementById("paddock-import") : document.getElementById("paddock-copy");
    (next || document.getElementById("paddock-close")).focus();
    // Focus can scroll the league view past the status line above it.
    if (!imported) document.getElementById("paddock-status").scrollIntoView?.({ block: "nearest" });
  }

  function paint(G, paddock) {
    ensureDialog();
    title.textContent = I18n.t("paddock.title", null, "PADDOCK MINI-LEAGUE");
    closeBtn.textContent = I18n.t("paddock.close", null, "CLOSE");
    body.replaceChildren();
    const note = Dom.el("p", "adv-help", I18n.t("paddock.note", null, "No account and no server: your table updates only when someone shares a link or pastes a daily result code. Points are by finishing order among members who posted that day (honour system)."));
    note.setAttribute("data-help", "keep");
    body.appendChild(note);

    const league = paddock.activeLeague();
    const day = G.daily?.dayKey ? G.daily.dayKey() : "1970-01-01";

    if (!league) {
      const createName = Dom.el("input", "sel-chip");
      createName.id = "paddock-create-name";
      createName.placeholder = I18n.t("paddock.leagueName", null, "League name");
      createName.setAttribute("aria-label", createName.placeholder);
      const displayName = Dom.el("input", "sel-chip");
      displayName.id = "paddock-display-name";
      displayName.placeholder = I18n.t("paddock.displayName", null, "Your display name");
      displayName.setAttribute("aria-label", displayName.placeholder);
      body.append(createName, displayName);
      body.appendChild(Dom.el("p", "adv-help", I18n.t("paddock.joinHelp", null, "Or paste an invite link / code to join:")));
      const joinIn = Dom.el("textarea", "sel-chip");
      joinIn.id = "paddock-join-in";
      joinIn.rows = 2;
      joinIn.placeholder = I18n.t("paddock.joinPlaceholder", null, "#paddock=… or APXP0…");
      body.appendChild(joinIn);
      const status = Dom.el("p", "adv-help");
      status.id = "paddock-status";
      status.setAttribute("role", "status");
      body.appendChild(status);
      const btnCreate = Dom.el("button", "sel-chip", I18n.t("paddock.create", null, "CREATE PADDOCK"));
      btnCreate.type = "button";
      btnCreate.onclick = () => {
        const made = paddock.createLeague(createName.value, displayName.value);
        if (!made.ok) { status.textContent = I18n.t("paddock.needNames", null, "Enter a league name and display name."); return; }
        const link = made.link.url || made.link.code, copied = ApexClipboard.write(link);
        repaint(G, paddock);
        const shown = document.getElementById("paddock-status");   // the repaint replaced `status`
        copied.catch(() => false).then((ok) => {
          if (dialog.open && shown.isConnected) shown.textContent = ok ? I18n.t("paddock.inviteCopied", null, "Invite link copied — share it with friends.") : link;
        });
      };
      const btnJoin = Dom.el("button", "sel-chip", I18n.t("paddock.join", null, "JOIN FROM LINK"));
      btnJoin.type = "button";
      btnJoin.onclick = () => {
        const decoded = Paddock.decode(joinIn.value);
        if (!decoded.ok || decoded.kind !== "link") { status.textContent = I18n.t("paddock.inviteBad", null, "That invite is incomplete or invalid."); return; }
        if (!displayName.value.trim()) { status.textContent = I18n.t("paddock.needDisplayName", null, "Enter your display name to join."); return; }
        const joined = paddock.joinLeague(decoded, displayName.value);
        if (joined.ok) { settleInvite(); repaint(G, paddock); }
        document.getElementById("paddock-status").textContent = joined.ok ? I18n.t("paddock.joined", { league: joined.league.name }, "Joined {league}.") : I18n.t("paddock.joinFailed", null, "Could not join.");
      };
      body.append(btnCreate, btnJoin);
    } else {
      const status = Dom.el("p", "adv-help");   // above the table: in view on a short phone
      status.id = "paddock-status";
      status.setAttribute("role", "status");
      body.appendChild(status);
      body.appendChild(row(I18n.t("paddock.league", null, "League"), league.name));
      body.appendChild(row(I18n.t("paddock.you", null, "You"), league.selfName || "—"));
      body.appendChild(row(I18n.t("paddock.today", null, "Today"), paddock.postedTodayNudge(league, day).label));
      const link = Paddock.encodeLink(league.id, league.name);
      if (link.ok) {
        const copyBtn = Dom.el("button", "sel-chip", I18n.t("paddock.copyInvite", null, "COPY INVITE LINK"));
        copyBtn.type = "button";
        copyBtn.id = "paddock-copy";
        copyBtn.onclick = () => {
          const text = link.url || link.code;
          ApexClipboard.write(text).catch(() => false).then((ok) => {
            copyBtn.textContent = ok ? I18n.t("results.copied", null, "COPIED") : I18n.t("paddock.copyInvite", null, "COPY INVITE LINK");
            status.textContent = ok ? "" : text;   // selectable there (css/paddock.css), not in a button
            if (!ok) status.scrollIntoView?.({ block: "nearest" });   // the button can be on screen without it
          });
        };
        body.appendChild(copyBtn);
      }
      const importIn = Dom.el("textarea", "sel-chip");
      importIn.rows = 2;
      importIn.placeholder = I18n.t("paddock.importPlaceholder", null, "Paste a friend's daily result code");
      const importBtn = Dom.el("button", "sel-chip", I18n.t("paddock.import", null, "IMPORT RESULT CODE"));
      importBtn.type = "button";
      importBtn.id = "paddock-import";
      const importStatus = Dom.el("p", "adv-help");
      importStatus.id = "paddock-import-status";
      importStatus.setAttribute("role", "status");
      importBtn.onclick = () => {
        const res = paddock.importCode(importIn.value);
        if (res.ok && !res.skipped) {
          repaint(G, paddock, true);
          // The repaint replaced importStatus. Its new copy, not #paddock-status: that one is scrolled away on a phone.
          document.getElementById("paddock-import-status").textContent = I18n.t("paddock.updated", null, "Table updated.");
          return;
        }
        importStatus.textContent = resultNotice(res) || I18n.t("paddock.codeBad", null, "That code is incomplete or invalid.");   // "" is an invite: not a result code
      };
      body.append(importIn, importBtn, importStatus);
      body.appendChild(Dom.el("div", "sel-label", I18n.t("paddock.thisWeek", null, "THIS WEEK")));
      paddock.standings(league, "week", day).forEach((e, i) => {
        body.appendChild(standingRow(e, i));
      });
      body.appendChild(Dom.el("div", "sel-label", I18n.t("paddock.thisSeason", null, "THIS SEASON")));
      paddock.standings(league, "season", day).forEach((e, i) => {
        body.appendChild(standingRow(e, i));
      });
    }
  }

  function open(G, opts) {
    const paddock = G.paddock || Paddock.create(G.store);
    paint(G, paddock);
    const stage = opts && opts.stageInvite;
    const staged = !!(stage && stage.ok && stage.kind === "link");
    if (staged) {
      const joinIn = document.getElementById("paddock-join-in");
      if (joinIn) {
        const enc = stage.code ? null : Paddock.encodeLink(stage.leagueId, stage.name || stage.nameTag || stage.leagueId);
        joinIn.value = stage.code || (enc && enc.ok ? (enc.url || enc.code) : "");
      }
    }
    const dlg = ensureDialog();
    dlg.hidden = false;
    if (typeof dlg.showModal === "function") dlg.showModal();
    body.scrollTop = 0;   // the body outlives a close, and can come back at its old offset
    // After showModal: a live region announces only a change made while it is on screen.
    const status = staged ? document.getElementById("paddock-status") : null;
    const league = status && paddock.activeLeague();
    if (status) status.textContent = league
      ? I18n.t("paddock.inviteUnused", { league: league.name }, "Invite not used: this device is already in {league}.")
      : I18n.t("paddock.inviteStaged", { button: I18n.t("paddock.join", null, "JOIN FROM LINK") }, "Enter your display name, then tap {button}.");
  }

  /** Take a #paddock= link while the title is live: stage an invite in the dialog, or add a result to the table. */
  function consumeLink(G, valid) {
    return Paddock.create(G.store).consumeHash({
      valid,
      onLink: (link) => {
        open(G, { stageInvite: link });
        return { ok: false, reason: "needs-display-name", link };
      },
      notify: (result) => {
        const notice = resultNotice(result);
        if (notice) G.announce(notice, 4, result.ok ? "info" : "warning");
        else if (result.ok) G.announce(I18n.t("paddock.linkUpdated", null, "Paddock updated — open PADDOCK for standings."), 3, "info");
      },
    });
  }

  return { open, consumeLink };
  })();

  return {
    create,
    STORE_KEY,
    encodeLink,
    decodeLink,
    encodeResult,
    decodeResult,
    decode,
    codeFromInput,
    createLeague,
    joinLeague,
    applyResult,
    importCode,
    standings,
    postedTodayNudge,
    pointsForDay,
    memberIdFor,
    paddockUrl,
    Ui,
  };
})();
Object.freeze(Paddock);
if (typeof module !== "undefined" && module.exports) module.exports = Paddock;