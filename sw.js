"use strict";
// Apex 26 — offline cache service worker.
//
// No build step (see CLAUDE.md), so this file deliberately does NOT hand-maintain
// a precache manifest that could drift out of sync with a JS/CSS edit. Instead:
//   - CORE assets (index.html, css/js it references, manifest, icons) are
//     discovered by fetching+parsing the shell's OWN <script src>/<link href>
//     tags at install time — whatever index.html actually loads is what gets
//     cached, automatically, forever in sync with the content-hashed `?v=` tags.
//   - Everything else (audio/sfx under assets/, the Jolpica/OpenF1 API is
//     cross-origin and never touched) is cached opportunistically the first
//     time it's fetched, so a full offline install follows naturally from one
//     normal play session — and each deploy's install carries those entries
//     into its new generation (carryRuntime, #5007), so it survives the sweep.
//
// Cache name embeds version.json's build number. There is no manual cache
// bump: the deploy (pages.yml) stamps the build and content-hashes every `?v=`
// tag while staging, so each release automatically starts a fresh cache
// generation. Activate (and the fetch-path sweep, sweepStaleCaches) deletes
// older generations, except the newest prior SETTLED one while a window client
// remains (#2194), and deletes an orphaned NEWER one (#6633 L6).
const CACHE_PREFIX = "apex26-";
// RECORDED VOICES LIVE OUTSIDE THE GENERATIONS (audit4 B8). A voice pack is 2-7 MB
// and unversioned; filed into apex26-<build> it was re-written into every new
// generation and doubled while a prior settled one was retained. cacheBuild()
// reads this name as NaN, so the stale sweep never deletes it; index.html's own
// recovery reset deletes one failed asset per apex26-<n> and leaves apex26-voice (#4479).
const VOICE_CACHE = CACHE_PREFIX + "voice";
// VOICE_CACHE IS A BOUNDED LRU of voice ids (#4219 B): a persona is ~14-18 MB and
// assets/voice ~111 MB, so every pack ever ensured must not stay forever. Keep
// the 6 most recently WRITTEN ids (four role defaults + room for a custom pick);
// an evicted id loses its .json, .bin and .opus.bin together. Recency is the
// Cache.keys() insertion order (https://w3c.github.io/ServiceWorker/#cache-keys;
// a re-put moves a key to the end). An ETag-equal response skips its write, so
// a pack in steady use keeps its slot only until 6 newer ids land; a miss is
// just a network re-download. Prune runs before a new id's put (#10879:
// put-then-prune threw QuotaExceededError and the eviction never ran) and
// again after, so a write stays at VOICE_KEEP_IDS. Never on the read path.
const VOICE_KEEP_IDS = 6;
// How long a navigation or version.json fetch may take, and the pack and voice network-first fetches. A navigation
// past it falls back to the cache (a plain shell page sooner: SHELL_RACE_MS; a ?b= bust with no new enough shell
// later: BUST_WAIT_MS). version.json past it is an error while online; only offline reads its cached copy.
const NAV_RACE_MS = 3000;
// A plain shell navigation that HAS a cached shell stops waiting for the network here: on a link that does not
// answer, an installed app opened to 3 s of nothing. The shell's own version guard still reloads onto a newer build
// when version.json comes through. With no cached shell (the first launch) the full race above still applies.
// 300 ms is Bryce's `decision: #7387 row 8 A` (2026-11-28; was 1000, #6671): a repeat launch waits at most this for a fresh shell.
const SHELL_RACE_MS = 300;
// A `?b=` bust with NO cached shell at or above b has nothing to fall back to, so
// a 3 s fail-fast only dropped a slow-but-alive fetch (#4924); it waits this long.
const BUST_WAIT_MS = 15000;
// An OPTIONAL precache asset is abandoned (and aborted) after this long WITHOUT
// PROGRESS: no headers yet, or no body chunk since the last one (#6823 17d). A
// slow link that keeps delivering is never cut off; a stalled one still is.
const OPTIONAL_ASSET_MS = 4000;
// AN ESSENTIAL FETCH IS IDLE-BOUNDED TOO (#7520 2a). One required asset whose
// request or body stops arriving used to hold the install open for good: the
// old worker kept serving and the new build never activated. Same idle timer as
// the optionals (re-armed per body chunk, so a slow but moving download lives),
// a longer window because the install fails on it, and a stall rejects exactly
// as a network error does.
const ESSENTIAL_ASSET_IDLE_MS = 15000;
// The two shell reads (version.json, index.html) re-arm that idle window per
// body chunk; this caps the whole read so a trickle can never hold install open
// for good (#13222). ~390 KB in 3 min is ~2 KB/s: only a dead link exceeds it.
const SHELL_READ_CEILING_MS = 180000;
// A dev host serves the committed shell, whose asset tags all read `?v=dev`
// (see the fetch handler). Playwright pages run on 127.0.0.1, so the suite
// exercises this branch; the deployed site never does.
const DEV_HOST = /^(localhost|127\.0\.0\.1|\[::1\])$/.test((self.location && self.location.hostname) || "");
// Hosted working trees reuse both ?v=dev and the lazy loader’s numeric
// build key across edits. Keep their mutable code fresh even on HTTPS.
const PREVIEW_HOST = /--preview\.chatgpt\.site$/.test(self.location?.hostname || "");
const INSTALL_COMPLETE_URL = "__apex_install_complete__";
// Written after the BACKGROUND optional pool: the cache holds everything this
// build install-precaches (not runtime-only opt-ins). Every sweep (fetch path
// and activate) waits for it; install calls skipWaiting only after writing it.
const INSTALL_SETTLED_URL = "__apex_install_settled__";
const OFFLINE_STATUS_URL = "__apex_offline_status__";
const offlineRetries = new Map();

// Optional seeds that ScriptLoader requests as `<path>?v=<hash>`, so install must seed them under that key (see
// the `stamped` comment in install). A trailing "/" covers a whole directory; anything else is one exact file.
// ONE ENTRY PER LINE, KEEP SORTED: concurrent PRs then merge cleanly. The block is JSON (double quotes, no
// trailing comma): load-order.test.mjs parses it and pins the order.
const STAMPED_LAZY = [
  "js/audio/",
  "js/camera/cam-avoid.js",
  "js/camera/cockpit-class.js",
  "js/camera/extra-rigs.js",
  "js/camera/feel-fx.js",
  "js/camera/flyby-editor.js",
  "js/camera/flyby-marks.js",
  "js/camera/flyby-seq.js",
  "js/camera/flyby-shots-data.js",
  "js/camera/look-apex.js",
  "js/camera/trackside.js",
  "js/camera/tuner-panel.js",
  "js/car/car-hero.js",
  "js/car/decal-cache.js",
  "js/career/ai-dev.js",
  "js/career/career-backup-merge.js",
  "js/career/career-backup.js",
  "js/career/career-guide.js",
  "js/career/career-media-ui.js",
  "js/career/career-media.js",
  "js/career/career-objectives.js",
  "js/career/career-planning-ui.js",
  "js/career/career-setup-ui.js",
  "js/career/career-ui.js",
  "js/career/experience.js",
  "js/career/licence.js",
  "js/career/regulations.js",
  "js/career/rival-heat.js",
  "js/career/save-file.js",
  "js/circuits/",
  "js/core/sim-state.js",
  "js/data/",
  "js/editor/",
  "js/fx/snow.js",
  "js/fx/visor-grime.js",
  "js/fx/visor-optics-light.js",
  "js/fx/visor-optics-port.js",
  "js/fx/visor-optics.js",
  "js/garage/arrival-rows.js",
  "js/garage/crew-service.js",
  "js/garage/departure-wheels.js",
  "js/garage/entrance-motion.js",
  "js/garage/exterior-geometry.js",
  "js/garage/exterior.js",
  "js/garage/garage-data.js",
  "js/garage/hi-prims.js",
  "js/garage/livery-design-editor.js",
  "js/garage/scene-moods.js",
  "js/garage/setup-experiments.js",
  "js/garage/setup-sheet.js",
  "js/garage/setup-trials.js",
  "js/input/adaptive-assists.js",
  "js/input/phone-pad-codec.js",
  "js/input/phone-pad-page.js",
  "js/input/phone-pad.js",
  "js/input/touch-button-actions.js",
  "js/learn-drills/",
  "js/lighting/presets.js",
  "js/lighting/sunset-progress.js",
  "js/lighting/tuner-panel.js",
  "js/net/",
  "js/overlay/render.js",
  "js/perf/bench-capture.js",
  "js/perf/bench-run.js",
  "js/perf/bench-summary.js",
  "js/perf/gpu-test-run.js",
  "js/perf/metrics-panel.js",
  "js/perf/phone-recorder.js",
  "js/perf/soak-run.js",
  "js/perf/thermal-drift.js",
  "js/physics/ai-pitwall.js",
  "js/physics/debris-pools.js",
  "js/race/",
  "js/render/glx/",
  "js/render/shared/gfx-hi.js",
  "js/render/shared/lamp-streak.js",
  "js/render/shared/lod-select.js",
  "js/render/shared/mesh-detail-subdivide.js",
  "js/render/shared/mesh-detail.js",
  "js/render/shared/pack-decode.js",
  "js/render/shared/soft-waiters.js",
  "js/render/shared/strip.js",
  "js/render/three/",
  "js/render/webgpu/",
  "js/share/share-card-chips.js",
  "js/share/share-card-data.js",
  "js/share/share-card-layout.js",
  "js/share/share-card.js",
  "js/social/paddock.js",
  "js/track/build-worker.js",
  "js/track/core/build-run.js",
  "js/track/core/hidden-faces.js",
  "js/track/core/pit-mesh.js",
  "js/track/core/start-line.js",
  "js/track/core/terrain-query.js",
  "js/track/scenery/",
  "js/ui/appearance-arrangement-picker.js",
  "js/ui/appearance-studio-ui.js",
  "js/ui/arrange-number.js",
  "js/ui/circuit-details-panel.js",
  "js/ui/companion-return.js",
  "js/ui/desktop-graphics.js",
  "js/ui/dock-toolbar.js",
  "js/ui/first-lap.js",
  "js/ui/ghost-challenge-card.js",
  "js/ui/hud-arrange.js",
  "js/ui/hud-inputs.js",
  "js/ui/hud-layout-editor.js",
  "js/ui/layout-presets.js",
  "js/ui/learn-door.js",
  "js/ui/look-avail.js",
  "js/ui/panel-dock.js",
  "js/ui/photo-frame-editor.js",
  "js/ui/photo-library.js",
  "js/ui/photo-studio-ui.js",
  "js/ui/podium-beat.js",
  "js/ui/progress-backup.js",
  "js/ui/quali-sheet.js",
  "js/ui/results-coach.js",
  "js/ui/results-late.js",
  "js/ui/results-sheet.js",
  "js/ui/save-file-ui.js",
  "js/ui/save-health.js",
  "js/ui/screen-arranger.js",
  "js/ui/screen-placement.js",
  "js/ui/screen-regions.js",
  "js/ui/select-daily.js",
  "js/ui/settings-export-body.js",
  "js/ui/so-close.js",
  "js/ui/thumb-trainer.js",
  "js/ui/touch-button-settings.js",
  "js/ui/watch-transport.js",
  "js/workers/",
  "js/xr/"
];
const isStampedLazy = (u) => STAMPED_LAZY.some((p) => (p.endsWith("/") ? u.startsWith(p) : u === p));

