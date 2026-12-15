# UI-matrix setup ritual and screen enumeration

Load this before the first MCP measurement.

## The setup ritual — all four steps, in order

Playwright MCP (preferred for resize / a11y / CSS). Use the iPhone 15 device profile for touch and DPR 3. Resize sets the CSS viewport.

```
browser_navigate   http://127.0.0.1:3456/index.html?stallwatch=0
browser_resize     width: 852, height: 393
browser_evaluate   hide #game + __apex.headless(true)  (body below)
browser_snapshot   boxes: true
```

Chrome DevTools MCP (emulate string; `resize_page` is unreliable here):

```
mcp__chrome-devtools__emulate      viewport: "852x393x3,mobile,touch,landscape"
mcp__chrome-devtools__navigate_page  http://127.0.0.1:3456/index.html?stallwatch=0
```

Start the server first on 3456 (`node tools/serve.mjs`, AGENTS.md §The loop; the MCP servers expect it). `?stallwatch=0`: neither MCP browser is `navigator.webdriver`, so the stall watchdog would reload a software-GL race. Then in
`browser_evaluate` / `evaluate_script`:

```js
await new Promise((resolve, reject) => {
  const deadline = Date.now() + 45000;
  const timer = setInterval(() => {
    if (window.__apex?.race) { clearInterval(timer); resolve(); }
    else if (Date.now() >= deadline) { clearInterval(timer); reject(new Error("apex readiness timed out: " + location.href)); }
  }, 100);
});
window.__apex.headless(true);
const g = document.getElementById('game');
if (g) g.style.visibility = 'hidden';
await new Promise(r => setTimeout(r, 500));
```

1. **`headless(true)` first.** The 3D scene starves the compositor.
2. **Hide `#game` before any screenshot.** MCP captures are correct once the
   WebGL canvas is hidden; a visible canvas paints black regions that look
   like layout bugs.
3. **Hard-reload after CSS/JS edits** (committed tags stay `?v=dev`). Prefer
   css-play `?play=` hot-swap for one-screen work. Do not hand-bump numeric
   `?v=N` / `version.json` (cache-bust rules: check-changes bump.md, linked
   from SKILL.md §References).
4. **Park the browser (`navigate_page about:blank`) before starting
   Playwright.** A live game page in the MCP browser contends with the run
   and produces false timeouts.

### Verify the instrument

```js
return { viewport: innerWidth + 'x' + innerHeight, dpr: devicePixelRatio,
  coarse: matchMedia('(pointer: coarse)').matches,
  bodyClass: document.body.className || '(none = touch)',
  tapRoot: getComputedStyle(document.documentElement).getPropertyValue('--tap').trim(),
  tapBody: getComputedStyle(document.body).getPropertyValue('--tap').trim(),
  uiScale: getComputedStyle(document.documentElement).getPropertyValue('--ui-scale').trim(),
  build: document.querySelector('meta[name="apex-build"]')?.content };
```

`tapRoot` and `tapBody` differing IS the calibration — if they match you are
on a desktop pointer. `build` is the shell's `apex-build` meta; script tags read `?v=dev`, so hard-reload rather than trust a version match.

### Tools that are not screenshots

- **`take_snapshot`** — a11y tree as text, with uids. Title screen is 14
  lines vs a 2556x1179 PNG. Drive menus with `click({uid})`.
- **`list_console_messages`** (`types: ["error","warn"]`) — a layout that
  only looks right because a script died is not right.
- **`lighthouse_audit`** (`mode: "snapshot"`) — expensive; do not run it
  while a Playwright suite is. Write reports under `artifacts/` (or
  negotiate MCP roots).

**Chrome `resize_page` does not reliably take on this page** — use `emulate`
with the full descriptor string, or Playwright MCP `browser_resize`.

Chrome setup / park-before-Playwright: mcp-probe traps-chrome.md, linked from
SKILL.md §References.

## Enumerate screens FROM SOURCE

Every `<dialog id>` and `.screen` root in `index.html` must be a `root` of a `SCREENS` row
(`tools/ui/menu-screens.mjs`): a root nobody opens is a screen nobody measures. The test
`node --test tests/unit/layout-audit-root-and-safe.test.mjs` pins it; it fails with the unmeasured
roots listed. Sub-views and shapes it cannot see: `js/ui/layers.js` `DEFS`, `data-shape`/`data-pair`
in `css/*.css` and `js/ui/sheet-shape.js`.

Remember sub-views: `#career` is new-career SETUP *and* the season hub;
`#carsetup` is parts/livery/team/wheels. Measuring a root once is measuring
it once, not measuring the screen.
