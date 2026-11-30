// A fake ServiceWorkerContainer with the browser's update semantics, for the
// #7520 update-machine golden (tests/unit/sw-update-machine.test.mjs). It models
// the registration algorithm, not sw.js's insides:
// - register(url) with the newest worker's URL starts no job
//   (https://w3c.github.io/ServiceWorker/#register-algorithm);
// - update() and a register(url) at a NEW url fetch the script; at the SAME url
//   with byte-identical source nothing installs, at a new url it always installs
//   (https://w3c.github.io/ServiceWorker/#update-algorithm);
// - the host ignores the query, as GitHub Pages does: every sw.js?v=N is the
//   deploy's current sw.js bytes.
// The worker lifecycle mirrors what sw.js does: install ends with skipWaiting(),
// activate with clients.claim() (both pinned as behaviour in
// tests/unit/service-worker.test.mjs: `skipped` and `claimed`).
export function createSwWorld(origin = "https://apex.test") {
  const events = [];
  const server = { build: 0, swBytes: "" };
  let seq = 0;
  let registration = null;
  const listeners = new Map();
  const container = {
    controller: null,
    addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); },
    register(url) { return Promise.resolve().then(() => job(new URL(url, origin + "/").href, "register")); },
    getRegistration() { return Promise.resolve(registration || undefined); },
  };
  const short = (href) => href.slice(origin.length + 1);
  const label = (w) => (w ? `W${w.id}(${short(w.scriptURL)})` : "network");
  function fire(target, type) { for (const fn of (target.listeners.get(type) || [])) fn({ target }); }
  function makeRegistration() {
    const r = { installing: null, waiting: null, active: null, listeners: new Map(), scope: origin + "/",
      addEventListener(type, fn) { (r.listeners.get(type) || r.listeners.set(type, []).get(type)).push(fn); },
      update() { return Promise.resolve().then(() => job(newest().scriptURL, "update")); } };
    return r;
  }
  const newest = () => registration && (registration.installing || registration.waiting || registration.active);
  function job(scriptURL, kind) {
    if (!registration) registration = makeRegistration();
    const prior = newest();
    if (kind === "register" && prior && prior.scriptURL === scriptURL) {
      events.push(`register ${short(scriptURL)}: same url, no job`);
      return registration;
    }
    if (prior && prior.scriptURL === scriptURL && prior.bytes === server.swBytes) {
      events.push(`${kind} ${short(scriptURL)}: byte-identical, nothing installs`);
      return registration;
    }
    const w = { id: ++seq, scriptURL, bytes: server.swBytes, build: server.build, state: "installing", listeners: new Map(),
      addEventListener(type, fn) { (w.listeners.get(type) || w.listeners.set(type, []).get(type)).push(fn); } };
    registration.installing = w;
    events.push(`${kind} ${short(scriptURL)}: install starts ${label(w)}`);
    fire(registration, "updatefound");
    queueMicrotask(() => activate(w));
    return registration;
  }
  function state(w, s) { w.state = s; fire(w, "statechange"); }
  function activate(w) {
    // sw.js install: precache, then skipWaiting(); so no waiting phase.
    registration.installing = null;
    state(w, "installed");
    const old = registration.active;
    if (old) state(old, "redundant");
    registration.active = w;
    state(w, "activated");
    // sw.js activate: clients.claim(), so the open page switches controller.
    events.push(`activated ${label(w)}; claims the page`);
    container.controller = w;
    for (const fn of (listeners.get("controllerchange") || [])) fn({});
  }
  return {
    events, server, container, label,
    deploy(build, swBytes) { server.build = build; server.swBytes = swBytes; events.push(`deploy build ${build}`); },
    get registration() { return registration; },
    // Which worker answers a page request right now: the page's controller.
    serve(what) { events.push(`${what} served by ${label(container.controller)}`); return container.controller; },
  };
}