// Default chosen backend at install: TLX (three) is the shipped picker default.
// GLX stays in the required pool separately. Scenery + data/net are the
// background pool, fetched after it (download priority only — see install).
// Runtime-only doors (WGX, track designer, XR, camera editors) stay in the
// optional Set for gen-shell lockstep with DEFERRED/LAZY_*, but are skipped at
// install — explicit opt-in; fetch handler runtime-caches on use.
// @gen-shell:sw-required-lazy
const REQUIRED_LAZY = ["js/career/career-backup-merge.js","js/career/career-backup.js","js/career/career-guide.js","js/career/career-planning-ui.js","js/career/career-setup-ui.js","js/career/career-ui.js","js/career/regulations.js","js/career/ai-dev.js","js/career/experience.js","js/career/career-objectives.js","js/career/licence.js","js/garage/setup-trials.js","js/garage/setup-experiments.js","js/garage/livery-design-editor.js","js/garage/setup-sheet.js"];
const REQUIRED_RENDER = ["js/render/glx/shaders/glsl-chunks.js","js/render/glx/shaders/glsl-lit.js","js/render/glx/shaders/glsl-sky.js","js/render/glx/shaders/glsl-fx.js","js/render/glx/shaders/glsl-post.js","js/render/glx/post.js","js/render/glx/shadow.js","js/render/glx/chunked.js","js/render/glx/soft.js","js/render/glx/materials.js","js/render/glx/gpu-timer.js","js/render/glx/texledger.js","js/render/shared/lod-select.js","js/render/glx/glx.js","js/render/shared/soft-waiters.js","js/render/shared/lamp-streak.js"];
const ASSET_HASH = {
  "assets/sfx/f1_engine.mp3": "8ac47d82f673",
  "assets/stills/abudhabi-1600.webp": "c016ac9fe64b",
  "assets/stills/abudhabi.webp": "13309b06f3d3",
  "assets/stills/albert_park-1600.webp": "ec551cda1511",
  "assets/stills/albert_park.webp": "589c2e18fe19",
  "assets/stills/anderstorp-1600.webp": "894e6a6fbf7e",
  "assets/stills/anderstorp.webp": "ae939498b8a5",
  "assets/stills/bahrain-1600.webp": "4207f497d0f6",
  "assets/stills/bahrain.webp": "6399ca5d0e1b",
  "assets/stills/baku-1600.webp": "7d6f17c38197",
  "assets/stills/baku.webp": "b286aaf727bc",
  "assets/stills/brands_hatch-1600.webp": "cb1e35db8ea9",
  "assets/stills/brands_hatch.webp": "ec44276c8038",
  "assets/stills/buddh-1600.webp": "c311bf85f935",
  "assets/stills/buddh.webp": "6139b4e2a082",
  "assets/stills/buenos_aires-1600.webp": "426052da7417",
  "assets/stills/buenos_aires.webp": "87bb30bacd6a",
  "assets/stills/catalunya-1600.webp": "dfce9398c0d7",
  "assets/stills/catalunya.webp": "cb89e3d1574a",
  "assets/stills/cota-1600.webp": "59ab471e85d6",
  "assets/stills/cota.webp": "70452bc52cbb",
  "assets/stills/dijon-1600.webp": "5dfefbd4b37e",
  "assets/stills/dijon.webp": "47b00cef5629",
  "assets/stills/donington-1600.webp": "7f5dcecfb8f8",
  "assets/stills/donington.webp": "6c48bd96cb27",
  "assets/stills/estoril-1600.webp": "d32ea414cb53",
  "assets/stills/estoril.webp": "4ffec63c2546",
  "assets/stills/fuji-1600.webp": "1c04d046db0b",
  "assets/stills/fuji.webp": "8c739fbf6b6c",
  "assets/stills/hockenheim-1600.webp": "dd8981c62e9b",
  "assets/stills/hockenheim.webp": "5b8b5e5edd79",
  "assets/stills/hungaroring-1600.webp": "f686fce6b8c1",
  "assets/stills/hungaroring.webp": "9eacc6da1deb",
  "assets/stills/imola-1600.webp": "42a2ab2cbe77",
  "assets/stills/imola.webp": "b4479fa7b791",
  "assets/stills/indianapolis-1600.webp": "b6d1d8fa3ba6",
  "assets/stills/indianapolis.webp": "c83e0d832b38",
  "assets/stills/interlagos-1600.webp": "5eb4569787df",
  "assets/stills/interlagos.webp": "2b2985d9b420",
  "assets/stills/istanbul-1600.webp": "b02cba2729e0",
  "assets/stills/istanbul.webp": "cb45410e6ba5",
  "assets/stills/jacarepagua-1600.webp": "dea5fc0b5ece",
  "assets/stills/jacarepagua.webp": "a82bb8f690da",
  "assets/stills/jeddah-1600.webp": "77abea99a894",
  "assets/stills/jeddah.webp": "dfcd6da44e7c",
  "assets/stills/jerez-1600.webp": "5dc566682d20",
  "assets/stills/jerez.webp": "1705aa37d18c",
  "assets/stills/korea-1600.webp": "4c04c0185ebe",
  "assets/stills/korea.webp": "a143d6c3d221",
  "assets/stills/kyalami-1600.webp": "2c16ddc58737",
  "assets/stills/kyalami.webp": "7d98f0931e1c",
  "assets/stills/madrid-1600.webp": "08ad3bde7bbb",
  "assets/stills/madrid.webp": "8da5c0654c2f",
  "assets/stills/magny_cours-1600.webp": "84ba638789c8",
  "assets/stills/magny_cours.webp": "5159ed274f0e",
  "assets/stills/mexico-1600.webp": "6b8fcd710951",
  "assets/stills/mexico.webp": "88a99a660736",
  "assets/stills/miami-1600.webp": "8c3e69ef7b8e",
  "assets/stills/miami.webp": "ef9dc4676e34",
  "assets/stills/monaco-1600.webp": "619cbc55de35",
  "assets/stills/monaco.webp": "6bddfba05ca0",
  "assets/stills/mont_tremblant-1600.webp": "61496e427f23",
  "assets/stills/mont_tremblant.webp": "ee58d041c558",
  "assets/stills/montreal-1600.webp": "6196ee412fbc",
  "assets/stills/montreal.webp": "f474b5ee3037",
  "assets/stills/monza-1600.webp": "84b48ff61c69",
  "assets/stills/monza.webp": "4580932aa382",
  "assets/stills/mosport-1600.webp": "8ed2743558b3",
  "assets/stills/mosport.webp": "a6460b0092d0",
  "assets/stills/mugello-1600.webp": "4b622fb08b1a",
  "assets/stills/mugello.webp": "653bfe6ebb3d",
  "assets/stills/nurburgring-1600.webp": "e0d57f1329b6",
  "assets/stills/nurburgring.webp": "168c16675507",
  "assets/stills/okayama-1600.webp": "619661a6ed06",
  "assets/stills/okayama.webp": "0a4911189800",
  "assets/stills/paul_ricard-1600.webp": "1ed8e726f43b",
  "assets/stills/paul_ricard.webp": "87c4c062b209",
  "assets/stills/portimao-1600.webp": "21d978d15d8e",
  "assets/stills/portimao.webp": "09d2eb7791e0",
  "assets/stills/qatar-1600.webp": "b6f5f40db6e8",
  "assets/stills/qatar.webp": "ad7842968e2c",
  "assets/stills/redbull-1600.webp": "f9d70b287640",
  "assets/stills/redbull.webp": "84d16017ac74",
  "assets/stills/sepang-1600.webp": "35ddb352e957",
  "assets/stills/sepang.webp": "1d9965f4c6b1",
  "assets/stills/shanghai-1600.webp": "16fb2e963ae7",
  "assets/stills/shanghai.webp": "0c0bb1df02fa",
  "assets/stills/silverstone-1600.webp": "063dd3a2988a",
  "assets/stills/silverstone.webp": "5c229dc17d62",
  "assets/stills/singapore-1600.webp": "9912e0ba6979",
  "assets/stills/singapore.webp": "507f15912590",
  "assets/stills/sochi-1600.webp": "752c4c438f19",
  "assets/stills/sochi.webp": "9e282a2af319",
  "assets/stills/spa-1600.webp": "25e490b8b26b",
  "assets/stills/spa.webp": "b23a736cac23",
  "assets/stills/suzuka-1600.webp": "0db018ee5fa0",
  "assets/stills/suzuka.webp": "6ea335dec25b",
  "assets/stills/vegas-1600.webp": "11ab84944d7a",
  "assets/stills/vegas.webp": "64ddc917b665",
  "assets/stills/watkins_glen-1600.webp": "8cc1f2d976e2",
  "assets/stills/watkins_glen.webp": "f7aa76a1300e",
  "assets/stills/zandvoort-1600.webp": "3989e516ab5f",
  "assets/stills/zandvoort.webp": "64cf55d10ace",
  "assets/stills/zolder-1600.webp": "bbde84767701",
  "assets/stills/zolder.webp": "07169b5ef700",
};
// /@gen-shell:sw-required-lazy
const PACK_MANIFEST_KEY_PREFIX = "assets/pack/manifest.json?b=";
// STILLS AND SFX ARE CONTENT-KEYED (#7076 17e). The page asks for them under bare paths
// (assets/stills/<id>.webp, assets/sfx/*.mp3), and a bare cache-first key kept the first
// bytes it saw for a whole generation; every deploy then re-asked each one with a
// conditional request (carryEntry). ASSET_HASH above (gen-shell, from the files themselves)
// files each under `<path>?v=<12 hex>` instead: a changed file is a new key, fetched once,
// and an unchanged one is carried across deploys by its digest, with no network.
const ASSET_HASHED_PATH = /^assets\/(?:stills|sfx)\/[^/?]+$/;
// The content key a stills or sfx URL is filed under (its query ignored), or null.
function assetHashKey(url) {
  const base = new URL("./", self.location.href).href;
  if (url.origin !== self.location.origin) return null;
  const rel = (url.origin + url.pathname).slice(base.length);
  if (!ASSET_HASHED_PATH.test(rel) || !Object.prototype.hasOwnProperty.call(ASSET_HASH, rel)) return null;
  return base + rel + "?v=" + ASSET_HASH[rel];
}
function isInstallCriticalOptional(u) {
  return /^js\/render\/three\//.test(u) || /^vendor\/three-/.test(u) || u.startsWith(PACK_MANIFEST_KEY_PREFIX);
}
// Default-off / explicit opt-in: still seeded in `optional` when gen-shell
// requires lockstep, but never install-precached. WGX + LAZY_EDITOR / LAZY_XR /
// LAZY_CAM_EDITOR (camera, flyby and lighting panels) are doors a race session
// never opens. The one exception is js/camera/cockpit-class.js: the garage (class
// picker) and a class car's cockpit in a race load it, so it stays install-precached.
// Hand-authored vendors (Rapier, jsQR, trystero) are omitted from the Set
// entirely — same outcome.
function isRuntimeOnlyOptional(u) {
  return /^js\/render\/webgpu\//.test(u)
    || /^js\/editor\//.test(u)
    || /^js\/xr\//.test(u)
    || /^js\/camera\/(tuner-panel|flyby-editor)\.js$/.test(u)
    || u === "js/lighting/tuner-panel.js";
}
// assets/hd/ (#7919 C0): a relative URL or a path. Pure.
function isHdAsset(u) { return /(?:^|\/)assets\/hd\//.test(String(u)); }
// Each Learn lesson has its own index.html; nothing under learn/ ever boots the game as a
// fallback, the extensionless `learn/<slug>/` included (its relative assets 404 under the
// lesson path in the game shell, #10919).
function isLearnPath(pathname) { return /\/learn(?:\/|$)/.test(pathname); }
function isShellDocument(url) {
  if (isLearnPath(url.pathname)) return false;
  return /\/index\.html$/.test(url.pathname) || !/\.[A-Za-z0-9]+$/.test(url.pathname);
}
function isBackgroundOptional(u) {
  return !isInstallCriticalOptional(u) && !isRuntimeOnlyOptional(u);
}

// SCENERY IS PRECACHED BY PLAY, NOT ALL OF IT (#7918 m4, #6609 D2 b). The 52
// js/circuits/scenery/<id>.js closures are ~2.3 MB; a player races a handful.
// The install keeps the default circuit, the cold first-race circuit (monza:
// perf-sw-cache-hit loads it before any recency exists), plus the
// RECENT_CIRCUITS_MAX most recently built ones. Any other closure is
// runtime-cached on first pick (the cache-first miss path) and, offline, that
// circuit builds bare (lazy-bundles ensureScenery). The circuit DEFS
// (js/circuits/<id>.js, ~0.4 MB) stay precached: the build worker imports
// every one of them, and an offline race needs its def. Recency is the SW's
// own record of scenery fetches, kept in META_CACHE, which cacheBuild() reads
// as NaN (never swept, like VOICE_CACHE).
const DEFAULT_CIRCUIT = "bahrain";   // Tracks.LIST[0], the picker's default (service-worker.test.mjs pins it)
const FIRST_RACE_CIRCUIT = "monza";   // cold first race, before recency exists (perf-sw-cache-hit)
const RECENT_CIRCUITS_MAX = 3;
const META_CACHE = CACHE_PREFIX + "meta";
const RECENT_CIRCUITS_URL = "__apex_recent_circuits__";
const SCENERY_PATH = /\/js\/circuits\/scenery\/([a-z][a-z0-9_]*)\.js$/;
function sceneryCircuitId(u) {
  const m = SCENERY_PATH.exec("/" + String(u).replace(/\?.*$/, "").replace(/^\/+/, ""));
  return m ? m[1] : null;
}
async function recentCircuits() {
  try {
    const hit = await caches.match(RECENT_CIRCUITS_URL, { cacheName: META_CACHE });
    const ids = hit ? await hit.json() : [];
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string" && /^[a-z][a-z0-9_]*$/.test(id)).slice(0, RECENT_CIRCUITS_MAX) : [];
  } catch (_) { return []; }
}
// Serialized: two scenery fetches in one session must not race read-modify-write.
let _recentWrite = Promise.resolve();
function noteRecentCircuit(id) {
  _recentWrite = _recentWrite.then(async () => {
    const ids = await recentCircuits();
    if (ids[0] === id) return;
    const next = [id, ...ids.filter((x) => x !== id)].slice(0, RECENT_CIRCUITS_MAX);
    const cache = await caches.open(META_CACHE);
    await cache.put(RECENT_CIRCUITS_URL, new Response(JSON.stringify(next), { headers: { "Content-Type": "application/json" } }));
  }).catch(noteCacheWriteFail);
  return _recentWrite;
}

// KILL SWITCH. A deploy whose version.json carries `"swKill": true` retires
// this worker: on the next version.json it sees (the page's boot guard and
// UpdateCheck read it on every launch and foreground) it unregisters itself and
// deletes every apex26-* cache, voice included; a fresh install under the flag
// refuses to install, so the re-registration the shell makes is a no-op. Remove
// the flag in a later deploy and the next launch installs normally. Only a
// worker that already has this code can honour it.
let _killed = false;
const isKillFlag = (v) => !!(v && v.swKill === true);
async function killWorker() {
  if (_killed) return;
  _killed = true;
  swLog("warn", "kill switch: version.json asked this worker to retire; unregistering and clearing caches");
  try { if (self.registration && typeof self.registration.unregister === "function") await self.registration.unregister(); }
  catch (e) { swLog("warn", "kill switch: unregister failed: " + errMsg(e)); }
  const names = (await caches.keys()).filter((n) => n.startsWith(CACHE_PREFIX));
  await Promise.all(names.map((n) => caches.delete(n)));
  invalidateCacheOrder();
}

let _cacheNamePromise = null;
// The RESOLVED name, readable without awaiting: cache matching must never wait
// on a version.json round trip (offline, that fetch can hang for as long as the
// link does), so it prefers the current generation only once it is known.
let _cacheNameKnown = null;
function currentCacheName() {
  if (_cacheNamePromise) return _cacheNamePromise;
  _cacheNamePromise = readShellFile("version.json", (r) => r.json(), "Unable to read the deployed build")
    .then(({ body: v }) => {
      if (isKillFlag(v)) throw Object.assign(new Error("Service worker retired by version.json swKill"), { swKill: true });
      const build = Number(v && v.build);
      if (!Number.isSafeInteger(build) || build <= 0) throw new Error("Invalid deployed build");
      _cacheNameKnown = CACHE_PREFIX + build;
      return _cacheNameKnown;
    })
    .catch((e) => {
      // Never memoize a rejection: one offline/failed read poisoned the name
      // for the worker's whole lifetime, and the cache-first branch then
      // returned Response.error() even when the network response was fine.
      _cacheNamePromise = null;
      throw e;
    });
  return _cacheNamePromise;
}

function parseLazyVersions(html) {
  const lazyV = new Map();
  try {
    const block = html.match(/<script type="application\/json" id="apex-lazy-v">([\s\S]*?)<\/script>/);
    const parsed = block ? JSON.parse(block[1]) : null;
    if (parsed && typeof parsed === "object") {
      for (const [k, v] of Object.entries(parsed)) if (typeof v === "string" && /^[0-9a-f]{12}$/.test(v)) lazyV.set(k, v);
    }
  } catch (_) { /* malformed: build-keyed */ }
  return lazyV;
}

// Standalone lessons (Telemetry Detective, the Aero lab) load these scripts through stable URLs.
// Reuse the active shell's pinned bytes instead of precaching another copy.
const LEARN_SCRIPTS = ["js/core/mat4.js", "js/physics/consts.js", "js/data/telemetry-model.js"];
async function matchLearnScript(url) {
  if (url.search) return undefined;
  const path = LEARN_SCRIPTS.find((p) => url.href === new URL(p, self.location.href).href);
  if (!path) return undefined;
  const shell = await matchPreferCurrent("index.html");
  if (!shell) return undefined;
  const html = await shell.text();
  // A bundled deploy (#11105) tags js/bundle/shell-<n>.js, not the eager file: its key is in the lazy map then,
  // or, for a file the map does not name, the build (precacheAssetLists seeds consts.js that way).
  const version = html.split('src="' + path + "?v=")[1]?.split('"')[0] || parseLazyVersions(html).get(path) ||
    /<meta name="apex-build" content="(\d+)"/.exec(html)?.[1];
  if (!version) return undefined;
  const pinned = new URL(url.href);
  pinned.searchParams.set("v", version);
  return matchPreferCurrent(pinned.href);
}

// WORKER → PAGE LOG CHANNEL. `Log` (js/core/log.js) does not exist in the
// worker, so the rare failures worth a trace are posted to every same-origin
// window as { type: "apex-sw-log", level, msg } and index.html's SW listener
// forwards them to Log under "sw". Lifecycle only (install, activate, the
// stale sweep) plus ONE cache-write failure per worker — never a message per
// fetch, and a rejected network fetch (offline) is expected, so never logged.
// Fire-and-forget: it can never reject or delay the event it reports on.
function swLog(level, msg) {
  try {
    const cl = self.clients;
    if (!cl || typeof cl.matchAll !== "function") return;
    Promise.resolve(cl.matchAll({ includeUncontrolled: true, type: "window" })).then((list) => {
      for (const c of list || []) {
        try { c.postMessage({ type: "apex-sw-log", level, msg: String(msg) }); } catch (_) { /* closed client */ }
      }
    }, () => {});
  } catch (_) { /* logging must never break the worker */ }
}
const errMsg = (e) => (e && e.message) || String(e);
// Runtime cache writes fail in bulk when they fail at all (quota, a
// deploy-window version.json miss), so only the FIRST one per worker is posted.
let _cacheWriteFails = 0;
function noteCacheWriteFail(e) {
  if (++_cacheWriteFails === 1) swLog("warn", "cache write failed: " + errMsg(e) + " (later failures in this worker are not reported)");
}

// The build number an apex26-<n> cache belongs to, or NaN for any other name.
function cacheBuild(name) {
  if (typeof name !== "string" || !name.startsWith(CACHE_PREFIX)) return NaN;
  const n = Number(name.slice(CACHE_PREFIX.length));
  return Number.isSafeInteger(n) && n > 0 ? n : NaN;
}

// CURRENT GENERATION FIRST. `caches.match()` walks every cache in CREATION
// order, so while two generations coexist — `activate` is the only sweep, and
// a fetch can open a cache under a NEWER build's name mid-deploy (the worker
// reads version.json lazily) — an unversioned key (index.html, version.json,
// the path-pinned fonts) was answered from the OLDEST build's copy. The known
// current name is searched first, then every other apex26 generation newest
// first, then anything else, which is `caches.match()`'s own last resort.
// Per-cache matches use the `cacheName` option, so a lookup never CREATES a
// cache the way `caches.open()` would.
//
// THE ORDER IS COMPUTED ONCE PER WORKER, not per request: `caches.keys()` plus
// two marker lookups per generation ran on EVERY cache-first fetch — a boot's
// ~300 script requests paid for ~300 identical sorts. The order changes only
// when this worker changes the cache set or a marker (install, activate, the
// sweep, a fetch opening a generation it has not seen) or learns the current
// name, so `_cacheOrder` is keyed on `_cacheNameKnown` and dropped by
// invalidateCacheOrder() at exactly those points. A cache another worker
// creates later is still reached: a miss across the ordered list falls back to
// `caches.match()`'s own all-caches walk, so a stale order costs preference,
// never a hit.
let _cacheOrder = null;   // { current, names: string[] | null, promise }
function invalidateCacheOrder() { _cacheOrder = null; }
async function computeCacheOrder(current) {
  const names = await caches.keys();
  // A FINISHED install outranks a newer name: a fetch mid-deploy opens the next
  // build's cache and writes its shell before that build installs, and an app
  // closed then and relaunched offline got the new shell with none of its lazy
  // `?v=<new>` payloads — while the previous, complete generation sat unused.
  const done = new Map();
  await Promise.all(names.map(async (n) => {
    let d = 0;
    try {
      if (await caches.match(INSTALL_SETTLED_URL, { cacheName: n })) d = 2;
      else if (await caches.match(INSTALL_COMPLETE_URL, { cacheName: n })) d = 1;
    } catch (_) { /* unreadable: rank it last */ }
    done.set(n, d);
  }));
  const rank = (n) => (n === current ? Infinity : (cacheBuild(n) || 0));
  return names.slice().sort((a, b) => (done.get(b) - done.get(a)) || (rank(b) - rank(a)));
}
function cacheOrder() {
  const current = _cacheNameKnown;
  if (_cacheOrder && _cacheOrder.current === current) return _cacheOrder.promise;
  const memo = { current, names: null, promise: null };
  memo.promise = computeCacheOrder(current).then(
    (names) => { memo.names = names; return names; },
    (e) => { if (_cacheOrder === memo) _cacheOrder = null; throw e; });   // never memoize a rejection
  _cacheOrder = memo;
  return memo.promise;
}
// caches.open() CREATES a missing cache, so opening a name the memoised order
// has not seen changes the cache set: drop the order before it is written to.
async function openCache(name) {
  const known = _cacheOrder && _cacheOrder.names;
  if (!known || !known.includes(name)) invalidateCacheOrder();
  return caches.open(name);
}
// A RUNTIME PUT NEVER CREATES A GENERATION (#7918 m7, #7492 P1). An old worker that has
// read a newer version.json used to open apex26-<N+1> for its runtime puts before that
// build installed: an orphan whenever the install never ran, and a marker-less cache
// shellAtLeast() and the sweep had to reason about. A worker writes its OWN build's
// generation (registered as sw.js?v=<build>; an evicted one is re-created and repaired,
// #6629), or one an install already made; a newer one is skipped and the page keeps its
// response. A registration URL without a build keeps the old rule. null: no write.
async function runtimeCache() {
  const name = await currentCacheName();
  const own = ownBuild();
  if (Number.isSafeInteger(own) && own > 0 && cacheBuild(name) > own && !(await caches.keys()).includes(name)) return null;
  return openCache(name);
}
// `found`, when given, learns the name of the ordered cache that answered (promoteHit).
async function matchPreferCurrent(req, accept, found) {
  let ordered;
  try { ordered = await cacheOrder(); } catch (_) { ordered = []; }
  for (const name of ordered) {
    // A rejected match must not reject respondWith while the network is up (#9136 M2, sibling of #6633 L4).
    let hit;
    try { hit = await caches.match(req, { cacheName: name }); } catch (_) { continue; }
    if (hit && (!accept || await accept(hit))) {
      if (found) found.name = name;
      return hit;
    }
  }
  try {
    // A different worker may have created a new generation since the order was
    // memoised: walk only the names the loop above did not try (#13091 R5; an
    // all-cache caches.match re-searched every one of them), and a rejected legacy
    // entry can mask that new hit in an all-cache lookup.
    for (const name of await caches.keys()) {
      if (ordered.includes(name)) continue;
      let hit;
      try { hit = await caches.match(req, { cacheName: name }); } catch (_) { continue; }
      if (hit && (!accept || await accept(hit))) return hit;
    }
  } catch (_) { /* cache unavailable: let the caller use the network */ }
}

// THE CACHED SHELL, ONLY WHEN IT IS AT LEAST BUILD `b`: the first generation
// in cacheOrder() holding an index.html of build >= b — a shell is only ever
// written into its own build's cache, so the cache name IS its build. The
// order is settled-first, so an older settled shell is skipped, not returned
// as a miss, when a newer unsettled cache already holds a qualifying shell
// (#3284). None (or only unnumbered caches) → undefined: a `?b=` bust newer
// than anything cached must never be answered by a stale shell, because the
// boot guard's one-shot sessionStorage key blocks a retry.
async function shellAtLeast(b) {
  const want = Number(b);
  if (!Number.isFinite(want)) return undefined;
  let ordered;
  try { ordered = await cacheOrder(); } catch (_) { return undefined; }
  for (const name of ordered) {
    if (!(cacheBuild(name) >= want)) continue;
    // A rejected match must not reject respondWith: fall through to the network, then bustFallback (#7497 row 2).
    let hit;
    try { hit = await caches.match("index.html", { cacheName: name }); } catch (_) { return undefined; }
    if (hit) return hit;
  }
  return undefined;
}

// A `?b=` BUST THE NETWORK COULD NOT ANSWER, with no shell at or above b cached
// (#6627). Response.error() left the installed iOS app on an error page with no
// URL bar or reload: the player had to kill it. The callers spend their one-shot
// sessionStorage key before navigating, so no answer here can loop. Never the
// stale shell itself under the bust URL (#3284's rule): a tiny page that
// replaces the location with the same address minus `b` (other query params and
// the #fragment kept, as the boot guard and UpdateCheck.apply keep them), a
// plain navigation that tries the network once more and falls back to the
// cached shell, whose next foreground update check retries the build. The meta
// refresh is the no-script fallback. No cached shell at all → undefined.
async function bustFallback(url) {
  try { if (!(await matchPreferCurrent("index.html"))) return undefined; } catch (_) { return undefined; }
  const target = new URL(url.href);
  target.searchParams.delete("b");
  target.hash = "";
  const to = target.href;
  const attr = to.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const js = JSON.stringify(to).replace(/</g, "\\u003c");
  return new Response('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="1;url=' + attr + '"><title>Apex 26</title>'
    + "<script>location.replace(" + js + " + location.hash)</script>",
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

// OPPORTUNISTIC SWEEP. `activate` deletes older generations once, but a worker
// that outlives a deploy — or a fetch that opened a newer build's cache before
// that build's worker installed — leaves stale apex26-* caches behind until
// the next activate. Swept from the fetch path under the same rules `activate`
// keeps:
//   - only when the CURRENT generation finished its install (never strand a
//     client on an incomplete cache — the test holds activate to that too), and
//   - generations OLDER than the current one (never the single prior SETTLED
//     generation while a window client remains — #2194 lazy ?v= keys), and
//   - NEWER generations only when nothing can still own them (#6633 L6): a
//     partial cache a killed install left, or a rolled-back deploy's. Those
//     stayed forever, ranked, and shellAtLeast could serve them. A worker whose
//     memoised name is stale must never delete the newer cache the next worker
//     is installing into, so newerSweepable() requires this worker to BE the
//     current build's, active, with no worker installing or waiting.
// A sweep that had to KEEP that predecessor (a window was still open) does not
// latch done. Asset fetches stay quiet; the next navigation rechecks. Once
// matchAll is empty the predecessor goes. Latching done on the first sweep
// left that generation on disk for the rest of the worker's life, which is
// the common case: the first fetch happens while the tab that installed it
// is still open.
let _sweepDone = false, _sweepHeld = false;
// ONE SWEEP IN FLIGHT (#11300 H3): activate and the fetch path share this promise, so a fetch landing while
// activate sweeps joins that sweep instead of walking caches.keys() and deleting the same names again.
let _sweepRun = null;
function runSweep() {
  if (!_sweepRun) _sweepRun = sweepStaleCaches().finally(() => { _sweepRun = null; });
  return _sweepRun;
}
// Read after caches.keys(): a newer cache in that list was created by an install
// that is still `installing`, then `waiting`, then `active`, so a registration
// that shows none of those for anyone but this worker proves it is orphaned.
// An unknown registration (none exposed) keeps everything.
function newerSweepable(build) {
  if (ownBuild() !== build) return false;
  const reg = self.registration;
  if (!reg || reg.installing || reg.waiting) return false;
  return !reg.active || reg.active.scriptURL === self.location.href;
}
async function sweepStaleCaches() {
  const name = _cacheNameKnown;
  const build = cacheBuild(name);
  if (!(build > 0)) return;
  const keys = await caches.keys();
  if (!keys.includes(name)) return;
  // SETTLED, not just complete: the complete marker lands before the optional
  // pool, and an OLD active worker that has learned the new name would sweep its
  // own cache while the new install is still seeding (an old-shell tab offline
  // then lost its lazy ?v=<old> assets).
  if (!(await caches.match(INSTALL_SETTLED_URL, { cacheName: name }))) return;
  // #2194: an old tab still runs the previous shell after activate; its lazy
  // non-script fetches keep the booted ?v= keys. Keep exactly one prior SETTLED
  // generation while any window client remains (closed tabs → matchAll is
  // empty and the predecessor can go). Published build numbers can skip;
  // choose the newest settled generation actually present on this device.
  let prevName = null;
  const older = keys.filter((k) => cacheBuild(k) > 0 && cacheBuild(k) < build)
    .sort((a, b) => cacheBuild(b) - cacheBuild(a));
  for (const k of older) {
    if (await caches.match(INSTALL_SETTLED_URL, { cacheName: k })) { prevName = k; break; }
  }
  let retainPrev = false;
  if (prevName) {
    const cl = self.clients;
    if (cl && typeof cl.matchAll === "function") {
      const list = await cl.matchAll({ includeUncontrolled: true, type: "window" });
      retainPrev = list.length > 0;
    } else retainPrev = true;
  }
  const sweepNewer = keys.some((k) => cacheBuild(k) > build) && newerSweepable(build);
  const stale = keys.filter((k) => {
    const b = cacheBuild(k);
    if (b > build) return sweepNewer;
    if (!(b > 0 && b < build)) return false;
    if (retainPrev && k === prevName) return false;
    return true;
  });
  // #14977: SETTLED does not prove the optional pool landed (a full disk refuses those puts
  // and the install still settles), so the last good copies are not deleted with their cache.
  const rescue = await rescueOptional(name, build, stale.filter((k) => cacheBuild(k) < build), retainPrev ? prevName : null);
  const doomed = stale.filter((k) => !rescue.has(k));
  await Promise.all(doomed.map((k) => caches.delete(k)));
  if (doomed.length) invalidateCacheOrder();
  // Held, not done: a later navigation retries once the windows are gone (or, for a
  // rescue, once the deletes above freed the room to copy the files across).
  // Done: nothing older remains that a closed tab would still need.
  if (retainPrev || rescue.size) _sweepHeld = true;
  else { _sweepHeld = false; _sweepDone = true; }
}
// OPTIONAL FILES THE CURRENT GENERATION LACKS ARE COPIED ACROSS BEFORE THEIR CACHE GOES (#14977).
// Install swallows a refused optional put (reuseFirstGood, cacheOptionalAsset) and settles anyway;
// the sweep then deleted the only copy of a file that worked offline before the update. Only keys
// that name their bytes are rescued (`?v=<12 hex>`, path-pinned): an old copy of a bare key is the
// old deploy's file. Each such key the status record lists but the generation lacks is copied
// again (the verified reuse install runs). For one that still cannot be written, the newest
// doomed cache holding it is PRUNED to those keys, which frees the room, and the copy is tried
// once more; a cache whose keys are still not across is returned, to be kept for a held retry.
// `held` (the predecessor an open window retains) already answers for a key it holds.
// A read that throws skips its key: the sweep must still delete on failing storage.
async function rescueOptional(name, build, older, held) {
  const keep = new Set(), need = new Map();
  if (!older.length) return keep;
  let cache = null, record = null;
  try { cache = await openCache(name); record = await offlineRecord(cache, build); } catch (_) { /* unreadable: nothing to rescue */ }
  if (!record) return keep;
  const copy = async (u) => await reuseHashed(cache, u, name) || await reusePinned(cache, u, name);
  const byAge = older.slice().sort((a, b) => cacheBuild(b) - cacheBuild(a));
  await pooled(record.optional.filter((u) => /\?v=[0-9a-f]{12}$/.test(u) || PATH_PINNED.test(u)), 4, async (u) => {
    try {
      if (await cache.match(u) || await copy(u) || (held && await caches.match(u, { cacheName: held }))) return;
      for (const k of byAge) {
        if (await caches.match(u, { cacheName: k })) { need.set(k, (need.get(k) || []).concat(u)); return; }
      }
    } catch (_) { /* this key cannot be read */ }
  });
  for (const [k, urls] of need) {
    try {
      const old = await openCache(k), wanted = new Set(urls.map((u) => new URL(u, self.location.href).href));
      await Promise.all((await old.keys()).filter((r) => !wanted.has(r.url)).map((r) => old.delete(r)));
      let left = 0;
      for (const u of urls) if (!(await copy(u))) left++;
      if (left) keep.add(k);
    } catch (_) { keep.add(k); }
  }
  if (keep.size) swLog("warn", "sweep kept " + [...keep].join(", ") + ": optional files could not be copied into " + name);
  return keep;
}
function maybeSweep(event, navigate) {
  if (_sweepDone || _sweepRun || !_cacheNameKnown) return;
  // The predecessor is retained for an open window. Recheck on navigation
  // only — an asset fetch must not walk caches.keys() again.
  if (_sweepHeld && !navigate) return;
  event.waitUntil(runSweep().catch((e) => { swLog("warn", "stale-cache sweep failed: " + errMsg(e)); }));
}

// Parse the shell's own tags so the precache lists cannot drift from what
// index.html actually loads. The shell and executable styles/scripts are
// essential; metadata and icons improve the install but are best-effort.
async function precacheAssetLists() {
  const essential = new Set(["./", "index.html", "version.json"]);
  // Vendored three.js (TLX backend) is fetched by DYNAMIC import() through the
  // inline importmap, so the tag parser below never sees it.
  const optional = new Set(["manifest.json",
    // All declared install icons must work offline even though only the 180px
    // browser favicon is linked from index.html and visible to the tag parser.
    "icons/icon-180.png",
    "icons/icon-192.png",
    "icons/icon-512.png",
    "icons/icon-maskable-512.png",
    // The shortcuts in manifest.json share this 96px icon, including Thumb
    // trainer. The OS usually fetches it at install, but an
    // offline re-open of the installed app still asks the SW for it (audit4 L7).
    "icons/shortcut-96.png",
    // In-game APP ICON picker sets (appearance-opts.js).
    ...["A", "B", "C", "D", "E", "F"].flatMap((s) => ["icons/shortcuts/" + s + "/favicon-32.png", "icons/shortcuts/" + s + "/apple-touch-180.png"]),
    // The vendored three.js island TLX imports at runtime. Hand-authored
    // because it is reached through the importmap, not a <script> tag, so
    // the parser below cannot see it. OPTIONAL: an install must not fail
    // over a backend most sessions never select.
    "vendor/three-0.187.0/three.webgpu.min.js",
    "vendor/three-0.187.0/three.core.min.js",
    "vendor/three-0.187.0/three.tsl.min.js",
    // jsQR / Rapier / trystero are NOT install-precached. Each is default-off
    // or path-only (QR scan, apex26.debris==="1", room code): ~2.5 MB that a
    // title/garage/race session never needs. Fetch-miss still cache.put on
    // first use (same as LAZY_AGENT). debris-world degrades to "no side world"
    // when Rapier is absent; scan/room code load on demand.
    // Self-hosted fonts (referenced from css/tokens.css @font-face, so the tag
    // parser below never sees them). Immutable vendored assets — no ?v=. Seeded
    // as OPTIONAL: font-display:swap means a missed precache just falls back to
    // the system stack, so an install must not fail if one is unreachable.
    "assets/fonts/titillium-web-latin-400-normal.woff2",
    "assets/fonts/titillium-web-latin-600-normal.woff2",
    "assets/fonts/titillium-web-latin-700-normal.woff2",
    "assets/fonts/titillium-web-latin-700-italic.woff2",
    "assets/fonts/barlow-condensed-latin-600-normal.woff2",
    "assets/fonts/barlow-condensed-latin-700-normal.woff2",
    "assets/fonts/saira-apex26-800-italic.woff2",
    // @gen-shell:sw-optional
    // ROOT PAGES — answered offline under their own URL, never by the game shell
    "controller.html",
    "overlay.html",
    "cockpit-view.html",
    // Companion-page scripts outside the game shell (controller.html, overlay.html)
    "js/ui/companion-return.js",
    "js/overlay/render.js",
    // DEFERRED renderer backends (no <script> tag; injected on opt-in)
    "js/render/glx/shaders/glsl-chunks.js",
    "js/render/glx/shaders/glsl-lit.js",
    "js/render/glx/shaders/glsl-sky.js",
    "js/render/glx/shaders/glsl-fx.js",
    "js/render/glx/shaders/glsl-post.js",
    "js/render/glx/post.js",
    "js/render/glx/shadow.js",
    "js/render/glx/chunked.js",
    "js/render/glx/soft.js",
    "js/render/glx/materials.js",
    "js/render/glx/gpu-timer.js",
    "js/render/glx/texledger.js",
    "js/render/shared/lod-select.js",
    "js/render/glx/glx.js",
    "js/render/webgpu/wgsl-chunks.js",
    "js/render/webgpu/wgsl-post.js",
    "js/render/webgpu/wgsl-fx.js",
    "js/render/webgpu/wgx-shadow.js",
    "js/render/webgpu/wgx-chunked.js",
    "js/render/webgpu/wgx-post.js",
    "js/render/webgpu/wgx-roadlut.js",
    "js/render/webgpu/wgx-debug-labels.js",
    "js/render/webgpu/wgx.js",
    "js/render/shared/soft-waiters.js",
    "js/render/three/tsl-chunks.js",
    "js/render/three/tsl-viewport.js",
    "js/render/three/tsl-carsurf.js",
    "js/render/three/tsl-lamp-grid.js",
    "js/render/three/tsl-road-marks.js",
    "js/render/three/tsl-pbr.js",
    "js/render/shared/lamp-streak.js",
    "js/render/three/tsl-lit.js",
    "js/render/three/tsl-sky.js",
    "js/render/three/tsl-fx.js",
    "js/render/three/tsl-gi.js",
    "js/render/three/tsl-post.js",
    "js/render/three/tsl-aa.js",
    "js/render/three/tlx-util.js",
    "js/render/three/tlx-shadow-math.js",
    "js/render/three/tlx-shadow.js",
    "js/render/three/tlx-chunked.js",
    "js/render/three/tlx-post-discard.js",
    "js/render/three/tlx-post.js",
    "js/render/three/tlx-mem.js",
    "js/render/three/tlx-mirror-release.js",
    "js/render/three/tlx-texpool.js",
    "js/render/three/tlx-texhandle.js",
    "js/render/three/tlx-mirror.js",
    "js/render/three/tlx-matpack.js",
    "js/render/three/tlx-xr.js",
    "js/render/three/tlx-debug.js",
    "js/render/three/tlx-warmprobe.js",
    "js/render/three/tlx-softblit.js",
    "js/render/three/tlx.js",
    // LAZY_RACE — race payload every race needs
    "js/data/garage-entrance-motion.js",
    "js/garage/entrance-motion.js",
    "js/lighting/presets.js",
    "js/garage/garage-data.js",
    "js/garage/scene-moods.js",
    "js/garage/arrival-rows.js",
    "js/garage/crew-service.js",
    "js/garage/hi-prims.js",
    // LAZY_RACE_SESSION — pit/radio/reliability behind startRace (title boots stub)
    "js/fx/visor-optics-light.js",
    "js/fx/visor-optics-port.js",
    "js/fx/visor-optics.js",
    "js/fx/visor-grime.js",
    "js/fx/snow.js",
    "js/input/touch-button-actions.js",
    "js/input/adaptive-assists.js",
    "js/data/garage-departure-motion.js",
    "js/garage/departure-wheels.js",
    "js/race/reliability.js",
    "js/core/sim-state.js",
    "js/race/damage.js",
    "js/race/damage-handling.js",
    "js/race/duel.js",
    "js/race/last-out.js",
    "js/race/session-records.js",
    "js/race/pit-geom.js",
    "js/race/session-kind.js",
    "js/physics/ai-pitwall.js",
    "js/race/pit-strategy.js",
    "js/race/pit-lane.js",
    "js/race/engineer.js",
    "js/race/rubber-level.js",
    "js/race/pit-delta.js",
    "js/career/rival-heat.js",
    "js/race/radio-lines.js",
    "js/race/race-facts.js",
    "js/race/spotter.js",
    "js/race/race-radio.js",
    "js/race/start-lights.js",
    "js/race/marshal-panels.js",
    "js/race/flying-start.js",
    "js/race/lap-retry.js",
    "js/race/jump-start-penalty.js",
    "js/lighting/sunset-progress.js",
    "js/camera/extra-rigs.js",
    "js/camera/trackside.js",
    "js/camera/cam-avoid.js",
    "js/camera/look-apex.js",
    "js/camera/feel-fx.js",
    "js/ui/podium-beat.js",
    "js/race/podium-beat.js",
    "js/race/parc-ferme.js",
    "js/race/cooldown-lap.js",
    "js/race/ceremony.js",
    "js/race/stopped-cars.js",
    "js/race/retired-card.js",
    "js/race/race-insights.js",
    "js/race/coach-tips.js",
    "js/race/coach-lap-tracker.js",
    "js/race/driving-coach.js",
    "js/ui/hud-inputs.js",
    // LAZY_TRACK_BUILD — scenery toolkit behind ensureScenery / first Tracks.build
    "js/render/shared/mesh-detail-subdivide.js",
    "js/render/shared/mesh-detail.js",
    "js/track/scenery/graph.js",
    "js/track/scenery/geo-buffers.js",
    "js/track/scenery/models.js",
    "js/track/scenery/themes.js",
    "js/track/scenery/landmark-kit.js",
    "js/track/scenery/circuit-kit.js",
    "js/track/core/hidden-faces.js",
    "js/track/core/terrain-query.js",
    "js/track/core/build-run.js",
    "js/track/core/start-line.js",
    "js/track/core/pit-mesh.js",
    "js/track/scenery/landforms.js",
    "js/track/scenery/nature.js",
    "js/track/scenery/stands.js",
    "js/track/scenery/structures.js",
    "js/track/scenery/facade.js",
    "js/track/scenery/city.js",
    "js/track/scenery/identity.js",
    "js/track/scenery/pit-bays.js",
    "js/track/scenery/pits.js",
    "js/track/scenery/venue.js",
    "js/track/scenery/guards.js",
    "js/track/scenery/api-wrap.js",
    "js/track/scenery/region.js",
    "js/track/scenery/detail.js",
    "js/track/scenery/cell-grid.js",
    "js/track/scenery/lamps.js",
    "js/track/scenery/festive-lights.js",
    "js/track/scenery/water.js",
    "js/track/scenery/baked-models.js",
    "js/track/scenery/ad-graphics.js",
    "js/track/scenery/build-props.js",
    "js/camera/flyby-shots-data.js",
    "js/camera/flyby-marks.js",
    "js/camera/flyby-seq.js",
    // LAZY_GARAGE_EXTERIOR — optional selected-circuit pit slice
    "js/garage/exterior-geometry.js",
    "js/garage/exterior.js",
    // LAZY_AUDIO — engine/panel/voice behind first sound gesture or race start
    "js/audio/signal.js",
    "js/audio/soundtrack.js",
    "js/audio/race-mix-audition.js",
    "js/audio/radio-fx.js",
    "js/audio/tone-model.js",
    "js/audio/ers-layer.js",
    "js/audio/kerb-rumble.js",
    "js/audio/mix-duck.js",
    "js/audio/audio-session-policy.js",
    "js/audio/cues.js",
    "js/audio/tunnel-send.js",
    "js/audio/venue.js",
    "js/audio/engine-ctx.js",
    "js/audio/engine.js",
    "js/audio/music-db.js",
    "js/audio/music-lib.js",
    "js/audio/spotify-auth.js",
    "js/audio/spotify.js",
    "js/audio/rivals.js",
    "js/audio/crowd.js",
    "js/audio/car-sfx.js",
    "js/audio/voice-pack.js",
    "js/audio/battle-earcon.js",
    "js/audio/radio-squelch.js",
    "js/audio/radio-voice.js",
    "js/data/circuit-lore.js",
    "js/audio/announcer-recorded.js",
    "js/audio/announcer-script.js",
    "js/audio/announcer.js",
    "js/audio/panel-tone.js",
    "js/audio/panel.js",
    "js/audio/driving-cues.js",
    // LAZY_WORKER — worker entry scripts (new Worker, never a page tag)
    "js/track/build-worker.js",
    "js/workers/bitmap-decode-worker.js",
    // LAZY_CIRCUIT + LAZY_SCENERY — per-circuit payload; a miss builds a bare/meta circuit offline
    "js/circuits/bahrain.js",
    "js/circuits/monaco.js",
    "js/circuits/silverstone.js",
    "js/circuits/spa.js",
    "js/circuits/monza.js",
    "js/circuits/suzuka.js",
    "js/circuits/singapore.js",
    "js/circuits/cota.js",
    "js/circuits/interlagos.js",
    "js/circuits/vegas.js",
    "js/circuits/madrid.js",
    "js/circuits/zandvoort.js",
    "js/circuits/jeddah.js",
    "js/circuits/albert_park.js",
    "js/circuits/shanghai.js",
    "js/circuits/miami.js",
    "js/circuits/imola.js",
    "js/circuits/montreal.js",
    "js/circuits/redbull.js",
    "js/circuits/hungaroring.js",
    "js/circuits/baku.js",
    "js/circuits/mexico.js",
    "js/circuits/qatar.js",
    "js/circuits/abudhabi.js",
    "js/circuits/hockenheim.js",
    "js/circuits/nurburgring.js",
    "js/circuits/catalunya.js",
    "js/circuits/sepang.js",
    "js/circuits/istanbul.js",
    "js/circuits/paul_ricard.js",
    "js/circuits/portimao.js",
    "js/circuits/sochi.js",
    "js/circuits/mugello.js",
    "js/circuits/magny_cours.js",
    "js/circuits/estoril.js",
    "js/circuits/kyalami.js",
    "js/circuits/watkins_glen.js",
    "js/circuits/indianapolis.js",
    "js/circuits/buenos_aires.js",
    "js/circuits/jacarepagua.js",
    "js/circuits/fuji.js",
    "js/circuits/okayama.js",
    "js/circuits/korea.js",
    "js/circuits/jerez.js",
    "js/circuits/donington.js",
    "js/circuits/anderstorp.js",
    "js/circuits/brands_hatch.js",
    "js/circuits/zolder.js",
    "js/circuits/dijon.js",
    "js/circuits/buddh.js",
    "js/circuits/mont_tremblant.js",
    "js/circuits/mosport.js",
    "js/circuits/scenery/bahrain.js",
    "js/circuits/scenery/monaco.js",
    "js/circuits/scenery/silverstone.js",
    "js/circuits/scenery/spa.js",
    "js/circuits/scenery/monza.js",
    "js/circuits/scenery/suzuka.js",
    "js/circuits/scenery/singapore.js",
    "js/circuits/scenery/cota.js",
    "js/circuits/scenery/interlagos.js",
    "js/circuits/scenery/vegas.js",
    "js/circuits/scenery/madrid.js",
    "js/circuits/scenery/zandvoort.js",
    "js/circuits/scenery/jeddah.js",
    "js/circuits/scenery/albert_park.js",
    "js/circuits/scenery/shanghai.js",
    "js/circuits/scenery/miami.js",
    "js/circuits/scenery/imola.js",
    "js/circuits/scenery/montreal.js",
    "js/circuits/scenery/redbull.js",
    "js/circuits/scenery/hungaroring.js",
    "js/circuits/scenery/baku.js",
    "js/circuits/scenery/mexico.js",
    "js/circuits/scenery/qatar.js",
    "js/circuits/scenery/abudhabi.js",
    "js/circuits/scenery/hockenheim.js",
    "js/circuits/scenery/nurburgring.js",
    "js/circuits/scenery/catalunya.js",
    "js/circuits/scenery/sepang.js",
    "js/circuits/scenery/istanbul.js",
    "js/circuits/scenery/paul_ricard.js",
    "js/circuits/scenery/portimao.js",
    "js/circuits/scenery/sochi.js",
    "js/circuits/scenery/mugello.js",
    "js/circuits/scenery/magny_cours.js",
    "js/circuits/scenery/estoril.js",
    "js/circuits/scenery/kyalami.js",
    "js/circuits/scenery/watkins_glen.js",
    "js/circuits/scenery/indianapolis.js",
    "js/circuits/scenery/buenos_aires.js",
    "js/circuits/scenery/jacarepagua.js",
    "js/circuits/scenery/fuji.js",
    "js/circuits/scenery/okayama.js",
    "js/circuits/scenery/korea.js",
    "js/circuits/scenery/jerez.js",
    "js/circuits/scenery/donington.js",
    "js/circuits/scenery/anderstorp.js",
    "js/circuits/scenery/brands_hatch.js",
    "js/circuits/scenery/zolder.js",
    "js/circuits/scenery/dijon.js",
    "js/circuits/scenery/buddh.js",
    "js/circuits/scenery/mont_tremblant.js",
    "js/circuits/scenery/mosport.js",
    // LAZY_DATA — the data hub bundle behind the DATA button
    "js/data/tab-utils.js",
    "js/data/api-transport.js",
    "js/data/api.js",
    "js/data/telemetry-context.js",
    "js/data/telemetry-replay.js",
    "js/data/telemetry-model.js",
    "js/data/telemetry-render.js",
    "js/data/telemetry-player.js",
    "js/data/telemetry-view.js",
    "js/data/telemetry.js",
    "js/data/trace-store.js",
    "js/data/export.js",
    "js/data/schedule.js",
    "js/data/ics.js",
    "js/data/standings.js",
    "js/data/results.js",
    "js/data/live.js",
    "js/data/real-race-script.js",
    "js/data/real-race-fetch.js",
    "js/data/real-race-tab.js",
    "js/data/session-select.js",
    "js/data/hub.js",
    // LAZY_NET — the multiplayer stack behind VS FRIEND
    "js/net/bytes.js",
    "js/net/nostr.js",
    "js/net/rendezvous.js",
    "js/net/sdp.js",
    "js/net/qr.js",
    "js/net/scan.js",
    "js/net/ice.js",
    "js/net/transport.js",
    "js/net/transport-rtc.js",
    "js/net/handshake.js",
    "js/net/lobby-codes.js",
    "js/net/lobby-roster.js",
    "js/net/lobby-settings.js",
    "js/net/interp.js",
    "js/net/snapshot.js",
    "js/net/wire-schema.js",
    "js/net/session.js",
    "js/net/quali-wire.js",
    "js/net/strategy-wire.js",
    "js/net/spectate.js",
    "js/net/netplay.js",
    "js/net/lobby.js",
    "js/input/phone-pad-codec.js",
    "js/ui/touch-button-settings.js",
    "js/input/phone-pad-page.js",
    "js/input/phone-pad.js",
    "js/net/phone-pairing-ui.js",
    // LAZY_EDITOR — the track designer behind the TRACK DESIGNER door
    "js/editor/shape.js",
    "js/editor/stamps.js",
    "js/editor/randomise.js",
    "js/editor/validate.js",
    "js/editor/insight.js",
    "js/editor/fixes.js",
    "js/editor/codec.js",
    "js/editor/scenery-preview.js",
    "js/editor/canvas.js",
    "js/editor/elev-presets.js",
    "js/editor/zones.js",
    "js/editor/profile.js",
    "js/editor/selection-panel.js",
    "js/editor/followup-tools.js",
    "js/editor/scenery-panel.js",
    "js/editor/bridge-panel.js",
    "js/editor/workspace.js",
    "js/editor/designer-share-card.js",
    "js/editor/designer.js",
    // LAZY_XR — WebXR session behind navigator.xr / ENTER VR
    "js/xr/xr-plan.js",
    "js/xr/xr-rig.js",
    "js/xr/xr-input.js",
    "js/xr/xr-session.js",
    "js/xr/apex-xr.js",
    "js/xr/xr-ui.js",
    "js/xr/xr-hud.js",
    // LAZY_CAM_EDITOR — camera tuner + flyby shot editor panels
    "js/lighting/tuner-panel.js",
    "js/camera/tuner-panel.js",
    "js/camera/flyby-editor.js",
    "js/camera/cockpit-class.js",
    // LAZY_CAREER_UI — CAREER screen behind the title CAREER door
    "js/career/career-backup-merge.js",
    "js/career/career-backup.js",
    "js/career/career-guide.js",
    "js/career/career-planning-ui.js",
    "js/career/career-setup-ui.js",
    "js/career/career-ui.js",
    // LAZY_CAREER — ai-dev, regulations, experience behind ensureCareerBody
    "js/career/regulations.js",
    "js/career/ai-dev.js",
    "js/career/experience.js",
    "js/career/career-objectives.js",
    "js/career/licence.js",
    // LAZY_UI_PRESETS — APPEARANCE LAYOUT PRESET row behind the first APPEARANCE enter
    "js/ui/desktop-graphics.js",
    "js/ui/screen-regions.js",
    "js/ui/screen-placement.js",
    "js/ui/screen-arranger.js",
    "js/ui/circuit-details-panel.js",
    "js/ui/select-daily.js",
    "js/ui/so-close.js",
    "js/race/steward-daily.js",
    "js/ui/first-lap.js",
    "js/ui/hud-layout-editor.js",
    "js/ui/arrange-number.js",
    "js/ui/dock-toolbar.js",
    "js/ui/hud-arrange.js",
    "js/ui/look-avail.js",
    "js/ui/layout-presets.js",
    "js/ui/appearance-arrangement-picker.js",
    "js/ui/appearance-studio-ui.js",
    "js/ui/photo-library.js",
    "js/ui/photo-studio-ui.js",
    "js/ui/panel-dock.js",
    "js/ui/photo-frame-editor.js",
    // LAZY_SAVES_DATA — SAVES & DATA body (collect / apply / files UI) behind the SettingsExport façade
    "js/ui/save-health.js",
    "js/ui/progress-backup.js",
    "js/career/save-file.js",
    "js/ui/save-file-ui.js",
    "js/ui/settings-export-body.js",
    // LAZY_GARAGE_SETUP — the GARAGE SETUP sheet (SetupUI) behind the garage door
    "js/garage/setup-trials.js",
    "js/garage/setup-experiments.js",
    "js/garage/livery-design-editor.js",
    "js/garage/setup-sheet.js",
    // LAZY_RESULTS_SHEET — results / TT / standings DOM behind startRace
    "js/share/share-card-data.js",
    "js/share/share-card-layout.js",
    "js/share/share-card.js",
    "js/share/share-card-chips.js",
    "js/race/stewards-report.js",
    "js/social/paddock.js",
    "js/ui/results-coach.js",
    "js/ui/results-late.js",
    "js/career/career-media.js",
    "js/career/career-media-ui.js",
    "js/race/daily-grid.js",
    "js/ui/results-sheet.js",
    "js/ui/ghost-challenge-card.js",
    "js/ui/quali-sheet.js",
    // LAZY_GFX_HI — desktop EXTREME / CINEMA detail, fetched beside the backend when GfxQuality.detail() >= 2
    "js/render/shared/gfx-hi.js",
    "js/car/car-hero.js",
    "js/render/three/tsl-surface.js",
    // LAZY_PACK_DECODE — the material strips' PNG inflate / unfilter, awaited by Assets before its first strip
    "js/render/shared/strip.js",
    "js/render/shared/pack-decode.js",
    // LAZY_DECAL_CACHE — the deferred 2048 livery atlas upgrade, opened by car-draw's first desktop hi-res ask
    "js/car/decal-cache.js",
    // LAZY_PERF — BENCHMARK / PHONE TEST rig, idle-loaded after boot
    "js/perf/thermal-drift.js",
    "js/perf/soak-run.js",
    "js/perf/gpu-test-run.js",
    "js/perf/phone-recorder.js",
    "js/perf/bench-capture.js",
    "js/perf/bench-summary.js",
    "js/perf/bench-run.js",
    "js/perf/metrics-panel.js",
    // LAZY_REAL_RACE — the Data Hub real-race engine (JUMP IN / WATCH / HIGHLIGHTS)
    "js/race/tv-graphics.js",
    "js/race/replay-broadcast.js",
    "js/ui/watch-transport.js",
    "js/race/real-replay.js",
    "js/race/real-race-pace.js",
    "js/race/real-race.js",
    "js/race/real-weekend.js",
    // LEARN — the Learn modal and bare lesson assets
    "js/learn-drills/registry.js",
    "js/learn-drills/drill-card.js",
    "js/learn-drills/aero.js",
    "js/ui/learn-door.js",
    "js/ui/thumb-trainer.js",
    "js/learn-drills/thumb-drill.js",
    "js/learn-drills/lines.js",
    "js/learn-drills/tyre-heat.js",
    "js/learn-drills/taper.js",
    "js/learn-drills/grip.js",
    "js/learn-drills/torque.js",
    "js/learn-drills/wake.js",
    "js/learn-drills/telemetry.js",
    "js/learn-drills/harvest.js",
    "js/learn-drills/charge.js",
    "js/learn-drills/rain-groove.js",
    "js/learn-drills/dive.js",
    "js/learn-drills/sim-drill.js",
    "js/learn-drills/vsc.js",
    "js/learn-drills/stint.js",
    "js/learn-drills/undercut.js",
    "learn/appearance.js",
    "learn/replay.js",
    "learn/replay.css",
    "learn/sandbox.js",
    "learn/sandbox.css",
    "learn/lab-shell.css",
    "learn/lab-shell.js",
    "learn/chassis/index.html",
    "learn/chassis/lab.js",
    "learn/suspension/index.html",
    "learn/suspension/lab.js",
    "learn/deployment/index.html",
    "learn/deployment/lab.js",
    "learn/hybrid/index.html",
    "learn/hybrid/lab.js",
    "learn/brake-blend/index.html",
    "learn/brake-blend/lab.js",
    "learn/tyre-heat/index.html",
    "learn/tyre-heat/lab.js",
    "learn/racing-line/index.html",
    "learn/racing-line/lab.js",
    "learn/rain/index.html",
    "learn/rain/lab.js",
    "learn/pit-duel/index.html",
    "learn/pit-duel/lab.js",
    "learn/stint/index.html",
    "learn/stint/lab.js",
    "learn/buttons/index.html",
    "learn/buttons/lab.js",
    "learn/braking/index.html",
    "learn/braking/style.css",
    "learn/braking/lab.js",
    "learn/aero/index.html",
    "learn/aero/style.css",
    "learn/aero/lab.js",
    "learn/vsc/index.html",
    "learn/vsc/style.css",
    "learn/vsc/model.js",
    "learn/vsc/lab.js",
    "learn/telemetry/index.html",
    "learn/telemetry/style.css",
    "learn/telemetry/model.js",
    "learn/telemetry/lab.js",
    "icons/icon-180.png",
    // LAZY_DRILL_FORK — the strategy drills' what-if service behind a kind:sim drill
    "js/race/drill-fork.js",
    // LAZY_DEBRIS — the debris side-world's pools, ensured beside the Rapier import (DEBRIS on)
    "js/physics/debris-pools.js",
    // LOCALES — manifest only until a non-English language ships
    "locales/manifest.json",
    // /@gen-shell:sw-optional
  ]);
  const { res: shell, body: html } = await readShellFile("index.html", (r) => r.text(), "Unable to fetch the application shell");
  // ONE shell download seeds both shell keys: "./" and "index.html" are the
  // same document, and the install used to fetch it three times (this parse
  // plus one per key). A fresh Response per key, built from these bytes, also
  // drops any redirect the server answered "index.html" with (a redirected
  // response cannot answer a navigation).
  const shellHeaders = {};
  try { shell.headers.forEach((v, k) => { shellHeaders[k] = v; }); } catch (_) { /* header-less test double */ }
  const shellResponse = () => new Response(html, { status: 200, headers: shellHeaders });
  // The deploy's lazy-file content hashes (tools/ci/bump-cache.mjs writes them
  // into the staged shell; R3-PHONE-8): each lazy file is seeded under the key
  // ScriptLoader.url() asks for. No block (a dev server, the committed shell) →
  // every lazy key stays `?v=<build>`, as before.
  const lazyV = parseLazyVersions(html);
  const re = /<(script|link)\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const ref = m[0].match(/\b(?:src|href)="([^"]+)"/i);
    if (!ref) continue;
    const u = ref[1];
    if (/^([a-z]+:)?\/\//i.test(u)) continue;   // skip any absolute/cross-origin URL
    if (m[1].toLowerCase() === "script" || /\brel="stylesheet"/i.test(m[0])) {
      essential.add(u);
    } else {
      optional.add(u);
    }
  }
  // Cache API put during install makes V8 build a "full" code cache of every
  // script (v8.dev). LAZY_AGENT files have no <script> tag — belt and
  // suspenders if a tag is re-added. Do NOT add them to optional: that is
  // still an install-time put. Fetch-miss still cache.put on first use.
  // @gen-shell:sw-lazy-agent
  const LAZY_AGENT = ["js/render/shared/puddles.js","js/render/shared/snow-cover.js","js/render/three/tsl-mat-detail-math.js","js/agent/agent-race.js","js/agent/agentview-raster.js","js/agent/agentview-corners.js","js/agent/agentview.js","js/net/transport-loopback.js","js/agent/apex-net.js","js/agent/apex-cam.js","js/agent/apex-track.js","js/agent/apex-lobby.js","js/agent/apex-play.js","js/agent/apex-drill.js","js/agent/apex-gpu-capture.js","js/agent/apex-lifecycle.js","js/perf/three-inspector.js","js/agent/apex.js","js/agent/bridge-link.js","js/agent/apex-bridge.js","js/ui/survey-hud.js"];
  // /@gen-shell:sw-lazy-agent
  // A bundled deploy (#11105) tags js/bundle/shell-<n>.js; the eager files the track worker still imports by path
  // are keyed in the lazy map, so seed them like the lazy optionals (a no-op for a path already listed).
  const shellBuild = (/<meta name="apex-build" content="(\d+)"/.exec(html) || [])[1];
  if (/\bsrc="js\/bundle\//.test(html)) {
    for (const k of lazyV.keys()) if (!LAZY_AGENT.includes(k)) optional.add(k);
    // The Aero lab asks for consts.js by path, and the map does not name it: seed the key matchLearnScript reads (#15227).
    if (!lazyV.has("js/physics/consts.js") && shellBuild) optional.add("js/physics/consts.js?v=" + shellBuild);
  }
  for (const u of [...essential]) {
    if (LAZY_AGENT.some((p) => u.includes(p))) essential.delete(u);
  }
  // A preload and its required stylesheet share one admission. Required wins;
  // leave optional-only hints/fonts in the background pool.
  for (const u of essential) optional.delete(u);
  // APEX HD content (#7919 C0) is never precached: a phone must not download it, and a desktop asks for it only
  // through GfxQuality.hdUrl() (js/perf/quality-preset.js).
  for (const list of [essential, optional]) for (const u of list) if (isHdAsset(u)) list.delete(u);
  return { essential: Array.from(essential), optional: Array.from(optional), shellResponse, lazyV, shellBuild };
}

// A stamped URL is an integrity promise, including fresh network responses.
async function verifyHashedResponse(url, res) {
  const key = typeof url === "string" ? url : url.url;
  const want = /[?&]v=([0-9a-f]{12})(?:&|$)/.exec(key);
  if (!want) return;
  const subtle = typeof crypto !== "undefined" && crypto && crypto.subtle;
  if (!subtle) throw new Error("Cannot verify content hash: " + key);
  const body = await res.clone().arrayBuffer();
  const hex = Array.from(new Uint8Array(await subtle.digest("SHA-256", body)), (b) => b.toString(16).padStart(2, "0")).join("");
  if (hex.slice(0, 12) !== want[1]) throw new Error("Content hash mismatch: " + key);
}

// A BODY THIS WORKER VERIFIED AGAINST ITS `?v=<12 hex>` KEY CARRIES THE HASH IN A HEADER (#11300 H2), so the next
// deploy's reuseHashed copies it without reading and digesting it again (~300 URLs per install). Only a write that
// passed verifyHashedResponse stamps it; a runtime cache-first write is unstamped and is digested once on reuse.
const VERIFIED_HASH_HEADER = "X-Apex-Verified-Sha256";
function stampVerified(url, res) {
  const want = /\?v=([0-9a-f]{12})$/.exec(url);
  if (!want) return res;
  const copy = new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
  copy.headers.set(VERIFIED_HASH_HEADER, want[1]);
  return copy;
}

// Precache reads THROUGH the HTTP cache, deliberately, for every URL whose name
// pins its bytes: a `?v=` token, or a PATH_PINNED path (vendor/<name>-<version>/,
// the woff2s). That is the exact condition the fetch handler below already relies
// on when it says a cache hit is always correct without revalidation. The optional
// list also holds PLAIN addresses (learn/**, manifest.json, icons, the pad pages)
// whose bytes change under one name: cacheOptionalAsset revalidates those with
// `no-cache`, or a copy the browser still holds (Pages allows 10 minutes) would be
// filed in the new generation and served beside a newer lesson page (#15363).
// A blanket `cache: "no-store"` here once contradicted that and made a cold
// first visit download the whole app TWICE: the page's own ~310 script tags
// (~3.3 MB raw on a measured live shell) then the same bytes again for the
// install, in parallel, on one connection. Nothing in the history justifies
// it — it arrived inside an unrelated commit and no comment defends it.
//
// The application shell is still fetched with `no-store` (see
// precacheAssetLists) because index.html is the one genuinely mutable document
// here and it is the source of truth for the tag list.
async function cacheRequiredAsset(cache, url) {
  const mutable = url === "./" || url === "index.html" || url === "version.json";
  const idle = idleDeadline(ESSENTIAL_ASSET_IDLE_MS);
  try {
    const init = mutable ? { cache: "no-store" } : {};
    if (idle.signal) init.signal = idle.signal;
    // The abort this timer fires is the stall itself, not a second error.
    const sent = fetch(url, init).catch((e) => { if (idle.signal && idle.signal.aborted) return null; throw e; });
    let res = await Promise.race([sent, idle.expired]);
    if (res && res.ok) res = await readIdle(res, idle);
    if (!res || !res.ok) throw new Error("Unable to precache essential asset: " + url);
    idle.clear();   // the body is in memory: the digest and the put are not network waits
    await verifyHashedResponse(url, res);
    await cache.put(url, stampVerified(url, res));
  } finally { idle.clear(); }
}

// A CONTENT-HASHED KEY ANOTHER GENERATION ALREADY HOLDS IS NOT DOWNLOADED AGAIN.
// `?v=<12 hex>` names the bytes, so the copy an older apex26-* cache keeps for
// that exact URL is this deploy's file — once its digest says so: a cache-first
// miss can file a NEWER deploy's body under an old key (Pages ignores the
// query), so the bytes are checked against the key before they are trusted.
// Every lazy file a deploy did not change then costs a CacheStorage copy, not
// the network (R3-PHONE-8: ~1.9 MB gzip per deploy on a returning phone).
async function reuseHashed(cache, url, skip) {
  const want = /\?v=([0-9a-f]{12})$/.exec(url);
  const subtle = typeof crypto !== "undefined" && crypto && crypto.subtle;
  if (!want || !subtle) return false;
  return reuseFirstGood(cache, url, skip, async (old) => {
    if (old.headers.get(VERIFIED_HASH_HEADER) === want[1]) return old;
    const body = await old.arrayBuffer();
    const hex = Array.from(new Uint8Array(await subtle.digest("SHA-256", body)), (b) => b.toString(16).padStart(2, "0")).join("");
    return hex.slice(0, 12) === want[1] ? stampVerified(url, new Response(body, { status: 200, headers: old.headers })) : null;
  });
}
// EVERY OTHER GENERATION'S COPY IS TRIED, NOT ONLY THE FIRST (#13066 R4). caches.match(url) answers with the
// first hit across all caches, so one stale copy that failed `accept` ended the reuse while a newer generation
// held good bytes, and the file was downloaded again. Walks cacheOrder() (newest first) one cache at a time,
// leaving out `skip` (the generation being filled), and puts the first copy `accept` returns.
async function reuseFirstGood(cache, url, skip, accept) {
  try {
    let names;
    try { names = await cacheOrder(); } catch (_) { names = []; }
    // A generation another worker created after the memoised order is still tried, last (as matchPreferCurrent's fallback).
    names = names.concat((await caches.keys()).filter((n) => !names.includes(n)));
    for (const n of names) {
      if (n === skip) continue;
      let good = null;
      try {
        const old = await caches.match(url, { cacheName: n });
        if (old && old.ok) good = await accept(old);
      } catch (_) { /* this copy is unreadable: try the next generation */ }
      if (good) { await cache.put(url, good); return true; }
    }
  } catch (_) { /* the network path below still runs */ }
  return false;
}

// A PATH-PINNED FILE ANOTHER GENERATION HOLDS IS NOT DOWNLOADED AGAIN EITHER (#5007).
// `vendor/<name>-<x.y.z>/` and the content-named fonts change only by changing
// the path, so the copy any apex26-* cache keeps is this deploy's file. Before
// this, the three.js island (~1.2 MB raw) re-downloaded at every deploy.
const PATH_PINNED = /^(?:vendor\/[a-z0-9_-]+-\d+\.\d+\.\d+\/|assets\/fonts\/[^/?]+\.woff2$)/;
// A same-origin URL no version pins: no `?v=` token, not PATH_PINNED. Its bytes change under one name, so a copy
// about to be filed in a generation is revalidated first (#15473).
function isPlainAddress(url) {
  const rel = (url.origin + url.pathname).slice(new URL("./", self.location.href).href.length);
  return !url.searchParams.has("v") && !PATH_PINNED.test(rel);
}
async function reusePinned(cache, url, skip) {
  if (!PATH_PINNED.test(url) || url.includes("?")) return false;
  return reuseFirstGood(cache, url, skip, (old) => old);
}

// A CACHE-FIRST HIT FROM AN OLDER GENERATION IS PROMOTED (#7076 17c). Install copies
// forward what an older cache holds at that moment (reuseHashed), but a runtime-only
// door (WGX, designer, XR, camera editors) first opened after that, on the old shell
// or answered from the retained predecessor (#2194), stayed only there: the sweep that
// drops the predecessor once its windows close took the only copy, and the next offline
// launch missed it. Only a key that names its bytes moves: a `?v=<12 hex>` whose digest
// matches, or a PATH_PINNED path. Build-keyed and bare keys belong to their generation
// (bare runtime entries are revalidated forward by carryRuntime at the next install).
// Scoped to what install cannot already copy forward: a runtime-only door's `?v=<12 hex>` and a
// path-pinned file (the opt-in vendors). An old-shell tab's ordinary `?v=` scripts, answered from
// the predecessor it booted from, stay there. Only into a SETTLED current generation (until then
// install's reuseHashed is still copying), and each key at most once per worker, so a digest
// that misses is not re-hashed on every later hit.
const _promoteTried = new Set();
async function promoteHit(key, hit, from) {
  const current = _cacheNameKnown || await currentCacheName().catch(() => null);
  if (!current || !(cacheBuild(from) < cacheBuild(current))) return;
  const href = typeof key === "string" ? key : key.url;
  const url = new URL(href);
  const rel = (url.origin + url.pathname).slice(new URL("./", self.location.href).href.length);
  const hashed = /^\?v=[0-9a-f]{12}$/.test(url.search) && isRuntimeOnlyOptional(rel);
  if (!hashed && (url.search || !PATH_PINNED.test(rel))) return;
  if (_promoteTried.has(href)) return;
  // A missing or unsettled current generation is install's or repairGeneration's (never created here).
  if (!(await caches.match(INSTALL_SETTLED_URL, { cacheName: current }))) return;
  _promoteTried.add(href);
  if (hashed) await verifyHashedResponse(href, hit);
  const cache = await openCache(current);
  if (await cache.match(key)) return;
  await cache.put(key, hit);
}

// RUNTIME ENTRIES OUTLIVE A DEPLOY (#5007). Sfx, the baked pack (`?h=<md5>`),
// streamed music and opt-in vendors (Rapier, jsQR, trystero) are cached on
// first use, never by install, so each new generation started without them and
// the sweep deleted the only copy: offline lost them, online re-downloaded them
// (~2.5 MB pack + sfx) after every deploy. Install carries them forward from the
// older generations it is about to replace, each checked against the network
// with its own validators so a changed or deleted file is not kept forever:
//   304 → the cached bytes are current: copied, no body crosses the network;
//   200 → changed: a bare URL stores the fresh body (it IS the file now), a
//         `?h=` URL is dropped (Pages ignores the query, so those bytes are a
//         different hash than the key names);
//   other status → gone from the deploy: dropped;
//   no answer → kept as is (the copy was good when written; offline beats none).
// An explicit If-None-Match / If-Modified-Since with cache "no-store" hands the
// 304 to script (https://fetch.spec.whatwg.org/ — HTTP-network-or-cache fetch);
// a 200 whose validator equals the stored one counts as unchanged too.
// Voices live in VOICE_CACHE (never swept); everything else under /assets/ or
// /vendor/ is a runtime class. Shell, ?v= script keys and markers are not
// carried: install lists those itself.
const CARRY_POOL = 4;
function isCarriedRuntime(url) {
  if (url.origin !== self.location.origin) return false;
  const p = url.pathname;
  if (p.includes("/assets/voice/") || isBuildKeyedManifest(url)) return false;
  return p.includes("/assets/") || p.includes("/vendor/");
}
async function carryEntry(cache, req, old) {
  const url = new URL(req.url);
  const etag = old.headers.get("ETag"), modified = old.headers.get("Last-Modified");
  if (!etag && !modified) {
    // Nothing to ask with: only an address that names its content is safe to keep.
    const rel = url.href.slice(new URL("./", self.location.href).href.length);
    if (url.search || PATH_PINNED.test(rel)) await cache.put(req, old);
    return;
  }
  const headers = {};
  if (etag) headers["If-None-Match"] = etag;
  if (modified) headers["If-Modified-Since"] = modified;
  const idle = idleDeadline();
  try {
    const init = { cache: "no-store", headers, priority: "low" };
    if (idle.signal) init.signal = idle.signal;
    let res = null;
    try { res = await Promise.race([fetch(url.href, init), idle.expired]); } catch (_) { res = null; }
    if (!res) { idle.clear(); await cache.put(req, old); return; } // no answer: keep
    // Unchanged: a 304, or a 200 carrying the same validator (an engine that
    // answered the conditional from its own HTTP cache instead of passing the
    // 304 through still reports the stored ETag / Last-Modified). Decided from
    // the headers, so an unchanged body is never read.
    const same = res.status === 304 || (res.ok && (etag ? res.headers.get("ETag") === etag : res.headers.get("Last-Modified") === modified));
    if (same) { idle.clear(); await cache.put(req, old); return; }
    // Only a 404 / 410 says the deploy removed the file. A 5xx or 429 is the
    // network or the host failing for now: keep the old copy, as a no-answer does.
    if (res.status === 404 || res.status === 410) return;          // removed: drop
    if (!res.ok) { idle.clear(); await cache.put(req, old); return; }
    if (url.search) return;                                        // a keyed file that changed: drop
    // Changed: the new body, idle-bounded per chunk; a stall keeps the old copy.
    let fresh = null;
    try { fresh = await readIdle(res, idle); } catch (_) { fresh = null; }
    idle.clear();
    await cache.put(req, fresh || old);
  } finally { idle.clear(); }
}
async function carryRuntime(cache, name) {
  const build = cacheBuild(name);
  const sources = (await caches.keys())
    .filter((k) => cacheBuild(k) > 0 && cacheBuild(k) < build)
    .sort((a, b) => cacheBuild(b) - cacheBuild(a));
  // Keep one job per URL. For a hashed key, keep older candidates in order:
  // a legacy worker could have cached a rebaked file under the original hash.
  const jobs = new Map();
  // Stills and sfx the table names: one job per CONTENT key, fed by any older entry for
  // that path (a bare one from before #7076 included); a stale hash is dropped. A path the
  // table does not name keeps the revalidated carry below.
  const assets = new Map();
  for (const k of sources) {
    // A sweep can delete k after the keys() read above; open() would recreate it empty
    // and leave it until the next sweep (#13064 R7). has() never creates a cache.
    if (!await caches.has(k)) continue;
    const src = await caches.open(k);
    for (const req of await src.keys()) {
      const url = new URL(req.url);
      if (!isCarriedRuntime(url)) continue;
      const key = assetHashKey(url);
      if (key) {
        if (!url.search || req.url === key) {
          if (!assets.has(key)) assets.set(key, []);
          assets.get(key).push({ src, req });
        }
        continue;
      }
      const job = jobs.get(req.url);
      if (!job) jobs.set(req.url, { req, hash: isHashedPackRequest(url) ? url.search.slice(3) : null, older: [src] });
      else if (job.hash) job.older.push(src);
    }
  }
  await pooled([...jobs.values()], CARRY_POOL, async ({ req, hash, older }) => {
    try {
      let current;
      try { current = await cache.match(req); } catch (_) { if (!hash) return; }
      if (current) {
        if (!hash) return;
        // An older active worker can also pre-fill the incoming generation.
        const checked = await checkedCachedPack(current, hash);
        if (checked) {
          if (checked !== current) await cache.put(req, checked);
          return;
        }
      }
      for (const src of older) {
        let old = await src.match(req).catch(() => undefined);
        if (!old || !old.ok) continue;
        if (hash) {
          old = await checkedCachedPack(old, hash);
          if (!old) continue;
        }
        // The newest valid candidate owns the HTTP validator decision, even a deletion.
        await carryEntry(cache, req, old);
        return;
      }
    } catch (_) { /* one entry never fails the install */ }
  });
  // The key names the bytes: the newest older copy whose digest matches is this deploy's file.
  await pooled([...assets], CARRY_POOL, async ([key, olds]) => {
    try {
      if (await cache.match(key)) return;
      for (const { src, req } of olds) {
        const old = await src.match(req).catch(() => undefined);
        if (!old || !old.ok) continue;
        try { await verifyHashedResponse(key, old); } catch (_) { continue; }
        await cache.put(key, old);
        return;
      }
    } catch (_) { /* one entry never fails the install */ }
  });
}

// THE OPTIONAL DEADLINE IS AN IDLE TIMER (#6823 17d): arm() restarts it, so it
// fires only after `ms` (OPTIONAL_ASSET_MS by default) with no progress, then aborts the fetch and
// resolves `expired` with null. A 4 s wall clock dropped a large module that was
// still arriving on a slow phone link, and its retry started from byte zero.
function idleDeadline(ms = OPTIONAL_ASSET_MS) {
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  let timer = null, fire = null;
  const expired = new Promise((resolve) => { fire = resolve; });
  const clear = () => { if (timer !== null) { clearTimeout(timer); timer = null; } };
  const arm = () => {
    clear();
    timer = setTimeout(() => { timer = null; if (ctrl) ctrl.abort(); fire(null); }, ms);
  };
  arm();
  const expire = () => { clear(); if (ctrl) ctrl.abort(); fire(null); };
  return { signal: ctrl ? ctrl.signal : undefined, expired, arm, clear, expire };
}
// THE TWO SHELL READS ARE IDLE-BOUNDED (#13063 R3): version.json (currentCacheName)
// and index.html (precacheAssetLists) are no-store reads that install and
// repairGeneration wait on. A stalled request or body used to hold the install
// open for good; now each waits at most ESSENTIAL_ASSET_IDLE_MS for the headers,
// then the body is read chunk by chunk with that idle window re-armed per chunk
// (#13222: a TOTAL body window failed a slow but moving ~390 KB index.html on
// weak cellular, and a first install then had no offline shell). A stall, or
// the whole read passing SHELL_READ_CEILING_MS, aborts and rejects like a
// network error. Returns { res, body } with body = parse(res) of an ok answer.
async function readShellFile(url, parse, failMsg) {
  const idle = idleDeadline(ESSENTIAL_ASSET_IDLE_MS);
  let overCeiling = false;
  const ceiling = setTimeout(() => { overCeiling = true; idle.expire(); }, SHELL_READ_CEILING_MS);
  const stalled = () => new Error(overCeiling
    ? url + " read exceeded " + SHELL_READ_CEILING_MS + " ms"
    : url + " read stalled for " + ESSENTIAL_ASSET_IDLE_MS + " ms");
  try {
    const init = { cache: "no-store" };
    if (idle.signal) init.signal = idle.signal;
    // The abort this timer fires is the stall itself, not a second error.
    const sent = fetch(url, init).catch((e) => { if (idle.signal && idle.signal.aborted) return null; throw e; });
    const res = await Promise.race([sent, idle.expired]);
    if (res === null) throw stalled();   // idle.expired, or the fetch its abort ended
    if (!res || !res.ok) throw new Error(failMsg);
    // An engine with no body stream reads under one idle window (readIdle). An
    // abort can reject the pending read() instead of letting expired win: still a stall.
    const buffered = await readIdle(res, idle).catch((e) => { if (idle.signal && idle.signal.aborted) return null; throw e; });
    if (!buffered) throw stalled();
    return { res: buffered, body: await parse(buffered) };
  } finally { idle.clear(); clearTimeout(ceiling); }
}
// Reads an ok response's body chunk by chunk, re-arming `idle` on each one, and
// returns an in-memory copy (null on a stall). Buffered, the later digest and
// cache.put never touch the network, so no deadline can abort them mid-write.
async function readIdle(res, idle) {
  const reader = res.body && typeof res.body.getReader === "function" ? res.body.getReader() : null;
  let body;
  if (!reader) {
    idle.arm();   // one fresh idle window for an engine without a readable body stream
    body = await Promise.race([res.arrayBuffer(), idle.expired]);
    if (!body) return null;
  } else {
    const parts = [];
    let size = 0;
    for (;;) {
      idle.arm();
      const step = await Promise.race([reader.read(), idle.expired]);
      if (!step) { reader.cancel().catch(() => {}); return null; }
      if (step.done) break;
      parts.push(step.value); size += step.value.byteLength;
    }
    body = new Uint8Array(size);
    let at = 0;
    for (const part of parts) { body.set(part, at); at += part.byteLength; }
  }
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

async function cacheOptionalAsset(cache, url, verifyGeneration = false) {
  const idle = idleDeadline();
  try {
    // priority:"low" — a background precache must not compete with the page's own
    // loads; an engine without Fetch Priority ignores the unknown member
    // (https://developer.mozilla.org/en-US/docs/Web/API/RequestInit#priority).
    const init = { priority: "low" };
    if (url.startsWith(PACK_MANIFEST_KEY_PREFIX)) init.cache = "no-store";
    // A plain address names no version: revalidate it (a 304 costs no body).
    else if (!url.includes("?") && !PATH_PINNED.test(url)) init.cache = "no-cache";
    if (idle.signal) init.signal = idle.signal;
    let res = await Promise.race([fetch(url, init), idle.expired]);
    if (res && res.ok) {
      // Retried scripts need a stamped generation; every stamped response is
      // verified, including initial optional installs. Bound body/hash work too.
      if (verifyGeneration && /^js\//.test(url) && !/\?v=([0-9a-f]{12})$/.test(url)) return false;
      res = await readIdle(res, idle);
      if (!res) return false;
      // The digest runs on the buffered body under one more idle window.
      idle.arm();
      const checked = await Promise.race([verifyHashedResponse(url, res).then(() => true), idle.expired]);
      if (!checked) return false;
      // Verified: the deadline is spent. Clear it before the put, or an abort
      // mid-write kills a good body and the asset counts as missing (#6633 L5).
      idle.clear();
      await cache.put(url, stampVerified(url, res)); return true;
    }
    return false;   // 4xx/5xx or timed out: counted by install, one aggregated log line
  } catch (_) { /* optional assets must not invalidate an otherwise healthy install */ }
  finally { idle.clear(); }
  return false;
}

// Install fan-out, bounded. `Promise.all` over the whole list opened ~190
// concurrent requests against the same connection the page was still loading
// through; a small pool gets the same total throughput without starving first
// paint. Rejections still propagate, so an essential miss fails the install
// exactly as before. The first rejection also stops every worker from taking a
// new item: the install has failed, and its target generation may already be
// an orphan that dropFailedGeneration is deleting (#13063 R1).
async function pooled(items, limit, fn) {
  let next = 0, failed = false;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      if (failed) return;
      const i = next++;
      if (i >= items.length) return;
      try { await fn(items[i]); } catch (e) { failed = true; throw e; }
    }
  });
  await Promise.all(workers);
}

// THE PRECACHE BODY: install runs it, and so does repairGeneration() (#6629)
// when an active worker finds its own generation evicted or unsettled.
// `onName` learns the target before the first write, so a failed install can
// clean up after itself (#6625).
function buildMismatch(msg) { const e = new Error(msg); e.buildMismatch = true; return e; }
const INSTALL_RETRIES = 2, INSTALL_RETRY_MS = 250;
async function precacheGeneration(onName) {
  const [name, urls] = await Promise.all([currentCacheName(), precacheAssetLists()]);
  if (onName) onName(name);
  const build = name.slice(CACHE_PREFIX.length);
  if (urls.shellBuild !== build) throw buildMismatch("Application shell build does not match cache build " + build);
  const cache = await openCache(name);
  // GLX is the fallback renderer every device can run: when TLX/WGX are not
  // cached (or fail), an offline boot without it is "graphics unavailable".
  // Career UI is also required: an update must not replace working offline
  // career access with a shell whose strict lazy group was not fully cached.
  // Stamp these files exactly as ScriptLoader requests them. REQUIRED_RENDER (generated from the
  // manifest's DEFERRED groups, #10266) is GLX plus the shared helpers TLX/GLX load (lod-select,
  // soft-waiters): a miss there used to ride the tolerant background pool and still write SETTLED.
  const isRequiredLazy = (u) => REQUIRED_RENDER.includes(u) || REQUIRED_LAZY.includes(u);
  const isShell = (u) => u === "./" || u === "index.html";
  // A lazy file's key: its content hash from the shell's map, else the build.
  const lazyV = urls.lazyV || new Map();
  const stampKey = (u) => u + "?v=" + (lazyV.get(u) || build);
  const required = urls.essential.filter((u) => !isShell(u)).concat(urls.optional.filter(isRequiredLazy).map(stampKey));
  await Promise.all(["./", "index.html"].map((u) => cache.put(u, urls.shellResponse())));
  await pooled(required, 6, async (u) => { if (!(await reuseHashed(cache, u, name)) && !(await reusePinned(cache, u, name))) await cacheRequiredAsset(cache, u); });
  // version.json was read twice (the cache name, then the precached copy): a deploy between the reads leaves
  // this generation holding another build's version.json. Retryable, never settled.
  const vres = await cache.match("version.json");
  const vbuild = vres ? Number((await vres.clone().json().catch(() => null) || {}).build) : NaN;
  if (String(vbuild) !== build) throw buildMismatch("Precached version.json build " + vbuild + " does not match cache build " + build);
  await cache.put(INSTALL_COMPLETE_URL, new Response("complete"));
  invalidateCacheOrder();   // a marker is a rank input (computeCacheOrder)
  // Everything ScriptLoader / loadBackendScripts() injects is requested as `<path>?v=<key>`, so it must be SEEDED
  // under that key: the fetch handler matches without `ignoreSearch`, so a bare seed misses offline, the script's
  // onerror resolves with the global absent, and an opted-in TLX/WGX player silently falls back to GLX. STAMPED_LAZY
  // (top of file) names them: DEFERRED + LAZY_* incl. js/race/ (LAZY_RACE_SESSION), js/workers/ (bitmap-decode),
  // the race payload (light-presets, per-circuit scenery) and the phone-pad trio (codec, page, session). The key is
  // stampKey above: the deploy's CONTENT HASH where the shell's map names one, so an unchanged file keeps its key
  // across deploys, else the build (safe: the cache NAME carries the build and `activate` deletes older
  // generations). Everything else stays bare: the vendored three.js reaches the network through
  // the importmap with no query at all. Keep both path classes.
  // Seed the new build's own manifest before activation. Carrying the older
  // manifest or relying on the first online boot loses the pack after an update.
  const packManifest = PACK_MANIFEST_KEY_PREFIX + build;
  const keepCircuits = new Set([DEFAULT_CIRCUIT, FIRST_RACE_CIRCUIT, ...(await recentCircuits())]);
  const unplayedScenery = (u) => { const id = sceneryCircuitId(u); return !!id && !keepCircuits.has(id); };
  const stamped = urls.optional.map((u) =>
    isStampedLazy(u) ? stampKey(u) : u).filter((u) => {
        const bare = u.replace(/\?v=.*$/, "");
        // GLX and career UI went in `required`; runtime-only doors and unplayed scenery are skipped.
        return !isRequiredLazy(bare) && !isRuntimeOnlyOptional(bare) && !unplayedScenery(bare);
      }).concat(packManifest);
  // INSTALL-CRITICAL first (chosen backend = TLX + three.js), then the
  // BACKGROUND pool (in the seed's order: race-entry bundles, then circuits +
  // scenery, then data / net — not runtime-only doors), then
  // SETTLED, then skipWaiting. The order of the pools is a download priority,
  // nothing more: skipWaiting() only SETS A FLAG, and the browser reads it
  // after every install extend-lifetime promise has settled
  // (https://w3c.github.io/ServiceWorker/ — Install, then Try Activate). A
  // skipWaiting between the pools — the old layout — activated nothing early
  // and only read as if it did; activation always followed SETTLED.
  const critical = stamped.filter((u) => isInstallCriticalOptional(u.replace(/\?v=.*$/, "")));
  const background = stamped.filter((u) => isBackgroundOptional(u.replace(/\?v=.*$/, "")));
  let optionalMissed = 0, firstMissed = "";
  for (const pool of [critical, background]) {
    await pooled(pool, 4, async (u) => {
      if (!(await reuseHashed(cache, u, name)) && !(await reusePinned(cache, u, name)) && !(await cacheOptionalAsset(cache, u)) && !optionalMissed++) firstMissed = u;
    });
  }
  // Runtime-only doors (WGX, designer, XR, camera editors) are never fetched
  // here, but a door the player opened keeps its file across a deploy that
  // left its content hash alone (#5007): a CacheStorage copy, never the network.
  await pooled(urls.optional.filter(isRuntimeOnlyOptional).map(stampKey), 4, (u) => reuseHashed(cache, u, name));
  try { await carryRuntime(cache, name); } catch (e) { swLog("warn", "runtime carry: " + errMsg(e)); }
  if (optionalMissed) swLog("warn", "precache: " + optionalMissed + " of " + stamped.length + " optional assets not cached (first: " + firstMissed + ")");
  await cache.put(OFFLINE_STATUS_URL, new Response(JSON.stringify({
    build: Number(build), required: ["./", "index.html", ...required], optional: stamped,
  }), { headers: { "Content-Type": "application/json" } }));
  await cache.put(INSTALL_SETTLED_URL, new Response("settled"));
  invalidateCacheOrder();
  return name;
}

// A FAILED INSTALL TAKES ITS PARTIAL CACHE WITH IT (#6625). The shell is written
// before the required set, so a rejected install left apex26-<N+1> holding
// index.html and part of the rest: shellAtLeast(N+1) answered the next `?b=`
// bust from it, offline the new shell's missing ?v= files missed, and it held
// iOS quota. Deleted only when unsettled AND an older SETTLED generation
// remains to serve; a first install keeps whatever it got (nothing else exists).
async function dropFailedGeneration(name) {
  const build = cacheBuild(name);
  if (!(build > 0)) return;
  const keys = await caches.keys();
  if (!keys.includes(name) || await caches.match(INSTALL_SETTLED_URL, { cacheName: name })) return;
  for (const k of keys) {
    const b = cacheBuild(k);
    if (b > 0 && b < build && await caches.match(INSTALL_SETTLED_URL, { cacheName: k })) {
      await caches.delete(name);
      invalidateCacheOrder();
      swLog("warn", "install failed: removed partial " + name + " (kept " + k + ")");
      return;
    }
  }
}

self.addEventListener("install", (event) => {
  let target = null;
  event.waitUntil((async () => {
    for (let attempt = 0; ; attempt++) {
      try { await precacheGeneration((n) => { target = n; }); break; } catch (e) {
        // An essential miss or an unreadable build aborts the install (the old
        // worker and its cache stay in charge). Say so, then keep the rejection.
        swLog("warn", "install failed: " + errMsg(e));
        if (target) { try { await dropFailedGeneration(target); } catch (err) { swLog("warn", "install cleanup: " + errMsg(err)); } }
        // A deploy landed between the build reads: re-read it and try again.
        if (!e.buildMismatch || attempt >= INSTALL_RETRIES) throw e;
        _cacheNamePromise = null; _cacheNameKnown = null; target = null;
        await new Promise((r) => setTimeout(r, INSTALL_RETRY_MS));
      }
    }
    await self.skipWaiting();
  })());
});

// SELF-REPAIR (#6629). WebKit can drop a Home Screen app's Cache Storage under
// storage pressure while keeping the registration. Install never re-runs (the
// worker bytes are unchanged), runtime puts used to re-create a marker-less
// apex26-<N>, and offline stayed broken until the next deploy. An ACTIVE worker
// that finds the generation it was registered for (`sw.js?v=<build>`) without
// INSTALL_SETTLED, with no newer worker installing or waiting, re-runs the
// precache body into it. A newer deploy fails the body's shell-build check and
// changes nothing. One attempt in flight; a settled generation is checked once;
// a failed attempt (an essential 404, a full quota) waits REPAIR_RETRY_MS before
// the next, so every launch does not re-download the whole set. `force` (the
// page saw known && !coreReady: required files gone under a SETTLED marker)
// re-runs it anyway; hashed entries already present are reused, not refetched.
const REPAIR_RETRY_MS = 10 * 60 * 1000;
let _repair = null, _repairOk = "", _repairFailedAt = -Infinity;
// A force asked for while a normal attempt is in flight runs once that attempt ends,
// instead of joining it and losing the flag (#13064 R6).
let _repairForced = false, _repairForceNext = false;
function ownBuild() {
  try { return Number(new URL(self.location.href).searchParams.get("v")); } catch (_) { return NaN; }
}
async function repairGeneration(force) {
  if (DEV_HOST || _killed || Date.now() - _repairFailedAt < REPAIR_RETRY_MS) return false;
  const name = await currentCacheName();
  if ((name === _repairOk && !force) || cacheBuild(name) !== ownBuild()) return false;
  const reg = self.registration;
  if (reg && (reg.installing || reg.waiting)) return false;
  if (!force && await caches.match(INSTALL_SETTLED_URL, { cacheName: name })) { _repairOk = name; return false; }
  swLog("warn", "offline cache " + name + " is incomplete; re-precaching");
  await precacheGeneration();
  _repairOk = name;
  return true;
}
function repairOnce(force) {
  return repairGeneration(force)
    .catch((e) => { _repairFailedAt = Date.now(); swLog("warn", "offline repair failed: " + errMsg(e)); return false; });
}
function maybeRepair(force) {
  const forced = force === true;
  if (_repair) {
    if (forced && !_repairForced) _repairForceNext = true;
    return _repair;
  }
  _repairForced = forced;
  _repair = repairOnce(forced)
    .then(async (done) => {
      if (!_repairForceNext) return done;
      _repairForceNext = false;
      _repairForced = true;
      return (await repairOnce(true)) || done;
    })
    .finally(() => { _repair = null; _repairForced = false; _repairForceNext = false; });
  return _repair;
}

// LIE-FI AT ACTIVATE (#8642): a read that HANGS (navigator.onLine true, requests never
// settle) blocked activation and clients.claim() until the browser gave up the event.
// The wait is bounded like servedGeneration()'s; the timeout rejects into the same
// localGeneration() fallback as an offline read. A swKill answer that arrives inside the
// bound still fails activation: the timer covers only the wait, it never swallows a kill.
// A kill that lands after the bound is delayed, not lost: the fetch handler's isVersion
// branch retires the worker on the page's next version.json request that succeeds. A later
// currentCacheName() read does not, so that branch must stay.
const ACTIVATE_NET_MS = 1500;
function activateCacheName() {
  let timer = null;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("version.json read timed out after " + ACTIVATE_NET_MS + " ms")), ACTIVATE_NET_MS);
  });
  return Promise.race([currentCacheName(), late]).finally(() => clearTimeout(timer));
}

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // OFFLINE WITH A FORGOTTEN NAME (#7918 m13, #8328 row 6): a worker restarted after
    // install lost its memoised name, and the no-store read rejects offline. That must not
    // skip clients.claim(): name the newest settled generation (localGeneration) for the
    // log and claim. The sweep needs the KNOWN name, so it waits for a later online read.
    // A swKill answer is not offline: it still fails the activation.
    const name = await activateCacheName().catch(async (e) => {
      const local = e && e.swKill ? 0 : await localGeneration().catch(() => 0);
      if (!(local > 0)) throw e;
      swLog("info", "activate offline: " + errMsg(e) + "; serving " + CACHE_PREFIX + local);
      return CACHE_PREFIX + local;
    });
    // Activation follows a SETTLED install (skipWaiting is install's last step,
    // and the spec activates only once install has settled), so this is the
    // ordinary stale sweep — the SAME guarded one the fetch path runs. There is
    // no separate "not settled yet: no claim, no sweep" branch any more: it
    // could not fire in a browser. The guard inside sweepStaleCaches() still
    // matters for one real case — a worker restarted between install and
    // activate re-reads version.json, and a deploy in that gap names a newer,
    // EMPTY generation; sweeping below it would delete the cache just
    // installed. runSweep(): a fetch-path sweep already in flight is joined, not doubled.
    // A failed sweep is logged, never fatal: clients.claim() below must still run (#11567 S1).
    await runSweep().catch((e) => { swLog("warn", "activate sweep failed: " + errMsg(e)); });
    invalidateCacheOrder();   // a new active worker ranks the generations afresh
    await self.clients.claim();
    swLog("info", "activated " + name);
  })().catch((e) => { swLog("warn", "activate failed: " + errMsg(e)); throw e; }));
});

