/* glx-mock.mjs — boot the REAL js/render/glx/glx.js (plus its shader data and
 * glx/ pass modules, in manifest order) against a recording WebGL2 mock.
 *
 * Why: the renderer's uniform caches, fail-closed guards and cull bookkeeping
 * are BEHAVIOUR — how many gl calls a second identical begin() makes, whether
 * createMesh() returns null after a context loss — but every unit test used to
 * pin them as source text (`assert.match(glx, /uf1\(litU\.uBounceK/)`), which
 * a one-token refactor breaks while a real regression can slip past. This
 * harness lets a test assert the call stream instead.
 *
 * The mock gl is a Proxy: every method is recorded in `calls`; the handful
 * whose RETURN VALUE the boot path reads (shader/program status, locations,
 * framebuffer status, parameters) answer with the healthy value. GL enum
 * lookups (`gl.BLEND`, `gl.COLOR_BUFFER_BIT`, …) answer the real WebGL2 value
 * (GL_ENUMS), or a unique value past the GL range for a name the table lacks;
 * tests still compare against the mock's own `gl.CONST` values (see `enums`).
 *
 *   const h = bootGlx();            // opts: { aniso, parallel, userAgent, webdriver, overlay, ls: { key: value }, params, rejectSource }
 *   h.GLX.begin(h.frame());  h.reset();  h.GLX.begin(h.frame());
 *   h.count("uniform1f")                 // → 1 (only uTime moves)
 *
 * Same idea as tests/unit/webgpu-lifecycle.test.mjs's mock GPUDevice for WGX.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "./abs-src.mjs";
import { ROOT } from "./root.mjs";

const MANIFEST = createRequire(import.meta.url)(path.join(ROOT, "tools/manifest.cjs"));
const GLX_FILE = "js/render/glx/glx.js";
// Shared dependencies and the deferred GLX group in production order.
const FILES = [...MANIFEST.FULL.slice(0, MANIFEST.FULL.indexOf("js/render/gfx.js")),
  "js/render/shared/assets.js",   // glx.js reads Assets.matScale / mipCount (#6822); eager in production
  ...MANIFEST.DEFERRED.webgl2];
// GLSL `const int …` lines inside shader strings stay const (glx-light-fit reads the rewritten loop bound).
const KNOBS_FILE = "js/lighting/knobs.js";
const KNOBS_SRC = fs.readFileSync(path.join(ROOT, KNOBS_FILE), "utf8").replace(/^const\b/gm, "var");
const SOURCES = FILES.map((f) => [f, fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b(?!\s+(?:int|uint|float|bool|[biu]?vec[234]|mat[234]|highp|mediump|lowp)\b)/gm, "var")]);

/** WebGL2 enum values (WebGL 2.0 spec IDL), for every name GLX and its tests read and their common neighbours. */
export const GL_ENUMS = Object.freeze({
  NONE: 0, ZERO: 0, POINTS: 0, NO_ERROR: 0, ONE: 1, LINES: 1, LINE_LOOP: 2, LINE_STRIP: 3, TRIANGLES: 4, TRIANGLE_STRIP: 5, TRIANGLE_FAN: 6,
  DEPTH_BUFFER_BIT: 0x100, STENCIL_BUFFER_BIT: 0x400, COLOR_BUFFER_BIT: 0x4000,
  NEVER: 0x200, LESS: 0x201, EQUAL: 0x202, LEQUAL: 0x203, GREATER: 0x204, NOTEQUAL: 0x205, GEQUAL: 0x206, ALWAYS: 0x207,
  SRC_COLOR: 0x300, ONE_MINUS_SRC_COLOR: 0x301, SRC_ALPHA: 0x302, ONE_MINUS_SRC_ALPHA: 0x303, DST_ALPHA: 0x304, ONE_MINUS_DST_ALPHA: 0x305,
  DST_COLOR: 0x306, ONE_MINUS_DST_COLOR: 0x307, FUNC_ADD: 0x8006, MIN: 0x8007, MAX: 0x8008,
  FRONT: 0x404, BACK: 0x405, FRONT_AND_BACK: 0x408, CW: 0x900, CCW: 0x901,
  INVALID_ENUM: 0x500, INVALID_VALUE: 0x501, INVALID_OPERATION: 0x502, OUT_OF_MEMORY: 0x505, INVALID_FRAMEBUFFER_OPERATION: 0x506,
  CULL_FACE: 0xB44, DEPTH_TEST: 0xB71, STENCIL_TEST: 0xB90, DITHER: 0xBD0, BLEND: 0xBE2, SCISSOR_TEST: 0xC11, POLYGON_OFFSET_FILL: 0x8037,
  SAMPLE_ALPHA_TO_COVERAGE: 0x809E, SAMPLE_COVERAGE: 0x80A0, RASTERIZER_DISCARD: 0x8C89,
  VIEWPORT: 0xBA2, SCISSOR_BOX: 0xC10, COLOR_CLEAR_VALUE: 0xC22, COLOR_WRITEMASK: 0xC23, BLEND_COLOR: 0x8005,
  UNPACK_ALIGNMENT: 0xCF5, PACK_ALIGNMENT: 0xD05, UNPACK_ROW_LENGTH: 0xCF2, UNPACK_SKIP_ROWS: 0xCF3, UNPACK_SKIP_PIXELS: 0xCF4,
  PACK_ROW_LENGTH: 0xD02, PACK_SKIP_ROWS: 0xD03, PACK_SKIP_PIXELS: 0xD04, UNPACK_SKIP_IMAGES: 0x806D, UNPACK_IMAGE_HEIGHT: 0x806E,
  UNPACK_FLIP_Y_WEBGL: 0x9240, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241, CONTEXT_LOST_WEBGL: 0x9242,
  UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243, BROWSER_DEFAULT_WEBGL: 0x9244,
  MAX_TEXTURE_SIZE: 0xD33, MAX_VIEWPORT_DIMS: 0xD3A, SUBPIXEL_BITS: 0xD50, MAX_3D_TEXTURE_SIZE: 0x8073, MAX_ARRAY_TEXTURE_LAYERS: 0x88FF,
  MAX_CUBE_MAP_TEXTURE_SIZE: 0x851C, MAX_RENDERBUFFER_SIZE: 0x84E8, MAX_TEXTURE_IMAGE_UNITS: 0x8872, MAX_VERTEX_TEXTURE_IMAGE_UNITS: 0x8B4C,
  MAX_COMBINED_TEXTURE_IMAGE_UNITS: 0x8B4D, MAX_VERTEX_ATTRIBS: 0x8869, MAX_VERTEX_UNIFORM_VECTORS: 0x8DFB, MAX_VARYING_VECTORS: 0x8DFC,
  MAX_FRAGMENT_UNIFORM_VECTORS: 0x8DFD, MAX_UNIFORM_BLOCK_SIZE: 0x8A30, MAX_DRAW_BUFFERS: 0x8824, MAX_COLOR_ATTACHMENTS: 0x8CDF,
  MAX_SAMPLES: 0x8D57, SAMPLES: 0x80A9, SAMPLE_BUFFERS: 0x80A8,
  VENDOR: 0x1F00, RENDERER: 0x1F01, VERSION: 0x1F02, SHADING_LANGUAGE_VERSION: 0x8B8C,
  BYTE: 0x1400, UNSIGNED_BYTE: 0x1401, SHORT: 0x1402, UNSIGNED_SHORT: 0x1403, INT: 0x1404, UNSIGNED_INT: 0x1405, FLOAT: 0x1406,
  HALF_FLOAT: 0x140B, UNSIGNED_SHORT_5_6_5: 0x8363, UNSIGNED_INT_24_8: 0x84FA, FLOAT_32_UNSIGNED_INT_24_8_REV: 0x8DAD,
  UNSIGNED_INT_2_10_10_10_REV: 0x8368, UNSIGNED_INT_10F_11F_11F_REV: 0x8C3B,
  DEPTH_COMPONENT: 0x1902, ALPHA: 0x1906, RGB: 0x1907, RGBA: 0x1908, LUMINANCE: 0x1909, LUMINANCE_ALPHA: 0x190A, RED: 0x1903,
  RED_INTEGER: 0x8D94, RG: 0x8227, RG_INTEGER: 0x8228, RGB_INTEGER: 0x8D98, RGBA_INTEGER: 0x8D99, DEPTH_STENCIL: 0x84F9,
  R8: 0x8229, R16F: 0x822D, R32F: 0x822E, RG8: 0x822B, RG16F: 0x822F, RG32F: 0x8230, R8UI: 0x8232, R32UI: 0x8236,
  RGB8: 0x8051, RGBA4: 0x8056, RGB5_A1: 0x8057, RGBA8: 0x8058, RGB10_A2: 0x8059, RGB565: 0x8D62, SRGB8: 0x8C41, SRGB8_ALPHA8: 0x8C43,
  RGBA32F: 0x8814, RGB32F: 0x8815, RGBA16F: 0x881A, RGB16F: 0x881B, R11F_G11F_B10F: 0x8C3A, RGB9_E5: 0x8C3D,
  DEPTH_COMPONENT16: 0x81A5, DEPTH_COMPONENT24: 0x81A6, DEPTH_COMPONENT32F: 0x8CAC, DEPTH24_STENCIL8: 0x88F0, DEPTH32F_STENCIL8: 0x8CAD,
  STENCIL_INDEX8: 0x8D48,
  NEAREST: 0x2600, LINEAR: 0x2601, NEAREST_MIPMAP_NEAREST: 0x2700, LINEAR_MIPMAP_NEAREST: 0x2701, NEAREST_MIPMAP_LINEAR: 0x2702,
  LINEAR_MIPMAP_LINEAR: 0x2703, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
  TEXTURE_WRAP_R: 0x8072, REPEAT: 0x2901, CLAMP_TO_EDGE: 0x812F, MIRRORED_REPEAT: 0x8370,
  TEXTURE_BASE_LEVEL: 0x813C, TEXTURE_MAX_LEVEL: 0x813D, TEXTURE_MIN_LOD: 0x813A, TEXTURE_MAX_LOD: 0x813B,
  TEXTURE_COMPARE_MODE: 0x884C, TEXTURE_COMPARE_FUNC: 0x884D, COMPARE_REF_TO_TEXTURE: 0x884E,
  TEXTURE: 0x1702, TEXTURE_2D: 0xDE1, TEXTURE_3D: 0x806F, TEXTURE_2D_ARRAY: 0x8C1A, TEXTURE_CUBE_MAP: 0x8513,
  TEXTURE_CUBE_MAP_POSITIVE_X: 0x8515, TEXTURE_CUBE_MAP_NEGATIVE_X: 0x8516, TEXTURE_CUBE_MAP_POSITIVE_Y: 0x8517,
  TEXTURE_CUBE_MAP_NEGATIVE_Y: 0x8518, TEXTURE_CUBE_MAP_POSITIVE_Z: 0x8519, TEXTURE_CUBE_MAP_NEGATIVE_Z: 0x851A,
  TEXTURE_BINDING_2D: 0x8069, TEXTURE_BINDING_2D_ARRAY: 0x8C1D, TEXTURE_BINDING_CUBE_MAP: 0x8514, ACTIVE_TEXTURE: 0x84E0,
  ...Object.fromEntries(Array.from({ length: 32 }, (_, i) => [`TEXTURE${i}`, 0x84C0 + i])),
  ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, ARRAY_BUFFER_BINDING: 0x8894, ELEMENT_ARRAY_BUFFER_BINDING: 0x8895,
  PIXEL_PACK_BUFFER: 0x88EB, PIXEL_UNPACK_BUFFER: 0x88EC, PIXEL_PACK_BUFFER_BINDING: 0x88ED, PIXEL_UNPACK_BUFFER_BINDING: 0x88EF,
  UNIFORM_BUFFER: 0x8A11, COPY_READ_BUFFER: 0x8F36, COPY_WRITE_BUFFER: 0x8F37, TRANSFORM_FEEDBACK_BUFFER: 0x8C8E,
  STREAM_DRAW: 0x88E0, STREAM_READ: 0x88E1, STREAM_COPY: 0x88E2, STATIC_DRAW: 0x88E4, STATIC_READ: 0x88E5, STATIC_COPY: 0x88E6,
  DYNAMIC_DRAW: 0x88E8, DYNAMIC_READ: 0x88E9, DYNAMIC_COPY: 0x88EA, BUFFER_SIZE: 0x8764, BUFFER_USAGE: 0x8765,
  FRAGMENT_SHADER: 0x8B30, VERTEX_SHADER: 0x8B31, COMPILE_STATUS: 0x8B81, LINK_STATUS: 0x8B82, VALIDATE_STATUS: 0x8B83,
  DELETE_STATUS: 0x8B80, ATTACHED_SHADERS: 0x8B85, ACTIVE_UNIFORMS: 0x8B86, ACTIVE_ATTRIBUTES: 0x8B89, CURRENT_PROGRAM: 0x8B8D,
  FRAMEBUFFER: 0x8D40, RENDERBUFFER: 0x8D41, READ_FRAMEBUFFER: 0x8CA8, DRAW_FRAMEBUFFER: 0x8CA9, FRAMEBUFFER_BINDING: 0x8CA6,
  RENDERBUFFER_BINDING: 0x8CA7, READ_FRAMEBUFFER_BINDING: 0x8CAA, COLOR_ATTACHMENT0: 0x8CE0, COLOR_ATTACHMENT1: 0x8CE1,
  COLOR_ATTACHMENT2: 0x8CE2, COLOR_ATTACHMENT3: 0x8CE3, DEPTH_ATTACHMENT: 0x8D00, STENCIL_ATTACHMENT: 0x8D20,
  DEPTH_STENCIL_ATTACHMENT: 0x821A, FRAMEBUFFER_COMPLETE: 0x8CD5, FRAMEBUFFER_INCOMPLETE_ATTACHMENT: 0x8CD6,
  FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT: 0x8CD7, FRAMEBUFFER_INCOMPLETE_DIMENSIONS: 0x8CD9, FRAMEBUFFER_UNSUPPORTED: 0x8CDD,
  FRAMEBUFFER_INCOMPLETE_MULTISAMPLE: 0x8D56, COLOR: 0x1800, DEPTH: 0x1801, STENCIL: 0x1802,
  QUERY_RESULT: 0x8866, QUERY_RESULT_AVAILABLE: 0x8867, CURRENT_QUERY: 0x8865, ANY_SAMPLES_PASSED: 0x8C2F,
  ANY_SAMPLES_PASSED_CONSERVATIVE: 0x8D6A, TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN: 0x8C88,
  SYNC_GPU_COMMANDS_COMPLETE: 0x9117, SYNC_FLUSH_COMMANDS_BIT: 0x1, ALREADY_SIGNALED: 0x911A, TIMEOUT_EXPIRED: 0x911B,
  CONDITION_SATISFIED: 0x911C, WAIT_FAILED: 0x911D, SYNC_STATUS: 0x9114, SIGNALED: 0x9119, UNSIGNALED: 0x9118,
  MAX_CLIENT_WAIT_TIMEOUT_WEBGL: 0x9247, TIMEOUT_IGNORED: -1,
});


