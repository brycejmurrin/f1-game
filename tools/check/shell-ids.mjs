#!/usr/bin/env node
// @doc Every element id the JS looks up must exist: shell, runtime-created, or reported as dynamic. `--json`.
// @skill check-changes
/**
 * shell-ids.mjs — the shell<->JS id contract.
 *
 *   node tools/check/shell-ids.mjs          # report; exit 1 on a missing id
 *   node tools/check/shell-ids.mjs --json   # {ok, missing, dynamic, counts}
 *
 * WHY THIS EXISTS. `js/game.js` defines `const $ = (id) =>
 * document.getElementById(id)` and hands it out on the G facade, so most
 * modules reach the DOM through `$("some-id")`. `$` returns null for an id
 * that is not there, and the overwhelming majority of call sites immediately
 * dereference — `$("mb-race").onclick = ...` — so a renamed or deleted shell
 * id is a TypeError, not a no-op. Script tags are `defer`, so the DOM is
 * always parsed by then: this can only fire on a rename, never on a race.
 *
 * The project had already found this. `js/game.js` guards ONE such call with
 * the comment "Optional markup must not turn one missing screen into a
 * whole-app boot failure" — and the primary menu buttons beside it are
 * unguarded. This tool finishes that thought.
 *
 * WHY IT IS STATIC. tools/lib/game-vm.cjs cannot catch this: its
 * `getElementById` MANUFACTURES an element for any id on demand (it has to, or
 * game.js could not boot headlessly), so all 248 VM tests are blind to the
 * whole class by construction. The check has to read the shell instead.
 *
 * DYNAMIC READS ARE REPORTED, NOT GUESSED. `$(domId + "-none")` takes a
 * function parameter; its id set is not statically knowable. Those are listed
 * and counted — the same report-don't-guess contract tools/gen/move-tree.mjs
 * uses for paths built from separate segments — and the count is ratcheted
 * (`dynamicIdReads` in tests/data/ratchets.json) so the unknowable set can
 * shrink but not grow.
 */
import { exitIfHelp } from "../lib/cli-args.mjs";
exitIfHelp(process.argv[1]?.endsWith("/shell-ids.mjs") ? process.argv.slice(2) : [], "Usage: node tools/check/shell-ids.mjs [options]\nEvery element id the JS looks up must exist: shell, runtime-created, or reported as dynamic. `--json`.\n--help prints this and exits 0.");
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as espree from "espree";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Direct lookups: `document.getElementById("x")`, `$("x")` and the façade's `G.$("x")`.
 *  A helper with any other name (`el`, `byId`) is matched by how the file DEFINES it
 *  (helperReads): several files use `el("div")` as a createElement wrapper. */