// THE GENERATION THIS WORKER SERVES IS A LOCAL FACT. The page asks it before
// every lazy load() (update-check.js prepareLazyLoad), and answering it with a
// NETWORK version.json read made every load wait out the page's 1.5 s timer on
// lie-fi (requests that hang while navigator.onLine is true) or a slow link —
// four one-file loads at a cold RACE! took 6 s. So: the first SETTLED
// apex26-* generation in cacheOrder(), the one matchPreferCurrent serves from,
// and only with nothing local does the network read get GENERATION_NET_MS
// before the answer is "unknown" (0: the page falls back to the registration
// URL's build). NOT the learned name (#10318 M2): an online navigation that
// read version.json N+1 before N+1 installed made an offline worker report a
// generation it was not serving, and the page refused its lazy loads.
const GENERATION_NET_MS = 300;
async function localGeneration() {
  let ordered;
  try { ordered = await cacheOrder(); } catch (_) { ordered = await caches.keys(); }
  for (const n of ordered) {
    const b = cacheBuild(n);
    if (b > 0 && await caches.match(INSTALL_SETTLED_URL, { cacheName: n })) return b;
  }
  return 0;
}
async function servedGeneration() {
  try { const local = await localGeneration(); if (local > 0) return local; } catch (_) { /* unreadable: ask the network */ }
  let timer = null;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(0), GENERATION_NET_MS); });
  try { return await Promise.race([currentCacheName().then(cacheBuild, () => 0), late]); }
  finally { clearTimeout(timer); }
}
// Reply on the transferred port, so a page can bind the answer to the exact
// controller it queried. scriptURL's ?v= is only the registration URL: browser
// updates can execute new bytes at that SAME URL.
self.addEventListener("message", (event) => {
  const port = event.ports && event.ports[0];
  if (event.data && ["apex-offline-status", "apex-offline-retry"].includes(event.data.type) && port) {
    event.waitUntil((async () => {
      try {
        const status = await offlineStatus();
        // Unknown or core-incomplete: the generation may have been evicted (#6629).
        // A generation cleared while this worker lives was checked once already: forget
        // that, or the unforced repair returns early until the browser stops the worker (#14977).
        // An older generation answering for this worker's own means its own is gone too.
        const own = !status.known || status.build === ownBuild();
        if (!status.known || !own) _repairOk = "";
        if (!own || !status.coreReady) event.waitUntil(maybeRepair(!!status.known && own));
        if (event.data.type === "apex-offline-retry" && status._cache && status.coreReady && status._missing.length) {
          const name = CACHE_PREFIX + status.build;
          if (!offlineRetries.has(name)) {
            const retry = pooled(status._missing, 4, (u) => cacheOptionalAsset(status._cache, u, true))
              .catch((e) => swLog("warn", "offline retry: " + e.message))
              .finally(() => offlineRetries.delete(name));
            offlineRetries.set(name, retry);
            event.waitUntil(retry);
          }
          status.retrying = true;
        }
        const { _cache, _missing, ...reply } = status;
        port.postMessage({ type: "apex-offline-status", ...reply });
      } catch (_) { port.postMessage({ type: "apex-offline-status", known: false }); }
      finally { port.close(); }
    })());
    return;
  }
  if (!event.data || event.data.type !== "apex-cache-generation" || !port) return;
  event.waitUntil((async () => {
    try {
      port.postMessage({ type: "apex-cache-generation", build: (await servedGeneration()) || 0 });
    } catch (_) { port.postMessage({ type: "apex-cache-generation", build: 0 }); }
    finally { port.close(); }
  })());
});

