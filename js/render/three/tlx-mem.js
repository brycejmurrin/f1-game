/* Apex 26 — TLXShaders.memCensus: the texture / render-target / buffer byte census for the TLX backend, the
 * three-path answer to GLX.texCensus() (glx.js). Reads JS objects only: no GPU call, no pixel change.
 *
 * Why not three's own figure: r187's Info costs a mipmapped texture at w*h*4/3, ignores MSAA, and records a
 * render target once at first use, so a target the governor or a rotation resized stays at its first size.
 * This walks three's live registry of textures and render targets (renderer._textures._tracked, WeakRefs; stock r187, read
 * defensively) and does the arithmetic on each texture's CURRENT size, type, format, layers, mips, samples.
 *
 * What it cannot see is in `excludes`: read a total as "what the page asked WebGPU for", never as what the
 * GPU process holds. The swapchain is an estimate and is reported beside the total, not inside it. */
"use strict";

(function () {
  const EXCLUDES = ["driver padding and tiling", "browser GPU-process and compositor copies", "pipelines, shader modules, bind groups",
    "staging and readback buffers in flight", "resources dropped but not yet destroyed", "non-TLX backends"];

  /** Bytes of one texel. three type x format as the WebGPU backend stores it (RGB is stored as RGBA). */
  function texelBytes(T, tex) {
    const type = tex.type, fmt = tex.format;
    if (tex.isDepthTexture) return fmt === T.DepthFormat && type === T.UnsignedShortType ? 2 : 4;   // stencil storage is estimated
    if (type === T.UnsignedInt101111Type || type === T.UnsignedInt5999Type || type === T.UnsignedInt248Type) return 4;
    const ch = fmt === T.RedFormat || fmt === T.RedIntegerFormat ? 1 : (fmt === T.RGFormat || fmt === T.RGIntegerFormat ? 2 : 4);
    const per = type === T.FloatType || type === T.UnsignedIntType || type === T.IntType ? 4
      : (type === T.HalfFloatType || type === T.UnsignedShortType || type === T.ShortType ? 2 : 1);
    return ch * per;
  }

  /** A volume shrinks on all three axes. Arrays and cubemaps retain their layers at every mip. */
  function chainBytes(w, h, layers, bpt, mips, volume) {
    let total = 0;
    for (let i = 0; i < mips; i++) {
      total += w * h * layers * bpt;
      w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
      if (volume) layers = Math.max(1, layers >> 1);
    }
    return total;
  }

  /** One texture's row, or null when it has no size yet (never uploaded). */
  function row(T, tex, owner, backend) {
    const rt = owner || tex.renderTarget || null;
    let img = tex.image;
    if (Array.isArray(img)) img = img[0];
    if (img && img.image) img = img.image;
    // TLX drops canvas sources to a 1×1 stand-in after upload and closes
    // owned bitmaps on retirement. Neither action shrinks the pooled GPU texture.
    const w = tex.__tlxPoolW || ((img && img.width) | 0) || ((rt && rt.width) | 0);
    const h = tex.__tlxPoolH || ((img && img.height) | 0) || ((rt && rt.height) | 0);
    if (w <= 0 || h <= 0) return null;
    const volume = !!(tex.is3DTexture || tex.isData3DTexture);
    const layers = tex.isCubeTexture ? 6 : Math.max(1, (tex.isArrayTexture || tex.isDataArrayTexture || volume || (rt && rt.depth > 1)) ? ((img && img.depth) | 0 || (rt && rt.depth) | 0) : 1);
    const own = tex.mipmaps?.length || 0;
    // r187's non-target CubeTexture.mipmaps starts after its six base faces.
    let mips = own ? own + (tex.isCubeTexture && !rt ? 1 : 0) : (tex.generateMipmaps ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1);
    const bpt = texelBytes(T, tex);
    let samples = rt && rt.samples > 1 ? rt.samples : 1;
    let primarySamples = 1, extraSampleLayers = samples > 1 ? layers * samples : 0;
    if ((rt || tex.isDepthTexture) && TLXUtil.isWebGPUBackend(backend) && backend.has(tex)) {
      const data = backend.get(tex);
      // envFace toggles generateMipmaps around a face render. The allocation keeps its mip levels.
      if (data.texture?.mipLevelCount) mips = data.texture.mipLevelCount;
      if (data.texture?.sampleCount) {
        // GPUTexture metadata: ordinary depth is multisampled directly. Colour has a resolve texture,
        // and layered targets can have one extra multisampled attachment per layer.
        primarySamples = samples = data.texture.sampleCount;
        extraSampleLayers = 0;
        for (const extra of data.msaaTextures || (data.msaaTexture ? [data.msaaTexture] : [])) {
          samples = Math.max(samples, extra.sampleCount);
          extraSampleLayers += extra.sampleCount * extra.depthOrArrayLayers;
        }
      }
    }
    // WebGLFallback's separate MSAA depth renderbuffer uses DEPTH_COMPONENT24 or DEPTH32F even
    // when its resolved depth texture is DEPTH_COMPONENT16. WebGPU uses the texture format for both.
    const extraBpt = backend?.isWebGLBackend && tex.isDepthTexture ? 4 : bpt;
    const bytes = chainBytes(w, h, layers, bpt, mips, volume) * primarySamples + w * h * extraBpt * extraSampleLayers;
    const kind = tex.isDepthTexture ? "rtDepth" : (rt || tex.isRenderTargetTexture ? "renderTarget"
      : (tex.isCubeTexture ? "cube" : volume ? "volume" : (layers > 1 ? "materialArray" : (tex.isDataTexture ? "data" : "content2D"))));
    return { kind, scope: coerce(tex.__tlxScope), name: tex.name || (rt && rt.texture && rt.texture.name) || "", w, h, layers, mips, samples, bpt, bytes };
  }

  /** Lifetime scope ledger (#6958): textures and geometries are stamped with the ambient scope when created
   * (tlx.js creation sites), so a leak reads as ONE scope that does not return after a race cycle. Pure: no GPU. */
  const VALID = ["boot", "home", "circuit", "race", "garage", "car"];
  let cur = "boot";
  const stack = [];
  const coerce = (n) => (VALID.indexOf(n) >= 0 ? n : "boot");
  // A generation per scope: each set() (and each push into a new scope) opens a fresh one, so a ledger entry
  // from an earlier generation of the same name (the previous track's "circuit") reads as stale (#7875).
  const gen = {};
  // set() is an ABSOLUTE scope change: it clears the push stack, so a later pop(name) of a scope pushed before it is
  // a no-op that leaves no stale entry behind (#11884 B1; push("race"); set("home"); pop("race") used to drift).
  const memScope = {
    VALID,
    set(n) { stack.length = 0; cur = coerce(n); gen[cur] = (gen[cur] | 0) + 1; return cur; },
    push(n) { n = coerce(n); if (n === cur) return cur; stack.push(cur); cur = n; gen[cur] = (gen[cur] | 0) + 1; return cur; },
    pop(n) { if (n !== undefined && coerce(n) !== cur) return cur; cur = stack.length ? stack.pop() : "boot"; return cur; },
    current() { return cur; },
    depth() { return stack.length; },
    generation(n) { return gen[coerce(n === undefined ? cur : n)] | 0; },
  };

  /** The resource-scope registry (#7335 P2, #7875): ONE owner record for the GPU objects TLX creates.
   * own(kind, obj, scope?) records obj under a scope (default: the ambient one) and that scope's generation;
   * drop(obj) forgets it (tlx.js calls it from three's `dispose` event, the point every release helper ends in);
   * release(scope, opts) drains a scope through the kind's bound releaser (bind; none bound = forget): `staleOnly`
   * takes only earlier generations, `forget` drops without disposing (a torn-down renderer already freed them).
   * Objects are held WEAKLY: a census that retains what it measures is a leak, not an instrument. */
  const entries = new Map();   // scope -> Set of { ref, scope, gen, kind }
  const meta = new WeakMap();
  /** @type {Record<string, (o: any) => void> | null} */
  let releasers = null;
  const memLedger = {
    own(kind, obj, scope) {
      if (Object(obj) !== obj || meta.has(obj)) return obj;
      const sc = coerce(scope === undefined ? cur : scope);
      const e = { ref: new WeakRef(obj), scope: sc, gen: gen[sc] | 0, kind: String(kind || "object") };
      meta.set(obj, e);
      let set = entries.get(sc);
      if (!set) entries.set(sc, (set = new Set()));
      set.add(e);
      return obj;
    },
    drop(obj) {
      const e = obj ? meta.get(obj) : null;
      if (!e) return false;
      meta.delete(obj);
      const set = entries.get(e.scope);
      if (set) set.delete(e);
      return true;
    },
    has(obj) { return !!obj && meta.has(obj); },
    /** Per scope: live (owned, not dropped), stale (from an earlier generation), byKind; collected entries pruned. */
    census() {
      const out = {};
      entries.forEach((set, sc) => {
        const row = { live: 0, stale: 0, byKind: {} }, now = gen[sc] | 0;
        set.forEach((e) => {
          if (!e.ref.deref()) { set.delete(e); return; }
          row.live++;
          if (e.gen < now) row.stale++;
          row.byKind[e.kind] = (row.byKind[e.kind] || 0) + 1;
        });
        if (row.live) out[sc] = row;
      });
      return out;
    },
    release(scope, opts) {
      const staleOnly = !!(opts && opts.staleOnly), forget = !!(opts && opts.forget);
      const res = { released: 0, byKind: {} };
      const scopes = scope == null ? Array.from(entries.keys()) : [coerce(scope)];
      for (const sc of scopes) {
        const set = entries.get(sc);
        if (!set) continue;
        const now = gen[sc] | 0;
        for (const e of Array.from(set)) {
          if (staleOnly && e.gen >= now) continue;
          const obj = e.ref.deref();
          set.delete(e);
          if (!obj) continue;
          meta.delete(obj);
          res.released++; res.byKind[e.kind] = (res.byKind[e.kind] || 0) + 1;
          const fn = !forget && releasers && releasers[e.kind];   // no bound releaser: forget only (the funnel is the backend's)
          if (fn) { try { fn(obj); } catch (_) { /* best-effort, keep draining */ } }
        }
      }
      return res;
    },
    /** three's `dispose` listener: module-level, so a geometry that outlives its backend pins no create() scope. */
    onDispose(ev) { const o = ev && ev.target; if (!o) return; memLedger.drop(o); o.removeEventListener("dispose", memLedger.onDispose); },
    /** One live backend binds its per-kind releasers; the returned unbind is a no-op once another bound. */
    bind(map) { releasers = map || null; return () => { if (releasers === map) releasers = null; }; },
  };

  /** Per-scope geometry bytes from the facade's WeakRef registry; one ArrayBuffer counts once (first scope seen). */
  function geoByScope(geoReg, byScope) {
    const seenBuf = new Set(), arrs = (g) => {
      const l = [];
      for (const k in g.attributes || {}) { const a = g.attributes[k], v = a && (a.array || (a.data && a.data.array)); if (v) l.push(v); }
      if (g.index && g.index.array) l.push(g.index.array);
      return l;
    };
    for (let i = 0; i < geoReg.length; i++) {
      const g = geoReg[i] && (typeof geoReg[i].deref === "function" ? geoReg[i].deref() : geoReg[i]);
      if (!g) continue;
      const sc = coerce(g.__tlxScope), e = byScope[sc] || (byScope[sc] = { bytes: 0, count: 0 });
      e.geoCount = (e.geoCount || 0) + 1;
      for (const v of arrs(g)) {
        const b = v.buffer || v;
        if (seenBuf.has(b)) continue;
        seenBuf.add(b);
        e.geoBytes = (e.geoBytes || 0) + (b.byteLength || v.byteLength || 0);
      }
    }
  }

  /** The census of a live TLX backend. `t` is GLX.__tlx (tlx.js): { renderer, THREE, ctxLost? }.
   * `extra.geoReg` (optional) is tlx.js's WeakRef geometry registry, for per-scope geometry bytes. */
  function memCensus(t, top, extra) {
    const out = { supported: true, backend: "tlx", bytes: 0, count: 0, mb: 0, byKind: {}, biggest: null, targets: [], byScope: {},
      buffers: { attrBytes: 0, indexBytes: 0, uniformBytes: 0, source: "three" }, swapchainEst: null, three: null,
      estimated: ["swapchainEst (one drawing buffer; the browser keeps more)", "rtDepth (16-bit or estimated 32-bit depth, extra stencil storage not counted)", "buffers (three's own byte counts)", "WebGL multisample renderbuffers (requested sample count)"],
      excludes: EXCLUDES };
    const r = t && t.renderer, T = t && t.THREE;
    try { if (t && typeof t.ctxLost === "function" && t.ctxLost()) return Object.assign(out, { contextLost: true }); } catch (_) { /* a probe, never a throw */ }
    const tracked = r && r._textures && r._textures._tracked;
    if (!T || !tracked || typeof tracked.forEach !== "function") {
      return Object.assign(out, { supported: false, bytes: null, count: null, mb: null, error: "three's texture registry is not readable on this build" });
    }
    const seen = new Set(), rows = [];
    const add = (tex, owner) => {
      if (!tex || seen.has(tex)) return;
      seen.add(tex);
      let x = null;
      try { x = row(T, tex, owner, r.backend); } catch (_) { x = null; }
      if (x) rows.push(x);
    };
    // The registry holds render targets and plain textures alike. A target's colour textures and its depth
    // texture (its own, or the one three made for it) are counted under the target, so its samples apply.
    tracked.forEach((ref) => {
      const o = ref && typeof ref.deref === "function" ? ref.deref() : ref;
      if (!o) return;
      if (!o.isRenderTarget) { add(o, null); return; }
      for (const tex of o.textures || []) add(tex, o);
      let depth = o.depthTexture || null;
      try { if (!depth && (o.depthBuffer || o.stencilBuffer)) depth = (r._textures.get(o) || {}).depthTexture || null; } catch (_) { depth = null; }
      add(depth, o);
    });
    for (const x of rows) {
      out.bytes += x.bytes; out.count++;
      out.byKind[x.kind] = (out.byKind[x.kind] || 0) + x.bytes;
      if (!out.biggest || x.bytes > out.biggest.bytes) out.biggest = x;
      const sc = x.scope, e = out.byScope[sc] || (out.byScope[sc] = { bytes: 0, count: 0 });
      e.bytes += x.bytes; e.count++;
    }
    if (extra && extra.geoReg) { try { geoByScope(extra.geoReg, out.byScope); } catch (_) { /* a probe, never a throw */ } }
    try { out.ledger = memLedger.census(); } catch (_) { /* a probe, never a throw */ }
    rows.sort((a, b) => b.bytes - a.bytes);
    out.targets = rows.filter((x) => x.kind === "renderTarget" || x.kind === "rtDepth").slice(0, top > 0 ? top : 16);
    const m = r.info && r.info.memory;
    if (m) {
      out.buffers.attrBytes = m.attributesSize ?? 0; out.buffers.indexBytes = m.indexAttributesSize ?? 0; out.buffers.uniformBytes = m.uniformBuffersSize ?? 0;
      out.three = { texturesSize: m.texturesSize ?? 0, textures: m.textures ?? 0, renderTargets: m.renderTargets ?? 0, total: m.total ?? 0 };
    }
    const bufBytes = out.buffers.attrBytes + out.buffers.indexBytes + out.buffers.uniformBytes;
    out.byKind.buffers = bufBytes; out.bytes += bufBytes;
    out.mb = Math.round(out.bytes / 104857.6) / 10;
    try {
      const c = r.domElement;
      if (c && c.width > 0 && c.height > 0) out.swapchainEst = { w: c.width | 0, h: c.height | 0, bytes: c.width * c.height * 4 };
    } catch (_) { /* no canvas (node harness) */ }
    return out;
  }

  window.TLXShaders = Object.assign(window.TLXShaders || {}, { memCensus, memScope, memLedger });
})();
