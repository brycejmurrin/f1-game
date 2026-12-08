/* Apex 26 — CAREER screen boot stub (FULL). The #career sheet body is
   CareerScreen in LAZY_CAREER_UI; game.js still calls CareerUI.create. */
const CareerUI = (function () {
"use strict";

let _load = null;

function ensureBody() {
  const lb = typeof LazyBundles !== "undefined" && LazyBundles.live && LazyBundles.live();
  return lb ? lb.ensureCareerBody() : null;
}

function ensureScreen() {
  if (typeof CareerScreen !== "undefined") { const b = ensureBody(); return b ? b.then((ok) => ok !== false) : Promise.resolve(true); }   // resident screen, body may still be pending or have failed
  if (_load) return _load;
  const R = typeof ApexRoster !== "undefined" ? ApexRoster : {};
  const files = R.LAZY_CAREER_UI || [], edges = R.LAZY_CAREER_UI_EDGES || [];
  if (!files.length || typeof ScriptLoader === "undefined") {
    Log.warn("ui", "career UI bundle is not in this build");
    return Promise.resolve(false);
  }
  // The CAREER FILE row (SettingsExport.careerRow) is built synchronously by the screen: its body comes too (#4748).
  const saves = typeof SettingsExport !== "undefined" && SettingsExport.ready ? SettingsExport.ready() : null;
  // Regulations / CareerExperience (LAZY_CAREER) are read by the screen's cards: they land before it mounts.
  const body = ensureBody();
  const fail = (why) => { _load = null; Log.warn("ui", "the career UI bundle did not load" + why); return false; };
  _load = Promise.all([ScriptLoader.create().load(files, edges, { strict: true }), saves, body]).then(([ok, , bodyOk]) =>
    (!ok || bodyOk === false || typeof CareerScreen === "undefined") ? fail("") : true
  ).catch((e) => fail(": " + (e && e.message || e)));
  return _load;
}

function create(G) {
  Log.info("ui", "CareerUI.create");
  const { $ } = G;
  let /** @type {ReturnType<typeof CareerScreen.create> | null} */ real = null;
  let entryGeneration = 0;
  let goGeneration = 0;
  let entryFailed = false;
  function ensure() {
    if (real) return Promise.resolve(real);
    const writer = typeof GameStore !== "undefined" && GameStore.store && GameStore.store.careerWriter;
    const loaded = ensureScreen();
    return (writer ? writer.ready.then(() => loaded) : loaded).then((ok) => {
      if (!ok) return null;
      if (!real) real = CareerScreen.create(G);
      return real;
    });
  }
  // Kick the fetch at boot (not on the title paint path — create is sync). A
  // harness that __apex.career()s then taps #cr-garage in the same turn used
  // to no-op: CareerScreen.create wires the sheet buttons, and until LAZY
  // landed those nodes had no onclick (CI oversize-career #carsetup hidden).
  ensureScreen();
  // Defer the sheet controls the stub shares with CareerScreen.create so a
  // click during the fetch is queued on ensure() rather than dropped. create()
  // rebinds these once the real screen mounts. Like #cr-go below, each control
  // keeps only its latest queued tap: a double-tap during the fetch must not
  // close the sheet and open the garage twice (#9208).
  function defer(fn) {
    let generation = 0;
    return () => {
      const mine = ++generation;
      ensure().then((r) => { if (r && mine === generation) fn(r); });
    };
  }
  function openEntry(method, origin) {
    if (entryFailed && G.refreshCareerButton) G.refreshCareerButton();
    entryFailed = false;
    const generation = ++entryGeneration;
    return ensure().then((r) => {
      if (generation !== entryGeneration) return;
      const cs = $("carsetup");
      if (cs && !cs.hidden) return;
      if (r) { r[method](origin); return; }
      if (typeof UiLayers !== "undefined") {
        if (UiLayers.inRace()) return;
        const top = UiLayers.top();
        if (top && top.id !== "overlay" && top.id !== "career") return;
      }
      // The title door hides its overlay before the lazy bundle settles. A
      // failed fetch must leave a usable menu, and the next tap retries it.
      if (G.els && G.els.overlay) G.els.overlay.hidden = false;
      entryFailed = true;
      const sub = $("mb-career-sub"), button = $("mb-career");
      if (sub) sub.textContent = "COULD NOT LOAD · TRY AGAIN";
      if (button) button.setAttribute("aria-label", "Career modes — could not load. Try again.");
      if (G.announce) G.announce("CAREER COULD NOT LOAD — PLEASE TRY AGAIN", 4, "warning");
    });
  }
  if ($("cr-garage")) $("cr-garage").onclick = defer((r) => {
    if (r.close) r.close();
    G.openGarage("career");
  });
  if ($("cr-back")) $("cr-back").onclick = defer((r) => {
    // CareerScreen.create overwrites this with the full MAIN MENU path; until
    // then a tap just closes the empty shell so Esc cannot stick on a blank
    // #career that show()-ed before the bundle landed.
    if (r.close) r.close();
    if (G.els && G.els.overlay) G.els.overlay.hidden = false;
  });
  // #cr-go is special: create() rebinds onclick to the real start/rollover
  // path, so the stub must re-fire that binding. Two taps while the lazy
  // fetch is still in flight both queue ensure() callbacks; after create
  // rebinds, each would call the new handler (disabled is ignored by a
  // direct onclick()), so a phone double-tap could start a career and then
  // open race settings, or rollover() and skip the hire gate. Keep only the
  // latest queued tap — same generation idea as openEntry.
  if ($("cr-go")) $("cr-go").onclick = () => {
    const generation = ++goGeneration;
    ensure().then((r) => {
      if (!r || generation !== goGeneration) return;
      const n = $("cr-go");
      if (n && n.onclick) n.onclick();
    });
  };

  return {
    build: () => ensure().then((r) => { if (r && r.build) r.build(); }),
    // Do not reveal #career until CareerScreen has built — a premature show()
    // made the shell visible with no slots/title while the fetch was in flight.
    openHub: () => openEntry("openHub"),
    openSlots: (origin) => openEntry("openSlots", origin),
    close: () => { ++entryGeneration; if (real) real.close(); else { const n = $("career"); if (n) n.hidden = true; } },
    openOffers: () => ensure().then((r) => { if (r && r.openOffers) r.openOffers(); }),
    closeOffers: () => { if (real && real.closeOffers) real.closeOffers(); },
    openHistory: () => ensure().then((r) => { if (r && r.openHistory) r.openHistory(); }),
    closeHistory: () => { if (real && real.closeHistory) real.closeHistory(); },
    openGuide: () => ensure().then((r) => { if (r && r.openGuide) r.openGuide(); }),
    closeGuide: () => { if (real && real.closeGuide) real.closeGuide(); },
  };
}

// CareerBackup rides this bundle (#4748): SETTINGS > FILES awaits it before a
// CAREER FILE save/load reads it. ensureScreen itself stays module-local.
function ensureBackup() {
  if (typeof CareerBackup !== "undefined") return Promise.resolve(true);
  return ensureScreen().then((ok) => !!ok && typeof CareerBackup !== "undefined");
}
return { create, ensureBackup };
})();
Object.freeze(CareerUI);
