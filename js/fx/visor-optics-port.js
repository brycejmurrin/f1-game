/* Apex 26 — VisorPort: the HELMET visor's eye-port geometry (#9278 m2, carved from js/fx/visor-optics.js).
 *
 * Pure functions of the viewport (px) and the VISOR SHAPE setting: the port box, its SVG outline, the bezel recipe
 * (bezel) and the bezel image css/helmet-visor.css lays over the HUD. No DOM, no state. VisorOptics re-exports
 * portBox / portPath / portImage under their old names and builds its Path2D rims and bend map from them; tests/unit/visor-optics.test.mjs pins the output. */
const VisorPort = (function () {
  "use strict";

  const r2 = (v) => Math.round(v * 100) / 100;

  /** The eye-port box for a viewport: a shallow, wide slot — a helmet's proportions on every aspect (a tall phone
   *  gets a slot across the middle, not a tall oval). The brow band above is thicker than the chin band below,
   *  as the visor's top frame and tear-offs are what a driver's-eye camera sees first. Returns px. */
  function portBox(w, h, shape = "standard") {
    const pw = w * 0.975;
    const ph = Math.min(h * 0.80, pw * 0.62) * (shape === "slit" ? 0.76 : shape === "panoramic" ? 1.13 : 1);
    const cx = w / 2, cy = h * 0.52;
    return { x0: cx - pw / 2, y0: cy - ph / 2, x1: cx + pw / 2, y1: cy + ph / 2, pw, ph };
  }

  /** SVG path of the eye-port outline (clockwise from the top-left), `inset` px inside the true edge.
   *  Shape, from the references (Bell HP77 front view, the Driver's Eye POV frames): a letterbox slot — a near-
   *  straight brow with a slight arch (highest over the nose), straight temples, and rounded corners only, the
   *  lower pair larger where the cheek pads sit. Nothing oval. */
  function portPath(w, h, inset = 0, shape = "standard") {
    const b = portBox(w, h, shape);
    const x0 = b.x0 + inset, x1 = b.x1 - inset, y0 = b.y0 + inset, y1 = b.y1 - inset;
    const pw = x1 - x0, ph = y1 - y0;
    const rt = ph * (shape === "slit" ? 0.16 : shape === "square" ? 0.10 : shape === "rounded" ? 0.42 : 0.30);
    const rb = ph * (shape === "square" ? 0.14 : 0.42), arch = ph * (shape === "rounded" ? 0.12 : 0.06);   // top corner radius, bottom corner radius, brow apex rise
    const K = 0.55;                                            // Bézier circle constant
    const P = (x, y) => r2(x) + "," + r2(y);
    return "M" + P(x0 + rt, y0 + arch)
      + "C" + P(x0 + pw * 0.30, y0 - arch * 0.3) + " " + P(x1 - pw * 0.30, y0 - arch * 0.3) + " " + P(x1 - rt, y0 + arch)   // brow
      + "C" + P(x1 - rt * (1 - K), y0 + arch) + " " + P(x1, y0 + arch + rt * (1 - K)) + " " + P(x1, y0 + arch + rt)         // top-right corner
      + "L" + P(x1, y1 - rb)                                                                                                // right temple
      + "C" + P(x1, y1 - rb * (1 - K)) + " " + P(x1 - rb * (1 - K), y1) + " " + P(x1 - rb, y1)                               // right cheek
      + "L" + P(x0 + rb, y1)                                                                                                // chin bar
      + "C" + P(x0 + rb * (1 - K), y1) + " " + P(x0, y1 - rb * (1 - K)) + " " + P(x0, y1 - rb)                               // left cheek
      + "L" + P(x0, y0 + arch + rt)                                                                                         // left temple
      + "C" + P(x0, y0 + arch + rt * (1 - K)) + " " + P(x0 + rt * (1 - K), y0 + arch) + " " + P(x0 + rt, y0 + arch)         // top-left corner
      + "Z";
  }

  /** The bezel recipe both painters read (portImage here, VisorOptics.capturePort for a HELMET photo): an over-sized
   *  frame path, the bezel colour, and two layers drawn in order, each the frame with the port cut out `inset` px in
   *  (`d`), at `alpha`, blurred `blur` px: the soft inner falloff, then the true edge. */
  function bezel(w, h, shape = "standard") {
    const sharp = Math.max(1.2, w * 0.004), soft = Math.max(4, w * 0.02);
    const layers = [{ inset: soft * 0.9, alpha: 0.55, blur: soft }, { inset: 0, alpha: 0.93, blur: sharp }];
    for (const l of layers) l.d = portPath(w, h, l.inset, shape);
    return { frame: "M-400,-400H" + (w + 400) + "V" + (h + 400) + "H-400Z", color: "#07070c", layers };
  }

  /** The port as a CSS background image: the bezel (near-black, slightly translucent) with the port cut out, a
   *  sharp-ish edge that falls off softly inside the rim, lighter cheek pads in the lower periphery, and the
   *  TINTED visor's colour laid over the clear area. Returns a `url("data:image/svg+xml,…")` string. */
  function portImage(w, h, { tint = null, tintAlpha = 0, shape = "standard" } = {}) {
    const W = Math.max(1, Math.round(w)), H = Math.max(1, Math.round(h));
    const b = portBox(W, H, shape);
    const bz = bezel(W, H, shape), [soft, sharp] = bz.layers;
    const padR = Math.round(b.pw * 0.14), padY = Math.round(b.y1 - b.ph * 0.02);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '">'
      + "<defs>"
      + '<filter id="s" x="-25%" y="-25%" width="150%" height="150%"><feGaussianBlur stdDeviation="' + r2(sharp.blur) + '"/></filter>'
      + '<filter id="w" x="-25%" y="-25%" width="150%" height="150%"><feGaussianBlur stdDeviation="' + r2(soft.blur) + '"/></filter>'
      + '<filter id="p" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="' + r2(b.pw * 0.05) + '"/></filter>'
      + "</defs>"
      + (tint && tintAlpha > 0 ? '<rect width="100%" height="100%" fill="rgb(' + tint.join(",") + ')" fill-opacity="' + r2(tintAlpha) + '"/>' : "")
      // the soft inner falloff: a slightly smaller port, blurred wide, at half strength
      + '<path fill="' + bz.color + '" fill-opacity="' + soft.alpha + '" fill-rule="evenodd" filter="url(#w)" d="' + bz.frame + soft.d + '"/>'
      // the bezel with the true edge, blurred just enough to anti-alias into a soft line
      + '<path fill="' + bz.color + '" fill-opacity="' + sharp.alpha + '" fill-rule="evenodd" filter="url(#s)" d="' + bz.frame + sharp.d + '"/>'
      // cheek pads: a hint of the lighter padding fabric in both lower corners of the bezel
      + '<ellipse cx="' + Math.round(b.x0 + b.pw * 0.02) + '" cy="' + padY + '" rx="' + padR + '" ry="' + Math.round(padR * 0.55) + '" fill="#2a2a30" fill-opacity="0.28" filter="url(#p)"/>'
      + '<ellipse cx="' + Math.round(b.x1 - b.pw * 0.02) + '" cy="' + padY + '" rx="' + padR + '" ry="' + Math.round(padR * 0.55) + '" fill="#2a2a30" fill-opacity="0.28" filter="url(#p)"/>'
      + "</svg>";
    // Minimal escaping for a double-quoted CSS url(): the SVG's own quotes become apostrophes, and only the
    // characters a data URI cannot carry raw are percent-encoded (the result stays readable in a stylesheet dump).
    return 'url("data:image/svg+xml,' + svg.replace(/"/g, "'").replace(/%/g, "%25").replace(/#/g, "%23").replace(/</g, "%3C").replace(/>/g, "%3E") + '")';
  }

  return { portBox, portPath, portImage, bezel, r2 };
})();
Object.freeze(VisorPort);
