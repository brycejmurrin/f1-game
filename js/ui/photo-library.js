"use strict";
/* PhotoLibrary — the device photo album and file hand-off behind Photo Studio (#7923 m6, carved out
 * of js/ui/photo-studio-ui.js). The lazy Studio UI reads its image composition and export functions at call time.
 * IndexedDB `apex26.photoLibrary` holds at most LIMIT photos, newest first. Only "get" reads photo blobs;
 * only "background" reads a row's menu-background data URL. */
const PhotoLibrary = (function () {
const DB = "apex26.photoLibrary", LIMIT = 6, OPEN_MS = 12000;
function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("Photo storage unavailable")); return; }
    const req = indexedDB.open(DB, 1);
    let abandoned = false, settled = false, timer = null;
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      fn();
    };
    req.onupgradeneeded = () => req.result.createObjectStore("photos", { keyPath: "id" });
    req.onerror = () => finish(() => reject(req.error || new Error("Photo storage unavailable")));
    req.onsuccess = () => {
      if (abandoned || settled) { try { req.result.close(); } catch (_) { /* already closed */ } return; }
      finish(() => resolve(req.result));
    };
    req.onblocked = () => { abandoned = true; finish(() => reject(new Error("Close another game tab to open photo storage"))); };
    timer = setTimeout(() => { abandoned = true; finish(() => reject(new Error("Photo storage unavailable"))); }, OPEN_MS);
  });
}
// Both views show the same newest-first order used when a full album evicts its last row.
function newestPhotoFirst(a, b) { return b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0); }
// A failed write may precede the first successful read of the device album.
// Place visit-only photos after that durable history, in their save order, once.
function orderVisitPhotos(stored, session) {
  let latest = stored.reduce((at, p) => Math.max(at, p.at), 0);
  for (let i = session.length - 1; i >= 0; i--) {
    const p = session[i];
    if (p.needsOrder) { p.at = Math.max(p.at, latest + 1); delete p.needsOrder; }
    latest = Math.max(latest, p.at);
  }
  return latest;
}
// The photos one more save would lose: the rows a full store prunes, newest first, then a
// visit-only photo it pushes off the album. A stored photo that only scrolls off is kept.
function leaving(stored, session) {
  const rest = (rows) => rows.sort(newestPhotoFirst).slice(LIMIT - 1);
  return rest(stored.slice()).concat(rest(stored.concat(session)).slice(0, 1).filter((p) => session.includes(p)));
}
async function library(action, value, session) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("photos", action === "list" || action === "get" || action === "background" ? "readonly" : "readwrite"), store = tx.objectStore("photos");
      let result = null, failure = null;
      // A cursor projects each row WITHOUT its blob or background (up to ~4.5 MB a photo); "get" / "background" read one field.
      const rows = [];
      const req = action === "delete" ? store.delete(value) : action === "get" || action === "background" ? store.get(value) : store.openCursor();
      req.onsuccess = () => {
        if (action === "delete") return;
        if (action === "get") { result = req.result ? req.result.blob || null : null; return; }
        if (action === "background") { result = req.result ? req.result.background || null : null; return; }
        const cur = req.result;
        if (cur) {
          const { blob, background, ...fields } = cur.value;
          rows.push(action === "list" ? fields : { id: fields.id, at: fields.at });
          cur.continue();
          return;
        }
        const latest = orderVisitPhotos(rows, session);
        if (action === "list") { result = rows; return; }
        // Queue every mutation in this active request callback. Readwrite
        // transactions on the same store serialize across tabs; an await here
        // would let this transaction become inactive and lose that isolation.
        try {
          const photos = rows.filter((p) => p.id !== value.id).sort(newestPhotoFirst);
          // Commit order decides which photos to keep, even if the device clock moved backward.
          const at = Math.max(value.at, latest + 1);
          for (const old of photos.slice(LIMIT - 1)) store.delete(old.id);
          const put = store.put({ ...value, at }); put.onsuccess = () => { result = put.result; };
        } catch (e) { failure = e; tx.abort(); }
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = (e) => { failure = failure || (e && e.target && e.target.error) || tx.error; };
      // Reject only once abort has finished rolling back the whole write.
      tx.onabort = () => reject(failure || tx.error || new Error("Photo storage is full or unavailable"));
    });
  } finally { db.close(); }
}
// What SAVE asks over a full album (#16435): the ids it would lose, "" with room, and the line that names them.
async function fullAlbum(session, retryId) {
  const stored = await library("list", null, session).catch(() => []);
  const gone = leaving(stored, session.filter((p) => p.id !== retryId)), more = gone.length - 1;
  return { ids: gone.map((p) => p.id).join(), text: gone.length ? "My Photos is full. Saving removes “" + text(gone[0].title || "Photo", 40)
    + "”" + (more ? " and " + more + " more" : "") + ". Tap again to save." : "" };
}
// The album other screens list: previews only, never the full picture (albumImage reads that by id).
async function album(session) {
  let photos;
  try { photos = await library("list", null, session); } catch (e) { if (!session.length) throw e; photos = []; }
  const seen = new Set();
  return photos.concat(session).sort(newestPhotoFirst)
    .filter((p) => { if (seen.has(p.id)) return false; seen.add(p.id); return /^data:image\/(jpeg|png);base64,/.test(p.thumb || "") && p.thumb.length < 240000; })
    .slice(0, LIMIT).map((p) => Object.freeze({ id: String(p.id), title: PhotoStudio.text(p.title || "Photo"), thumb: p.thumb, ...(p.aspect && { aspect: p.aspect }), at: +p.at || 0 }));
}
// The full picture behind an album row, null when it is gone.
async function albumImage(id, session) {
  const visit = session.find((p) => p.id === id);
  return visit ? visit.background : library("background", id);
}
function blobOf(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    try { canvas.toBlob((b) => b ? resolve(b) : reject(new Error("The image could not be encoded")), type || "image/png", quality); }
    catch (e) { reject(e); }
  });
}
async function download(blob, name) {
  if (typeof NativeDownload !== "undefined" && NativeDownload.viable()) {
    await NativeDownload.saveBlob(blob, name);
    return;
  }
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
// Composed canvases and encoded versions of the same capture.
const text = (v, max) => String(v || "").replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, max);
function copyCapture(source, maxEdge) {
  const scale = Math.min(1, maxEdge / source.width, maxEdge / source.height);
  if (scale === 1 && source.tagName === "CANVAS") return source;
  const copy = document.createElement("canvas");
  copy.width = Math.max(1, Math.round(source.width * scale)); copy.height = Math.max(1, Math.round(source.height * scale));
  copy.getContext("2d").drawImage(source, 0, 0, copy.width, copy.height);
  return copy;
}
function compose(source, opts) {
  const box = PhotoStudio.crop(source.width, source.height, opts.aspect), scale = Math.min(1, opts.maxEdge / box.width, opts.maxEdge / box.height), out = document.createElement("canvas");
  out.width = Math.round(box.width * scale); out.height = Math.round(box.height * scale);
  const ctx = out.getContext("2d"); if (!ctx) throw new Error("Image composition is unavailable");
  ctx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, out.width, out.height);
  if (opts.postcard) {
    const h = Math.max(54, out.height * 0.11), pad = Math.max(16, out.width * 0.025);
    ctx.fillStyle = "rgba(12,12,20,0.9)"; ctx.fillRect(0, out.height - h, out.width, h);
    ctx.fillStyle = "#f6f6f9"; ctx.font = "bold " + Math.round(h * 0.32) + "px sans-serif";
    ctx.fillText("APEX 26 · " + text(opts.metadata.title, 70), pad, out.height - h * 0.5, out.width - pad * 2);
    ctx.font = Math.round(h * 0.22) + "px sans-serif";
    ctx.fillText(text(opts.metadata.subtitle, 90), pad, out.height - h * 0.18, out.width - pad * 2);
  }
  return out;
}
// Consume a sampled frame and flush the averaged RGB only on the last sample.
function accumulate(src, out, ctx, sums, count, final) {
  ctx.drawImage(src, 0, 0, out.width, out.height);
  src.width = src.height = 0;
  const image = ctx.getImageData(0, 0, out.width, out.height), rgba = image.data;
  for (let a = 0, b = 0; a < rgba.length; a += 4) {
    for (let c = 0; c < 3; c++, b++) {
      sums[b] += rgba[a + c];
      if (final) rgba[a + c] = sums[b] / count;
    }
  }
  if (final) ctx.putImageData(image, 0, 0);
}
function captureCanvas(pixels, scene) {
  const source = pixels || scene;
  if (!source?.width || !source.height) throw new Error("No rendered scene is ready");
  const canvas = document.createElement("canvas");
  canvas.width = source.width; canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image composition is unavailable");
  if (pixels) {
    const image = ctx.createImageData(pixels.width, pixels.height);
    image.data.set(pixels.data);
    ctx.putImageData(image, 0, 0);
  } else ctx.drawImage(scene, 0, 0);
  return canvas;
}
function thumbnail(canvas, maxWidth = 640, maxHeight = 360, quality = 0.7) {
  const thumb = document.createElement("canvas"), scale = Math.min(1, maxWidth / canvas.width, maxHeight / canvas.height);
  thumb.width = Math.max(1, Math.round(canvas.width * scale)); thumb.height = Math.max(1, Math.round(canvas.height * scale));
  thumb.getContext("2d").drawImage(canvas, 0, 0, thumb.width, thumb.height);
  const url = thumb.toDataURL("image/jpeg", quality);
  thumb.width = 0; thumb.height = 0;   // release the backing store now (iOS counts canvas memory; homeImage loops)
  return url;
}
// Only scan on an explicit save. Count every key and value as UTF-16, including
// other apps on this origin. At 2M code units a 5 MB store retains at least
// 1 MB for progress. Smaller or blocked stores can still refuse the write.
// Read: trackPhoto(track) → bool. Write: true, or why the old image is kept (#12913):
// "circuits" (other circuit stills hold the 1M collection), "storage" (the origin
// budget or the device quota), "encode" (no step encodes a JPEG within 84000 chars).
// A 3x phone canvas (2556×1179) steps down until it fits; 84000 matches showStill's cap.
const TRACK_STEPS = [[1280, 0.76], [960, 0.76], [720, 0.72], [640, 0.7], [480, 0.66], [360, 0.6]];
function trackPhoto(track, canvas) {
  const prefix = PhotoStudio.TRACK_PHOTO, trackPhotoKey = prefix + track.id;
  if (canvas === undefined) { try { return !!localStorage.getItem(trackPhotoKey); } catch (_) { return false; } }
  if (!canvas) { try { localStorage.removeItem(trackPhotoKey); return true; } catch (_) { return "storage"; } }
  let available = 2000000 - trackPhotoKey.length, collection = 1000000, smallest = Infinity;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k === null || k === trackPhotoKey) continue;
      const length = localStorage.getItem(k)?.length || 0;
      available -= k.length + length;
      if (k.startsWith(prefix)) collection -= length;
    }
  } catch (_) { return "storage"; }
  const room = Math.min(available, collection, 84000);
  for (const [edge, quality] of TRACK_STEPS) {
    let image;
    // An iOS canvas-memory throw at a large step leaves the smaller steps to try.
    try { image = thumbnail(canvas, edge, edge, quality); } catch (_) { continue; }
    if (!image.startsWith("data:image/jpeg;base64,")) continue;
    smallest = Math.min(smallest, image.length);
    if (image.length > room) continue;
    // Atomic and best effort. A cosmetic write must never evict caches or
    // enter GameStore's save retry queue and bypass the size check later.
    try { localStorage.setItem(trackPhotoKey, image); } catch (_) { return "storage"; }
    return true;
  }
  if (smallest > 84000) return "encode";
  // Restoring every other circuit still frees its share of both budgets.
  return collection < smallest && available + (1000000 - collection) >= smallest ? "circuits" : "storage";
}
function homeImage(canvas) {
  // One selected image lives in localStorage. Bound the encoded size as well as the dimensions.
  let edge = Math.min(3840, Math.max(canvas.width, canvas.height));
  while (edge > 640) {
    const image = thumbnail(canvas, edge, edge, 0.9);
    if (image.length < 1.5e6) return image;
    edge = Math.floor(edge * 0.75);
  }
  return thumbnail(canvas);
}
async function contactSheet(times, seek, cancelled, readFrame) {
  const out = document.createElement("canvas"); out.width = 1536; out.height = 342;
  const ctx = out.getContext("2d"); if (!ctx) throw new Error("Image composition is unavailable");
  for (let i = 0; i < times.length; i++) {
    if (cancelled()) throw new Error("Contact sheet cancelled");
    seek(times[i]); const image = await readFrame();
    if (cancelled()) throw new Error("Contact sheet cancelled");
    const box = PhotoStudio.crop(image.width, image.height, "wide");
    ctx.drawImage(image, box.x, box.y, box.width, box.height, i * 512, 0, 512, 288);
    ctx.fillStyle = "#0c0c14"; ctx.fillRect(i * 512, 288, 512, 54); ctx.fillStyle = "#f6f6f9"; ctx.font = "18px sans-serif";
    ctx.fillText(["BEFORE", "MOMENT", "AFTER"][i] + " · " + times[i].toFixed(2) + "s", i * 512 + 16, 322);
  }
  const blob = await blobOf(out); if (cancelled()) throw new Error("Contact sheet cancelled");
  await download(blob, "apex26-replay-moment.png"); return true;
}
// `retryId`: the visit-only copy an earlier try of this same capture left, replaced by this one.
async function saveCapture(canvas, title, aspect, session, retryId) {
  const blob = await blobOf(canvas, "image/jpeg", 0.88);
  if (blob.size > 3 * 1024 * 1024) throw new Error("This photo is too large. Download the PNG instead");
  const at = Date.now(), id = at + "-" + Math.random().toString(36).slice(2, 7);
  const entry = { id, at, title, blob, background: homeImage(canvas), aspect, thumb: thumbnail(canvas) };
  const dropRetry = () => { const i = session.findIndex((p) => p.id === retryId); if (i >= 0) session.splice(i, 1); };
  try { await library("save", entry, session); dropRetry(); return { id, durable: true }; }
  catch (_) {
    dropRetry();
    session.unshift({ ...entry, at: Math.max(entry.at, session.length ? session[0].at + 1 : 0), needsOrder: true });
    session.splice(LIMIT);
    return { id, durable: false };
  }
}
// Hammersley points at the centres of equally spaced strata on both axes.
// Every prefix used here is a power of two, with a zero-mean pixel offset.
function capturePass(count) {
  let projection, view, width, height;
  return {
    index: 0, draws: 0, pump: false, garageTime: null,
    project(p, v, w, h) {
      if (!projection) {
        projection = p.slice(); view = v.slice(); width = w; height = h;
      }
      if (!w || !h || w !== width || h !== height) throw new Error("The scene size changed during capture");
      let reversed = 0;
      for (let bit = 1; bit < count; bit *= 2) reversed = reversed * 2 + ((this.index & bit) ? 1 : 0);
      p.set(projection); v.set(view);
      p[8] += (2 * (this.index + 0.5) / count - 1) / w;
      p[9] += (2 * (reversed + 0.5) / count - 1) / h;
      this.draws++;
    },
  };
}
return Object.freeze({ LIMIT, newestPhotoFirst, orderVisitPhotos, leaving, library, fullAlbum, album, albumImage, blobOf, download, copyCapture, compose, accumulate, captureCanvas, thumbnail, trackPhoto, homeImage, saveCapture, contactSheet, capturePass });
})();
Object.freeze(PhotoLibrary);
