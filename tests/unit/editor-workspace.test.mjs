import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

function boot(withRail = false, withNested = false, withActions = false, withEntry = false) {
  const { document: doc, dispatch } = makeDom();
  const original = doc.createElement;
  doc.createElement = (tag) => {
    const el = original(tag); el.ownerDocument = doc;
    const append = el.appendChild;
    el.appendChild = (child) => { if (child.parentNode) child.parentNode.removeChild(child); return append(child); };
    el.prepend = (child) => el.insertBefore(child, el.children[0]);
    return el;
  };
  let observe, resize, density, query;
  const media = { matches: true, addEventListener: (_, cb) => { resize = cb; } };
  doc.defaultView = { matchMedia: (q) => { query = q; return media; }, MutationObserver: class {
    constructor(cb) { this.cb = cb; }
    observe(_, o) { if (o.attributeFilter.includes("data-density")) density = this.cb; else observe = this.cb; }
  } };
  const root = doc.createElement("div"), sheet = doc.createElement("div");
  root.id = "camtune";
  sheet.className = "sheet"; root.append(sheet); root.hidden = true;
  const settings = doc.getElementById("pmsettings"), launcher = doc.getElementById("pm-camera");
  const nested = doc.getElementById("freecam"); nested.hidden = true;
  launcher.isConnected = true;
  const restored = []; const nav = { current: () => "visual-studio", show: (page) => restored.push(page) };
  if (withRail) { const rail = doc.getElementById("ct-rail"); sheet.append(rail); }
  if (withEntry) { const entry = doc.getElementById("pc-toggle"); doc.getElementById("ct-rail").append(entry); }
  let foot, action;
  if (withActions) {
    foot = doc.createElement("div"); foot.className = "sheet-foot";
    action = doc.createElement("button"); action.id = "ct-reset";
    const done = doc.createElement("button"); done.id = "ct-close";
    foot.append(action, done); sheet.append(foot);
  }
  const ctx = loadDom(vm.createContext({ document: doc, SettingsNav: nav }));   // Dom.paintPressed (#9550)
  vm.runInContext(fs.readFileSync(new URL("../../js/ui/editor-workspace.js", import.meta.url), "utf8") + "\nglobalThis.api = EditorWorkspace;", ctx);
  const api = ctx.api.attach(root, { entry: withEntry ? "pc-toggle" : null, title: "Camera", note: "Per camera", done: withActions ? "ct-close" : null, rail: withRail ? "ct-rail" : null, launcher: "pm-camera", nav, nested: withNested ? "freecam" : null });
  return { foot, action, nested, doc, nav, settings, launcher, restored, click: () => dispatch(launcher, { type: "click" }), root, sheet, api, workspace: ctx.api, observe: () => observe(), resize: () => resize(), media, density: () => density(), query: () => query };
}

test("preview furniture changes without closing the editor or taking over Escape", () => {
  const { root, sheet, api } = boot();
  api.setPreview(true);
  assert.equal(sheet.dataset.editorView, "preview");
  const toggle = sheet.querySelector("button");
  assert.equal(toggle.textContent, "Edit");
  assert.equal(toggle.getAttribute("aria-pressed"), "true");
  assert.equal(root.getAttribute("data-esc-close"), null);
  toggle.onclick();
  assert.equal(sheet.dataset.editorView, "edit");
});

test("reopening restores controls and mounting is idempotent", () => {
  const { root, sheet, api, workspace, observe } = boot();
  api.setPreview(true); root.hidden = false; observe();
  assert.equal(sheet.dataset.editorView, "edit");
  assert.equal(workspace.attach(root), api);
  assert.equal(sheet.querySelectorAll(".ew-toolbar").length, 1);
  api.setNote("Changes apply to this camera");
  assert.equal(sheet.querySelector(".ew-note").textContent, "Changes apply to this camera");
});

test("short screens collapse tools without dropping them; wide screens expand them", () => {
  const { sheet, media, resize } = boot(true);
  const tools = sheet.querySelector("details");
  assert.equal(tools.open, false);
  assert.equal(tools.querySelector("summary").querySelector("span").textContent, "Scope, presets and preview tools");
  assert.ok(tools.querySelector("#ct-rail"));
  media.matches = false; resize();
  assert.equal(tools.open, true);
  media.matches = true; resize();
  assert.equal(tools.open, false);
});

