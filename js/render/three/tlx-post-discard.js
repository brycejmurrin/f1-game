/* Apex 26 — TLXShaders.postDiscard: the scene target's store DISCARDS, carved verbatim out of tlx-post.js (#7926 m4):
 * the depth (A-P1), the ssrTag (A-P2) and the velocity store (WebGPU patch-17 hint, A-P2W). WebGL2 invalidates the
 * scene FBO after its pass (depthEnd); WebGPU puts vendored patch 17's storeOp hint on the target before the pass
 * (depthBegin -> discardHint) and takes it off after. The KEEP rules stay in tlx-post.js (needsDepth, needsTag,
 * dropVelocity read the post chain's live state) and arrive through env, so a frame whose post reads an attachment
 * always has it. No three.js at eval: tlx-post.js postChain calls create() when it builds a chain, so this file loads
 * before it (DEFERRED.three).
 * create(env): env = { renderer, isWebGPU (tlx.js's one isWebGPU()), sceneRT: () => the scene RenderTarget, tagDiscard (ctx.tagDiscard), tagOn,
 * needsDepth(opts, F), needsTag(opts, F), dropVelocity(F) }. */
"use strict";

(function () {
  function create(env) {
    const renderer = env.renderer;
    // A-P1 (perf hunt 4): SCENE DEPTH, DISCARDED WHEN NO PASS READS IT. The
    // scene target's depth is stored for SSAO (+ contact, + the composite's AO
    // upsample), the godray march, SSR (road and car paint) and the lens
    // flare's sun-occlusion tap — and for nothing else. At autoTier 4, at night
    // or on a dry phone frame every one of those is off, yet a tile GPU still
    // writes a full-res depth surface back to memory (~4 B/px, ~12 % of the
    // phone post chain's traffic). GLX's rule exactly (glx/post.js needDepth,
    // which invalidates the same way), evaluated per frame from the SAME
    // opts/F the chain is about to read, so a frame whose post reads depth
    // always has it: identical pixels by construction (the next scene pass
    // clears depth). On WebGL2: invalidateFramebuffer(DEPTH) on the scene FBO
    // while its pass is still open (ANGLE-Metal: store action DontCare), and on
    // an MSAA target the depth resolve blit is skipped instead
    // (resolveDepthBuffer). Pristine r186 has no lever on WebGPU (WebGPUBackend
    // discardDepth is MSAA-only); vendored patch 17 adds the per-pass hint that
    // depthBegin sets on a single-sample target (A-P2W, discardHint).
    // apex26.tlxDepthDiscard="0" always keeps it.
    let _depthDiscard = true;
    try { _depthDiscard = localStorage.getItem("apex26.tlxDepthDiscard") !== "0"; } catch (_) { /* no storage: on */ }
    let _depthKeep = true, _depthDiscards = 0, _invDepth = null;
    // A-P2 (phoneperf 2026-10-24): THE SSR TAG, DISCARDED THE SAME WAY. Attachment 1
    // (ssrTag) stays on every chain so a wet spell never reallocates the scene target
    // (_wantTag), yet its only readers are the composite's SSR gate (ssrOk &&
    // reflect|carReflect > 0.001, tsl-post.js) and the heat-haze plume (hazeStr >
    // 0.002) — both uniform-gated If blocks, so on a dry phone frame at tier >= 2
    // (carReflect 0, reflect 0, haze null on mobileTier) the tag is written and
    // stored by every scene fragment and fetched by nothing. Same rule shape as
    // needsDepth, from the SAME opts/F present() is about to upload, so a frame
    // whose composite reads the tag always has it. Single-sample targets only (an
    // MSAA tag has already been resolved by the time depthEnd runs). WebGPU: the
    // storeOp hint of vendored patch 17 (A-P2W, discardHint). apex26.tlxTagDiscard="0" always keeps it.
    const _tagDiscard = env.tagDiscard !== false;   // create()'s one read (TLXUtil.tagDiscardOn), shared with the shadow system
    let _tagKeep = true, _tagDiscards = 0, _invTag = null, _invBoth = null;
    let _velocityDiscards = 0;
    const isGpu = env.isWebGPU;   // tlx.js's one isWebGPU() (#7926 m2)
    let _gpuArmed = false;   // A-P2W: depthBegin put patch 17's hint on sceneRT
    // Is fb one of three's per-target FBOs? A keyed walk: `Object.values(…).indexOf` built an array on every
    // discard, twice a frame (hunt #5777 R17c).
    function ownsFb(fbs, fb) {
      if (!fbs || !fb) return false;
      for (const k in fbs) if (fbs[k] === fb) return true;
      return false;
    }
    // WebGL2 only: invalidate `list` on rt's FBO, and only while three still has THAT FBO bound
    // (the pass it just rendered) — never a guess. Returns true when it did.
    function discardAttachments(rt, list) {
      const be = renderer.backend, gl = be && be.gl, st = be && be.state;
      if (!rt || !list || !list.length || !gl || typeof gl.invalidateFramebuffer !== "function" || !st || !st.currentBoundFramebuffers) return false;
      const d = be.get(rt), fb = st.currentBoundFramebuffers[gl.DRAW_FRAMEBUFFER];
      if (!d || !ownsFb(d.framebuffers, fb)) return false;
      gl.invalidateFramebuffer(gl.DRAW_FRAMEBUFFER, list);
      return true;
    }
    // Before the scene pass (tlx-post.js depthBegin, after its desktop-tier latch): decide, and tell an MSAA target
    // whether to resolve depth. The keep rules are tlx-post.js's (env.needsDepth / needsTag / dropVelocity).
    function depthBegin(opts, F) {
      const sceneRT = env.sceneRT();
      _depthKeep = !_depthDiscard || env.needsDepth(opts, F);
      sceneRT.resolveDepthBuffer = _depthKeep;
      _tagKeep = !_tagDiscard || !env.tagOn || (sceneRT.samples | 0) > 0 || env.needsTag(opts, F);   // A-P2
      // A-P2W: WebGPU fixes a storeOp when the pass BEGINS, so the same decision rides on the
      // target as patch 17's hint before the scene render; depthEnd takes it off. Single-sample only.
      // The MRT still draws velocity (and updates motion history). Skip only
      // its store when no live post pass can sample it on this frame.
      const dropVelocity = env.dropVelocity(F);
      _gpuArmed = discardHint(sceneRT, (_tagKeep ? 0 : 2) | (dropVelocity ? 4 : 0), !_depthKeep && (sceneRT.samples | 0) === 0);
      return _depthKeep;
    }
    // WebGPU leg (vendored three patch 17): store nothing of the attachments in `colorMask` (bit i =
    // colour attachment i) and, with `depth`, of the depth, in the NEXT pass into rt. Only around the
    // LAST render of a frame into rt — the next pass's loadOp still reads what was stored. Returns
    // true when a hint went on; discardHintOff(rt) after the render, also on a throw.
    function discardHint(rt, colorMask, depth) {
      if (!rt || !isGpu()) return false;
      const c = _tagDiscard ? colorMask | 0 : 0, d = _depthDiscard && !!depth;
      rt.apexDiscardColor = c;
      rt.apexDiscardDepth = d;
      return c !== 0 || d;
    }
    function discardHintOff(rt) {
      const t = rt || env.sceneRT();
      if (t.apexDiscardColor) t.apexDiscardColor = 0;
      if (t.apexDiscardDepth) t.apexDiscardDepth = false;
      if (!rt) _gpuArmed = false;
    }
    // After the scene pass, before present(): drop the depth (and the tag) this frame does not read
    // (WebGL2: invalidate; WebGPU: depthBegin's hint already did it, count it and take it off).
    function depthEnd() {
      const sceneRT = env.sceneRT();
      if (_gpuArmed) {
        if (sceneRT.apexDiscardColor & 4) _velocityDiscards++;
        discardHintOff();
        if (!_tagKeep) _tagDiscards++;
        if (!_depthKeep && (sceneRT.samples | 0) === 0) _depthDiscards++;
        return true;
      }
      if (_depthKeep && _tagKeep) return false;
      const be = renderer.backend, gl = be && be.gl, st = be && be.state;
      if (!gl || typeof gl.invalidateFramebuffer !== "function" || !st || !st.currentBoundFramebuffers) return false;
      const d = be.get(sceneRT), msaa = (sceneRT.samples | 0) > 0;
      // Only the FBO three just rendered the scene into (and, under MSAA, resolved out of) — never a guess.
      const target = msaa ? gl.READ_FRAMEBUFFER : gl.DRAW_FRAMEBUFFER;
      const fb = st.currentBoundFramebuffers[target];
      const ours = msaa ? (fb && fb === d.msaaFrameBuffer) : ownsFb(d.framebuffers, fb);
      if (!ours) return false;
      if (!_invDepth) { _invDepth = [gl.DEPTH_ATTACHMENT]; _invTag = [gl.COLOR_ATTACHMENT1]; _invBoth = [gl.DEPTH_ATTACHMENT, gl.COLOR_ATTACHMENT1]; }
      gl.invalidateFramebuffer(target, _depthKeep ? _invTag : _tagKeep ? _invDepth : _invBoth);
      if (!_tagKeep) _tagDiscards++;
      if (!_depthKeep) _depthDiscards++;
      return true;
    }
    return {
      depthBegin, depthEnd, discardAttachments, discardHint, discardHintOff,
      depthState: () => ({ discard: _depthDiscard, kept: _depthKeep, discards: _depthDiscards }),   // A-P1: the last frame's call
      tagState: () => ({ discard: _tagDiscard, kept: _tagKeep, discards: _tagDiscards }),   // A-P2
      velocityDiscards: () => _velocityDiscards,
    };
  }

  window.TLXShaders = Object.assign(window.TLXShaders || {}, { postDiscard: Object.freeze({ create }) });
})();
