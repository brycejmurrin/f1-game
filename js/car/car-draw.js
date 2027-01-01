/* Apex 26 — CarDraw: the car-drawing seam out of js/game.js — the bounded
   mesh / livery-atlas caches (team, body, player, cockpit, wheel pairs), the
   player's resolved wheel spec and cosmetic key, decal queueing and its flush,
   the cockpit rig, warm-ups, and the optional GLB body. The planted spinning
   wheels and the pit crew live in CarWheels.createRaceWheels (#9284 m3); the
   per-module render view V (gfx / camMode / camEye / headlessMode, live
   read-only getters) is what both draw with. One CarDraw.create(G, deps) at boot; game.js keeps the render loop,
   the shadow batches and the ground/attitude matrices, and reads the caches
   only through this surface. Depends on nothing in game.js by name: state
   comes through the G façade (gfx / store / cars / raceT / camEye / camMode /
   dbgCam / state / raceTimeOfDay / track / teamIdx / driverIdx / headlessMode /
   frame), the seven helpers that could not leave game.js through deps (resolveLivery,
   factoryLivery, partsVisualKey, drawAeroFlaps, damp, isTimeTrial, isQuali). */
"use strict";

const CarDraw = (function () {
  // WHICH CACHE ENTRY A CAR'S BUILD IS — ONE answer for makeCars and the menu
  // prep (prepareMenuCarAssets), so the prep's bodies and casters are the race's.
  // `own`: the player or the MY TEAM hire, on the saved build (getTeamParts); a
  // career rival runs its R&D shelf (Career.aiSetup); everyone else the factory.
  // A build that RESOLVES to the team's factory parts is the factory car: no
  // stamp, no setup, the factory key. CareerAiDev.ensureSeed copies the works
  // shelf into a team's bag on its first winter, so once R&D had started every
  // rival carried its own stamp while the prep keyed the factory — ~21 bodies
  // and ~11 casters rebuilt behind the race-entry card. Same parts, same mesh.
  function carVisual(team, num, own, getTeamParts) {
    const setup = own ? getTeamParts(team.id) : (Career.inCareer() && Career.aiSetup ? Career.aiSetup(team) : null);
    let stamp = "";
    if (setup) {
      const ids = Parts.resolveSetup(setup, team).ids, works = Parts.getFactorySetup(team);
      if (Parts.CATALOG.some((cat) => ids[cat.id] !== works[cat.id])) stamp = Parts.CATALOG.map((cat) => setup[cat.id] || "").join(",");
    }
    return { visualSetup: stamp ? setup : null, visStamp: stamp, visPaint: stamp ? stamp + ":" + num : "", visSh: stamp ? stamp + ":sh" : "" };
  }
  // CustomLiveries for the race: a WATCH / replay is nobody's car, so while it runs every team is in factory
  // paint, whichever car the camera follows (#16097). game.js getTeamParts does the same for the parts.
  function watchPaint(liv, isWatch) {
    return { ...liv, getLiveryId: (id) => (isWatch() ? "default" : liv.getLiveryId(id)),
      resolveLivery: (team) => (isWatch() ? liv.factoryLivery(team) : liv.resolveLivery(team)) };
  }
  function create(G, deps) {
    Log.info("game", "CarDraw.create");
    const { photoState } = deps;
    FieldLod.init(G.store);   // apex26.fieldLod, read once at boot (0 = no rival LOD)
    // THE RENDER VIEW (#9284 m3): the four G members this module draws with, read-only. Live getters,
    // not a frame-top copy: the warm, menu and garage paths draw between frames and must see the
    // current backend, camera and headless flag.
    const V = { get gfx() { return G.gfx; }, get camMode() { return G.camMode; },
      get camEye() { return G.camEye; }, get headlessMode() { return G.headlessMode; } };
    const fpCam = () => ["cockpit", "helmet"].includes(CamModes.CAM_MODES[V.camMode].id);
    const { getCarDecalMesh, getCockpitDecalMesh, getBrakeRing, getSpinDisc, getCompoundRing, getCockpitWheel, getCockpitDash, getCockpitCabin, getCockpitGlass, getMirrorFallback, getMirrorGlass,
            getLedStrip, getGearDigit, getSpeedDigit, getErsBar, getOtLamp, getWheelStatus, getAeroBar,
            drawWheelExtras } = CarMesh;

    // Paired with an already-warmed rival body; never built by mirror rendering.
    // Its lifetime and capacity are exactly the original body cache's (40).
    let _mirrorBodies = null;
    // TWINS (#15701): a derived teammate's body that differs from its base in colour alone. Both meshes -> one
    // { base, alt }, which TLX draws as one pair run (bodyOpt); null = freed, or a partner was.
    const _twin = new WeakMap(), _twinBase = new WeakMap();   // _twinBase: parked seat data -> its base's mesh
    const sameBody = (a, b) => ["pos", "nrm", "mat", "idx"].every((k) => a[k] && b[k] && a[k].length === b[k].length && a[k].every((x, i) => x === b[k][i]));
    function bodyOpt(body, paint) {
      const t = V.gfx.coalesce === true ? _twin.get(body) : null, s = t ? coOpt(paint, t) : paint;
      if (s !== paint) { s.pairBase = t.base; s.pairAlt = t.alt; }
      return s;
    }
    function freeBodyPair(mesh) {
      const t = mesh && _twin.get(mesh);
      if (t) { _twin.set(t.base, null); _twin.set(t.alt, null); } else if (mesh) _twin.set(mesh, null);
      if (!mesh) return;
      const low = _mirrorBodies && _mirrorBodies.get(mesh);
      if (low) { _mirrorBodies.delete(mesh); if (V.gfx.freeMesh) V.gfx.freeMesh(low.mesh); }
      if (V.gfx.freeMesh) V.gfx.freeMesh(mesh);
    }

    // ── cache-helpers ───────────────────────────────────────────────
    function invalidateCustomMeshCache(cache, order, prefix = "custom:") {
      Object.keys(cache).forEach((key) => {
        if (key.indexOf(prefix) === 0) BoundedCache.drop(cache, order, key, freeBodyPair);
      });
    }
    // Bound a key→mesh cache to `max` most-recent entries (BoundedCache, js/car/bounded-cache.js).
    // `freeOne` optional — defaults to freeBodyPair; wheel pairs pass freeWheelPair.
    function putBoundedMesh(cache, order, key, create, max, freeOne) {
      return BoundedCache.put(cache, order, key, create, max, freeOne || freeBodyPair);   // freeBodyPair skips a null itself
    }
    // ── a car's own paint (#5037) ───────────────────────────────────
    // Every car used to be painted from THIS phone's store (resolveLivery per
    // team id), so a friend's car wore my paint for their team and my custom
    // livery for any team painted that team's AI. paintOf(c) is what the car
    // wears instead of the store, or null when the store is right:
    //  - a friend's car: car.netPaint, stamped by NetPlay at the start from their
    //    HELLO (LobbyRoster.paintField): the paint they sent, validated on
    //    receipt, or { factory: true } when they sent none (or it was refused);
    //  - an AI car of a team other than mine, while I hold a custom livery for
    //    that team: the factory paint. My custom paint for my own team stays on
    //    my teammate, as before.
    // Such a car is drawn through a stand-in team: the real team by prototype
    // (id, drivers and colours read through), plus the paint and its cache
    // identity. Team-keyed memos key on kid(team), the livery-id segment of every
    // mesh and atlas key is livTag(team), and the paint is livOf(team), so two
    // cars of one team in two paint jobs never share a build, atlas or memo row.
    // game.js's race loop hands paintTeam(c) to the team-only entries; an entry
    // that takes the car swaps it in itself (carTeam).
    const PEER_TAG = "~p";
    const FACTORY_TAG = "default";   // the store's own id for factory paint: a factory stand-in shares those builds
    const _paintTeams = new WeakMap();
    // The F2 / F3 / GT model a car is drawn with, null = F1.
    const classModel = (c) => (c.isPlayer ? deps.raceModel?.() : deps.classGrid?.()?.model(c));
    // The memos' revision. A WATCH / replay resolves every team to factory without a store write, so it has
    // its own range, clear of the live revs (>= 0) and teamDecalState's factory -1.
    const drawRev = () => (deps.isWatch?.() ? -2 - G.store.rev : G.store.rev);
    let _aiRev = null;
    const _aiCustom = new Map();   // team id -> this phone's stored livery for it is not the factory one
    function storeCustom(team) {
      const rev = drawRev();
      if (_aiRev !== rev) { _aiRev = rev; _aiCustom.clear(); }
      let v = _aiCustom.get(team.id);
      if (v === undefined) { v = G.getLiveryId(team.id) !== "default"; _aiCustom.set(team.id, v); }
      return v;
    }
    const FACTORY = Object.freeze({ factory: true });
    function paintOf(c) {
      if (c.netPaint) return c.netPaint;
      if (c.isPlayer) return null;
      const mine = G.player ? G.player.team : Teams.LIST[G.teamIdx];
      return mine && c.team.id !== mine.id && storeCustom(c.team) ? FACTORY : null;
    }
    function paintTeam(c) {
      const p = c && c.team ? paintOf(c) : null;
      if (!p) return c && c.team;
      if (p.factory && !storeCustom(c.team)) return c.team;   // the store IS factory: no stand-in, no new build
      const livery = p.factory ? deps.factoryLivery(c.team) : p.livery;
      let e = _paintTeams.get(c);
      if (!e || e.livery !== livery || e.base !== c.team) {
        const team = Object.create(c.team), tag = p.factory ? FACTORY_TAG : p.tag;
        team.peerLivery = livery; team.peerTag = tag; team.peerKey = c.team.id + (p.factory ? "~f" : tag);
        e = { livery, base: c.team, team };
        _paintTeams.set(c, e);
      }
      return e.team;
    }
    const carTeam = (team, car) => (car && team === car.team ? paintTeam(car) : team);
    function livOf(team) { return team.peerLivery || deps.resolveLivery(team); }
    function kid(team) { return team.peerKey || team.id; }
    function livTag(team) { return team.peerTag || G.getLiveryId(team.id); }
    // ── team-caches ─────────────────────────────────────────────────
    const teamMeshes = {}, teamMeshOrder = [];   // factory full mesh (shadows / ghost / glb)
    if (typeof CockpitPreview !== "undefined") CockpitPreview.bind(() => {
      const team = G.player ? G.player.team : Teams.LIST[G.teamIdx];
      const liv = deps.resolveLivery(team);
      return { teamId: team.id, livery: liv, parts: Car3D.appearanceParts(Parts.getVisualTiers(G.getTeamParts(team.id), team), liv), units: AppearanceOpts.units() };
    });
    const teamBodies = {}, teamBodyOrder = [];   // factory body-only (visible AI — wheels drawn planted)
    // Each team cache holds 40. teamMeshes: one ":sh" caster per team (the menu
    // prep builds 11 real + a MY TEAM / LEGENDS pick + the player's own build <= 13),
    // a career's R&D-stamped ones (one per team) and the TT ghost: <= 26. It also
    // took a painted whole car per mirror rival (+22) until the mirror drew bodies.
    // teamBodies: 21-23 rivals in a race (the prep's keys: carVisual), 24 for LEGENDS.
    // A hit promotes, so no live key is evicted (car-presentation-canary pins
    // both counts). Was 48 while seat-keyed :sh doubled casters.
    // Decal atlases: the live set is the rivals' half-tier keys (21-23, 24 for
    // LEGENDS) plus the player's full one. 48 FIFO sat above everything a
    // session could reach (~45 with photo mode's), so nothing was ever evicted
    // and every browsed livery stayed resident (~7 MB each). 36 with a hit
    // promoting (LRU, like the team caches) keeps the live set plus photo mode's
    // PHOTO_ATLAS_MAX and evicts the rest.
    const TEAM_MESH_CACHE_MAX = 40, DECAL_TEX_CACHE_MAX = 36;
    // ── player-parts ────────────────────────────────────────────────
    // Full 12-char cosmetic key for the PLAYER's body/cockpit mesh caches — computed
    // once here (parts only change from the setup screen, which calls this on close)
    // so the render loop reads a cached string instead of rebuilding it via
    // partsVisualKey() → getVisualTiers() every frame. Overwritten before the first
    // race render by startRace()'s recomputePlayerMods() call.
    // Whose recipe playerParts is. A WATCH captures works parts: they must not dress the garage car after it.
    const recipeTeam = (team) => (deps.isWatch?.() ? "watch:" : "") + team.id;
    let playerVisualKey = "111111111111", playerParts = null, playerPartsTeam = "";
    function playerPartsFor(team, visualKey) {
      // Menu prep can request another team/key before recomputePlayerMods.
      return playerParts && playerPartsTeam === recipeTeam(team) && visualKey === playerVisualKey
        ? playerParts : Parts.getVisualTiers(G.getTeamParts(team.id), team);
    }

    // ── car-model ───────────────────────────────────────────────────
    // Optional imported car model (binary glTF / .glb). When loaded, team meshes are
    // built from it — tinted to each livery — instead of the procedural Car3D.
    // null => procedural (the shipped default; there is no bundled model).
    let carModelBuf = null;
    const CAR_MODEL_SCALE = 1;

    // Ten legends share num 1, so the player's LEGENDS slot names its lid by the
    // picked legend's code (Car3D opts.helmetKey) and every body-mesh key carries
    // it. Any other team: undefined / "" — the key and the build do not move.
    function legendLid(team) {
      if (!team || team.id !== "legends") return undefined;
      const d = team.drivers && team.drivers[G.driverIdx | 0];
      return d && d.code ? d.code : undefined;
    }
    // DESKTOP DETAIL (docs/notes/DESKTOP-GRAPHICS-TIERS-2026-11-20.md): read once, at the first build — the level
    // is boot-time. The player gets meshHi at its full level plus the heroCar pass; a rival meshHi at most 1 and
    // never the hero pass. All 0 / false on HIGH and below, every phone and in node (CarGeometry.detailFor).
    let _det = null;
    function carDetail() {
      if (!_det) {
        const CG = typeof CarGeometry !== "undefined" && CarGeometry.detailFor && CarGeometry, p = CG ? CG.detailFor(true) : 0, h = !!CG && CG.heroOn();
        _det = { player: p, rival: CG ? CG.detailFor(false) : 0, hero: h, key: p || h ? ":d" + p + (h ? "h" : "") : "" };
      }
      return _det;
    }
    const lidKey = (team, suffix) => team.id === "legends" ? suffix + ":" + legendLid(team) : suffix;
    function buildCarData(team, extra) {
      const liv = livOf(team);   // chosen paint job (else team colours)
      if (carModelBuf) {
        try { return GLTF.toMesh(carModelBuf, { scale: CAR_MODEL_SCALE, tint: liv.c1 }); }
        catch (e) { /* any parse trouble: fall through to the procedural car */ }
      }
      const setup = (extra && extra.setup) || Parts.getFactorySetup(team);
      return Car3D.build(liv.c1, liv.c2, {
        livery: liv,
        teamId: team.id,   // per-team chassis style (nose/airbox/fin/mirrors/inlet)
        num: (extra && extra.num != null) ? extra.num : (team.drivers && team.drivers[0] && team.drivers[0].num),
        helmetKey: legendLid(team),
        parts: Parts.getVisualTiers(setup, team),
        noWheels: !!(extra && extra.noWheels),
        field: !!(extra && extra.noWheels),   // factory body — probe vs playerBodies
        silhouette: !!(extra && extra.silhouette),
        caster: !!(extra && extra.caster),   // the team shadow caster: welded on position (#7436)
        seats: extra && extra.seats,   // body-only: teammates' bodies from this build (#4219)
        detail: extra && extra.silhouette ? 0 : carDetail().rival,   // meshHi rival (0 below ULTRA)
      });
    }

    // ── team-mesh ───────────────────────────────────────────────────
    // Memoized per team.id, invalidated by G.store.rev — same pattern as
    // _livResolveCache above, and for the same reason. This key is rebuilt from
    // getLiveryId (a store read) plus
    // Parts.factoryKey (a fresh 12-element array and a ~60-char join), and teamMesh
    // is called for EVERY drawn car in the body pass, again in the dynamic car-shadow
    // pass and again in the night lamp-shadow pass — up to ~66 times a frame for a
    // value that cannot change unless something was written to the store.
    // The memo entry also holds each FULL key (base + ":" + seat number or
    // ":sh"), so a hit concatenates nothing, and the rev test compares the two
    // parts (a number and the interned ruleset string) instead of building a
    // "rev|legality" string on every call.
    const _teamMeshKeyCache = new Map();
    function teamMeshEntry(team) {
      // The era moves the factory build without a store write (Career.engage
      // → applyRegs), so the memo is keyed on the ruleset as well as rev.
      const rev = drawRev(), leg = Parts.legalityKey();
      let c = _teamMeshKeyCache.get(kid(team));
      if (c && c.rev === rev && c.leg === leg) return c;
      const val = team.id + ":" + livTag(team) + ":" + Parts.factoryKey(team);
      c = { val, rev, leg, full: new Map() };
      _teamMeshKeyCache.set(kid(team), c);
      return c;
    }
    // Memoise the team key with its suffix (a seat number or "sh").
    function teamMeshKeyFor(team, suffix) {
      const c = teamMeshEntry(team);
      let k = c.full.get(suffix);
      if (k === undefined) { k = c.val + ":" + suffix; c.full.set(suffix, k); }
      return k;
    }
    // ONE hoisted factory for the three team caches: the caller sets the pending
    // build, then putBoundedMesh calls it on a miss only. A per-call arrow here
    // was a fresh closure per drawn car per pass (~66 a frame) on the hit path.
    let _pbMirror = false;
    let _pbTeam = null, _pbNum = null, _pbKind = 0, _pbSetup = null;   // 0 painted, 1 silhouette, 2 body-only
    let _pbCar = null, _pbKey = "", _pbMates = null;
    // TEAMMATES SHARE ONE BODY BUILD (#4219). Seats differ only in the lid (and an
    // "auto" T-cam), so a body-only miss also derives every field teammate on the
    // same build — Car3D.build opts.seats, byte-identical to their own builds — and
    // parks that data under the key the teammate's own miss will look up. Each
    // seat still gets its own mesh; the menu prep or race warm reaches the
    // teammate within the same pass (22 builds -> 11, ~58 ms a seat in Node).
    const _seatData = new Map(), SEAT_DATA_MAX = 12;
    function seatMates(team, car, num) {
      let want = null;
      for (const c of _pbMates || G.cars || []) {
        if (!c || c === car || c.isPlayer || kid(paintTeam(c)) !== kid(team) || !c.visualSetup !== !_pbSetup) continue;
        const n = carDecalNum(team, c);
        if (n === num || (_pbSetup && c.visStamp !== car.visStamp)) continue;
        const key = teamMeshKeyFor(team, lidKey(team, (c.visualSetup && c.visPaint) || n));
        if (!teamBodies[key] && !_seatData.has(key)) (want || (want = new Map())).set(n, key);
      }
      return want;
    }
    function buildPendingTeamMesh() {
      const team = _pbTeam, num = _pbNum, setup = _pbSetup;
      const extra = _pbKind === 1 ? { num, silhouette: true, caster: true, setup }
        : _pbKind === 2 ? { noWheels: true, num, setup } : { num, setup };
      let data = _pbKind === 2 ? _seatData.get(_pbKey) : null, twins = null;
      const base = data && _twinBase.get(data);
      if (data) _seatData.delete(_pbKey);
      else {
        const mates = _pbKind === 2 && !carModelBuf ? seatMates(team, _pbCar, num) : null;
        if (mates) extra.seats = new Map(Array.from(mates.keys(), (n) => [n, null]));
        data = buildCarData(team, extra);
        if (mates) for (const [n, key] of mates) { const seat = extra.seats.get(n); if (seat) { _seatData.set(key, seat); if (sameBody(data, seat)) (twins || (twins = [])).push(seat); } }
        for (const k of _seatData.keys()) if (_seatData.size > SEAT_DATA_MAX) _seatData.delete(k);
      }
      if (_pbKind === 1) data._casterOnly = true;   // TLX: depth-only, position + index
      const mesh = V.gfx.createMesh(data);
      if (mesh && twins) for (const seat of twins) _twinBase.set(seat, mesh);
      if (mesh && base && !_twin.has(base)) { const t = { base, alt: mesh }; _twin.set(base, t); _twin.set(mesh, t); }
      // Only the existing covered warm may prepare the partner. Failed/unavailable
      // partners simply retain the detailed body; no CPU geometry is retained.
      if (mesh && _pbKind === 2 && _pbMirror && !carModelBuf && data.pos && data.idx && data.nrm && data.col) {
        try {
          const low = mirrorBodyGeometry(data);
          if (low.idx.length < data.idx.length * 0.8) {
            let radius = 0;
            for (let i = 0; i < data.pos.length; i += 3) radius = Math.max(radius, Math.hypot(data.pos[i], data.pos[i+1], data.pos[i+2]));
            const lowMesh = V.gfx.createMesh(low);
            if (lowMesh) _mirrorBodies.set(mesh, { mesh: lowMesh, radius });
          }
        } catch (e) { Log.warn("gfx", "mirror body preparation failed", e); }
      }
      return mesh;
    }
    // Painted full meshes are KEYED PER DRIVER (helmet design is opts.num). Shadow
    // casters pass silhouette:true — depth cannot see paint, and Car3D already
    // drops paint-edge splits + in-tub torso on that path, so both seats of a team
    // build bit-identical casters WHEN they share a setup. A career hire or an AI
    // works car with its own fitted shelf must not share the factory mesh: the
    // stamp (catalog ids, once, on the car) joins the suffix, including ":sh".
    // Null visualSetup keeps the factory suffix, so the key does not move.
    function teamMesh(team, car, silhouette) {
      const model = silhouette && car && deps.raceModel?.();
      // A rival of the player's own class casts that class's silhouette. Rival models carry no caster of
      // their own, so another class (MULTICLASS) keeps the F1 one.
      if (model && (car.isPlayer || deps.classGrid?.()?.get(car)?.id === model.id)) return model.shadow(V.gfx);
      team = carTeam(team, car);
      const sil = silhouette === true || (car == null && silhouette !== false);
      const num = carDecalNum(team, car);
      _pbTeam = team; _pbNum = num; _pbKind = sil ? 1 : 0;
      _pbSetup = car?.visualSetup || null;
      const painted = lidKey(team, (_pbSetup && car.visPaint) || num);
      const shadow = (_pbSetup && car.visSh) || "sh";
      return putBoundedMesh(teamMeshes, teamMeshOrder, teamMeshKeyFor(team, sil ? shadow : painted),
        buildPendingTeamMesh, TEAM_MESH_CACHE_MAX);
    }
    const mirrorPass = () => typeof MirrorPass !== "undefined" && MirrorPass.instance ? MirrorPass.instance() : null;
    let _mirrorOptIn = null, _mirrorWarmAllowed = false;
    function mirrorWarmPolicy() {
      if (_mirrorOptIn === null) {
        let v = 0;
        try { v = G.store.get("mirrorBodyLod", 0); } catch (_) { /* explicit experiment off */ }
        _mirrorOptIn = v === 1 || v === "1";
      }
      if (!_mirrorOptIn || !FieldLod.on || V.headlessMode) return false;
      const mp = mirrorPass();
      if (!mp || !mp.mode || !mp.state || !mp.drawing) return false;
      // AUTO's camera/software eligibility is private to MirrorPass. Never
      // duplicate it: AUTO may warm only if its rear-view is already drawing.
      if (mp.mode() !== "on" && !mp.drawing()) return false;
      if (!V.gfx || typeof V.gfx.mirrorBegin !== "function") return false;
      if (document.body.classList.contains("bc-on")) return false;
      if (typeof XrBoot !== "undefined" && XrBoot.comfort && XrBoot.comfort()) return false;
      const state = mp.state();
      return !state.collapsed && !(state.pip && state.pip.shown) && !(state.backend && state.backend.dead);
    }
    // `mates`: the field a menu prep is warming (default G.cars), for seatMates.
    function teamBodyMesh(team, car, mirrorWarm, mates) {
      team = carTeam(team, car);
      _pbMirror = !!mirrorWarm && _mirrorWarmAllowed && FieldLod.on;
      if (_pbMirror && !_mirrorBodies) { _mirrorBodies = new WeakMap(); _mirrorBodyLow = new WeakMap(); }
      const num = carDecalNum(team, car);
      _pbTeam = team; _pbNum = num; _pbKind = 2;   // body-only: noWheels, num
      _pbSetup = car?.visualSetup || null;
      const suffix = lidKey(team, (_pbSetup && car.visPaint) || _pbNum);
      _pbCar = car; _pbMates = mates || null; _pbKey = teamMeshKeyFor(team, suffix);
      const mesh = putBoundedMesh(teamBodies, teamBodyOrder, _pbKey, buildPendingTeamMesh, TEAM_MESH_CACHE_MAX);
      _pbMates = null;
      return mesh;
    }
    // Fixed 6 cm clusters partitioned by exact paint+material, never averaged.
    // One pass (not the 14-search far-body decimator). Each vertex moves at
    // most sqrt(3)*.06 m; extremal incident triangles retain indexed body bounds.
    function mirrorBodyGeometry(src) {
      const cell = 0.06;
      const groups = new Map(), out = { pos: [], nrm: [], col: [], idx: [] }, n = src.pos.length / 3;
      if (src.mat) out.mat = [];
      const remap = new Int32Array(n);
      // Keep every corner of each triangle incident to an indexed extremum.
      // Locking the extremum alone can collapse its triangle and leave it
      // unreferenced: array bounds would survive while drawn bounds shrank.
      const extreme = new Set(), locked = new Set();
      for (let d = 0; d < 3; d++) {
        let lo = src.idx[0], hi = src.idx[0];
        for (const i of src.idx) {
          if (src.pos[3*i+d] < src.pos[3*lo+d]) lo = i;
          if (src.pos[3*i+d] > src.pos[3*hi+d]) hi = i;
        }
        extreme.add(lo); extreme.add(hi);
      }
      for (let t = 0; t < src.idx.length; t += 3) {
        const a = src.idx[t], b = src.idx[t+1], c = src.idx[t+2];
        if (extreme.has(a) || extreme.has(b) || extreme.has(c)) { locked.add(a); locked.add(b); locked.add(c); }
      }
      for (let i = 0; i < n; i++) {
        const j = 3*i;
        // Exact float paint and material values: no grey substitution / cross-paint averaging.
        const key = `${Math.floor(src.pos[j]/cell)},${Math.floor(src.pos[j+1]/cell)},${Math.floor(src.pos[j+2]/cell)}:${src.col[j]},${src.col[j+1]},${src.col[j+2]}:${src.mat?.[i] ?? 0}` + (locked.has(i) ? `:locked${i}` : '');
        let v = groups.get(key);
        if (v === undefined) {
          v = out.pos.length / 3; groups.set(key, v);
          for (let d = 0; d < 3; d++) { out.pos.push(src.pos[j+d]); out.nrm.push(src.nrm[j+d]); out.col.push(src.col[j+d]); }
          if (out.mat) out.mat.push(src.mat[i]);
        }
        remap[i] = v;
      }
      for (let i = 0; i < src.idx.length; i += 3) {
        const a = remap[src.idx[i]], b = remap[src.idx[i+1]], c = remap[src.idx[i+2]];
        if (a !== b && b !== c && a !== c) out.idx.push(a,b,c);
      }
      return out;
    }

    // ONE procedural body for every rival past FieldLod tier 2 (~120 m, ±10 %
    // hysteresis on c._lodTier). All palettes use this one procedural build.
    // With distant livery colours off, every car shares the same neutral GPU mesh.
    // FAR BODY (`far` true, FieldLod.farBody: past ~250 m, 1-3 px tall): the same body clustered down to
    // FAR_BODY_TRIS (CarGeometry.decimate). The clustering costs ~130 ms, so it runs once in an idle
    // callback after the full shared body exists; until it lands a far rival draws the full shared body.
    // A persistent decimate/upload failure stops retrying after FAR_BODY_TRIES (#11789): each try is ~130 ms.
    const FAR_BODY_TRIS = 1500, FAR_BODY_TRIES = 3;
    let _sharedRivalBody = null, _sharedRivalGeom = null, _farRivalBody = null, _farRivalKick = false, _farRivalFails = 0;
    const _farWheels = { F: null, R: null };
    function getFarWheels() {
      if (_farWheels.F && _farWheels.R) return _farWheels;
      // Retain each successful upload if the other axle needs a retry.
      try {
        if (!_farWheels.F) _farWheels.F = V.gfx.createMesh(Car3D.buildFarWheel(0.32));
        if (!_farWheels.R) _farWheels.R = V.gfx.createMesh(Car3D.buildFarWheel(0.38));
      } catch (e) { Log.warn("gfx", "far wheel upload failed", e); return null; }
      return _farWheels.F && _farWheels.R ? _farWheels : null;
    }
    let _sharedRivalEpoch = 0, _rivalPalettes = null;
    function freeSharedRivalBodies() {
      if (_rivalPalettes) { _rivalPalettes.clear(); _rivalPalettes = null; }
      freeWheelPair(_farWheels);
      _farWheels.F = _farWheels.R = null;
      _sharedRivalEpoch++; // queued idle work belongs to the old cache generation
      const near = _sharedRivalBody, far = _farRivalBody;
      _sharedRivalBody = _farRivalBody = _sharedRivalGeom = null;
      _farRivalKick = false; _farRivalFails = 0;
      if (V.gfx.freeMesh) {
        if (near) V.gfx.freeMesh(near);
        if (far && far !== near) V.gfx.freeMesh(far);
      }
    }
    // Shared by the synchronous race warm and its deferred first-use fallback.
    function buildFarRivalBody(epoch) {
      if (epoch !== _sharedRivalEpoch || carModelBuf || _farRivalBody || !_sharedRivalGeom || _farRivalFails >= FAR_BODY_TRIES) return;
      const geom = _sharedRivalGeom;
      _farRivalKick = true;
      let mesh = null;
      try {
        const far = CarGeometry.decimate(geom, FAR_BODY_TRIS);
        mesh = _rivalPalettes ? _rivalPalettes.neutral(far, true) : V.gfx.createMesh(far);
      }
      catch (e) { Log.warn("gfx", "far rival body failed", e); }
      if (epoch !== _sharedRivalEpoch || carModelBuf || _farRivalBody) {
        if (mesh && V.gfx.freeMesh) V.gfx.freeMesh(mesh); // invalidated during allocation
        return;
      }
      if (mesh) { _farRivalBody = mesh; if (_sharedRivalGeom === geom) _sharedRivalGeom = null; }
      else if (++_farRivalFails < FAR_BODY_TRIES) _farRivalKick = false; // retry on the next far draw, capped
    }
    function sharedRivalBodyMesh(far, car) {
      if (carModelBuf) return null;
      if (!_sharedRivalBody) {
        const team = Teams.LIST[0];
        const setup = Parts.getFactorySetup(team);
        if (typeof CarHero !== "undefined" && GfxQuality.feature("rivalLiveryLod")) {
          _rivalPalettes = CarHero.rivalPalettes(V.gfx, putBoundedMesh);
        }
        const grey = [0.72, 0.72, 0.72];
        const geom = Car3D.build(_rivalPalettes ? [1, 0, 0] : grey, _rivalPalettes ? [0, 1, 0] : grey, {
          field: true, silhouette: true, noDriver: true, noWheels: true, livery: {}, smooth: false,
          parts: Parts.getVisualTiers(setup, team),
        });
        _sharedRivalBody = _rivalPalettes ? _rivalPalettes.neutral(geom, false) : V.gfx.createMesh(geom);
        _sharedRivalGeom = geom;
      }
      if (far && !_farRivalBody && !_farRivalKick && _sharedRivalGeom && typeof CarGeometry !== "undefined" && CarGeometry.decimate) {
        _farRivalKick = true;
        const epoch = _sharedRivalEpoch;
        const make = () => buildFarRivalBody(epoch);
        if (typeof requestIdleCallback === "function") requestIdleCallback(make, { timeout: 2000 }); else setTimeout(make, 0);
      }
      const useFar = !!(far && _farRivalBody);
      if (car && _rivalPalettes) return _rivalPalettes.painted(useFar, livOf(paintTeam(car)));
      return useFar ? _farRivalBody : _sharedRivalBody;
    }
    function farRivalBodyReady() { return !!_farRivalBody; }

    // ── decals ──────────────────────────────────────────────────────
    const _decalTexCache = {}, _decalTexFail = {}, _decalTexOrder = [];
    const _decalTexUse = new Map();   // key -> last-use tick (LRU; the putBoundedMesh idiom)
    let _decalTexTick = 0;
    // The LRU is bounded by BYTES as well as slots: a desktop player's hi-res atlas
    // is ~26.7 MB, a rival's half-tier one ~1.7 MB, and 36 slots of the former was
    // up to ~960 MB of GPU while a garage browsed liveries. The live set must fit, or
    // every car repaints every frame (#16448). Up to HIGH (player hi-res, 23 rivals, photo's
    // six) it is ~110 MB: 160. ULTRA+ rivals are ~6.7 MB each: 180 MB, +2 parked previews: 196.
    // Never on a phone. A canvas with no numeric size counts 0 (tests, stubs).
    const maxB = () => (!LiveryTex.IS_PHONE && LiveryTex.liveryHiUsed?.() ? 196 : 160) << 20;   // MB
    const _decalTexBytes = {};   // key -> estimated GPU bytes (RGBA + mip chain)
    let _near = null;   // CarHero.nearAtlases (desktop EXTREME): the nearest rivals' 2048 atlases; 0 without CarHero
    const atlasBytes = (canvas) => canvas && canvas.width > 0 && canvas.height > 0
      ? Math.round(canvas.width * canvas.height * 4 * 4 / 3) : 0;
    // Evict the least recently drawn until under both budgets; `keep` (the atlas
    // just minted or swapped in) is never the victim.
    function trimDecalCache(keep) {
      for (;;) {
        let bytes = _hi ? _hi.graveBytes() : 0;
        for (const k of _decalTexOrder) bytes += _decalTexBytes[k] || 0;
        if (_decalTexOrder.length <= 1 || (_decalTexOrder.length <= DECAL_TEX_CACHE_MAX && bytes <= maxB() + (_near ? _near.b : 0))) return;
        let oi = -1, ot = Infinity;
        for (let i = 0; i < _decalTexOrder.length; i++) {
          if (_decalTexOrder[i] === keep) continue;
          const u = _decalTexUse.get(_decalTexOrder[i]);
          if (u === undefined) { oi = i; break; }
          if (u < ot) { ot = u; oi = i; }
        }
        if (oi < 0) return;
        dropDecalTexture(_decalTexOrder[oi]);
      }
    }
    // Free one cached atlas and forget every record of it. The ONE place a decal
    // texture leaves the cache: invalidation, LRU eviction and photo release.
    function dropDecalTexture(key) {
      const tex = _decalTexCache[key], held = _heldLayers.get(key);
      if (held) { _heldLayers.delete(key); V.gfx.freeTexture(held.t); }
      if (tex && V.gfx.freeTexture && !parkDraftAtlas(key, tex)) V.gfx.freeTexture(tex);
      delete _decalTexCache[key]; delete _decalTexFail[key]; delete _decalTexBytes[key];
      _decalTexUse.delete(key); _photoKeys.delete(key); if (_near) _near.m.delete(key);
      _decalSeen.delete(key);
      const oi = _decalTexOrder.indexOf(key); if (oi >= 0) _decalTexOrder.splice(oi, 1);
      // The hi-res books and a preview parked in the grave go too (custom-team.spec.js).
      if (_hi) _hi.forget(key, tex);
    }
    // A near rival's 2048 atlas takes its sheet layer's place in the cache. The layer waits here (key -> { t, b: bytes })
    // and comes back on release, so a rival crossing NEAR_FULL_OUT uploads nothing (#16428).
    const _heldLayers = new Map();
    function releaseNear(key) {
      const t = _decalTexCache[key], held = t && t.layer >= 0 ? { t, b: _decalTexBytes[key] } : _heldLayers.get(key);
      if (held) { _heldLayers.delete(key); if (t === held.t) delete _decalTexCache[key]; }
      dropDecalTexture(key);
      if (!held) return;
      _decalTexCache[key] = held.t; _decalTexBytes[key] = held.b; _decalTexOrder.push(key);
      _decalTexUse.set(key, ++_decalTexTick); _decalSeen.set(key, _flushFrame);
    }
    // RACE SWEEP. A garage browse leaves up to the byte cap of atlases nobody will draw in the race (each
    // one stays until the LRU needs the room). While a race draws, an atlas not drawn for DECAL_STALE_FRAMES
    // flushes is freed; a car that comes back re-mints through getCarDecalTexture. Counted in flushDecals
    // frames, so the garage (which never flushes) and photo mode (planPhotoAtlases owns its ":P" keys) keep
    // their own rules. Every key is stamped when it is minted or drawn, so a warmed-but-not-yet-drawn one
    // is not stale on frame one.
    const DECAL_STALE_FRAMES = 600, DECAL_SWEEP_EVERY = 120;
    const _decalSeen = new Map();   // key -> flush frame it was last minted / drawn
    let _flushFrame = 0;
    // A rival's atlas is a layer of the backend's shared sheet where it has one (TLX, #16428): the field is one decal draw.
    const RIVAL_TEX = Object.freeze({ sheet: true });
    const fieldDecalKeys = () => new Set((G.cars || []).filter((c) => c && c.team)
      .map((c) => decalKeyFor(paintTeam(c), carDecalNum(c.team, c), !!c.isPlayer)));
    // The sheet is full at a mint: an earlier field's or livery's layers go at once, not at the sweep.
    function freeSheetLayers() {
      const field = fieldDecalKeys();
      if (field.size) for (const key of _decalTexOrder.slice()) if (!field.has(key) && (_heldLayers.has(key) || _decalTexCache[key]?.layer >= 0)) dropDecalTexture(key);
    }
    function sweepStaleDecals() {
      if (photoState.mode || (G.state !== "race" && G.state !== "count")) return 0;
      // The field keeps its atlases whether or not a decal was queued lately: a rival past the LOD range, behind
      // the eye or outside the frustum queues none, yet re-mints mid-frame (a hitch) when it closes up.
      const field = fieldDecalKeys();
      let n = 0;
      for (const key of _decalTexOrder.slice()) {
        if (field.has(key)) continue;
        const seen = _decalSeen.get(key);
        if (seen === undefined) { _decalSeen.set(key, _flushFrame); continue; }
        if (_flushFrame - seen <= DECAL_STALE_FRAMES || _photoKeys.has(key) || (_hi && _hi.pending.has(key))) continue;
        dropDecalTexture(key); n++;
      }
      return n;
    }
    // Live decal-atlas bytes: _decalTexBytes summed over exactly the cached keys (a test hook; the trim reads the same sum).
    function decalBytes() {
      let b = _hi ? _hi.graveBytes() : 0;
      for (let i = 0; i < _decalTexOrder.length; i++) b += _decalTexBytes[_decalTexOrder[i]] || 0;
      return { bytes: b, live: _decalTexOrder.length, recorded: Object.keys(_decalTexBytes).length, hiPending: _hi ? _hi.pending.size : 0 };
    }
    // A PAINT DRAFT RE-FILLS ITS OWN ATLAS (#3505). Every garage edit drops the draft key and mints the
    // next one at the same size. Through freeTexture that leaned on TLX's shared retire pool: an entry
    // evicted by other frees, or one retired before its first draw (three creates a GPU texture on a
    // texture's first update), made a fresh GPU allocation on the edit (garage-livery-churn). The
    // dropped draft handle is parked here and re-filled in place (refillTexture: TLX, GLX) by the next
    // draft mint; spares left when the draft closes are freed by the next non-draft lookup.
    const _draftSpare = [], DRAFT_SPARE_MAX = 2;
    const isDraftKey = (key) => key.indexOf(":" + DRAFT_TAG) > 0;
    function parkDraftAtlas(key, tex) {
      if (!V.gfx.refillTexture || !G.livDraftOverride || !isDraftKey(key)) return false;
      _draftSpare.push(tex);
      while (_draftSpare.length > DRAFT_SPARE_MAX) V.gfx.freeTexture(_draftSpare.shift());
      return true;
    }
    function takeDraftSpare(key, canvas) {
      if (!isDraftKey(key)) return null;
      for (let i = 0; i < _draftSpare.length; i++) {
        if (V.gfx.refillTexture(_draftSpare[i], canvas)) return _draftSpare.splice(i, 1)[0];
      }
      return null;
    }
    function freeDraftSpares() {
      while (_draftSpare.length) V.gfx.freeTexture(_draftSpare.pop());
    }
    function invalidateDecalTextures(teamId, draftOnly) {
      const prefix = teamId + ":" + (draftOnly ? DRAFT_TAG : "");
      Object.keys(_decalTexCache).forEach(function (key) {
        if (key.indexOf(prefix) === 0) dropDecalTexture(key);
      });
    }
    // SAVE & FIT always mints a fresh custom_<ts> id (setup-sheet) and only drops
    // draft keys (invalidateDecalTextures(team, true)). The new id cache-misses and
    // schedulePlayerHiRes uploads another 2048×2560 (~26.7 MB) while the previous
    // fitted id's atlas stays live (#3609). Drop every non-draft atlas for this
    // team whose key is not under the CURRENT fitted id. Skip while a draft is
    // live for the team so CANCEL still restores the saved 2048.
    let checkedAtlasTeam = null, checkedAtlasLivery = null;
    function dropSupersededFittedAtlases(team) {
      const d = G.livDraftOverride;
      if (d && d.teamId === team.id) return;
      const fitted = G.getLiveryId(team.id);
      if (checkedAtlasTeam === team.id && checkedAtlasLivery === fitted) return;
      checkedAtlasTeam = team.id; checkedAtlasLivery = fitted;
      const keep = team.id + ":" + fitted + ":";
      const teamColon = team.id + ":";
      const draftPrefix = teamColon + DRAFT_TAG, factoryPrefix = teamColon + FACTORY_TAG + ":";
      const keys = Object.keys(_decalTexCache);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (key.indexOf(teamColon) !== 0) continue;
        if (key.indexOf(draftPrefix) === 0 || key.indexOf(teamColon + PEER_TAG) === 0) continue;   // a draft, or a friend's paint (#5037)
        if (key.indexOf(keep) === 0) continue;
        // A factory-paint stand-in's half-tier atlas (a VS FRIEND teammate, paintTeam) and a photo-mode
        // preview (planPhotoAtlases owns those) are not the player's superseded fit: dropping them re-minted
        // one every frame (#7719). The player's own old factory ":P" still goes (#3609).
        if (key.indexOf(factoryPrefix) === 0 && !key.endsWith(":P")) continue;
        if (_photoKeys.has(key)) continue;
        dropDecalTexture(key);
      }
    }

    // PHOTO MODE ATLASES. A close-up is what photo mode is for, so a rival
    // drawn there asks for the player-tier PREVIEW atlas (":P", 1024 on desktop)
    // instead of its half-size one. Hi-res (2048) is the real player car only —
    // photo rivals never schedule the deferred kick. It used to ask on EVERY
    // drawn car: entering photo mode on a grid built ~21 full atlases in one
    // frame. Now, per rendered frame: at most ONE new player-tier preview,
    // for the uncached car nearest the photo camera; at most PHOTO_ATLAS_MAX
    // of them at once; a car waiting its turn draws its half-tier atlas; and
    // all of them are freed on the first frame after photo mode closes.
    // Never the player's own ":P".
    const PHOTO_ATLAS_MAX = 6;
    const _photoKeys = new Map();   // photo-minted ":P" key -> { f: frame last drawn, d2: camera distance² then }
    let _photoFrame = 0, _photoMint = null, _photoOn = false;
    function releasePhotoAtlases() {
      for (const key of [..._photoKeys.keys()]) dropDecalTexture(key);
    }
    // Once per frame, before the decal queue is drawn: mark which full atlases
    // this frame draws, and pick the one car allowed to mint.
    function planPhotoAtlases() {
      _photoMint = null;
      if (!photoState.mode) {
        if (_photoOn) releasePhotoAtlases();
        _photoOn = false;
        return;
      }
      _photoOn = true;
      _photoFrame++;
      const eye = G.camEye;
      let best = null, bestD2 = Infinity;
      for (let i = 0; i < _decalCount; i++) {
        if (_decalSetup[i]) continue;                    // the player's car: its own tier already
        const key = decalKeyFor(_decalTeams[i], _decalNums[i], true);
        const m = _decalMats[i];
        const dx = m[12] - eye[0], dy = m[13] - eye[1], dz = m[14] - eye[2], d2 = dx * dx + dy * dy + dz * dz;
        const rec = _photoKeys.get(key);
        if (rec) { rec.f = _photoFrame; rec.d2 = d2; continue; }
        if (key in _decalTexCache) continue;              // cached for another reason (a failed build's null)
        if (d2 < bestD2) { bestD2 = d2; best = key; }
      }
      if (best === null) return;
      if (_photoKeys.size < PHOTO_ATLAS_MAX) { _photoMint = best; return; }
      // Full: evict one not drawn this frame, else the farthest drawn one if the
      // newcomer is nearer by a margin (10 % in distance, so two cars at nearly
      // the same range do not trade the slot every frame).
      let victim = null, vf = Infinity, far = null, farD2 = -1;
      for (const [k, r] of _photoKeys) {
        if (r.f < _photoFrame) { if (r.f < vf) { vf = r.f; victim = k; } }
        else if (r.d2 > farD2) { farD2 = r.d2; far = k; }
      }
      if (victim === null && far !== null && bestD2 < farD2 * 0.81) victim = far;
      if (victim === null) return;
      dropDecalTexture(victim);
      _photoMint = best;
    }
    // The atlas a car draws with. Photo mode upgrades a rival only when its full
    // player-tier preview exists or this frame's plan picked it; otherwise the
    // half tier. 2048 is the real player car only (getCarDecalTexture 4th arg).
    function decalTextureFor(team, num, usePlayerSetup) {
      if (usePlayerSetup || !photoState.mode) return getCarDecalTexture(team, num, usePlayerSetup);
      const key = decalKeyFor(team, num, true);
      if (_photoKeys.has(key) || key === _photoMint) {
        const minting = key === _photoMint;
        if (minting) _photoMint = null;                   // one per frame, whatever happens next
        const tex = getCarDecalTexture(team, num, true, false);
        if (minting && tex) _photoKeys.set(key, { f: _photoFrame, d2: 0 });
        if (tex) return tex;
      }
      return getCarDecalTexture(team, num, false);
    }
    // The livery half of the atlas key, memoised on G.store.rev like the team mesh key:
    // G.getLiveryId() ran ~22 times per FRAME for a value only a store write moves.
    // The entry also memoises each FULL key (prefix + num + driver code [+ ":P"]) like
    // teamMeshKeyFor, so a per-car-per-frame hit concatenates nothing. The code is painted
    // on the car and a career moves it, so the memo also holds the live career object:
    // entering, leaving or switching one writes no store value (a kept change inside one saves, so rev moves).
    // A live garage paint draft keys its own atlases ("<team>:~d<gen>:", one gen per draft object, and
    // setup-sheet replaces the object on every edit): opening the editor and CANCEL used to invalidate the
    // whole team, dropping the SAVED atlas (its finished 2048 too) only to repaint it on the way back.
    const DRAFT_TAG = "~d";
    let _draftSrc = null, _draftGen = 0;
    function draftTag(team) {
      const d = G.livDraftOverride;
      if (!d || d.teamId !== team.id) return "";
      if (d !== _draftSrc) { _draftSrc = d; _draftGen++; }
      return DRAFT_TAG + _draftGen;
    }
    const _decalPrefixCache = new Map();
    function decalKeyEntry(team) {
      const c = _decalPrefixCache.get(kid(team)), tag = team.peerTag && !team.classPaint ? "" : draftTag(team);
      const car = Career.inCareer() && Career.data();
      // Which legend the shared slot holds: a new pick need not write the store, and ten share num 1.
      const legend = team.id === "legends" ? LiveryTex.driverCode?.(team.id) : undefined;
      if (c && c.rev === drawRev() && c.tag === tag && c.car === car && c.legend === legend) return c;
      const val = team.id + ":" + (tag || livTag(team)) + ":";
      const e = { val, tag, car, legend, rev: drawRev(), full: new Map(), fullP: new Map() };
      _decalPrefixCache.set(kid(team), e);
      return e;
    }
    function decalKeyFor(team, num, isPlayer) {
      const e = decalKeyEntry(team), m = isPlayer ? e.fullP : e.full;
      let k = m.get(num);
      if (k === undefined) { k = e.val + (num == null ? "_" : num) + ":" + LiveryTex.driverCode?.(team.id, num) + (isPlayer ? ":P" : ""); m.set(num, k); }
      return k;
    }
    // TLX exposes the three.Texture on the createTexture handle. Raise its
    // anisotropy for player / garage atlases so sponsor boards stay crisp at
    // grazing 3/4 angles. GLX already applies its own cap (4×) inside
    // createTexture — GLX/WGX handles have no `.tex`, so this is a no-op.
    // TLX also receives this sampler before eager upload can release its canvas.
    function crispPlayerDecal(t) {
      const tex = t && t.tex;
      if (!tex || typeof tex.anisotropy !== "number") return t;
      try {
        if (tex.anisotropy < 8) { tex.anisotropy = 8; tex.needsUpdate = true; }
      } catch (_) { /* renderer may clamp; ignore */ }
      return t;
    }
    // Player hi-res (2048x2560, ~26.7 MB) is DEFERRED: every sync path uploads the 1024 preview, an idle
    // slot swaps in the 2048. AI, phones and photo rivals never schedule.
    // DEFERRED HI-RES (#8015 m1): the 2048 upgrade lives in js/car/decal-cache.js (DecalCache, LAZY_DECAL_CACHE).
    // This stub keeps its cheap gates, so a phone, a mobile tier and a live paint draft never open the door; the
    // first desktop ask opens it (LazyBundles `decalCache`) and draws the preview meanwhile — the same preview it
    // drew while the idle slot waited. Every player draw asks again (a cache hit reschedules, idempotently), so
    // the first draw after the load schedules; a failed load asks again after a pause that doubles per miss
    // (5 s up to 60 s: an offline session does not re-fetch and warn every 5 s of draws).
    const HIRES_DOOR_RETRY_MS = 5000, HIRES_DOOR_RETRY_MAX_MS = 60000;
    let _hi = null, _hiAsk = null, _hiAskAfter = 0, _hiAskWait = HIRES_DOOR_RETRY_MS;
    function hiRes() {
      if (_hi || typeof DecalCache === "undefined") return _hi;
      return (_hi = DecalCache.create({ G, Log, host: {
        has: (key) => key in _decalTexCache, get: (key) => (_decalTexCache[key]?.layer >= 0 ? null : _decalTexCache[key]),   // a layer is held, not freed
        set: (key, tex, bytes) => { const t = _decalTexCache[key]; if (t && t.layer >= 0) _heldLayers.set(key, { t, b: _decalTexBytes[key] }); _decalTexCache[key] = tex; _decalTexBytes[key] = bytes; },
        trim: trimDecalCache, keyFor: decalKeyFor, livOf, crisp: crispPlayerDecal, atlasBytes,
      } }));
    }
    // `rival`: a near rival's own atlas key (planNearAtlases), upgraded in place the same way.
    function schedulePlayerHiRes(team, num, key, rival) {
      if (typeof LiveryTex === "undefined" || !LiveryTex.playerHiResDeferred || LiveryTex.IS_PHONE) return;
      if (!LiveryTex.playerHiResDeferred(!!LiveryTex.IS_MOBILE) || G.livDraftOverride) return;
      const hi = hiRes();
      if (hi) { hi.schedule(team, num, key, rival); return; }
      const lb = typeof LazyBundles !== "undefined" && LazyBundles.live();   // absent in a bare VM: preview only
      if (_hiAsk || !lb || Date.now() < _hiAskAfter) return;
      const miss = () => { _hiAskAfter = Date.now() + _hiAskWait; _hiAskWait = Math.min(_hiAskWait * 2, HIRES_DOOR_RETRY_MAX_MS); };
      _hiAsk = Promise.resolve(lb.ensureBundle("decalCache")).then((ok) => { if (!ok) miss(); }, miss).then(() => { _hiAsk = null; });
    }
    const reapHiResGrave = () => { if (_hi) _hi.reap(); };
    function getCarDecalTexture(team, num, isPlayer, allowHiRes) {
      if (typeof LiveryTex === "undefined" || !V.gfx.createTexture) return null;
      if (_draftSpare.length && !G.livDraftOverride) freeDraftSpares();
      // isPlayer is part of the key: on the mobile tier the player's atlas is painted
      // at 512×640 and AI atlases at 256×320, so a team the player later switches to
      // must not reuse a cached AI-resolution atlas (and vice versa).
      // A SAVE & FIT that minted a new id: free the previous fitted atlas before
      // this miss schedules another ~26.7 MB upload (#3609).
      // Never for a paintTeam stand-in (a photo-mode rival asks with isPlayer): its key is not the store's fit,
      // so every draw dropped it and the mint re-armed the check — an atlas build per frame (#7719).
      if (isPlayer && !team.peerTag) dropSupersededFittedAtlases(team);
      const key = decalKeyFor(team, num, isPlayer);
      const wantHi = !!isPlayer && allowHiRes !== false;
      if (key in _decalTexCache) {
        _decalTexUse.set(key, ++_decalTexTick);   // a hit promotes
        _decalSeen.set(key, _flushFrame);
        // A cache hit that never got a hi-res pass (e.g. warmed as preview)
        // still schedules — idempotent via DecalCache's pending / done books.
        if (wantHi) schedulePlayerHiRes(team, num, key);
      } else {
        let t = null;
        try {
          // Sync path is ALWAYS the preview tier for the player (hiRes false).
          // Full 2048 is schedulePlayerHiRes only — never boot / garage-open.
          const canvas = LiveryTex.buildAtlas(team.id, livOf(team), num, !!isPlayer, false);
          if (!isPlayer && V.gfx.decalSheet?.()?.full()) freeSheetLayers();
          t = takeDraftSpare(key, canvas) || V.gfx.createTexture(canvas, isPlayer ? { anisotropy: 8 } : RIVAL_TEX);
          if (!t) throw new Error("createTexture returned no texture");   // a lost GLX context: retry, never cache a silent null
          if (isPlayer) t = crispPlayerDecal(t);
          _decalTexBytes[key] = atlasBytes(canvas);
        }
        catch (e) {
          // A texture made (or taken from the draft spares) before the throw is
          // ours to free; never cache it half-built (#7365).
          if (t) V.gfx.freeTexture(t), t = null;
          // Swallowed AND cached as null before: one transient miss stripped that
          // team's numbers/sponsors for the session, unlogged. Log and retry — but
          // this runs per drawn car per FRAME, so cache the null after 3 tries.
          const n = _decalTexFail[key] = (_decalTexFail[key] || 0) + 1;
          if (n === 1) Log.warn("gfx", "decal atlas build failed for " + key, e);
          if (n < 3) return null;
        }
        // A new key can introduce a superseded atlas. Removals and in-place hi-res upgrades cannot.
        checkedAtlasTeam = null;
        _decalTexCache[key] = t; _decalTexOrder.push(key); _decalTexUse.set(key, ++_decalTexTick); _decalSeen.set(key, _flushFrame);
        if (wantHi && t) schedulePlayerHiRes(team, num, key);
        // LRU: browsing liveries minted page-lifetime ~7 MB atlases; the least
        // recently drawn goes, never one the field drew this frame (nor, by the
        // byte budget, the atlas just minted).
        trimDecalCache(key);
      }
      return _decalTexCache[key];
    }
    // Driver number for a car's decal atlas: the car's own number if present, else
    // the team's primary driver (so the setup preview / any numberless call still
    // shows a sensible number).
    function carDecalNum(team, car) {
      if (car && car.num != null) return car.num;
      return (team.drivers && team.drivers[0] && team.drivers[0].num != null) ? team.drivers[0].num : null;
    }
    // Draw a car's logo/sponsor decals with the same model matrix as its body.
    // A team's rear-wing downforce level (0..4), driving which endplate-number mesh
    // to draw. getVisualTiers is a small 12-category loop and the resulting mesh is
    // cached per level, so resolving this per car/frame is negligible.
    // [factory, player] maps of team.id -> state; rev/leg compared as parts, no
    // per-call key or "rev|legality" string (this runs per drawn car per frame).
    const _aeroLevelCache = [new Map(), new Map()];
    const _aeroCustom = new Map();   // team.id -> Map(stamp -> state); hit path allocates nothing
    const AERO_CUSTOM_CACHE_MAX = 32;
    let _aeroCustomTick = 0;
    const partStyleFields = Object.keys(Car3D.PART_STYLE_FIELDS || { aeroShape: "aero", floorShape: "floor" });
    function samePartStyles(state, liv) {
      for (let i = 0; i < partStyleFields.length; i++) { const key = partStyleFields[i]; if (state.styles[key] !== liv[key]) return false; }
      return true;
    }
    function rememberPartStyles(liv) {
      const styles = {};
      for (const key of partStyleFields) styles[key] = liv[key];
      return styles;
    }
    function teamDecalState(team, usePlayerSetup, setup, stamp) {
      const liv = livOf(team);
      if (setup) {
        let byTeam = _aeroCustom.get(kid(team));
        if (!byTeam) { byTeam = new Map(); _aeroCustom.set(kid(team), byTeam); }
        const leg = Parts.legalityKey();
        const key = stamp || "";
        const c = byTeam.get(key);
        if (c && c.leg === leg && samePartStyles(c, liv)) { c.lastUse = ++_aeroCustomTick; return c; }
        const parts = Car3D.appearanceParts(Parts.getVisualTiers(setup, team), liv);
        const state = { val: Car3D.aeroLevelOf ? Car3D.aeroLevelOf(parts) : 2,
                        aero: Car3D.aeroStyleOf ? Car3D.aeroStyleOf(parts) : null,
                        parts, rev: -1, leg, styles: rememberPartStyles(liv), fwKey: null, fwKeyWt: null, fwKeyFull: "", lastUse: ++_aeroCustomTick };
        byTeam.set(key, state);
        // Career upgrades change the stamp for years of builds. Retain the
        // recent recipes, including both seats of every active team, rather
        // than keeping every historical visual tier graph for the tab's life.
        if (byTeam.size > AERO_CUSTOM_CACHE_MAX) {
          let oldestKey, oldestUse = Infinity;
          for (const [k, cached] of byTeam) {
            if (cached.lastUse < oldestUse) { oldestKey = k; oldestUse = cached.lastUse; }
          }
          byTeam.delete(oldestKey);
        }
        return state;
      }
      const cache = _aeroLevelCache[usePlayerSetup ? 1 : 0];
      // Factory: the ruleset (Parts.setLegality) is the only thing that moves it.
      // Player: also the captured recipe key — STANDARD Daily forces factory parts
      // while getTeamParts still returns the garage save (M27), so rev alone is not enough.
      const rev = usePlayerSetup ? drawRev() : -1, leg = Parts.legalityKey();
      const vk = usePlayerSetup ? playerVisualKey : "";
      const c = cache.get(kid(team));
      if (c && c.rev === rev && c.leg === leg && c.vk === vk && samePartStyles(c, liv)) return c;
      // Prefer the recipe setPlayerParts captured (factory under STANDARD Daily);
      // fall back to the garage save only before recomputePlayerMods has run.
      const parts = usePlayerSetup && playerParts && playerPartsTeam === recipeTeam(team)
        ? Car3D.appearanceParts(playerParts, liv)
        : Car3D.appearanceParts(Parts.getVisualTiers(
            usePlayerSetup ? G.getTeamParts(team.id) : Parts.getFactorySetup(team), team), liv);
      // aero: the resolved RECIPE, resolved once here for every flap consumer.
      // parts.aero is the tier NUMBER — passing that to Car3D.aeroFlaps() NaN'd
      // every flap vertex and made the moveable wings invisible (see aeroStyleOf).
      const state = { val: Car3D.aeroLevelOf ? Car3D.aeroLevelOf(parts) : 2,
                      aero: Car3D.aeroStyleOf ? Car3D.aeroStyleOf(parts) : null,
                      parts, rev, leg, vk, styles: rememberPartStyles(liv), fwKey: null, fwKeyWt: null, fwKeyFull: "" };
      cache.set(kid(team), state);
      return state;
    }
    // Build every car's body mesh and livery atlas BEFORE the first frame draws
    // the grid. Both caches were lazy, so the first countdown frame built up to
    // 11 Car3D meshes and 22 atlases (each a canvas painted, at 512×640 or 256×320 on
    // phones, then uploaded) — hundreds of ms landing on the lights animation. The same
    // keys the per-car draw uses (queueCarDecals / teamBodyMesh / playerBodyMesh),
    // so the caches simply hit; the cost joins the load stall instead.
    const drawsField = (casters) => casters || typeof V.gfx?.mirrorBegin === "function";   // a real backend, not an inert stub
    function warmCarAssets() {
      if (carModelBuf) return;   // a GLB body is one piece with no procedural build to warm
      const at = performance.now();
      // The car and lamp shadow passes (js/render/shared/shadow-pass.js) fetch every
      // caster with teamMesh(team, car, true) on the FIRST countdown frame: ~12 builds
      // there, unless they are built here behind the loading cover. Same gates as the passes.
      // prepareMenuCarAssets builds them in the menu, so these are normally hits.
      _mirrorWarmAllowed = mirrorWarmPolicy();
      const casters = shadowCastersWanted();
      // FieldLod launch warm is VISUAL only. Skip it when there is no hitch to
      // hide: headlessMode, or an inert gfx stub (game-vm omits mirrorBegin /
      // present — see tools/lib/game-vm.cjs). game-vm's inert gfx omits
      // mirrorBegin on purpose (and has no casters); a real backend always
      // exposes the mirror API even when the HUD mirror is off.
      const lodWarm = FieldLod.on && !V.headlessMode && drawsField(casters);
      const sliced = carWarmSliceOn();
      for (let i = 0; i < G.cars.length; i++) {
        const c = G.cars[i];
        try {
          for (let ph = 0; ph < WARM_PHASES; ph++) warmCarPhase(c, ph, casters, lodWarm, sliced);
        } catch (e) { warmFailed(c, e); }
      }
      if (lodWarm) warmLazyRaceMeshes();
      // The player's pit crew rig (js/garage/pit-crew.js) was built on the frame the car reached its box; queue it
      // LAST, so it builds under the lights after the grid's own pieces (#5051). Once per race: a restart re-queues
      // a rig that already exists, which is a cache hit.
      if (lodWarm) { const p = G.cars.find((c) => c && c.isPlayer); if (p) _deferredCarWarm.push({ c: p, crew: true }); }
      Log.info("gfx", "race car assets ready", { cars: G.cars.length, casters, lodWarm, cpuMs: Math.round(performance.now() - at) });
    }
    // ONE CAR'S WARM, IN FOUR PHASES — each one heavy piece, so the stepped
    // variant below can yield between them (perf hunt 4 F3.3: the whole field in
    // one task measured 0.91 s GLX, 1.05 s three/WebGL2, 1.10 s three/WebGPU and
    // 3.17 s WGX on the macOS census, spa dusk, census 471). The sync path runs
    // all four back to back under one try per car, in today's order.
    //   0 body (+ the cockpit body)   1 livery atlas   2 caster (+ cockpit caster)
    //   3 the LAUNCH's FieldLod set: planted wheels, the flap solve, flame, ERS lamp
    const WARM_PHASES = 4;
    // THE REAR OF THE GRID WAITS FOR THE LIGHTS (race-entry CPU profile, B·H14 2026-10-21): the 22 atlas uploads
    // (ph 1) were 2.7–3.0 s of an 11.3 s race entry on SwiftShader and the casters (ph 2) 0.4 s, all of it before
    // setState("count"). The first countdown frame draws the player and the cars AHEAD (the rest sit behind the
    // camera, culled; the mirror's prepareRace pulls what it shows), so only those are owed under the cover. A car
    // behind the player keeps its body and LOD steps now and hands its atlas upload and caster to this queue,
    // drained one piece a frame under the lights (game.js tickBody → drainDeferredCarWarm), in grid order; the
    // lights hold ~5 s for ≤ 22 pieces; what a green that skips them leaves drains in race frames (quiet window, #8210).
    const _deferredCarWarm = [];
    // SKIP a piece whose kind last cost more than the budget left (hunt 2026-11-24 #4: a 27-39 ms caster ran whole
    // on a 4 ms race frame) until a quiet window (below). `first` (the lights) runs a call's first piece anyway, and
    // the crew rig is never skipped, so it still warms before the box (#5051).
    // A QUIET WINDOW, so a skip never strands a piece (#8210): one bad sample (an atlas over 4 ms on a loaded
    // device) gated its kind for good after a green that skips the lights, and each piece built on its first draw
    // mid-race. After WARM_QUIET_FRAMES race calls in a row that took nothing, the next call takes its first piece
    // as the lights do, alone in that frame, and re-measures its kind: a spike drains within budget again, a truly
    // heavy kind (a 27-39 ms caster, desktop only: no phone casts car shadows) waits another window. Bounded at
    // WARM_QUIET_FRAMES + 1 frames a piece (22 pieces ≈ 3 s at 60 Hz), sparser than the lights' one piece a frame.
    const _warmMs = [0, 0, 0];   // atlas, caster, crew (the crew is measured, never gated)
    const WARM_QUIET_FRAMES = 8;
    let _warmStarved = 0;
    // Through the caches, never a kept handle: a leftover drained by a later countdown (a red-flag restart)
    // finds the atlas LRU may have dropped its texture since, and the cache rebuilds or hits as it should.
    function warmPiece(it) {
      if (it.atlas) { warmDecalMesh(it.c); warmAtlas(it.c, true); }
      else if (it.caster) teamMesh(it.c.team, it.c, true);
      else if (it.crew && typeof PitCrewAnim !== "undefined") PitCrewAnim.warm(G, it.c);   // #5051: the stop's rig, not on the box frame
    }
    function drainDeferredCarWarm(budgetMs, first) {
      const t0 = performance.now(), budget = budgetMs > 0 ? budgetMs : 4, n0 = _deferredCarWarm.length;
      if (!first && n0 && _warmStarved >= WARM_QUIET_FRAMES) first = true;
      for (let i = 0; i < _deferredCarWarm.length;) {
        const it = _deferredCarWarm[i], k = it.atlas ? 0 : it.caster ? 1 : 2, at = performance.now();
        if (!first && k < 2 && _warmMs[k] > t0 + budget - at) { i++; continue; }
        first = !_deferredCarWarm.splice(i, 1);   // take it; `first` is spent (splice returns an array)
        try {
          warmPiece(it);
        } catch (e) { Log.warn("gfx", "deferred car warm failed for " + (it.c && it.c.team && it.c.team.id), e); }
        if ((_warmMs[k] = performance.now() - at) + at - t0 >= budget) break;   // this piece's cost; past the budget, stop
      }
      _warmStarved = n0 && _deferredCarWarm.length === n0 ? _warmStarved + 1 : 0;
      return _deferredCarWarm.length;
    }
    // Paint a car's livery atlas (a cache hit when it has one) and, with `push`, hand it to the GPU now.
    function warmAtlas(c, push) {
      const tex = getCarDecalTexture(paintTeam(c), carDecalNum(paintTeam(c), c), !!c.isPlayer);
      if (push && tex && typeof V.gfx.uploadTexture === "function") V.gfx.uploadTexture(tex);
    }
    const warmFailed = (c, e) => Log.warn("gfx", "car asset warm-up failed for " + (c.team && c.team.id), e);
    function warmCarPhase(c, ph, casters, lodWarm, sliced, defer) {
      if (ph === 0) {
        if (c.isPlayer) playerBodyMesh(c.team, c); else teamBodyMesh(c.team, c, true);
        if (c.isPlayer && fpCam()) cockpitBodyMesh(c.team, c);
      } else if (ph === 1) {
        // A deferred car defers the whole phase — the paint too (code-hunter, 2026-10-21).
        if (defer) { _deferredCarWarm.push({ c, atlas: true }); return; }
        warmDecalMesh(c);   // #5387: built here, drawn by primeRace
        // Upload paths: GLX / WGX and mobile TLX (tlx-texhandle.js renderer.initTexture, for the shared phone
        // scratch atlas) upload inside createTexture, so the push below has nothing left to do there; desktop TLX defers every
        // canvas to its first draw, so push it now, as the menu prep does, or the first warm frame uploads the
        // field's atlases in one go (#13099 m2).
        warmAtlas(c, sliced);
      } else if (ph === 2) {
        if (casters) { if (defer) _deferredCarWarm.push({ c, caster: true }); else teamMesh(c.team, c, true); }
        if (casters && c.isPlayer && fpCam()) cockpitShadowMesh(c.team, c);
      } else if (lodWarm) {
        // What the LAUNCH first draws (FieldLod): the planted field wheels and
        // the exhaust flame quad — each was built on its first draw, after the
        // lights, in the frame the field pulled away. (The caster silhouette is
        // phase 2.) The HUD mirror and the PiP draw these same body and
        // wheel meshes (drawMirrorCar). NOT a whole-car teamMesh per rival: one
        // each cost ~5 s of CPU here (game-vm track build 4 s -> 9 s), and no
        // procedural pass draws a rival with one (past 120 m it only drops its decal).
        if (!c.isPlayer) getFieldWheelMeshes(c.team, c);
        // The wing-flap hinge solve (Car3D.aeroFlaps, ~30-225 ms per recipe, memoised):
        // every rival draws its flap set at any range now, so solve it behind the cover.
        if (!c.isPlayer) warmFlaps(c);
        CarMesh.getExhaustFlame(c.fuelVisual && c.fuelVisual.fxFlame);
        if (c.isPlayer) CarMesh.getErsLight();
      }
    }
    // The flap MESHES a rival draws (teamDecalState's own key): solve + mint the
    // rest poses and per-element meshes the race draw / mirror will hit. The hinge
    // solve alone used to warm; getAeroFlapSet / getAeroFlap then ran on first draw
    // as cars entered FieldLod.flapsM() — geometry count climbed ~60 over the first
    // minutes on phone (D·DP3). Same keys drawAeroFlaps uses (game.js).
    function warmFlaps(c) {
      const aSt = teamDecalState(paintTeam(c), false, c.visualSetup, c.visStamp);
      const flaps = Car3D.aeroFlaps(aSt.val, aSt.aero);
      if (!flaps || !flaps.length || typeof CarMesh.getAeroFlapSet !== "function") return;
      const team = paintTeam(c), liv = livOf(team);
      const col = liv.wingCarbon === "carbon" && typeof CarMaterials !== "undefined" && CarMaterials.CARBON
        ? CarMaterials.CARBON : (liv.wing || liv.c2 || team.color2);
      const finish = (typeof CarMaterials !== "undefined" && CarMaterials.finishOf)
        ? CarMaterials.finishOf(liv, "wingFinish") : null;
      const surface = liv.wingCarbon === "carbon" ? "carbon" : "paint";
      const rearCol = surface === "carbon" ? col : (liv.rearWing || liv.c2 || team.color2);
      // Mirror / far rivals: one baked set per rest pose. Near cars mid-blend: each element.
      CarMesh.getAeroFlapSet(aSt.val, col, aSt.aero, finish, false, null, surface, rearCol);
      CarMesh.getAeroFlapSet(aSt.val, col, aSt.aero, finish, true, null, surface, rearCol);
      if (typeof CarMesh.getAeroFlap === "function") {
        for (let i = 0; i < flaps.length; i++) {
          const fg = flaps[i];
          CarMesh.getAeroFlap(aSt.val, fg.paint ? rearCol : col, i, aSt.aero, fg, finish, surface);
        }
      }
    }
    const crewOf = (c) => c?.team && CarMesh.getCrewMesh(c.team.color);   // a rival's still pit crew (#14482)
    // Wheel extras and compound rings the per-car draw mints on first sight —
    // one-shot after the field warm so green flag does not grow geoLive (D·DP3).
    // Not inside warmCarPhase (D·DP1 owns that).
    // `cars`: the menu prep's local field (G.cars is empty until race entry).
    // `phase`: "flaps" | "shared" | omit (both). Async warm yields between phases.
    function warmLazyRaceMeshes(cars, phase) {
      const doFlaps = !phase || phase === "flaps";
      const doShared = !phase || phase === "shared";
      if (doFlaps) {
        // Player flaps are not in warmCarPhase's lodWarm (rivals only); mint them here.
        try {
          const list = cars || G.cars;
          const me = list && list.find((c) => c.isPlayer);
          if (me) warmFlaps(me);
        } catch (e) { Log.warn("gfx", "player flap mesh warm failed", e); }
        try {
          getBrakeRing(); getSpinDisc(); (cars || G.cars).forEach(crewOf);
          if (typeof TyreModel !== "undefined" && TyreModel.AI_CLASS) {
            for (const rec of Object.values(TyreModel.AI_CLASS)) if (rec?.colour) getCompoundRing(rec.colour);
          }
        } catch (e) { Log.warn("gfx", "wheel-extra mesh warm failed", e); }
        // Finite cockpit / rear-light LCDs the opening stretch otherwise mints as
        // gear, speed, LED and throttle/brake states appear.
        try {
          CarMesh.getBoostFlame?.();
          getErsBar(); getOtLamp(false); getOtLamp(true);
          for (let g = 0; g <= 9; g++) getGearDigit(g);
          for (let d = 0; d <= 9; d++) getSpeedDigit(d);
          _primeArmed = 1;
          const styles = (CarMesh.LED_ROWS && Object.keys(CarMesh.LED_ROWS)) || ["std"];
          for (let s = 0; s < styles.length; s++) {
            for (let lit = 0; lit <= 9; lit++) getLedStrip(lit, styles[s]);
          }
          // Mesh getters only — drawWheelExtras / drawRearLights issue real _gfx.draw
          // calls during race warm (before the first clean present) and trip
          // INVALID_OPERATION on later baked-material frames (assets-api).
          const mph = typeof AppearanceOpts !== "undefined" && AppearanceOpts.units() === "mph";
          for (let lamp = 0; lamp <= 2; lamp++) getWheelStatus(mph, lamp);
          getAeroBar(false); getAeroBar(true);
        } catch (e) { Log.warn("gfx", "cockpit/LCD mesh warm failed", e); }
      }
      if (doShared) {
        // Shared LOD silhouette + far decimate: otherwise minted when the first rival
        // crosses flapsM / farBody after green. Team-less ":sh" in the warm census.
        try {
          sharedRivalBodyMesh(false);
          if (FieldLod.on && !carModelBuf) getFarWheels();
          if (!_farRivalBody && _sharedRivalGeom && typeof CarGeometry !== "undefined" && CarGeometry.decimate) {
            buildFarRivalBody(_sharedRivalEpoch);
          }
        } catch (e) { Log.warn("gfx", "shared rival body warm failed", e); }
      }
    }
    // apex26.carWarmSlice (perf hunt 4 F3.3), default ON: the menu prep also solves the
    // rivals' flaps and builds their planted wheels, the race warm uploads TLX atlases,
    // and warmCarAssetsAsync yields between phases. 0 restores the single-task warm.
    // Read per call, like liveryAsync: no reboot, no boot-order dependency on the store.
    function carWarmSliceOn() {
      try { const v = G.store && G.store.get ? G.store.get("carWarmSlice", 1) : 1; return !(v === 0 || v === "0" || v === false); } catch (_) { return true; }
    }
    // THE STEPPED RACE WARM: warmCarAssets' phases, one per step, yielding once a
    // slice has spent `sliceMs` (the menu prep's 8 ms), so no task holds more than
    // one heavy piece (measured in Node: a body build 20-110 ms cold, a flap solve
    // 20-135 ms per recipe, a caster 16-100 ms; an atlas paint + upload is the
    // browser's). `current()` false between steps abandons it (resolves false);
    // whatever is left builds on first draw, as before this warm existed. Resolves
    // true when every phase ran. Knob 0: the single sync task, today's path.
    // The caller must keep the loading cover up and the grid undrawn until it
    // resolves — a frame drawn between steps would build the rest itself.
    async function warmCarAssetsAsync(current, sliceMs, opts) {
      if (carModelBuf) return true;
      if (!carWarmSliceOn()) { warmCarAssets(); return true; }
      const at = performance.now(), budget = sliceMs > 0 ? sliceMs : 8;
      _mirrorWarmAllowed = mirrorWarmPolicy();
      const casters = shadowCastersWanted();
      const lodWarm = FieldLod.on && !V.headlessMode && drawsField(casters);
      const cars = G.cars.slice();
      // opts.deferRear: a car more than one slot behind the player (gridUp's gridPos, 1-based) defers its atlas
      // upload and caster to the lights (the queue above). The player and the cars it sees first stay eager.
      _deferredCarWarm.length = 0; _warmStarved = 0;   // a new race's queue opens no window before its own 8 frames
      const me = cars.find((c) => c.isPlayer), playerPos = me?.gridPos > 0 ? me.gridPos : 0;
      const rear = (c) => !!(opts && opts.deferRear) && !c.isPlayer && playerPos > 0 && c.gridPos > playerPos + 1;
      let sliceAt = performance.now(), cpuMs = 0, maxStepMs = 0, yields = 0;
      const stepDone = (t) => { const ms = performance.now() - t; cpuMs += ms; if (ms > maxStepMs) maxStepMs = ms; };
      // Yield, open a fresh slice; false once current() abandoned the warm meanwhile.
      const resume = async (at, phase) => {
        await yieldWarm(); yields++; sliceAt = performance.now();
        if (!current || current()) return true;
        Log.info("gfx", "race car warm abandoned", { at, of: cars.length, yields, phase });
        return false;
      };
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i], defer = rear(c);
        for (let ph = 0; ph < WARM_PHASES; ph++) {
          if (performance.now() - sliceAt >= budget && !(await resume(i))) return false;
          const t = performance.now();
          try { warmCarPhase(c, ph, casters, lodWarm, true, defer); }
          catch (e) { warmFailed(c, e); }
          stepDone(t);
        }
      }
      if (lodWarm) {
        // Two yielded steps: (1) flaps/LCD/wheels (2) shared LOD silhouette build.
        // Each step is one heavy piece so maxSlice stays 1 (D·DP3).
        // (3) opts.noLights: the pit-crew rig. A start that skips the lights has no countdown frame to drain it in,
        // so the queue built it whole in a race frame (#15620 S3). The queue below is then a cache hit, and still
        // builds it when the clip data lands late.
        for (const phase of opts?.noLights ? ["flaps", "shared", "crew"] : ["flaps", "shared"]) {
          if (!(await resume(cars.length, phase))) return false;
          const t = performance.now();
          try { if (phase === "crew") warmPiece({ c: me, crew: true }); else warmLazyRaceMeshes(null, phase); }
          catch (e) { Log.warn("gfx", "lazy race mesh warm failed", e); }
          stepDone(t);
        }
      }
      if (lodWarm) { const p = G.cars.find((c) => c && c.isPlayer); if (p) _deferredCarWarm.push({ c: p, crew: true }); }   // #5051, as warmCarAssets does
      Log.info("gfx", "race car assets ready", { cars: cars.length, casters, lodWarm, cpuMs: Math.round(cpuMs),
        maxStepMs: Math.round(maxStepMs), yields, wallMs: Math.round(performance.now() - at), deferred: _deferredCarWarm.length });
      // The census reads RaceEntryProfile marks, not Log.info: one mark carries the step stats.
      if (typeof RaceEntryProfile !== "undefined") RaceEntryProfile.mark("warmCarAssets:steps yields=" + yields + " maxStepMs=" + Math.round(maxStepMs) + " cpuMs=" + Math.round(cpuMs));
      return true;
    }
    // https://developer.chrome.com/blog/use-scheduler-yield — a continuation that keeps
    // its place ahead of other queued tasks; setTimeout(0) where it is missing.
    function yieldWarm() {
      return (typeof scheduler !== "undefined" && scheduler && typeof scheduler.yield === "function")
        ? scheduler.yield() : new Promise((r) => setTimeout(r, 0));
    }
    // THE MENU PREP'S YIELD IS ONE FRAME, NOT 32 ms. A fixed 32 ms sleep after every
    // 8 ms slice left the prep asleep ~80 % of the time: 44 sleeps (1.4 s) for 2.4 s of
    // work locally, and on Metal (gpu-census 39462965755) 0.64 s of car work sat behind
    // ~2 s of timers — on RACE SETTINGS, and under the card when RACE! joins it. Resume
    // right after the next frame paints (rAF, then a 0 ms task), so the sheet still gets
    // every frame; the old 32 ms timer stays as the fallback for a stalled rAF (hidden
    // tab, a soft-GL readback), so no yield is ever longer than before.
    function menuStepYield() {
      return new Promise((resolve) => {
        let done = false;
        const go = () => { if (!done) { done = true; resolve(); } };
        setTimeout(go, 32);
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(go, 0));
      });
    }
    function shadowCastersWanted() {
      const LT = typeof LightTune !== "undefined" && LightTune.LT, gfx = V.gfx || {};
      if (V.headlessMode || !LT) return false;
      const tier = typeof PerfGov === "undefined" ? 0 : PerfGov.tier();
      // The passes' own map gates (shadow-pass.js): a backend with no car or lamp map
      // (every phone on TLX/GLX, a failed target) never casts, so its ~1.5 MB
      // silhouettes would be built and held for nothing. Undefined = an older stub: wanted.
      const carMap = gfx.carShadowEnabled !== false && !(LT.shadowStr <= 0);
      const lampMap = gfx.lampShadowEnabled !== false;
      return !!((carMap && gfx.carShadowBegin && LT.carShadow && tier < 3) || (lampMap && gfx.lampShadowBegin && LT.lampShadow && tier < 2));
    }
    // Prepare visual descriptors only: do not call makeCars(), advance the seeded
    // simulation, replace the live field, or arm a race from a menu. Existing bounded
    // mesh/atlas caches are shared with the real race; expensive work yields in slices.
    async function prepareMenuCarAssets(current) {
      if (carModelBuf || V.headlessMode) return;
      const teamPick = G.teamIdx, driverPick = G.driverIdx, rev = G.store.rev, solo = deps.isTimeTrial() || deps.isQuali();
      const valid = () => current() && !V.headlessMode && !carModelBuf && G.teamIdx === teamPick && G.driverIdx === driverPick && G.store.rev === rev
        && solo === (deps.isTimeTrial() || deps.isQuali());
      const field = [];
      Teams.LIST.forEach((team, ti) => {
        if (!Teams.isReal(team) && ti !== teamPick) return;
        Career.gridDrivers(team).forEach((seat, di) => {
          // LEGENDS carries twelve seats for the picker but grids ONE (game.js seatsFor): the picked legend.
          if (team.legends && di !== driverPick) return;
          const d = Career.driverOverride(team.id, di) || seat, isPlayer = ti === teamPick && di === driverPick;
          // makeCars' own keys (carVisual): the player and MY TEAM's hire on the saved build, a career rival on its shelf.
          const c = Object.assign({ team, num: d.num, isPlayer }, carVisual(team, d.num, ti === teamPick && (isPlayer || !!team.custom), G.getTeamParts));
          if (c.isPlayer) field.unshift(c); else if (!solo) field.push(c);
        });
      });
      const visualKey = Teams.LIST[teamPick] ? deps.partsVisualKey(Teams.LIST[teamPick].id) : "";
      // THE SHADOW CASTERS TOO, under warmCarAssets' own gate and key (team, car,
      // true): ~32 ms each, and race entry built ~11 (~0.38 s) behind the card.
      // Each is a step of its own after its car, so a slice still holds one
      // build; a team's second seat shares the ":sh" key and is a cache hit.
      // Every car carries carVisual's stamp, so a caster keys as the race's car
      // does (the player's and a career rival's OWN build included).
      // warmCarAssets keeps its call, all hits after this (and the safety net).
      _mirrorWarmAllowed = mirrorWarmPolicy();
      const casters = shadowCastersWanted();
      const steps = casters ? field.flatMap(c => [c, { caster: c }]) : field;
      // AND THE LAUNCH'S FIELD-LOD SET (perf hunt 4 F3.3, apex26.carWarmSlice): every
      // rival's planted wheels and flap solve (~20-135 ms per recipe, memoised), a step
      // each after the bodies, under warmCarAssets' lodWarm gate — race entry then hits.
      const lodPrep = carWarmSliceOn() && FieldLod.on && drawsField(casters);
      const plan = lodPrep ? steps.concat(field.filter(c => !c.isPlayer).map(c => ({ lod: c }))) : steps;
      let cpuMs = 0, maxCpuMs = 0, yields = 0, sliceAt = performance.now();
      const t0 = sliceAt;
      for (const step of plan) {
        // Cache hits need no per-car timer. Yield only after real work spends
        // the slice; still use the actual caches so eviction/settings stay correct.
        if (performance.now() - sliceAt >= 8) {
          await menuStepYield(); yields++;
          sliceAt = performance.now();
        }
        if (!valid() || (V.gfx.warming && V.gfx.warming())) return;
        const at = performance.now(), c = step.caster || step.lod || step;
        try {
          if (step.lod) { getFieldWheelMeshes(c.team, c); warmFlaps(c); }
          else {
            if (step.caster && c.isPlayer && fpCam()) cockpitShadowMesh(c.team, c, visualKey);
            if (step.caster) teamMesh(c.team, c, true);
            else {
              if (c.isPlayer) {
                playerBodyMesh(c.team, c, visualKey);
                if (fpCam()) cockpitBodyMesh(c.team, c, visualKey);
              } else teamBodyMesh(c.team, c, true, field);
              warmAtlas(c, true);
            }
          }
        } catch (e) { Log.warn("gfx", "selector car asset preparation failed", e); }
        const elapsed = performance.now() - at; cpuMs += elapsed; maxCpuMs = Math.max(maxCpuMs, elapsed);
      }
      if (lodPrep) {
        // Fresh slice: shared-silhouette build + player flap solve must not stack
        // on the last rival's lod step (maxSlice ≤ 2 pin).
        await menuStepYield(); yields++;
        if (!valid() || (V.gfx.warming && V.gfx.warming())) return;
        const atLazy = performance.now();
        try { warmLazyRaceMeshes(field); }
        catch (e) { Log.warn("gfx", "selector lazy race mesh warm failed", e); }
        const elapsed = performance.now() - atLazy; cpuMs += elapsed; maxCpuMs = Math.max(maxCpuMs, elapsed);
      }
      // Resolves to its record only when it ran to its end (the export keeps the last: menuCarAssets).
      const done = { cars: field.length, steps: plan.length, casters, lod: lodPrep, cpuMs: Math.round(cpuMs), maxCpuMs: Math.round(maxCpuMs), yields, wallMs: Math.round(performance.now() - t0), at: Math.round(performance.now()) };
      Log.info("gfx", "selector car assets ready", done);
      return done;
    }
    function decalMeshFor(team, cockpit, usePlayerSetup, setup, stamp) {
      const state = setup?.classBody ? setup : teamDecalState(team, usePlayerSetup, setup, stamp);
      // A loaded GLB is a static body and does not consume procedural part recipes;
      // keep its overlay on stable default/legacy anchors as setup options change.
      const legacyBody = !!carModelBuf && !state.classBody;
      const rl = state.classLivery || livOf(team);
      return cockpit ? getCockpitDecalMesh(legacyBody ? null : state.parts, team.id, rl.bodyStyle) :
        getCarDecalMesh(state.val, state.parts, legacyBody, team.id, rl.finShape, rl.spineHeight, state.classBody || rl.bodyStyle);
    }
    function warmDecalMesh(c) { decalMeshFor(paintTeam(c), false, !!c.isPlayer, c.isPlayer ? null : c.visualSetup, c.isPlayer ? null : c.visStamp); }
    function drawCarDecals(team, modelMat, night, num, cockpit, usePlayerSetup, setup, stamp) {
      const mesh = decalMeshFor(team, cockpit, usePlayerSetup, setup, stamp);
      // PHOTO MODE upgrades rivals to the player-tier PREVIEW, lazily: one new
      // preview atlas per frame, nearest the photo camera first, a bounded set,
      // all freed when the mode closes (decalTextureFor / planPhotoAtlases).
      // Desktop AI atlases upload at half size (liverytex atlasDiv) — ample at
      // racing distance; a close-up is the one place that would show.
      // Hi-res 2048 is the real player car only (schedulePlayerHiRes).
      //
      // NOT folded into usePlayerSetup: that argument selects the player's
      // SETUP for teamDecalState above and means something else entirely.
      const tex = decalTextureFor(setup?.classTeam || team, num, usePlayerSetup);
      if (mesh && tex) { _decalOpts.glow = night ? 0.35 : 0; V.gfx.drawDecal(mesh, modelMat, tex, _decalOpts); }
      // The race frees the parked previews once per frame, after its whole decal
      // queue (flushDecals). The garage draws one car straight through here and
      // never flushes, so every livery browsed parked its ~7 MB preview for good.
      if (!_decalFlushing) reapHiResGrave();
    }
    // Pooled decal opts — drawCarDecals runs once per drawn car per frame; a fresh
    // literal there was ~20 allocations/frame feeding the night-track GC jitter.
    const _decalOpts = { glow: 0 };

    // ── wheel-caches ────────────────────────────────────────────────
    // Player car gets animated wheels: a body-only mesh + four separate wheel meshes
    // the render layer spins (∝ speed) and steers (fronts). Only for the procedural
    // car — a loaded glb model is one piece, so playerBodyMesh returns null and the
    // player falls back to the full static mesh. Wheel meshes are cached per
    // TYRES/BRAKES visual tier below (getPlayerWheelMeshes), not team-keyed.
    // Bounded to the latest N visual keys so parts-expansion doesn't leak GPU meshes.
    const PLAYER_BODY_CACHE_MAX = 3;
    const COCKPIT_BODY_CACHE_MAX = 3;
    const playerBodies = {};
    const playerBodyOrder = [];
    // The planted wheels themselves (both wheel-pair caches, phases, crew, drawPlayerWheels): CarWheels.createRaceWheels.
    const _wheels = CarWheels.createRaceWheels(G, V, { putBoundedMesh, carDetail, carTeam, livOf, teamDecalState, getFarWheels,
      resolveLivery: deps.resolveLivery });
    const { WHEELS, coOpt, ringOpts: _ringOpts, ringRun: _ringRun, beginRings, flushRings, freeWheelPair, getFieldWheelMeshes, freeWheelCaches, drawPlayerWheels, drawPitCrew,
      pitCrewDrawn, steerFrac } = _wheels;
    // ── decal-queue ─────────────────────────────────────────────────
    // Deferred car-decal batch (same pattern as the blob shadows above):
    // interleaving V.gfx.draw(body) with V.gfx.drawDecal per car costs ~2
    // program+state flips per car, ~44/frame with a full field. Record each drawn
    // car's decal params here and flush them in ONE decal-program block right
    // after the loop. Decals are depth-tested but write neither depth nor alpha,
    // so drawing them after the bodies/wheels/rings resolves identically.
    const _decalMats = [];    // pool of Float32Array(16), reused across frames
    const _decalTeams = [];
    const _decalNums = [];
    const _decalCockpit = [];
    const _decalSetup = [];
    const _decalVis = [];
    const _decalStamp = [];
    let _decalCount = 0;
    function queueCarDecals(team, modelMat, num, cockpit, usePlayerSetup, setup, stamp) {
      let m = _decalMats[_decalCount];
      if (!m) { m = new Float32Array(16); _decalMats[_decalCount] = m; }
      m.set(modelMat);
      _decalTeams[_decalCount] = team;
      _decalNums[_decalCount] = num;
      _decalCockpit[_decalCount] = !!cockpit;
      _decalSetup[_decalCount] = !!usePlayerSetup;
      _decalVis[_decalCount] = setup || null;
      _decalStamp[_decalCount] = stamp || null;
      _decalCount++;
    }
    // ── cockpit-wheels-model ────────────────────────────────────────
    // The cockpit body: the REAL car (livery, nose, mirrors, number board) minus
    // the driver helmet the camera sits inside. Cached per team like playerBodies.
    const cockpitBodies = {};
    const cockpitOccluders = new WeakMap();
    const cockpitBodyOrder = [];
    // The last key's inputs, so the per-frame call (default camera) builds no
    // string and no closure on a hit — the hoisted factory reads _cb*.
    let _cbFinish = -1;
    let _cbTeam = null, _cbId = null, _cbVk = null, _cbHalo = null, _cbPillar = null, _cbBody = null, _cbBs = null, _cbNum = null, _cbLid, _cbKey = "", _cbShKey = "", _cbParts = null;
    function buildPendingCockpitBody() {
      const team = _cbTeam, source = deps.resolveLivery(team);
      const view = typeof CockpitFinishes !== "undefined" ? CockpitFinishes.view(source) : null, liv = view ? view.livery : source;
      const data = Car3D.build(liv.c1, liv.c2,
        { livery: liv, cockpitHalo: view && view.halo, teamId: team.id, noWheels: true, noDriver: true, cockpit: true, sourceOcclusion: true, cockpitBody: CockpitOpts.body(), halo: _cbHalo, pillar: _cbPillar, num: _cbNum,
          parts: _cbParts, detail: carDetail().player, hero: carDetail().hero });
      const mesh = V.gfx.createMesh(data);
      if (mesh && data._cockpitOccluder) cockpitOccluders.set(mesh, data._cockpitOccluder);
      return mesh;
    }
    // The first-person SHADOW caster: the WHOLE exterior car (wheels, engine
    // cover/airbox, fin, rear wing) as a depth silhouette minus only what made
    // #840's blobs — no driver (helmet crown ~0.83 m), and the player's OWN halo
    // in place of the factory hoop and its head-surround attachments (Car3D
    // ownHalo). Casting the cockpit build itself (no wheels, no rear assembly)
    // left a hollow, wheelless half-car on the road.
    function buildPendingCockpitShadow() {
      const team = _cbTeam, liv = deps.resolveLivery(team);
      const geom = Car3D.build(liv.c1, liv.c2,
        { livery: liv, teamId: team.id, silhouette: true, caster: true, noDriver: true, ownHalo: true, halo: _cbHalo, pillar: _cbPillar, num: _cbNum,
          parts: _cbParts });
      geom._casterOnly = true;   // a caster, unlike the lit shared rival body
      return V.gfx.createMesh(geom);
    }
    function cockpitKey(team, car, visualKey) {
      // Player-only (drawCockpitRig runs on c.isPlayer), so the cached playerVisualKey
      // is always this team's key — no per-frame partsVisualKey() rebuild.
      const num = carDecalNum(team, car), haloSz = CockpitOpts.haloSize(), pillar = CockpitOpts.pillar ? CockpitOpts.pillar() : "centre";   // 0 off, 1 slim, 2 standard, 3 thick, 4 faired
      // BODY: the cockpit style plus the livery's chassis (Car3D.bodyStyleKey), two inputs
      // compared apart, so a hit concatenates nothing (#5057; the key string is built on a miss).
      // Keyed on the RESOLVED body: "team" and unknown ids are the team's own
      // geometry and share its key instead of each costing a rebuild (#3111 F17).
      const rawBs = deps.resolveLivery(team).bodyStyle;
      const bk = Car3D.bodyStyleKey ? Car3D.bodyStyleKey(team.id, rawBs) : rawBs, bs = bk && bk !== team.id ? bk : "";
      const body = CockpitOpts.body();
      const finish = typeof CockpitFinishes !== "undefined" ? CockpitFinishes.stamp() : 0;
      const lid = legendLid(team);   // same-era legends share num 1 and parts: the lid keeps their paint apart
      if (team.id !== _cbId || visualKey !== _cbVk || haloSz !== _cbHalo || pillar !== _cbPillar || body !== _cbBody || bs !== _cbBs || num !== _cbNum || finish !== _cbFinish || lid !== _cbLid) {
        _cbKey = team.id + ":" + visualKey + ":H" + haloSz + ":B" + body + (pillar === "centre" ? "" : ":P" + pillar) + (bs ? ":S" + bs : "") + ":" + lidKey(team, num) + carDetail().key;   // halo size keys the cache: a change rebuilds, no reload
        _cbKey += ":F" + finish; _cbFinish = finish;
        _cbShKey = _cbKey + ":FP";   // the first-person caster: same cache (and wipes), its own key
        _cbId = team.id; _cbVk = visualKey; _cbHalo = haloSz; _cbPillar = pillar; _cbBody = body; _cbBs = bs; _cbNum = num; _cbLid = lid;
      }
      _cbTeam = team;
      _cbParts = playerPartsFor(team, visualKey);
    }
    function cockpitBodyMesh(team, car, visualKey = playerVisualKey) {
      cockpitKey(team, car, visualKey);
      return putBoundedMesh(cockpitBodies, cockpitBodyOrder, _cbKey, buildPendingCockpitBody, COCKPIT_BODY_CACHE_MAX);
    }
    function cockpitShadowMesh(team, car, visualKey = playerVisualKey) {
      cockpitKey(team, car, visualKey);
      return putBoundedMesh(cockpitBodies, cockpitBodyOrder, _cbShKey, buildPendingCockpitShadow, COCKPIT_BODY_CACHE_MAX);
    }
    // THE PLAYER'S SHADOW CASTER IN A FIRST-PERSON VIEW (ShadowPass.resolvePlayer,
    // deps.cockpitCaster): in cockpit and helmet, cockpitShadowMesh at the
    // matrix the car loop's cockpit branch draws the body with — the same mode
    // test, and GameCams.cockpitViewmodelAxes over the same inputs (the player's
    // road sample and interpolated yawVis, the final eye, the mode's seat),
    // written into `out`, so the body's self-shadow lines up with the body the
    // player sees. null in every other view: the exterior silhouette casts.
    // Pinned against game.js's branch: tests/unit/car-presentation-canary.test.mjs.
    const _ckR = [0, 0, 0], _ckU = [0, 1, 0], _ckF = [0, 0, 0], _ckP = [0, 0, 0];
    function cockpitCaster(c, smp, yv, out, bankRoll) {
      if (!GameCams.rigMode(G.dbgCam, G.state, CamModes.CAM_MODES[V.camMode].id)) return null;
      GameCams.cockpitViewmodelAxes(smp.r, smp.t, yv, V.camEye, _ckR, _ckU, _ckF, _ckP, GameCams.seatFwd(), GameCams.seatUp(), bankRoll);
      out[0] = _ckR[0]; out[1] = _ckR[1]; out[2] = _ckR[2]; out[3] = 0;
      out[4] = _ckU[0]; out[5] = _ckU[1]; out[6] = _ckU[2]; out[7] = 0;
      out[8] = _ckF[0]; out[9] = _ckF[1]; out[10] = _ckF[2]; out[11] = 0;
      out[12] = _ckP[0]; out[13] = _ckP[1]; out[14] = _ckP[2]; out[15] = 1;
      return deps.raceModel?.()?.shadow(V.gfx) || cockpitShadowMesh(c.team, c);
    }
    // Hub transform (translate + upscale) + scratch matrices for the steering roll
    // and per-element LCD offsets. The rig z is NOT cosmetic: the eye sits at
    // car-local z -0.20, so keep the hub where it is.
    const _rigT = new Float32Array([0.80,0,0,0, 0,0.80,0,0, 0,0,0.80,0, 0,0.63,0.26,1]);
    const _rigR = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
    const _rigA = new Float32Array(16), _rigB = new Float32Array(16);
    const _digT = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
    const _digM = new Float32Array(16);
    // Sky-tint fallback is a MATTE card of the current TOD env — not a shiny
    // dielectric. roughness 0.08 / specular 0.7 made it pick up lamp speculars
    // and a stale day env cube so Monaco night glass read luma 0.39–0.58 against
    // a 0.05 road (Lighting 2026-10-14). Matte + night mesh colours keep it
    // within ~1.5× of the scene.
    const _mirrorFbOpts = { doubleSided: true, roughness: 0.92, specular: 0.06, emissive: 0.55, clearcoat: 0 };
    // THE HOUSINGS' GLASS: the HUD mirror's own rear view, LIVE, while that pass
    // is drawing — gfx.drawMirrorGlass maps the target the pass rendered before
    // this frame's begin() onto the lens (car-mesh.js getMirrorGlass), no second
    // render. Anything else — the pass not drawing (MIRROR AUTO on a software GPU,
    // OFF, collapsed), or the backend refusing (no image yet, a dead target, the
    // PiP) — gets the sky-tint fallback. Exactly one of the two, every frame.
    const _glassBase = new Float32Array(16);
    let _glassQuads = null, _glassLive = 0, _glassFb = 0;
    function drawMirrorLens(c, base, nite, panel) {
      const cm = teamDecalState(c.team, true).parts, vis = cm && cm._visual && cm._visual.cockpit;
      const quads = panel || Car3D.cockpitMirrorGlass(vis && vis.mirror), gfx = V.gfx;
      const mp = typeof MirrorPass !== "undefined" ? MirrorPass.instance() : null;
      _glassQuads = quads; _glassBase.set(base);
      const mesh = mp && mp.drawing() && typeof gfx.drawMirrorGlass === "function" ? getMirrorGlass(quads) : null;
      if (mesh && gfx.drawMirrorGlass(mesh, base, null)) { _glassLive++; return true; }
      // Night mesh already holds the current night env colours; emissive near 1
      // just shows them (the old 0.08 × day-sky bands still read as a bright
      // card once lamp specular hit the glossy material). Day keeps the legacy
      // 0.55 lift on the brighter sky bands.
      _mirrorFbOpts.emissive = nite ? 0.85 : 0.55;
      _mirrorFbOpts.roughness = 0.92;
      _mirrorFbOpts.specular = 0.06;
      gfx.draw(getMirrorFallback(quads, !!nite), base, _mirrorFbOpts);
      _glassFb++;
      return false;
    }
    // __apex.mirror().glass (mirror-pass.js state): the live / fallback draw
    // counts and, projected on demand through the main camera, the two glasses
    // as last drawn — per glass its [a, b, c, d] corners (inboard-low,
    // outboard-low, outboard-high, inboard-high) as canvas fractions, top-left
    // origin. hud-mirror.spec.js samples the presented frame there.
    function glassState() {
      const vp = G.frame && G.frame.viewProj, b = _glassBase;
      const screen = _glassQuads && vp ? _glassQuads.map((q) => q.map((p) => {
        const w = [0, 1, 2].map((i) => b[i] * p[0] + b[4 + i] * p[1] + b[8 + i] * p[2] + b[12 + i]);
        const cl = [0, 1, 3].map((i) => vp[i] * w[0] + vp[4 + i] * w[1] + vp[8 + i] * w[2] + vp[12 + i]);
        return cl[2] > 1e-6 ? [(cl[0] / cl[2] + 1) / 2, (1 - cl[1] / cl[2]) / 2] : null;
      })) : null;
      return { live: _glassLive, fallback: _glassFb, screen };
    }
    const _rmq = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    function motionReduced() {
      return typeof TitleFx !== "undefined" && typeof TitleFx.mode === "function" ? TitleFx.mode() === "reduce" : !!(_rmq && _rmq.matches)
        || (typeof document !== "undefined" && !!document.documentElement && document.documentElement.dataset.motion === "reduce");
    }
    // Windscreen / aeroscreen glass: a faint tint that still shows the road.
    const _glassOpts = { alpha: 0.16, roughness: 0.05, specular: 0.9, doubleSided: true, noAlphaWrite: true };
    // DEPLOY-ONLY DRAWS ARE PINNED (#3677): TLX prunes idle pool wrappers (PRUNE_IDLE_MS), and the ERS bar pulse,
    // active OT lamp, ERS strip and lift flame draw only while deploying or lifting; unpinned, a BOOST press rebuilt
    // the pipeline mid-race. gfx.pinMesh is feature-detected; GLX/WGX keep no such pool.
    const _pinned = new WeakSet();
    const pin = (m) => { if (m && !_pinned.has(m)) { _pinned.add(m); if (typeof V.gfx.pinMesh === "function") V.gfx.pinMesh(m); } return m; };
    const _rigFx = { doubleSided: true, emissive: 1.0, roughness: 0.9, specular: 0, noAlphaWrite: true }, _rigFxA = { doubleSided: true, emissive: 1.0, roughness: 0.9, specular: 0, noAlphaWrite: true, alpha: 1 };
    // #5387: each warm-built mesh once at a zero matrix (TLX mints at first draw).
    let _primeArmed = 0;   // 0 off, 1 armed, 2 primed (held)
    const _primeZ = new Float32Array(16);
    // The rear-light RUN's prime (#14441): TLX picks the run by the matrix's determinant sign, and a zero matrix picks
    // the one no car uses. A nanometre mirrored basis picks the cars' run and still covers no pixel.
    const _primeMirror = new Float32Array([-1e-9, 0, 0, 0, 0, 1e-9, 0, 0, 0, 0, 1e-9, 0, 0, 0, 0, 1]);
    // = game.js `const _wheelOpts` (cockpit-wheels pins it). Cockpit wheels share it:
    // both writes set emissive, then draw, before the other runs.
    const _primeWheelOpts = { roughness: 0.55, metalness: 0.30, specular: 0.45, emissive: 0, doubleSided: true };
    function primeRace(paint, night) {
      if (!_primeArmed || carModelBuf || !G.cars || !G.cars.length) return 0;
      const gfx = V.gfx, held = !!(gfx.warming?.() || gfx.warmQueued?.());
      // Prime each warm-held present, stop at the first free one (no warm: prime it).
      if (!held && _primeArmed === 2) { _primeArmed = 0; return 0; }
      _primeArmed = held ? 2 : 0;
      const Z = _primeZ; let n = 0;
      gfx.primeChunkMerge?.();
      if (typeof Particles !== "undefined" && Particles.armPrime) Particles.armPrime();
      const d = (mesh, opts, m = Z) => { if (mesh) { gfx.draw(mesh, m, opts); n++; } };
      // gear x1, speed x3 places
      for (let k = 0; k <= 9; k++) { d(getGearDigit(k), _rigFx); for (let j = 0; j < 3; j++) d(getSpeedDigit(k), _rigFx); }
      const ws = CockpitOpts.wheel();
      if (CockpitOpts.wheelHasScreen(ws)) for (let lit = 0; lit <= 9; lit++) d(getLedStrip(lit, ws), _rigFx);
      // These and the flame at the cars' mirrored basis (#16427): at Z they primed pipelines no car uses, and the first BOOST drew its own.
      const late = (mesh, opts) => d(mesh, opts, _primeMirror);
      late(getErsBar(), _rigFx); _rigFxA.alpha = 0.75; late(getErsBar(), _rigFxA);
      late(getOtLamp(false), _rigFx); _rigFxA.alpha = 0.7; late(getOtLamp(true), _rigFxA);
      for (const a of [0.6, 1]) { _ersLightOpts.alpha = a; late(pin(CarMesh.getErsLight()), _ersLightOpts); }
      if (CarMesh.primeWheelExtras) { CarMesh.primeWheelExtras(Z); n += 9; }
      if (ws === "retro" && CarMesh.primeRetroDigits) { CarMesh.primeRetroDigits(Z); n += 40; }
      if (paint) {
        const co = coOpt(paint), cars = G.cars, run = !!gfx.coalesce;
        if (run) { CarMesh.queueRearLights(_primeMirror, 1); n++; }   // flushed after this frame's car loop
        let lampRun = false;
        // #6485: one silhouette per team, drawn once per car inside the shadow bubble. The bunched
        // start only binds the cars ahead of the camera, so a rear team's caster — or the second
        // car of a team — mints a bind group when the field strings out. Build every caster here;
        // primeCast draws each one on every car-map slot (and no-ops once that has happened).
        if (gfx.primeCast && shadowCastersWanted() === true) gfx.primeCast(cars.map(c => c && teamMesh(c.team, c, true)));
        _primeWheelOpts.emissive = night ? 0.12 : 0;
        const wo = coOpt(_primeWheelOpts);
        // #6485: shared stripe (4/car, per colour) + far wheels (2F 2R/rival), at most-in-view counts; any car may fit an AI compound.
        const rings = new Map(), AI = typeof TyreModel !== "undefined" && TyreModel.AI_CLASS;
        const ring = (col, n) => { const k = String(col), r = rings.get(k); if (!r) rings.set(k, { col, n }); else r.n = Math.min(cars.length, r.n + n); };
        if (AI) for (const k in AI) if (AI[k].colour) ring(AI[k].colour, cars.length);
        for (const c of cars) if (c?.tyre?.colour) ring(c.tyre.colour, 1);
        // Any set the player's stop can fit (#14482).
        if (G.pits && G.player && G.tyres?.on()) for (const r of G.pits.choices(G.player)) ring(r.colour, 1);
        // Coalesced: ONE instance builds the run the wheels use; the full count would fill it (TLX CO_CAP 128) under this frame's own wheels (#14543).
        for (const r of rings.values()) for (let k = run ? 1 : r.n * 4; k--;) d(getCompoundRing(r.col), wo, run ? _primeMirror : Z);
        // The crew draws through the car's mirrored basis (three keys a pipeline on the sign), and a first stop can come after the idle prune: pinned.
        for (const m of new Set(cars.map(crewOf))) d(pin(m), _primeWheelOpts, _primeMirror);
        const fw = FieldLod.on ? getFarWheels() : null, primedWm = run ? new Set() : null, pm = run ? _primeMirror : Z;
        for (let i = 0; i < cars.length; i++) {
          const c = cars[i];
          if (!c) continue;
          const pt = paintTeam(c);   // as the race loop draws it (#5037)
          if (gfx.drawShadow) { gfx.drawShadow(Z, 2.4, 5.8); n++; }
          if (gfx.drawMark) { gfx.drawMark(Z, 1, 1); n++; }
          const su = c.isPlayer ? null : c.visualSetup, st = c.isPlayer ? null : c.visStamp;
          queueCarDecals(pt, Z, carDecalNum(c.team, c), false, !!c.isPlayer, su, st); n++;
          // Brake ring per wheel (both blend keys) + after-fire flame: else minted at the first hard stop (#6438).
          if (!run) {
            _ringOpts.emissive = 0; _ringOpts.alpha = 0.5;
            for (let k = 0; k < 4; k++) d(getSpinDisc(), _ringOpts);
            _ringOpts.emissive = 1;
            for (const a of [0.5, 1]) { _ringOpts.alpha = a; for (let k = 0; k < 4; k++) d(getBrakeRing(), _ringOpts); }
          }
          _flameOpts.alpha = 0.5; late(pin(CarMesh.getExhaustFlame(c.fuelVisual && c.fuelVisual.fxFlame)), _flameOpts);
          // Rear-light set and mirror lamps, once per car as game.js draws them (#6665: geometry #494-#496, built and
          // first drawn mid-race the moment more cars lit up than ever before).
          CarMesh.drawRearLights(Z, 1); n++;
          const mSt = teamDecalState(pt, c.isPlayer, su, st), cm = mSt.parts?._visual?.cockpit;
          if (Car3D.mirrorLightAnchors) {
            const an = Car3D.mirrorLightAnchors(Car3D.bodyStyleKey(c.team.id, livOf(pt).bodyStyle), cm && cm.mirror);
            if (run && !lampRun) { lampRun = true; CarMesh.queueMirrorLights(_primeMirror, an); }   // the cars' lamp run, once (#15679)
            CarMesh.drawMirrorLights(Z, an); n++;
          }
          if (c.isPlayer) continue;
          if (_sharedRivalBody) d(sharedRivalBodyMesh(false, c), co);
          if (_farRivalBody) d(sharedRivalBodyMesh(true, c), co);
          const body = teamBodyMesh(c.team, c), bo = bodyOpt(body, paint);
          d(body, bo, bo === paint ? Z : pm);
          const aSt = teamDecalState(pt, false, c.visualSetup, c.visStamp);
          for (const b of [0, 1, 0.5]) { deps.drawAeroFlaps(pt, aSt.val, b, Z, paint, aSt.aero, null, b !== 0.5); n++; }
          const wm = getFieldWheelMeshes(c.team, c);
          if (wm && (!run || !primedWm.has(wm))) {
            if (run) primedWm.add(wm);
            for (let k = run ? 1 : 2; k--;) { d(wm.F, wo, pm); d(wm.R, wo, pm); d(wm.FFixed, wo, pm); d(wm.RFixed, wo, pm); }
          }
          if (fw && !run) for (let k = 2; k--;) { d(fw.F, wo); d(fw.R, wo); }
        }
        if (run && fw) { d(fw.F, wo, pm); d(fw.R, wo, pm); }
        if (run) { _ringRun.emissive = 1; _ringRun.alpha = 0.5; d(getSpinDisc(), _ringRun, pm); d(getBrakeRing(), _ringRun, pm); }
      }
      return n;
    }
    // The rig's programs before the first onboard frame needs them (TLX gfx.warmDraws captures the draws
    // and compiles them; GLX/WGX have no warmDraws). Cockpit and helmet share the rig.
    // Outside a frame: the decal it queues is dropped by the next beginDecals(), and dt 0 moves nothing.
    // mirrorKey: the world, when the menu already warmed it (the race-entry warm was skipped) — TLX then
    // compiles the race scene into the mirror target as well, once per world.
    const _rigWarmBase = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    function warmCockpitRig(c, paint, mirrorKey) {
      if (!c || carModelBuf || typeof V.gfx.warmDraws !== "function") return Promise.resolve(false);
      return V.gfx.warmDraws(() => drawCockpitRig(c, _rigWarmBase, 0, paint),
        { mirror: mirrorKey || null });
    }
    // THE WHEEL TELEMETRY, BEFORE ANY CAR (A·W56, #3673). Its material (_rigFx: double-sided, no alpha write) is the
    // same for every car, and no menu draw uses it, so race entry built its pipeline: one createRenderPipelineAsync of
    // 4.3 s in a 7.8 s rigWarm on SwiftShader WebGPU, every other pair a cache hit (rigWarm 5.7 s cold on an iPhone
    // 14 Pro, ledger row 29). The menu warm (game.js warmPrograms) compiles it; warmCockpitRig then skips these pairs.
    function warmCockpitTelemetry() {
      if (carModelBuf || typeof V.gfx.warmDraws !== "function") return Promise.resolve(false);
      return V.gfx.warmDraws(() => {
        const ws = CockpitOpts.wheel();
        V.gfx.draw(getGearDigit(1), _rigWarmBase, _rigFx);
        V.gfx.draw(getSpeedDigit(0), _rigWarmBase, _rigFx);
        if (CockpitOpts.wheelHasScreen(ws)) V.gfx.draw(getLedStrip(0, ws), _rigWarmBase, _rigFx);
      });
    }
    // XR HUD: wheel plate only when this frame rolled a wheel (_rigWhl); model path, NONE: null.
    let _rigWhl = false;
    function drawCockpitRigHud(c, base, dt, paint) {
      _rigWhl = false;
      const out = drawCockpitRig(c, base, dt, paint);
      if (typeof XrHud !== "undefined" && typeof XrBoot !== "undefined" && XrBoot.comfort())
        XrHud.drawCockpit(V.gfx, c, base, _rigWhl ? _rigB : null, dt, G);
      return out;
    }
    function drawCockpitRig(c, base, dt, paint) {
      const model = c.isPlayer && deps.raceModel?.();
      // Match game.js sessionDarkFor / skyNight: an explicit night, or a night
      // circuit on the default TOD. (Was the same check; kept next to the glass
      // so a wrong flag cannot leave the day sky-tint mesh on at night.)
      const nite = G.raceTimeOfDay === "night" || (G.raceTimeOfDay === "default" && G.track.def.night);
      _cockpitOpts.emissive = nite ? 0.20 : 0.14;
      const opt = _cockpitOpts;
      if (model) return model.occupy(V.gfx, c, base, dt, paint, opt, deps.resolveLivery(c.team), getCockpitCabin, (fit, mirror) => drawMirrorLens(c, fit, nite, mirror));
      // The actual car around you: body (minus helmet) with the real paint, plus
      // the steering/spinning FRONT wheels (the rears sit right beside the camera
      // in the wide FOV and blob the bottom corners — skipped). Nudged 0.30 m
      // forward of their real physics position so they read further out ahead of
      // the driver instead of hugging the cockpit edge (cosmetic-only offset —
      // the actual wheel/contact-patch physics is untouched).
      const wheelStyle = CockpitOpts.wheel(), lay = CockpitOpts.layout(wheelStyle);
      const body = cockpitBodyMesh(c.team, c);
      if (typeof VisorOptics !== "undefined" && VisorOptics.setCockpitOccluder) VisorOptics.setCockpitOccluder(cockpitOccluders.get(body) || null, base);
      V.gfx.draw(body, base, paint);
      // The housings' glass: the live rear view, else the sky-tint fallback.
      if (!carModelBuf) drawMirrorLens(c, base, nite);
      // INTERIOR: carbon or team trim; CLASSIC adds gauges and an aeroscreen.
      // Car-local like the body (base), never rolled with the wheel.
      const cab = CockpitOpts.interior();
      V.gfx.draw(getCockpitCabin(cab, deps.resolveLivery(c.team)), base, opt);
      if (cab === "classic") {
        CarMesh.drawClassicTelemetry(base,c,G.dashKph(c.speed || 0),opt);
        V.gfx.draw(getCockpitGlass(cab), base, _glassOpts);
      }
      // The wheel mount follows the seat: hub and scale from the layout.
      _rigT[0] = _rigT[5] = _rigT[10] = lay.wheelS; _rigT[13] = lay.wheelY; _rigT[14] = lay.wheelZ;
      // The cockpit body includes the FRONT wing, whose top elements are active
      // aero and therefore not baked into it — draw them, or the driver looks out
      // over a wing that is missing its flaps. The rear assembly is not part of
      // this build at all, hence "front" only.
      if (!carModelBuf) {
        const aSt = teamDecalState(c.team, c.isPlayer);
        const liv = typeof CockpitFinishes !== "undefined" ? CockpitFinishes.view(deps.resolveLivery(c.team)).livery : undefined;
        deps.drawAeroFlaps(c.team, aSt.val, c.aeroX || 0, base, paint, aSt.aero, "front", false, liv);
      }
      // Forward decal: the driver number on the nose plate ahead of the driver (the
      // nose is identical to the chase build, so this lands exactly on the plate).
      // Queued with the field's decals and flushed after the car loop. The player
      // cockpit is the one queued decal that renders the PLAYER's setup parts.
      queueCarDecals(c.team, base, carDecalNum(c.team, c), true, true);
      _primeWheelOpts.emissive = nite ? 0.12 : 0;
      drawPlayerWheels(c, base, dt, _primeWheelOpts, true, 0.30, 1.4);
      // VISOR: the phone in the hand is the wheel — the bodywork stays, the
      // steering wheel and the dash on it do not. What a car with its wheel
      // unclipped shows instead: the column, its quick-release boss and the
      // front bulkhead, fixed where the wheel mounts (no steering roll). The
      // NONE cockpit interior is the same thing by choice.
      if (wheelStyle === "none") {
        M4.mulTo(_rigA, base, _rigT);
        V.gfx.draw(getCockpitDash(), _rigA, opt);
        return;
      }
      // Roll the wheel about the (car-local) column axis by the smoothed steering —
      // works identically for tilt / buttons / touch (steerVis is the resolved,
      // damped steering whatever the input mode). A second, light damping stage
      // (λ12) gives the wheel visual WEIGHT (it settles rather than flicking);
      // the lock is progressive to ~±86° (CarMesh.cockpitWheelRoll). steerFrac: an AI or a
      // WATCH & DRIVE puppet has no input to show, so its wheel follows the arc it drives (#12751).
      c._whlVis = deps.damp(c._whlVis == null ? 0 : c._whlVis, steerFrac(c), CarMesh.WHEEL_ROLL_LAMBDA, dt);
      const a = CarMesh.cockpitWheelRoll(c._whlVis);
      const ca = Math.cos(a), sa = Math.sin(a);
      _rigR[0] = ca; _rigR[1] = sa; _rigR[4] = -sa; _rigR[5] = ca;
      M4.mulTo(_rigA, base, _rigT);
      M4.mulTo(_rigB, _rigA, _rigR);
      _rigWhl = true;
      // ONE formatter with #hud-speed-n (HudReadouts.spdDigits): dash km/h → units → 0..999. Digits by arithmetic (#5057).
      const dash = G.dashKph(c.speed || 0);
      const kmh = (typeof HudReadouts !== "undefined" && HudReadouts.spdDigits)
        ? HudReadouts.spdDigits(dash)
        : Math.max(0, Math.min(999, typeof AppearanceOpts !== "undefined" ? AppearanceOpts.speed(dash) : Math.round(dash)));
      const kv = Math.max(0, Math.min(999, Math.round(kmh) || 0));
      // F2 / F3 (#12955): the car-studio class wheel with the rig's gloves; the F1 wheel stands in until it loads.
      const cls = typeof CockpitRig !== "undefined" && CockpitOpts.wheelClass && CockpitOpts.wheelClass(wheelStyle) ? CockpitRig.classWheel(wheelStyle, CockpitOpts.wheelProfile()) : null;
      if (cls) {
        V.gfx.draw(CockpitRig.getCockpitHands(), _rigB, opt);
        CockpitRig.drawClassWheel(cls, _rigB, opt, _rigFx, c, kv, typeof AppearanceOpts !== "undefined" && AppearanceOpts.units() === "mph");
        return;
      }
      if (typeof CockpitFinishes !== "undefined") CarMesh.wheelFinish(CockpitFinishes.get("wheel"));
      V.gfx.draw(getCockpitWheel(deps.resolveLivery(c.team), wheelStyle), _rigB, CarMesh.cockpitWheelOpts(opt));   // style + livery keyed: team grips/marker/gloves; finish opts (B·H33)
      // No forearm sleeves (CarMesh.drawForearms): the tubes from the cuffs to
      // the bottom of the frame read as pipes on the wheel (user, 2026-10-04).
      // A wheel with no screen (CLASSIC) has nowhere to show the readouts: the
      // HUD shows gear and speed instead (js/camera/mode-switch.js).
      if (wheelStyle === "retro") {
        CarMesh.drawRetroTelemetry(_rigB,c,G.dashKph(c.speed || 0),G.raceT);
        return;
      }
      if (!CockpitOpts.wheelHasScreen(wheelStyle)) return;
      // Live telemetry ON the wheel (all ride the wheel matrix, like the real LCD):
      // gear (auto or manual — c.gear is maintained by both paths), RPM shift
      // lights, speed, pedal bars, ERS energy.
      const fx = _rigFx;
      V.gfx.draw(getGearDigit(M4.clamp(c.gear || 1, 0, 9)), _rigB, fx);
      const rpmF = M4.clamp(((c.rpm || PhysicsConsts.IDLE_RPM) - PhysicsConsts.IDLE_RPM) / (PhysicsConsts.MAX_RPM - PhysicsConsts.IDLE_RPM), 0, 1);
      // At the limiter the strip stays LIT: full ramp <-> all-blue SHIFT NOW at
      // ~7 Hz (it went 9 <-> 0 — dark half the frames), steady blue under reduced motion.
      V.gfx.draw(getLedStrip(rpmF > 0.965 ? (motionReduced() || G.raceT * 14 % 1 < 0.5 ? 9 : 8) : Math.round(rpmF * 8), wheelStyle), _rigB, fx);
      drawWheelExtras(_rigB, c, G.raceT);   // ACTIVE AERO lamp + flap-travel bar (car-mesh.js)
      // Clamped to 0..999 above: a negative c.speed would give getSpeedDigit a "-" (NaN -> crash every frame).
      const nd = kv >= 100 ? 3 : kv >= 10 ? 2 : 1;
      for (let i = 0, div = nd === 3 ? 100 : nd === 2 ? 10 : 1; i < nd; i++, div /= 10) {
        _digT[12] = -0.034 + (i - (nd - 1) / 2) * 0.0135; _digT[13] = 0.022; _digT[14] = -0.0335;
        M4.mulTo(_digM, _rigB, _digT);
        V.gfx.draw(getSpeedDigit(Math.floor(kv / div) % 10), _digM, fx);
      }
      // ERS charge fill in the slot under the LCD; pulses while deploying.
      const en = M4.clamp(c.energy || 0, 0, 1);
      if (en > 0.01) {
        _digT[12] = 0.048; _digT[13] = 0.001; _digT[14] = -0.0315;
        M4.mulTo(_digM, _rigB, _digT);
        _digM[4] *= en; _digM[5] *= en; _digM[6] *= en;
        V.gfx.draw(pin(getErsBar()), _digM, (c.deploying && !(c.otT > 0)) ? (_rigFxA.alpha = 0.75 + 0.25 * Math.sin(G.raceT * 22), _rigFxA) : fx);
      }
      // OVERTAKE lamp on the wheel: white when armed, pulsing purple while active
      // (the floating HUD OVERTAKE text is hidden in cockpit view).
      if (c.otT > 0) {
        V.gfx.draw(pin(getOtLamp(true)), _rigB, (_rigFxA.alpha = 0.7 + 0.3 * Math.sin(G.raceT * 18), _rigFxA));
      } else if (c.otArmed) {
        V.gfx.draw(getOtLamp(false), _rigB, fx);
      }
      _digT[12] = _digT[13] = _digT[14] = 0;
    }

    // Key memoised like cockpitKey, one hoisted builder: a hit concatenates nothing and makes no closure (#11367).
    let _bbKey = "", _bbId = null, _bbVk = null, _bbNum = null, _bbLid = null, _bbTeam = null;
    function buildPendingPlayerBody() {
      const team = _bbTeam, liv = deps.resolveLivery(team), det = carDetail();
      return V.gfx.createMesh(Car3D.build(liv.c1, liv.c2,
        { livery: liv, teamId: team.id, noWheels: true, num: _bbNum, helmetKey: _bbLid,
          parts: playerPartsFor(team, _bbVk), detail: det.player, hero: det.hero }));
    }
    function playerBodyMesh(team, car, visualKey = playerVisualKey) {
      if (carModelBuf) return null;   // glb model: single piece, no wheel split
      // Player-only draw path, so the cached playerVisualKey is always this team's
      // key — no per-frame partsVisualKey() rebuild. The number joins it: a player
      // in the second seat wears the second driver's helmet.
      // LEGENDS: ten legends share num 1, so the picked legend's code joins the key
      // and names the lid (Car3D opts.helmetKey); no other team moves (lid undefined).
      const ld = team.id === "legends" && team.drivers ? team.drivers[G.driverIdx | 0] : null, lid = ld && ld.code || undefined;
      const num = carDecalNum(team, car);
      if (team.id !== _bbId || visualKey !== _bbVk || num !== _bbNum || lid !== _bbLid) {
        _bbKey = team.id + ":" + visualKey + ":" + num + (lid ? ":" + lid : "") + carDetail().key;
        _bbId = team.id; _bbVk = visualKey; _bbNum = num; _bbLid = lid;
      }
      _bbTeam = team;
      return putBoundedMesh(playerBodies, playerBodyOrder, _bbKey, buildPendingPlayerBody, PLAYER_BODY_CACHE_MAX);
    }

    // ── mirror-car ──────────────────────────────────────────────────
    // A car in the HUD MIRROR or the broadcast PiP (js/render/shared/mirror-pass.js),
    // from the main pass's OWN caches: the body-only mesh (teamBodyMesh; the
    // player's playerBodyMesh, which only the PiP draws) and the planted wheel
    // pair, so every mesh is one the race warm already built. It drew
    // teamMesh(team, car) — the WHOLE car, wheels and full helmet, a cache
    // nothing else fills: 140-250 ms of Car3D.build per rival (Node VM), up to
    // 6 inside mirrorPrepare behind the loading card, then a frame spike each
    // time a new rival joined the 6 nearest behind the player (the default
    // cockpit cam, mirror AUTO) or the PiP cut to a new car.
    // `mat` is the second camera's grounded pose (no cosmetic suspension), the
    // basis the whole car sat on, so body and wheels share it. The wheels are
    // BARE (drawPlayerWheels): the mirror is ~120 px tall. A GLB is one piece.
    // The main pass's _wheelOpts (game.js) values: TLX keys materials by value.
    const _mirWheelOpts = { roughness: 0.55, metalness: 0.30, specular: 0.45, emissive: 0, doubleSided: true };
    const _mirrorLiftedBody = new Float32Array(16);
    let _mirrorBodyLow = null, _mirrorViewRead = false, _mirrorViewContext = null, _mirrorContext = null;
    // The frame's first call: the mirror view is re-read once per frame, then the wheels advance.
    function advanceWheelPhases(dt) {
      if (_mirrorBodies) { _mirrorViewRead = false; _mirrorViewContext = null; }
      _wheels.advanceWheelPhases(dt);
    }
    function mirrorBodyContext() {
      const mp = mirrorPass();
      if (!mp || !mp.drawing || !mp.drawing() || !mp.state) return null;
      if (_mirrorViewRead) return _mirrorViewContext;
      _mirrorViewRead = true;
      if (document.body.classList.contains("bc-on")) return null;
      // G.frame is the live record MirrorPass borrows and restores around its
      // pass. Missing metadata is a detailed fallback, never a main-camera guess.
      const frame = G.frame;
      if (!frame || !frame.view || !frame.proj || !frame.viewProj ||
          frame.view.length !== 16 || frame.proj.length !== 16 || frame.viewProj.length !== 16 ||
          typeof frame.mirrorLite !== "boolean") return null;
      const state = mp.state();   // once per experimental render, never per car
      if (!state.shown || !state.rect || (state.pip && state.pip.shown)) return null;
      const canvas = document.getElementById("game");
      if (!canvas || !canvas.getBoundingClientRect) return null;
      // Match rectOf's coordinate space exactly (CSS transforms/zoom included).
      // This one experimental layout read is a cost to measure before enabling.
      const box = canvas.getBoundingClientRect();
      const width = state.rect[2] * box.width, height = state.rect[3] * box.height;
      if (!(width > 0 && height > 0)) return null;
      const dpr = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
      const scale = Math.max(width * Math.abs(frame.proj[0]), height * Math.abs(frame.proj[5])) * dpr * 0.5;
      if (!(scale > 0 && Number.isFinite(scale))) return null;
      if (!_mirrorContext) _mirrorContext = { pixelScale: 0, view: null, vp: null };
      _mirrorContext.pixelScale = scale; _mirrorContext.view = frame.view; _mirrorContext.vp = frame.viewProj;
      return (_mirrorViewContext = _mirrorContext);
    }
    function mirrorBodyLow(c, mat, context, radius) {
      const vp = context.vp, view = context.view;
      const x = mat[12], y = mat[13], z = mat[14];
      const w = vp[3]*x + vp[7]*y + vp[11]*z + vp[15];
      const depth = w - radius;
      if (!(depth > 0)) { _mirrorBodyLow.set(c, false); return false; }
      const vx = Math.abs(view[0]*x + view[4]*y + view[8]*z + view[12]);
      const vy = Math.abs(view[1]*x + view[5]*y + view[9]*z + view[13]);
      // Bound perspective sensitivity over the original body sphere. At exit
      // (5 px/m), sqrt(2)*sqrt(3)*.06*5 < .735 display pixels of displacement.
      const px = context.pixelScale * (1 + (Math.max(vx, vy) + radius) / depth) / depth;
      const low = px <= (_mirrorBodyLow.get(c) ? 5 : 4);
      _mirrorBodyLow.set(c, low);
      return low;
    }
    function drawMirrorCar(c, mat, paint, night) {
      let bodyMat = mat;
      if (c.pitState === "box" && G.pits && G.pits.stopAnim) {
        const anim = G.pits.stopAnim(c);
        if (anim && anim.lift) {
          _mirrorLiftedBody.set(mat);
          _mirrorLiftedBody[13] += anim.lift;
          bodyMat = _mirrorLiftedBody;
        }
      }
      // An F2 / F3 / GT car is its class model here too, in the main view's paint. dt 0: that view turns the wheels.
      const model = classModel(c);
      if (model) {
        model.draw(V.gfx, c, bodyMat, mat, 0, paint, false, c.isPlayer ? deps.resolveLivery(c.team) : deps.factoryLivery(c.team));
        return;
      }
      const body = carModelBuf ? null : (c.isPlayer ? playerBodyMesh(c.team, c) : teamBodyMesh(c.team, c));
      if (!body) { V.gfx.draw(teamMesh(c.team, c), bodyMat, paint); return; }
      const context = _mirrorBodies && !c.isPlayer && FieldLod.on ? mirrorBodyContext() : null;
      const low = context ? _mirrorBodies.get(body) : null;
      V.gfx.draw(low && mirrorBodyLow(c, bodyMat, context, low.radius) ? low.mesh : body, bodyMat, paint);
      // The moveable wing elements are not in the body: the static set (ONE
      // draw, the nearer rest pose), or every wing here was its main plane only.
      const aSt = teamDecalState(paintTeam(c), c.isPlayer, c.isPlayer ? null : c.visualSetup, c.isPlayer ? null : c.visStamp);
      deps.drawAeroFlaps(paintTeam(c), aSt.val, c.aeroX || 0, bodyMat, paint, aSt.aero, null, true);
      _mirWheelOpts.emissive = night ? 0.12 : 0;
      drawPlayerWheels(c, mat, 0, _mirWheelOpts, false, 0, 1, true);
    }

    // ── exhaust-fx ──────────────────────────────────────────────────
    // Out of game.js's per-car loop. Electric ERS deployment has a pulsing
    // status strip (the player only), never an exhaust flame; the brief
    // fuel-coloured throttle-lift after-fire draws for every car at any time of
    // day — `flameOk` is FieldLod.flame (rivals within 60 m; always with
    // apex26.fieldLod=0). Both opts bags are warmed by TLX (_LATE_FX).
    const _ersLightOpts = { emissive: 1.0, roughness: 1, specular: 0, noAlphaWrite: true, alpha: 1 };
    const _flameOpts = { emissive: 1.0, roughness: 1, specular: 0, alpha: 1, noAlphaWrite: true };
    const _fxWorld = new Float32Array(16);   // scratch for the ERS light / exhaust flame placement
    function drawExhaustFx(c, mat, ersOn, flameOk) {
      const raceT = G.raceT, W = _fxWorld;
      if (ersOn) {
        W.set(mat);
        W[12] += W[4] * 0.605 - W[8] * 2.615;
        W[13] += W[5] * 0.605 - W[9] * 2.615;
        W[14] += W[6] * 0.605 - W[10] * 2.615;
        _ersLightOpts.alpha = 0.5 + 0.5 * (Math.sin(raceT * 28.0) > 0 ? 1 : 0.2);
        V.gfx.draw(pin(CarMesh.getErsLight()), W, _ersLightOpts);
      }
      if ((c.exhaustPop || 0) > 0.05 && flameOk) {   // every car — the transient lasts ~0.2 s
        const fl = 0.6 + 0.4 * Math.sin(raceT * 41.0 + Math.sin(raceT * 23.0) * 3.0);
        W.set(mat);
        // 3 cm forward of the boost quad in the same clear pocket — at z -2.24
        // it hides behind the rain-light housing from chase cam.
        W[12] += W[4] * 0.40 - W[8] * 2.63;
        W[13] += W[5] * 0.40 - W[9] * 2.63;
        W[14] += W[6] * 0.40 - W[10] * 2.63;
        _flameOpts.alpha = (0.30 + 0.55 * fl) * c.exhaustPop;
        V.gfx.draw(pin(CarMesh.getExhaustFlame(c.fuelVisual && c.fuelVisual.fxFlame)), W, _flameOpts);
      }
    }

    // Load an optional .glb car model at runtime. On success, rebuilds every team
    // mesh from it; on any failure (missing file, bad data) silently keeps the
    // procedural car. Returns Promise<boolean>. Not auto-called — so a missing asset
    // never logs a 404 during normal startup. Drop in a model then call this (e.g.
    // from the console or __apex.loadCarModel) once a CC-licensed .glb is available.
    async function loadCarModel(url) {
      try {
        const res = await fetch(url);
        if (!res.ok) return false;
        const buf = await res.arrayBuffer();
        GLTF.toMesh(buf, { scale: CAR_MODEL_SCALE });   // validate before adopting
        carModelBuf = buf;
        freeFactoryBodyCaches();  // free old GPU buffers, then rebuild from model
        freeSharedRivalBodies();
        freeWheelCaches();
        return true;
      } catch (e) { return false; }
    }

    // ── cockpit-opts ────────────────────────────────────────────────
    const _cockpitOpts = { doubleSided: true, roughness: 0.88, metalness: 0.04, specular: 0.14, emissive: 0 };

    const _hiPendingView = { has: (key) => !!_hi && _hi.pending.has(key) };   // CarHero's K.p before / after the door
    // The render loop drains the decal queue once per frame, after the bodies.
    function beginDecals() { _decalCount = 0; beginRings(); }
    let _decalFlushing = false;   // inside flushDecals: it reaps once, after the last bind
    function flushDecals(night) {
      planPhotoAtlases();
      if (++_flushFrame % DECAL_SWEEP_EVERY === 0) sweepStaleDecals();
      // NEAR RIVAL FULL ATLASES (desktop EXTREME): js/car/car-hero.js nearAtlases, handed this file's decal state
      // (its K, short keys: the atlas cache, pending hi-res kicks, the decal queue, the key / drop / upgrade calls).
      if (_near === null) _near = typeof CarHero !== "undefined" && CarHero.nearAtlases({ G, photoState, c: _decalTexCache, p: _hiPendingView,
        s: _decalSetup, k: _decalCockpit, t: _decalTeams, n: _decalNums, m: _decalMats, K: decalKeyFor, d: releaseNear,
        h: schedulePlayerHiRes, D: carDetail }) || 0;
      if (_near) _near.plan(_flushFrame, _decalCount);
      _decalFlushing = true;
      try {
        for (let i = 0; i < _decalCount; i++)
          drawCarDecals(_decalTeams[i], _decalMats[i], night, _decalNums[i], _decalCockpit[i], _decalSetup[i], _decalVis[i], _decalStamp[i]);
      } finally { _decalFlushing = false; }
      reapHiResGrave();
    }
    // recomputePlayerMods hands over the player's resolved wheel spec + cosmetic key.
    function setPlayerParts(vt, visualKey) {
      const team = G.player ? G.player.team : Teams.LIST[G.teamIdx];   // the same team recomputePlayerMods resolved
      // Capture the recipe alongside its key: STANDARD Daily resolves factory
      // parts even when the ordinary garage still has a custom setup saved.
      // Car3D.build applies the current livery's appearance to these fitted parts.
      playerParts = vt;
      playerPartsTeam = team ? recipeTeam(team) : "";
      if (team) vt = Car3D.appearanceParts(vt, deps.resolveLivery(team));
      _wheels.setPlayer(vt);
      playerVisualKey = visualKey;
      // Restamp the live player through the ONE carVisual helper. makeCars stamps
      // visualSetup once from getTeamParts (own:true); STANDARD Daily's body key is
      // factory, so the TT ghost (teamMesh(player)) and stamp-keyed casters would
      // keep the SAVED build until the next makeCars. Align with the recipe just
      // applied (M27).
      if (G.player && team && playerParts && playerParts._ids) {
        const recipe = {};
        for (const cat of Parts.CATALOG) recipe[cat.id] = playerParts._ids[cat.id] || "";
        const stamped = carVisual(team, carDecalNum(team, G.player), true, () => recipe);
        G.player.visualSetup = stamped.visualSetup;
        G.player.visStamp = stamped.visStamp;
        G.player.visPaint = stamped.visPaint;
        G.player.visSh = stamped.visSh;
      }
    }
    // MY TEAM re-customise: drop every "custom:" entry of the four body caches.
    // With a team id, that team's entries (the livery editor's CANCEL / SAVE:
    // their keys carry the SAVED livery id, so a miss while a draft was live
    // stored the draft's paint under it — issue #2796 item 4).
    function invalidateCustomMeshCaches(teamId) {
      const prefix = (teamId || "custom") + ":";
      invalidateCustomMeshCache(teamMeshes, teamMeshOrder, prefix);
      invalidateCustomMeshCache(teamBodies, teamBodyOrder, prefix); _seatData.clear();
      invalidateCustomMeshCache(playerBodies, playerBodyOrder, prefix);
      invalidateCustomMeshCache(cockpitBodies, cockpitBodyOrder, prefix);
    }
    // Drop EVERY procedural body/wheel GPU cache (same wipe loadCarModel does
    // before adopting a GLB). A sharedTest worker that already raced leaves
    // teamBodies warm; a Car3D.build probe installed later never fires. Specs
    // that instrument builds call this after the hook so the next warm rebuilds.
    // Free and empty the four bounded mesh caches (loadCarModel's GLB swap and the wipe below) through
    // BoundedCache.clear, which also drops each order array's LRU stamps (#13099 m1).
    function freeMesh1(m) { if (V.gfx.freeMesh) V.gfx.freeMesh(m); }
    function freeFactoryBodyCaches() {
      BoundedCache.clear(teamMeshes, teamMeshOrder, freeMesh1);
      BoundedCache.clear(teamBodies, teamBodyOrder, freeBodyPair);
      _seatData.clear();
      BoundedCache.clear(playerBodies, playerBodyOrder, freeMesh1);
      BoundedCache.clear(cockpitBodies, cockpitBodyOrder, freeMesh1);
    }
    function invalidateFactoryMeshCaches() {
      freeFactoryBodyCaches();
      freeWheelCaches();
      freeSharedRivalBodies();
      _teamMeshKeyCache.clear();
    }

    let _menuCarPrep = null;   // the last prepareMenuCarAssets that ran to its end (menuCarAssets)
    return (_instance = {
      teamMesh, classModel, teamBodyMesh, sharedRivalBodyMesh, farRivalBodyReady, playerBodyMesh, cockpitBodyMesh, cockpitShadowMesh, cockpitCaster,
      teamDecalState, carDecalNum, getCarDecalTexture, paintTeam, livOf, invalidateDecalTextures, sweepStaleDecals, decalBytes,
      drawCarDecals, queueCarDecals, beginDecals, flushDecals,
      advanceWheelPhases, drawPlayerWheels, drawPitCrew, pitCrewDrawn, drawCockpitRig: drawCockpitRigHud, warmCockpitRig, warmCockpitTelemetry, primeRace, drainDeferredCarWarm, deferredCarWarm: () => _deferredCarWarm.length, drawExhaustFx, glassState, drawMirrorCar,
      warmCarAssets, warmCarAssetsAsync, loadCarModel, buildCarData,
      // __apex.menuPrep().cars: the last menu car prep that ran to its end.
      prepareMenuCarAssets: (current) => prepareMenuCarAssets(current).then((r) => { if (r) _menuCarPrep = r; return r; }),
      setPlayerParts, invalidateCustomMeshCaches, invalidateFactoryMeshCaches,
      WHEELS, coOpt, bodyOpt, flushRings,
      get modelBuf() { return carModelBuf; },
      get playerVisualKey() { return playerVisualKey; },
      get menuCarAssets() { return _menuCarPrep; },
      get carDetailUsed() { return _det; },   // GfxDebug.tiers(): the detail the first car build used (null before one)
    });
  }
  // The live instance, for mirror-pass.js state().glass — game.js creates exactly one.
  let _instance = null;
  // A-H3 (perf hunt 4): game.js drawAeroFlaps routes the opaque flap bag through R1's seam exactly as the
  // wheel layers do; before create() (or on a backend without gfx.coalesce) the bag comes back untouched.
  return { create, carVisual, watchPaint, instance: () => _instance, coOpt: (o) => (_instance ? _instance.coOpt(o) : o) };
})();
Object.freeze(CarDraw);
