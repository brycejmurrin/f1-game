"use strict";
/* PhotoLibrary — the device photo album and file hand-off behind Photo Studio (#7923 m6, carved out
 * of js/ui/photo-studio-ui.js). LAZY_UI_PRESETS, evaluated before PhotoStudioBody, which destructures
 * it at eval. IndexedDB `apex26.photoLibrary` holds at most LIMIT photos, newest first; a cursor
 * lists rows without their blobs, and only "get" reads one. No DOM beyond the download anchor. */
const PhotoLibrary = (function () {
const DB = "apex26.photoLibrary", LIMIT = 6;
function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("Photo storage unavailable")); return; }
    const req = indexedDB.open(DB, 1); let abandoned = false;
    req.onupgradeneeded = () => req.result.createObjectStore("photos", { keyPath: "id" });
    req.onerror = () => reject(req.error || new Error("Photo storage unavailable"));
    req.onsuccess = () => { if (abandoned) req.result.close(); else resolve(req.result); };
    req.onblocked = () => { abandoned = true; reject(new Error("Close another game tab to open photo storage")); };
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
async function library(action, value, session) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("photos", action === "list" || action === "get" ? "readonly" : "readwrite"), store = tx.objectStore("photos");
      let result = null, failure = null;
      // A cursor projects each row WITHOUT its blob (up to 3 MB a photo); only DOWNLOAD ("get") reads one.
      const rows = [];
      const req = action === "delete" ? store.delete(value) : action === "get" ? store.get(value) : store.openCursor();
      req.onsuccess = () => {
        if (action === "delete") return;
        if (action === "get") { result = req.result ? req.result.blob || null : null; return; }
        const cur = req.result;
        if (cur) {
          const { blob, ...fields } = cur.value;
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
return Object.freeze({ LIMIT, newestPhotoFirst, orderVisitPhotos, library, blobOf, download });
})();
Object.freeze(PhotoLibrary);
