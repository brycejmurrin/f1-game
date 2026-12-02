// @ts-check
// #7813 REPRO: WebGL2 shader-link diagnostics for TLX specs on CI llvmpipe. Diagnostics only: nothing here is
// asserted. The lines go to console.warn with a "[7813]" tag, so a failed test's page-console attachment
// (tests/helpers/fixtures.js) prints them:
//   link-call     a big program's link (source sizes, fs/vs order as attached)
//   link-done     the first LINK_STATUS read of a big program: ms since its link call (three polls
//                 COMPLETION_STATUS each frame under KHR_parallel_shader_compile, so this is ~the compile time)
//   LINK_STATUS   any read that is not true: the program and shader info logs and isContextLost()
//   contextlost   when the context went, relative to the lines above
// A lost context reads LINK_STATUS null, which three's own Shader Error log skips.
/** @param {import("@playwright/test").Page} page */
export async function armLinkDiag(page) {
  await page.addInitScript(() => {
    const P = WebGL2RenderingContext.prototype, t0 = performance.now(), ms = () => Math.round(performance.now() - t0);
    const say = (...a) => { try { console.warn("[7813]", ...a); } catch (_) {} };
    const BIG = 20000, started = new WeakMap();
    const shaders = (gl, prog) => (gl.getAttachedShaders(prog) || []).map((s) => ({
      type: gl.getShaderParameter(s, gl.SHADER_TYPE) === gl.FRAGMENT_SHADER ? "fs" : "vs",
      len: (gl.getShaderSource(s) || "").length, ok: gl.getShaderParameter(s, gl.COMPILE_STATUS),
      log: (gl.getShaderInfoLog(s) || "").slice(0, 600),
    }));
    const link = P.linkProgram;
    P.linkProgram = function (prog) {
      const a = performance.now();
      link.call(this, prog);
      try {
        // source sizes only: a status read here would force the parallel compile to finish synchronously
        const lens = (this.getAttachedShaders(prog) || []).map((s) => (this.getShaderSource(s) || "").length);
        const d = Math.round(performance.now() - a);
        if (lens.some((n) => n > BIG) || d > 200) {
          started.set(prog, a);
          say(`link-call t=${ms()} ${d}ms src`, JSON.stringify(lens));
        }
      } catch (_) {}
    };
    const gpp = P.getProgramParameter;
    P.getProgramParameter = function (prog, pname) {
      const r = gpp.call(this, prog, pname);
      if (pname === this.LINK_STATUS) {
        const a = started.get(prog);
        if (a != null) { started.delete(prog); say(`link-done t=${ms()} after ${Math.round(performance.now() - a)}ms status=${r}`); }
        if (r !== true) {
          try {
            say(`LINK_STATUS=${r} t=${ms()} lost=${this.isContextLost()}`,
              "program-log:", (this.getProgramInfoLog(prog) || "").slice(0, 1200),
              "shaders:", JSON.stringify(shaders(this, prog)));
          } catch (e) { say("LINK_STATUS probe threw", String(e)); }
        }
      }
      return r;
    };
    addEventListener("webglcontextlost", (e) => say(`contextlost t=${ms()} on`, e.target && /** @type {any} */ (e.target).id), true);
  });
}
