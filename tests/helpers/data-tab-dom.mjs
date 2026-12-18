// Shared boot and fake elements for the data-tab unit tests (#7925 m12).
// The four `el` copies drifted: script keeps `.text` when production assigns
// `textContent` (LOAD POSITIONS stays findable after the label becomes
// RETRY POSITIONS). gap-refresh and no-race alias `textContent` to `.text`.
// results.js needs classList and a bare fire(). One builder, mode picks the surface.
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "./abs-src.mjs";
import { evalRealRace } from "./eval-real-race.mjs";
import { ensureM4 } from "./mat4-vm.mjs";
import { seedLog } from "./seed-log.mjs";

const TEAM_KEYS = [["racing bulls", "RB"], ["red bull", "RBR"], ["mercedes", "MER"], ["ferrari", "FER"], ["mclaren", "MCL"], ["alpine", "ALP"],
  ["haas", "HAA"], ["williams", "WIL"], ["audi", "AUD"], ["aston", "AMR"], ["cadillac", "CAD"]];

function textOf(text) {
  return text == null ? null : String(text);
}

function linkText(node) {
  Object.defineProperty(node, "textContent", {
    get() { return node.text; },
    set(v) { node.text = v == null ? null : String(v); },
  });
}

/**
 * Fake element. `mode` is "tab" (default: gap-refresh and no-race), "script", or "results".
 * Production calls `el(tag, cls, text)` — pass a bound builder from `makeDataTabDom`, not a fourth argument.
 */
export function el(tag, cls, text, mode = "tab") {
  const node = {
    tag,
    cls: cls || null,
    text: textOf(text),
    children: [],
    listeners: {},
    appendChild(c) {
      node.children.push(c);
      if (mode !== "results") c.parent = node;
      return c;
    },
    setAttribute(k, v) { node[k] = v; },
    addEventListener(ev, fn) { (node.listeners[ev] = node.listeners[ev] || []).push(fn); },
  };
  if (mode === "results") {
    node.id = null;
    node.classList = {
      add(c) { node.cls = node.cls ? node.cls + " " + c : c; },
      toggle(c, on) {
        const names = (node.cls || "").split(" ").filter((name) => name && name !== c);
        if (on) names.push(c);
        node.cls = names.join(" ");
      },
    };
    node.replaceChild = (next, child) => {
      const i = node.children.indexOf(child);
      if (i === -1) throw new Error("Cannot replace a child outside this node");
      node.children[i] = next;
      return child;
    };
    node.fire = (ev) => { (node.listeners[ev] || []).forEach((fn) => fn()); };
    return node;
  }
  if (mode === "script") {
    node.dataset = {};
    node.type = null;
    node.value = "";
    node.insertBefore = (c, ref) => {
      const i = node.children.indexOf(ref);
      node.children.splice(i < 0 ? node.children.length : i, 0, c);
      c.parent = node;
      return c;
    };
    Object.defineProperty(node, "nextSibling", {
      get() {
        const p = node.parent;
        if (!p) return null;
        const i = p.children.indexOf(node);
        return i >= 0 ? p.children[i + 1] || null : null;
      },
    });
    node.fire = (ev, extra = {}) => {
      const event = { target: node, currentTarget: node, preventDefault() {}, stopPropagation() {}, ...extra };
      (node.listeners[ev] || []).forEach((fn) => fn(event));
    };
    return node;
  }
  node.dataset = {};
  node.type = null;
  node.value = "";
  node.hidden = false;
  node.disabled = false;
  node.append = (...cs) => { cs.forEach((c) => node.appendChild(c)); };
  node.fire = (ev) => { (node.listeners[ev] || []).forEach((fn) => fn({ target: node, currentTarget: node })); };
  linkText(node);
  return node;
}

export function makeDataTabDom(mode = "tab") {
  const build = (tag, cls, text) => el(tag, cls, text, mode);
  const walk = (n) => [n, ...n.children.flatMap(walk)];
  return { el: build, clear: (n) => { n.children.length = 0; }, walk };
}

/**
 * Boot DataRealRace the way the three `load(extra)` copies did.
 * `float32` adds Float32Array (gap-refresh, no-race). `placeLabel` stubs
 * F1API.placeLabel when the extra API omitted it (script, gap-refresh) and
 * mutates that same object. `monza` seeds localStorage and Tracks.LIST before
 * extra, so extra still wins (no-race). `teams` also returns ctx, Teams, and
 * the fixture name matcher (script).
 */
export function bootDataRealRace(extra = {}, opts = {}) {
  const sb = {
    Math, Array, Object, Number, String, Boolean, Date, isFinite, isNaN,
    console, Promise, JSON, Set, Map, RegExp,
  };
  if (opts.float32) sb.Float32Array = Float32Array;
  if (opts.monza) {
    const store = new Map();
    sb.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
      key: () => null,
      length: 0,
    };
    sb.Tracks = { LIST: [{ id: "monza", name: "MONZA" }] };
  }
  Object.assign(sb, extra);
  if (opts.placeLabel && sb.F1API && !sb.F1API.placeLabel) {
    sb.F1API.placeLabel = (c, n, sep) => [c, n].filter(Boolean).join(sep || ", ");
  }
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedLog(ctx);
  ensureM4(ctx);
  vm.runInContext(fs.readFileSync(absSrc("js/data/teams.js"), "utf8"), ctx, { filename: absSrc("js/data/teams.js") });
  evalRealRace(ctx);
  const D = vm.runInContext("DataRealRace", ctx);
  const S = vm.runInContext("DataRealRaceScript", ctx);
  const F = vm.runInContext("DataRealRaceFetch", ctx);
  if (!opts.teams) return { D, S, F };
  const Teams = vm.runInContext("Teams", ctx);
  const findTeam = (name) => {
    const n = String(name || "").toLowerCase();
    const k = TEAM_KEYS.find((p) => n.indexOf(p[0]) !== -1);
    return k ? Teams.LIST.find((t) => t.short === k[1]) || null : null;
  };
  return { D, S, F, ctx, Teams, findTeam };
}
