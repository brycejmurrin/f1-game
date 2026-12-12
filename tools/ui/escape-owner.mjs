#!/usr/bin/env node
// @doc Who owns Escape on a screen: top layer, data-esc/-close, door, nested :modal; prints the outcome.
// @skill ui-menu-a11y
//
//   node tools/ui/escape-owner.mjs --screen settings [--click "#btn"]... [--viewport 852x393] [--desktop] [--json]
//   node tools/ui/escape-owner.mjs --list
// Boots like css-play (same screen table, same doors), so it launches Chromium: parent only (AGENTS.md rule 10;
// launchChromium refuses under APEX_SUBAGENT). The ladder it applies is modal.js onEscape/escapeTop:
//   no top layer → falls through | nested :modal → the dialog's own cancel | no data-esc/-close → falls through
//   | named door missing → layer hidden | door disabled → swallowed | data-esc="none" → swallowed | else door.click()
// Local claims (TopModal.claimEscape) run first, in a window capture listener; their list is private to modal.js,
// so the count is reported as unknown rather than guessed.
import { isMain } from "../lib/is-main.mjs";
import { strictFlags } from "../lib/cli-args.mjs";

/** Runs IN THE PAGE (Playwright serialises it): plain DOM reads, no game internals beyond UiLayers.top(). */
export function collectEscapeState() {
  const layer = window.UiLayers && window.UiLayers.top ? window.UiLayers.top() : null;
  const desc = (el) => (el ? (el.id ? `#${el.id}` : el.tagName.toLowerCase()) : null);
  if (!layer) return { layer: null, focused: desc(document.activeElement) };
  let modals = [];
  try { modals = Array.from(document.querySelectorAll(":modal")); } catch (_) { modals = []; }
  const via = layer.getAttribute("data-esc-close");
  const door = via ? document.getElementById(via) : null;
  const active = document.activeElement;
  return {
    layer: desc(layer),
    hidden: !!layer.hidden,
    dataEsc: layer.getAttribute("data-esc"),
    dataEscClose: via,
    door: via ? { exists: !!door, disabled: !!(door && door.disabled), hidden: !!(door && door.hidden) } : null,
    nestedModals: modals.filter((m) => m !== layer && layer.contains(m)).map(desc),
    focused: desc(active),
    focusInLayer: !!(active && layer.contains(active)),
    editEscapeCancel: !!(active && active.dataset && active.dataset.editEscape === "cancel"),
    dockEdit: !!(document.body && document.body.hasAttribute("data-dock-edit")),
  };
}

/** What Escape does for a collected state: { owner, outcome, why }. Pure: the unit test feeds it states. */
export function escapeVerdict(s) {
  if (!s || !s.layer) return { owner: "none", outcome: "falls-through", why: "no UiLayers top layer; pause/resume or the page sees the key" };
  if (s.editEscapeCancel) return { owner: s.focused, outcome: "field-cancel", why: "focused field has data-edit-escape=cancel; modal.js ignores the key" };
  if (s.nestedModals && s.nestedModals.length) {
    return { owner: s.nestedModals[s.nestedModals.length - 1], outcome: "nested-dialog", why: `a :modal inside ${s.layer} owns Escape (its own cancel)` };
  }
  if (s.dataEscClose) {
    if (!s.door || !s.door.exists) return { owner: s.layer, outcome: "layer-hidden", why: `data-esc-close="${s.dataEscClose}" names no element; the layer is hidden instead` };
    if (s.door.disabled) return { owner: s.layer, outcome: "swallowed", why: `door #${s.dataEscClose} is disabled; Escape is eaten, nothing pressed` };
    return { owner: s.layer, outcome: "door-click", why: `presses #${s.dataEscClose}${s.door.hidden ? " (door is hidden but still clickable)" : ""}` };
  }
  if (s.dataEsc === "none") return { owner: s.layer, outcome: "swallowed", why: `${s.layer} has data-esc="none": Escape is refused` };
  return { owner: "none", outcome: "falls-through", why: `${s.layer} has no data-esc / data-esc-close; the key reaches pause/resume` };
}

