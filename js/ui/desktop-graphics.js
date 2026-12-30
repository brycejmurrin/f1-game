/* Per-effect graphics preferences. Renderer and world builders consume one snapshot per boot. */
const DesktopGraphics = (() => {
  "use strict";
  const groups = {
    "Image quality": {
      msaa: ["Multisample anti-aliasing", "Samples the edges of geometry several times per pixel to smooth jagged outlines."],
      traa: ["Temporal anti-aliasing", "Combines samples from successive frames to reduce shimmer as the camera moves."],
      superSample: ["1.5× supersampling", "Renders the scene at 1.5× resolution before scaling it down. Distant edges look smoother at a higher GPU cost."],
      hdrOut: ["HDR output", "Shows a wider range of brightness on compatible HDR displays, especially in bright highlights."],
      agx: ["AgX tone mapping", "Rolls bright colours into highlights more gradually so lit surfaces retain detail."],
      anisotropy: ["16× texture filtering", "Keeps painted lines and road textures sharper when you look along the track at a shallow angle."],
      mirrorHi: ["High-resolution rear-view mirror", "Draws the mirror at a higher resolution so cars behind you look clearer."],
    },
    "Lighting and reflections": {
      sunMap: ["High-resolution sun shadows", "Gives sun-cast shadows finer edges. Look at the shadows from barriers and fencing."],
      carMap: ["High-resolution car shadows", "Adds detail to the shadow cast by the car, especially around the wheels and wings."],
      csm: ["Cascaded sun shadows", "Divides the sun shadow map by distance so nearby shadows can stay detailed over a longer view."],
      contactSS: ["Long contact shadows", "Extends the short shadow where the car, kerbs and barriers meet the ground to about a metre, with a soft edge. Requires three.js WebGPU on a desktop GPU."],
      aerialPersp: ["Aerial perspective haze", "Distance haze picks up the sky colour while keeping the same brightness. Requires three.js WebGPU on a desktop GPU."],
      lampGlareHi: ["Floodlight starburst", "Adds a soft four-point star to floodlight and lamp glare at night. Requires three.js WebGPU on a desktop GPU."],
      cloudShadowHi: ["Sky-matched cloud shadows", "Ground shade follows the clouds overhead and drifts with them. Requires three.js WebGPU on a desktop GPU."],
      shadowUhd: ["Smoother sun shadows", "Softens the sun's shadow edge and the car's shadow with more samples. Requires three.js WebGPU with float32 filtering on a desktop GPU."],
      cloudsVol: ["Volumetric clouds", "Marches the existing cloud deck through a thin slab so the same clouds gain depth. The colour stays the current flat grade. Requires three.js WebGPU on a desktop GPU."],
      fogVol: ["Volume fog shafts", "Light shafts fade with the scene's fog and read the far sun-shadow cascades. Requires three.js WebGPU with float32 filtering on a desktop GPU."],
      wetHi: ["Wet road detail", "In rain, puddles mirror sharply while the damp film stays blurred, and drops ripple the whole wet road. Requires three.js WebGPU on a desktop GPU."],
      lampShadows: ["Floodlight shadows", "Lets floodlights cast shadows during night sessions."],
      brakeLightSpill: ["Brake heat lighting", "After dark, hot front brakes light the area around the wheels. With per-chunk lighting, ground illumination requires three.js."],
      lightsHi: ["Extended light count", "Allows more lights to illuminate the scene at once, especially around floodlit sections."],
      raysHi: ["High-quality light shafts", "Uses more samples to smooth the shafts of light visible through the air."],
      ssaoHi: ["High-quality ambient occlusion", "Adds finer shading where surfaces meet, such as beneath the car."],
      gtao: ["Ground-truth ambient occlusion", "Estimates how much nearby geometry blocks ambient light for more defined creases and contact shadows."],
      ssrHi: ["High-quality screen-space reflections", "Traces reflections in greater detail using objects visible on screen. Look at wet asphalt."],
      ssgi: ["Screen-space indirect lighting", "Uses visible surfaces to estimate bounced light and colour on nearby objects."],
      envProbe: ["Environment reflection probe", "Captures the surroundings for reflections that change as the car moves."],
      envMap: ["High-resolution reflection probe", "Captures more detail in the environment map used by reflective surfaces."],
      envAll: ["World metal reflections", "Lets metal surfaces around the circuit reflect their surroundings."],
      garageProbeParallax: ["Garage reflections", "Reflects garage walls on the car as you orbit. Requires three.js with hardware WebGPU, including on phones."],
      skyAtmo: ["Atmospheric sky", "Models how sunlight scatters through the air, changing the sky colour near the horizon."],
    },
    "Weather and debris": {
      gravelDebris: ["Loose gravel", "Rear tyres throw small bouncing stones when a car enters gravel runoff at speed."],
      rainHi: ["Heavier rain", "Wider, longer, denser rain streaks. Same number of drops."],
      lensWaterHi: ["Lens water", "Rain on the lens refracts the view from the cockpit, the hood, the helmet and the T-cam."],
      rainCurtains: ["Distant showers", "Shows the rain falling over a wet section of the circuit during a moving local shower."],
    },
    "Cars and scenery": {
      adaptiveModels: ["Adaptive rival models", "Keeps rivals in their detailed models farther away when rendering above 720p with spare frame time."],
      rivalLiveryLod: ["Distant team colours", "Keeps two livery colours visible when rivals switch to simplified models farther down the track."],
      circuitSurfaces: ["Silverstone surface detail", "Shows worn asphalt, resurfaced patches and scuffed kerb paint at Silverstone with the three.js renderer."],
      closeLayers: ["Close-up kerbs and tarmac", "Adds chipped kerb paint, rubber on the kerb lip, worn line paint and tarmac grain on circuits that support it. Requires three.js."],
      wearMask: ["Rubbered-in racing line", "Darkens the rubbered racing line and braking zones, with marbles off line, on circuits that support it. Requires three.js."],
      tyreWearVisual: ["Visible tyre wear", "Shows scuffing as tyres wear. Preview fresh and worn tyres in the garage."],
      meshHi: ["Car mesh detail", "Uses finer geometry to smooth the outlines of curved bodywork and wheels."],
      heroCar: ["Modelled player car parts", "Adds individually modelled parts to the player car. Look closely at the bodywork in the garage."],
      liveryHi: ["High-resolution liveries", "Uses sharper livery textures so stripes and decals hold their detail up close."],
      carSurf: ["Car surface detail", "Adds fine surface shading to the bodywork as light moves across it."],
      rivalLod: ["Rival detail distance", "Keeps rival cars in their detailed models farther down the track."],
      matDetail: ["Detailed material shading", "Shows finer differences in how track materials respond to light."],
      hexTiling: ["Randomized ground texture tiling", "Varies ground texture tiles so repeated patches are harder to spot."],
      wallBlend: ["Blended wall textures", "Blends neighbouring wall textures to soften visible seams."],
      detailNormal: ["Fine surface normals", "Adds small bumps to surface shading so fine texture catches the light."],
      gravelRelief: ["Gravel parallax", "Gives gravel apparent depth as you view it from different angles."],
      packHd: ["HD material textures", "Loads higher-resolution material textures to show more detail up close. This uses more graphics memory."],
      crowd3d: ["3D spectators", "Adds three-dimensional spectators to the grandstands."],
      treesHi: ["High-detail trees", "Uses more detailed trees around the circuit."],
      kerbProfile: ["Modelled kerbs", "Gives kerbs a raised, modelled profile that you can see from a low camera angle."],
      farTerrain: ["Distant terrain", "Adds terrain farther from the circuit to fill out the horizon."],
      density: ["Scenery density", "Places more scenery around the track."],
      propsHi: ["Trackside prop detail", "Shows finer detail on trackside objects."],
      garageHi: ["Garage detail", "Adds detail to the garage environment around the parked car."],
      crewHi: ["Pit crew detail", "Shows more detail on the pit crew models."],
    },
    "Cinema · garage, photo and replay": {
      dof: ["Depth of field", "Blurs areas away from the focus distance to draw attention to the subject."],
      motionBlur: ["Motion blur", "Blurs moving details to convey speed in cinematic views."],
      ss2x: ["2× cinema supersampling", "Renders cinematic views at twice the resolution before scaling them down for a cleaner image."],
    },
  };
  // The panel's shed note for a list of shed effect names: "" when none, else the count and each row's name.
  function shedText(names) {
    if (!(names && names.length)) return "";
    const rows = Object.assign({}, ...Object.values(groups));
    return `${names.length} effect${names.length > 1 ? "s" : ""} reduced to hold frame rate: ${names.map(n => (rows[n] || [n])[0]).join(", ")}.`;
  }
  // The first option's label of a Graphics-details stepper. A phone (GLX.isMobile) shows "Preset" (every phone row is off
  // by preset). Any other narrow viewport (a touch device whose UA GLX does not call a phone, #6461 row 7) cannot fit
  // "Use preset · Off" in the stepper cell, so it gets the short "Preset · Off", which still names the preset's value.
  // Chosen by width, never by UA; NARROW_PX sits above the 852 px iPhone 15 landscape and below a laptop window.
  const NARROW_PX = 900;
  function presetLabel(value, mobile, width) {
    if (mobile) return "Preset";
    return (width < NARROW_PX ? "Preset · " : "Use preset · ") + value;
  }
  let expand, repaintRows;
  function mount() {
    const panel = document.getElementById("pm-panel-graphics");
    GfxQuality.refresh?.();   // the renderer is installed by now: APEX shows disabled where the adapter cannot run it
    if (!panel || typeof GLX === "undefined") return;
    // CAR REFLECTIONS on WEBGL2 follows the preset and ENV REFLECTION, which a race or the light tuner can move: each
    // visit to this page repaints the button and the open rows.
    RendererPicker.paintEnvProbe();
    if (panel.querySelector("[data-desktop-graphics]")) { repaintRows?.(); return; }
    GameStore.store.subscribe(change => { if (change.key == null || change.key === "gfxPreset") RendererPicker.paintEnvProbe(); });
    // "Use preset" names what the CURRENT preset gives (GfxQuality.presetDefault), so the rules live in one place. A phone's
    // 90 px stepper cell fits "Preset" (every phone row is off by preset); the option's aria-label keeps the full value.
    const presetOn = effect => (effect === "envProbe" ? probeOn() : GfxQuality.presetDefault(effect, GfxQuality.current())) ? "On" : "Off";
    // What RendererPicker.envProbeOn answers with no Graphics details choice: the saved CAR REFLECTIONS pick, then the
    // default (GLX: glxDraws; else the preset). Asked here because envProbeOn reads the choices once per boot, so a choice
    // just cleared still counts there.
    const onGlx = () => RendererPicker.liveBackend() === "webgl2";
    function probeOn() {
      return !GfxQuality.tvTier() && RendererPicker.envProbeStored(onGlx() ? RendererPicker.glxDraws()
        : (!PerfGov.softwareRaster() && GfxQuality.presetDefault("envProbe", GfxQuality.current())));
    }
    const values = effect => [["", presetLabel(presetOn(effect), GLX.isMobile, window.innerWidth)], ["on", "On"], ["off", "Off"]];
    const nameOption = (sel, effect) => sel.options[0]?.setAttribute("aria-label", `Use preset (${presetOn(effect)})`);
    const RULES = { high: "on from HIGH", ultra: "on from ULTRA", extreme: "EXTREME and APEX", apex: "APEX only", cinema: "EXTREME and APEX, in garage, photo and replay" };
    const ruleText = effect => "Preset: " + (GLX.isMobile ? "off unless you turn it on." : effect === "envProbe" && onGlx() ? "on from HIGH with the WEBGL2 renderer." : (RULES[GfxQuality.presetRule(effect)] || "off at every preset") + ".");
    function add(parent, tag, text) {
      const el = document.createElement(tag);
      if (text) el.textContent = text;
      parent.appendChild(el);
      return el;
    }
    if (!GLX.isMobile) {
      const options = [["display", "Display refresh rate"], ["60", "60 FPS"], ["120", "Up to 120 FPS"]];
      // #14171 (archive#117 f25): the label stays a plain label beside its stepper; the help is a sibling fold after the row.
      const { row } = SettingRow.build("pm-desktop-fps", "Race frame rate", options);
      const detail = document.createElement("details");
      detail.id = "pm-desktop-fps-help";
      add(detail, "summary", "About race frame rate").className = "adv-more-btn";
      const note = add(detail, "p", "Display refresh rate draws on each browser frame. Choose 60 FPS for lower GPU use or up to 120 FPS for smoother motion on a high-refresh display. The display and GPU determine the rate you can reach. Changes apply immediately during races.");
      note.className = "adv-help";
      note.dataset.help = "keep";
      panel.insertBefore(detail, panel.firstChild);
      panel.insertBefore(row, detail);
      SettingRow.wire(row, {
        read: () => RenderRate.desktopTarget(),
        write(value) {
          if (RenderRate.setDesktopTarget(value)) GameStore.store.rawSet("apex26.desktopFpsTarget", value);
        },
      });
    }
    // #6486 F3: the governor's live shed (the wanted extras GfxQuality.shedFeature says it took away), visible
    // without opening the details; __apex.perf().extrasShed reads the same list.
    if (!GLX.isMobile) {
      const note = add(panel, "p"), paint = () => note.hidden = !(note.textContent = shedText(GfxQuality.SHED_ORDER.filter(GfxQuality.shedFeature)));
      note.className = "adv-help"; note.id = "pm-graphics-shed"; note.setAttribute("role", "status");
      document.addEventListener("apex-graphics-shed", paint);
      paint();
    }
    const fold = document.createElement("details");
    panel.insertBefore(fold, panel.querySelector("[data-reset-settings]"));
    fold.dataset.desktopGraphics = "";
    fold.className = "pm-renderer-sub";
    add(fold, "summary", "Graphics details").className = "adv-more-btn";
    let refresh;
    function buildRows() {
      if (!fold.open) return;
      if (refresh) { refresh(); return; }
      const store = GameStore.store;
      const key = GfxQuality.choicesKey();
      function readChoices() { return store.get(key, {}) || {}; }
      const presets = "The graphics preset chooses which effects are available. MEDIUM disables the reflection probe, floodlight shadows and dry-road reflections. LOW also disables car shadows, bloom, ambient occlusion and light shafts. ";
      const help = presets + (GLX.isMobile ? "On phones the effects below stay off unless you turn them on. Higher detail can reduce frame rate. Texture filtering and atmospheric sky use the three.js renderer."
        : "ULTRA and EXTREME add the effects below. Some require three.js WebGPU or a compatible display.") + " If frame rate drops, the game can temporarily reduce eligible effects on any preset. Atmospheric sky and Garage reflections keep their selected settings. HIGH resolution keeps render scale at 100%.";
      const body = add(fold, "div");
      body.id = "pm-graphics-details-body";
      add(body, "p", help + " Changes take effect after reloading.").className = "adv-help";
      const rows = [];
      const status = document.createElement("p");
      status.className = "adv-help";
      status.setAttribute("role", "status");
      function save(saved) {
        const ok = key === "gfxPhoneFeatureOverrides" ? store.set("gfxPhoneFeatureOverrides", saved) : store.set("gfxFeatureOverrides", saved);
        status.textContent = ok === false ? "Could not save graphics settings." : "Saved for the next reload.";
      }
      for (const [title, options] of Object.entries(groups)) {
        const available = Object.entries(options).filter(([name]) => GfxQuality.supportsOption(name));
        if (!available.length) continue;
        add(body, "h3", title).className = "pm-group-h";
        for (const [effect, [name, explanation]] of available) {
          const { row, label, sel } = SettingRow.build("desktop-detail-" + effect, name, values(effect));
          sel.dataset.effect = effect;
          nameOption(sel, effect);
          const detail = document.createElement("details");
          label.replaceWith(detail);
          const summary = add(detail, "summary");
          summary.className = "adv-more-btn";
          summary.appendChild(label);
          const note = add(detail, "p", explanation + " " + ruleText(effect));
          note.className = "adv-help";
          note.dataset.help = "keep";
          body.appendChild(row);
          const runtime = add(body, "p");
          runtime.className = "adv-help";
          runtime.id = row.id + "-runtime";
          const valueOf = choices => typeof choices[effect] === "boolean" ? (choices[effect] ? "on" : "off") : "";
          function paintRuntime(choice) {
            let reason = "";
            const requested = choice === "on" || (choice === "" && GfxQuality.feature(effect, true));
            if (requested && effect === "garageProbeParallax" && !GLX.garageProbeEnabled)
              reason = GLX.backend !== "three" || !GLX.isWebGPU ? "Inactive on this renderer. Requires hardware WebGPU with three.js." : "Garage reflections are inactive in this session.";
            else if (requested && GfxQuality.APEX[effect] && GLX.apexTier !== true)
              reason = "Inactive on this renderer. Requires three.js WebGPU on a desktop GPU.";
            else if (requested && effect === "hdrOut" && !GLX.hdrOutputActive)
              reason = "This session is displaying standard dynamic range.";
            else if (choice !== "off" && GfxQuality.shedFeature(effect))
              reason = "Temporarily reduced to maintain frame rate.";
            runtime.hidden = !reason;
            runtime.textContent = reason;
            if (reason) sel.setAttribute("aria-describedby", runtime.id);
            else sel.removeAttribute("aria-describedby");
          }
          SettingRow.wire(row, {
            read: () => valueOf(readChoices()),
            write(value) {
              const saved = { ...readChoices() };
              if (value) saved[effect] = value === "on";
              else delete saved[effect];
              save(saved);
            },
          });
          const repaint = choices => {
            const value = valueOf(choices);
            SettingRow.paint(row, value, values(effect));
            nameOption(sel, effect);
            paintRuntime(value);
          };
          detail.addEventListener("toggle", () => paintRuntime(valueOf(readChoices())));
          rows.push(repaint);
        }
      }
      const reset = add(body, "button", "Use preset for all");
      reset.type = "button";
      refresh = () => {
        const choices = readChoices();
        for (const repaint of rows) repaint(choices);
      };
      document.addEventListener("apex-graphics-shed", () => { if (fold.open && !panel.hidden) refresh(); });
      // On GLX a CAR REFLECTIONS tap applies without a reload, and its raw key does not notify the store's subscribers.
      document.addEventListener("click", e => { if (fold.open && e.target?.id === "pm-car-reflect") refresh(); });
      store.subscribe(change => {
        if (fold.open && (change.key == null || change.key === key || change.key === "gfxPreset")) refresh();
      });
      refresh();
      reset.onclick = () => save({});
      const reload = add(body, "button", "Reload to apply");
      reload.type = "button";
      reload.dataset.reloadSettings = "";
      reload.onclick = () => {
        if (document.body.dataset.race === "1") status.textContent = "Return to the title screen before reloading.";
        else location.reload();
      };
      body.appendChild(status);
    }
    fold.addEventListener("toggle", buildRows);
    expand = () => { fold.open = true; buildRows(); };
    repaintRows = buildRows;
  }

  let indexed = false;
  function indexSearch() {
    if (indexed || typeof GfxQuality === "undefined") return;
    const options = [];
    for (const [group, entries] of Object.entries(groups)) {
      for (const [key, [label]] of Object.entries(entries)) {
        if (!GfxQuality.supportsOption(key)) continue;
        options.push({
          id: "graphics-" + key, page: "graphics", label, target: "desktop-detail-" + key + "-sel",
          aliases: "graphics details " + group + " " + key,
          navigate: (arrived) => SettingsNav.show("graphics", true, () => {
            mount();
            if (expand) expand();
            return arrived();
          }),
        });
      }
    }
    SettingsSearch.register("graphics-details", options);
    indexed = true;
  }
  return Object.freeze({ mount, indexSearch, shedText, presetLabel });
})();
