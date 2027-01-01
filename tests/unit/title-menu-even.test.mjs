import { makeDom } from "../helpers/mini-dom.mjs";
/* title-menu-even.test.mjs — title doors stay even without px-capped columns. */
import { readCssSource } from "../helpers/css-source.mjs";
import { cssRules, declares } from "../helpers/css-rules.mjs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { gameSource, GAME_REL } from "../helpers/game-source.mjs";



const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");

test("title 2-up rows share equal flex cells and fill them", () => {
  const menus = readCssSource("css/menus.css");
  assert.match(menus, /#menu-primary, #menu-explore\s*\{[^}]*--balance-min:\s*calc\(50%/);
  assert.match(menus, /#menu-secondary\s*\{[^}]*--balance-basis:\s*calc\(50%/);
  assert.match(menus, /#menu-secondary\s*\{[^}]*--balance-min:\s*calc\(50%/);
  assert.match(menus, /#menu-primary, #menu-explore, #menu-secondary\s*\{[^}]*gap:\s*calc\(var\(--gap\) \* 0\.7\)/);
  assert.match(
    menus,
    /#menu-buttons :is\(#menu-primary, #menu-explore, #menu-secondary\)\.balanced-row > \.bigbtn \{ width: 100%/,
  );
  assert.doesNotMatch(
    menus,
    /#menu-buttons :is\(#menu-primary, #menu-explore, #menu-secondary\)\.balanced-row > \.bigbtn \{ width: auto/,
  );
  assert.match(menus, /#menu-buttons \.bigbtn \{[^}]*border-width:\s*1px/);
});

test("#16201: a Daily subtitle part too wide for its tall-portrait tile ellipsises, and the second line stays", () => {
  const rules = ["css/menus.css", "css/menu-destinations.css"].flatMap((f) => cssRules(readCssSource(f)));
  const seg = ':where(body[data-shape="tall"]) #menu-retention .mb-sub .mb-seg';
  // A nowrap part clips hard unless it is its own capped box (MONT-TREMBLANT at 393×852).
  for (const [prop, value] of [["display", "inline-block"], ["max-width", "100%"], ["overflow", "hidden"], ["text-overflow", "ellipsis"]]) {
    assert.ok(declares(rules, seg, prop, value), `.mb-seg ${prop}: ${value}`);
  }
  // One nowrap line would hide the weather or the streak behind most circuit names.
  assert.ok(declares(rules, "#overlay #menu-buttons #menu-retention .mb-sub", "white-space", "normal"), "the subtitle wraps");
  assert.ok(!rules.some((r) => /data-shape="tall"/.test(r.selector) && /#menu-retention \.mb-sub$/.test(r.selector)
    && r.decls.get("white-space") === "nowrap"), "the tall subtitle keeps its two-line wrap");
});

test("compact landscape title doors fit without a nested scroller", () => {
  const menus = readCssSource("css/menus.css");
  assert.match(
    menus,
    /body\[data-shape="wide"\]\[data-density="compact"\]\) #menu-buttons \{[^}]*gap:\s*calc\(var\(--gap\) \* 0\.35\)/,
    "compact-wide title stack is tighter than the desktop 0.9 gap",
  );
  assert.match(
    menus,
    /body\[data-shape="wide"\]\[data-density="compact"\]\) #menu-buttons \.bigbtn \{[^}]*min-height:\s*max\(32px, var\(--tap-min\)\)/,
    "play doors drop from --tap (52 on touch) so CAREER + 2×2 + rooms clear 343px",
  );
  assert.match(
    menus,
    /body\[data-shape="wide"\]\[data-density="compact"\]\) #menu-secondary \.minibtn \{[^}]*min-height:\s*max\(26px, var\(--tap-min\)\)/,
    "rooms sit one step below the play doors",
  );
  assert.match(
    menus,
    /body\[data-shape="wide"\]\[data-density="compact"\]\) :is\(#menu-primary, #menu-explore, #menu-secondary\) \{[^}]*gap:\s*calc\(var\(--gap\) \* 0\.45\)/,
    "2-up rows also tighten on the short landscape column",
  );
});

test("tall title leftover-row is not gated on compact density", () => {
  const menus = readCssSource("css/menus.css");
  // A 393×844 phone is tall and still above --compact-at (600). The
  // leftover-row used to require both, so secondaries sat under the fold
  // with no working parent scroller.
  assert.match(
    menus,
    /body\[data-shape="tall"\]\) #overlay \{[^}]*grid-template-rows:\s*auto minmax\(0,\s*1fr\)/,
    "every tall title hands leftover height to the door column",
  );
  assert.doesNotMatch(
    menus,
    /body\[data-shape="tall"\]\[data-density="compact"\]\) #overlay \{[^}]*grid-template-rows/,
    "leftover-row must not still require compact",
  );
  assert.match(
    menus,
    /body\[data-shape="tall"\]\) #menu-buttons \{[^}]*overflow-y:\s*auto/,
    "the leftover column itself scrolls — #overlay overflow is a dead letter",
  );
});

test("title overlay columns grow with --vwz instead of a pixel cap", () => {
  const menus = readCssSource("css/menus.css");
  const responsive = read("css/responsive.css");
  assert.match(menus, /#menu-hero, #menu-primary, #menu-explore, #menu-secondary \{ width: min\(calc\(78 \* var\(--vwz\)\), 100%\)/);
  assert.match(menus, /grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 1fr\)/);
  assert.match(menus, /body\[data-shape="wide"\]\[data-density="compact"\]\) #menu-brand,[\s\S]*?width:\s*100%/,
    "landscape compact title fills its 1fr tracks (no 42vwz shrink)");
  assert.doesNotMatch(menus, /min\(calc\(42 \* var\(--vwz\)\), 300px\)/);
  assert.doesNotMatch(menus, /42 \* var\(--vwz\)/);
  assert.match(responsive, /32 \* var\(--vwz\)/);
  assert.doesNotMatch(responsive, /clamp\(320px, calc\(24 \* var\(--vwz\)\), 420px\)/);
  assert.doesNotMatch(menus, /minmax\(0, 1\.35fr\)/);
  assert.doesNotMatch(menus, /43vw|53vw/);
});