// #5562: css/tuner.css shows the summary on the sheet's OWN density (SheetShape, own px: UI SIZE moves it) or a narrow
// window. A window-HEIGHT query closed the tools at UI SIZE 50-62 on a 390 px phone, where the sheet is not compact
// and the summary is display:none: every tab, scope, RESET and COPY behind a door with no handle.
test("tools fold on the sheet's own density, never on window height alone", () => {
  const h = boot(true), tools = h.sheet.querySelector("details");
  assert.equal(h.query(), "(max-width: 600px), (orientation: portrait)", "narrow windows and portrait bottom sheets expose the summary");
  h.media.matches = false; h.resize();
  assert.equal(tools.open, true, "a short window whose sheet is not compact keeps its tools open");
  h.sheet.dataset.density = "compact"; h.density();
  assert.equal(tools.open, false, "the sheet going compact folds them (its summary is shown there)");
  tools.open = true;
  h.root.hidden = false; h.observe();
  assert.equal(tools.open, false, "reopening a compact editor starts folded");
  h.sheet.dataset.density = "normal"; h.density();
  assert.equal(tools.open, true, "leaving compact hides the summary, so the tools must be open");
});

test("opening with focus in the tools folds on entry even if density arrives late", () => {
  for (const late of [false, true]) {
    const h = boot(true, false, true), tools = h.sheet.querySelector("details");
    h.media.matches = false; h.resize();
    if (!late) h.sheet.dataset.density = "compact";
    h.action.focus(); h.root.hidden = false; h.observe();
    if (late) { h.sheet.dataset.density = "compact"; h.density(); }
    assert.equal(tools.open, false);
    assert.equal(h.doc.activeElement, tools.querySelector("summary"));
  }
});

test("a tool keeps focus and stays visible when the sheet becomes compact", () => {
  const h = boot(true, false, true);
  h.media.matches = false; h.resize();
  h.action.focus();
  h.sheet.dataset.density = "compact"; h.density();
  assert.equal(h.sheet.querySelector("details").open, true);
  assert.equal(h.doc.activeElement, h.action);
});

test("closing restores the captured Settings page after domain cleanup", () => {
  const h = boot();
  h.settings.hidden = false; h.click();
  h.settings.hidden = true; h.root.hidden = false; h.observe();
  h.root.hidden = true; h.settings.hidden = false; h.observe();
  assert.deepEqual(h.restored, ["visual-studio"]);
  assert.equal(h.doc.activeElement, h.launcher);
});

test("resume and non-Settings entries do not force navigation", () => {
  const h = boot();
  h.settings.hidden = false; h.click();
  h.settings.hidden = true; h.root.hidden = false; h.observe();
  h.root.hidden = true; h.observe();
  assert.deepEqual(h.restored, []);
  h.root.hidden = false; h.observe();
  h.root.hidden = true; h.settings.hidden = false; h.observe();
  assert.deepEqual(h.restored, []);
});


test("nested Free Camera returns to the original Settings page", () => {
  const h = boot(false, true);
  h.settings.hidden = false; h.click();
  h.settings.hidden = true; h.root.hidden = false; h.observe();
  h.root.hidden = true; h.nested.hidden = false; h.observe();
  assert.deepEqual(h.restored, []);
  h.nested.hidden = true; h.root.hidden = false; h.observe();
  h.root.hidden = true; h.settings.hidden = false; h.observe();
  assert.deepEqual(h.restored, ["visual-studio"]);
});

test("abandoning Free Camera clears the suspended Settings origin", () => {
  const h = boot(false, true);
  h.settings.hidden = false; h.click();
  h.settings.hidden = true; h.root.hidden = false; h.observe();
  h.root.hidden = true; h.nested.hidden = false; h.observe();
  h.nested.hidden = true; h.observe();
  h.root.hidden = false; h.observe();
  h.root.hidden = true; h.settings.hidden = false; h.observe();
  assert.deepEqual(h.restored, []);
});

test("missing DOM ownership is a no-op for shallow boot hosts", () => {
  const h = boot();
  assert.equal(h.workspace.attach({}), null);
  assert.equal(h.workspace.attach(null), null);
});


test("secondary editor actions keep their handlers inside tools while Done stays reachable", () => {
  const h = boot(false, false, true);
  const tools = h.sheet.querySelector("details");
  assert.equal(tools.open, false);
  assert.equal(h.foot.querySelectorAll("button").length, 1);
  assert.equal(h.foot.querySelector("button").id, "ct-close");
  assert.equal(tools.querySelector("#ct-reset"), h.action);
  let calls = 0; h.action.onclick = () => calls++;
  tools.open = true; h.action.onclick();
  assert.equal(calls, 1);
});