// The generation's own list of what it should hold, or null when absent or malformed.
async function offlineRecord(cache, build) {
  const hit = await cache.match(OFFLINE_STATUS_URL);
  if (!hit) return null;
  let record = null;
  try { record = await hit.json(); } catch (_) { /* corrupt: as good as absent */ }
  if (!record || record.build !== build || !Array.isArray(record.required) || !Array.isArray(record.optional)
    || record.required.length + record.optional.length > 2000
    || [...record.required, ...record.optional].some((u) => typeof u !== "string" || u.startsWith("/") || u.includes(":") || u.includes(".."))) return null;
  return record;
}
async function offlineStatus() {
  const build = await servedGeneration();
  const name = CACHE_PREFIX + build;
  if (!build || !(await caches.keys()).includes(name)) return { known: false };
  const cache = await openCache(name), record = await offlineRecord(cache, build);
  if (!record) return { known: false, build };
  const requiredHits = await Promise.all(record.required.map((u) => cache.match(u)));
  const optionalHits = await Promise.all(record.optional.map((u) => cache.match(u)));
  const missing = record.optional.filter((_, i) => !optionalHits[i]);
  return { known: true, build, coreReady: requiredHits.every(Boolean), optionalTotal: record.optional.length,
    optionalMissing: missing.length, retrying: offlineRetries.has(name), _missing: missing, _cache: cache };
}

