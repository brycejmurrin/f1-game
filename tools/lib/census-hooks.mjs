// census-hooks.mjs — one TLX census boot and one pipeline hook.
// @doc Shared TLX census boot and the page pipeline hook the perf censuses evaluate.
// @skill renderer-debug
//
// Both functions are sent into the page as source text (Playwright addInitScript /
// page.evaluate, and first-race's init script via toString). They close over nothing
// in this module. A helper they called would not exist in the page.

/** Page init for the TLX censuses: storage pins, then (unless real links or WebGPU)
 *  stub program links so SwiftShader reaches a steady frame. `ls` is pass-census's
 *  extra localStorage map; gpu-mem omits it and the loop is a no-op. */
export function tlxCensusInit({ stub, mobile, webgpu, ls } = {}) {
  try {
    if (mobile) localStorage.setItem("apex26.forceMobileTier", "1");
    localStorage.setItem("apex26.gfxBackend", "three");
    localStorage.setItem("apex26.tlxForceGL", webgpu ? "0" : "1");
    localStorage.setItem("apex26.gfxBootStepMs", "45000");
    sessionStorage.setItem("apex26.wgxCapture", "0");
    for (const k of Object.keys(ls || {})) localStorage.setItem(k, ls[k]);
  } catch (_) { /* blocked storage: the defaults still run TLX */ }
  window.__TEST_MODE = true;
  if (!stub || webgpu) return;
  for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
    if (!C) continue;
    const P = C.prototype;
    P.linkProgram = function () {};
    P.compileShader = function () {};
    P.validateProgram = function () {};
    const gp = P.getProgramParameter, gs = P.getShaderParameter;
    P.getProgramParameter = function (p, k) { return k === this.LINK_STATUS || k === this.VALIDATE_STATUS || k === this.COMPLETION_STATUS_KHR ? true : gp.call(this, p, k); };
    P.getShaderParameter = function (s, k) { return k === this.COMPILE_STATUS ? true : gs.call(this, s, k); };
    P.getProgramInfoLog = function () { return ""; };
    P.getShaderInfoLog = function () { return ""; };
  }
}

/** Page hook the three perf censuses share. The argument selects the branch,
 *  and every branch is inside this function so toString() stays self-contained:
 *    (no arg) boost-press — window.__bpp count and log
 *    "idle"   that hook, then the idle census's extra counters
 *    "frc"    first-race — window.__frc pipes and the lights-out poll */
