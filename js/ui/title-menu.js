/* Apex 26 — TITLE MENU retention doors: career summary, direct Continue, and today's Daily Challenge. */
const TitleMenu = (function () {
  "use strict";

  // Destination rows after organize() — repairDestinations() re-mounts from this.
  const DESTINATION_GROUPS = [
    ["menu-primary", "Play", ["mb-race", "mb-tt", "mb-vs", "mb-season", "mb-practice"]],
    ["menu-garage", "Garage", ["mb-garage"]],
    ["menu-explore", "Watch & Explore", ["mb-watch", "mb-data", "mb-learn"]],
    ["menu-create", "Create", ["mb-photo", "mb-designer", "mb-visual"]],
    ["menu-secondary", "Utilities", ["mb-standings", "mb-settings", "mb-phonepad", "mb-steerphone", "mb-help", "mb-saves", "mb-paddock"]],
  ];
  // GROUPED HOME (#16462, apex26.homeMenu, off by default): each row's group name, standard then grouped.
  // The moves are in arrange(); the inline script under #menu-buttons (index.html) makes the same ones before first paint.
  const GROUP_NAMES = {
    "menu-hero": ["Continue and career", "Next action"], "menu-retention": ["", "Challenges"],
    "menu-explore": ["Watch & Explore", "Explore"], "menu-create": ["Create", "Build"],
  };
  const SETTLE_MS = 300;   // a tap's click lands after its pointerup: no door moves until it has
  const CORE_PLAY_DOORS = ["mb-race", "mb-tt", "mb-watch", "mb-data", "mb-learn"];

  // Move the existing nodes: their handlers, saved-state labels and visibility
  // remain owned by their original modules. The outer title-layout pieces stay put.
  // The shell ships the organized end state (index.html, data-destinations):
  // then this only wires the two settings shortcuts. The build path is for
  // repairDestinations() and an older shell.
  function organize(doc) {
    const menu = doc && doc.getElementById("menu-buttons");
    if (!menu) return;
    if (menu.dataset.destinations) {
      wireShortcuts(doc, doc.getElementById("menu-create"), doc.getElementById("menu-secondary"));
      return;
    }
    menu.dataset.destinations = "true";
    const group = (id, label, buttons) => {
      let row = doc.getElementById(id);
      if (!row) { row = doc.createElement("div"); row.id = id; row.className = "balanced-row"; }
      row.classList.add("menu-destination");
      row.setAttribute("role", "group"); row.setAttribute("aria-label", label);
      const heading = doc.createElement("h2"); heading.className = "menu-destination-label";
      heading.textContent = label; menu.appendChild(heading); menu.appendChild(row);
      for (const name of buttons) { const button = doc.getElementById(name); if (button) row.appendChild(button); }
      return row;
    };
    const hero = doc.getElementById("menu-hero");
    if (hero) { hero.setAttribute("role", "group"); hero.setAttribute("aria-label", "Continue and career"); }
    // Play is a 2×2 plus PRACTICE; #menu-garage is CSS-placed as the sixth
    // cell (bottom-right). STANDINGS is a season utility, not a play door —
    // parking it in Play put it under the Garage tile on compact-wide Home
    // (Playwright click timeout on #mb-standings after race→menu; ship tip
    // 086e55bfc / nightly 39017766676). Keep it with the under-brand chips.
    group(...DESTINATION_GROUPS[0]);
    group(...DESTINATION_GROUPS[1]);
    group(...DESTINATION_GROUPS[2]);
    const create = group(...DESTINATION_GROUPS[3]);
    const utilities = group(...DESTINATION_GROUPS[4]);
    wireShortcuts(doc, create, utilities);
  }

  /** Put Home in the grouped or the standard order by moving the real nodes, so keyboard and screen
   *  reader order follow. Only the challenge row and GARAGE change parents. */
  function arrange(doc, grouped) {
    const menu = doc && doc.getElementById("menu-buttons");
    if (!menu || (menu.dataset.homeMenu === "grouped") === grouped) return false;
    const row = (id) => doc.getElementById(id);
    const hero = row("menu-hero"), challenges = row("menu-retention"), garage = row("mb-garage");
    const garageRow = row("menu-garage"), build = row("menu-create");
    if (!hero || !challenges || !garage || !garageRow || !build) return false;
    const focused = doc.activeElement;
    if (grouped) {
      menu.insertBefore(challenges, row("menu-primary"));
      build.insertBefore(garage, build.firstChild);
      menu.dataset.homeMenu = "grouped";
    } else {
      hero.appendChild(challenges);
      garageRow.appendChild(garage);
      delete menu.dataset.homeMenu;
    }
    garageRow.hidden = grouped;
    for (const [id, names] of Object.entries(GROUP_NAMES)) {
      const el = row(id), name = names[grouped ? 1 : 0];
      if (!el) continue;
      if (name) { el.setAttribute("role", "group"); el.setAttribute("aria-label", name); }
      else { el.removeAttribute("role"); el.removeAttribute("aria-label"); }
    }
    // A move drops the focus of the door that was moved.
    if (focused && focused !== doc.activeElement && menu.contains(focused)) focused.focus({ preventScroll: true });
    return true;
  }

  /** True once the grouped rules are in the page; else fetch them, then call `ready`. A failed load leaves Home
   *  standard, and the next change tries again. */
  function groupedSheet(doc, ready) {
    const link = doc.getElementById("home-grouped-css");
    if (!link) return false;
    try { if (link.sheet.cssRules.length) return true; } catch (_) { /* no sheet yet; Chromium gives a failed load an empty one */ }
    if (link.onload) return false;   // in flight
    // A fresh tag, complete before it goes in: one load, no half-changed preload, and a retry fetches again.
    const sheet = link.cloneNode(false);
    sheet.removeAttribute("as");
    sheet.media = "all";
    sheet.rel = "stylesheet";
    const done = (ok) => () => {
      sheet.onload = sheet.onerror = null;
      if (ok) ready(); else Log.warn("ui", "the grouped Home stylesheet did not load");
    };
    sheet.onload = done(true); sheet.onerror = done(false);
    link.replaceWith(sheet);
    return false;
  }

  /** Follow the setting, but never move a door under a finger: a change that arrives mid-press waits for the release.
   *  Returns the store handler; at boot index.html has already arranged the doors. */
  function watchHomeMenu(doc) {
    const menu = doc && doc.getElementById("menu-buttons");
    if (!menu) return () => {};
    const held = new Set(), win = doc.defaultView;
    let settle = 0, waiting = false;
    const sync = () => {
      waiting = held.size > 0 || settle !== 0;
      if (waiting) return;
      const grouped = AppearanceStudio.homeMenu() === "grouped";
      if (!grouped || groupedSheet(doc, sync)) arrange(doc, grouped);
    };
    const release = () => {
      clearTimeout(settle);
      settle = setTimeout(() => { settle = 0; if (waiting) sync(); }, SETTLE_MS);
    };
    if (win) {
      menu.addEventListener("pointerdown", (e) => { clearTimeout(settle); settle = 0; held.add(e.pointerId); }, true);
      for (const type of ["pointerup", "pointercancel"]) win.addEventListener(type, (e) => { if (held.delete(e.pointerId) && !held.size) release(); }, true);
      win.addEventListener("blur", () => { if (held.size) { held.clear(); release(); } });   // the release went to another window
    }
    return (change) => {
      if (change && (change.key === "homeMenu" || (change.restoredBatch && Array.isArray(change.keys) && change.keys.includes("homeMenu")))) sync();
    };
  }

  function wireShortcuts(doc, create, utilities) {
    const shortcut = (row, id, label, page) => {
      let button = doc.getElementById(id);
      if (!button) {
        if (!row) return;
        button = doc.createElement("button"); button.id = id; button.type = "button";
        button.className = "bigbtn alt minibtn"; button.textContent = label;
        row.appendChild(button);
      }
      button.onclick = () => {
        const settings = doc.getElementById("mb-settings");
        if (settings) settings.click();
        if (typeof SettingsNav !== "undefined") (SettingsNav.showDirect || SettingsNav.show)(page, true);
      };
    };
    shortcut(create, "mb-visual", "VISUAL STUDIO", "visual");
    shortcut(utilities, "mb-saves", "SAVES & DATA", "files");
  }

  /** The LEARN door's owner API (#11854): open Learn on `lesson` with one tap of #mb-learn. False while the door
   *  is missing or hidden, so a caller waiting for the title can retry. */
  function openLesson(lesson) {
    const door = typeof document !== "undefined" ? document.getElementById("mb-learn") : null;
    if (!door || door.hidden) return false;
    door.dataset.openLesson = lesson;
    door.click();
    return true;
  }

  /** After a mid-race graphics reset, play doors can be orphaned outside their row. */
  function repairDestinations(doc) {
    const menu = doc && doc.getElementById("menu-buttons");
    if (!menu) return false;
    const rowFor = (id) => {
      for (const [rowId, , buttons] of DESTINATION_GROUPS) {
        if (buttons.includes(id)) return rowId;
      }
      return null;
    };
    let broken = false;
    for (const id of CORE_PLAY_DOORS) {
      const btn = doc.getElementById(id);
      const rowId = rowFor(id);
      const row = rowId ? doc.getElementById(rowId) : null;
      if (!btn || !row || !row.contains(btn)) { broken = true; break; }
    }
    if (!broken) {
      for (const id of CORE_PLAY_DOORS) {
        const btn = doc.getElementById(id);
        if (btn) { btn.hidden = false; btn.disabled = false; }
      }
      return false;
    }
    const grouped = menu.dataset.homeMenu === "grouped";
    if (grouped) arrange(doc, false);   // organize() rebuilds the standard rows
    delete menu.dataset.destinations;
    for (const el of menu.querySelectorAll(".menu-destination-label")) el.remove();
    for (const [, , buttons] of DESTINATION_GROUPS) {
      for (const id of buttons) {
        const btn = doc.getElementById(id);
        if (btn) menu.appendChild(btn);
      }
    }
    organize(doc);
    if (grouped) arrange(doc, true);
    for (const id of CORE_PLAY_DOORS) {
      const btn = doc.getElementById(id);
      if (btn) { btn.hidden = false; btn.disabled = false; }
    }
    return true;
  }

  // A textContent write replaces the text node even when the string is the
  // same. #menu-buttons / #overlay are ScrollFade subtrees, so that childList
  // record schedules paintAll — getComputedStyle + scrollHeight on every open
  // pane. At UI scale 200% the title column is the zoomed scrollport (menus.css),
  // and quit-to-menu already refreshes these doors on that same turn.
  function setText(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }
  // " · " parts as nowrap .mb-seg spans: a tile breaks between parts (#14215).
  function setSub(node, text) {
    if (!node) return;
    text = String(text);
    if (node.textContent === text && (text.indexOf("·") < 0 || node.firstElementChild)) return;
    const parts = text.split(/(\s*·\s*)/);
    const owner = node.ownerDocument;
    if (parts.length < 3 || !owner || typeof node.replaceChildren !== "function") { setText(node, text); return; }
    const kids = [];
    for (let i = 0; i < parts.length; i += 2) {
      const sep = parts[i + 1] || "", lead = sep.slice(0, sep.indexOf("·"));
      const seg = owner.createElement("span"); seg.className = "mb-seg";
      seg.textContent = parts[i] + (sep ? lead + "·" : "");
      kids.push(seg);
      if (sep) kids.push(sep.slice(sep.indexOf("·") + 1));
    }
    node.replaceChildren(...kids);
  }
  function setAttr(node, name, value) {
    if (node && node.getAttribute(name) !== value) node.setAttribute(name, value);
  }
  function setHidden(node, hidden) {
    if (node && node.hidden !== hidden) node.hidden = hidden;
  }

  // "N SAVED" only. Career.slots() migrate-clones every slot
  // (JSON.parse(JSON.stringify) inside readSlot) — a multi-save career is
  // hundreds of KB on the title paint, including every return from a race.
  // The raw string is enough to know a slot is occupied; a stored null is
  // the JSON text "null". The live career counts even when its disk write
  // has not landed yet.
  function usedSaveCount(store, live) {
    const slot = live && Career.slot ? Career.slot() : null;
    const liveKey = slot ? ("career." + slot.flavour + "." + (slot.i | 0)) : "";
    let n = slot ? 1 : 0;
    if (!store || typeof store.raw !== "function") return n;
    for (const flavour of ["driver", "myteam"]) {
      for (let i = 0; i < 3; i++) {
        const key = "career." + flavour + "." + i;
        if (key === liveKey) continue;
        const text = store.raw(key);
        if (text && text !== "null") n++;
      }
    }
    return n;
  }

  // Historical medals are not stored; keep each record class separate instead.
  // m:ss.mmm like every other lap (#5897).
  function lapStr(t) { return typeof Dom !== "undefined" && Dom.fmtLap ? Dom.fmtLap(t, "") : t.toFixed(3) + "s"; }
  function dailyHistory(daily) {
    const data = daily && daily.data ? daily.data() : null, days = data && data.days;
    if (!days || typeof days !== "object" || Array.isArray(days)) return [];
    const positive = n => typeof n === "number" && Number.isFinite(n) && n > 0;
    return Object.keys(days).filter(day => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day))
      && new Date(day).toISOString().slice(0, 10) === day).sort().reverse().slice(0, 7).flatMap(day => {
      const entry = days[day];
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
      const classes = entry.classes && typeof entry.classes === "object" && !Array.isArray(entry.classes)
        ? Object.entries(entry.classes).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).filter(([, value]) => value && positive(value.best)) : [];
      const results = classes.length ? classes.slice(0, 4).map(([, value], i) => "Saved class " + (i + 1) + ": " + lapStr(value.best))
        : positive(entry.best) ? ["Day best (legacy / mixed classes): " + lapStr(entry.best)] : [];
      return results.length ? [{ day, text: results.join(" · ") }] : [];
    });
  }

  // BOOT TAP (index.html, #5995): the door tapped before boot is clicked once
  // game.js has wired it (the rest of this task), if the bare title is still
  // on top; a consent sheet or first-run layer over it drops the tap.
  function replayBootTap($, doc) {
    const btn = doc && doc.querySelector ? doc.querySelector("#menu-buttons [aria-busy]") : null;
    if (!btn) return;
    btn.removeAttribute("aria-busy");
    setTimeout(() => {
      const overlay = $("overlay"), top = UiLayers.top();
      const live = overlay && !overlay.hidden && !UiLayers.inRace() && (!top || top.id === "overlay");
      if (live && !btn.hidden && !btn.disabled) btn.click();
      else Log.info("game", "boot tap dropped (" + btn.id + ")");
    }, 0);
  }

  // EARLY DOORS (#7683 m3, D2 A): game.js calls this BEFORE it awaits the render
  // backend, so the doors that need no 3D engine act while three.js downloads.
  // The rest still queue through BOOT TAP (html[data-booted] stays unset until
  // create()). Each handler is an onclick property that game.js's full one
  // replaces once boot completes; no sound here (soundOn is not read yet).
  // The HOW TO PLAY sheet and its CLOSE come in from game.js (their owner):
  // this module names no id inside that shell container (dom-ownership test).
  const EARLY_DOORS = ["mb-help", "mb-phonepad"];
  function wireEarly(doc, help, close) {
    const byId = (id) => doc && doc.getElementById ? doc.getElementById(id) : null;
    const cameraHelp = help?.querySelector?.("[data-help-camera]");
    if (cameraHelp) {
      const hint = doc.createTextNode("");
      cameraHelp.prepend(hint);
      try { // migrate() runs here; a throw must not stop the doors wiring (#10482)
        PedalTravel.watchButtonProfile("camera", profile => {
          const timing = profile.gestureTiming, ms = timing && (profile[timing.key] ?? timing.defaultMs);
          const gestures = {
            double: `Double-tap the camera button within ${ms} ms`,
            quick: `Tap and release the camera button within ${ms} ms`,
            hold: `Hold the camera button for ${ms} ms, then release`,
            long: `Hold the camera button for ${ms} ms, then release`,
            tap: "Tap and release the camera button",
          };
          hint.data = (gestures[profile.activation] || "Tap the camera button") + ". ";
        });
      } catch (e) { Log.warn("ui", "camera hint: " + e); }
    }
    const root = doc && doc.documentElement, booted = () => !root || root.hasAttribute("data-booted");
    // The shell's capture listener (on document) moves aria-busy onto the door just
    // tapped; window capture runs first, so note the engine door already queued and
    // hand the queue back to it: RACE, then HELP, still replays RACE at boot.
    let queued = null;
    const win = doc && doc.defaultView;
    if (win) win.addEventListener("click", () => { queued = booted() ? null : doc.querySelector("#menu-buttons [aria-busy]"); }, true);
    const act = (id, fn) => {
      const btn = byId(id);
      if (btn && !btn.onclick) btn.onclick = () => {
        btn.removeAttribute("aria-busy");   // the shell queued this tap: it acts now instead
        if (queued && queued !== btn) queued.setAttribute("aria-busy", "true");
        fn();
      };
    };
    // Every EARLY_DOORS id is wired from this table (#11676 T1): an id with no handler warns.
    const handlers = {
      "mb-help": () => { if (help) help.hidden = false; if (close) close.focus(); },
      // USE AS CONTROLLER: a plain navigation to the wheel page (game.js goPhonePad, minus the click sound).
      "mb-phonepad": () => location.assign(new URL("controller.html", location.href).href),
    };
    for (const id of EARLY_DOORS) {
      if (handlers[id]) act(id, handlers[id]);
      else Log.warn("ui", "early door has no handler: " + id);
    }
    if (close && !close.onclick) close.onclick = () => { if (help) help.hidden = true; };
    // Escape (data-esc-close) is PlatformSession's once booted; until then the sheet closes itself.
    if (help && close) help.addEventListener("keydown", (e) => { if (e.key === "Escape" && !booted() && !help.hidden) { e.preventDefault(); close.click(); } });
  }

  function wireLearn(G, openDataHub, launchDrill, previewControls) {
    // A LEARN drill launches through G.drills() (js/learn-drills/registry.js), the host __apex.drill* drives too;
    // launchDrill is a test seam (tests/unit/menu-a11y-audit.test.mjs), null from game.js.
    launchDrill ??= id => {
      let ok = false, why = "";
      try {
        clearStaleDrill();
        ok = G.drills().launch(id);
        if (!ok) why = G.drills().failure();   // the host's reason, a throw in stage()/startRace() included (#9478)
      } catch (e) {
        Log.warn("ui", "Learn drill " + id + " threw: " + (e && e.stack || e));
        why = "ERROR: " + String(e && e.message || e).slice(0, 80);   // on screen, so a device report names the cause (#9174)
      }
      if (!ok) {   // learn-door reopens the lesson (#9174)
        Log.warn("ui", "Learn drill " + id + " refused: " + (why || "launch returned false") + " (state " + G.state + ")");
        G.announce("COULD NOT START THE DRILL — " + (why || "TRY AGAIN FROM THE LESSON"), 4, "warning");
      }
      return ok;
    };
    // #9174: TRY IN THE CAR closed the sheet and started nothing. The title on top means no drill race is loading or
    // running, so a drill still marked live there is left over from one whose exit never reached end() (a throw in
    // quitToMenu before drills.end), and it refused every later launch until a reload. Clear it. (A stale Thumb hold
    // clears itself: DrillRegistry.thumbHostBusy.)
    function clearStaleDrill() {
      if (G.state !== "menu" || UiLayers.top()?.id !== "overlay" || !G.drills().active()) return;
      Log.warn("ui", "Learn: clearing a stale drill " + G.drills().active().id);
      G.drills().end("stale");
    }
    const menu = G.$("menu-buttons");
    if (!menu) return;
    // The shell ships #mb-learn inside #menu-explore (#11854 U1); an older shell gets it built, a stray one re-homed.
    let door = G.$("mb-learn");
    if (!door) {
      door = document.createElement("button");
      door.className = "bigbtn alt minibtn";
      door.textContent = "LEARN";
      door.id = "mb-learn";
      door.type = "button";
      door.setAttribute("aria-haspopup", "dialog");
    }
    const exploreRow = G.$("menu-explore") || menu;
    if (door.parentNode !== exploreRow) exploreRow.appendChild(door);
    let loading = false, ready = false;
    const titleReady = () => G.state === "menu" && UiLayers.top()?.id === "overlay";
    door.addEventListener("click", async () => {
      // A deep link's lesson rides on this one tap only: an early return must not leave it for the next LEARN tap.
      const lesson = door.dataset.openLesson;
      delete door.dataset.openLesson;
      if (loading || !titleReady()) return;
      if (G.soundOn) GameAudio.uiSelect();
      if (!ready) {
        loading = true;
        door.setAttribute("aria-busy", "true");
        const ok = await ScriptLoader.create().load(ApexRoster.LAZY_LEARN, [], { strict: true }).catch(() => false);
        loading = false;
        door.removeAttribute("aria-busy");
        ready = ok && typeof LearnDoor !== "undefined";
        if (!titleReady()) return;
        if (!ready) {
          G.announce(LoadingScreen.failText("COULD NOT LOAD LEARN — CHECK YOUR CONNECTION OR RELOAD"), 4, "warning");
          return;
        }
      }
      // THUMB TRAINER (LAZY_LEARN with the door): over the title, on the previewed race dock.
      const openTrainer = (onClose, drive) => {   // drive: its on-track drill (ThumbTrainer.open)
        if (!titleReady() || typeof ThumbTrainer === "undefined") { onClose(); return; }
        ThumbTrainer.open(G, { preview: previewControls, onClose, drive });
      };
      if (lesson) door.dataset.openLesson = lesson;
      LearnDoor.open(door, openDataHub, launchDrill, openTrainer);
    });
  }

  // On desktop a view transition shows the picker a few frames late, and it would then open over a race that had
  // already started (#14360): start once the title (around `btn`) is hidden, or after ~1 s. Phones swap at once.
  const SWAP_MS = 16, SWAP_TRIES = 60;
  function startAfterSwap(G, btn, tries) {
    if (tries > 0 && btn.closest && !btn.closest("[hidden]")) { setTimeout(() => startAfterSwap(G, btn, tries - 1), SWAP_MS); return; }
    G.startRace();   // startRace reports its own failure
  }

  // SO CLOSE (#15054): the first Time Trial picker loads the near-missed medals; from then on the module follows the picker.
  function watchTimeTrial(G, pickCircuit) {
    const select = G.els && G.els.select;
    if (!select || typeof MutationObserver === "undefined") return;
    let loading = false;
    const watch = new MutationObserver(() => {
      if (loading || select.hidden || !G.timeTrial) return;
      loading = true;
      ScriptLoader.create().load(["js/ui/so-close.js"], [], { strict: true }).then((ok) => {
        if (!ok) throw new Error("not loaded");
        watch.disconnect();
        SoClose.create(G, pickCircuit);
      }).catch((e) => { loading = false; Log.warn("ui", "so-close: " + e); });   // optional: the next visit retries
    });
    watch.observe(select, { attributes: true, attributeFilter: ["hidden"] });
  }

  function create(G, openDataHub, launchDrill, previewControls) {
    Log.info("game", "TitleMenu.create");
    const { $ } = G;
    const doc = typeof document !== "undefined" ? document : null;
    wireLearn(G, openDataHub, launchDrill, previewControls);
    organize(doc);
    const homeMenuChanged = watchHomeMenu(doc);
    // The doors paint from the shell seconds before game.js wires them (Slow 4G:
    // ~2.5 s vs ~15 s). html[data-booted] is css/title.css's cue that a tap now
    // does something; game.js wires the handlers in this same task.
    if (doc) doc.documentElement.dataset.booted = "";
    replayBootTap($, doc);

    const history = $("daily-history"), historyList = $("daily-history-list");
    if (history && history.addEventListener) history.addEventListener("toggle", () => { if (history.open) paintHistory(); });
    function paintHistory() {
      if (!historyList || !doc) return;
      while (historyList.firstChild) historyList.removeChild(historyList.firstChild);
      const rows = dailyHistory(G.daily);
      for (const row of rows) { const li = doc.createElement("li"); li.textContent = row.day + " · " + row.text; historyList.appendChild(li); }
      if (!rows.length) { const li = doc.createElement("li"); li.textContent = "No saved Daily laps yet. Complete a valid Daily lap to start your history."; historyList.appendChild(li); }
    }

    function refresh() {
      if (history && history.open) paintHistory();
      const btn = $("mb-career");
      // Paint must not Career.load(): that migrates and may write the slot
      // pointer. Boot and the career store subscriber already load first.
      const c = Career.data();
      const cal = c ? (Career.calendar ? Career.calendar() : Tracks.SEASON) : null;   // the stamped season, not whatever this build ships
      if (btn) {
        const label = btn.querySelector(".mb-label");
        setText(label, typeof I18n !== "undefined" ? I18n.t("title.career", null, "CAREER MODES") : "CAREER MODES");   // keep data-i18n's string (#8334 row 13)
        const sub = $("mb-career-sub");
        if (sub) {
          if (!c) setSub(sub, "DRIVER CAREER  ·  MY TEAM");
          else {
            const team = Teams.LIST.find((t) => t.id === c.team);
            const who = c.flavour === "myteam" ? "MY TEAM" : (c.driver ? c.driver.code : "YOU");
            const teamName = String(team ? team.name : c.team).toUpperCase();
            const head = c.flavour === "myteam" && (teamName === "MY TEAM" || teamName === "MYTEAM") ? "MY TEAM" : who + " · " + teamName;
            const used = usedSaveCount(G.store, c);
            setSub(sub, head + " · " + c.year + " R" + Math.min(c.season.round + 1, cal.length)
              + (used > 1 ? "  ·  " + used + " SAVED" : ""));
          }
          setAttr(btn, "aria-label", "Career modes — " + sub.textContent);
        }
      }

      const cont = $("mb-continue"), contSub = $("mb-continue-sub");
      if (cont && contSub) {
        // Priority: selected career → unfinished current-day streak → last free play.
        const hint = (typeof ShareCode !== "undefined" && ShareCode.continueHint)
          ? ShareCode.continueHint(G) : (c ? { kind: "career" } : null);
        setHidden(cont, !hint);
        cont._apexContinue = hint || null;
        if (hint) {
          const label = hint.title || (hint.kind === "career" && c
            ? c.flavour === "myteam" ? "CONTINUE MY TEAM" : "CONTINUE CAREER" : "CONTINUE");
          const labelNode = contSub.previousSibling;
          if (labelNode?.nodeType === 3 && labelNode.nodeValue !== label + " ") labelNode.nodeValue = label + " ";
          if (hint.kind === "career" && c && !hint.sub) {
            // ShareCode absent: the same stamped-calendar line continueHint builds
            const next = cal[Math.min(c.season.round, cal.length - 1)];
            setSub(contSub, c.year + " · ROUND " + Math.min(c.season.round + 1, cal.length)
              + (next ? " · " + next.name : ""));
          } else {
            setSub(contSub, hint.sub || "");
          }
          const detail = hint.detail || contSub.textContent;
          setAttr(cont, "aria-label", detail ? label + " — " + detail : label);
        }
      }

      const dailyBtn = $("mb-daily"), dailySub = $("mb-daily-sub");
      if (dailyBtn && dailySub) {
        const p = G.daily.plan(), streak = G.daily.liveStreak ? G.daily.liveStreak() : 0;   // a broken streak is not shown
        setSub(dailySub, p.trackName + " · " + (typeof LoadingCard !== "undefined" ? LoadingCard.wxWord(p.weather) : p.weather.toUpperCase())
          + (streak > 0 ? " · STREAK " + streak : ""));
        // WCAG 2.5.3 (label in name): the name must contain the visible label, "DAILY TIME TRIAL".
        setAttr(dailyBtn, "aria-label", "Daily time trial — " + dailySub.textContent);
      }

      const eveningBtn = $("mb-evening"), eveningSub = eveningBtn?.querySelector(".mb-sub");
      if (eveningSub && G.daily.eveningPlan) {
        const plan = G.daily.eveningPlan();
        const detail = plan.tod.toUpperCase() + " · " + plan.laps + " LAPS";
        setSub(eveningSub, detail);
        setAttr(eveningBtn, "aria-label", "Evening run — " + detail);
      }

      // STANDINGS follows the in-memory standalone season, on every title paint: a BACK chain from the
      // Season quali sheet reaches the title without quitToMenu, so a door painted only there stayed hidden (F2).
      setHidden($("mb-standings"), !(SeasonCal.hasProgress(G.season) && G.season.round < SeasonCal.rounds(G.season)));
    }

    // IndexedDB restoration finishes after the synchronous boot refresh.
    // Career owns selection reconciliation; this module owns the buttons that
    // expose it, so repaint after the complete batch has selected its live slot.
    if (G.store && G.store.subscribe) G.store.subscribe((change) => {
      homeMenuChanged(change);
      if (!change || !change.restoredBatch || !Array.isArray(change.keys)) return;
      const careerBack = change.keys.some((k) => k === "careerSlot" || k.indexOf("career.") === 0);
      if (careerBack) refresh();
      const seasonBack = change.keys.indexOf("season") !== -1;
      // Boot-only season hydrate. entrySettings() (game.js) is snapshotted when
      // introGarage/startRace arms; assigning G.season mid-flight changes that
      // string so live() fails and afterGarageOut titleIfBare() returns to the
      // menu — DAILY garage-out-before-card timed out that way (CI tip 2f81ef993).
      if (seasonBack && !G.seasonMode && !(Career.inCareer && Career.inCareer())) {
        const rs = doc && doc.getElementById("race-settings");
        const sel = doc && doc.getElementById("select");
        const L = doc && doc.getElementById("loading");
        const entering = (rs && !rs.hidden) || (sel && !sel.hidden)
          || (L && (!L.hidden || L.dataset.phase));
        if (!entering) G.season = SeasonCal.load();
      }
      if (seasonBack) G.refreshCareerButton();
    });

    const pickCircuit = (idx) => { G.trackIdx = idx; };
    watchTimeTrial(G, pickCircuit);

    const careerBtn = $("mb-career");
    if (careerBtn) careerBtn.onclick = () => G.openCareerSlots();
    const continueBtn = $("mb-continue");
    if (continueBtn) continueBtn.onclick = () => {
      const hint = continueBtn._apexContinue;
      if (!hint || hint.kind === "career") { G.openCareer(); return; }
      if (hint.kind === "daily") { G.openTimeTrialPicker({ kind: "daily" }); return; }
      if (hint.kind === "session" && hint.session) {
        // A time trial with a saved lap starts on this tap (#16327): the player's own, never a link's (a link only stages).
        if (hint.session.time && Tracks.LIST.some((t) => t.id === hint.session.trackId)) {
          G.openTimeTrialPicker({ kind: "session", track: hint.session.trackId });
          startAfterSwap(G, continueBtn, SWAP_TRIES);
          return;
        }
        // Any other session stages the circuit picker only.
        if (G.daily && G.daily.stop) G.daily.stop();
        const idx = Tracks.LIST.findIndex((t) => t.id === hint.session.trackId);
        if (idx < 0) return;
        pickCircuit(idx);
        // Free play only: lastSession never carries a season/career flow into this picker (6-F3).
        GameModes.setFlow(G, "gp");
        G.timeTrial = hint.session.session === "tt";
        GameModes.openPicker(G, { flyby: true });
        if (G.soundOn) GameAudio.uiSelect();
        return;
      }
    };
    const dailyBtn = $("mb-daily");
    if (dailyBtn) dailyBtn.onclick = () => G.openTimeTrialPicker({ kind: "daily" });
    // Keep the visible challenge and Continue card on the local date they launch,
    // both across a foreground midnight and after a suspended phone wakes.
    if (doc && G.daily?.dayKey) {
      let paintedDay = G.daily.dayKey(), rolloverTimer;
      const clock = doc.defaultView;
      function syncDay() {
        clock?.clearTimeout(rolloverTimer);
        if (doc.visibilityState !== "visible") return;
        const day = G.daily.dayKey();
        if (day !== paintedDay) { paintedDay = day; refresh(); }
        const now = new Date(), midnight = new Date(now.getTime());
        midnight.setHours(24, 0, 0, 0);
        rolloverTimer = clock?.setTimeout(syncDay, midnight.getTime() - now.getTime());
      }
      doc.addEventListener("visibilitychange", syncDay);
      syncDay();
    }

    return { refresh };
  }

  return { create, organize, arrange, watchHomeMenu, openLesson, repairDestinations, replayBootTap, wireEarly, CORE_PLAY_DOORS, EARLY_DOORS };
})();
Object.freeze(TitleMenu);