test("Free Camera stays on the toolbar when compact tools collapse", () => {
  const h = boot(true, false, false, true);
  const tools = h.sheet.querySelector("details");
  const entry = h.doc.getElementById("pc-toggle");
  assert.equal(tools.open, false);
  assert.equal(entry.parentNode, h.sheet.querySelector(".ew-toolbar"));
  assert.equal(tools.contains(entry), false);
  h.media.matches = false; h.resize();
  h.media.matches = true; h.resize();
  assert.equal(entry.parentNode, h.sheet.querySelector(".ew-toolbar"));
});

function garage() {
  const h = boot(), { doc } = h;
  const root = doc.createElement("div"), sheet = doc.createElement("div"), rows = doc.createElement("div"), foot = doc.createElement("div");
  root.hidden = true; sheet.className = "sheet"; rows.id = "ga-rows"; foot.className = "sheet-foot";
  const angleRow = doc.createElement("div"), angle = doc.createElement("select");
  angleRow.className = "set-row"; angle.id = "ga-angle"; angleRow.append(angle);
  const otherRow = doc.createElement("div"); otherRow.className = "set-row";
  const paragraphs = ["Sequence instructions", "Crew instructions", "Lighting instructions"].map(text => {
    const p = doc.createElement("p"); p.className = "adv-help"; p.textContent = text; return p;
  });
  rows.append(paragraphs[0], otherRow, angleRow, paragraphs[1], paragraphs[2]);
  const calls = [], sequences = [["ga-preview-out", "Race start"], ["ga-preview-in", "Pit entry"], ["ga-preview-pit-exit", "Pit exit"], ["ga-preview-home", "Race end"]];
  const buttons = sequences.map(([id]) => { const b = doc.createElement("button"); b.id = id; b.onclick = () => calls.push(id); foot.append(b); return b; });
  const reset = doc.createElement("button"), done = doc.createElement("button");
  reset.id = "ga-reset"; reset.onclick = () => calls.push("reset"); done.id = "ga-close"; foot.append(reset, done);
  const transport = doc.createElement("div"); transport.id = "ga-transport"; transport.hidden = true;
  sheet.append(rows, foot); root.append(sheet, transport);
  const api = h.workspace.attach(root, { rows: "ga-rows", first: "ga-angle", reset: "ga-reset", sequences, done: "ga-close",
    defaultPreview: "ga-preview-out", previewSession: "ga-transport" });
  return { ...h, root, sheet, rows, foot, angleRow, paragraphs, buttons, calls, reset, done, transport, api };
}

test("garage controls start with angle while instructions and Reset stay in closed help", () => {
  const h = garage(), help = h.rows.querySelector("details");
  assert.equal(h.rows.children[0], h.angleRow);
  assert.equal(help.open, false);
  assert.equal(help.querySelector("summary").textContent, "Help and reset");
  assert.deepEqual(help.querySelectorAll(".adv-help"), h.paragraphs);
  assert.equal(h.reset.parentNode, help);
  assert.deepEqual(h.foot.querySelectorAll("button"), [h.done]);
  help.open = true; h.reset.click();
  assert.deepEqual(h.calls, ["reset"]);
});

test("compact garage sequence strip preserves each real preview handler and short label", () => {
  const h = garage(), strip = h.sheet.querySelector(".balanced-row");
  assert.equal(strip.getAttribute("aria-label"), "Preview sequence");
  assert.deepEqual(strip.querySelectorAll("button"), h.buttons);
  assert.deepEqual(h.buttons.map(b => b.textContent), ["Race start", "Pit entry", "Pit exit", "Race end"]);
  for (const b of h.buttons) b.click();
  assert.deepEqual(h.calls, ["ga-preview-out", "ga-preview-in", "ga-preview-pit-exit", "ga-preview-home"]);
});

test("garage furniture survives preview changes and remount without duplicated controls", () => {
  const h = garage();
  h.api.setPreview(true); h.api.setPreview(false);
  assert.equal(h.workspace.attach(h.root), h.api);
  assert.equal(h.sheet.querySelectorAll(".ew-toolbar").length, 1);
  assert.equal(h.sheet.querySelectorAll(".balanced-row").length, 1);
  assert.equal(h.rows.querySelectorAll("details").length, 1);
  assert.deepEqual(h.sheet.querySelector(".balanced-row").querySelectorAll("button"), h.buttons);
});


