/* Livery editing tools. The caller owns persistence and the live Garage preview. */
"use strict";
const GarageLiveryDesignEditor = (function () {
  const sessions = new WeakMap();
  // WRITE ON CHANGE. A dragged colour picker or slider runs sync() at the input rate, and every
  // DOM write queues a MutationRecord even when the value is unchanged; AriaState, ScrollFade and
  // SettingDeps observe #carsetup, so each no-op write re-walked or re-measured the whole sheet
  // (B·H30, docs/notes/LIVE-DEBUGGER-GARAGE-2026-10-21.md). Only a real change touches the DOM.
  const attrIf = (el, k, v) => { if (el.getAttribute(k) !== v) el.setAttribute(k, v); }, propIf = (el, k, v) => { if (el[k] !== v) el[k] = v; };
  const LABELS = { ribbon: "Ribbon", brokenChevron: "Broken chevrons", contours: "Contour lines",
    honeycomb: "Honeycomb", segments: "Segmented panels", gradient: "Gradient", twoTone: "Two-tone sweep",
    checker: "Checkered flag", diamonds: "Diamond tiles", slashes: "Diagonal slashes",
    pinstripes: "Pinstripes", dots: "Rivet dots", lightning: "Lightning bolts", waves: "Wave bands", sunburst: "Sunburst rays", scallops: "Scallop scales",
    herringbone: "Herringbone weave", circuit: "Circuit traces", shards: "Angular shards", pixelFade: "Pixel fade", speedlines: "Speed lines",
    // KEYLINE colour slots (LiveryDesign.KEY_SLOTS); "second" stays SECOND.
    design: "Design", body: "Body",
    // Ids that ran together in capitals (#16029 R6): FINISH_SURFACE, SPINE TOP, COVER BIND, FIN HANDOFF, BODY.
    goldplate: "Gold plate", oilslick: "Oil slick", rawcarbon: "Raw carbon", carbonfade: "Carbon fade", silverfade: "Silver fade",
    metalflop: "Metal flop", truematte: "True matte", pearlwhite: "Pearl white", jpsgold: "JPS gold", ghostpearl: "Ghost pearl",
    midnightpurple: "Midnight purple", ultrablack: "Ultra black", alubare: "Bare aluminium", flovis: "Flow-vis", bigmark: "Big mark",
    saddleWrap: "Saddle wrap", spineOnly: "Spine only", hardCut: "Hard cut", highnose: "High nose", stepnose: "Step nose", sharkfin: "Shark fin" };
  const nameOf = (id) => LABELS[id] || LiveryDesign.LABELS[id] || id;
  function attach(root, draft, api) {
    let h = sessions.get(draft);
    if (!h) { h = LiveryDesign.history(draft); sessions.set(draft, h); }
    let restoring = false, comparing = false;
    const bindings = [], controls = document.createElement("div"); controls.className = "cs-liv-ed-finish";
    const status = document.createElement("p"); status.className = "cs-opt-desc"; status.setAttribute("role", "status");
    function button(label, action, host = controls) {
      const b = document.createElement("button"); b.type = "button"; b.className = "cs-liv-ed-none";
      b.textContent = label; b.onclick = action; host.appendChild(b); return b;
    }
    // The editor's controls are fixed once attach() returns: list them once, not per input event.
    let inputs = null, choiceButtons = null;
    function sync() {
      propIf(undo, "disabled", !h.canUndo()); propIf(redo, "disabled", !h.canRedo());
      propIf(compare, "textContent", comparing ? "SHOW EDITED" : "COMPARE ORIGINAL");
      attrIf(compare, "aria-pressed", String(comparing));
      if (!inputs) {
        inputs = Array.from(root.querySelectorAll("input[data-liv-field]"));
        choiceButtons = Array.from(root.querySelectorAll("[data-cs-pill], [data-cs-finish]"));
      }
      for (const input of inputs) {
        const key = input.dataset.livField;
        propIf(input, "value", draft[key] || (input.type === "color" ? "#000000" : ""));
        if (input.type === "color") input.classList.toggle("cs-liv-off", !draft[key]);
      }
      for (const b of choiceButtons) {
        const pair = b.dataset.csPill ? b.dataset.csPill.split(":") : ["finish", b.dataset.csFinish];
        const on = draft[pair[0]] === pair[1]; b.classList.toggle("active", on); attrIf(b, "aria-pressed", String(on));
      }
      for (const bind of bindings) bind();
    }
    function restore(next, message) {
      if (!next) return;
      api.flush(); comparing = false; restoring = true;
      for (const key of Object.keys(draft)) if (!Object.hasOwn(next, key)) delete draft[key];
      // finally: a throw in sync/changed must not leave `restoring` set, or changed() never records again.
      try { Object.assign(draft, next); sync(); api.changed(); } finally { restoring = false; }
      status.textContent = message;
    }
    const undo = button("UNDO", () => restore(h.undo(), "Previous edit restored."));
    const redo = button("REDO", () => restore(h.redo(), "Edit restored."));
    const compare = button("COMPARE ORIGINAL", () => {
      api.flush(); comparing = !comparing; api.preview(comparing ? h.original() : draft); sync();
      status.textContent = comparing ? "Showing the original paint job. Your edits are kept; the next edit returns to your draft." : "Showing your edited paint job.";
    });
    // Extend the existing rows: one selector per field, no parallel design menu.
    const before = api.spineRow.nextSibling;
    function insert(node) { root.insertBefore(node, before); return node; }
    function row(label) {
      const r = document.createElement("div"); r.className = "cs-liv-ed-row";
      const text = document.createElement("span"); text.className = "cs-liv-ed-lbl"; text.textContent = label;
      r.appendChild(text); return r;
    }
    const historyRow = row("EDITS"); historyRow.appendChild(controls);
    root.insertBefore(historyRow, api.nameRow); root.insertBefore(status, api.nameRow);
    const patternRows = [];
    for (const [label, key, values, fallback] of [
      ["DESIGN AREA", "patternPlacement", ["crown", "wrap"], "crown"],
      ["WRAP SIDES", "patternSide", ["both", "left", "right"], "both"],
      ["KEYLINE", "patternKey", LiveryDesign.KEY_SLOTS, "auto"],
    ]) {
      const r = insert(api.pillRow(label, key, values, fallback));
      const when = { patternSide: () => draft.patternPlacement === "wrap", patternKey: () => LiveryDesign.KEY_PATTERNS.includes(draft.spineLogo) }[key];
      patternRows.push({ row: r, when: when || (() => true) });
    }
    // DECAL SPOTS (LiveryStations): one ON / OFF per station, in TEAM MARKS & NUMBERS.
    for (const [label, key] of [["NOSE TIP", "decalNoseTip"], ["COCKPIT SIDE", "decalCockpit"], ["SIDEPOD TOP", "decalPodTop"], ["HALO TOP", "decalHalo"]])
      insert(api.pillRow(label, key, ["on", "off"], "on"));
    const rangeLabels = { patternWidth: "DESIGN WIDTH", patternRepeat: "REPEATS", patternOffset: "SIDE OFFSET", patternTaper: "TAIL TAPER", patternOpacity: "OPACITY", patternRotation: "ROTATION", patternStretch: "LENGTH STRETCH", patternWeight: "LINE WEIGHT" };
    for (const [key, limits] of Object.entries(LiveryDesign.RANGES)) {
      const r = document.createElement("label"); r.className = "tune-row";
      const label = document.createElement("span"), text = document.createElement("span"), output = document.createElement("b");
      label.className = "tune-label"; text.textContent = rangeLabels[key]; label.append(text, output);
      const input = document.createElement("input");
      input.type = "range"; input.min = limits[0]; input.max = limits[1]; input.step = 1;
      input.setAttribute("aria-label", rangeLabels[key]); input.dataset.livField = key;
      input.oninput = () => { draft[key] = input.value; api.changed(true); };
      input.onchange = () => { api.changed(); api.flush(); };
      r.append(label, input); insert(r);
      patternRows.push({ row: r, when: () => key === "patternWeight" ? LiveryDesign.LINE_PATTERNS.includes(draft.spineLogo) : key !== "patternRepeat" || !LiveryDesign.NO_REPEAT.includes(draft.spineLogo) });
      bindings.push(() => { propIf(input, "value", String(LiveryDesign.value(draft, key))); propIf(output, "textContent", input.value + (key === "patternRepeat" ? "" : key === "patternRotation" ? "°" : "%")); });
    }
    bindings.push(() => {
      const enabled = LiveryDesign.PATTERNS.includes(draft.spineLogo);
      for (const item of patternRows) {
        const off = !enabled || !item.when();
        attrIf(item.row, "aria-disabled", String(off)); item.row.classList.toggle("tune-off", off);
        propIf(item.row, "title", !enabled ? "Choose an adjustable design in SPINE TOP" : off ? "Not used by the current design or area" : "");
        // SWAP and RESET are set by their own binding below; writing them here too flipped SWAP every sync.
        for (const input of (item.ctl ||= Array.from(item.row.querySelectorAll("button, input")))) if (input !== swap && input !== reset) propIf(input, "disabled", off);
      }
    });
    const palettes = row("PALETTE"), paletteButtons = document.createElement("span"); paletteButtons.className = "cs-liv-ed-finish";
    palettes.appendChild(paletteButtons); root.insertBefore(palettes, api.bodyRow);
    for (const p of LiveryDesign.PALETTES) button(p.name.toUpperCase(), () => {
      [draft.c1, draft.c2, draft.patternTint] = p.colors; draft.patternSecond = p.colors[1];
      api.changed(); status.textContent = p.name + " applied to primary, accent and design colours. Other authored surface colours are kept.";
    }, paletteButtons);
    Array.from(paletteButtons.children).forEach((b, i) => {
      const colours = LiveryDesign.PALETTES[i].colors, swatch = document.createElement("span");
      swatch.className = "cs-liv-swatch"; swatch.setAttribute("aria-hidden", "true");
      swatch.style.width = "100%"; swatch.style.height = "6px"; swatch.style.flexBasis = "100%";
      swatch.style.background = "linear-gradient(90deg," + colours[0] + " 0 33%," + colours[1] + " 33% 66%," + colours[2] + " 66% 100%)";
      b.style.flexWrap = "wrap"; b.style.gap = "4px"; b.appendChild(swatch);
      b.title = "Apply " + LiveryDesign.PALETTES[i].name + " to body primary, accent and adjustable-pattern colours";
    });
    const actionRow = row("DESIGN"), actions = document.createElement("span"); actions.className = "cs-liv-ed-finish"; actionRow.appendChild(actions); insert(actionRow);
    const swap = button("SWAP COLOURS", () => {
      // Unset tints resolve through designPair (its DESIGN_FLOOR pick), not c1/c2: the body colour would hide the design.
      const rgb = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(h || ""); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255) : null; };
      const hex = (c) => { const m = /^rgb\((\d+),(\d+),(\d+)\)$/.exec(c); return m ? "#" + m.slice(1).map((v) => (+v).toString(16).padStart(2, "0")).join("") : c; };
      const liv = { c1: rgb(draft.c1), c2: rgb(draft.c2), accent: rgb(draft.accent), cover: rgb(draft.cover), patternTint: rgb(draft.patternTint), patternSecond: rgb(draft.patternSecond) };
      const pair = LiveryDesign.designPair(liv, draft.spineLogo);
      [draft.patternTint, draft.patternSecond] = [draft.patternSecond || hex(pair.secondary), draft.patternTint || hex(pair.primary)];
      api.changed(); status.textContent = "Design colours swapped. Body colours are unchanged.";
    }, actions);
    const reset = button("RESET SETTINGS", () => {
      for (const [key, limits] of Object.entries(LiveryDesign.RANGES)) draft[key] = String(limits[2]);
      draft.patternPlacement = "crown"; draft.patternSide = "both";
      api.changed(); status.textContent = "Design size, placement, rotation, stretch, line weight and opacity reset. Colours and selected design are kept. Undo restores your settings.";
    }, actions);
    patternRows.push({ row: actionRow, when: () => true });
    bindings.push(() => {
      propIf(reset, "disabled", !LiveryDesign.PATTERNS.includes(draft.spineLogo));
      propIf(swap, "disabled", !LiveryDesign.SECOND_COLOR.includes(draft.spineLogo));
      propIf(swap, "title", swap.disabled ? "Needs a two-colour design in SPINE TOP" : "");
    });
    // Keep each setting and its paint beside the part it changes. Move the
    // original nodes, so their handlers, dependency rules and keyboard state survive.
    const fields = new Map();
    for (const r of Array.from(root.children)) {
      for (const c of r.querySelectorAll("input, button")) {
        const key = c.dataset.livField || (c.dataset.csPill || "").split(":")[0] || (c.dataset.csFinish ? "finish" : "");
        if (key) fields.set(key, r);
      }
      if (r.classList.contains("cs-liv-ed-sec")) r.remove();
    }
    function section(title, description, keys, extras = []) {
      const heading = document.createElement("div"); heading.className = "cs-liv-ed-sec";
      heading.setAttribute("role", "heading"); heading.setAttribute("aria-level", "3"); heading.textContent = title;
      heading.title = description; heading.setAttribute("data-liv-section", title); root.appendChild(heading);
      const note = document.createElement("p"); note.className = "cs-opt-desc"; note.textContent = description;
      note.setAttribute("data-liv-section", title); root.appendChild(note);
      for (const item of [...keys.map((key) => fields.get(key)), ...extras]) {
        if (!item) continue;
        item.setAttribute("data-liv-section", title); root.appendChild(item);
      }
    }
    section("COLOUR PALETTE", "Changes body primary, accent and adjustable-pattern colours. Other painted surfaces keep their colours.", [], [palettes]);
    section("BODY SHAPE & PAINT", "Body silhouette, cooling-package style, fuel details, nose and sidepods. FINISH (in QUICK START) is the whole-car default; INHERIT uses it.",
      ["bodyStyle", "engineShape", "fuelShape", "finish", "c1", "c2", "stripe", "noseStripe", "accent", "nose", "noseFinish", "pod", "podFinish", "lower", "upper", "bodySplit"]);
    section("ENGINE COVER — SHAPE & PAINT", "The raised cover behind the cockpit. Shape, vents, base colour and finish.",
      ["cover", "coverFinish", "spineHeight", "coverVents"]);
    section("SPINE TOP — ARTWORK & COLOURS", "Artwork along the top of the engine cover. Select one design; only the colour controls it uses are enabled.",
      ["spineLogo", "patternTint", "patternSecond", "patternKey", "spineTint", "saddleTint", "sunTint", "bandTint2"]);
    section("SPINE PATTERN — SIZE & PLACEMENT", "Rotate or stretch adjustable artwork and tune its coverage. LINE WEIGHT applies to stroked designs. CROWN paints the top and tail; WRAP extends onto the selected cover sides.",
      ["patternPlacement", "patternSide", ...Object.keys(LiveryDesign.RANGES)], [actionRow]);
    section("COVER SIDES & TAIL LINK", "Side artwork and its fills. COVER BIND links top and side graphics; FIN HANDOFF controls the transition to the tail.",
      ["spineSide", "sideTint", "plateTint", "coverBind", "finHandoff"]);
    section("WINGS", "Choose an aero shape and front/rear wing paint. FITTED follows the installed part; shape overrides change looks only. Carbon flaps keep their carbon material.",
      ["aeroShape", "wingCarbon", "wing", "rearWing", "endplate", "wingFinish"]);
    section("TAIL FIN", "The vertical fin behind the engine cover. Choose its shape, paint, graphic and badge.",
      ["finShape", "fin", "finFinish", "finStyle", "finArt", "finBadge"]);
    section("TEAM MARKS & NUMBERS", "Emblem colours, number lettering and sponsor names. These controls affect identity marks across the car.",
      ["crestStyle", "crestTone", "crestFrame", "logo", "logo2", "logo3", "numFont", "sponsors", "boardTint", "boardFinish", "decalNoseTip", "decalCockpit", "decalPodTop", "decalHalo"], [api.markNote]);
    section("COCKPIT & CAMERA", "Cockpit style, halo, mirror and T-cam: shape, paint and finish.", ["cockpitShape", "halo", "haloFinish", "mirrorTint", "mirrorFinish", "cockpitTint", "cockpitFinish", "gripTint", "tcam"]);
    section("WHEELS & BRAKES", "Wheel, brake and tyre styles plus colours, applied to all four wheels. NONE keeps the BRAKES and TYRES parts' own colours.", ["wheelsShape", "brakesShape", "tyresShape", "rimTint", "caliperTint", "sidewallInk", "rimFinish"]);
    section("FLOOR, SUSPENSION & RUNNING GEAR", "Floor, suspension, ERS, gearbox and exhaust styles. Paint and finish the running gear; unset colours keep bare carbon.",
      ["floorShape", "suspensionShape", "ersShape", "gearboxShape", "exhaustShape", "floorTint", "floorFinish", "suspTint", "suspFinish", "ductTint", "ductFinish", "deflectorTint", "deflectorFinish", "exhaustTint"]);
    section("HELMET", "Helmets for both of this team's drivers, like the rest of the paint job. TEAM keeps each driver's own design; the other styles repaint it from HELMET BASE and HELMET ACCENT.", ["helmetStyle", "helmetBase", "helmetAccent"]);
    // SHARE DESIGN CARD (#13596): a card of this draft's car + helmet with its APXL1 code.
    // The tap loads the results share stack (warm after boot) and opens its preview sheet; the share
    // text carries the whole APXL1 code, so a link too long for the QR still reaches the friend.
    const shareRow = document.createElement("div"); shareRow.className = "sel-edit-row"; root.insertBefore(shareRow, api.saveRow);
    let sharing = false;
    const shareBtn = button("SHARE DESIGN CARD", () => {
      let code = "";
      const build = () => {
        const team = Teams.LIST.find((t) => t && t.id === api.teamId), liv = api.serialize("");
        // An import replaces the row with the same id, so each design gets its own, stable across re-shares.
        let h = 0x811c9dc5; for (const c of JSON.stringify(liv)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
        const id = liv.id = "card_" + (h >>> 0).toString(36);
        const enc = ShareCode.encode("livery", { team: api.teamId, id, livery: liv });
        code = enc.ok ? enc.code : "";
        // The card prints the finish by the name its pill wears here, not by its id.
        const shown = draft.finish ? { ...draft, finish: nameOf(draft.finish) } : draft;
        return ShareCardData.fromDesign(ShareCardData.designOf(team, shown, code), { link: enc.ok ? enc.url : null });
      };
      // ensureLoaded resolves false (never rejects) on a failed bundle; one sheet at a time.
      if (sharing) return;
      sharing = true;
      GameResults.ensureLoaded().then((ok) => {
        if (!ok) throw new Error("share stack unavailable");
        return ShareCardChips.preview(build, () => "livery-" + (draft.name || "custom"), () => "My APEX 26 livery, remix it" + (code ? ": " + code : ""));
      }).catch(() => { status.textContent = "Design card unavailable on this device."; }).finally(() => { sharing = false; });
    }, shareRow);
    shareBtn.id = "cs-liv-design-card"; shareBtn.className = "sel-chip";
    section("REVIEW & SAVE", "Undo or compare your edits, then name and save this paint job, or share it as a design card a friend can remix.", [], [historyRow, status, api.nameRow, shareRow, api.saveRow]);
    // One SPINE TOP selection, divided by purpose rather than a wall of pills.
    // `tricolour` is both a fixed graphic id and an adjustable pattern, so the sheet builds its
    // pill twice: keep one button per choice.
    const group = api.spineRow.querySelector(".cs-liv-ed-finish"), seen = new Set();
    const choices = Array.from(group.querySelectorAll("button")).filter((b) => !seen.has(b.dataset.csPill) && seen.add(b.dataset.csPill));
    const marks = ["logo", "none", "bigmark", "wordmark", "number"];
    group.replaceChildren();
    for (const [label, accepts] of [
      ["MARKS & IDENTITY", (id) => marks.includes(id)],
      ["FIXED GRAPHICS", (id) => !marks.includes(id) && !LiveryDesign.PATTERNS.includes(id)],
      ["ADJUSTABLE PATTERNS", (id) => LiveryDesign.PATTERNS.includes(id)],
    ]) {
      const labelNode = document.createElement("span"); labelNode.className = "cs-liv-ed-sec";
      labelNode.textContent = label; labelNode.style.flexBasis = "100%"; group.appendChild(labelNode);
      for (const b of choices) if (accepts(b.dataset.csPill.split(":")[1])) group.appendChild(b);
    }
    // ONE CAR AREA AT A TIME (livery editor audit 2026-10-18, reorganization option B). On a phone
    // the editor pane leaves ~200 px for controls, and ~70 rows in one scroll put UNDO, NAME and
    // SAVE a long way below the first colour. Each setting lives in exactly one area tab; CANCEL /
    // SAVE stay pinned under the panes (CSS), and the rows a first paint job rarely needs sit
    // under ADVANCED at the foot of their area. Rows only move between containers, so their
    // handlers, dependency rules and the draft are untouched by a tab switch.
    const AREAS = [
      ["quick", "QUICK START", ["COLOUR PALETTE"]],
      ["body", "BODY", ["BODY SHAPE & PAINT"]],
      ["cover", "ENGINE COVER", ["ENGINE COVER — SHAPE & PAINT", "SPINE TOP — ARTWORK & COLOURS", "SPINE PATTERN — SIZE & PLACEMENT", "COVER SIDES & TAIL LINK"]],
      ["wings", "WINGS", ["WINGS"]], ["fin", "TAIL FIN", ["TAIL FIN"]], ["marks", "MARKS & NUMBERS", ["TEAM MARKS & NUMBERS"]],
      ["cockpit", "COCKPIT", ["COCKPIT & CAMERA"]], ["wheels", "WHEELS", ["WHEELS & BRAKES"]],
      ["running", "RUNNING GEAR", ["FLOOR, SUSPENSION & RUNNING GEAR"]], ["helmet", "HELMET", ["HELMET"]],
    ];
    const ADVANCED = new Set(["podFinish", "coverFinish", "wingFinish", "finFinish", "haloFinish", "mirrorFinish", "coverBind", "finHandoff",
      "logo3", "lower", "upper", "bodySplit", "noseStripe", "accent", "spineHeight", "coverVents", "tcam", "sidewallInk",
      "patternPlacement", "patternSide", ...Object.keys(LiveryDesign.RANGES)]);
    const QUICK = ["c1", "c2", "finish"];
    const keyOfRow = (r) => { for (const [k, row] of fields) if (row === r) return k; return ""; };
    const nodes = Array.from(root.children).filter((n) => n.hasAttribute("data-liv-section"));
    const first = nodes[0];
    const tablist = document.createElement("div"); tablist.setAttribute("role", "tablist"); tablist.setAttribute("aria-label", "Livery areas");
    // ScrollFade masks the tablist, background included: the sticky, opaque box is this unmasked parent (#14348).
    const strip = document.createElement("div"); strip.setAttribute("data-liv-strip", ""); strip.appendChild(tablist);
    root.insertBefore(strip, first);
    const panes = [];
    for (const [id, title, sections] of AREAS) {
      let list = nodes.filter((n) => sections.includes(n.getAttribute("data-liv-section")));
      if (id === "quick") list = [historyRow, status, api.nameRow, shareRow, ...list, ...QUICK.map((k) => fields.get(k))].filter(Boolean);
      else list = list.filter((n) => !QUICK.includes(keyOfRow(n)));
      if (!list.some((n) => n && !n.classList.contains("cs-liv-ed-sec") && !n.classList.contains("cs-opt-desc"))) continue;
      const pane = document.createElement("div"); pane.setAttribute("role", "tabpanel"); pane.id = "cs-liv-pane-" + id;
      const advanced = list.filter((n) => ADVANCED.has(keyOfRow(n)) || n === actionRow);
      for (const n of list) if (!advanced.includes(n)) pane.appendChild(n);
      if (advanced.length) {
        const head = document.createElement("div"); head.className = "cs-liv-ed-sec"; head.textContent = "ADVANCED";
        head.setAttribute("role", "heading"); head.setAttribute("aria-level", "4"); pane.appendChild(head);
        for (const n of advanced) pane.appendChild(n);
      }
      const tab = document.createElement("button"); tab.type = "button"; tab.className = "cs-liv-ed-none";
      tab.setAttribute("role", "tab"); tab.id = "cs-liv-tab-" + id; tab.textContent = title;
      tab.setAttribute("aria-controls", pane.id); pane.setAttribute("aria-labelledby", tab.id);
      tablist.appendChild(tab); root.insertBefore(pane, api.saveRow);
      panes.push({ id, tab, pane });
    }
    for (const n of nodes) if (n.getAttribute("data-liv-section") === "REVIEW & SAVE" && n !== api.saveRow && !panes.some((p) => p.pane.contains(n))) n.remove();
    const TAB_KEY = "apex26.liveryTab";
    let shown = -1;
    function showTab(i, focus) {
      panes.forEach((p, j) => {
        const on = i === j;
        p.pane.hidden = !on; p.tab.setAttribute("aria-selected", String(on)); p.tab.tabIndex = on ? 0 : -1;
        p.tab.classList.toggle("active", on);
      });
      if (api.scrollRoot) api.scrollRoot.scrollTop = 0;
      try { sessionStorage.setItem(TAB_KEY, panes[i].id); } catch (_) { /* private mode: the tab just resets */ }
      if (focus) panes[i].tab.focus();
      if (i !== shown) { shown = i; if (api.view) api.view(panes[i].id); }   // the host turns the camera to the area
    }
    panes.forEach((p, i) => { p.tab.onclick = () => showTab(i, false); });
    tablist.onkeydown = (e) => {
      const at = panes.findIndex((p) => p.tab.getAttribute("aria-selected") === "true");
      const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: panes.length - 1 }[e.key];
      if (to == null) return;
      e.preventDefault(); showTab((to + panes.length) % panes.length, true);
    };
    let remembered = "";
    try { remembered = sessionStorage.getItem(TAB_KEY) || ""; } catch (_) { /* no storage */ }
    showTab(Math.max(0, panes.findIndex((p) => p.id === remembered)), false);
    // CHOICES THAT ONLY ACT ON SOME CARS, measured by the 2026-10-18 livery editor
    // audit (D5, D6): each one changed neither mesh nor atlas outside its `when`, so it greys
    // like every other dependent row instead of looking broken. (HALO FINISH is not one: since #2829 it
    // lands on an unset or grey halo too, car3d.js haloOn.)
    const rules = [
      { pill: "coverBind:spineOnly", when: () => draft.spineLogo === "cap", why: "Changes only the CAP design in SPINE TOP" },
      { pill: "finHandoff:contrast", when: () => (draft.finShape || "standard") !== "none", why: "Needs a tail fin — pick a FIN SHAPE other than NONE" },
    ];
    const pills = Array.from(root.querySelectorAll("button"));
    for (const rule of rules) if (rule.pill) rule.pill = pills.find((b) => b.dataset.csPill === rule.pill) || null;
    bindings.push(() => {
      for (const rule of rules) {
        const off = !rule.when();
        if (rule.pill === null) continue;
        if (rule.pill) { propIf(rule.pill, "disabled", off); propIf(rule.pill, "title", off ? rule.why : ""); }
      }
    });
    // WHY IT IS GREY, ON SCREEN. Every dependency wrote its reason to `title`, a hover tooltip:
    // a phone never shows one and a screen reader never reads it (audit D2). One line under
    // each greyed row, or under a live row for its dead choices, carries the same text, and
    // every control in the row is described by it (aria-describedby; the line itself is
    // aria-hidden so a label row does not read it twice). The sheet's own pass runs after
    // ours in applyPreview, so this reads the settled state a microtask later.
    const reasons = new Map();
    let reasonSeq = 0;
    function describe(el, id, on) {
      const was = el.getAttribute("aria-describedby"), ids = (was || "").split(" ").filter((x) => x && x !== id);
      if (on) ids.push(id);
      if (ids.length) { if (was !== ids.join(" ")) el.setAttribute("aria-describedby", ids.join(" ")); }
      else if (was !== null) el.removeAttribute("aria-describedby");
    }
    function explain() {
      for (const r of root.querySelectorAll(".cs-liv-ed-row, .tune-row")) {
        let text = "";
        if (r.getAttribute("aria-disabled") === "true") text = r.title;
        else {
          const why = [];
          for (const b of r.querySelectorAll("button")) if (b.disabled && b.title && !b.dataset.csColour) why.push(b.textContent + " — " + b.title);
          text = why.join(" · ");
        }
        let line = reasons.get(r);
        if (!text && !line) continue;
        if (!line) {
          line = document.createElement("span"); line.dataset.livWhy = "";
          line.id = "cs-liv-why-" + ++reasonSeq; line.setAttribute("aria-hidden", "true"); reasons.set(r, line);
        }
        for (const c of [r, ...r.querySelectorAll("button, input")]) if (c !== line) describe(c, line.id, !!text);
        if (!text) { line.remove(); reasons.delete(r); continue; }
        if (line.parentNode !== r) r.appendChild(line);
        propIf(line, "textContent", text);
      }
    }
    // TAIL STYLE "team" paints one of the named motifs (McLaren's is CHEVRON), so it says which:
    // otherwise its named twin looks like a pill that changes nothing (audit D7).
    const teamTail = pills.find((b) => b.dataset.csPill === "finStyle:team");
    const kind = teamTail && api.teamId && typeof LiveryTex !== "undefined" && LiveryTex.tailStyleOf && LiveryTex.tailStyleOf(api.teamId);
    if (kind) teamTail.textContent = "TEAM · " + (LABELS[kind] || kind).toUpperCase();
    // #10710 H3: a drag explains once a frame; a commit still explains on the microtask.
    let qFrame = false, qTick = false, dragging = false;
    bindings.push(() => {
      if (dragging && typeof requestAnimationFrame === "function") {
        if (!qFrame) { qFrame = true; requestAnimationFrame(() => { qFrame = false; explain(); }); }
      } else if (!qTick) { qTick = true; Promise.resolve().then(() => { qTick = false; explain(); }); }
    });
    sync();
    return Object.freeze({
      changed(drag) {
        if (comparing) api.preview(draft);
        comparing = false; if (!restoring) h.record(draft, !!drag);
        dragging = !!drag;
        try { sync(); } finally { dragging = false; }
      },
      // Edits since the editor opened (CANCEL arms first); per key, as restore() reorders keys (#11330 H7).
      dirty: (o = h.original()) => Object.keys({ ...draft, ...o }).some((k) => JSON.stringify(draft[k]) !== JSON.stringify(o[k])),
    });
  }
  return Object.freeze({ attach, attrIf, propIf, label: nameOf });
})();
