/* Apex 26 — CustomLiveries: persist / resolve / live-draft paint jobs out of
   js/game.js. Catalog entries stay in Liveries (js/car/liveries.js); this module
   owns the player-created list, the chosen id, resolveLivery's store.rev cache,
   the creator's unsaved draft override, and wingColorOf. One
   CustomLiveries.create({ store }) at boot — deps seam, not a widened G. */
"use strict";

const CustomLiveries = (function () {
  // Import doors use this before persistence so a custom row can never hide
  // behind a catalog row (catalog is resolved first), and two custom rows can
  // never claim the same identity. Sound, unique ids are left byte-for-byte
  // alone; repaired ids are deterministic so a garage file is a fixed point.
  function normalizeImported(teamId, rows, selectedId) {
    const team = typeof Teams !== "undefined" && Teams.LIST
      ? Teams.LIST.find((t) => t && t.id === teamId) : null;
    const catalog = team && typeof Liveries !== "undefined" && Liveries.forTeam
      ? Liveries.forTeam(team) : [];
    const catalogIds = new Set(catalog.map((l) => l && l.id).filter((id) => typeof id === "string"));
    // Reserve every sound original identity before allocating a suffix. Without
    // this pass, repairing `default` to `default_imported` could steal that id
    // from a legitimate later row and move its selection to the wrong paint.
    const used = new Set(catalogIds);
    for (const liv of Array.isArray(rows) ? rows : []) {
      if (liv && typeof liv.id === "string" && !catalogIds.has(liv.id)) used.add(liv.id);
    }
    const claimed = new Set();
    const nextSuffix = new Map();
    const remap = new Map();
    let repaired = 0;
    // Import path too: null / non-object rows must not reach `liv.id` (#4651).
    const liveries = (Array.isArray(rows) ? rows : []).filter((liv) => liv && typeof liv === "object").map((liv) => {
      const original = liv.id;
      // A missing, empty or non-string id is no identity at all: repair it like a
      // collision, or the first idless row keeps `id: undefined` (#10147 m1).
      const sound = typeof original === "string" && original !== "";
      if (sound && !catalogIds.has(original) && !claimed.has(original)) { claimed.add(original); return liv; }
      const stem = ((sound ? original : "custom") + "_imported").slice(0, 64);
      let id = stem, n = nextSuffix.get(stem) || 2;
      while (used.has(id)) {
        const suffix = "_" + n++;
        id = stem.slice(0, 64 - suffix.length) + suffix;
      }
      nextSuffix.set(stem, n);
      used.add(id);
      if (sound && !remap.has(original)) remap.set(original, id);
      repaired++;
      return Object.assign({}, liv, { id });
    });
    return {
      liveries,
      // A sibling duplicate leaves the first row on the original id, so its
      // selection remains meaningful. A catalog collision leaves no custom row
      // on that id and must follow the first repaired paint instead.
      selectedId: liveries.some((liv) => liv.id === selectedId)
        ? selectedId : (remap.has(selectedId) ? remap.get(selectedId) : selectedId),
      repaired,
      catalogAvailable: !!team && typeof Liveries !== "undefined" && !!Liveries.forTeam,
    };
  }

  function coherentImportedSelection(teamId, rows, selectedId) {
    const team = typeof Teams !== "undefined" && Teams.LIST
      ? Teams.LIST.find((t) => t && t.id === teamId) : null;
    // An unknown team or unavailable catalog is outside this importer's
    // authority. Preserve its value so a newer game's data is not rewritten.
    if (!team || typeof Liveries === "undefined" || !Liveries.forTeam) return selectedId;
    const catalog = Liveries.forTeam(team);
    const ids = new Set(catalog.map((l) => l && l.id).filter((id) => typeof id === "string"));
    for (const liv of Array.isArray(rows) ? rows : []) if (liv && typeof liv.id === "string") ids.add(liv.id);
    if (ids.has(selectedId)) return selectedId;
    return catalog[0] && typeof catalog[0].id === "string" ? catalog[0].id : selectedId;
  }

  function create(deps) {
    const { store, model } = deps;
    const paintId = teamId => model ? model + "_" + teamId : teamId;

    function identityOwner(teamId) {
      if (model || teamId !== "custom" || typeof Career === "undefined" || !Career.inCareer || !Career.inCareer()) return null;
      return Career.data && Career.data() && Career.data().flavour === "myteam" ? Career : null;
    }
    function identityValue(teamId, key, fallback) {
      const owner = identityOwner(teamId);
      return owner ? owner.identityValue(key, fallback) : store.get(key, fallback);
    }
    function setIdentityValue(teamId, key, value, options) {
      const owner = identityOwner(teamId);
      // A refused slot write must never fall through into the global GP paint.
      return owner ? owner.setIdentityValue(key, value) : store.set(key, value, options);
    }
    // Asked every frame: keep the key, never the value (career or another tab moves it).
    const fitKeys = new Map();
    function fitKeyOf(teamId) {
      let key = fitKeys.get(teamId);
      if (!key) fitKeys.set(teamId, key = "livery." + paintId(teamId));
      return key;
    }
    function getLiveryId(teamId) { return identityValue(teamId, fitKeyOf(teamId), "default"); }
    // Catalog / plain paint picks are session-usable when disk refuses; custom save-and-fit keeps requireDurable.
    function saveLiveryId(teamId, id) {
      const key = fitKeyOf(teamId);
      const owner = identityOwner(teamId);
      if (owner) return owner.setIdentityValue(key, id);
      return store.write(key, id).ok;
    }
    function sanitizeStoredLivery(row) {
      const clean = typeof SettingsExport !== "undefined" && SettingsExport._core && SettingsExport._core.cleanLivery;
      return clean ? clean(row) : (row && typeof row === "object" && !Array.isArray(row) ? row : null);
    }
    // Player-created liveries, stored per team as [{id,name,c1,c2,stripe?}].
    function getCustomLiveries(teamId) {
      // A MY TEAM identity captured before any livery was saved holds null here, not the [] fallback;
      // concat(null) puts a null row in the list and resolveLivery's find throws on it.
      const v = identityValue(teamId, "livery.custom." + paintId(teamId), []);
      if (!Array.isArray(v)) return [];
      return v.map(sanitizeStoredLivery).filter(Boolean);
    }
    function setCustomLiveries(teamId, arr) { return setIdentityValue(teamId, "livery.custom." + paintId(teamId), arr); }
    function saveAndFitLivery(teamId, oldId, liv) {
      const listKey = "livery.custom." + paintId(teamId), fitKey = fitKeyOf(teamId);
      const existing = getCustomLiveries(teamId);
      const replacing = existing.some(row => row.id === oldId);
      const others = existing.filter(row => row.id !== liv.id);
      const staged = others.concat([liv]);
      const final = replacing ? existing.map(r => r.id === oldId ? liv : r).filter(r => r === liv || r.id !== liv.id) : staged;
      const owner = identityOwner(teamId);
      if (owner) return { ok: owner.setIdentityValues({ [listKey]: final, [fitKey]: liv.id }) };
      // The two GP keys commit separately. Both ids resolve until the new fit
      // commits, even if the page closes or storage refuses every later write.
      const durable = { requireDurable: true };
      if (!store.set(listKey, staged, durable)) return { ok: false };
      if (!store.set(fitKey, liv.id, durable)) {
        store.set(listKey, existing, durable);   // best effort; the original is present either way
        return { ok: false };
      }
      const keptCopy = replacing && !store.set(listKey, final, durable);
      return { ok: true, keptCopy };
    }
    function removeCustomLivery(teamId, id) {
      const listKey = "livery.custom." + paintId(teamId), fitKey = fitKeyOf(teamId);
      const rows = getCustomLiveries(teamId).filter(row => row.id !== id);
      const selected = getLiveryId(teamId), fitted = selected === id;
      const owner = identityOwner(teamId);
      if (owner) return owner.setIdentityValues(fitted ? { [listKey]: rows, [fitKey]: "default" } : { [listKey]: rows });
      const durable = { requireDurable: true };
      // A session-only pick can leave the id being deleted fitted on disk.
      if ((fitted || store.sessionKeys?.().includes(fitKey)) && !store.set(fitKey, fitted ? "default" : selected, durable)) return false;
      if (store.set(listKey, rows, durable)) return true;
      if (fitted) store.set(fitKey, id, durable);   // both the old paint and default remain available
      return false;
    }
    // Full paint-job list for a team: catalog (default + specials + universal) + the
    // player's own creations.
    function getLiveries(team) { return Liveries.forTeam(team).concat(getCustomLiveries(team.id)); }
    // Resolve a team's chosen paint job -> { c1, c2, stripe } bodywork colours (its
    // own team colours for "default"). Everything that builds a car mesh paints with
    // these.
    // Transient un-saved paint job previewed live in the creator: { teamId, liv }.
    // Overrides the resolved livery for that one team while the creator is open.
    let livDraftOverride = null;
    // Memoized per team.id, invalidated by store.rev — during a race this resolves to
    // a cached object with zero localStorage access and zero per-frame allocation.
    const _livResolveCache = new Map();
    let _draftResolved = { src: null, val: null };
    function resolveLivery(team) {
      // The live creator draft wins while it is open — through the same field list
      // as a saved livery, so no editor row can stop short of the atlas or mesh.
      // migratePaint folds the retired keys (ridge, airbox) and drops the retired
      // inks on the way in, so ONE list is still the only thing the atlas reads.
      // One resolved object per draft: setup-sheet replaces livDraftOverride on every effective edit, so its
      // identity is the key (identity-keyed memos downstream, CarWheels.tints, missed on every call).
      if (livDraftOverride && livDraftOverride.teamId === team.id) {
        if (_draftResolved.src !== livDraftOverride) _draftResolved = { src: livDraftOverride, val: pickLivery(migrateLivery(livDraftOverride.liv)) };
        return _draftResolved.val;
      }
      const owner = identityOwner(team.id), identityRev = owner ? owner.identityRevision() : 0;
      const c = _livResolveCache.get(team.id);
      if (c && c.rev === store.rev && c.identityRev === identityRev) return c.val;
      // A STORED ID THAT NO LONGER RESOLVES FALLS BACK TO THE TEAM'S OWN PAINT JOB.
      // list[0] is Liveries.forTeam's "default", carrying the team's whole livery
      // block; the bare `{ c1, c2 }` else-branch below dropped finShape/spineHeight/
      // spineSide, so a dangling id grew a shark fin instead of the car the team
      // races. Reachable via an imported garage file (js/ui/settings-export.js).
      const list = getLiveries(team);
      const liv = list.find((l) => l.id === getLiveryId(team.id)) || list[0];
      const val = liv ? pickLivery(migrateLivery(liv)) : { id: "default", c1: team.color, c2: team.color2, stripe: null, accent: null };
      _livResolveCache.set(team.id, { val, rev: store.rev, identityRev });
      return val;
    }
    // The resolved paint-job shape, from a catalog entry or the creator's draft.
    // Optional detail colours are additive. Every live LIV_DRAFT_COLORS tint must be
    // listed. Dead keys (crestInk / plateInk / ridgeTint / airboxTint) are stripped
    // by Liveries.migratePaint before this runs — do not put them back.
    // A COPY of `Liveries.FIELDS` that had drifted by one row: `bodySplit`
    // (Cadillac's L/R body) was published and painted but missing here, so every
    // resolveLivery came back single-colour. team-livery.test.mjs now asserts the
    // two lists are the same set — the only thing that keeps a copy honest.
    const LIVERY_FIELDS = ["stripe", "accent", "nose", "pod", "wing", "halo", "fin", "finArt", "logo", "logo2",
      "logo3", "noseStripe", "finish", "numFont", "sponsors", "finStyle", "finBadge", "spineLogo", "finShape",
      "tcam", "coverVents", "spineHeight", "spineSide", "rearWing", "wingCarbon", "cover", "spineTint", "sideTint",
      "sunTint", "bandTint2", "plateTint",
      "saddleTint", "coverBind", "finHandoff", "bodySplit", "lower", "upper",
    "patternTint", "patternSecond", "patternPlacement", "patternSide", "patternWidth", "patternRepeat",
    "patternOffset", "patternTaper", "patternOpacity", "patternRotation", "patternStretch", "patternWeight", "patternKey", "decalNoseTip", "decalCockpit", "decalPodTop", "decalHalo", "coverFinish", "wingFinish", "haloFinish",
    "mirrorTint", "rimTint", "caliperTint", "sidewallInk", "helmetBase", "helmetAccent",
    "podFinish", "finFinish", "mirrorFinish", "helmetStyle", "endplate", "crestStyle",
    "floorTint", "floorFinish", "suspTint", "suspFinish", "ductTint", "rimFinish", "deflectorTint",
    "cockpitTint", "gripTint", "noseFinish", "boardTint", "exhaustTint", "crestTone", "crestFrame",
    "ductFinish", "deflectorFinish", "cockpitFinish", "boardFinish", "aeroShape", "floorShape",
    "engineShape", "suspensionShape", "brakesShape", "tyresShape", "ersShape", "gearboxShape", "fuelShape", "exhaustShape", "cockpitShape", "wheelsShape", "bodyStyle"];
    // A stored garage file may still carry the four RETIRED keys, so every read
    // path folds them once, here, and the list above never mentions them again:
    // RIDGE was the crown's centreline only and is now the BAND it always fell
    // back to; CREST INK and PLATE INK are auto-inked (see Liveries.migratePaint).
    // AIRBOX is DROPPED rather than folded onto `cover`: it painted the roll hoop
    // and intake lips ALONE, while `cover` paints the whole loft AND is the surface
    // the atlas inks the crest and every spine design against — promoting it would
    // repaint the cover and flip the crown ink on any file that set it.
    function migrateLivery(l) {
      return (typeof Liveries !== "undefined" && Liveries.migratePaint)
        ? Liveries.migratePaint(Object.assign({}, l)) : l;
    }
    function pickLivery(l) {
      const v = { id: l.id || null, c1: l.c1, c2: l.c2 };
      for (let i = 0; i < LIVERY_FIELDS.length; i++) { const k = LIVERY_FIELDS[i]; v[k] = l[k] != null && l[k] !== "" ? l[k] : null; }
      return v;
    }

    // The colour a team's WING FLAP elements are painted — the same fallback chain
    // Car3D uses for `wingC` when it builds the baked front/rear wing planes, so the
    // moveable active-aero flap drawn over the crown matches the wing it belongs to
    // instead of being a differently-coloured bolt-on.
    function wingColorOf(team) { return wingColorOfLivery(resolveLivery(team), team); }
    function wingColorOfLivery(liv, team) {
      // The moveable elements ARE the wing's own top flaps, so they take the wing's
      // own colour — Car3D paints the baked cascade with exactly this fallback
      // chain (`wingC`). Tinting them to stand out would make the car two-tone
      // at rest.
      return liv.wingCarbon === "carbon" ? CarMaterials.CARBON : (liv.wing || liv.c2 || team.color2);
    }

    // The team's FACTORY paint job, resolved as resolveLivery resolves "default",
    // whatever this phone has fitted (#5037: a friend's car that sent no livery,
    // and another team's AI car, race in it). Memoised per team on store.rev.
    const _factoryCache = new Map();
    function factoryLivery(team) {
      const c = _factoryCache.get(team.id);
      if (c && c.rev === store.rev && c.team === team) return c.val;
      const liv = Liveries.forTeam(team)[0];
      const val = liv ? pickLivery(migrateLivery(liv)) : { id: "default", c1: team.color, c2: team.color2, stripe: null, accent: null };
      _factoryCache.set(team.id, { val, rev: store.rev, team });
      return val;
    }

    // migrateLivery stays local: resolveLivery calls it; no caller reads api.migrateLivery.
    return {
      getLiveryId, saveLiveryId, getCustomLiveries, setCustomLiveries, saveAndFitLivery, removeCustomLivery,
      getLiveries, resolveLivery, factoryLivery, wingColorOf, wingColorOfLivery, pickLivery,
      get livDraftOverride() { return livDraftOverride; },
      set livDraftOverride(v) { livDraftOverride = v; },
    };
  }

  return { create, normalizeImported, coherentImportedSelection };
})();
Object.freeze(CustomLiveries);