// Unversioned same-origin assets (no ?v= on the wire): network-first with cache
// fallback. Used for assets/pack/ (MAT layer index) and assets/voice/ (.json +
// .bin pairs from voice-pack.js).
// `fixedCache` (voice): write there, skip the write when the cached copy carries
// the same ETag, and read it before the generations (older ones hold legacy copies).
// A voice key's id is its file name up to the first dot: george-radio.json,
// george-radio.bin and george-radio.opus.bin are one id.
function voiceIdOf(req) {
  return new URL(req.url).pathname.split("/").pop().split(".")[0];
}
// `incomingId` set: this prune runs BEFORE the put. A persona that is not
// already cached needs a free slot, or the put of its bytes is the call that
// hits the quota and the eviction never happens (#10879).
async function pruneVoiceCache(cache, incomingId) {
  const keys = await cache.keys();
  const last = new Map();   // id -> index of its newest key
  keys.forEach((r, i) => last.set(voiceIdOf(r), i));
  const adding = incomingId && !last.has(incomingId) ? 1 : 0;
  const limit = VOICE_KEEP_IDS - adding;
  if (last.size <= limit) return;
  const keep = new Set([...last].sort((a, b) => b[1] - a[1]).slice(0, limit).map((e) => e[0]));
  await Promise.all(keys.filter((r) => !keep.has(voiceIdOf(r))).map((r) => cache.delete(r)));
}
function isQuotaExceeded(err) {
  return !!err && (err.name === "QuotaExceededError" || err.code === 22);
}
// One more persona, not the id we are trying to store. Used when the put still
// throws QuotaExceededError after the pre-put prune: the .json can fit in the
// slot a small pack left, and the .bin that follows it does not (#10879).
async function evictOldestOtherVoice(cache, keepId) {
  const keys = await cache.keys();
  const last = new Map();
  keys.forEach((r, i) => {
    const id = voiceIdOf(r);
    if (id !== keepId) last.set(id, i);
  });
  if (!last.size) return false;
  let oldest = null;
  for (const [id, i] of last) if (oldest === null || i < last.get(oldest)) oldest = id;
  await Promise.all(keys.filter((r) => voiceIdOf(r) === oldest).map((r) => cache.delete(r)));
  return true;
}
// A failed fixed-cache read is a miss. A generation may still have the voice,
// and an unreadable ETag must not prevent storing a successful download.
function matchFixed(req, cacheName) {
  return caches.match(req, { cacheName }).catch(() => undefined);
}
// Two responses carry the same bytes when their ETags match, or, with no ETag on
// either, their Last-Modified dates do (and their Content-Lengths, when both have
// one: Last-Modified is only to the second). No validator: assume changed.
function sameValidator(a, b) {
  const ea = a.headers.get("etag"), eb = b.headers.get("etag");
  if (ea || eb) return !!ea && ea === eb;
  const la = a.headers.get("last-modified"), lb = b.headers.get("last-modified");
  const ca = a.headers.get("content-length"), cb = b.headers.get("content-length");
  return !!la && la === lb && (!ca || !cb || ca === cb);
}
// `staleFirst` (the build-keyed pack manifest, isBuildKeyedManifest): a cached
// copy answers at once and the network revalidates behind it.
function packNetworkFirst(event, req, fixedCache, staleFirst) {
  let cacheWrite = Promise.resolve();
  const network = fetch(req).then((res) => {
    if (res && res.ok) {
      // Clone before returning the body to the page. Neither version.json nor
      // a slow CacheStorage write may hold a successful download hostage.
      const copy = res.clone();
      cacheWrite = (async () => {
        // A forced reload (voice-pack.js after a digest failure) must replace a bad
        // copy that shares the network's ETag (#13064 R10).
        const unchanged = () => { if (copy.body) copy.body.cancel().catch(() => {}); };
        if (fixedCache && req.cache !== "reload") {
          const had = copy.headers.get("etag") && await matchFixed(req, fixedCache);
          if (had && sameValidator(had, copy)) return unchanged();
        }
        const cache = fixedCache ? await openCache(fixedCache) : await runtimeCache();
        if (!cache) return unchanged();
        // Pack (#13722): the generation this put would land in already holds these
        // bytes (same ETag / Last-Modified, a 304-backed 200): skip the full-body
        // put. Only that generation counts; an older one's copy is swept with it.
        if (!fixedCache && req.cache !== "reload") {
          const had = await cache.match(req).catch(() => undefined);
          if (had && sameValidator(had, copy)) return unchanged();
        }
        // Voice only. Other caches still put once; a quota error there is still
        // swallowed by noteCacheWriteFail, and nothing is evicted. A voice put
        // that still exceeds the quota evicts one other persona and retries
        // once, so the .bin can land after its small .json took the first slot.
        if (fixedCache === VOICE_CACHE) {
          const id = voiceIdOf(req);
          await pruneVoiceCache(cache, id).catch(() => {});
          let spare = copy.clone();
          try {
            try {
              await cache.put(req, copy);
            } catch (err) {
              if (!isQuotaExceeded(err) || !await evictOldestOtherVoice(cache, id)) throw err;
              const retry = spare;
              spare = null;
              await cache.put(req, retry);
            }
          } finally {
            if (spare && spare.body) spare.body.cancel().catch(() => {});
          }
        } else {
          await cache.put(req, copy);
        }
        if (fixedCache === VOICE_CACHE) await pruneVoiceCache(cache).catch(() => {});
      })().catch(noteCacheWriteFail);
    }
    return res;
  });
  // Register synchronously; the late write survives even if cached content won.
  event.waitUntil(network.then(() => cacheWrite, () => undefined));
  event.respondWith((async () => {
    // A CacheStorage read that rejects (an iOS storage error) is a miss, never a
    // rejected respondWith: the awaits below sit outside any try (#6633 L4).
    const cached = (fixedCache
      ? matchFixed(req, fixedCache).then((hit) => hit || matchPreferCurrent(req))
      : matchPreferCurrent(req)).catch(() => undefined);
    // The grace period makes a cache hit eligible. Keep the download in the
    // race until that hit actually arrives, even for a build-keyed manifest.
    let timer;
    const fallback = staleFirst ? cached
      : new Promise((resolve) => { timer = setTimeout(() => resolve(cached), NAV_RACE_MS); });
    try {
      const res = await Promise.race([network, fallback]);
      if (res && res.ok) return res;
    } catch (_) { /* offline: the cache below */ }
    finally { if (!staleFirst) clearTimeout(timer); }
    const hit = await cached;
    if (hit) return hit;
    // No cached copy: a slow network is still the only answer there is.
    try { return await network; } catch (_) { return Response.error(); }
  })());
}