test("garage toolbar Preview starts the real Race start action only after the user requests it", () => {
  const h = garage();
  h.root.hidden = false; h.observe();
  assert.deepEqual(h.calls, [], "opening the editor does not autoplay");
  h.sheet.querySelector(".ew-preview").click();
  assert.deepEqual(h.calls, ["ga-preview-out"]);
  assert.equal(h.sheet.dataset.editorView, "edit", "new playback visibility belongs to the domain");
});

test("garage toolbar Preview preserves the active sequence and paused editing transport", () => {
  const h = garage();
  h.buttons[3].click(); h.transport.hidden = false;
  h.api.setPreview(false);
  const toggle = h.sheet.querySelector(".ew-preview");
  toggle.click(); toggle.click(); toggle.click();
  assert.deepEqual(h.calls, ["ga-preview-home"], "the Race start action never replaces an existing Return session");
  assert.equal(h.transport.hidden, false);
  assert.equal(h.sheet.dataset.editorView, "preview");
});

test("generic editor Preview remains furniture-only", () => {
  const h = boot(); let calls = 0;
  h.doc.getElementById("ga-preview-out").onclick = () => calls++;
  h.sheet.querySelector(".ew-preview").click();
  assert.equal(calls, 0);
  assert.equal(h.sheet.dataset.editorView, "preview");
});


test("stopping a toolbar-launched garage preview returns to visible edit controls", () => {
  const h = garage(), toggle = h.sheet.querySelector(".ew-preview");
  // Domain playback owns sheet visibility. Its Stop restores the sheet without
  // calling furniture APIs, as setup-camera's start/stop preview contract does.
  h.doc.getElementById("ga-preview-out").onclick = () => { h.sheet.hidden = true; h.transport.hidden = false; };
  toggle.click();
  assert.equal(h.sheet.hidden, true);
  assert.equal(h.transport.hidden, false);
  h.transport.hidden = true; h.sheet.hidden = false;
  assert.equal(h.sheet.hidden, false);
  assert.equal(h.sheet.dataset.editorView, "edit");
  assert.equal(toggle.textContent, "Preview");
  assert.equal(toggle.getAttribute("aria-pressed"), "false");
});

test("the live tuner toolbar keeps preview and camera controls available", () => {
  const h = boot(true, false, true, true);
  const toolbar = h.sheet.querySelector(".ew-toolbar");
  assert.equal(h.doc.getElementById("pc-toggle").parentNode, toolbar);
  assert.equal(toolbar.querySelectorAll("button").some(el => el.textContent === "Arrange this screen"), false);
});

// #11857 L1: upright, the workspace is a bottom sheet (top:auto, bottom:0, 46svh tall, divided by the sheet zoom), so
// the top of a portrait phone stays the live preview of the car being tuned.
test("a portrait window docks the editor workspace as a bottom sheet", async () => {
  const { cssRules } = await import("../helpers/css-rules.mjs");
  const css = fs.readFileSync(new URL("../../css/tuner.css", import.meta.url), "utf8");
  const sel = ":is(#lighting-inner, #camtune-inner, #flyby-inner, #garrival-inner).editor-workspace[data-editor-view]";
  const rule = cssRules(css).find((r) => r.selector === sel && r.decls.has("height") && r.context.some((c) => /orientation:\s*portrait/.test(c)));
  assert.ok(rule, "the portrait block targets the four editor workspaces");
  assert.equal(rule.decls.get("bottom"), "0");
  assert.equal(rule.decls.get("top"), "auto");
  assert.equal(rule.decls.get("left"), "0");
  assert.equal(rule.decls.get("right"), "0");
  assert.equal(rule.decls.get("height"), "calc(46svh / var(--sheet-eff-scale, var(--ui-scale)))",
    "46svh, zoom-corrected; css-vh-svh-pair-9479 guards the 46vh fallback before it");
  const preview = cssRules(css).find((r) => r.selector === sel.replace("[data-editor-view]", '[data-editor-view="preview"]')
    && r.context.some((c) => /orientation:\s*portrait/.test(c)));
  assert.equal(preview?.decls.get("height"), "auto", "PREVIEW shrinks to its toolbar on the bottom edge");
  // Pinned, not left to source order over the earlier `[data-editor-view="preview"] { bottom: auto }` rule (#12141 F3).
  assert.equal(preview?.decls.get("bottom"), "0", "PREVIEW stays on the bottom edge in portrait");
  const raised = cssRules(css).find((r) => r.selector.startsWith("body:has(#ga-transport[data-editing]:not([hidden]))") && r.context.some((c) => /orientation:\s*portrait/.test(c)));
  assert.equal(raised?.decls.get("bottom"), "auto", "an editing transport owns the bottom edge; PREVIEW goes to the top inset");
});

