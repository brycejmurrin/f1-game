/*
 * Apex 26 — GLX baked material arrays (split out of js/render/glx/glx.js).
 * setMaterialMaps adopts the pack; bindMaterialMaps binds it on units 10 and 11.
 * Must load before js/render/glx/glx.js (glx.js calls GLXMaterials at init).
 */
"use strict";

const GLXMaterials = (function () {
  let gl = null;
  let freeTexture = function (t) { void t; };
  let uf1 = function (loc, cache, key, v) { void loc; void cache; void key; void v; };
  let ufI = function (loc, cache, key, v) { void loc; void cache; void key; void v; };
  let litU = null;
  let _litUf = null;
  // Baked PBR material arrays (js/render/shared/assets.js). Layer index == MAT id, so
  // the shader indexes them with the per-vertex material id it already carries.
  // Null until a pack is loaded — a pack ships in assets/pack and loads at boot
  // (matTexMix def 1.0), but load is async and can fail, so every path below
  // has to survive them staying null and degrade to the procedural look.
  let matAlbedoTex = null, matNormalTex = null, matDummyArrTex = null, _matGen = 0, _matBoundGen = -1;   // _matGen: pack generation; _matBoundGen: what bindMaterialMaps last bound
  const MAT_TEX_LAYERS = 17;                                 // MAT.FLAT(0) … MAT.ASPHALT(16)
  const matTexScales = new Float32Array(MAT_TEX_LAYERS);     // world metres per tile; 0 = absent

  // gl, freeTexture, the uniform cache and litU are owned by glx.js and assigned
  // once the lit program is linked. The map state above stays here.
  function attach(deps) {
    gl = deps.gl;
    freeTexture = deps.freeTexture;
    uf1 = deps.uf1;
    ufI = deps.ufI;
    litU = deps.litU;
    _litUf = deps._litUf;
  }
  function noteRelink() { _matBoundGen = -1; }   // a relink drops uMatTexScale too
  function packLive() { return !!matAlbedoTex; }

  // Adopt (or clear) material maps; release outgoing texture identities once.
  function setMaterialMaps(maps) {
    _matGen++;   // bindMaterialMaps rebinds + re-uploads the scales on the next begin()
    // Ownership follows texture identity, not the slot. A scale-only update
    // or an albedo/normal alias must not delete a texture we are keeping.
    const albedo = maps && maps.albedo || null, normal = maps && maps.normal || null;
    for (const old of new Set([matAlbedoTex, matNormalTex]))
      if (old && old !== albedo && old !== normal) freeTexture(old);
    matAlbedoTex = albedo; matNormalTex = normal;
    matTexScales.fill(0);
    if (!maps) return;
    const sc = maps.scales;
    if (sc) for (let i = 0; i < MAT_TEX_LAYERS; i++) matTexScales[i] = Assets.matScale(sc[i]);
    // No albedo array means no baked material at all: zero every scale so the
    // shader's per-layer `scale <= 0` test short-circuits before it samples.
    if (!matAlbedoTex) matTexScales.fill(0);
  }

  // 1×1×1 dummy array — a COMPLETE sampler2DArray target for both material
  // units whenever no pack is loaded. Same reasoning as ensureEnvDummy(): a
  // sampler pointing at an incomplete texture unit is undefined behaviour and
  // renders black on strict drivers (SwiftShader) even when the shader branch
  // that would sample it is never taken.
  function ensureMatDummy() {
    if (matDummyArrTex) return;
    matDummyArrTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, matDummyArrTex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 1, 1, 1);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE,
                     new Uint8Array([128, 128, 128, 255]));
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
  }

  // Material-map binding, once per PACK. Units 10/11 are free — the lit pass holds 0
  // (shadow), 5 (decal), 6, 7 (PCSS blocker), 8 (car shadow), 9 (lamp shadow) — and nothing else binds them.
  function bindMaterialMaps(mix) {
    ensureMatDummy();
    if (_matBoundGen !== _matGen) {   // the binds and the 17 scales are pack-swap state; begin() runs ~8x a game frame
      _matBoundGen = _matGen; gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D_ARRAY, matAlbedoTex || matDummyArrTex);
      // No baked normal array → sample the NEUTRAL 128-grey dummy, not the albedo
      // array. A pack with albedo but no normal is documented-valid ("albedo alone
      // still helps"); falling back to matAlbedoTex here fed coloured albedo RGB to
      // applyMaterialTexNormal as a tangent-space normal, warping shading on every
      // grass/rock/wall layer instead of degrading cleanly.
      gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D_ARRAY, matNormalTex || matDummyArrTex);
      if (litU["uMatTexScale[0]"]) gl.uniform1fv(litU["uMatTexScale[0]"], matTexScales);
    }
    gl.activeTexture(gl.TEXTURE0);      // leave unit 0 active + bound to the shadow map
    ufI(litU.uMatAlbedoTex, _litUf, "u.matAlbedo", 10); ufI(litU.uMatNormalTex, _litUf, "u.matNormal", 11);
    uf1(litU.uMatTexMix, _litUf, "matTexMix", matAlbedoTex ? mix : 0);
  }

  function materialMapState() {
    return {
      albedo: !!matAlbedoTex, normal: !!matNormalTex,
      layers: Array.from(matTexScales).reduce((n, s) => n + (s > 0 ? 1 : 0), 0),
      scales: Array.from(matTexScales),
    };
  }

  return { attach, noteRelink, packLive, setMaterialMaps, bindMaterialMaps, materialMapState };
})();
Object.freeze(GLXMaterials);
