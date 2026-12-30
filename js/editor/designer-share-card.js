/* Apex 26 — DesignerShareCard: the 640×360 track-card raster the designer shares.
   The screen keeps the encoder and passes the live design (verdict, share
   session, theme and name) in. LAZY_EDITOR, immediately before designer.js. */
const DesignerShareCard = (function () {
  "use strict";
  const CARD_W = 640, CARD_H = 360;
  /** The built centreline fitted into rect {x, y, w, h}, the same way up as
   *  the designer's canvas and the picker map (+x left, +z up), with a casing and a start-line dot. */
  function strokeOutline(g, tr, rect, color) {
    const n = tr.n, px = tr.px, pz = tr.pz;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let k = 0; k < n; k++) { x0 = Math.min(x0, px[k]); x1 = Math.max(x1, px[k]); z0 = Math.min(z0, pz[k]); z1 = Math.max(z1, pz[k]); }
    const sc = Math.min(rect.w / Math.max(1, x1 - x0), rect.h / Math.max(1, z1 - z0));
    const ox = rect.x + (rect.w - (x1 - x0) * sc) / 2 + x1 * sc, oz = rect.y + (rect.h - (z1 - z0) * sc) / 2 + z1 * sc;
    const step = Math.max(1, Math.floor(n / 600));
    g.beginPath();
    for (let k = 0; k < n; k += step) { const X = ox - px[k] * sc, Y = oz - pz[k] * sc; if (k) g.lineTo(X, Y); else g.moveTo(X, Y); }
    g.closePath();
    g.lineJoin = "round"; g.lineCap = "round";
    g.strokeStyle = "rgba(0,0,0,0.55)"; g.lineWidth = 9; g.stroke();
    g.strokeStyle = color; g.lineWidth = 5; g.stroke();
    g.fillStyle = DesignerCanvas.COL.start; g.beginPath(); g.arc(ox - px[0] * sc, oz - pz[0] * sc, 6, 0, Math.PI * 2); g.fill();
  }
  /** Measure text width (mono fallback when the VM's canvas has no metrics). */
  function textW(g, t) { const m = g.measureText(t); return m && m.width > 0 ? m.width : t.length * 6.6; }
  /** Wrap a share URL for the 640×360 card: keep `#track=` intact (never
   *  `…#trac` / `k=…`), put the host on its own line when the path is long,
   *  and cap at three lines. Live apex8 cards broke mid-word under wrapChars.
   *  A link that does not fit is NOT cut mid-code (a prefix of a share code
   *  decodes to nothing, yet read as a link): the host and `#track=…` stand
   *  for it and the full link rides SHARE / the share text. */
  function wrapUrl(g, url, w) {
    const lines = wrapUrlAll(g, url, w);
    if (lines.length <= 3) return lines;
    return [url.indexOf("#track=") < 0 ? lines[0] + "…" : lines[0], "#track=…", "full link: SHARE"];
  }
  function wrapUrlAll(g, url, w) {
    const at = url.indexOf("#track=");
    if (at < 0) {
      const lines = []; let cur = "";
      for (const ch of url) { if (cur && textW(g, cur + ch) > w) { lines.push(cur); cur = ""; } cur += ch; }
      if (cur) lines.push(cur);
      return lines;
    }
    let head = url.slice(0, at);
    const code = url.slice(at + 7);                       // after "#track="
    if (textW(g, head) > w) {
      const origin = (url.match(/^[a-z]+:\/\/[^/#?]+/i) || [head])[0];
      head = origin + "…";
    }
    const lines = [head];
    // Prefer a single `#track=<code>` line; if that is too long, break only
    // after `=` or in the opaque code (never inside the "#track" token).
    const marker = "#track=";
    if (textW(g, marker + code) <= w) {
      lines.push(marker + code);
    } else {
      lines.push(marker);
      let cur = "";
      for (const ch of code) {
        if (cur && textW(g, cur + ch) > w) { lines.push(cur); cur = ""; }
        cur += ch;
      }
      if (cur) lines.push(cur);
    }
    return lines;
  }
  /** Live reads are functions: the screen reassigns verdict, shareSession and
   *  design (theme and name ride the design). The encoder and the file helpers
   *  stay on the screen. */
  function create(deps) {
    /** The 640×360 track card: the outline in the left 360², name, facts, theme,
     *  the game's mark and the share link in the right column. { canvas, url, name } | null. */
    async function cardCanvas() {
      const started = deps.shareSession();
      if (deps.previewT() || !deps.verdict()) deps.runPreview();
      const verdict = deps.verdict();
      if (!verdict || !verdict.ok || !verdict.tr) { deps.setMode("test"); deps.message("Fix the red issues before sharing", true); return null; }
      // The encoder yields to compression; editing can continue meanwhile. One
      // snapshot owns the link, drawing, filename AND native share-sheet title.
      const item = deps.copy(deps.design()), preview = verdict;
      const code = await deps.encode(item);
      if (started !== deps.shareSession()) return null;
      if (!code) { deps.message("This design cannot be encoded", true); return null; }
      const url = TrackCodec.shareUrl(code), tr = preview.tr, st = preview.stats || {}, COL = DesignerCanvas.COL;
      const c = document.createElement("canvas"); c.width = CARD_W; c.height = CARD_H;
      const g = c.getContext("2d");
      if (!g) { deps.message("This browser cannot draw the card", true); return null; }
      g.fillStyle = "#000"; g.fillRect(0, 0, CARD_W, CARD_H);   // opaque under the translucent chip ink
      g.fillStyle = COL.chipBg; g.fillRect(0, 0, CARD_W, CARD_H);
      let ink = COL.handle;
      try { ink = (TrackMaps.themeColor && TrackMaps.themeColor(preview.def)) || ink; } catch (_) { ink = COL.handle; }
      strokeOutline(g, tr, { x: 28, y: 28, w: 304, h: 304 }, ink);
      const X = 376, W = CARD_W - X - 24, T = TrackThemes.get(item.theme);
      g.textBaseline = "top";
      g.fillStyle = COL.chipText; g.font = "bold 24px system-ui, sans-serif"; g.fillText(item.name, X, 40, W);
      g.fillStyle = COL.text; g.font = "14px system-ui, sans-serif";
      g.fillText(deps.fmtKm(tr.total) + " · " + (st.turns != null ? st.turns : (preview.turns || []).length) + " corners · est lap " + deps.fmtLap(st.estLapS, "—", 1), X, 80, W);
      g.fillText((T && T.label) || item.theme, X, 102, W);
      g.fillStyle = COL.sel; g.font = "bold 12px system-ui, sans-serif"; g.fillText("APEX 26 · TRACK DESIGNER", X, 140, W);
      g.fillStyle = COL.text; g.font = "11px ui-monospace, monospace";
      const lines = wrapUrl(g, url, W);
      lines.forEach((l, k) => g.fillText(l, X, CARD_H - 24 - (lines.length - k) * 15));
      return { canvas: c, url, title: item.name, name: deps.fileStem(item) + "-card.png" };
    }
    /** CARD: the OS share sheet with the PNG and the full link where the browser
     *  can share files (canShare({files})), else the file is saved. A dismissed
     *  sheet (AbortError) is the player's choice — no fallback, no message.
     *  Re-entry while a draw/share is in flight is refused (double-click used to
     *  fire two downloads). */
    let busyCardSession = null;
    async function shareCard() {
      const started = deps.shareSession();
      if (busyCardSession === started) return false;
      busyCardSession = started;
      try {
        const card = await cardCanvas();
        if (!card || started !== deps.shareSession()) return false;
        let blob = null;
        try { blob = await deps.blobOf(card.canvas); } catch (e) {
          if (started === deps.shareSession()) deps.message("Could not draw the card: " + (e && e.message || e), true);
          return false;
        }
        if (started !== deps.shareSession()) return false;
        const nav = typeof navigator !== "undefined" ? navigator : null;
        const file = typeof File === "function" ? new File([blob], card.name, { type: "image/png" }) : null;
        if (file && nav && typeof nav.share === "function" && nav.canShare && nav.canShare({ files: [file] })) {
          try {
            await nav.share({ files: [file], title: card.title, text: card.url });
            if (started !== deps.shareSession()) return false;
            deps.message("Card shared"); Log.info("track", "designer card shared");
            return true;
          } catch (e) {
            if (started !== deps.shareSession() || (e && e.name === "AbortError")) return false;
            Log.info("track", "designer card share refused (" + (e && e.name || e) + ") — saving it instead");
          }
        }
        try {
          await deps.saveFile(blob, card.name);
          if (started !== deps.shareSession()) return false;
          deps.message("Card saved as " + card.name);
          return true;
        } catch (e) {
          if (started === deps.shareSession()) deps.message("Could not save the card: " + (e && e.message || e), true);
          return false;
        }
      } finally { if (busyCardSession === started) busyCardSession = null; }
    }
    return { cardCanvas, shareCard };
  }
  return { create };
})();
Object.freeze(DesignerShareCard);
