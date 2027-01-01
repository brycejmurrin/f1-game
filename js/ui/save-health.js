/* SaveHealth — on-demand measurements and cache-only cleanup. No permission prompts. */
const SaveHealth = (function () {
  "use strict";
  const CACHE_PREFIXES = ["apex26.api.", "apex26.realrace."];
  const mounted = new WeakMap();
  // The row's save family names the group (SaveSchemaRegistry SECTIONS, #6602 phase 3). The
  // LEGACY_GROUPS prefix rules answer only for a key no registry row knows (another build's key,
  // a load without the registry); equal on every registry key (save-sections-6602.test.mjs).
  const LEGACY_GROUPS = [[/^apex26\.career/, "Career saves"], [/^apex26\.season/, "Season saves"],
    [/^apex26\.(customTeam|customLogo|parts\.|setup\.|setupPresets\.|livery\.)/, "Garage work"],
    [/^apex26\.(ghost|inputGhost|ttlb\.)/, "Laps and ghosts"],
    [/^apex26\.(customTracks|customTrackDraft(?:Prev)?|trackDesigner|tracks\.)/, "Authored circuits"]];
  function category(key) {
    const f = typeof SaveSchemaRegistry !== "undefined" && SaveSchemaRegistry.family ? SaveSchemaRegistry.family(key) : null;
    if (f) return f.health;
    if (CACHE_PREFIXES.some((p) => key.startsWith(p))) return "Downloaded response caches";
    for (const [re, name] of LEGACY_GROUPS) if (re.test(key)) return name;
    return "Other settings and data";
  }
  // Dates follow the GAME's language (I18n), never the browser's default locale (#6900).
  const STAMP_FORMAT = { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" };
  function stamp(at) {
    const d = new Date(at);
    if (typeof I18n !== "undefined" && I18n.date) { try { return I18n.date(d, STAMP_FORMAT); } catch (_) { /* fall through */ } }
    return d.toLocaleString("en");
  }
  function dependencies(opts) {
    opts = opts || {};
    // Accessing the browser's storage properties can itself throw (denied
    // origin / storage policy), before any getItem or estimate call happens.
    const safe = (read) => { try { return read(); } catch (_) { return null; } };
    return { store: opts.store || (typeof GameStore !== "undefined" && GameStore.store),
      disk: safe(() => opts.localStorage || (typeof localStorage !== "undefined" && localStorage)),
      storage: safe(() => opts.storage || (typeof navigator !== "undefined" && navigator.storage)) };
  }
  async function inspect(opts) {
    const { store, disk, storage } = dependencies(opts), groups = new Map();
    const history = opts && opts.restorePoints || (typeof CareerRestorePoints !== "undefined" && CareerRestorePoints);
    const report = { history: history && history.health ? history.health() : [], ok: true, localBytes: 0, categories: [], estimate: null, estimateUnavailable: false,
      failed: store && store.failedKeys ? store.failedKeys() : [], mirror: store && store.mirror ? {
        supported: store.mirror.supported, pending: store.mirror.pending, failed: store.mirror.failed,
        skipped: store.mirror.skipped || 0, authoredBytes: store.mirror.authoredBytes || 0,
        authoredKeys: store.mirror.authoredKeys || 0, limitReason: store.mirror.limitReason || null,
      } : null, policy: store && store.mirrorPolicy ? {
        rowBytes: store.mirrorPolicy.authoredRowBytes, totalBytes: store.mirrorPolicy.authoredTotalBytes,
        keys: store.mirrorPolicy.authoredKeys,
      } : null };
    try {
      if (!disk) throw new Error("unavailable");
      for (let i = 0; i < disk.length; i++) {
        const key = disk.key(i); if (!key || !key.startsWith("apex26.")) continue;
        const value = disk.getItem(key); if (value === null) continue;
        const bytes = (key.length + value.length) * 2, name = category(key), row = groups.get(name) || { name, keys: 0, bytes: 0 };
        row.keys++; row.bytes += bytes; groups.set(name, row); report.localBytes += bytes;
      }
      report.categories = [...groups.values()].sort((a, b) => b.bytes - a.bytes);
    } catch (_) { report.ok = false; report.reason = "local-storage-unavailable"; }
    if (storage && typeof storage.estimate === "function") {
      try {
        const e = await storage.estimate();
        if (Number.isFinite(e.usage) && Number.isFinite(e.quota)) report.estimate = { usage: e.usage, quota: e.quota };
        else report.estimateUnavailable = true;
      } catch (_) { report.estimateUnavailable = true; }
    } else report.estimateUnavailable = true;
    return report;
  }
  function cleanup(opts) {
    const { store, disk } = dependencies(opts);
    let removed = 0, failed = 0, bytes = 0;
    try {
      const keys = [];
      for (let i = 0; i < disk.length; i++) { const key = disk.key(i); if (key && CACHE_PREFIXES.some((p) => key.startsWith(p))) keys.push(key); }
      for (const key of keys) {
        const value = disk.getItem(key), size = (key.length + (value || "").length) * 2;
        try {
          if (store && store.rawDel ? !store.rawDel(key) : (disk.removeItem(key), false)) { failed++; continue; }
          removed++; bytes += size;
        } catch (_) { failed++; }
      }
    } catch (_) { return { ok: false, removed, failed: failed + 1, bytes }; }
    return { ok: failed === 0, removed, failed, bytes };
  }
  const size = (n) => (n / 1024).toFixed(1) + " KiB";
  function node(doc, tag, text) { const el = doc.createElement(tag); if (text !== undefined) el.textContent = text; return el; }
  // Busy, not native disabled: that blurs the pressed button (#14762). Handlers check isBusy().
  const setBusy = (b, on) => { if (on) b.setAttribute("aria-disabled", "true"); else b.removeAttribute("aria-disabled"); };
  const isBusy = (b) => b.getAttribute("aria-disabled") === "true";
  function mount(host, opts) {
    if (!host) return null;
    if (mounted.has(host)) { const h = mounted.get(host); if (h.root.parentNode === host && host.lastElementChild !== h.root) host.appendChild(h.root); return h; }
    opts = opts || {};
    const doc = host.ownerDocument || document, root = node(doc, "details"); root.className = "save-health";
    const toggle = node(doc, "summary", "STORAGE HEALTH & RESTORE POINTS"); toggle.className = "sel-chip";
    if (host.id === "pm-panel-files") toggle.id = "pm-files-health";
    const panel = node(doc, "div"); panel.className = "save-health-panel";
    const status = node(doc, "p"); status.setAttribute("role", "status");
    const measurements = node(doc, "div"), refresh = node(doc, "button", "REFRESH STORAGE REPORT"), clear = node(doc, "button", "CLEAR DOWNLOADED RESPONSE CACHES");
    for (const b of [refresh, clear]) { b.type = "button"; b.className = "sel-chip"; }
    let reportRevision = 0;
    async function update() {
      const revision = ++reportRevision; status.textContent = "Measuring storage…"; setBusy(refresh, true);
      try {
        const report = await inspect(opts);
        if (revision !== reportRevision) return;
        measurements.replaceChildren();
        measurements.appendChild(node(doc, "p", report.ok ? "Local game data: " + size(report.localBytes) + " (UTF-16 estimate)." : "Local storage could not be read."));
        for (const row of report.categories) measurements.appendChild(node(doc, "p", row.name + ": " + size(row.bytes) + " across " + row.keys + (row.keys === 1 ? " key." : " keys.")));
        measurements.appendChild(node(doc, "p", report.estimate ? "Whole origin estimate: " + size(report.estimate.usage) + " used of " + size(report.estimate.quota) + ". This includes IndexedDB and downloaded assets." : "Whole-origin usage estimate is unavailable in this browser."));
        if (report.mirror) {
          const m = report.mirror;
          measurements.appendChild(node(doc, "p", "Local mirror: " + (m.supported ? "available" : "unavailable") + "; " + m.pending + " queued, " + m.failed + " failed writes, " + m.skipped + " skipped by limits."));
          if (report.policy) measurements.appendChild(node(doc, "p", "Garage mirror: " + size(m.authoredBytes) + " / " + size(report.policy.totalBytes) + ", " + m.authoredKeys + " / " + report.policy.keys + " keys; each item at most " + size(report.policy.rowBytes) + "."));
        }
        if (report.failed.length) for (const f of report.failed) measurements.appendChild(node(doc, "p", "Not saved: " + f.key + " (" + f.reason + "). Use SAVE RETRY after making room."));
        else measurements.appendChild(node(doc, "p", "No failed primary writes are currently recorded."));
        for (const point of report.history) measurements.appendChild(node(doc, "p",
          (point.flavour === "myteam" ? "MY TEAM" : "DRIVER") + " SLOT " + (point.slot + 1) + " history: " +
          (point.state === "saved" ? "last restore point saved" : point.state === "saving" ? "capturing restore point" : "restore point unavailable (" + point.reason + ")") +
          " · " + stamp(point.at) + ". Primary save status is separate."));
        status.textContent = "Cleanup removes only downloaded response caches. Career saves, garage work, ghosts and authored circuits are kept.";
      } catch (_) {
        if (revision === reportRevision) status.textContent = "Storage report is unavailable. Try refreshing again.";
      } finally {
        if (revision === reportRevision) setBusy(refresh, false);
      }
    }
    root.addEventListener("toggle", () => { if (root.open) update(); });
    refresh.onclick = () => (isBusy(refresh) ? undefined : update());
    clear.onclick = async () => {
      if (isBusy(clear)) return;
      setBusy(clear, true);
      try {
        const result = cleanup(opts); await update();
        status.textContent = result.ok ? "Removed " + result.removed + (result.removed === 1 ? " downloaded cache entry (" : " downloaded cache entries (") + size(result.bytes) + " estimated). Save failures stay recorded until SAVE RETRY succeeds." : "Some caches could not be removed. Saves were kept.";
      } catch (_) { status.textContent = "Caches could not be removed. Saves were kept."; }
      finally { setBusy(clear, false); }
    };
    const history = node(doc, "div"); history.className = "save-health-history";
    history.appendChild(node(doc, "p", "Restore points are local history, captured at round completion and import. Clearing site data removes them too. Keep exported files as a separate backup."));
    const choice = node(doc, "select"); choice.setAttribute("aria-label", "Career slot for restore points");
    for (const f of ["driver", "myteam"]) for (let i = 0; i < 3; i++) { const o = node(doc, "option", (f === "driver" ? "DRIVER" : "MY TEAM") + " SLOT " + (i + 1)); o.value = f + "." + i; choice.appendChild(o); }
    const show = node(doc, "button", "VIEW RESTORE POINTS"); show.type = "button"; show.className = "sel-chip";
    const list = node(doc, "div"); let historyRevision = 0;
    // Mount before the first read. Keep the point buttons and confirmations outside the live region.
    const feedback = node(doc, "div"); feedback.setAttribute("aria-live", "polite");
    const enable = () => setBusy(show, false);
    choice.onchange = () => { historyRevision++; enable(); list.replaceChildren(); feedback.replaceChildren(); };
    show.onclick = async () => {
      if (isBusy(show)) return;
      const api = opts.restorePoints || (typeof CareerRestorePoints !== "undefined" && CareerRestorePoints);
      if (!api) { status.textContent = "Restore history is unavailable."; return; }
      const revision = ++historyRevision, parts = choice.value.split("."), f = parts[0], i = +parts[1];
      setBusy(show, true);
      feedback.replaceChildren();
      let result;
      try { result = await api.list(f, i); }
      catch (_) { result = { ok: false }; }
      if (revision !== historyRevision) return;
      enable();
      list.replaceChildren();
      if (!result.ok || !result.items.length) { feedback.appendChild(node(doc, "p", result.ok ? "No restore points for this slot yet." : "Restore history could not be read.")); return; }
      let previewRevision = 0;
      for (const item of result.items) {
        const b = node(doc, "button", stamp(item.at) + " · " + item.reason + " · " + item.summary.year + " round " + (item.summary.round + 1)); b.type = "button"; b.className = "sel-chip";
        b.onclick = async () => {
          const selected = ++previewRevision;
          const token = await api.preview(f, i, item.id);
          if (selected !== previewRevision || revision !== historyRevision || !list.contains(b)) return;
          if (!token.ok) { status.textContent = "Cannot preview restore: " + token.reason + "."; return; }
          const points = Array.from(list.children);
          const confirmation = node(doc, "div");
          confirmation.appendChild(node(doc, "p", "Replace this slot's current progress (" + (token.currentDamaged ? "damaged; it cannot be kept as a restore point" : token.current ? token.current.year + ", round " + (token.current.round + 1) : "empty") + ") with " + token.point.year + ", round " + (token.point.round + 1) + "?"));
          const accept = node(doc, "button", "RESTORE THIS POINT"), cancel = node(doc, "button", "CANCEL"); accept.type = cancel.type = "button"; accept.className = cancel.className = "sel-chip";
          accept.onclick = async () => {
            if (revision !== historyRevision || isBusy(accept)) return;
            setBusy(accept, true); cancel.disabled = choice.disabled = show.disabled = true;
            let r;
            try { r = await (opts.restore ? opts.restore(accept, () => api.restore(token)) : api.restore(token)); }
            catch (_) { r = { ok: false, durable: false, reason: "restore unavailable" }; }
            finally { choice.disabled = show.disabled = false; }
            if (revision !== historyRevision) return;
            const slot = (f === "myteam" ? "My Team" : "Driver") + " slot " + (i + 1);
            const saved = r.ok && r.durable;
            const partial = r.reason === "sheets-partial" && r.primaryDurable;
            const skipped = partial ? r.sheetsFailed.map(key => key.split(".").at(-1)).join(", ") : "";
            const message = saved ? slot + " restore saved. Reload to use it." :
              partial ? slot + " was saved. These setup changes could not be saved: " + skipped + ". Use Save Retry for the setup sheets or reload to use the saved career." :
              r.reason === "newer-version" ? slot + " was not changed. A newer version of the game saved this career. Reload to update the game, then try again." :
              slot + " restore could not be saved (" + (r.reason || "storage unavailable") + "). Keep this page open.";
            confirmation.replaceChildren(node(doc, "p", message));
            status.textContent = message;
            if (saved || partial) {
              const reload = node(doc, "button", "RELOAD SAVED CAREER"); reload.type = "button"; reload.className = "sel-chip";
              reload.onclick = () => location.reload(); confirmation.appendChild(reload); reload.focus();
            } else show.focus();
          };
          cancel.onclick = () => { list.replaceChildren(...points); b.focus(); };
          confirmation.append(accept, cancel); list.replaceChildren(confirmation); cancel.focus();
        };
        list.appendChild(b);
      }
    };
    history.append(choice, show, list, feedback); panel.append(status, measurements, refresh, clear, history); root.append(toggle, panel); host.appendChild(root);
    const handle = { root, refresh: update }; mounted.set(host, handle); return handle;
  }
  // category stays module-local (inspect grouping).
  return { inspect, cleanup, mount, stamp };
})();
Object.freeze(SaveHealth);