test("a drawer strip has no side bleed to scroll into, and TEAR hides under a docked editor (#16015 R2, R5)", async () => {
  const { cssRules } = await import("../helpers/css-rules.mjs");
  const css = fs.readFileSync(new URL("../../css/tuner.css", import.meta.url), "utf8");
  const rules = cssRules(css);
  // Once in the compact block (nested, so counted as text) and once in the portrait block.
  const count = (text) => css.split(text).length - 1;
  assert.equal(count(".ew-tools :is(#lt-tabs, #ct-modes, #fb-shots) { margin-inline: 0; padding-left: 0; }"), 2);
  assert.equal(count(".ew-tools > :is(#lt-rail, #ct-rail, #fb-rail) { overflow-x: clip; }"), 2);
  const tear = rules.find((r) => r.selector === "body.lt-open:not([data-dock-edit]) #tear-off-btn");
  assert.equal(tear?.decls.get("visibility"), "hidden", "hud.css's layout layer owns its display, so a display:none here would lose");
});

// #12141 F1: a bottom sheet publishes no right rail. --dock-w/--dock-px drop to 0 and --dock-pb carries the sheet's
// painted height, so the preview transport, the photo pad controls and the HOLD card sit above it, not beside a rail.
// #15983: sideways PREVIEW is only a toolbar, so LOOK and climb/dive stand under it at the screen's right edge, and the
// sticks take the height the bar leaves. Beside the panel, all four crossed the bar at 852x393 from UI SIZE 130.
test("a sideways PREVIEW moves the photo pad under the toolbar, clear of the camera bar", async () => {
  const { cssRules, decl } = await import("../helpers/css-rules.mjs");
  const css = fs.readFileSync(new URL("../../css/hud.css", import.meta.url), "utf8");
  const block = css.split("@media (orientation: landscape) {").map((s) => s.split("\n}\n")[0]).find((s) => s.includes('[data-editor-view="preview"][data-density="compact"]')) || "";
  const pad = cssRules(block.slice(block.indexOf("{") + 1));   // the nested rules, without the host selector
  const right = (part) => decl(pad, "& " + part, "right");
  assert.deepEqual({
    stick: decl(pad, "& #photo-controls", "--pc-max-diameter")?.split(", calc(((")[0], bottom: decl(pad, "& :is(.pc-move-wrap, .pc-look-wrap, .pc-altcol)", "bottom"),
    look: right(".pc-look-wrap"), climb: right(".pc-altcol"), row: decl(pad, "& .pc-altcol", "flex-direction"),
    pad: decl(pad, "& #photo-controls", "--pc-pad"), size: decl(pad, "& .pc-btn", "width"),
    // Upright at UI SIZE 175 and 200: UA padding pushed climb/dive off screen, and LOOK stood on it.
    padding: decl(cssRules(css), ".pc-btn", "padding"), upright: decl(cssRules(css), "body.lt-open:not(.pc-nopanel) .pc-look-wrap", "left", { context: /portrait/ })?.includes("max(16px + var(--pc-move-space), 10px + 3.4 * var(--fs-micro))"),
  }, {
    stick: "min(calc(var(--pc-h) - 8px - var(--pc-bar-h, 120px) - var(--pc-label-space))", bottom: "calc(8px + var(--sab) / var(--ui-scale))",
    look: "calc(38px + 2 * var(--pc-pad) + var(--sar) / var(--ui-scale))", climb: "calc(10px + var(--sar) / var(--ui-scale))", row: "row",
    pad: "max(56px, min(var(--steer), calc(var(--pc-h) - 230px / var(--pc-control-z))))", size: "var(--pc-pad)", padding: "0", upright: true,
  });
});