export function hookPipelines(extra) {
  if (extra === "frc") return frc();
  const P = window.__bpp = { count: 0, log: [], frames: 0 };
  const tick = () => { P.frames++; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const T = typeof GLX !== "undefined" ? GLX.__tlx : null, be = T && T.renderer && T.renderer.backend;
  if (!be || typeof be.createRenderPipeline !== "function") return "no three backend";
  const o = be.createRenderPipeline;
  be.createRenderPipeline = function (ro) {
    P.count++;
    try {
      const m = (ro && ro.material) || {}, ob = (ro && ro.object) || {}, g = (ro && ro.geometry) || {}, c = (ro && ro.context) || {};
      let par = ob.parent; const chain = []; for (let i = 0; par && i < 4; i++) { chain.push(par.name || par.type); par = par.parent; }
      const rt = c.renderTarget ? (c.renderTarget.texture && c.renderTarget.texture.name || c.renderTarget.name || "rt") + ":" + c.width + "x" + c.height : "canvas";
      if (P.log.length < 200) P.log.push({ at: P.frames, mat: (m.type || "") + ":" + (m.name || ""), obj: (ob.type || "") + ":" + (ob.name || ""),
        parents: chain.join("<"), rt, attrs: Object.keys(g.attributes || {}).sort().join(","), transparent: !!m.transparent });
    } catch (_) { /* naming is best-effort */ }
    return o.apply(this, arguments);
  };
  if (extra === "idle") idleExtras();
  let api = null; try { api = T.backendState().api; } catch (_) { /* older TLX */ }
  return "ok " + (api || (be.isWebGPUBackend ? "webgpu" : "webgl2"));

  // Idle-only counters. They used to be a second copy of the hook above.
  function idleExtras() {
    // The twin counters (#4783): bind groups and buffers minted on the GPUDevice itself, with the label of the
    // first few so a culprit is named. WebGL2 has no device: both stay 0 and `gpuDevice` says so.
    P.bindGroups = 0; P.buffers = 0; P.gpuLog = []; P.gpuDevice = false; P.gpuLogOn = false;   // the log opens after warm-up: warm-up alone fills any cap
    // WHOSE bind group (deploy red 2026-11-25): three labels an object group "bindGroup_object", which names no culprit.
    // Bindings.getForRender(renderObject) is the frame that mints a render object's bindings, so while it runs
    // P.ro names that object (type:name, material, parent chain, geometry, render target) for the gpuLog rows.
    P.ro = null;
    // WHICH MESH (#6665): a pool wrapper's geometry is anonymous (BufferGeometry, no name), so `geo` alone named no
    // culprit. P.geoSeen holds every geometry id bound so far (from the hook on, warm-up included); a gpuLog row then
    // carries the geometry's shape (vertex / index count, attribute names, TLX kind, bounding radius, userData keys) and
    // whether it was bound before this frame ("new" = first ever bind: primeRace and warm-up never drew it).
    P.geoSeen = new Set(); P.late = []; P.phase = "";
    const geoDesc = (g) => {
      const a = g.attributes || {}, pos = a.position, bs = g.boundingSphere;
      const ud = g.userData ? Object.keys(g.userData).slice(0, 4).join("/") : "";
      return " v" + (pos ? pos.count : 0) + " i" + (g.index ? g.index.count : 0) + " [" + Object.keys(a).sort().join(",") + "]" +
        " kind " + (g.__tlxKind || "?") + (bs ? " r" + bs.radius.toFixed(2) : "") + (ud ? " ud " + ud : "") +
        " batch " + (g.__tlxDrawnBatch === undefined ? "-" : g.__tlxDrawnBatch) + (P.geoSeen.has(g.id) ? " seen" : " new") +
        (g.__censusFrom ? " built " + g.__censusFrom : "");
    };
    // WHO BUILT IT (#6665): the bind happens inside three's render, so its stack names no game code. Every mesh made
    // from the hook on (gfx.createMesh; game.js's G.gfx is this object) carries the stack that built it into the rows.
    const stackOf = () => (new Error().stack || "").split("\n").slice(3, 9).map((l) => l.trim().replace(/^at\s+/, "").replace(/\?v=[a-z0-9]+/g, "").replace(/https?:\/\/[^\s)]*\//g, "")).join(" < ").slice(0, 500);
    for (const name of ["createMesh", "createTexMesh"]) {
      const om = typeof GLX[name] === "function" ? GLX[name] : null;
      if (!om) continue;
      try {
        GLX[name] = function () {
          const r = om.apply(this, arguments);
          try { if (r && r.geo) r.geo.__censusFrom = stackOf(); } catch (_) { /* naming is best-effort */ }
          return r;
        };
      } catch (_) { /* a frozen facade: no creation stacks */ }
    }
    const bnd = T.renderer._bindings;
    if (bnd && typeof bnd.getForRender === "function") {
      const og = bnd.getForRender;
      bnd.getForRender = function (ro) {
        const prev = P.ro;
        let gid = -1;
        try { const g0 = (ro && ro.geometry) || (ro && ro.object && ro.object.geometry); if (g0) gid = g0.id; } catch (_) { /* best-effort */ }
        if (P.gpuLogOn) {
          try {
            const ob = (ro && ro.object) || {}, m = (ro && ro.material) || {}, g = (ro && ro.geometry) || ob.geometry || {}, c = (ro && ro.context) || {};
            let par = ob.parent; const chain = []; for (let i = 0; par && i < 4; i++) { chain.push(par.name || par.type); par = par.parent; }
            const rt = c.renderTarget ? (c.renderTarget.texture && c.renderTarget.texture.name || c.renderTarget.name || "rt") + ":" + c.width + "x" + c.height : "canvas";
            const ud = ob.userData || {};
            P.ro = (ob.type || "") + ":" + (ob.name || "") + " mat " + (m.type || "") + ":" + (m.name || "") + " geo " + (g.type || "") + ":" + (g.name || "") + "#" + (g.id | 0) +
              " in " + (chain.join("<") || "-") + " rt " + rt + (ob.__tlxIdent ? " pool" : "") + (ud.tlxLgRoad ? " road" : "") + geoDesc(g);
          } catch (_) { P.ro = "(unnamed)"; }
        }
        try { return og.apply(this, arguments); } finally {
          P.ro = prev;
          if (gid >= 0 && !P.geoSeen.has(gid)) {
            // LATE FIRST BINDS (#6665): a geometry bound for the first time after the green flag is one primeRace and the
            // grid frames never drew. Recorded on green runs too: the spread leg goes red only when such a mesh's first
            // draw happens to land in its window.
            if (P.phase && P.late.length < 300) {
              try { const ob = (ro && ro.object) || {}, g = (ro && ro.geometry) || ob.geometry || {}, c = (ro && ro.context) || {};
                P.late.push({ at: P.frames, phase: P.phase, geo: gid, d: (ob.type || "") + ":" + (ob.name || "") + (ob.__tlxIdent ? " pool" : "") + (c.renderTarget ? " rt" : " canvas") + geoDesc(g) });
              } catch (_) { /* naming is best-effort */ }
            }
            P.geoSeen.add(gid);
          }
        }
      };
    }
    const dev = be.device;
    if (dev && typeof dev.createBindGroup === "function" && typeof dev.createBuffer === "function") {
      P.gpuDevice = true;
      const wrap = (name, key) => {
        const orig = dev[name];
        dev[name] = function (desc) {
          P[key]++;
          try { if (P.gpuLogOn && P.gpuLog.length < 200) P.gpuLog.push({ at: P.frames, kind: name, label: String((desc && desc.label) || "(none)").slice(0, 80), size: desc && desc.size, usage: desc && desc.usage, ro: P.ro ? String(P.ro).slice(0, 900) : undefined,
            from: (new Error().stack || "").split("\n").slice(2, 9).map((l) => l.trim().replace(/^at\s+/, "").replace(/\?v=[a-z0-9]+/g, "").replace(/https?:\/\/[^\s)]*\//g, "")).join(" < ").slice(0, 600) }); } catch (_) { /* naming is best-effort */ }
          return orig.apply(this, arguments);
        };
      };
      wrap("createBindGroup", "bindGroups");
      wrap("createBuffer", "buffers");
    }
  }

  // First-race receipt. A different log from __bpp: material key, winding, lights-out.
  function frc() {
    const T = typeof GLX !== "undefined" ? GLX.__tlx : null, be = T && T.renderer && T.renderer.backend;
    if (!be || typeof be.createRenderPipeline !== "function") return "no three backend";
    const P = { pipes: [], lightsAt: null, backend: be, wrapper: null };
    const o = be.createRenderPipeline;
    P.wrapper = be.createRenderPipeline = function (ro, promises) {
      const a = performance.now();
      try { return o.apply(this, arguments); } finally {
        try {
          let st = null; try { st = window.__apex.info().state; } catch (_) { /* booting */ }
          if (st === "race" && P.lightsAt == null) P.lightsAt = a;
          const m = ro.material || {}, ob = ro.object || {}, g = ro.geometry || {}, c = ro.context || {};
          let key = null; try { key = T.matKeyOf ? T.matKeyOf(m) : null; } catch (_) { /* older TLX */ }
          const det = ob.matrixWorld && ob.matrixWorld.determinant ? ob.matrixWorld.determinant() : 1;
          const rt = c.renderTarget ? (c.renderTarget.texture && c.renderTarget.texture.name || c.renderTarget.name || "rt") + ":" + c.width + "x" + c.height : "canvas";
          if (P.pipes.length < 600) P.pipes.push({ at: Math.round(a), ms: +(performance.now() - a).toFixed(1), async: !!promises, state: st, key,
            mat: (m.type || "") + ":" + (m.name || ""), transparent: !!m.transparent, side: m.side,
            obj: (ob.type || "") + ":" + (ob.name || "") + (ob.isInstancedMesh ? ":inst" : ""), sx: det < 0 ? -1 : 1,
            attrs: Object.keys(g.attributes || {}).sort().join(","), indexed: !!g.index, rt });
        } catch (_) { /* naming is best-effort; the build itself already returned */ }
      }
    };
    window.__frc = P;
    // Lights-out by the clock too: a race whose first frame builds nothing still marks it.
    (function poll() { try { if (P.lightsAt == null && window.__apex.info().state === "race") P.lightsAt = performance.now(); } catch (_) { /* booting */ }
      if (P.lightsAt == null) requestAnimationFrame(poll); })();
    return "ok " + (be.isWebGPUBackend ? "webgpu" : be.isWebGLBackend ? "webgl2" : "unknown");
  }
}
