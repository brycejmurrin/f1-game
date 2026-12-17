/* Apex 26 — the shared Learn lab shell (#13004, direction A "split cockpit").
 * Every lab page loads this last. It regroups the page it finds, without touching any lab's own logic:
 *   - the instrument (diagram, chart, readouts) moves into .shell-instrument, fixed on the left in landscape;
 *   - the remaining top-level parts become tabs (Explore, Predict, and one per <details>: Rules, In Apex 26,
 *     Sources) instead of one long scroll;
 *   - every TRY IT IN THE CAR button and its last-run line move into .shell-drill, a bar pinned to the bottom.
 * Styles: learn/lab-shell.css. The drill buttons' states (idle, starting, failed, with the reason) are
 * LearnAppearance.drill's (learn/appearance.js). tests/unit/learn-curriculum.test.mjs pins it on every lab. */
const LabShell = (function () {
  "use strict";

  const INSTRUMENT = '[data-shell-instrument], .lesson-instrument, #learn-studio > .airflow, #learn-studio > .results, ' +
    '#learn-studio > [data-as="preview-side"], .workspace > .panel.instrument';
  const DRILL = '.drill-launch, [id^="launch-"][id$="-drill"], [id$="-drill-result"]';
  const TAB_NAMES = [[/in apex/i, "In Apex 26"], [/source|model and/i, "Sources"], [/active aero|rule/i, "Rules"],
    [/predict/i, "Predict"]];

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  /** A short tab name for a part of the lesson; null keeps it in Explore. */
  function tabName(node) {
    if (node.tagName === "DETAILS") {
      const summary = node.querySelector("summary");
      const text = (node.getAttribute("data-shell-tab") || summary?.textContent || "").trim();
      for (const [re, name] of TAB_NAMES) if (re.test(text)) return name;
      return text.length > 16 ? text.slice(0, 15).trim() + "…" : text || "More";
    }
    if (node.getAttribute("data-shell-tab")) return node.getAttribute("data-shell-tab");
    const heading = node.querySelector?.("h2, h3, legend");
    return heading && /predict/i.test(heading.textContent) ? "Predict" : null;
  }

  function mount() {
    const root = document.getElementById("lab") || document.querySelector("main");
    if (!root || root.classList.contains("shell-root")) return null;
    document.documentElement.classList.add("lab-shell");
    root.classList.add("shell-root");

    const instrument = el("div", "shell-instrument");
    for (const node of root.querySelectorAll(INSTRUMENT)) {
      if (!instrument.contains(node) && !node.parentElement.closest(INSTRUMENT)) instrument.append(node);
    }

    const drill = el("div", "shell-drill");
    drill.setAttribute("role", "group");
    drill.setAttribute("aria-label", "Try it in the car");
    const results = el("div", "shell-drill-results");
    const buttons = el("div", "shell-drill-buttons");
    const status = el("p", "shell-drill-status");
    status.setAttribute("role", "status");
    status.hidden = true;
    for (const node of root.querySelectorAll(DRILL)) (node.tagName === "BUTTON" ? buttons : results).append(node);
    buttons.append(status);
    drill.append(results, buttons);
    // A lab opened outside the game keeps its drill buttons hidden (LearnAppearance.drill); so does the bar.
    drill.hidden = ![...buttons.querySelectorAll("button")].some(b => !b.hidden);

    const panels = new Map([["Explore", []]]);
    for (const node of [...root.children]) {
      if (node.id === "lessonTitle" || node.tagName === "SCRIPT") continue;
      const name = tabName(node) || "Explore";
      if (!panels.has(name)) panels.set(name, []);
      panels.get(name).push(node);
      if (node.tagName === "DETAILS") node.open = true;
    }

    const tabs = el("div", "shell-tabs");
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "Lesson sections");
    const tabList = [];
    for (const [name, nodes] of panels) {
      if (!nodes.length) continue;
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const panel = el("section", "shell-panel");
      panel.id = "shell-panel-" + slug;
      panel.setAttribute("role", "tabpanel");
      panel.append(...nodes);
      const tab = el("button", "shell-tab", name);
      tab.type = "button";
      tab.id = "shell-tab-" + slug;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", panel.id);
      panel.setAttribute("aria-labelledby", tab.id);
      tabs.append(tab);
      tabList.push({tab, panel});
    }

    function select(i, focus) {
      tabList.forEach(({tab, panel}, j) => {
        tab.setAttribute("aria-selected", String(i === j));
        tab.tabIndex = i === j ? 0 : -1;
        panel.hidden = i !== j;
      });
      if (focus) tabList[i].tab.focus();
    }
    // A lab's own focus() into another tab (braking's "Plot the 6 kN limit" focuses the brake slider in Explore)
    // selects that tab first: a hidden element cannot take focus, so the lab's hand-off would silently fail.
    const nativeFocus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (options) {
      const hidden = this.closest?.(".shell-panel[hidden]");
      const i = hidden ? tabList.findIndex(t => t.panel === hidden) : -1;
      if (i >= 0) select(i, false);
      return nativeFocus.call(this, options);
    };
    tabs.addEventListener("click", e => {
      const i = tabList.findIndex(t => t.tab === e.target.closest?.(".shell-tab"));
      if (i >= 0) select(i, false);
    });
    tabs.addEventListener("keydown", e => {
      const i = tabList.findIndex(t => t.tab === document.activeElement);
      if (i < 0) return;
      const n = tabList.length;
      const to = {ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1}[e.key];
      if (to === undefined) return;
      e.preventDefault();
      select(to, true);
    });

    root.append(instrument);
    if (tabList.length > 1) root.append(tabs);
    for (const {panel} of tabList) root.append(panel);
    root.append(drill);
    if (!instrument.children.length) instrument.hidden = true;
    if (tabList.length) select(0, false);
    return {root, instrument, tabs: tabList.map(t => t.tab.textContent), drill};
  }

  if (typeof document !== "undefined" && document.readyState !== "loading") mount();
  else if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", mount, {once: true});
  return Object.freeze({mount});
})();