// A cached voice .bin answers at once; a miss takes the network-first path (which files it).
function voiceBinCacheFirst(event, req) {
  event.respondWith(matchFixed(req, VOICE_CACHE).then((hit) => {
    if (hit) return hit;
    return new Promise((resolve) => packNetworkFirst({ waitUntil: (p) => event.waitUntil(p), respondWith: (p) => resolve(p) }, req, VOICE_CACHE));
  }));
}

// Content-addressed pack files: assets.js asks for `assets/pack/<file>?h=<md5>`
// with the md5 the manifest records. The URL names the content, so
// a cached copy is always right and no revalidation round trip is owed; a
// rebake changes the md5, hence the URL, hence misses the old entry.
const PACK_HASHED = /^\?h=[0-9a-f]{32}$/;
function isHashedPackRequest(url) {
  return PACK_HASHED.test(url.search) && url.pathname.includes("/assets/pack/") &&
    !url.pathname.endsWith("/manifest.json");
}

// The baked manifest uses MD5 to identify bytes. Web Crypto has no MD5, so
// compute the RFC 1321 digest here before returning or storing a cache miss.
const MD5_SHIFTS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const MD5_CONSTANTS = Int32Array.from({ length: 64 }, (_, i) => Math.floor(2 ** 32 * Math.abs(Math.sin(i + 1))));
function packDigest(bytes) {
  const body = new DataView(bytes);
  const state = new Int32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]);
  const words = new Int32Array(16);
  function processBlock(input, offset) {
    for (let i = 0; i < 16; i++) words[i] = input.getInt32(offset + i * 4, true);
    let a = state[0], b = state[1], c = state[2], d = state[3];
    for (let i = 0; i < 64; i++) {
      let mix, word;
      if (i < 16) { mix = (b & c) | (~b & d); word = i; }
      else if (i < 32) { mix = (d & b) | (~d & c); word = (5 * i + 1) % 16; }
      else if (i < 48) { mix = b ^ c ^ d; word = (3 * i + 5) % 16; }
      else { mix = c ^ (b | ~d); word = (7 * i) % 16; }
      const shift = MD5_SHIFTS[(i >> 4) * 4 + (i % 4)];
      const sum = (a + mix + MD5_CONSTANTS[i] + words[word]) | 0;
      a = d;
      d = c;
      c = b;
      b = (b + ((sum << shift) | (sum >>> (32 - shift)))) | 0;
    }
    state[0] += a; state[1] += b; state[2] += c; state[3] += d;
  }
  const end = bytes.byteLength - bytes.byteLength % 64;
  for (let offset = 0; offset < end; offset += 64) processBlock(body, offset);
  const remainder = bytes.byteLength - end;
  const tail = new Uint8Array(remainder < 56 ? 64 : 128);
  tail.set(new Uint8Array(bytes, end));
  tail[remainder] = 0x80;
  const padded = new DataView(tail.buffer);
  const bits = bytes.byteLength * 8;
  padded.setUint32(tail.length - 8, bits, true);
  padded.setUint32(tail.length - 4, Math.floor(bits / 2 ** 32), true);
  for (let offset = 0; offset < tail.length; offset += 64) processBlock(padded, offset);
  let hex = "";
  for (const word of state) {
    for (let shift = 0; shift < 32; shift += 8) hex += ((word >>> shift) & 0xff).toString(16).padStart(2, "0");
  }
  return hex;
}
// Stamp only copies admitted to CacheStorage. A retained legacy generation
// (or a newer cache opened early by its old worker) may contain unverified bytes.
const VERIFIED_PACK_HEADER = "X-Apex-Verified-Pack-MD5";
async function verifiedPackCopy(response, hash) {
  const body = await response.clone().arrayBuffer();
  if (packDigest(body) !== hash) return null;
  const copy = new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  copy.headers.set(VERIFIED_PACK_HEADER, hash);
  return copy;
}
async function checkedCachedPack(response, hash) {
  if (response.headers.get(VERIFIED_PACK_HEADER) === hash) return response;
  try { return await verifiedPackCopy(response, hash); } catch (_) { return null; }
}
// THE PACK MANIFEST UNDER THE PAGE'S BUILD (#5629): assets.js asks for
// `assets/pack/manifest.json?b=<shell build>`. One deploy ships one manifest, so
// a copy cached under that key was this build's (or, when the fetch crossed a
// deploy, the newer one, which network-first served as well): it answers at
// once and the network revalidates behind it, instead of a stalled link holding
// the pack — and the models waiting on it — for NAV_RACE_MS. The key is the
// shell's build, not this worker's memoised version.json read, so a worker that
// outlived a deploy cannot hand the new shell the old layer index. A new build
// asks a new key, so the key is never carried into the next generation.
const PACK_BUILD_KEY = /^\?b=[1-9][0-9]{0,9}$/;
function isBuildKeyedManifest(url) {
  return PACK_BUILD_KEY.test(url.search) && url.pathname.endsWith("/assets/pack/manifest.json");
}
function packCacheFirst(event, req, hash) {
  let cacheWrite = Promise.resolve();
  function store(copy) {
    cacheWrite = (async () => {
      const cache = await runtimeCache();
      if (cache) await cache.put(req, copy);
    })().catch(noteCacheWriteFail);
  }
  const response = (async () => {
    const hit = await matchPreferCurrent(req, async (candidate) => {
      const checked = await checkedCachedPack(candidate, hash);
      if (!checked) return false;
      if (checked !== candidate) store(checked);   // warm hits need neither a body read nor a digest
      return true;
    }).catch(() => undefined);
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res && res.ok) {
        const checked = await verifiedPackCopy(res, hash);
        if (!checked) return Response.error();
        store(checked);
      }
      return res;
    } catch (_) { return Response.error(); }
  })();
  event.waitUntil(response.then(() => cacheWrite, () => undefined));
  event.respondWith(response);
}