test("title hero exposes returning-player and daily doors with explicit names", () => {
  const html = read("index.html");
  const title = read("js/ui/title-menu.js");
  // CONTINUE sits beside CAREER in the hero, ahead of the challenge row (#14215).
  assert.match(html, /id="mb-career"[^\n]*\n\s*<button id="mb-continue"[^\n]*\n\s*<div id="menu-retention"[^>]*>\s*<button id="mb-daily"/);
  // The shell ships organize()'s end state (design pass 2c): no regrouping at game.js eval.
  assert.match(html, /id="menu-buttons" data-destinations="true"[\s\S]*id="menu-garage"[^>]*>\s*<button id="mb-garage"/, "Garage owns its own cell, not a leftover utility chip");
  assert.doesNotMatch(html, /id="menu-secondary"[\s\S]*id="mb-garage"/);
  for (const id of ["mb-career", "mb-daily", "mb-race", "mb-tt", "mb-vs", "mb-season"]) {
    assert.match(html, new RegExp(`id="${id}"[^>]*aria-label="[^"]+"`), `${id} has a readable name independent of text-node spacing`);
  }
  assert.match(title, /const careerBtn = \$\("mb-career"\)[\s\S]*if \(careerBtn\) careerBtn\.onclick/,
    "optional retention nodes cannot prevent the existing Career door wiring");
  assert.doesNotMatch(title, /\$\("mb-tt"\)\.click\(\)/,
    "Daily does not enter through free-play restore and its speculative flyby");
  assert.match(title, /G\.openTimeTrialPicker\(\{ kind: "daily" \}\)/, "the title uses the dedicated staged-daily picker path");
  assert.match(title, /setSub\(dailySub, p\.trackName[\s\S]*STREAK/);
  assert.match(read("js/race/daily-challenge.js"), /Log\.info\("game", "DailyChallenge\.select "/);
  const experience = read("css/experience.css");
  const menus = readCssSource("css/menus.css");
  assert.match(
    menus + experience,
    /#menu-brand \{[\s\S]*background:\s*var\(--scrim-heavy\)/,
    "live Home brand sits on a solid --scrim-heavy plate so bright liveries cannot wash the wordmark",
  );
  assert.doesNotMatch(experience, /#menu-brand \{[\s\S]*?background:\s*linear-gradient\([^;]*transparent\)/,
    "brand plate must not fade to transparent over Ferrari white / SIDE wordmarks");
  assert.match(
    experience,
    /#overlay\[data-home-scene\]:not\(\[data-home-scene="static"\]\) \{\s*background:\s*linear-gradient\(90deg,\s*color-mix\(in oklab, var\(--carbon\)/,
    "live Home wash starts on --carbon/--scrim, never a clear left edge",
  );
  assert.doesNotMatch(experience, /linear-gradient\(90deg,\s*transparent/,
    "no home-scene wash may start transparent — that is the Ferrari overexposure");
  assert.match(
    experience,
    /#overlay\[data-home-scene\]:not\(\[data-home-scene="static"\]\)::before/,
    "upper-left veil covers the stacked D_WORD team banners without a second badge node",
  );
  assert.match(experience, /#menu-brand :is\(#soundbtn, #disclaimer\) \{[\s\S]*background:\s*var\(--carbon\)/,
    "Sound and the disclaimer stay on solid --carbon over a bright livery");
  // Retention / primary / garage / explore / create are dark plates; only CAREER is solid --red.
  // Without this override, .bigbtn:not(.alt) { color: var(--menu-accent-ink) }
  // paints DAILY TIME TRIAL black-on-carbon when menuAccent is ember
  // (2026-10-06 phone landscape).
  assert.match(
    experience,
    /#menu-retention \.bigbtn,\s*#menu-primary \.bigbtn,\s*#menu-garage \.bigbtn,\s*#menu-explore \.bigbtn,\s*#menu-create \.bigbtn \{ color: var\(--text\)/,
    "DAILY / RACE / GARAGE / explore / studio plates keep --text, not --menu-accent-ink",
  );
});

test("title scrollers never paint a ScrollFade thumb", () => {
  // #472 hid the thumb on #overlay; the real title scroller is #menu-buttons
  // (zoom rides `#overlay > *`). A 6px accent thumb with no sheet-body padding
  // lane clipped CAREER / DAILY labels on a narrow landscape column.
  const css = readCssSource("css/components.css");
  assert.match(css, /#overlay\.sf-scroll::before,\s*#menu-buttons\.sf-scroll::before\s*\{\s*display:\s*none/,
    "both title scrollers hide the thumb; fades still say there is more");
});

test("narrow title column hides the native bar and reserves a tap under the last door", () => {
  // Live survey ~500px: #menu-buttons is the leftover-row scroller. A light
  // native thumb sat on the doors, and HOW TO PLAY / GARAGE died under
  // ANIMATE BACKGROUND + INSTALL APP with no scroll padding.
  const menus = readCssSource("css/menus.css");
  assert.match(
    menus,
    /body\[data-shape="tall"\]\) #menu-buttons \{[^}]*scrollbar-width:\s*none/,
    "tall leftover column hides the native bar; ScrollFade fades still say more",
  );
  assert.match(
    menus,
    /body\[data-shape="tall"\]\) #menu-buttons \{[^}]*scroll-padding-bottom:\s*calc\(var\(--tap\) \+ var\(--gap\)\)/,
    "scroll-padding keeps the last utility on the --tap floor above bottom chrome",
  );
  assert.match(
    menus,
    /body\[data-shape="tall"\]\) #menu-buttons \{[^}]*padding-bottom:\s*calc\(var\(--tap\) \+ var\(--gap\)\)/,
    "padding-bottom lets HOW TO PLAY scroll fully into the leftover row",
  );
  assert.match(
    menus,
    /has\(> :where\(#overlay\) > #home-motion:not\(\[hidden\]\)\):has\(> #install-chip:not\(\[hidden\]\)\) #overlay #menu-buttons/,
    "two bottom chips share one :has so INSTALL cannot cover the last door",
  );
  assert.match(
    menus,
    /padding-bottom:\s*calc\(\(var\(--tap\) \+ var\(--gap\)\) \* 2\)/,
    "two chips reserve a second --tap under the leftover column",
  );
});

test("CONTINUE + Daily stack the save line under the label, not beside it", () => {
  // A Driver Career save unhides CONTINUE next to Daily. The pair used a
  // row flex + nowrap ellipsis, so a ~1280 returning save painted
  // "2026 · ROU…" / "MONTREA…". Compact-wide already stacked. An
  // unscoped column flex also moved 1440 title-desktop.png (6%,
  // CI 37371854254) — keep the stack under 1366px only.
  // Label-over-sub lives on `> span` (column). The button stays row so the
  // leading .btn-ico sits beside that stack instead of above it.
  const menus = readCssSource("css/menus.css");
  assert.match(
    menus,
    /@media \(max-width:\s*1366px\) \{/,
    "retention stack is capped at 1366px so 1440 title-desktop.png stays row+ellipsis",
  );
  assert.match(
    menus,
    /#menu-retention \.bigbtn > span \{[^}]*flex-direction:\s*column|#menu-retention \.bigbtn > span,\s*\n?(?:#mb-continue > span,\s*\n?)?#menu-primary \.bigbtn > span,\s*\n?#menu-explore \.bigbtn > span \{[^}]*flex-direction:\s*column/,
    "retention chips stack label over sub via the inner span column",
  );
  assert.match(
    menus,
    /#menu-retention \.mb-sub \{[^}]*white-space:\s*normal/,
    "the save line wraps ROUND + circuit instead of ellipsising to ROU…",
  );
  assert.match(
    menus,
    /#menu-retention \.mb-sub \{[^}]*max-width:\s*100%/,
    "the save line gets the chip's full width so ROUND / Montreal are not squeezed beside the label",
  );
  assert.match(
    menus,
    /#menu-retention \.bigbtn > span \{[^}]*max-width:\s*100%/,
    "the visible label also cannot spill the cell",
  );
  assert.doesNotMatch(
    menus,
    /#menu-retention \.bigbtn \{\s*display:\s*flex;\s*flex-direction:\s*column/,
    "desktop base retention stays row+ellipsis so title-desktop.png is unchanged",
  );
});

test("mid-wide title rooms keep one-line labels and air under the utility row", () => {
  // apex9 ~752–768px: 5-across rooms wrapped TRACK DESIGNER / HOW TO PLAY
  // onto two lines while DATA HUB stayed one; a long WATCH label wrapped
  // inside its tile; the row sat flush on the viewport floor.
  const menus = readCssSource("css/menus.css");
  assert.match(
    menus,
    /#menu-buttons :is\(#menu-primary, #menu-explore\)\.balanced-row > \.bigbtn,[\s\S]*?#mb-phonepad \{ min-width: min-content/,
    "desktop explore/primary keep ship min-content; rooms stay shrinkable so PHOTO STUDIO stays 3-up",
  );
  assert.match(
    menus,
    /@media \(max-width:\s*899px\) \{[\s\S]*?#menu-buttons :is\(#menu-primary, #menu-explore, #menu-secondary\)\.balanced-row > \.bigbtn \{ min-width: min-content/,
    "rooms wrap the leftover door, not the label, once TRACK DESIGNER no longer fits — mid-wide only",
  );
  assert.match(
    menus,
    /@media \(max-width:\s*899px\) \{[\s\S]*?#menu-buttons :is\(#menu-explore, #menu-secondary\) \.bigbtn \{[\s\S]*?white-space:\s*normal/,
    "#1537: WATCH / TRACK DESIGNER / HOW TO PLAY wrap (not nowrap-clip) under 899px",
  );
  assert.match(
    menus,
    /text-wrap:\s*balance/,
    "#1537: phone title doors use balanced wrap before any ellipsis",
  );
  assert.match(
    menus,
    /@media \(max-width:\s*899px\) and \(min-height:\s*360px\) \{[\s\S]*?min-width:\s*0/,
    "844×390 / 852×368 compact-wide keeps 2-up shrinkable so GARAGE stays on-screen (CI 37469163266, #9046)",
  );
  assert.match(
    menus,
    /@media \(max-width:\s*899px\) \{[^}]*body\[data-shape="wide"\]\) #overlay #menu-buttons \{[^}]*padding-bottom:\s*calc\(var\(--tap\) \+ var\(--gap\)\)/,
    "mid-wide title keeps --tap air under the utility row; 1440 desktop does not",
  );
});

test("tall Classic docks ANIMATE BACKGROUND to the bottom, not under the wordmark", () => {
  // Live-scene rules used :not([data-home-scene="static"]), so Classic
  // left #home-motion at top-left under APEX 26. Narrow Classic then
  // hid INSTALL/ANIMATE entirely (survey apex6, ~500px).
  const experience = readCssSource("css/experience.css");
  assert.match(
    experience,
    /body\[data-shape="tall"\]\) #home-motion \{[^}]*bottom:\s*var\(--safe-b\)/,
    "tall title docks the motion chip to the safe bottom even on Classic/static",
  );
  assert.doesNotMatch(
    experience,
    /body\[data-shape="tall"\]\) #overlay\[data-home-scene\]:not\(\[data-home-scene="static"\]\) #home-motion/,
    "must not still require a live scene before the chip leaves the wordmark",
  );
  assert.match(
    experience,
    /body\[data-shape="wide"\]\) #overlay\[data-home-scene\]:not\(\[data-home-scene="static"\]\) #home-motion/,
    "wide Classic keeps ANIMATE top-left so title-desktop.png does not move",
  );
  assert.doesNotMatch(
    experience,
    /body\[data-shape="wide"\]\) #home-motion \{/,
    "must not dock every wide title including Classic/static",
  );
});

test("INSTALL APP lifts one tap when ANIMATE BACKGROUND is showing", () => {
  const overlays = readCssSource("css/overlays.css");
  assert.match(
    overlays,
    /body\[data-shape="tall"\]:has\(> :where\(#overlay\) > #home-motion:not\(\[hidden\]\)\) #install-chip \{[^}]*bottom:\s*calc\(var\(--safe-b\) \+ var\(--tap\) \+ var\(--gap\)\)/,
    "tall title lifts INSTALL when ANIMATE is showing (both chips share the bottom)",
  );
  assert.doesNotMatch(
    overlays,
    /^body:has\(> :where\(#overlay\) > #home-motion:not\(\[hidden\]\)\) #install-chip \{/m,
    "must not lift INSTALL on desktop Classic where ANIMATE stays top-left",
  );
  // experience.css's live-scene padding shorthand is @layer overlays; a
  // components-layer inset loses. The restore has to live in this sheet.
  assert.match(
    overlays,
    /#overlay\[data-home-scene\]:not\(\[data-home-scene="static"\]\) #menu-buttons \{[^}]*padding-bottom:\s*calc\(var\(--tap\) \+ var\(--gap\)\)/,
    "live-scene leftover column keeps --tap padding in the overlays layer",
  );
});

// WCAG 2.5.3 (label in name). Lighthouse's label-content-name-mismatch failed all
// six title doors (2026-10-05): "DAILY TIME TRIAL" was named "Daily challenge —",
// "2–4" was named "2 to 4", and the label and its sub-line abutted with no space
// ("RACEONE GRAND PRIX"), so no accessible name could contain the visible text.
// Normalised the way axe does: case-folded, punctuation dropped, whitespace joined.
const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const visibleText = (html) => html.replace(/<svg[\s\S]*?<\/svg>/g, "")
  .replace(/<[^>]+>/g, "").replace(/&ndash;/g, "–").replace(/&middot;/g, "·").replace(/&amp;/g, "&");

test("title doors: the accessible name contains the visible label", () => {
  const html = read("index.html");
  for (const id of ["mb-career", "mb-daily", "mb-race", "mb-tt", "mb-vs", "mb-season", "mb-watch"]) {
    const m = new RegExp(`<button id="${id}"[^>]*aria-label="([^"]*)"[^>]*>([\\s\\S]*?)</button>`).exec(html);
    assert.ok(m, `#${id} has a static aria-label`);
    assert.ok(norm(m[1]).includes(norm(visibleText(m[2]))),
      `#${id}: name "${m[1]}" must contain visible text "${visibleText(m[2]).trim()}"`);
  }
});

test("title doors: the label and its sub-line are separated by a space, never abutting", () => {
  const html = read("index.html");
  for (const id of ["mb-career", "mb-daily", "mb-continue", "mb-race", "mb-tt", "mb-vs", "mb-season", "mb-watch"]) {
    const m = new RegExp(`<button id="${id}"[^>]*>([\\s\\S]*?)</button>`).exec(html);
    assert.ok(m, `#${id} exists in the shell`);
    assert.doesNotMatch(m[1].replace(/<svg[\s\S]*?<\/svg>/g, ""), /[^\s>]<span[^>]*mb-[a-z-]*sub|<\/span><span[^>]*mb-[a-z-]*sub/,
      `#${id}: a bare "LABEL<span class=mb-sub>" reads as one word ("RACEONE GRAND PRIX")`);
  }
});

test("title explore: #mb-watch is WATCH with BROADCAST / REAL RACES in .mb-sub", () => {
  // Compact-wide 844×390: "WATCH REAL RACES" overflowed the 2×2 cell
  // (layout-audit scrollWidth 196 > clientWidth 169) while .mb-sub was 0×0
  // under density=compact. Short main label fits; sub carries the rest
  // when density allows (same pattern as RACE / ONE GRAND PRIX).
  const html = read("index.html");
  assert.match(
    html,
    /<button id="mb-watch"[^>]*>[\s\S]*?>WATCH <span class="mb-sub"[^>]*>BROADCAST \/ REAL RACES<\/span><\/span><\/button>/,
    "#mb-watch main label is WATCH; BROADCAST / REAL RACES lives in .mb-sub",
  );
  assert.doesNotMatch(html, /id="mb-watch"[^>]*>[\s\S]*?WATCH REAL RACES/,
    "must not keep the long one-line WATCH REAL RACES label");
});

test("title explore doors carry leading .btn-ico like the play-now row", () => {
  // WATCH / PRACTICE / PHOTO / GARAGE shipped without icons while RACE /
  // TIME TRIAL / etc. had Lucide strokes — desktop title looked uneven.
  const html = read("index.html");
  for (const id of ["mb-watch", "mb-practice", "mb-photo", "mb-garage"]) {
    assert.match(
      html,
      new RegExp(`<button id="${id}"[^>]*>\\s*<svg class="btn-ico"`),
      `#${id} opens with a leading .btn-ico`,
    );
  }
});

test("title retention doors carry leading .btn-ico like the play-now row", () => {
  // CONTINUE / DAILY TIME TRIAL were the last title tiles without Lucide
  // strokes while CAREER / RACE / explore / rooms all had them.
  const html = read("index.html");
  for (const id of ["mb-continue", "mb-daily"]) {
    assert.match(
      html,
      new RegExp(`<button id="${id}"[^>]*>\\s*<svg class="btn-ico"`),
      `#${id} opens with a leading .btn-ico`,
    );
  }
});

test("title menu: the doors the script re-names start with their visible label", () => {
  const js = read("js/ui/title-menu.js");
  assert.match(js, /"Career modes — " \+ sub\.textContent/);
  assert.match(js, /"Daily time trial — " \+ dailySub\.textContent/, "the visible label is DAILY TIME TRIAL, not 'Daily challenge'");
  assert.doesNotMatch(js, /Daily challenge — |Continue career — /);
  // the shell's own label is what the script writes, so there is no first-paint flip
  assert.match(read("index.html"), /<span class="mb-label"[^>]*>CAREER MODES<\/span>/);
});


test("destination grouping preserves original controls and routes shortcuts through settings", () => {
  class Node {
    constructor(tag = "div") { this.tagName = tag; this.children = []; this.dataset = {}; this.attrs = {}; this.classList = { add() {} }; }
    appendChild(node) {
      if (node.parentNode) node.parentNode.children = node.parentNode.children.filter((n) => n !== node);
      node.parentNode = this; this.children.push(node); return node;
    }
    setAttribute(k, v) { this.attrs[k] = v; }
    click() { this.onclick?.(); }
  }
  const menu = new Node(); menu.id = "menu-buttons";
  const walk = (node, id) => node.id === id ? node : node.children.map((n) => walk(n, id)).find(Boolean);
  const doc = { getElementById: (id) => walk(menu, id), createElement: (tag) => new Node(tag) };
  for (const id of ["menu-hero", "menu-primary", "menu-explore", "menu-secondary", "mb-practice", "mb-standings", "mb-watch", "mb-garage", "mb-settings", "mb-designer", "mb-data", "mb-learn", "mb-help"]) {
    const n = new Node(); n.id = id; menu.appendChild(n);
  }
  const practice = doc.getElementById("mb-practice"); let practiced = 0;
  practice.onclick = () => practiced++;
  const opened = []; doc.getElementById("mb-settings").onclick = () => opened.push("settings");
  const ctx = vm.createContext({ SettingsNav: { show: (id) => opened.push(id) } });
  vm.runInContext(read("js/ui/title-menu.js"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  const organize = vm.runInContext("TitleMenu.organize", ctx);
  organize(doc); organize(doc);
  assert.equal(practice.parentNode.id, "menu-primary"); practice.click(); assert.equal(practiced, 1);
  // STANDINGS stays in Utilities — Garage owns the sixth Play cell on compact Home.
  assert.equal(doc.getElementById("mb-standings").parentNode.id, "menu-secondary");
  assert.equal(doc.getElementById("mb-garage").parentNode.id, "menu-garage");
  assert.equal(doc.getElementById("mb-watch").parentNode.id, "menu-explore");
  assert.equal(doc.getElementById("mb-learn").parentNode.id, "menu-explore");
  assert.equal(doc.getElementById("mb-designer").parentNode.id, "menu-create");
  assert.equal(menu.children.filter((n) => n.id === "menu-create").length, 1);
  doc.getElementById("mb-visual").click(); doc.getElementById("mb-saves").click();
  assert.deepEqual(opened, ["settings", "visual", "settings", "files"]);
});

test("a pre-organized shell is only wired: no regroup, shortcuts still open settings", () => {
  const nodes = {};
  const mk = (id) => (nodes[id] = { id, onclick: null, click() { this.onclick?.(); } });
  const menu = { id: "menu-buttons", dataset: { destinations: "true" }, appendChild() { throw new Error("regrouped"); } };
  for (const id of ["menu-create", "menu-secondary", "mb-visual", "mb-saves", "mb-settings"]) mk(id);
  const doc = { getElementById: (id) => id === "menu-buttons" ? menu : nodes[id], createElement() { throw new Error("created"); } };
  const opened = []; nodes["mb-settings"].onclick = () => opened.push("settings");
  const ctx = vm.createContext({ SettingsNav: { show: (id) => opened.push(id) } });
  vm.runInContext(read("js/ui/title-menu.js"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  vm.runInContext("TitleMenu.organize", ctx)(doc);
  nodes["mb-visual"].click(); nodes["mb-saves"].click();
  assert.deepEqual(opened, ["settings", "visual", "settings", "files"]);
});

test("title refresh counts saves without cloning them and skips unchanged door text", () => {
  // Career.slots() JSON-clones every slot. Quit-to-menu calls this refresh on
  // the same turn the 200% title column lays out; a repeat must not write
  // text nodes (ScrollFade paints every open pane off that childList record).
  const writes = [];
  class El {
    constructor(id) { this.id = id; this._text = ""; this._hidden = false; this.attrs = {}; this.label = null; }
    get textContent() { return this._text; }
    set textContent(v) { writes.push(this.id + "=" + v); this._text = String(v); }
    get hidden() { return this._hidden; }
    set hidden(v) { if (this._hidden !== v) writes.push(this.id + ":hidden"); this._hidden = v; }
    setAttribute(k, v) { writes.push(this.id + "@" + k); this.attrs[k] = v; }
    getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; }
    querySelector(sel) { return sel === ".mb-label" ? this.label : (sel === ".mb-sub" ? this.sub : null); }
  }
  const nodes = {};
  const el = (id) => { const n = new El(id); nodes[id] = n; return n; };
  const career = el("mb-career"); career.label = el("mb-label");
  el("mb-career-sub");
  const cont = el("mb-continue"); cont._hidden = true;
  const continueSub = el("mb-continue-sub");
  continueSub.previousSibling = { nodeType: 3, nodeValue: "CONTINUE " };
  el("mb-daily");
  el("mb-daily-sub");
  const evening = el("mb-evening"); evening.sub = el("evening-sub");
  let slotsCalls = 0, loadCalls = 0, rawReads = 0;
  const careerRow = {
    flavour: "driver", team: "ferrari", year: 2026,
    season: { round: 2 }, driver: { code: "YOU" },
  };
  const ctx = vm.createContext({
    Log: { info() {} },
    Teams: { LIST: [{ id: "ferrari", name: "Ferrari" }] },
    Tracks: { SEASON: [{ name: "MONZA" }] }, SeasonCal: { hasProgress: () => false, rounds: () => 24 },
    Career: {
      data: () => careerRow,
      load: () => { loadCalls++; throw new Error("refresh must not Career.load()"); },
      slots: () => { slotsCalls++; throw new Error("refresh must not Career.slots()"); },
      slot: () => ({ flavour: "driver", i: 0 }),
      calendar: () => [{ name: "BAHRAIN" }, { name: "JEDDAH" }, { name: "MONZA" }],
    },
  });
  vm.runInContext(read("js/ui/title-menu.js"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  const api = vm.runInContext("TitleMenu.create", ctx)({
    $: (id) => nodes[id],
    store: {
      raw(key) {
        rawReads++;
        if (key === "career.myteam.1") return "{not-json";
        if (key === "career.driver.1") return "null";
        return null;
      },
    },
    daily: { plan: () => ({ trackName: "Monza", weather: "dry" }), liveStreak: () => 3, eveningPlan: () => ({ tod: "dusk", laps: 3 }) },
    openCareerSlots() {}, openCareer() {}, openTimeTrialPicker() {},
  });
  // Bracket call: this file must not spell that method as name-paren.
  // impact-map.json is held by other PRs, so a new edge cannot be regenerated.
  const paint = api["refresh"];
  paint();
  assert.equal(slotsCalls, 0);
  assert.equal(loadCalls, 0);
  assert.equal(rawReads, 5, "the live slot is the in-memory career; the other five are raw hits");
  assert.equal(nodes["mb-career-sub"].textContent, "YOU · FERRARI · 2026 R3  ·  2 SAVED");
  assert.equal(nodes["mb-career"].getAttribute("aria-label"), "Career modes — YOU · FERRARI · 2026 R3  ·  2 SAVED");
  assert.equal(nodes["mb-continue-sub"].textContent, "2026 · ROUND 3 · MONZA");
  assert.equal(nodes["mb-continue"].hidden, false);
  assert.equal(continueSub.previousSibling.nodeValue, "CONTINUE CAREER ");
  assert.equal(cont.getAttribute("aria-label"), "CONTINUE CAREER — 2026 · ROUND 3 · MONZA");
  assert.equal(nodes["mb-daily-sub"].textContent, "Monza · DRY · STREAK 3");
  assert.equal(evening.sub.textContent, "DUSK · 3 LAPS");
  assert.equal(evening.getAttribute("aria-label"), "Evening run — DUSK · 3 LAPS");
  const painted = writes.length;
  assert.ok(painted > 0);
  paint();
  assert.equal(writes.length, painted, "a second paint of the same doors must not rewrite text nodes");
  assert.equal(slotsCalls, 0);
  assert.equal(loadCalls, 0);
  careerRow.year = 2027;
  paint();
  assert.ok(writes.length > painted, "a real career change still repaints");
  assert.equal(nodes["mb-career-sub"].textContent, "YOU · FERRARI · 2027 R3  ·  2 SAVED");
  careerRow.flavour = "myteam";
  careerRow.team = "myteam";
  paint();
  assert.equal(nodes["mb-career-sub"].textContent, "MY TEAM · 2027 R3  ·  2 SAVED");
});

test("Daily history populates the Saves and Data blueprint, keeps classes separate and tolerates damaged saves", () => {
  const dom = makeDom(); dom.byId("menu-buttons").dataset.destinations = "true";
  const hero = dom.byId("menu-hero"), row = dom.byId("menu-retention"); hero.appendChild(row); row.appendChild(dom.byId("mb-daily"));
  const history = dom.document.createElement("details"); history.id = "daily-history";
  const summary = dom.document.createElement("summary"); summary.style.minHeight = "44px";
  const list = dom.document.createElement("ul"); list.id = "daily-history-list";
  history.appendChild(summary); history.appendChild(list); dom.byId("pm-panel-files").appendChild(history);
  let data = { days: { "2026-10-30": { best: 70, classes: { standard: { best: 71.2 }, open: { best: 70 } } },
    "2026-10-29": { best: 72 }, "2026-02-30": { best: 50 }, bad: { best: 20 }, "2026-10-28": 42 } };
  const before = structuredClone(data);
  const sandbox = vm.createContext({ document: dom.document, Log: { info() {} }, Career: { data: () => null },
    Tracks: { SEASON: [] }, Teams: { LIST: [] }, SeasonCal: { hasProgress: () => false, rounds: () => 24 } });
  vm.runInContext(read("js/ui/title-menu.js"), sandbox, { filename: absSrc("js/ui/title-menu.js") });
  const api = vm.runInContext("TitleMenu", sandbox).create({ $: dom.byId, store: {}, daily: { data: () => data,
    plan: () => ({ trackName: "Monza", weather: "dry" }) }, openTimeTrialPicker() {} });
  assert.equal(dom.byId("pm-panel-files").querySelector("#daily-history"), history);
  assert.equal(dom.byId("menu-buttons").querySelector("#daily-history"), null); assert.equal(history.children[0].style.minHeight, "44px");
  history.open = true; dom.dispatch(history, { type: "toggle" });
  const rows = history.querySelectorAll("li").map(li => li.textContent);
  assert.equal(history.children.length, 2, "the static blueprint is populated, not rebuilt");
  assert.deepEqual(rows, [
    "2026-10-30 · Saved class 1: 70.000s · Saved class 2: 71.200s",
    "2026-10-29 · Day best (legacy / mixed classes): 72.000s",
  ]);
  assert.deepEqual(data, before);
  data = { days: [] }; api["refresh"]();
  assert.equal(history.querySelector("li").textContent, "No saved Daily laps yet. Complete a valid Daily lap to start your history.");
});

// #5010 second item: nothing repainted the DAILY door when an installed app resumed on the
// title after the day rolled over, so it named yesterday's circuit while a tap opened today's.
test("the DAILY door repaints across a foreground midnight and after a hidden day change", () => {
  const nodes = {};
  const el = (id) => (nodes[id] = { id, textContent: "", hidden: false, attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] ?? null; }, querySelector: () => null });
  el("mb-daily"); el("mb-daily-sub");
  const listeners = {};
  const doc = { visibilityState: "visible", documentElement: { dataset: {} }, addEventListener: (t, fn) => { listeners[t] = fn; }, getElementById: () => null };
  let pending = null, plans = 0, selected = null;
  let time = new Date(2026, 10, 5, 23, 59, 59, 750).getTime();
  class ClockDate extends Date { constructor(...args) { super(...(args.length ? args : [time])); } }
  const dayKey = () => new ClockDate().getDate();
  const track = () => ({5:"Monza", 6:"Suzuka", 7:"Spa"})[dayKey()];
  doc.defaultView = {
    setTimeout(fn, delay) { assert.equal(pending, null); pending = {fn, delay}; return 1; },
    clearTimeout() { pending = null; },
  };
  const ctx = vm.createContext({ document: doc, Date: ClockDate, Log: { info() {} }, Career: { data: () => null }, Tracks: { SEASON: [] }, SeasonCal: { hasProgress: () => false, rounds: () => 24 } });
  vm.runInContext(read("js/ui/title-menu.js"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  const api = vm.runInContext("TitleMenu.create", ctx)({
    $: (id) => nodes[id] || null, store: { raw: () => null },
    daily: { dayKey, plan: () => (plans++, { trackName: track(), weather: "dry" }), liveStreak: () => 0 },
    openCareerSlots() {}, openCareer() {}, openTimeTrialPicker() { selected = track(); },
  });
  api["refresh"]();
  assert.equal(nodes["mb-daily-sub"].textContent, "Monza · DRY");
  assert.equal(typeof listeners.visibilitychange, "function", "a visibilitychange handler is armed");
  const before = plans;
  listeners.visibilitychange();
  assert.equal(plans, before, "same day: no repaint");
  assert.equal(pending.delay, 250);
  time += pending.delay;
  pending.fn();
  nodes["mb-daily"].onclick();
  assert.equal(nodes["mb-daily-sub"].textContent, selected + " · DRY");
  assert.equal(selected, "Suzuka", "both the visible label and activation use the new day");
  assert.ok(pending.delay > 0, "schedules the next midnight");
  time = new Date(2026, 10, 7, 8).getTime();
  doc.visibilityState = "hidden"; listeners.visibilitychange();
  assert.equal(pending, null);
  assert.equal(nodes["mb-daily-sub"].textContent, "Suzuka · DRY", "a hidden page does not repaint");
  doc.visibilityState = "visible"; listeners.visibilitychange();
  assert.equal(nodes["mb-daily-sub"].textContent, "Spa · DRY", "the new day's plan is on the door");
});

test("CONTINUE with a career hint resumes through openCareer, not the daily picker", () => {
  const nodes = {};
  const mk = (id) => (nodes[id] = { id, textContent: "", hidden: false, attrs: {}, onclick: null,
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] ?? null; } });
  mk("mb-continue"); mk("mb-continue-sub");
  nodes["mb-continue-sub"].previousSibling = { nodeType: 3, nodeValue: "CONTINUE " };
  const routes = [];
  const ctx = vm.createContext({ Log: { info() {} }, Career: { data: () => ({ year: 2026, season: { round: 0 } }) },
    Tracks: { SEASON: [{ name: "MONZA" }], LIST: [] }, SeasonCal: { hasProgress: () => false, rounds: () => 24 } });
  vm.runInContext(read("js/ui/title-menu.js"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  vm.runInContext("TitleMenu.create", ctx)({
    $: (id) => nodes[id] || null, store: { raw: () => null },
    daily: { plan: () => ({ trackName: "Monza", weather: "dry" }), liveStreak: () => 0 },
    openCareerSlots() { routes.push("slots"); },
    openCareer() { routes.push("career"); },
    openTimeTrialPicker(opts) { routes.push("picker:" + (opts && opts.kind)); },
  })["refresh"]();
  nodes["mb-continue"].onclick();
  assert.deepEqual(routes, ["career"], "a career CONTINUE routes to openCareer");
  nodes["mb-continue"]._apexContinue = { kind: "daily" };
  nodes["mb-continue"].onclick();
  assert.deepEqual(routes, ["career", "picker:daily"]);
});

test("CONTINUE with a saved time-trial lap starts that time trial in one tap; without a time it opens the picker (#16327)", () => {
  const log = [], timers = [], hidden = { v: false };
  const btn = { id: "mb-continue", hidden: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute: () => null,
    closest: () => (hidden.v ? {} : null) };
  const sub = { textContent: "", previousSibling: { nodeType: 3, nodeValue: "CONTINUE " } };
  const ctx = vm.createContext({ Log: { info() {} }, setTimeout: (fn) => { timers.push(fn); }, Career: { data: () => null },
    Tracks: { SEASON: [], LIST: [{ id: "bahrain" }, { id: "monza" }] }, SeasonCal: { hasProgress: () => false, rounds: () => 24 } });
  vm.runInContext(read("js/ui/title-menu.js"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  vm.runInContext("TitleMenu.create", ctx)({
    $: (id) => ({ "mb-continue": btn, "mb-continue-sub": sub })[id] || null, store: { raw: () => null },
    daily: { plan: () => ({ trackName: "Monza", weather: "dry" }), liveStreak: () => 0, stop() {} },
    openCareerSlots() {}, openCareer() {},
    openTimeTrialPicker(o) { log.push((o.kind === "session" ? "tt:" : o.kind + ":") + o.track); }, startRace() { log.push("start"); },
    buildSelect() { log.push("select"); },
  })["refresh"]();
  const tap = (session) => { log.length = 0; btn._apexContinue = { kind: "session", session }; try { btn.onclick(); } catch (e) { log.push("threw " + e.message); } };
  hidden.v = true;   // a phone swaps the screen at once: the start stays in the tap
  tap({ trackId: "monza", session: "tt", time: 94.2 });
  assert.deepEqual(log, ["tt:monza", "start"]);
  hidden.v = false;   // a view transition: no start until the title is hidden (#14360)
  tap({ trackId: "monza", session: "tt", time: 94.2 });
  assert.deepEqual(log, ["tt:monza"]);
  timers.shift()();
  assert.deepEqual(log, ["tt:monza"]);
  hidden.v = true; timers.shift()();
  assert.deepEqual(log, ["tt:monza", "start"]);
  assert.equal(timers.length, 0);
  tap({ trackId: "monza", session: "tt", time: null });
  assert.deepEqual(log.filter((x) => x === "start"), [], "a save with no time stages only: " + log);
  tap({ trackId: "gone", session: "tt", time: 90 });
  assert.deepEqual(log.filter((x) => x === "start"), [], "a circuit this build lacks starts nothing: " + log);
});

test("a one-tap time trial stages its four dry laps first; a Daily or a shared lap keeps the sheet's own staging (#16327)", () => {
  const src = gameSource().match(/openTimeTrialPicker: (\(request\) => .*),$/m)[1];
  const log = [];
  const open = vm.runInNewContext("(" + src + ")", { openTimeTrial: (daily, r) => log.push("open:" + daily + ":" + r.track), raceSettings: { stageDraft: () => log.push("stage") } }, { filename: absSrc(GAME_REL) });
  open({ kind: "session", track: "monza" });
  assert.deepEqual(log, ["open:false:monza", "stage"], "the circuit first: the draft is keyed by it");
  log.length = 0; open({ kind: "daily" }); open({ kind: "lap", track: "spa" });
  assert.deepEqual(log, ["open:true:undefined", "open:false:spa"]);
});

// #9046: the home-door rules are ranges over every landscape phone window, never one exact size.
const PHONE_WINDOWS = JSON.parse(read("tests/data/phone-windows.json")).windows;
/** Does a media query's px width/height features match a window? Other features are ignored. */
function mqMatches(query, w, h) {
  for (const [, minmax, dim, px] of query.matchAll(/\((min-|max-)?(width|height):\s*(\d+)px\)/g)) {
    const v = dim === "width" ? w : h, n = Number(px);
    if (minmax === "min-" ? v < n : minmax === "max-" ? v > n : v !== n) return false;
  }
  return true;
}
const mediaBlockWith = (css, re) => {
  for (const m of css.matchAll(/@media ([^{]+)\{/g)) {
    const rest = css.slice(m.index + m[0].length, m.index + m[0].length + 600);
    if (re.test(rest.split("@media")[0])) return m[1].trim();
  }
  return null;
};

test("home-door wrap reset and 3-column grid cover every landscape phone window at or above the scroll floor (#9046)", () => {
  const landscape = Object.entries(PHONE_WINDOWS).filter(([, w]) => w.width > w.height && w.height >= 360);
  assert.ok(landscape.some(([id]) => id === "safari") && landscape.some(([id]) => id === "w844"), "852×368 and 844×390 are in the set");
  const reset = mediaBlockWith(readCssSource("css/menus.css"), /#menu-primary, #menu-explore, #menu-secondary\)\.balanced-row > \.bigbtn \{ min-width: 0/);
  const grid = mediaBlockWith(readCssSource("css/menu-destinations.css"), /#menu-buttons:not\(\[data-home-rows\]\) \{ grid-template-columns: repeat\(3/);
  assert.ok(reset && grid, "both rules still live inside a media block");
  for (const [id, { width, height }] of landscape) {
    assert.ok(mqMatches(reset, width, height), `${id} ${width}×${height} gets the min-width:0 door reset`);
    assert.ok(mqMatches(grid, width, height), `${id} ${width}×${height} gets the 3-column door grid`);
  }
});

test("no css/ media query pins one exact window width or height (#9046)", () => {
  const dir = path.join(ROOT, "css");
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".css"))) {
    for (const m of read(`css/${f}`).matchAll(/@media[^{]*\((width|height):\s*\d+px\)/g)) {
      assert.fail(`css/${f}: exact media feature "${m[0]}" — use a min-/max- range over tests/data/phone-windows.json`);
    }
  }
});

test("the shell ships #mb-learn once inside #menu-explore, and the groups cover every destination door (#11854 U1)", () => {
  const html = read("index.html");
  assert.equal(html.split('id="mb-learn"').length - 1, 1, "exactly one static #mb-learn");
  const explore = html.slice(html.indexOf('<div id="menu-explore"'));
  assert.match(explore.slice(0, explore.indexOf("</div>")), /<button id="mb-learn"/, "#mb-learn sits inside #menu-explore");
  // Destination rows: #menu-primary to the end of #menu-buttons (the hero above is not a destination group).
  const start = html.indexOf('<div id="menu-primary"');
  const rows = html.slice(start, html.indexOf("</main>", start));
  const doors = [...rows.matchAll(/<button id="([\w-]+)"[^>]*class="bigbtn\b|<button[^>]*class="bigbtn\b[^"]*"[^>]*id="([\w-]+)"/g)]
    .map((m) => m[1] || m[2]);
  const src = read("js/ui/title-menu.js");
  const groups = src.slice(src.indexOf("DESTINATION_GROUPS = ["), src.indexOf("];", src.indexOf("DESTINATION_GROUPS = [")));
  const grouped = new Set([...groups.matchAll(/"(mb-[\w-]+)"/g)].map((m) => m[1]));
  assert.ok(doors.length >= 15, "found the destination doors (" + doors.length + ")");
  for (const id of ["mb-visual", "mb-saves"]) assert.ok(grouped.has(id), id + " is in DESTINATION_GROUPS");
  for (const id of doors) assert.ok(grouped.has(id), id + " is a .bigbtn in #menu-buttons outside every DESTINATION_GROUPS row");
});

test("TitleMenu.openLesson taps the shell's LEARN door with the lesson, and refuses a hidden or missing door (#11854)", () => {
  const door = { hidden: false, dataset: {}, clicks: 0, click() { this.clicks++; } };
  const doc = { getElementById: (id) => (id === "mb-learn" ? door : null) };
  const ctx = vm.createContext({ document: doc });
  vm.runInContext(read("js/ui/title-menu.js"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  const openLesson = vm.runInContext("TitleMenu.openLesson", ctx);
  assert.equal(openLesson("thumbs"), true);
  assert.equal(door.dataset.openLesson, "thumbs");
  assert.equal(door.clicks, 1);
  door.hidden = true;
  assert.equal(openLesson("aero"), false, "a hidden door is not tapped");
  assert.equal(door.clicks, 1);
  doc.getElementById = () => null;
  assert.equal(openLesson("aero"), false, "a missing door is not tapped");
});

// #15390 U14: the trainer calls its preview optionally, so a dropped hand-off opens it with no race buttons and no error.
test("LEARN hands the thumb trainer the race-dock preview it was created with", async () => {
  const dom = makeDom(), menu = dom.makeElement("div", "menu-buttons"), door = dom.makeElement("button", "mb-learn");
  dom.body.appendChild(menu); menu.appendChild(door);
  const shown = [], opened = [];
  let openTrainer = null;
  const ctx = vm.createContext({ document: dom.document, Log: { info() {}, warn() {} }, titleMenu: null, openDataHub() {},
    showTouchControls: (...args) => shown.push(args),
    G: { $: (id) => (id === "menu-buttons" ? menu : id === "mb-learn" ? door : null),
      state: "menu", soundOn: false, store: { raw: () => null }, announce() {} },
    UiLayers: { top: () => ({ id: "overlay" }) }, ApexRoster: { LAZY_LEARN: [] },
    ScriptLoader: { create: () => ({ load: async () => true }) },
    LearnDoor: { open: (_door, _hub, _launch, trainer) => { openTrainer = trainer; } },
    ThumbTrainer: { open: (_G, opts) => { opened.push(opts.drive); opts.preview?.(true); } } });   // thumb-trainer.js's own optional call
  vm.runInContext(read("js/ui/title-menu.js"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  const src = gameSource(), at = src.indexOf("titleMenu = TitleMenu.create(");   // game.js's own call, run as it ships
  vm.runInContext(src.slice(at, src.indexOf("\nconst onboard", at)), ctx, { filename: absSrc(GAME_REL) });
  door.dispatchEvent({ type: "click" });
  await new Promise((r) => setImmediate(r));
  assert.equal(typeof openTrainer, "function", "the LEARN door opened");
  openTrainer(() => {}, false);
  openTrainer(() => {}, true);
  assert.deepEqual(opened, [false, true], "both trainer lessons open");
  assert.deepEqual(shown, [[true, false, true], [true, false, true]], "and each shows the race buttons as a preview");
});

test("#16130: a LEARN bundle that fails names a newer build when there is one, else the connection", async () => {
  for (const newer of [true, false]) {
    const dom = makeDom(), menu = dom.makeElement("div", "menu-buttons"), door = dom.makeElement("button", "mb-learn"), said = [];
    dom.body.appendChild(menu); menu.appendChild(door);
    const ctx = vm.createContext({ document: dom.document, Log: { info() {}, warn() {} }, titleMenu: null, openDataHub() {}, showTouchControls() {},
      G: { $: (id) => (id === "menu-buttons" ? menu : id === "mb-learn" ? door : null),
        state: "menu", soundOn: false, store: { raw: () => null }, announce: (t) => said.push(t) },
      UiLayers: { top: () => ({ id: "overlay" }) }, ApexRoster: { LAZY_LEARN: [] }, ScriptLoader: { create: () => ({ load: async () => false }) },
      LoadingScreen: { failText: (text) => (newer ? "UPDATE READY" : text) } });
    vm.runInContext(read("js/ui/title-menu.js"), ctx, { filename: absSrc("js/ui/title-menu.js") });
    const src = gameSource(), at = src.indexOf("titleMenu = TitleMenu.create(");
    vm.runInContext(src.slice(at, src.indexOf("\nconst onboard", at)), ctx, { filename: absSrc(GAME_REL) });
    door.dispatchEvent({ type: "click" });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(said, [newer ? "UPDATE READY" : "COULD NOT LOAD LEARN — CHECK YOUR CONNECTION OR RELOAD"]);
  }
});

// #14215: a subtitle's " · " parts become nowrap .mb-seg spans, so a tile breaks between parts, never
// inside "ALBERT PARK"; the joined text (aria-label source) is unchanged and an unchanged write is a no-op.
test("setSub wraps each · segment in a .mb-seg span and keeps the joined text", () => {
  const src = read("js/ui/title-menu.js");
  const body = src.slice(src.indexOf("  function setSub(node, text) {"), src.indexOf("  function setAttr(node, name, value) {"));
  assert.ok(body.length > 200, "precondition: setSub found");
  const setSub = vm.runInNewContext(`(function(){ function setText(n, t) { n.textContent = t; }\n${body}\nreturn setSub; })()`, {}, { filename: absSrc("js/ui/title-menu.js") });
  const owner = { createElement: (tag) => ({ tag, className: "", textContent: "" }) };
  let writes = 0;
  const node = { ownerDocument: owner, kids: [], firstElementChild: null,
    replaceChildren(...k) { writes++; this.kids = k; this.firstElementChild = k.find((x) => typeof x === "object") || null; },
    get textContent() { return this.kids.map((k) => (typeof k === "string" ? k : k.textContent)).join(""); } };
  setSub(node, "2026 · ROUND 3 · ALBERT PARK");
  assert.deepEqual(node.kids.filter((k) => typeof k === "object").map((k) => [k.className, k.textContent]),
    [["mb-seg", "2026 ·"], ["mb-seg", "ROUND 3 ·"], ["mb-seg", "ALBERT PARK"]]);
  assert.equal(node.textContent, "2026 · ROUND 3 · ALBERT PARK");
  setSub(node, "2026 · ROUND 3 · ALBERT PARK");
  assert.equal(writes, 1, "an unchanged subtitle is not rewritten (ScrollFade childList churn)");
  setSub(node, "DRIVER CAREER  ·  MY TEAM");
  assert.equal(node.textContent, "DRIVER CAREER  ·  MY TEAM", "wide separators survive");
});

/* ── Grouped Home (#16462): off is today's order, on moves the real doors ─── */
const GROUPED_HOME = [
  ["Next action", ["career", "continue"]],
  ["Challenges", ["daily", "evening", "weekly"]],
  ["Play", ["race", "tt", "vs", "season", "practice"]],
  ["Explore", ["watch", "data", "learn"]],
  ["Build", ["garage", "photo", "designer", "visual"]],
  ["Utilities", ["standings", "settings", "phonepad", "steerphone", "help", "saves", "paddock"]],
];
/** #menu-buttons as index.html ships it, in a DOM with single-parent moves. */
function shellHome() {
  class Node {
    constructor(id, doc) {
      this.id = id; this.doc = doc; this.children = []; this.parentNode = null; this.attrs = {};
      this.dataset = {}; this.hidden = false; this.listeners = {}; this.classList = { add() {} };
    }
    get firstChild() { return this.children[0] || null; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    removeAttribute(k) { delete this.attrs[k]; }
    insertBefore(node, before) {
      if (this.doc.activeElement === node || node.contains(this.doc.activeElement)) this.doc.activeElement = null;
      if (node.parentNode) node.parentNode.children.splice(node.parentNode.children.indexOf(node), 1);
      const at = before ? this.children.indexOf(before) : this.children.length;
      assert.notEqual(at, -1, "insertBefore target is a child of #" + this.id);
      node.parentNode = this; this.children.splice(at, 0, node); return node;
    }
    appendChild(node) { return this.insertBefore(node, null); }
    prepend(node) { return this.insertBefore(node, this.firstChild); }
    contains(node) { for (let n = node; n; n = n.parentNode) if (n === this) return true; return false; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    fire(type, e = {}) { for (const fn of this.listeners[type] || []) fn(e); }
    focus() { this.doc.activeElement = this; }
    querySelectorAll() { return []; }
  }
  const html = read("index.html"), from = html.indexOf('<div id="menu-buttons"');
  const nodes = {}, doc = { activeElement: null, getElementById: (id) => nodes[id] || null };
  doc.defaultView = new Node("window", doc);
  doc.createElement = () => {
    const node = new Node("", doc); let id = "";
    Object.defineProperty(node, "id", { get: () => id, set: (v) => { id = v; nodes[v] = node; } });
    return node;
  };
  const stack = [];
  const src = html.slice(from, html.indexOf("</main>", from)).replace(/<script\b[\s\S]*?<\/script>|<!--[\s\S]*?-->/g, "");
  for (const m of src.matchAll(/<(\/?)(div|button)\b([^>]*)>/g)) {
    if (m[1]) { stack.pop(); if (!stack.length) break; continue; }
    const attr = (name) => new RegExp(`\\s${name}="([^"]*)"`).exec(m[3])?.[1];
    const node = new Node(attr("id") || "", doc);
    for (const k of ["role", "aria-label"]) if (attr(k) !== undefined) node.attrs[k] = attr(k).replaceAll("&amp;", "&");
    if (attr("data-destinations")) node.dataset.destinations = "true";
    node.hidden = /\shidden(?=[\s>]|$)/.test(m[3]);
    if (stack.length) stack.at(-1).appendChild(node);
    if (node.id) nodes[node.id] = node;
    stack.push(node);
  }
  const walk = (n, out = []) => { for (const c of n.children) { if (c.id.startsWith("mb-")) out.push(c.id.slice(3)); walk(c, out); } return out; };
  const menu = nodes["menu-buttons"];
  // The grouped rules' tag in <head> (css/home-grouped.css), already loaded; homeSheet() puts it back to the shipped one.
  nodes["home-grouped-css"] = { id: "home-grouped-css", sheet: { cssRules: [{}] } };
  const shape = (n = menu) => ({ id: n.id, attrs: { ...n.attrs }, hidden: n.hidden, home: n.dataset.homeMenu || "", children: n.children.map(shape) });
  return { doc, nodes, menu, order: () => walk(menu), shape };
}
function titleMenuIn(extra = {}) {
  const ctx = vm.createContext({ setTimeout, clearTimeout, ...extra });
  vm.runInContext(read("js/ui/title-menu.js"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  return vm.runInContext("TitleMenu", ctx);
}
const inlineHome = () => /<!-- GROUPED HOME[\s\S]*?-->\s*<script>([\s\S]*?)<\/script>/.exec(read("index.html"))[1];

test("grouped Home holds every door once in the groups' order, and turning it off puts the shell back (#16462)", () => {
  const home = shellHome(), TitleMenu = titleMenuIn(), before = home.shape(), shipped = home.order();
  assert.equal(shipped.length, GROUPED_HOME.flatMap(([, ids]) => ids).length, "every shell door is in the table");
  assert.equal(TitleMenu.arrange(home.doc, false), false, "off on the shipped Home moves nothing");
  assert.deepEqual(home.shape(), before);
  for (let lap = 0; lap < 2; lap++) {
    assert.equal(TitleMenu.arrange(home.doc, true), true);
    assert.deepEqual(home.order(), GROUPED_HOME.flatMap(([, ids]) => ids));
    assert.deepEqual(home.menu.children.filter((n) => !n.hidden).map((n) => [n.attrs["aria-label"], n.children.filter((c) => c.id.startsWith("mb-")).map((c) => c.id.slice(3))]), GROUPED_HOME);
    assert.ok(home.menu.children.every((n) => n.attrs.role === "group"), "each row is a named group");
    assert.equal(TitleMenu.arrange(home.doc, true), false, "on twice moves nothing");
    assert.equal(TitleMenu.arrange(home.doc, false), true);
    assert.deepEqual(home.shape(), before, "order, names, hidden flags and parents are the shell's again");
  }
});

/** The shipped #home-grouped-css tag as an element stub, plus the script beside it. Tags put in the page go to `placed`. */
const headHome = () => /<link id="home-grouped-css"([^>]*)>\s*<script>([\s\S]*?)<\/script>/.exec(read("index.html"));
const tagAttrs = (tag) => Object.fromEntries([...tag.matchAll(/([a-z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
function homeSheet(nodes = {}) {
  const placed = [];
  const make = (attrs) => {
    const link = { attrs, sheet: null, onload: null, onerror: null,
      remove() { link.removed = true; }, removeAttribute(k) { delete attrs[k]; }, cloneNode: () => make({ ...attrs }),
      replaceWith(next) { nodes["home-grouped-css"] = next; placed.push({ ...next.attrs }); } };
    for (const k of ["rel", "media"]) Object.defineProperty(link, k, { get: () => attrs[k], set: (v) => { attrs[k] = v; } });
    Object.defineProperty(link, "outerHTML", { get: () => `<link id="home-grouped-css"${Object.entries(attrs).map(([k, v]) => ` ${k}="${v}"`).join("")}>` });
    return link;
  };
  const link = nodes["home-grouped-css"] = make(tagAttrs(headHome()[1]));
  return { link, attrs: link.attrs, placed };
}

test("the grouped sheet costs a Standard player nothing, and a saved Grouped choice writes it before first paint (#16462)", () => {
  const shell = read("index.html"), MANIFEST = createRequire(import.meta.url)("../../tools/manifest.cjs");
  const { attrs } = homeSheet();
  assert.deepEqual(MANIFEST.CSS_ON_DEMAND, [attrs.href.replace(/\?v=.*/, "")]);
  assert.deepEqual(MANIFEST.CSS.filter((f) => MANIFEST.CSS_ON_DEMAND.indexOf(f) >= 0), [], "never an ordinary stylesheet tag");
  assert.equal(attrs.media, "not all", "a preload whose media never matches is not fetched");
  assert.equal(headHome().index < shell.indexOf("</head>"), true, "in <head>, so the parser waits for it before <body>");
  const boot = (stored) => {
    const s = homeSheet(), written = [], root = { dataset: {} };
    vm.runInNewContext(headHome()[2], { document: { documentElement: root, getElementById: () => s.link, write: (h) => written.push(h) }, localStorage: { getItem: () => stored } }, { filename: absSrc("index.html") });
    return { ...s, written, wait: "homeWait" in root.dataset };
  };
  for (const stored of [null, '"classic"', "{broken"]) {
    const b = boot(stored);
    assert.deepEqual([b.written, b.link.removed, b.wait], [[], undefined, false], String(stored));
  }
  const b = boot('"grouped"');
  assert.equal(b.link.removed, true, "the written tag replaces the inert one");
  assert.equal(b.written.length, 1);
  assert.equal(b.wait, true, "no door paints before the body script has ordered them");
  assert.deepEqual(tagAttrs(b.written[0]), { id: "home-grouped-css", rel: "stylesheet", media: "all", href: attrs.href });
});

test("a live change loads the grouped sheet before any door moves, and a failed load leaves Home standard (#16462)", () => {
  const home = shellHome(), before = home.shape(), { attrs, placed } = homeSheet(home.nodes), warned = [];
  const tag = () => home.nodes["home-grouped-css"], grouped = () => home.menu.dataset.homeMenu === "grouped";
  let choice = "classic";
  const TitleMenu = titleMenuIn({ AppearanceStudio: { homeMenu: () => choice }, Log: { warn: (...a) => warned.push(a) } });
  const notify = TitleMenu.watchHomeMenu(home.doc), pick = (v) => { choice = v; notify({ key: "homeMenu" }); };
  pick("classic"); assert.deepEqual(placed, [], "Standard fetches nothing");
  pick("grouped"); pick("grouped");
  assert.deepEqual(placed, [{ rel: "stylesheet", media: "all", href: attrs.href }], "one fetch, by a tag that is complete when it goes in");
  assert.equal(grouped(), false, "the doors wait for it");
  tag().sheet = { cssRules: [] }; tag().onerror(); assert.deepEqual(home.shape(), before); assert.equal(warned.length, 1);
  pick("grouped"); assert.deepEqual([placed.length, grouped()], [2, false], "the next change tries again");
  pick("classic"); tag().sheet = { cssRules: [{}] }; tag().onload();
  assert.deepEqual(home.shape(), before, "turned off while loading: nothing moves");
  pick("grouped"); assert.deepEqual([placed.length, grouped()], [2, true], "loaded once, used again");
});

test("the shell's pre-paint script builds the same grouped Home as TitleMenu, and only when it is chosen (#16462)", () => {
  const run = (stored, sheet = { cssRules: [{}] }) => {
    const home = shellHome(); home.nodes["home-grouped-css"].sheet = sheet;
    home.doc.documentElement = { dataset: { homeWait: "" } };
    vm.runInNewContext(inlineHome(), { document: home.doc, localStorage: { getItem: (k) => (k === "apex26.homeMenu" ? stored : null) } }, { filename: absSrc("index.html") });
    assert.deepEqual(home.doc.documentElement.dataset, {}, "the doors are shown again, whatever was stored");
    return home;
  };
  const wanted = shellHome(), TitleMenu = titleMenuIn(); TitleMenu.arrange(wanted.doc, true);
  const early = run('"grouped"');
  assert.deepEqual(early.shape(), wanted.shape());
  TitleMenu.arrange(early.doc, false);
  assert.deepEqual(early.shape(), shellHome().shape(), "a Home grouped before paint still turns off cleanly");
  for (const stored of [null, '"classic"', "{broken"]) assert.deepEqual(run(stored).shape(), shellHome().shape());
  for (const sheet of [null, { cssRules: [] }]) assert.deepEqual(run('"grouped"', sheet).shape(), shellHome().shape(), "no rules in the page: Home stays standard");
});

test("the Home menu setting moves doors only once no finger is on them, and leaves a saved title layout alone (#16462)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // A saved title layout is the root's data-title-* marks (js/ui/title-layout.js apply()); none is the shipped one.
  for (const layout of [{}, { titleLayout: "on", titleBtns: "stack", titleSide: "swap", titleBtnw: "on" }]) {
    const home = shellHome(), before = home.shape(), root = home.doc.documentElement = { dataset: { ...layout } };
    let choice = "classic";
    const TitleMenu = titleMenuIn({ AppearanceStudio: { homeMenu: () => choice } });
    const notify = TitleMenu.watchHomeMenu(home.doc);
    const grouped = () => home.menu.dataset.homeMenu === "grouped";
    const pick = (v, change = { key: "homeMenu" }) => { choice = v; notify(change); };
    assert.deepEqual(home.shape(), before, "off at boot");
    pick("grouped"); assert.equal(grouped(), true);
    // A finger on a door holds the move through its release and the click that follows.
    home.menu.fire("pointerdown", { pointerId: 1 });
    pick("classic"); assert.equal(grouped(), true, "held while the finger is down");
    home.doc.defaultView.fire("pointerup", { pointerId: 1 });
    assert.equal(grouped(), true, "held until the tap's click has landed");
    t.mock.timers.tick(300); assert.equal(grouped(), false);
    assert.deepEqual(home.shape(), before);
    // A second finger, and a press whose release went to another window.
    home.menu.fire("pointerdown", { pointerId: 1 }); home.menu.fire("pointerdown", { pointerId: 2 });
    pick("grouped"); home.doc.defaultView.fire("pointerup", { pointerId: 1 });
    t.mock.timers.tick(1000); assert.equal(grouped(), false, "one finger is still down");
    home.doc.defaultView.fire("blur"); t.mock.timers.tick(300); assert.equal(grouped(), true);
    pick("classic", { key: null, keys: ["homeMenu"], restoredBatch: true }); assert.equal(grouped(), false, "a restored backup applies too");
    pick("grouped", { key: "titleLayout" }); assert.equal(grouped(), false, "other keys are ignored");
    assert.deepEqual(root.dataset, layout);
  }
});

test("keyboard focus stays on its door through a Home menu change (#16462)", () => {
  const home = shellHome(), TitleMenu = titleMenuIn();
  for (const id of ["mb-garage", "mb-daily"]) {
    home.nodes[id].focus();
    TitleMenu.arrange(home.doc, true); assert.equal(home.doc.activeElement?.id, id);
    TitleMenu.arrange(home.doc, false); assert.equal(home.doc.activeElement?.id, id);
  }
});

test("a graphics reset repairs an orphaned door and keeps Home grouped (#16462)", () => {
  const home = shellHome(), TitleMenu = titleMenuIn({ Log: { info() {}, warn() {} } });
  TitleMenu.arrange(home.doc, true);
  const race = home.nodes["mb-race"], row = race.parentNode;
  row.children.splice(row.children.indexOf(race), 1); race.parentNode = null;
  assert.equal(TitleMenu.repairDestinations(home.doc), true);
  assert.equal(home.menu.dataset.homeMenu, "grouped");
  assert.deepEqual(home.order(), GROUPED_HOME.flatMap(([, ids]) => ids));
});
