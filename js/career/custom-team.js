/* Apex 26 — MY TEAM: load/sync, customize dialog, emblem upload.
 * CustomTeam.create(hooks) — game.js passes mesh-cache invalidation and the
 * garage/select rebuild hooks; putBoundedMesh stays in game.js. */
"use strict";

const CustomTeam = (function () {

  const CZ_LIV_FIELDS = [
    ["cz-stripe", "stripe"], ["cz-nosestripe", "noseStripe"], ["cz-detail", "accent"],
    ["cz-nose", "nose"], ["cz-pod", "pod"], ["cz-wing", "wing"],
    ["cz-fin", "fin"], ["cz-finart", "finArt"], ["cz-logo", "logo"],
    ["cz-logo2", "logo2"], ["cz-logo3", "logo3"],
    ["cz-halo", "halo"]
  ];

  const CUSTOM_LOGO_KEY = "customLogo";
  const CUSTOM_LOGO_MAX = 384;
  const CUSTOM_LOGO_BYTES = 8 * 1024 * 1024;

  // A real team's driver or a free agent already races this number (the helmet is picked by number).
  function numberTaken(n) {
    const held = (d) => d.num === n;
    return Teams.LIST.some((t) => Teams.isReal(t) && t.drivers.some(held)) || Career.freeAgents().some(held);
  }

  /** The code and number rules of a player's own driver, for NEW CAREER and the editor's SAVE (#16433). */
  function driverErrors(d) {
    const out = {};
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

  function create(hooks) {
    const {
      $, store, Teams, DEFAULT_CUSTOM, hexToRgb, rgbToHex,
      invalidateDecalTextures, invalidateCustomMeshCaches, spMeshBust,
      getLivDraftOverride, setLivDraftOverride, getSoundOn, GameAudio,
      getEls, getTeamIdx, setTeamIdx, getDriverIdx, setDriverIdx, buildSelect, buildSetup,
      isCarsetupVisible, announce,
    } = hooks;

    let logoGeneration = 0;
    // The open dialog's unsaved logo: undefined = not edited, null = CLEARed. SAVE writes it, BACK drops it (#16436).
    /** @type {string | null | undefined} */ let logoEdit;
    let czFinish = "gloss";
    let czPreviewKey = "";

    // A STORED CUSTOM TEAM IS PLAYER INPUT. It rides in a garage file, which
    // js/ui/settings-export.js reads off disk, and syncCustomTeam() pushes
    // whatever comes back straight into Teams.LIST — where SaveMigrate's
    // seasonRoster() does `team.drivers.forEach(...)` at boot. `{}` in that key
    // was a TypeError before the menu painted. A wrong `id` is the quieter
    // half: the splice that removes the previous custom entry matches on
    // "custom", so every sync would push ANOTHER team onto the grid.
    // Repair rather than discard — the player's name and colours are not the
    // corrupt field, and losing them to a bad `drivers` array is its own bug.
    // Teams.sanitizeCustom rebuilds every field to the save dialog's limits
    // (length caps, control characters, num 0-99, a bounded roster): the
    // dialog's clean() only ever guarded what was TYPED, never what was loaded.
    function identityGet(key, fallback) { return typeof Career !== "undefined" && Career.identityValue ? Career.identityValue(key, fallback) : fallback; }
    // True after a write through Career.setIdentityValues, whose success fires
    // the identity listener (init) — and that already runs syncCustomTeam.
    let viaCareer = false;
    function careerApi() { return typeof Career !== "undefined" ? Career : null; }
    function identitySet(values, driver) {
      const C = careerApi();
      viaCareer = !!(C && C.inCareer() && C.data().flavour === "myteam" && C.setIdentityValues);
      if (viaCareer) return C.setIdentityValues(values, driver);
      // Each key by name: a computed key hides the writer (store-registry.test.mjs).
      if (CUSTOM_LOGO_KEY in values) store.set(CUSTOM_LOGO_KEY, values[CUSTOM_LOGO_KEY]);
      if (values.customTeam) store.set("customTeam", values.customTeam);
      return true;
    }
    function keptIdentity(values, driver) {   // a career refusal keeps the dialog (#5657)
      let kept = false;
      try { kept = identitySet(values, driver) !== false; } catch (_) {}
      if (!kept && announce) announce("TEAM NOT SAVED", 3, "info");
      return kept;
    }
    function loadCustomTeam() {
      return Teams.sanitizeCustom(identityGet("customTeam", store.get("customTeam", DEFAULT_CUSTOM)));
    }
    function customTeamIndex() { return Teams.LIST.findIndex((t) => t.id === "custom"); }

    function syncCustomTeam() {
      // WHICH legend is fielded, read BEFORE the splice. Mid-sync the list is
      // [… legends, custom], so a selected MY TEAM (old index n-2) reads as
      // "Legends is selected" and legendSeat() answered MY TEAM's driver seat:
      // saving MY TEAM, or a foreign-tab write, flipped the pick to Schumacher
      // and wiped its tuned build. Absent entry = BOOT: legendSeat() after the
      // push, where the saved index names the slot about to be appended.
      const keep = legendsTeamIndex() >= 0 ? legendSeat() : undefined;
      const i = customTeamIndex();
      if (i >= 0) Teams.LIST.splice(i, 1);
      Teams.LIST.push(loadCustomTeam());
      invalidateDecalTextures("custom");
      invalidateCustomMeshCaches();
      syncLegendsTeam(keep);      // …and LEGENDS stays the entry after it
    }


    // What TrackPit.row() copies from MY TEAM into the built world. After an edit the
    // world's own copy differs, and game.js rebuilds it (#14964).
    function rowRev() {
      const t = Teams.LIST[customTeamIndex()] || DEFAULT_CUSTOM;
      return JSON.stringify([t.name, t.short, t.color, t.color2, t.livery?.logo3]);
    }
    function rowStale(track) {
      const b = track?.pit?.row?.boxes.find((x) => x.team === "custom");
      return !!b && JSON.stringify([b.name, b.short, b.col, b.col2, b.logo3]) !== rowRev();
    }


    function legendsTeamIndex() { return Teams.LIST.findIndex((t) => t.id === "legends"); }

    /* THE LEGENDS TEAM — its own entry beside the custom one, so MY TEAM stays
     * the player's. Rebuilt in place rather than appended once, because a team
     * record carries colours, stats, tier and livery and every one of those is
     * per-legend: Fangio is a tier-0 silver car, Graham Hill a tier-3 gold one.
     *
     * `drivers` is the whole roster either way, so the select screen's ordinary
     * DRIVER picker is the legend picker and there is no second screen to build.
     * The team still grids ONE car (js/game.js seatsFor).
     *
     * `seat` is a roster INDEX — what the picker moves — not an id. It clamps
     * rather than throwing, because a saved pick outlives a roster edit. */
    function syncLegendsTeam(seat) {
      if (typeof Legends === "undefined" || !Legends.LIST.length) return;
      const n = Legends.LIST.length;
      const want = Math.min(Math.max((seat != null ? seat : legendSeat()) | 0, 0), n - 1);
      const t = Legends.team(Legends.LIST[want].id); if (!t) return;
      const i = legendsTeamIndex();
      // WHICH legend the slot held a moment ago, read BEFORE the splice: it is
      // what tells a genuine switch (Fangio -> Senna) apart from a re-sync of
      // the same seat, and only a switch may touch the player's sheet.
      const prev = i >= 0 && Teams.LIST[i] ? Teams.LIST[i].legend : null;
      if (i >= 0) Teams.LIST.splice(i, 1);
      Teams.LIST.push(t); seedLegendParts(Legends.LIST[want].id, prev);
      invalidateDecalTextures("legends"); invalidateCustomMeshCaches();
    }

    /* THE PERIOD CAR HAS TO REACH THE GARAGE SHEET, not just the team record.
     * A team's `factory` build is what an AI car is rendered from, so a legend
     * DUEL RIVAL already arrives in the right machine. The player's own seat
     * reads `parts.legends` instead, and an empty sheet resolves to Parts
     * DEFAULTS — stock engine, medium aero, standard suspension — so picking
     * Fangio in the garage handed you a 2026 chassis in Silver Arrow paint
     * while duelling him produced the 1954 car. Same legend, two machines,
     * depending on which side of the grid you stood on.
     *
     * WHEN IT WRITES, and the reason each case is separate. Twelve legends
     * share the one `legends` id, so there is one sheet between them:
     *   - sheet EMPTY: seed it. Nothing of the player's is at stake.
     *   - a real SWITCH (prev is a different legend): reseed. You asked for
     *     Senna, you get the MP4/4, not Fangio's build wearing Senna's paint.
     *   - anything else — boot, a re-sync, the same seat again — leave it, or
     *     every reload would wipe a build the player spent credits on.
     * The cost of the middle case is that tuning does not survive switching
     * legend, which is the honest trade for one shared slot: the alternative
     * is a sheet that silently belongs to whoever you picked first. */
    function seedLegendParts(id, prev) {
      if (!Legends.parts) return;
      const period = Legends.parts(id); if (!period) return;
      // getStored, not get: garage-defaults ships a parts.legends build, so get()
      // is never empty and a fresh install would keep that build for legend 0.
      const cur = store.getStored("parts.legends");
      const empty = !cur || !Object.keys(cur).length;
      if (!empty && (prev == null || prev === id)) return;
      store.set("parts.legends", period);
    }


    // Which legend the team is fielding: driverIdx when Legends is the selected
    // team, otherwise whatever it was last built with — so browsing other teams
    // does not silently repaint the Legends car.
    // AT BOOT the entry is not in the list yet: it is about to be appended, at
    // the index the SAVED team already names. Reading only a present entry
    // built legend 0 on every load, so a saved Fangio came back as Fangio's
    // chip and sheet in Schumacher's paint, crest, car name and stats.
    function legendSeat() {
      const i = legendsTeamIndex();
      if (getTeamIdx() === (i >= 0 ? i : Teams.LIST.length)) return getDriverIdx ? getDriverIdx() : 0;
      const cur = i >= 0 ? Teams.LIST[i] : null, was = cur && typeof Legends !== "undefined" ? Legends.seatOf(cur.legend) : -1;
      return was >= 0 ? was : 0;
    }



    function loadCustomLogo() { try { return identityGet(CUSTOM_LOGO_KEY, store.get(CUSTOM_LOGO_KEY, null)); } catch (_) { return null; } }

    function applyCustomLogo(dataUrl) {
      if (typeof LiveryTex === "undefined" || !LiveryTex.setTeamLogo) return;
      LiveryTex.setTeamLogo("custom", dataUrl || null);
    }

    function showLogo(dataUrl) {
      applyCustomLogo(dataUrl);
      refreshCustomLogoUi(dataUrl);
      invalidateDecalTextures("custom");
      spMeshBust();
    }
    function dropLogoEdit() {
      ++logoGeneration;   // an upload still decoding goes with it
      if (logoEdit === undefined) return;
      logoEdit = undefined;
      applyCustomLogo(loadCustomLogo());
    }

    const logoFits = (url) => url.length <= SaveMigrate.LIMITS.LOGO_CHARS_MAX;
    // PNG keeps the alpha. Grain can pass the cap at 384 px, so redraw smaller until it
    // fits; null when even 1 px does not (#16307).
    function encodeLogo(img) {
      const long = Math.max(1, img.width, img.height);
      for (let side = Math.min(CUSTOM_LOGO_MAX, long); side >= 1; side = Math.floor(side * 0.85)) {
        const w = Math.max(1, Math.round(img.width * side / long)), h = Math.max(1, Math.round(img.height * side / long));
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        c.getContext("2d").drawImage(img, 0, 0, w, h);
        const url = c.toDataURL("image/png");
        if (logoFits(url)) return url;
      }
      return null;
    }

    // A logo stored before the cap was enforced is refused by every career and garage file:
    // refit it once. A failure keeps it, and a newer logo wins.
    function refitStoredLogo() {
      const old = store.get(CUSTOM_LOGO_KEY, null);
      if (typeof old !== "string" || logoFits(old)) return;
      const img = new Image();
      img.onload = () => {
        try {
          const url = encodeLogo(img);
          if (url && store.get(CUSTOM_LOGO_KEY, null) === old) store.set(CUSTOM_LOGO_KEY, url);
        } catch (_) { /* undecodable: keep what is stored */ }
      };
      img.src = old;
    }

    // done(null, why): refused (#13012)
    function readLogoFile(file, done, current) {
      if (typeof file.size === "number" && file.size > CUSTOM_LOGO_BYTES) return done(null, "LOGO TOO LARGE");
      if (file.type && !/^image\/|^application\/octet-stream$/.test(file.type)) return done(null, "LOGO NOT AN IMAGE");
      const fr = new FileReader();
      fr.onload = () => {
        if (!current()) return;
        const img = new Image();
        img.onload = () => {
          if (!current()) return;
          let url;
          try { url = encodeLogo(img); } catch (_) { return done(null); }
          done(url, "LOGO TOO LARGE");
        };
        img.onerror = () => done(null); img.src = fr.result;
      };
      fr.onerror = () => done(null);
      fr.onabort = fr.onerror;
      fr.readAsDataURL(file);
    }


    // The mark rows LiveryTex can paint for MY TEAM right now (key → label), or
    // null when it cannot say. SAVE and the preview drop the rest (#13010 m2).
    function czShownMarks() {
      const slots = (typeof LiveryTex !== "undefined" && LiveryTex.markSlots)
        ? LiveryTex.markSlots("custom") : null;
      return slots ? new Map(slots.map((s) => [s.key, s.label])) : null;
    }


    function czOpen() { const d = getEls().customize; return !!d && !d.hidden; }

    function czSyncMarkRows() {
      const shown = czShownMarks();
      if (!shown) return;
      for (const [domId, key] of CZ_LIV_FIELDS) {
        if (key !== "logo" && key !== "logo2" && key !== "logo3") continue;
        const input = $(domId), row = input && input.closest(".cz-row");
        if (!row) continue;
        row.hidden = !shown.has(key);
        const label = row.querySelector("label");
        if (label && shown.has(key)) label.textContent = shown.get(key);
      }
      const box = $("cz-logo2"), out = $("cz-logo3"), none = $("cz-logo3-none");
      if (box && out && !shown.has("logo2") && !box.classList.contains("cz-off") &&
          out.classList.contains("cz-off")) {
        out.value = box.value;
        out.classList.remove("cz-off");
        if (none) none.classList.remove("active");
      }
      // Re-preview so the draft matches SAVE: a copied outline is shown before
      // it can be stored (#13010 m3). A closed dialog sets no draft —
      // openCustomize re-reads every field.
      if (czOpen()) czPreview(true);
    }


    function refreshCustomLogoUi(dataUrl) {
      const prev = $("cz-logo-prev");
      if (!prev) return;
      prev.hidden = !dataUrl;
      if (dataUrl) prev.src = dataUrl;
      czSyncMarkRows();
    }

    function czSetFinish(value) {
      czFinish = value || "gloss";
      for (const btn of document.querySelectorAll("#cz-finish [data-cz-finish]"))
        btn.classList.toggle("active", btn.dataset.czFinish === czFinish);
    }

    function czSetLivField(domId, arr) {
      const inp = $(domId), none = $(domId + "-none");
      if (arr) { inp.value = rgbToHex(arr); inp.classList.remove("cz-off"); none.classList.remove("active"); }
      else {
        inp.value = inp.value && /^#[0-9a-fA-F]{6}$/.test(inp.value) ? inp.value : "#ffffff";
        inp.classList.add("cz-off");
        none.classList.add("active");
      }
    }

    function czLivFromDialog() {
      const prev = loadCustomTeam();
      const liv = Object.assign({}, DEFAULT_CUSTOM.livery || {}, (prev && prev.livery) || {});
      for (const [, key] of CZ_LIV_FIELDS) delete liv[key]; delete liv.finish;
      // A mark row LiveryTex hides (an emblem has no `logo2`) keeps its input,
      // so a stale colour would be saved and return on CLEAR (#13010 m2).
      const shown = czShownMarks();
      CZ_LIV_FIELDS.forEach(([domId, key]) => {
        if (shown && /^logo/.test(key) && !shown.has(key)) return;
        if (!$(domId).classList.contains("cz-off")) liv[key] = hexToRgb($(domId).value);
      });
      if (czFinish && czFinish !== "gloss") liv.finish = czFinish;
      return liv;
    }


    // The text/swatch half is instant; the livery draft + mesh bust ride a short
    // debounce (a colour drag fires `input` every tick) and flush on `change`.
    let czPreviewTimer = null;
    function czPreview3d() {
      czPreviewTimer = null;
      const liv = Object.assign(
        { id: "default", c1: hexToRgb($("cz-color").value), c2: hexToRgb($("cz-color2").value) },
        czLivFromDialog());
      setLivDraftOverride({ teamId: "custom", liv });
      // The decal atlas (LOGO TINT / MONOGRAM / OUTLINE rows) is cached per
      // team and was only dropped on SAVE, so those rows did nothing live.
      // Keyed like the garage's livePreviewDraft: input events repeat, and
      // NAME/SHORT/CODE/NUM never reach the mesh, so only a changed draft busts it.
      const key = JSON.stringify(liv);
      if (key !== czPreviewKey) { czPreviewKey = key; invalidateDecalTextures("custom"); spMeshBust(); }
    }
    function czPreview(flush) {
      $("cz-swatch1").style.background = $("cz-color").value;
      $("cz-swatch2").style.background = $("cz-color2").value;
      const code = ($("cz-code").value || "YOU").toUpperCase(), short = ($("cz-short").value || "YOU").toUpperCase();
      $("cz-pvtext").textContent = `#${$("cz-num").value || "99"} ${code}${code === short ? "" : " · " + short}`;
      $("cz-pvtext").style.color = $("cz-color").value;
      if (czPreviewTimer != null) { clearTimeout(czPreviewTimer); czPreviewTimer = null; }
      if (flush === true) czPreview3d();
      else czPreviewTimer = setTimeout(czPreview3d, 75);
    }

    function czClearPreview() {
      if (czPreviewTimer != null) { clearTimeout(czPreviewTimer); czPreviewTimer = null; }
      setLivDraftOverride(null);
      czPreviewKey = "";
      invalidateDecalTextures("custom");
      spMeshBust();
    }

    function careerDriver() {
      const C = careerApi(), c = C && C.inCareer && C.inCareer() && C.data && C.data();
      return c && c.flavour === "myteam" && c.driver || null;
    }
    // Why SAVE refused, in the preview line under CODE and CAR NUMBER; no input clears it.
    let czNote = null;
    function czRefuse(input, text) {
      if (!czNote) {
        if (!input) return;
        czNote = document.createElement("span");
        czNote.id = "cz-error";
        czNote.setAttribute("role", "alert");
        $("cz-preview").appendChild(czNote);
      }
      czNote.textContent = text || "";
      for (const f of [$("cz-code"), $("cz-num")]) {
        f.setAttribute("aria-invalid", String(f === input));
        f.setAttribute("aria-describedby", "cz-error");
      }
      if (input) { input.focus(); czNote.scrollIntoView({ block: "center" }); }
    }

    // A code or number the team already has is kept, so its other fields still save.
    function czDriverRefused(saved, next) {
      const typed = $("cz-num").value, num = String(typed).trim() ? Number(typed) : next.num;   // blank takes the placeholder; 2.5 is refused
      const errs = driverErrors({ code: next.code, num });
      if (errs.code && next.code !== String(saved.code || "").toUpperCase()) { czRefuse($("cz-code"), errs.code); return true; }
      if (errs.num && num !== saved.num) { czRefuse($("cz-num"), errs.num); return true; }
      return false;
    }

    function openCustomize() {
      dropLogoEdit();   // another tab's team reloads an open dialog
      const ct = loadCustomTeam();
      $("cz-name").value = ct.name;
      $("cz-short").value = ct.short;
      $("cz-color").value = rgbToHex(ct.color);
      $("cz-color2").value = rgbToHex(ct.color2);
      const d0 = careerDriver() || ct.drivers[0];
      $("cz-driver").value = d0.name;
      $("cz-code").value = d0.code;
      $("cz-num").value = d0.num;
      const liv = ct.livery || {};
      CZ_LIV_FIELDS.forEach(([domId, key]) => czSetLivField(domId, liv[key] || null));
      czSetFinish(liv.finish);
      refreshCustomLogoUi(loadCustomLogo());
      czPreview(true); czRefuse();
      getEls().customize.hidden = false;
    }

    function wireDialog() {
      ["cz-name", "cz-short", "cz-color", "cz-color2", "cz-code", "cz-num"].forEach((id) => {
        const el = $(id);
        el.addEventListener("input", () => czPreview());
        el.addEventListener("change", () => czPreview(true));
      });
      for (const el of [$("cz-code"), $("cz-num")]) el.addEventListener("input", () => czRefuse());
      CZ_LIV_FIELDS.forEach(([domId]) => {
        const el = $(domId);
        el.addEventListener("change", () => czPreview(true));
        el.addEventListener("input", () => {
          el.classList.remove("cz-off");
          $(domId + "-none").classList.remove("active");
          czPreview();
        });
        $(domId + "-none").onclick = () => {
          $(domId).classList.add("cz-off");
          $(domId + "-none").classList.add("active");
          czPreview(true);
          if (getSoundOn()) GameAudio.uiTick();
        };
      });
      for (const btn of document.querySelectorAll("#cz-finish [data-cz-finish]")) {
        btn.onclick = () => { czSetFinish(btn.dataset.czFinish); czPreview(true); if (getSoundOn()) GameAudio.uiTick(); };
      }
      $("cz-cancel").onclick = () => { dropLogoEdit(); czClearPreview(); getEls().customize.hidden = true; };
      $("cz-save").onclick = () => {
        // SAVE edits the dialog's fields only: an imported team keeps its tier,
        // engine and second driver (#5046). It stores what the loader would keep:
        // Teams.sanitizeCustom uppercases before the code-point cut (#5046),
        // strips control and bidi characters (#10290 C3) and clamps #0-99.
        const prev = loadCustomTeam();
        const ct = Teams.sanitizeCustom({
          ...prev,
          name: $("cz-name").value,
          short: $("cz-short").value,
          color: hexToRgb($("cz-color").value),
          color2: hexToRgb($("cz-color2").value),
          livery: czLivFromDialog(),
          drivers: [{
            name: $("cz-driver").value,
            code: $("cz-code").value,
            num: parseInt($("cz-num").value, 10)
          }, ...prev.drivers.slice(1)]
        });
        if (czDriverRefused(careerDriver() || prev.drivers[0], ct.drivers[0])) return;
        // One write for both, so a refusal keeps the whole dialog.
        const values = logoEdit === undefined ? { customTeam: ct } : { [CUSTOM_LOGO_KEY]: logoEdit, customTeam: ct };
        if (!keptIdentity(values, careerDriver() && ct.drivers[0])) return;
        logoEdit = undefined;
        if (!viaCareer) syncCustomTeam();   // the career path synced already (#9463)
        // Inside a career the CONTRACT picks the car: saving the design must
        // not swap a driver career's seat for MY TEAM (the contracted car
        // became an AI and the points went to custom:0). A MY TEAM career
        // already races this team, so it loses nothing.
        if (!careerApi()?.inCareer?.()) { setTeamIdx(customTeamIndex()); setDriverIdx(0); store.set("team", getTeamIdx()); store.set("driver", 0); }
        getEls().customize.hidden = true; czClearPreview(); buildSelect();
        if (isCarsetupVisible()) buildSetup();
        if (getSoundOn()) GameAudio.uiSelect();
      };
      // UPLOAD is a real button: a <label for> cannot take focus, so keyboard
      // and pad players had no way to reach the (hidden) file input at all.
      $("cz-logo-up").onclick = () => $("cz-logofile").click();
      $("cz-logofile").addEventListener("change", (e) => {
        const f = e.target.files && e.target.files[0]; if (!f) return;
        const generation = ++logoGeneration, current = () => generation === logoGeneration;
        readLogoFile(f, (dataUrl, why) => {
          if (!current()) return;
          // An unreadable, undecodable or refused file says so (#10290 C4).
          if (!dataUrl) return announce && announce(why || "LOGO NOT LOADED", 3, "info");
          // The dialog closed (not by BACK) while this file decoded: write it now.
          if (czOpen()) logoEdit = dataUrl;
          else if (!keptIdentity({ [CUSTOM_LOGO_KEY]: dataUrl })) return;
          showLogo(dataUrl);
          if (getSoundOn()) GameAudio.uiSelect();
        }, current);
        e.target.value = "";
      });
      $("cz-logo-clear").onclick = () => {
        ++logoGeneration;
        logoEdit = null;
        showLogo(null);
        if (getSoundOn()) GameAudio.uiTick();
      };
    }

    function wireStoreSubscribe() {
      if (!store.subscribe) return;
      store.subscribe((change) => {
        if (!change || !change.foreign) return;
        if (change.clear || change.key === "customTeam") {
          syncCustomTeam();
          try { spMeshBust(); } catch (_) { /* garage scene may not be up yet */ }
          // An open dialog would SAVE its stale fields over the other tab's
          // team: reload them from the store and say so (#13010 m1).
          if (czOpen()) {
            openCustomize();
            if (announce) announce("TEAM CHANGED IN ANOTHER TAB", 3, "info");
          }
        }
        if (change.clear || change.key === "customLogo") {
          ++logoGeneration; logoEdit = undefined;
          const url = change.clear ? null : loadCustomLogo();
          applyCustomLogo(url);
          try { invalidateDecalTextures("custom"); } catch (_) { /* decal cache later */ }
          try { spMeshBust(); } catch (_) { /* garage scene may not be up yet */ }
          try { refreshCustomLogoUi(url); } catch (_) { /* customize DOM later */ }
        }
      });
    }

    function wireLiveryTexMarkChange() {
      if (typeof LiveryTex === "undefined" || !LiveryTex.onMarkChange) return;
      LiveryTex.onMarkChange(() => {
        invalidateDecalTextures("custom");
        spMeshBust();
        czSyncMarkRows();
      });
      applyCustomLogo(loadCustomLogo());
    }

    let inited = false;
    function init() {
      if (inited) return;
      inited = true;
      careerApi()?.onIdentityChange?.(() => {
        ++logoGeneration; logoEdit = undefined;
 syncCustomTeam();
 applyCustomLogo(loadCustomLogo());
 refreshCustomLogoUi(loadCustomLogo());
 spMeshBust();
      });
      wireDialog();
      // A race start hides every screen without BACK: the unsaved logo must not race.
      const box = getEls().customize;
      if (box && typeof MutationObserver === "function")
        new MutationObserver(() => { if (box.hidden && logoEdit !== undefined) dropLogoEdit(); }).observe(box, { attributes: true, attributeFilter: ["hidden"] });
      wireStoreSubscribe();
      wireLiveryTexMarkChange();
      refitStoredLogo();
    }

    // The six game.js calls (#7310 R9); every other helper stays internal.
    return { init, syncCustomTeam, syncLegendsTeam, openCustomize, rowRev, rowStale };
  }

  return { create, driverErrors };
})();
Object.freeze(CustomTeam);