/** A recording stand-in for the #game-soft overlay: pass as `bootGlx({ overlay })`.
 *  `made` lists every canvas GLX created through document.createElement; each
 *  keeps its id, size, style, attributes, 2D getContext args and a putImageData count. */
export function recordingOverlay() {
  const made = [];
  return {
    made,
    make() {
      const el = {
        id: "", width: 0, height: 0, style: {}, attrs: {}, puts: 0, ctxArgs: null,
        setAttribute(k, v) { el.attrs[k] = v; },
        getContext(type, a) {
          el.ctxArgs = [type, a];
          return { createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), putImageData() { el.puts++; } };
        },
      };
      made.push(el);
      return el;
    },
    /** The soft-present overlay, once GLX has made it. */
    get soft() { return made.find((e) => e.id === "game-soft") || null; },
  };
}

export function bootGlx(opts = {}) {
  const calls = opts.calls || [];
  const enums = Object.create(null);
  let locSeq = 0;
  let shaderSeq = 0;
  let contextLost = false;
  // The real WebGL2 value when GL_ENUMS names it (so two enums compare equal only where the spec makes them equal),
  // else a unique value past the GL range. Minting `1 << (n % 30)` aliased after 30 names (TEXTURE_2D == R8).
  let mintSeq = 0;
  const enumOf = (k) => {
    if (!(k in enums)) enums[k] = k in GL_ENUMS ? GL_ENUMS[k] : 0x10000 + mintSeq++;
    return enums[k];
  };
  // opts.params: { MAX_FRAGMENT_UNIFORM_VECTORS: 224 } — getParameter answers
  // these by name. Their enums are seeded with unique non-power-of-two values
  // so a minted enum can never alias one. Everything else still reads 16.
  const params = new Map();
  Object.entries(opts.params || {}).forEach(([name, v], i) => { enums[name] = 0x40000001 + 2 * i; params.set(enums[name], v); });
  // opts.rejectSource: a RegExp; a shader whose source matches fails to compile
  // (and its program to link), the way a driver refuses an oversized block.
  const rejected = (sh) => !!(opts.rejectSource && sh.source && opts.rejectSource.test(sh.source));
  // EXT_texture_filter_anisotropic, when a test asks for it (opts.aniso):
  // the enum values are the real ones so a recorded texParameterf can be
  // matched on TEXTURE_MAX_ANISOTROPY_EXT.
  const ANISO = { MAX_TEXTURE_MAX_ANISOTROPY_EXT: 34047, TEXTURE_MAX_ANISOTROPY_EXT: 34046 };
  // KHR_parallel_shader_compile, when a test asks for it (opts.parallel).
  const PARALLEL = { COMPLETION_STATUS_KHR: 0x91B1 };
  const contextAttrs = [];
  const answers = {
    isContextLost: () => contextLost,
    // opts.extensions: names answered with a plain extension object (e.g. the colour-buffer pair).
    getExtension: (name) => (opts.extensions && opts.extensions.includes(String(name)) ? {} : opts.aniso && /anisotropic/.test(String(name)) ? ANISO
      : (opts.parallel && /parallel_shader_compile/.test(String(name)) ? PARALLEL : null)),
    getParameter: (p) => (params.has(p) ? params.get(p) : 16),
    // Desktop-class MSAA support, so glx/post.js takes its multisampled path.
    getInternalformatParameter: () => new Int32Array([4]),
    getShaderParameter: (sh) => !(opts.shaderFailure && sh.id === 1) && !rejected(sh),
    getProgramParameter: (p) => !(opts.shaderFailure && p.shaders.some((sh) => sh.id === 1)) && !p.shaders.some(rejected),
    getShaderInfoLog: () => opts.shaderFailure ? "invalid shader" : "",
    getProgramInfoLog: () => "",
    getAttachedShaders: (p) => p.shaders,
    getShaderSource: (sh) => sh.source,
    shaderSource: (sh, source) => { sh.source = source; },
    attachShader: (p, sh) => { p.shaders.push(sh); },
    getUniformLocation: (_p, name) => ({ name, id: ++locSeq }),
    getAttribLocation: () => 0,
    getError: () => 0,
    createShader: () => ({ shader: true, id: ++shaderSeq }),
    createProgram: () => ({ program: true, shaders: [] }),
    createBuffer: () => ({ buffer: ++locSeq }),
    createTexture: () => ({ texture: ++locSeq }),
    createVertexArray: () => ({ vao: ++locSeq }),
    createFramebuffer: () => ({ fbo: ++locSeq }),
    createRenderbuffer: () => ({ rbo: ++locSeq }),
    createQuery: () => ({ query: true }),
    // Compared against gl.FRAMEBUFFER_COMPLETE, which is a minted enum here.
    checkFramebufferStatus: () => enumOf("FRAMEBUFFER_COMPLETE"),
    getQueryParameter: () => false,
    getSupportedExtensions: () => [],
  };
  const gl = new Proxy(answers, {
    get(t, k) {
      if (typeof k === "symbol") return undefined;
      if (k in t) {
        const f = t[k];
        return typeof f === "function" ? (...a) => { calls.push([k, a]); return f(...a); } : f;
      }
      if (/^[A-Z][A-Z0-9_]*$/.test(k)) return enumOf(k);
      return (...a) => { calls.push([k, a]); };
    },
    has(t, k) { return typeof k !== "symbol"; },
  });

  const canvasListeners = {};
  const listenerLog = [];   // [add|remove, canvas|document|window, event] in call order
  const canvas = {
    clientWidth: 640, clientHeight: 360, width: 640, height: 360,
    getContext: (type, attrs) => { contextAttrs.push({ type, attrs }); return type === "webgl2" ? gl : null; },
    addEventListener: (t, fn) => { canvasListeners[t] = fn; listenerLog.push(["add", "canvas", t]); },
    removeEventListener: (t) => { listenerLog.push(["remove", "canvas", t]); },
    getBoundingClientRect: () => ({ width: 640, height: 360, left: 0, top: 0 }),
  };
  const noop = () => {};
  const storage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _map: m }; };
  const sandbox = {
    Math, console, Object, Array, Number, JSON, Proxy, Promise, Error, Date, Map, Set,
    Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array, Int32Array, ArrayBuffer,
    isFinite, isNaN, parseFloat, parseInt, performance,
    setTimeout: (fn) => { sandbox.__timers.push(fn); return sandbox.__timers.length; },
    clearTimeout: noop, __timers: [],
    document: {
      hidden: false, addEventListener: (t) => { listenerLog.push(["add", "document", t]); }, removeEventListener: (t) => { listenerLog.push(["remove", "document", t]); }, getElementById: () => null,
      // opts.overlay: createElement answers a recording 2D canvas (the #game-soft overlay).
      createElement: () => (opts.overlay ? opts.overlay.make() : { getContext: () => null, width: 0, height: 0 }),
      body: { appendChild: noop },
    },
    localStorage: storage(), sessionStorage: storage(),
    navigator: { userAgent: opts.userAgent || "node glx-mock", maxTouchPoints: 0, webdriver: !!opts.webdriver },
    screen: { width: 1280, height: 720 }, devicePixelRatio: 1, innerWidth: 1280, innerHeight: 720,
    location: { reload: noop }, matchMedia: () => ({ matches: false, addEventListener: noop }),
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 0, Image: class {},
    addEventListener: (t) => { listenerLog.push(["add", "window", t]); }, removeEventListener: (t) => { listenerLog.push(["remove", "window", t]); },
  };
  // opts.ls seeds localStorage BEFORE GLX.init reads it — the way the game
  // stores it (GameStore JSON-encodes: `{ "apex26.gfxPreset": '"ultra"' }`).
  for (const [k, v] of Object.entries(opts.ls || {})) sandbox.localStorage.setItem(k, v);
  sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const [f, src] of SOURCES) vm.runInContext(src, ctx, { filename: absSrc(f) });
  const GLX = vm.runInContext("GLX", ctx);
  const inited = GLX.init(canvas);
  if (!inited && !opts.allowInitFail) throw new Error("glx-mock: GLX.init() refused the mock context");
  // The knob registry, after GLX as in production (knobs.js reads GLX.isMobile at
  // eval): GLX's lit pass reads omitted knobs through PostCommon.knob -> TUNE_DEFS.
  vm.runInContext(KNOBS_SRC, ctx, { filename: absSrc(KNOBS_FILE) });

  const count = (name, pred) => calls.reduce((n, c) => n + (c[0] === name && (!pred || pred(c[1])) ? 1 : 0), 0);
  return {
    GLX, gl, calls, enums, canvas, sandbox, inited, listenerLog,
    /** The mock's answer table — override to inject a GL fault, e.g.
     *  `h.answers.getError = () => 1282` (INVALID_OPERATION). */
    answers,
    /** Every canvas.getContext(type, attrs) call GLX made, in order. */
    contextAttrs,
    ANISO,
    count,
    reset: () => { calls.length = 0; },
    /** Simulate `webglcontextlost` (the browser event GLX listens for) — every
     *  entry point must then fail closed. */
    loseContext: () => {
      contextLost = true;
      if (canvasListeners.webglcontextlost) canvasListeners.webglcontextlost({ preventDefault: noop });
    },
    /** Simulate `webglcontextrestored` after a loss (browser may never fire this). */
    restoreContext: () => {
      contextLost = false;
      if (canvasListeners.webglcontextrestored) canvasListeners.webglcontextrestored({});
    },
    /** A complete world frame; override any field. */
    frame: (over = {}) => Object.assign({
      viewProj: new Float32Array(16), invViewProj: new Float32Array(16), invProj: new Float32Array(16),
      eye: [0, 2, 0], sunDir: [0.3, 0.8, 0.5], sunColor: [1, 0.95, 0.9],
      ambientSky: [0.3, 0.32, 0.36], ambientGround: [0.2, 0.19, 0.18],
      skyZenith: [0.18, 0.4, 0.78], skyHorizon: [0.62, 0.74, 0.88],
      fogColor: [0.5, 0.55, 0.6], fogDensity: 0.001, lights: [], time: 0, wetness: 0, cullDist: 0,
    }, over),
  };
}