export function formatReport(screen, s, v) {
  const lines = [`screen ${screen}: top layer ${s.layer ?? "(none)"} → ${v.outcome} (${v.why})`];
  if (s.layer) {
    lines.push(`  data-esc=${s.dataEsc ?? "-"} data-esc-close=${s.dataEscClose ?? "-"} door=${s.door ? JSON.stringify(s.door) : "-"}`);
    lines.push(`  nested :modal ${s.nestedModals.length ? s.nestedModals.join(",") : "none"}; focus ${s.focused ?? "-"}${s.focusInLayer ? " (in layer)" : " (OUTSIDE layer)"}`);
  }
  lines.push("  local claims (TopModal.claimEscape): unknown, private to modal.js; a claim that returns true eats the key first");
  return lines.join("\n");
}

/** --viewport WxH (64..8192), else 1280x720 with --desktop, else the owner's 852x393 landscape. */
export function parseViewport(arg, desktop = false) {
  if (!arg) return desktop ? { width: 1280, height: 720 } : { width: 852, height: 393 };
  const m = /^(\d+)x(\d+)$/.exec(arg);
  const v = m && { width: +m[1], height: +m[2] };
  if (!v || ![v.width, v.height].every((n) => n >= 64 && n <= 8192)) throw new Error("--viewport must be integer WxH (64..8192 each)");
  return v;
}

const USAGE = `usage: node tools/ui/escape-owner.mjs --screen <id> [--click <sel>] [--viewport WxH] [--desktop] [--json]
       node tools/ui/escape-owner.mjs --list
  Opens the screen the css-play way and prints who owns Escape there. Launches Chromium (parent only).
  json keys: { screen, state, verdict, claims }`;

async function main(argv) {
  const f = strictFlags(argv, ["--screen", "--click", "--viewport", "--desktop", "--json", "--list"], USAGE);
  const { SCREENS, resolveScreen, listScreens, screenClicks } = await import("./css-play.mjs");
  if (f.has("--list")) { for (const s of listScreens()) console.log(`${s.id.padEnd(14)} ${s.root}`); return; }
  const screen = resolveScreen(f.flag("--screen"));
  const def = SCREENS[screen];
  const extraClicks = argv.flatMap((a, i) => (a === "--click" && argv[i + 1] ? [argv[i + 1]] : []));
  const { launchChromium, shutdown, startStaticServer } = await import("../lib/harness.mjs");
  const { resolveUIProfile } = await import("../lib/ui-device-profile.mjs");
  const { menuReady } = await import("./menu-readiness.mjs");
  const { fileURLToPath } = await import("node:url");
  const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");
  const srv = await startStaticServer(ROOT);
  try {
    const browser = await launchChromium();
    const { contextOptions } = resolveUIProfile({ touch: !f.has("--desktop"), viewport: parseViewport(f.flag("--viewport"), f.has("--desktop")), deviceScaleFactor: 1 });
    const page = await browser.newPage(contextOptions);
    await page.goto(srv.url, { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.waitForFunction(() => window.__apex && window.__apex.race, null, { polling: 100, timeout: 30000 });
    await page.evaluate(() => window.__apex.headless(true));
    if (def.race) {
      await page.evaluate(async (id) => { await window.__apex.race(id); window.__apex.go(); }, def.race);
      await page.waitForSelector("#pausebtn:not([hidden])", { timeout: 40000 });
    }
    for (const sel of screenClicks({ clicks: extraClicks }, def)) await page.click(sel);
    await page.waitForSelector(def.root + ":not([hidden])", { timeout: 15000 });
    await page.waitForFunction(menuReady, def.root, { polling: 100, timeout: 15000 });
    const state = await page.evaluate(collectEscapeState);
    const verdict = escapeVerdict(state);
    console.log(f.has("--json") ? JSON.stringify({ screen, state, verdict, claims: null }, null, 2) : formatReport(screen, state, verdict));
  } finally {
    await shutdown();
  }
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => { console.error(e.message || e); process.exit(1); });
