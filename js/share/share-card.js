/* Apex 26 — canvas painter, PNG encoder and Web Share/download delivery. */
"use strict";

const ShareCard = (function () {
  let fontsReady = null;
  let qrLoad = null;
  const warn = (msg) => { if (typeof Log !== "undefined") Log.warn("ui", msg); };

  function hasQr() {
    try { return typeof NetQr !== "undefined" && typeof NetQr.encode === "function"; }
    catch (_) { return false; } // a failed classic script can leave its const in the temporal dead zone
  }
  function ensureQr() {
    if (hasQr()) return Promise.resolve();
    if (typeof ScriptLoader === "undefined" || !ScriptLoader.create) {
      return Promise.reject(new Error("Share-card QR encoder is unavailable"));
    }
    if (!qrLoad) {
      qrLoad = ScriptLoader.create().load(["js/net/qr.js"], [], { strict: true, ready: hasQr })
        .then((ok) => {
          if (!ok || !hasQr()) throw new Error("Share-card QR encoder could not load");
        }).finally(() => { qrLoad = null; });
    }
    return qrLoad;
  }

  function paintQr(ctx, op) {
    if (!hasQr()) throw new Error("Share-card QR encoder is unavailable");
    const qr = NetQr.encode(op.text);
    if (!qr) throw new Error("Share link cannot fit in a QR code");
    const quiet = NetQr.QUIET || 4, total = qr.size + quiet * 2;
    const tile = Math.min(op.width, op.height);
    // Whole-pixel modules when they fit; otherwise shrink to the tile rather than overflow it.
    const scale = tile >= total ? Math.floor(tile / total) : tile / total;
    const size = total * scale, ox = op.x + (op.width - size) / 2, oy = op.y + (op.height - size) / 2;
    ctx.fillStyle = op.background || "#fff"; ctx.fillRect(ox, oy, size, size);
    ctx.fillStyle = op.color || "#000";
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        if (qr.modules[y * qr.size + x]) ctx.fillRect(ox + (x + quiet) * scale, oy + (y + quiet) * scale, scale, scale);
      }
    }
  }
  function paint(ctx, ops) {
    if (!ctx) throw new Error("Image composition is unavailable");
    ctx.save();
    try { paintOps(ctx, ops); } finally { ctx.restore(); }
    return ctx;
  }
  function paintOps(ctx, ops) {
    for (const op of ops || []) {
      if (op.op === "rect") {
        ctx.fillStyle = op.color; ctx.fillRect(op.x, op.y, op.width, op.height);
      } else if (op.op === "text") {
        ctx.fillStyle = op.color; ctx.font = (op.weight || "600") + " " + op.size + "px 'Barlow Condensed', system-ui, sans-serif";
        ctx.textAlign = op.align || "left"; ctx.textBaseline = "middle";
        ctx.fillText(op.text, op.x, op.y, op.maxWidth);
      } else if (op.op === "line") {
        ctx.beginPath(); ctx.strokeStyle = op.color; ctx.lineWidth = op.lineWidth || 1;
        ctx.moveTo(op.x, op.y); ctx.lineTo(op.x2, op.y2); ctx.stroke();
      } else if (op.op === "path" && op.points.length >= 4) {
        ctx.beginPath(); ctx.strokeStyle = op.color; ctx.lineWidth = op.lineWidth || 1;
        ctx.lineJoin = "round"; ctx.moveTo(op.points[0], op.points[1]);
        for (let i = 2; i < op.points.length; i += 2) ctx.lineTo(op.points[i], op.points[i + 1]);
        ctx.stroke();
      } else if (op.op === "qr") {
        // Tag a QR failure so render() drops only the QR, never masks another paint bug.
        try { paintQr(ctx, op); } catch (error) { throw Object.assign(error, { code: "qr" }); }
      }
    }
  }

  // Paint uses Barlow Condensed only; await that face (1.5 s cap) before drawing.
  // Only a loaded face is cached: a timeout or failed load retries on the next card (#11667).
  function ensureFonts(doc) {
    if (fontsReady) return fontsReady;
    const fonts = doc && doc.fonts;
    if (!fonts || typeof fonts.load !== "function") return Promise.resolve(false);
    let timer = null;
    const pending = Promise.race([
      fonts.load("700 48px 'Barlow Condensed'").then(() => true, () => false),
      new Promise((resolve) => { timer = setTimeout(() => resolve(false), 1500); }),
    ]).then((ok) => {
      clearTimeout(timer);
      if (!ok && fontsReady === pending) fontsReady = null;
      return ok;
    });
    fontsReady = pending;
    return pending;
  }
  function blobOf(canvas, type, quality) {
    type = type || "image/png";
    if (canvas && typeof canvas.convertToBlob === "function") return canvas.convertToBlob(quality ? { type, quality } : { type });
    return new Promise((resolve, reject) => {
      if (!canvas || typeof canvas.toBlob !== "function") { reject(new Error("PNG encoding is unavailable")); return; }
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("The share card could not be encoded")), type, quality);
    });
  }
  // BYTE BUDGET: a card over MAX_BYTES is re-encoded once as JPEG (a photo
  // backdrop is what grows a PNG); still over, it is refused with a message.
  const MAX_BYTES = 1.5 * 1024 * 1024;
  async function encode(canvas, maxBytes) {
    const png = await blobOf(canvas);
    if (!(png.size > maxBytes)) return png;
    const jpeg = await blobOf(canvas, "image/jpeg", 0.85);
    if (jpeg && jpeg.size <= maxBytes && /jpeg/.test(jpeg.type || "")) return jpeg;
    throw Object.assign(new Error("The card image is too large to share"), { code: "too-large" });
  }
  function extension(blob) { return blob && /jpeg/.test(blob.type || "") ? ".jpg" : ".png"; }
  async function render(model, specName, opts) {
    opts = opts || {};
    const doc = opts.document || (typeof document !== "undefined" ? document : null);
    // A QR that cannot load or paint costs the card its QR, never the card.
    const noQr = (error) => {
      warn("share card QR dropped: " + (error && error.message));
      model = Object.assign({}, model, { link: null });
    };
    await Promise.all([ensureFonts(doc), model && model.link ? ensureQr().catch(noQr) : Promise.resolve()]);
    const spec = ShareCardLayout.SPECS[specName || "portrait"];
    if (!spec) throw new Error("Unknown share-card size");
    let canvas;
    if (typeof OffscreenCanvas === "function") canvas = new OffscreenCanvas(spec.width, spec.height);
    else {
      if (!doc || typeof doc.createElement !== "function") throw new Error("Canvas is unavailable");
      canvas = doc.createElement("canvas"); canvas.width = spec.width; canvas.height = spec.height;
    }
    try {
      const ctx = canvas.getContext("2d");
      const measure = (text, size) => {
        ctx.font = "700 " + size + "px 'Barlow Condensed', system-ui, sans-serif";
        return ctx.measureText(String(text)).width;
      };
      const draw = () => paint(ctx, ShareCardLayout.layout(model, specName || "portrait", measure));
      try { draw(); } catch (error) {
        if (!(model && model.link) || !error || error.code !== "qr") throw error;
        noQr(error); draw();   // the layout's background rect repaints over the partial card
      }
      return await encode(canvas, opts.maxBytes > 0 ? opts.maxBytes : MAX_BYTES);
    } finally { canvas.width = 0; canvas.height = 0; }
  }

  const nativeSave = () => typeof NativeDownload !== "undefined" && NativeDownload.viable();
  // Resolves once the card is saved, "cancelled" on a dismissed native sheet,
  // and REJECTS on a failed native save (G465): the anchor route below would hand
  // a Capacitor save to NativeDownload's fire-and-forget click capture instead.
  async function browserDownload(blob, name) {
    if (nativeSave()) {
      try { await NativeDownload.saveBlob(blob, name); return "saved"; }
      catch (error) { if (NativeDownload.isCancelled(error)) return "cancelled"; throw error; }
    }
    const url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url; anchor.download = name; document.body.appendChild(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return "saved";
  }
  async function deliver(blob, name, share, env) {
    if (!blob) throw new Error("No share-card image");
    share = share || {}; env = env || {};
    const nav = env.navigator || (typeof navigator !== "undefined" ? navigator : null);
    const download = env.download || browserDownload;
    const FileCtor = env.File || (typeof File === "function" ? File : null);
    let failed = false;
    if (nav && FileCtor && typeof nav.canShare === "function" && typeof nav.share === "function") {
      // The File, canShare() and share() all sit in the try: any of them can throw,
      // and every failure but a cancel or a blocked tap falls back to a download.
      try {
        const file = new FileCtor([blob], name, { type: blob.type || "image/png" });
        const payload = { files: [file], title: share.title || "APEX 26", text: share.text || "" };
        if (share.url) payload.url = share.url;
        if (nav.canShare(payload)) { await nav.share(payload); return "shared"; }
      } catch (error) {
        if (error && error.name === "AbortError") return "cancelled";
        // share() needs a fresh tap: the render outlived it. A caller with a
        // preview sheet (share.retry) asks for a second tap instead of a download.
        if (error && error.name === "NotAllowedError" && share.retry) return "blocked";
        warn("share card share failed, saving instead: " + (error && (error.name + ": " + error.message)));
        failed = true;
      }
    }
    if (!env.download && nativeSave()) {
      try { await NativeDownload.saveBlob(blob, name); return failed ? "fallback" : "shared"; }
      catch (error) {
        if (NativeDownload.isCancelled(error)) return "cancelled";
        throw error;
      }
    }
    await download(blob, name);
    // "fallback": a share sheet was tried and failed, so the card was saved instead.
    return failed ? "fallback" : "downloaded";
  }

  // True when a share-sheet API is present (Web Share, or the native bridge).
  // deliver() still probes canShare({ files }) before offering a payload.
  function canShareFiles(env) {
    env = env || {};
    const nav = env.navigator || (typeof navigator !== "undefined" ? navigator : null);
    const FileCtor = env.File || (typeof File === "function" ? File : null);
    if (nav && FileCtor && typeof nav.canShare === "function" && typeof nav.share === "function") return true;
    return !env.navigator && nativeSave();
  }

  return Object.freeze({
    paint, render, deliver, extension, canShareFiles, download: browserDownload,
    _test: Object.freeze({ MAX_BYTES }),
  });
})();
Object.freeze(ShareCard);