test("a portrait bottom sheet publishes --dock-pb, not a right rail", async () => {
  const { cssRules } = await import("../helpers/css-rules.mjs");
  const read = (f) => cssRules(fs.readFileSync(new URL("../../" + f, import.meta.url), "utf8"));
  const tuner = read("css/tuner.css");
  const portrait = (r) => r.context.some((c) => /orientation:\s*portrait/.test(c));
  const body = (view) => tuner.find((r) => portrait(r) && r.selector.startsWith("body:is(:root > *):has(> :where(")
    && r.selector.endsWith(".editor-workspace[data-editor-view" + view + "])"));
  const any = body(""), edit = body('="edit"');
  assert.ok(any, "any portrait workspace view zeroes the rail");
  assert.equal(any.decls.get("--dock-w"), "0px");
  assert.equal(any.decls.get("--dock-px"), "0px");
  assert.equal(edit?.decls.get("--dock-pb"), "46svh", "EDIT publishes the sheet height");
  assert.equal(tuner.find((r) => r.selector === ":root" && r.decls.has("--dock-w"))?.decls.get("--dock-pb"), "0px");
  const transport = tuner.find((r) => r.selector === "#ga-transport[data-editing]");
  assert.equal(transport?.decls.get("bottom"), "calc(max(var(--sab), var(--dock-pb)) + 8px)", "the transport stands on the sheet");
  assert.equal(transport?.decls.get("right"), "calc(max(var(--sar), var(--dock-px)) + 16px)");
  const hud = read("css/hud.css").filter(portrait);
  const foot = "calc(20px + max(var(--sab), var(--dock-pb)) / var(--ui-scale)";
  for (const sel of [".pc-move-wrap", ".pc-look-wrap", ".pc-altcol"]) {
    const r = hud.find((x) => x.selector === "body.lt-open:not(.pc-nopanel) " + sel);
    assert.equal(r?.decls.get("bottom")?.startsWith(foot), true, sel + " stands on the sheet in portrait");
  }
  // #15958: PREVIEW publishes no height, so the pad itself reserves the tallest toolbar (350px of 932), or the compact one (193px + --sab).
  const pad = (tail) => hud.find((r) => r.selector.startsWith("body.lt-open:not(.pc-nopanel):has(") && r.selector.endsWith('[data-editor-view="preview"]' + tail + ") #photo-controls"))?.decls.get("--dock-pb");
  assert.equal(pad(""), "40svh"); assert.equal(pad('[data-density="compact"]'), "calc(190px + var(--sab))");
  const hold = read("css/loading.css").find((r) => r.selector === '#loading[data-phase="hold"]' && r.decls.has("padding-bottom"));
  assert.equal(hold?.decls.get("padding-bottom"), "max(var(--safe-b), var(--kb), var(--dock-pb))", "the HOLD card centres above the sheet");
});

// #16015 R1: #15767 folds the tools by default, and the tabs and profile line are inside them.
test("the folded drawer names what is being edited", () => {
  const { sheet, api } = boot(true);
  const tools = sheet.querySelector("details"), now = tools.querySelector("summary").querySelector("b");
  assert.equal(tools.open, false, "the tools still fold by default");
  assert.equal(now.textContent, "", "nothing named until the editor says so");
  api.setNow("HELMET");
  assert.equal(now.textContent, "HELMET");
  assert.equal(tools.querySelector("summary").querySelector("span").textContent, "Scope, presets and preview tools", "the label still says what opening it offers");
});

// #16015 R4: the strip had no width when the camera tuner picked its tab, so HELMET stayed at x=1812 on an 852 px phone.
test("opening the editor or its drawer centres the selected tab, sideways only", () => {
  const { root, sheet, doc, observe } = boot(true);
  const tools = sheet.querySelector("details"), strip = doc.createElement("div"), tab = doc.createElement("button");
  tab.setAttribute("role", "tab"); tab.setAttribute("aria-selected", "true");
  strip.append(tab); tools.append(strip);
  let hidden = true;
  Object.assign(strip, { scrollLeft: 0 });
  Object.defineProperties(strip, { scrollWidth: { get: () => hidden ? 0 : 1000 }, clientWidth: { get: () => hidden ? 0 : 200 }, offsetWidth: { get: () => hidden ? 0 : 200 } });
  // Painted at half size (UI SIZE zoom 0.5): the strip is 100 px wide on screen, the tab centre 400 px from its left edge.
  strip.getBoundingClientRect = () => ({ left: 50, width: hidden ? 0 : 100 });
  tab.getBoundingClientRect = () => ({ left: 430 - strip.scrollLeft / 2, width: 40 });
  root.hidden = false; observe();
  assert.equal(strip.scrollLeft, 0, "a strip inside the folded drawer has no width to scroll");
  hidden = false;
  tools.open = true;
  tools.dispatchEvent({ type: "toggle" });
  assert.equal(strip.scrollLeft, 700, "(400 - 50) painted px is 700 local px");
  strip.scrollLeft = 0; root.hidden = true; observe(); root.hidden = false; observe();
  assert.equal(strip.scrollLeft, 700, "a panel that opens unfolded centres it without a toggle");
});
