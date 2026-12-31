/* Apex 26 — the data hub's EXPORT tab (dev tool): gathers one fast-lap GPS trace per circuit from OpenF1 and downloads a ZIP of the traces JSON plus a labelled map PNG per circuit. */
const DataExport = (function () {
  "use strict";

  // Private archive codec: independent of hub instances, DOM and OpenF1.
  const CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let crc = -1;
    for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xff];
    return (crc ^ -1) >>> 0;
  }
  const DOS_TIME = 0, DOS_DATE = (1 << 5) | 1;   // 1980-01-01 00:00: date 0 would be month 0, day 0
  function makeZip(files) {  // files: [{name, data: Uint8Array}]
    const enc = new TextEncoder();
    const u16 = function (n) { return [n & 255, (n >>> 8) & 255]; };
    const u32 = function (n) { return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; };
    const parts = [], central = [];
    let offset = 0;
    files.forEach(function (f) {
      const nameB = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length;
      const local = [].concat(u32(0x04034b50), u16(20), u16(0), u16(0), u16(DOS_TIME), u16(DOS_DATE),
        u32(crc), u32(sz), u32(sz), u16(nameB.length), u16(0));
      parts.push(new Uint8Array(local), nameB, f.data);
      central.push({ nameB: nameB, crc: crc, sz: sz, offset: offset });
      offset += local.length + nameB.length + sz;
    });
    const cdStart = offset;
    const cd = [];
    central.forEach(function (c) {
      const hdr = [].concat(u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(DOS_TIME), u16(DOS_DATE),
        u32(c.crc), u32(c.sz), u32(c.sz), u16(c.nameB.length), u16(0), u16(0), u16(0), u16(0),
        u32(0), u32(c.offset));
      cd.push(new Uint8Array(hdr), c.nameB);
      offset += hdr.length + c.nameB.length;
    });
    const end = new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0),
      u16(central.length), u16(central.length), u32(offset - cdStart), u32(cdStart), u16(0)));
    return new Blob(parts.concat(cd, [end]), { type: "application/zip" });
  }

  function create(ctx) {
    const { el, clear } = ctx;
    const hubOpen = ctx.isOpen || function () { return true; };

    /* Runs in the browser (where OpenF1 is reachable) and downloads a JSON file.
       For each circuit of the chosen season it pulls ONE clean fast-lap location
       trace with timestamps covering both lap boundaries. The first fix is within
       two feed intervals of the start/finish crossing, so it estimates S/F — used offline to validate/correct each circuit's start
       line (s=0 / startFrac) against the game's centreline. */

    // stop: optional { on, wake: Set<fn> }; Cancel sets `on` and calls each
    // `wake` (#13141). A user stop is never retried as a foreign cancel and ends
    // the gather at the next checkpoint with the hub still open.
    // resume: optional { rows, onTrace } (#13447). `rows` are DataTraceStore.list
    // records: their circuits are not requested again. onTrace(key, row,
    // { meetingKey, testing }) runs per captured trace and never holds the gather;
    // a throw, a rejection or a false answer is logged as a failed save.
    function gatherStartLines(year, log, stop, resume) {
      const out = { year: year, generatedAt: new Date().toISOString(), circuits: {} };
      const GAP = 5000;
      const DRIVERS = 3;
      const userStop = function () { return !!(stop && stop.on); };

      // Cancel checkpoint: a gather must not keep hammering OpenF1 for ~10 min
      // after the hub is closed or Cancel is pressed. Checked around every pacing
      // sleep; a quick close-and-reopen that spans no checkpoint deliberately survives.
      function ck() {
        if (!hubOpen() || userStop()) {
          const e = new Error("cancelled"); e.cancelled = true; e.userStop = userStop(); throw e;
        }
      }
      // Cancel wakes a pending wait (90 s rate limit, 2 min missed pass) at
      // once instead of after it (#13141).
      function sleepCk(ms) {
        ck();
        return new Promise(function (resolve) {
          const id = setTimeout(done, ms);
          function done() { clearTimeout(id); if (stop) stop.wake.delete(done); resolve(); }
          if (stop) stop.wake.add(done);
        }).then(ck);
      }

      // F1API.cancelAll() is global: TELEMETRY's COMPARE abort, leaving WATCH
      // mid-load, any tab's own reset all reject THIS gather's request too.
      // While the hub is still open that cancel was not meant for the export:
      // retry the step (a cached answer makes the retry cheap). A closed hub
      // fails ck() and stops the gather as before.
      const FOREIGN_CANCEL_RETRIES = 3;
      function again(fn, what) {
        let left = FOREIGN_CANCEL_RETRIES;
        function run() {
          return fn().catch(function (e) {
            if (e && e.cancelled && hubOpen() && !userStop() && left-- > 0) {
              log("· " + what + " interrupted by another Data Hub tab — retrying");
              return sleepCk(1000).then(run);
            }
            throw e;
          });
        }
        return run();
      }

      // OpenF1 reuses circuit_short_name across Pre-Season Testing weekends
      // (and Testing vs the Bahrain GP: both "Sakhir"). One ZIP entry per
      // circuit: keep a Grand Prix lap over a testing one, and never spend a
      // second Testing fetch on a key we already hold.
      const testingKeys = Object.create(null);
      function isTestingMeeting(m) {
        return /test/i.test(String((m && m.name) || ""));
      }
      ((resume && resume.rows) || []).forEach(function (r) {
        if (!r || !r.key || !r.row) return;
        out.circuits[r.key] = r.row;
        if (r.testing) testingKeys[r.key] = true;
      });
      function saveTrace(key, m, testing) {
        if (!resume || !resume.onTrace) return;
        const failed = function (e) { log("· could not save " + key + (e ? ": " + (e.message || e) : "")); };
        try {
          Promise.resolve(resume.onTrace(key, out.circuits[key], { meetingKey: m.meetingKey, testing: testing }))
            .then(function (ok) { if (ok === false) failed(); }, failed);
        } catch (e) { failed(e); }
      }

      const HELD = "held";   // truthy: captured, and no request was made for it

      function tryMeeting(m, retrying) {
        const key = m.circuit || m.name;
        const have = Object.prototype.hasOwnProperty.call(out.circuits, key);
        const incomingTest = isTestingMeeting(m);
        if (have && (incomingTest || !testingKeys[key])) {
          log("· already have " + key);
          return Promise.resolve(HELD);
        }
        return F1API.sessionsForMeeting(m.meetingKey).then(function (ss) {
          const s = ss.find(function (x) { return /quali/i.test(x.name || ""); }) ||
                    ss.find(function (x) { return /race/i.test(x.name || ""); }) ||
                    ss[ss.length - 1];
          if (!s) { log("· no session: " + key); return false; }
          return sleepCk(2000).then(function () {
            return F1API.sessionDrivers(s.sessionKey);
          }).then(function (drv) {
            if (!drv || !drv.length) { log("· no drivers: " + key); return false; }
            const cand = drv.slice(0, DRIVERS);
            let dc = Promise.resolve(false);
            cand.forEach(function (d) {
              dc = dc.then(function (done) {
                if (done) return true;
                // 3 s before each laps request to stay within rate limit
                return sleepCk(3000).then(function () {
                  return F1API.fastestLap(s.sessionKey, d.num);
                }).then(function (fl) {
                  if (!fl || !fl.dateStart) return false;
                  const endISO = new Date(Date.parse(fl.dateStart) + (fl.lapDuration + 1) * 1000).toISOString();
                  // 3 s before location (large response — give the server breathing room)
                  return sleepCk(3000).then(function () {
                    return F1API.locationData(s.sessionKey, d.num, fl.dateStart, endISO);
                  }).then(function (loc) {
                    ck();
                    if (!loc || loc.length < 20) return false;
                    const startMs = Date.parse(fl.dateStart), endMs = startMs + fl.lapDuration * 1000;
                    loc = loc.filter(function (p) { return +p.date >= startMs && +p.date <= endMs; });
                    if (loc.length < 20) return false;
                    const cadence = [];
                    for (let i = 1; i < loc.length; i++) {
                      const dt = +loc[i].date - +loc[i - 1].date;
                      if (!(dt > 0)) return false;
                      cadence.push(dt);
                    }
                    cadence.sort(function (a, b) { return a - b; });
                    const tick = cadence[Math.floor(cadence.length / 2)];
                    // Use feed timestamps, independent of coordinate units or scale.
                    if (+loc[0].date - startMs > tick * 2 ||
                        endMs - +loc[loc.length - 1].date > tick * 2 ||
                        cadence[cadence.length - 1] > tick * 8) return false;
                    const step = Math.max(1, Math.floor(loc.length / 240));
                    const trace = loc.filter(function (_, i) { return i % step === 0; })
                                     .map(function (p) { return [Math.round(p.x), Math.round(p.y)]; });
                    out.circuits[key] = {
                      circuit: m.circuit, country: m.country, driver: d.code,
                      lapDur: fl.lapDuration, sf: trace[0], nLoc: loc.length, trace: trace
                    };
                    if (incomingTest) testingKeys[key] = true;
                    else delete testingKeys[key];
                    log("✓ " + key + "  pts=" + trace.length + " (" + (d.code || ("#" + d.num)) + ")");
                    saveTrace(key, m, incomingTest);
                    return true;
                  });
                }).catch(function (e) {
                  if (e && e.cancelled) throw e;
                  // A 429 here is the rate-limit path the outer catch waits 90 s
                  // for — swallowing it as "this driver failed" skipped the wait
                  // and only retried after the 2 min missed-circuits pass.
                  if (e && (e.status === 429 || /429/.test(String(e.message || "")))) throw e;
                  return false;
                });
              });
            });
            return dc.then(function (done) { if (!done) log("· no lap/loc: " + key); return done; });
          });
        }).catch(function (e) {
          if (e && e.cancelled) throw e;
          const msg = e && e.message || String(e);
          // On 429 wait 90 s then retry once — longer than OpenF1's sliding window
          if (!retrying && ((e && e.status === 429) || /429/.test(msg))) {
            log("· rate limited for " + key + " — waiting 90 s…");
            return sleepCk(90000).then(function () { return tryMeeting(m, true); });
          }
          log("· skip " + key + ": " + msg);
          return false;
        });
      }

      function pass(list) {
        let chain = Promise.resolve();
        const missed = [];
        list.forEach(function (m, i) {
          chain = chain.then(function () {
            log("Circuit " + (i + 1) + "/" + list.length + " · " + (m.circuit || m.name || "unknown"));
            return again(function () { return tryMeeting(m, false); }, m.circuit || m.name || "circuit")
              .then(function (ok) { if (!ok) missed.push(m); return ok; });
          }).then(function (ok) {
            if (i >= list.length - 1) return null;
            // A resumed run has nothing to pace after a circuit it already held.
            return resume && ok === HELD ? ck() : sleepCk(GAP);
          });
        });
        return chain.then(function () { return missed; });
      }

      return again(function () { return F1API.meetings(year); }, "meetings list").then(function (ms) {
        ck();
        log("meetings: " + ms.length + " — gathering (~10 min, paced to avoid rate limits)…");
        return pass(ms).then(function (missed) {
          if (!missed.length) return;
          log("retrying " + missed.length + " missed circuit(s) — waiting 2 min for rate limit to clear…");
          return sleepCk(120000).then(function () { return pass(missed); });
        });
      }).then(function () {
        ck();
        log("done — " + Object.keys(out.circuits).length + " circuits captured");
        return out;
      });
    }

    function safeName(s) { return String(s || "circuit").replace(/[^a-z0-9_-]+/gi, "_"); }

    function traceToPng(circ) {
      const t = circ.trace || [];
      const W = 560, H = 560, pad = 48;
      const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
      const g = cv.getContext("2d");
      g.fillStyle = "#0c0c12"; g.fillRect(0, 0, W, H);
      if (t.length < 2) { return canvasPng(cv); }
      let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
      t.forEach(function (p) {
        if (p[0] < minx) minx = p[0]; if (p[0] > maxx) maxx = p[0];
        if (p[1] < miny) miny = p[1]; if (p[1] > maxy) maxy = p[1];
      });
      const w = (maxx - minx) || 1, h = (maxy - miny) || 1;
      const sc = Math.min((W - 2 * pad) / w, (H - 2 * pad) / h);
      const X = function (x) { return pad + (x - minx) * sc; };
      const Y = function (y) { return H - (pad + (y - miny) * sc); };  // flip Y → north-up
      g.strokeStyle = "#4da3ff"; g.lineWidth = 3; g.lineJoin = "round"; g.beginPath();
      t.forEach(function (p, i) { const x = X(p[0]), y = Y(p[1]); if (i === 0) g.moveTo(x, y); else g.lineTo(x, y); });
      g.stroke();
      // initial-direction arrow (trace[0] → a few points along)
      const a = t[0], b = t[Math.min(10, t.length - 1)];
      g.strokeStyle = "#ffd54a"; g.lineWidth = 4; g.beginPath();
      g.moveTo(X(a[0]), Y(a[1])); g.lineTo(X(b[0]), Y(b[1])); g.stroke();
      // S/F marker at trace[0]
      g.fillStyle = "#e10600"; g.beginPath(); g.arc(X(a[0]), Y(a[1]), 8, 0, Math.PI * 2); g.fill();
      g.strokeStyle = "#fff"; g.lineWidth = 2; g.stroke();
      g.fillStyle = "#fff"; g.font = "bold 18px sans-serif";
      g.fillText((circ.circuit || "?") + "  [" + (circ.driver || "") + "]", 14, 28);
      g.font = "13px sans-serif"; g.fillStyle = "#e10600"; g.fillText("● start/finish (lap start)", 14, H - 30);
      g.fillStyle = "#ffd54a"; g.fillText("→ initial direction", 14, H - 12);
      return canvasPng(cv);
    }
    function canvasPng(cv) {
      return new Promise(function (res) {
        cv.toBlob(function (blob) {
          if (!blob) { res(new Uint8Array(0)); return; }
          // A rejection here (detached buffer, OOM) must not hang the ZIP chain —
          // that leaves `running` true and kills Download for the whole session.
          blob.arrayBuffer().then(function (ab) { res(new Uint8Array(ab)); },
                                  function () { res(new Uint8Array(0)); });
        }, "image/png");
      });
    }

    function loadExport() {
      const wrap = el("div", "dh-export");
      wrap.appendChild(el("div", "dh-export-note",
        "Pulls one fast-lap GPS trace per circuit from OpenF1 (runs in your browser). " +
        "The lap starts at the start/finish line, so it captures where each start/finish really is. " +
        "Pick a season, press Gather (about 10 minutes, paced so the feed is not overloaded), then Download a ZIP " +
        "of the traces and a labelled map per circuit. Keep Data Hub open while it gathers."));

      const yearRow = el("div", "dh-pick-years");
      const years = DataTabUtils.openf1Years();
      const sel = { year: years[0] };
      years.forEach(function (y) {
        const b = el("button", "dh-pill" + (y === sel.year ? " active" : ""), String(y));
        b.addEventListener("click", function () {
          sel.year = y;
          paintButtons();
          for (let i = 0; i < yearRow.children.length; i++)
            yearRow.children[i].classList.toggle("active", yearRow.children[i] === b);
        });
        yearRow.appendChild(b);
      });
      wrap.appendChild(yearRow);

      const row = el("div", "dh-export-row");
      const gatherBtn = el("button", "dh-pill active", "Gather");
      const dlBtn = el("button", "dh-pill", "Download");
      gatherBtn.setAttribute("data-aria-action", "");
      dlBtn.setAttribute("data-aria-action", "");
      dlBtn.disabled = true;
      // #13141: the ~10 min gather's own stop; live only while a gather runs.
      const cancelBtn = el("button", "dh-pill", "Cancel");
      cancelBtn.setAttribute("data-aria-action", "");
      cancelBtn.disabled = true;
      row.appendChild(gatherBtn);
      row.appendChild(dlBtn);
      row.appendChild(cancelBtn);
      wrap.appendChild(row);

      const status = el("div", "dh-export-status",
        "Not gathered yet. Choose a season, press Gather, and keep Data Hub open for about 10 minutes. Download unlocks when gathering completes.");
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      wrap.appendChild(status);

      let result = null, running = false, stop = null;
      const logs = [];
      // #15793: each button names its year. Download keeps the GATHERED one, whatever pill is picked since.
      let gathering = null, zipping = false;
      function paintButtons() {
        gatherBtn.textContent = gathering ? "Gathering " + gathering + "…" : "Gather " + sel.year;
        dlBtn.textContent = zipping ? "Zipping…" : result ? "Download " + result.year : "Download";
      }
      paintButtons();
      const log = function (m) { logs.push(String(m)); status.textContent = logs.slice(-200).join("\n"); status.scrollTop = status.scrollHeight; };

      gatherBtn.addEventListener("click", function () {
        if (running) return;
        running = true; stop = { on: false, wake: new Set() }; result = null; dlBtn.disabled = true; logs.length = 0;
        gathering = sel.year; paintButtons();
        cancelBtn.disabled = false;
        log("Gathering " + sel.year + " — this can take ~10 min…");
        Log.info("data", "export gather " + sel.year);
        gatherStartLines(sel.year, log, stop).then(function (res) {
          result = res; dlBtn.disabled = false; paintButtons();
          log("Ready to download.");
          Log.info("data", "export gather done");
        }).catch(function (e) {
          if (e && e.cancelled) {
            log(e.userStop ? "Cancelled — press Gather to start again."
              : hubOpen() ? "Stopped — another Data Hub tab kept cancelling requests. Press Gather to try again."
              : "Cancelled — data hub closed.");
            Log.info("data", "export gather cancelled");
            return;
          }
          log("ERROR: " + (e && e.message || e));
          Log.warn("data", "export gather fail");
        }).then(function () { running = false; cancelBtn.disabled = true; gathering = null; paintButtons(); });
      });

      cancelBtn.addEventListener("click", function () {
        if (!running || !stop || stop.on) return;
        stop.on = true; cancelBtn.disabled = true;
        log("Cancelling — stops after the request in flight…");
        Array.from(stop.wake).forEach(function (fn) { fn(); });
      });


      dlBtn.addEventListener("click", function () {
        if (!result || running) return;
        running = true; dlBtn.disabled = true; zipping = true; paintButtons();
        const enc = new TextEncoder();
        const json = JSON.stringify(result, null, 1);
        // The GATHERED year: the pill may have moved since.
        const files = [{ name: "startlines-" + result.year + ".json", data: enc.encode(json) }];
        const keys = Object.keys(result.circuits);
        log("rendering " + keys.length + " circuit map image(s)…");
        let chain = Promise.resolve();
        keys.forEach(function (k) {
          chain = chain.then(function () {
            return traceToPng(result.circuits[k]).then(function (png) {
              if (png && png.length) files.push({ name: "img/" + safeName(k) + ".png", data: png });
            });
          });
        });
        chain.then(async function () {
          const zip = makeZip(files);
          await DataTabUtils.saveBlob(zip, "apex-startlines-" + result.year + ".zip");
          log("Downloaded apex-startlines-" + result.year + ".zip — " + files.length +
              " file(s), " + Math.round(zip.size / 1024) + " KB");
        }).catch(function (e) {
          log("ZIP ERROR: " + (e && e.message || e));
        }).then(function () { running = false; dlBtn.disabled = false; zipping = false; paintButtons(); });
      });

      return Promise.resolve(wrap);
    }

    // gatherStartLines is exposed so unit tests can drive the OpenF1 gather
    // path with a mocked F1API (no real network, no DOM Gather click).
    return { loadExport, gatherStartLines };
  }

  return { create };
})();
Object.freeze(DataExport);