// CAR-STUDIO CODE IS NEVER ANSWERED BY ANOTHER BUILD WHILE THE NETWORK IS UP (#15227). The garage and the class
// cockpit import car-studio/*.mjs by bare URL (and the modules import each other the same way), so cache-first
// handed a new build the previous generation's copy for as long as that cache stayed on disk. Order: this
// worker's OWN generation (its registration's build, not the last version.json read), the network with HTTP
// revalidation (filed in that generation), and any other generation only when the network rejects.
function isCarStudioCode(url) {
  return /^car-studio\/[^?]+\.(?:mjs|js|css)$/.test(url.href.slice(new URL("./", self.location.href).href.length));
}
function carStudioOwnFirst(event, req) {
  const build = ownBuild();
  const own = build > 0 ? CACHE_PREFIX + build : null;
  let cacheWrite = Promise.resolve();
  const response = (async () => {
    const hit = own && await caches.match(req, { cacheName: own }).catch(() => undefined);
    if (hit) return hit;
    let res;
    try { res = await fetch(req, { cache: "no-cache" }); } catch (_) {
      return (await matchPreferCurrent(req)) || Response.error();
    }
    if (res && res.ok) {
      const copy = res.clone();
      cacheWrite = (async () => {
        const cache = own ? await openCache(own) : await runtimeCache();
        if (cache) await cache.put(req, copy);
      })().catch(noteCacheWriteFail);
    }
    return res;
  })();
  event.waitUntil(response.then(() => cacheWrite, () => undefined));
  event.respondWith(response);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // blob: URLs (the player's uploaded music, js/audio/music-lib.js) report the
  // PAGE's origin, so the same-origin test below would wave them through — and
  // cache.put() throws on any non-HTTP scheme, which would fail the request
  // instead of just declining to cache it. Spec says a SW never sees these;
  // the guard is here so that stays true if it ever does.
  if (url.protocol !== "http:" && url.protocol !== "https:") return;
  if (url.origin !== self.location.origin) return;   // never touch cross-origin (Jolpica/OpenF1 data hub)
  if (_killed) return;   // retired: the network answers until this page navigates away
  maybeSweep(event, req.mode === "navigate");

  // APEX HD CONTENT IS NETWORK-ONLY (#7919 C0): no respondWith, no cache write, so no generation (and no carry into
  // the next one) ever holds assets/hd/ bytes. Only GfxQuality.hdUrl() asks for them, on an APEX desktop.
  if (isHdAsset(url.pathname)) return;

  // STREAMED MUSIC ASKS FOR BYTE RANGES (perf-memory M-4b). A phone plays
  // assets/music/ through an <audio> element (js/audio/soundtrack.js
  // streamMusic), and media elements fetch with `Range:` — Safari requires a
  // 206 answer and will not play a whole 200. The cache below holds whole 200s
  // (caches.match ignores Range, and cache.put refuses a 206), so such a request
  // is LEFT TO THE NETWORK: no respondWith, the browser answers it natively.
  // Chosen over slicing a 206 out of a cached body because a streaming phone
  // never fetches a whole track to cache — the cost is that streamed music does
  // not play offline (it skips, then stops); the desktop decode path's plain
  // fetch is still cached as before.
  if (url.pathname.includes("/assets/music/") && req.headers && req.headers.get && req.headers.get("range")) return;

  // Network-first for the HTML shell + version.json: the existing "SHELL
  // VERSION GUARD" in index.html depends on version.json always reflecting the
  // true latest deploy when online, so this SW must never let a cached
  // version.json mask a newer build. It serves that cached copy only when the
  // browser is offline; online, a timeout or failure is an error (failFast below).
  //
  // Racing the fetch against a short timeout (rather than only reacting to a
  // rejected promise) matters because "no network" doesn't always fail fast —
  // a dead/very slow connection can leave fetch() pending far longer than a
  // user will wait, and offline emulation in some embedding contexts (e.g. a
  // browser automation harness) can behave the same way. A navigation then takes
  // the cache fallback once the fetch is clearly not going to resolve promptly
  // (a plain shell page after SHELL_RACE_MS, any other after NAV_RACE_MS, a bust
  // with no new enough cached shell after BUST_WAIT_MS); the
  // real network response, if it does eventually land, still gets cached.
  const isVersion = url.pathname.endsWith("version.json");
  // Shell bust navigations (?b= from index.html's version guard) must never
  // fall back to precached index.html — a slow/dead network would serve the
  // stale shell, and the one-shot sessionStorage guard blocks a second try.
  const isShellBust = req.mode === "navigate" && isShellDocument(url) && url.searchParams.has("b");
  if (req.mode === "navigate" || isVersion) {
    // version.json is NEVER written to the cache here. index.html fetches it as
    // "version.json?_=<Date.now()>", so every launch would put one more entry
    // under a URL (query included) that caches.match can never hit again — an
    // entry per launch until the next build bump sweeps the generation. The
    // precache already holds the bare "version.json" key, which is what the
    // offline fallback below reads.
    // Only a QUERY-LESS navigation is written, and it is written under its own
    // URL. Every deep link (`?b=` shell bust, `?log=`, `?track=`) used to be
    // put under its full URL — one more entry per distinct query, none of
    // which caches.match(req) ever hit again from the fallback below, which
    // reads "index.html". A query navigation is served from the network and,
    // offline, from the precached shell like everything else.
    // The shell REVALIDATES ("no-cache": a conditional request, a 304 reuses
    // the HTTP-cached bytes) — never served unvalidated, so the version guard
    // sees exactly what "no-store" did, minus re-downloading an unchanged
    // shell every launch. version.json and the ?b= bust keep "no-store": each
    // asks for the newest deploy. Only version.json fails fast below; a bust the
    // network cannot answer gets a cached shell at or above b, else bustFallback().
    // https://developer.mozilla.org/en-US/docs/Web/API/Request/cache
    let cacheWrite = Promise.resolve();
    const network = fetch(req, { cache: isVersion || isShellBust ? "no-store" : "no-cache" }).then((res) => {
      if (res && res.ok && isVersion) {
        // The kill switch is read off the version.json the page already asks for.
        const copy = res.clone();
        cacheWrite = copy.json().then((v) => { if (isKillFlag(v)) return killWorker(); }, () => {})
          .catch((e) => swLog("warn", "kill switch failed: " + errMsg(e)));
      }
      if (res && res.ok && !isVersion && url.search === "") {
        // Clone before the page can consume the body. Maintenance belongs to
        // waitUntil, so generation lookup and slow puts cannot delay navigation.
        const copy = res.clone();
        cacheWrite = (async () => {
          const name = await currentCacheName();
          // Require a matching apex-build meta. A captive portal / interstitial
          // that returns HTTP 200 HTML without the marker must not replace the
          // shell (#3293). Missing meta used to fall through via `!m` and get
          // stored as this generation's index.html.
          const m = /<meta name="apex-build" content="(\d+)"/.exec(await copy.clone().text());
          if (m && CACHE_PREFIX + m[1] === name) {
            // runtimeCache(), not openCache(name) (#10318 M3): a learned name newer than this
            // worker's build must not create apex26-<N+1> outside its install.
            const cache = await runtimeCache();
            if (cache) await cache.put(req, copy);
          }
        })().catch(noteCacheWriteFail);
      }
      return res;
    });
    // Register during dispatch, including when a cache fallback wins the race.
    const written = network.then(() => cacheWrite, () => undefined);
    const answer = (async () => {
      const online = typeof navigator !== "undefined" && navigator.onLine;
      // FAIL FAST ONLY WHERE A STALE ANSWER IS WORSE THAN NO ANSWER: version.json
      // (a stale build number makes the shell guard skip its reload). The `?b=`
      // bust used to fail fast too, but in the installed iOS app an error page
      // has no reload control: a bust the network cannot answer (non-ok, slow
      // past BUST_WAIT_MS, offline) now gets bustFallback()'s hop to "./" (#6627). A PLAIN
      // navigation that loses the race while navigator.onLine is true used to
      // return Response.error() too — an installed PWA on a slow link opened to
      // the browser's error page instead of the shell it had precached, and
      // "online" says only that a link exists, not that the host answers. The
      // precached shell is the right answer there: its own version guard
      // refreshes it the moment version.json does come through.
      // A SPENT BUST IS NOT A BUST: a `b` no newer than the shell this cache
      // would serve already landed (the page strips it, but a tab restored or
      // bookmarked on `?b=<n>` still carries it), so it falls back like any
      // query navigation — failing it left that URL on the browser's error
      // page offline and on a slow link, for good.
      const bustShell = isShellBust ? await shellAtLeast(url.searchParams.get("b")) : undefined;
      const failFast = online && isVersion;
      // A navigation is fetched with redirect "manual", so a server redirect comes back as an
      // opaqueredirect (status 0, not ok): the browser follows it, the cached shell must not replace it (#12418 M1).
      const passable = (r) => !!r && (r.ok || (req.mode === "navigate" && r.type === "opaqueredirect"));
      let timer, shellTimer;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), isShellBust && !bustShell ? BUST_WAIT_MS : NAV_RACE_MS);
      });
      try {
        let res;
        if (req.mode === "navigate" && !isShellBust && isShellDocument(url)) {
          const early = new Promise((resolve) => { shellTimer = setTimeout(() => resolve(undefined), SHELL_RACE_MS); });
          res = await Promise.race([network, early]);
          if (res === undefined) {
            const bare = new URL(url.href);
            bare.search = ""; bare.hash = "";
            // A slow cache lookup must not hold up a fresh shell that arrives after the grace period.
            const cached = (async () => (await matchPreferCurrent(req))
              || (url.search && await matchPreferCurrent(bare.href)) || matchPreferCurrent("index.html"))();
            // A late 503 or disconnect must leave the original lookup eligible.
            const fresh = network.then(reply => passable(reply) ? reply : cached, () => cached);
            res = await Promise.race([fresh, cached]);
            if (!res) res = await Promise.race([network, timeout]);
          }
        } else res = await Promise.race([network, timeout]);
        if (passable(res)) return res;
        // A NON-OK version.json while online (a 503 or 404 mid-deploy) is passed
        // through as-is: the cached copy below would hand the guard a stale build
        // number, which is exactly what failing fast exists to prevent (#6633 L3).
        if (failFast) return res || Response.error();
      } catch (_) {
        if (failFast) return Response.error();
      } finally {
        clearTimeout(timer);
        if (shellTimer !== undefined) clearTimeout(shellTimer);
      }
      // Offline: the version request reads the PRECACHED bare key. Without this
      // it fell through to the index.html fallback below and answered a JSON
      // request with the shell's HTML (survivable only because the version
      // guard swallows the parse error).
      if (isVersion) return (await matchPreferCurrent("version.json")) || Response.error();
      if (isShellBust) return bustShell || (await bustFallback(url)) || Response.error();
      const ownURL = new URL(url.href);
      ownURL.search = "";
      ownURL.hash = "";
      const own = (await matchPreferCurrent(req)) || (url.search && await matchPreferCurrent(ownURL.href))
        // A lesson directory URL answers from its precached index.html (#10919).
        || (isLearnPath(url.pathname) && !/\.\w+$/.test(url.pathname)
          && await matchPreferCurrent(ownURL.href.replace(/\/?$/, "/index.html")));
      if (own) return own;
      // The GAME shell answers only the game's own address ("/", a directory
      // URL, "/index.html", or an extensionless deep link). Another root page
      // (controller.html — the "Phone controller" shortcut and the QR landing
      // page — bench.html, cockpit-view.html) that lost the race used to open
      // the game instead; let its late network answer win, else fail honestly.
      if (isShellDocument(url)) {
        const shell = await matchPreferCurrent("index.html");
        if (shell) return shell;
      }
      try { const late = await network; if (late) return late; } catch (_) { /* offline: nothing to show */ }
      return Response.error();
    })();
    event.respondWith(answer);
    // After the page has its answer, a plain online launch checks that this
    // worker's generation is still whole and re-precaches it if not (#6629).
    const repair = req.mode === "navigate" && url.search === "" && isShellDocument(url)
      && !(typeof navigator !== "undefined" && navigator.onLine === false);
    event.waitUntil(repair ? Promise.all([written, answer.then(maybeRepair, maybeRepair)]) : written);
    return;
  }

  // THE BAKED ASSET PACK IS NETWORK-FIRST. assets/pack/ URLs carry no ?v= (the
  // deploy's rewrite stamps only the shell's own tags, and js/render/shared/
  // assets.js asks for bare paths), so cache-first answered a new build's JS
  // with the OLD generation's manifest and strips for the whole first session
  // after a deploy — the layer index IS the MAT id. Network first (HTTP
  // revalidation makes an unchanged file a 304), the cache when the network
  // fails or a cached copy exists and the network is slower than NAV_RACE_MS.
  // The exception is a `?h=<md5>` file (isHashedPackRequest): content-addressed,
  // so cache-first. The build-keyed manifest also answers from cache while
  // revalidating in the background.
  if (url.pathname.includes("/assets/pack/") && !DEV_HOST) {
    if (isHashedPackRequest(url)) packCacheFirst(event, req, url.search.slice(3));
    else packNetworkFirst(event, req, null, isBuildKeyedManifest(url));
    return;
  }

  // RECORDED RADIO VOICES ARE NETWORK-FIRST. assets/voice/*.json and *.bin are
  // fetched as unversioned pairs (js/audio/voice-pack.js); cache-first could
  // keep a rebaked voice stale for the whole cache generation. Same strategy
  // as pack, but filed in the fixed VOICE_CACHE (not each generation). Each response
  // races independently; voice-pack.js verifies the manifest's binary digest
  // before accepting a pair (including old bare keys).
  // The .bin is CACHE-FIRST (#7075): the fresh .json's binary.sha256 is the revalidation, and
  // voice-pack.js re-asks with cache:"reload" (network-first below) when a cached .bin misses it.
  if (url.pathname.includes("/assets/voice/") && !DEV_HOST) {
    if (url.pathname.endsWith(".bin") && req.cache !== "reload" && req.cache !== "no-store") voiceBinCacheFirst(event, req);
    else packNetworkFirst(event, req, VOICE_CACHE);
    return;
  }

  if (isCarStudioCode(url) && !DEV_HOST) { carStudioOwnFirst(event, req); return; }

  // Cache-first for everything else. Every DEPLOYED ?v= URL carries a content
  // hash (pages.yml stamps it while staging), and stills/sfx are filed under
  // their content hash (ASSET_HASH), so a cache hit is always correct — no revalidation needed.
  // A plain address is revalidated on the miss that files it (isPlainAddress).
  //
  // EXCEPT on a dev host. The committed shell reads `?v=dev` for every asset
  // (tools/gen/gen-shell.mjs; hashes exist only in the deploy's staged copy), so a
  // cache-first worker on localhost would pin the first js/css it saw for the
  // life of the cache generation. Network-first there, cache as the offline
  // fallback — tools/check/offline-precache-check.cjs still passes because the
  // fallback is the precache.
  let cacheWrite = Promise.resolve();
  // A still or sfx is read and written under its content key (ASSET_HASH, #7076 17e).
  // A bare request only: an explicit query is the caller's own key.
  const assetKey = !DEV_HOST && !url.search ? assetHashKey(url) : null;
  const key = assetKey || req;
  // The lazy loader's SRI probe (`&probe=1`) asks what the NETWORK holds now: never answered from a
  // cache, never filed (#14172 r6).
  const probe = url.searchParams.has("probe");
  const remember = (res, verified = false) => {
    if (probe) return;
    const copy = res.clone();
    cacheWrite = (async () => {
      if (!verified) await verifyHashedResponse(key, copy);
      const cache = await runtimeCache();
      if (cache) await cache.put(key, copy);
    })().catch(noteCacheWriteFail);
  };
  const response = (async () => {
    const previewCode = PREVIEW_HOST && /\.(?:js|css)$/.test(url.pathname) &&
      /^(?:dev|[0-9]{1,10})$/.test(url.searchParams.get("v") || "");
    if (DEV_HOST || previewCode) {   // cross-origin already returned above
      try {
        const res = await fetch(req);
        if (res && res.ok) {
          remember(res);
          return res;
        }
      } catch (_) { /* offline: fall through to the cache */ }
    }
    const found = {};
    // A throwing learn-script lookup (shell .text(), URL parse) falls back like a miss (#11567 S2).
    const cached = probe ? null : await matchLearnScript(url).catch(() => undefined) || await matchPreferCurrent(key, undefined, found);
    if (cached) {
      // Only an older generation's hit can be promoted: clone() tees the body, and an unread branch is buffered whole (#16222).
      if (found.name && (!_cacheNameKnown || cacheBuild(found.name) < cacheBuild(_cacheNameKnown))) { const copy = cached.clone(); cacheWrite = promoteHit(key, copy, found.name).catch(noteCacheWriteFail); }
      return cached;
    }
    // On a miss there is nothing to fall back to, so a timeout race could only
    // FAIL a slow-but-alive request (and drop its late response uncached) — a
    // no-SW page would have loaded it. Ride the network; error only on reject.
    // A plain address is revalidated (a 304 costs no body), or the browser's own HTTP copy (Pages allows 10
    // minutes) could be filed here as this generation's file until the next update (#15473). A still or sfx keeps
    // the plain fetch: its digest decides what is filed. A caller's stronger mode (the repair's "reload") stands.
    const revalidate = !assetKey && isPlainAddress(url) && req.cache !== "reload" && req.cache !== "no-store";
    let res;
    try { res = await (revalidate ? fetch(req, { cache: "no-cache" }) : fetch(req)); } catch (_) { return Response.error(); }   // the network rejected
    if (res && res.ok) {
      // A still or sfx is shown whatever its digest (a CDN edge can lag the deploy's
      // sw.js); remember() verifies it and files only the bytes the key names.
      if (assetKey) remember(res);
      else {
        try { await verifyHashedResponse(req, res); } catch (_) {
          // A REFUSED HASH IS PERMANENT (#10319): the lazy loader's SRI probe (`&probe=1`)
          // gets a 409, not the error a dropped connection gives, so it stops retrying.
          return probe ? new Response(null, { status: 409, statusText: "Content hash mismatch" }) : Response.error();
        }
        remember(res, true);
      }
    }
    return res;
  })();
  // Keep the write alive without delaying a good response on version.json or
  // CacheStorage. Register synchronously while the fetch event is dispatching.
  // A scenery closure served is a circuit built: the next install keeps it (#7918 m4).
  const sceneryId = sceneryCircuitId(url.pathname);
  event.waitUntil(response.then((res) => Promise.all([cacheWrite, sceneryId && res && res.ok ? noteRecentCircuit(sceneryId) : null])));
  event.respondWith(response);
});