const READ_RE = /(?:document\.getElementById|(?<![\w$])\$)\(\s*(["'])((?:(?!\1)[^\\\n])+)\1\s*\)/g;
const QS_RE = /querySelector(?:All)?\(\s*(["'])#([A-Za-z0-9_-]+)/g;   // either quote (#10918); the id is group 2
/** A lookup whose argument is not a string literal — unknowable statically. */
const DYNAMIC_RE = /(?:document\.getElementById|(?<![.\w$])\$)\(\s*(?!["'])([^)]{1,60})\)/g;

const isNode = (v) => !!v && typeof v === "object" && typeof v.type === "string";
const kids = (n) => Object.entries(n).filter(([k]) => k !== "loc" && k !== "range").flatMap(([, v]) => Array.isArray(v) ? v : [v]).filter(isNode);
const someNode = (n, hit) => hit(n) || kids(n).some((k) => someNode(k, hit));
const isFn = (n) => /^(?:ArrowFunctionExpression|FunctionExpression|FunctionDeclaration)$/.test(n?.type || "");

/** True for a function that only returns `….getElementById(<its first parameter>)`, guards allowed. */
function isLookupFn(fn) {
  const id = isFn(fn) && fn.params[0]?.type === "Identifier" ? fn.params[0].name : null;
  if (!id) return false;
  const only = fn.body.type === "BlockStatement" ? (fn.body.body.length === 1 ? fn.body.body[0] : null) : fn.body;
  if (!only || (fn.body.type === "BlockStatement" && only.type !== "ReturnStatement")) return false;
  return someNode(only, (n) => n.type === "CallExpression" && n.callee.type === "MemberExpression"
    && n.callee.property.name === "getElementById" && n.arguments[0]?.type === "Identifier" && n.arguments[0].name === id);
}

/** Literal ids passed to a lookup helper the file defines, e.g. `const el = (id) => document.getElementById(id)`:
 *  [{ id, line }]. Scope-aware, so a creator `el(tag)` in the same file is not a lookup. */
export function helperReads(src, file = "<src>") {
  if (!/getElementById\(\s*[\w$]+\s*\)/.test(src)) return [];
  const out = [];
  const walk = (n, outer) => {
    let scope = outer;
    if (isFn(n) || n.type === "Program" || n.type === "BlockStatement" || /^For/.test(n.type) || n.type === "CatchClause") {
      scope = new Map([["", outer]]);
      for (const p of n.params || []) someNode(p, (x) => { if (x.type === "Identifier") scope.set(x.name, false); return false; });
      const decls = Array.isArray(n.body) ? n.body : [n.init, n.left].filter(isNode);
      for (const d of decls) {
        if (d.type === "FunctionDeclaration") scope.set(d.id.name, isLookupFn(d));
        if (d.type === "VariableDeclaration") for (const v of d.declarations) {
          if (v.id.type === "Identifier") scope.set(v.id.name, isLookupFn(v.init));
          else someNode(v.id, (x) => { if (x.type === "Identifier") scope.set(x.name, false); return false; });   // const { el } = G
        }
      }
    }
    if (n.type === "CallExpression" && n.callee.type === "Identifier" && n.callee.name !== "$"
      && n.arguments[0]?.type === "Literal" && typeof n.arguments[0].value === "string") {
      let s = scope;
      while (s && !s.has(n.callee.name)) s = s.get("");
      if (s && s.get(n.callee.name)) out.push({ id: n.arguments[0].value, line: n.loc.start.line });
    }
    for (const k of kids(n)) walk(k, scope);
  };
  let ast;
  try { ast = espree.parse(src, { ecmaVersion: "latest", loc: true }); }
  catch (e) { throw new Error(`shell-ids: cannot parse ${file}: ${e.message}`); }
  walk(ast, null);
  return out;
}

// These literal reads run in the isolated preview document, never index.html.
// Verify against that actual host rather than treating its IDs as exemptions.
const AUXILIARY_HOSTS = {
  "js/ui/companion-return.js": { shells: ["controller.html", "overlay.html"], ids: ["companion-appearance-return"] },
  "js/ui/screen-regions.js": { shells: ["controller.html"], ids: ["ctl", "lay-arrange"] },
  "js/camera/cockpit-preview.js": { shells: ["cockpit-view.html"], ids: ["view", "hud", "tip", "err"] },
};

/** Ids that exist at runtime but are declared by neither the shell nor a plain
 *  `.id =` assignment — each is built by a helper that takes the id as an
 *  ARGUMENT, so no static scan can see the declaration. Same contract as
 *  KNOWN_EXTERNAL_READS in tests/unit/global-registry.test.mjs: every entry is a
 *  decision with its reason, and the list may only shrink without a note here. */
export const RUNTIME_IDS = {
  "pm-cvd": "appearance-opts SettingRow.build COLOUR VISION; byId is the mount-once guard and the paint reads are null-guarded.",
  "pm-appicon": "appearance-opts SettingRow.build APP ICON; byId is the mount-once guard and the paint reads are null-guarded.",
  "pm-captions": "captions.js SettingRow.build CAPTIONS; byId is the mount-once guard.",
  "freecam-inner": "free-cam.js mk() builds the free camera sheet; both photo-studio-ui reads are null-guarded.",
  "fc-rows": "free-cam.js mk() builds the pane inside #freecam-inner; photo-studio.js reads it once the panel exists.",
  "pm-recover": "js/game.js builds the pause card's RECOVER CAR tile in #pm-quick-doors with Object.assign; refreshPause hides it in a replay, null-guarded (#14478).",
  "pm-padgasdz": "SteerTuning mounts the controller pedal dead-zone rows beside Stick Saturation. This lookup prevents mounting the rows twice.",
  "pm-assists": "SteerTuning mounts the ASSISTS ADAPTIVE/MANUAL row under DRIVING HELP with SettingRow.build (#13580); the lookup prevents mounting the row twice.",
  "pm-look-popups": "ScreenLooks.build creates each appearance fold from its screen ID when Appearance opens. The shared popup picker focuses this fold.",
  "as-master": "AudioPanel builds the MASTER SOUND row with SettingRow.build above the MUSIC & SOUND folds (#5584; the shell's node count is a shrink-only ratchet); its one read goes through SettingRow.paint, which is null-guarded",
  "rs-aipace": "RaceSettings builds the AI PACE row after DIFFICULTY with SettingRow.build (#10052). Its lookups are null-guarded.",
  "rs-damage": "RaceSettings builds the DAMAGE row after RELIABILITY with SettingRow.build when DamageHandling is available (#10052). Its lookups are null-guarded.",
  "rs-wind": "RaceSettings builds the WIND row after DIRTY AIR with SettingRow.build (#10052). Its lookups are null-guarded.",
  "rs-format": "RaceSettings builds the LAST OUT FORMAT row after DUEL with SettingRow.build (#9563). Its lookups are null-guarded.",
  "ga-shots-row": "GarageArrival buildRows() makes the GARAGE ENTER & LEAVE camera / shot-length / after-race rows from its tables (the shell's node count is a shrink-only ratchet); every read in bindSettings is null-guarded",
  "ga-slowmo": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-sound": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-cue": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-cue-home": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-rear": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-move": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-sway": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-zoom": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-light": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-swell": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-captions": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-bars": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-light-home": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-shot1": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-shot2": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-shot3": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-height": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-door": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-hold": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-carspeed": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-endbeat": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-after": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-start": "GarageArrival buildRows() AFTER_ON (EACH MOMENT, #4745 A2), the same null-guarded reads",
  "ga-pit-in": "GarageArrival buildRows() AFTER_ON (EACH MOMENT, #4745 A2), the same null-guarded reads",
  "ga-pit-out": "GarageArrival buildRows() AFTER_ON (EACH MOMENT, #4745 A2), the same null-guarded reads",
  "ga-crew-home": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-result": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "ga-race": "GarageArrival buildRows(), same table and the same null-guarded reads",
  "pm-btnshape":      "DockLayout.create builds the BUTTON SHAPE row with SettingRow.build under BUTTON OPACITY (shell node count is a shrink-only ratchet); its lookups are null-guarded",
  "as-slang":         "audio/panel.js builds the SPOKEN LANGUAGE row with SettingRow.build after RADIO SOUND (the shell's node count is a shrink-only ratchet); its paint/wire reads are null-guarded",
  "pm-ckfinish-wheel": "CockpitFinishes.initUI builds pm-ckfinish-<name> through SettingRow.build for wheel/body/halo; this null-guarded lookup prevents duplicate insertion",
  "cs-model": "car-studio/garage.mjs creates the session car selector on first menu visit. Change Car reads it only when installed.",
  "cs-tab-tune": "SetupUI creates cs-tab-<tab.id> buttons dynamically; SetupExperiments reads the TUNE tab after the garage panel is built",
  "apex-lazy-integrity": "bump-cache.mjs adds the full lazy-script SRI map only to staged deployments; ScriptLoader treats its absence in dev and legacy shells as optional",
  "ps-panel":          "PhotoStudio mk() builds the photo controls panel; setup-camera uses a null-guarded read to exclude it from orbit gestures",
  "pm-three-path":     "renderer-picker addBtn(), and only when the backend files exist — the read at paintPresent() is null-guarded",
  "pm-car-reflect":    "renderer-picker addBtn() CAR REFLECTIONS, injected only when the three files exist — every read is null-guarded",
  "pm-screenshots":    "renderer-picker addBtn(), same condition and same null-guarded read",
  "pm-save-shot":      "renderer-picker addBtn()",
  "pm-metrics":        "metrics-overlay makeMetricsBtn(), guarded by its own getElementById check",
  "pm-metrics-page":   "metrics-overlay makeMetricsBtn()",
  "pm-metrics-pos":    "metrics-overlay makeMetricsBtn()",
  "pm-metrics-size":   "metrics-overlay makeMetricsBtn()",
  "pm-metrics-logns":  "metrics-overlay makeMetricsBtn()",
  "pm-metrics-loglvl": "metrics-overlay makeMetricsBtn()",
  "pm-halo":           "cockpit-opts builds its rows from a table whose entries carry `id`",
  "pm-looklatch":      "CamFeel SettingRow.build LOOK BACK LATCH; getElementById is the mount-once guard",
  "pm-motion":         "a11y-opts SettingRow.build REDUCE MOTION; getElementById is the mount-once guard",
  "pm-focus":          "a11y-opts SettingRow.build KEYBOARD FOCUS; getElementById is the mount-once guard",
  "pm-cbcues":         "a11y-opts SettingRow.build COLOURBLIND CUES; getElementById is the mount-once guard",
  "pm-hold-throttle":  "a11y-opts SettingRow.build GAS hold/toggle; getElementById is the mount-once guard",
  "pm-hold-lookback":  "a11y-opts SettingRow.build LOOK BACK hold/toggle; getElementById is the mount-once guard",
  "pm-xr-mode":        "xr-opts SettingRow.build creates VR MODE / VR RENDERER rows; the getElementById is the mount-once guard",
  "fb-in-ease":        "flyby-panel selectRow() builds it from a concatenated id; the one read is null-guarded",
  // Runtime soft-present overlay: GLX (HeadlessChrome) and TLX (WebGPU soft
  // path) insert #game-soft; reads are null-guarded with a documented else.
  "game-soft":         "js/render/glx/glx.js + js/render/three/tlx.js — null-guarded soft-present overlay",
  // Seen once single-quoted querySelector reads were scanned (#10918):
  "cg-contents":       "career-ui mountContentsNav(\"cg-body\", \"cg-contents\") sets nav.id from its argument; closeGuide's querySelectorAll finds nothing until then",
  "tt-presets":        "thumb-trainer builds the chip group with el(\"div\", { id: \"tt-presets\" }); the querySelectorAll reads run after the build",
};

const jsFiles = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!e.name.startsWith(".") && e.name !== "node_modules") jsFiles(p, out); }
    else if (e.name.endsWith(".js")) out.push(p);
  }
  return out;
};

export function scan(root = ROOT) {
  const shell = fs.readFileSync(path.join(root, "index.html"), "utf8");
  // Declared: the shell, plus every id JS creates at runtime — an `.id = "x"`
  // assignment or an id="" inside an HTML string it injects.
  // Count shell id= occurrences so a duplicate id (two elements, one name) is
  // visible — document.getElementById only ever returns the first, which is
  // how pm-brakecue once hid a dead steering slider behind a set-row div.
  const shellIds = [...shell.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  const shellCounts = new Map();
  for (const id of shellIds) shellCounts.set(id, (shellCounts.get(id) || 0) + 1);
  const duplicates = [...shellCounts.entries()].filter(([, n]) => n > 1)
    .map(([id, n]) => ({ id, count: n })).sort((a, b) => a.id.localeCompare(b.id));
  const declared = new Set(shellIds);
  const files = jsFiles(path.join(root, "js"));
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    for (const m of src.matchAll(/\.id\s*=\s*["'`]([A-Za-z0-9_-]+)["'`]/g)) declared.add(m[1]);
    for (const m of src.matchAll(/\bid=\\?["']([A-Za-z0-9_-]+)\\?["']/g)) declared.add(m[1]);
    for (const m of src.matchAll(/\bDom\.skipButton\(\{\s*id:\s*["']([A-Za-z0-9_-]+)["']/g)) declared.add(m[1]);   // the one SKIP builder (#9576 m2)
  }

  const read = new Map();      // id -> first site
  const dynamic = [];          // { file, line, expr }
  const auxiliaryMissing = [], mainReads = new Map();
  for (const f of files) {
    const rel = path.relative(root, f).replace(/\\/g, "/");
    const auxiliary = AUXILIARY_HOSTS[rel];
    const hosts = (auxiliary?.shells || []).map(shell => {
      const hostPath = path.join(root, shell);
      const html = fs.existsSync(hostPath) ? fs.readFileSync(hostPath, "utf8") : "";
      return { shell, ids: new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1])) };
    });
    const note = (id, line) => {
      const site = `${rel}:${line}`;
      if (!read.has(id)) read.set(id, site);
      if (auxiliary && auxiliary.ids.includes(id)) {
        const absent = hosts.filter(host => !host.ids.has(id));
        if (absent.length && !auxiliaryMissing.some(v => v.id === id && v.site === site))
          auxiliaryMissing.push({ id, site, hosts: absent.map(host => host.shell) });
      } else if (!mainReads.has(id)) mainReads.set(id, site);
    };
    const src = fs.readFileSync(f, "utf8");
    for (const r of helperReads(src, rel)) note(r.id, r.line);
    src.split("\n").forEach((line, i) => {
      for (const re of [READ_RE, QS_RE]) for (const m of line.matchAll(re)) note(m[2], i + 1);
      DYNAMIC_RE.lastIndex = 0;
      let d;
      while ((d = DYNAMIC_RE.exec(line))) dynamic.push({ file: rel, line: i + 1, expr: d[1].trim() });
    });
  }

  const missing = [...mainReads.keys()].filter((id) => !declared.has(id) && !(id in RUNTIME_IDS))
    .map((id) => ({ id, site: mainReads.get(id) })).concat(auxiliaryMissing).sort((a,b)=>a.id.localeCompare(b.id));
  return { declared, read, missing, dynamic, duplicates,
    counts: { declared: declared.size, read: read.size, missing: missing.length, dynamic: dynamic.length, duplicates: duplicates.length } };
}

/** The ratcheted number: lookups whose id cannot be known without running the code. */
export const dynamicIdReads = (root = ROOT) => scan(root).dynamic.length;

function main() {
  const r = scan();
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({
      ok: !r.missing.length && !r.duplicates.length,
      missing: r.missing, duplicates: r.duplicates, dynamic: r.dynamic, counts: r.counts,
    }, null, 2));
    process.exitCode = (r.missing.length || r.duplicates.length) ? 1 : 0;
    return;
  }
  for (const { id, site } of r.missing) {
    console.log(`MISSING  "${id}" is looked up at ${site} but no element declares it`);
  }
  for (const { id, count } of r.duplicates) {
    console.log(`DUP  id="${id}" appears ${count} times in index.html — getElementById returns only the first`);
  }
  console.log(`shell-ids: ${r.counts.read} ids looked up by literal, ${r.counts.declared} declared, ` +
    `${r.counts.dynamic} built from variables (reported, not checked)` +
    (r.counts.duplicates ? `, ${r.counts.duplicates} duplicated` : ""));
  if (r.missing.length) console.log(`\n${r.missing.length} MISSING — a lookup that returns null, and most call sites dereference immediately.`);
  if (r.duplicates.length) console.log(`\n${r.duplicates.length} DUPLICATE — two elements, one name; the later one is unreachable by id.`);
  process.exitCode = (r.missing.length || r.duplicates.length) ? 1 : 0;
}

if (isMain(import.meta.url)) main();
