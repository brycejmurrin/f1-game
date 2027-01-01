/* Apex 26 — optional lap context, retained separately from interpolated display samples. */
const DataTelemetryContext = (function () {
  "use strict";
  const number = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
  const at = (r) => Date.parse(r && r.date);
  const rows = (r) => Array.isArray(r) ? r : [];
  function ordered(list, project) {
    const points = [];
    for (const row of rows(list)) {
      const date = at(row);
      if (!Number.isFinite(date)) continue;
      const point = project ? project(row, date) : { row, date };
      if (point) points.push(point);
    }
    return points.sort((a, b) => a.date - b.date);
  }
  function query(endpoint, params, ttl) {
    const q = Object.keys(params).map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(params[k])).join("&");
    const url = F1API.OPENF1 + "/" + endpoint + "?" + q;
    return Promise.resolve().then(() => F1API.request(url, ttl)).then((data) => ({ status: "available", url, rows: rows(data) }),
      (error) => ({ status: error && error.cancelled ? "cancelled" : "unavailable", url, rows: [] }));
  }
  function quality(samples, start, end) {
    const dates = (samples || []).map((r) => +r.date).filter(Number.isFinite).sort((a, b) => a - b);
    const gaps = dates.slice(1).map((d, i) => (d - dates[i]) / 1000).sort((a, b) => a - b);
    return { samples: dates.length, maxGapSeconds: gaps.length ? gaps[gaps.length - 1] : null,
      medianGapSeconds: gaps.length ? gaps[Math.floor(gaps.length / 2)] : null,
      bracketsLap: dates.length > 1 ? dates[0] <= start && dates[dates.length - 1] >= end : false };
  }
  function summarize(tel, sources) {
    const lap = tel.lap, start = DataTelemetryModel.lapStartMs(lap), end = start + lap.lapDuration * 1000;
    const stints = sources.stints.rows.filter((r) => number(r.driver_number) === tel.d.num &&
      number(r.lap_start) !== null && number(r.lap_end) !== null && lap.lapNumber >= +r.lap_start && lap.lapNumber <= +r.lap_end);
    const stint = stints.length === 1 ? stints[0] : null;
    const weather = ordered(sources.weather.rows), previous = weather.filter((p) => p.date <= start).pop();
    const events = ordered(sources.raceControl.rows);
    // Keep pre-lap messages for flag-state interpretation and post-lap deletions.
    // Absence of a message is never a claim that the lap was clean.
    const deleted = events.filter(({ row: r }) => number(r.driver_number) === tel.d.num && number(r.lap_number) === lap.lapNumber &&
      /DELETED|REINSTATED/i.test(r.message || ""));
    const finalDeletion = deleted.length ? /DELETED/i.test(deleted[deleted.length - 1].row.message) : null;
    const during = (points) => points.filter((p) => p.date >= start && p.date <= end).map((p) => p.row);
    const sectors = [lap.s1, lap.s2, lap.s3];
    return { tyre: stint ? { compound: stint.compound || null, ageAtStintStart: number(stint.tyre_age_at_start),
      lapsSinceStintStart: lap.lapNumber - Number(stint.lap_start), stint: number(stint.stint_number) } : null,
      weatherAtStart: previous ? previous.row : null, weatherAgeSeconds: previous ? (start - previous.date) / 1000 : null,
      weatherDuringLap: during(weather),
      eventsDuringLap: during(events),
      deletionReported: finalDeletion,
      sectorSumErrorSeconds: sectors.every((s) => number(s) !== null) ? sectors.reduce((a, b) => a + b, 0) - lap.lapDuration : null,
      speedTraps: { sector1: lap.i1Speed ?? null, sector2: lap.i2Speed ?? null, speedTrap: lap.stSpeed ?? null },
      carQuality: quality(tel.nativeCar || tel.car, start, end), locationQuality: quality(tel.nativeLoc || tel.loc, start, end),
      traffic: traffic(tel, sources.traffic.rows, start, end),
      lapValidity: "Not certified: timing consistency and messages do not validate lateral position or clean running." };
  }
  function traffic(tel, data, start, end) {
    // The all-driver location feed can contain thousands of ISO timestamps.
    // Parse each once before sorting, and keep feed order for equal times.
    const groups = {};
    const points = ordered(data, (r, date) => {
      const id = number(r.driver_number), x = number(r.x), y = number(r.y);
      if (id === null || x === null || y === null || (x === 0 && y === 0)) return null;
      return { id, date, x, y };
    });
    for (const p of points) (groups[p.id] ||= []).push(p);
    const own = groups[tel.d.num] || [], observations = [], drivers = Object.keys(groups);
    for (const a of own) {
      if (a.date < start || a.date > end) continue;
      let best = null;
      for (const id of drivers) {
        if (+id === tel.d.num) continue;
        const b = groups[id], lo = DataTelemetryModel.bracket(0, b.length, (m) => b[m].date < a.date);
        const near = [b[lo - 1], b[lo]].filter(Boolean).sort((u, v) => Math.abs(u.date - a.date) - Math.abs(v.date - a.date))[0];
        if (!near || Math.abs(near.date - a.date) > 500) continue;
        const distance = Math.hypot(a.x - near.x, a.y - near.y);
        if (!best || distance < best.distanceSourceUnits) best = { date: a.date, driverNumber: +id,
          distanceSourceUnits: distance, timestampSkewSeconds: Math.abs(near.date - a.date) / 1000 };
      }
      if (best) observations.push(best);
    }
    return { observations, interpretation: "Approximate map proximity in source units; not metres, racing order, tow or proof of interference." };
  }
  function load(tel) {
    const start = DataTelemetryModel.lapStartMs(tel.lap), end = start + tel.lap.lapDuration * 1000;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return Promise.reject(new Error("Lap timing unavailable"));
    const session = { session_key: tel.sessionKey }, driver = { ...session, driver_number: tel.d.num };
    // Cap TTL at time since lap end + 6 h (sessionTtl rule in api.js): an entry
    // written before that freeze is not served for a week just because read time
    // crossed the 6 h line (#16313).
    const sinceFrozen = Date.now() - (end + 21600000);
    const ttl = Math.max(60000, Math.min(604800000, sinceFrozen));
    const window = { ...session, "date>": new Date(start - 1500).toISOString(), "date<": new Date(end + 1500).toISOString() };
    const requests = {
      laps: query("laps", driver, ttl), stints: query("stints", driver, ttl), pits: query("pit", driver, ttl),
      weather: query("weather", session, ttl), raceControl: query("race_control", session, ttl),
      // All drivers, same UTC window; lap-relative comparison clocks cannot establish traffic.
      traffic: query("location", window, ttl)
    };
    const names = Object.keys(requests);
    return Promise.all(names.map((k) => requests[k])).then((values) => {
      const sources = {}; names.forEach((k, i) => { sources[k] = values[i]; });
      return { schemaVersion: 1, provider: "OpenF1", sessionKey: tel.sessionKey, driverNumber: tel.d.num,
        fetchedAt: new Date().toISOString(), sources, summary: summarize(tel, sources),
        unavailableChannels: ["steering", "lateralAcceleration", "yawRate", "brakePressure", "fuelMass", "ERSDeployment", "FastF1IsAccurate"] };
    });
  }
  // Six requests (one all-driver `location` window) per lane: started only when the panel
  // opens or the replay shows (#9471), counted so leaving the tab cancels them (pending()).
  let inflight = 0;
  function ensure(tel) {
    if (tel.contextPromise) return tel.contextPromise;
    inflight++;
    const p = tel.contextPromise = load(tel);
    // A cancelled source is not "unavailable": drop the cached result so a reopen refetches.
    const drop = () => { if (tel.contextPromise === p) tel.contextPromise = null; };
    p.then((c) => { if (Object.values(c.sources).some((s) => s.status === "cancelled")) drop(); }, drop).finally(() => { inflight--; });
    tel._onContext?.(p);
    return p;
  }
  function panel(tel, el) {
    const box = el("details", "dh-livecard"), title = el("summary", null, (tel.d.name || "#" + tel.d.num) + " · Lap context");
    box.appendChild(title);
    const content = el("div", "dh-live-sub", "Loading tyres, weather, timing, race-control and traffic context…"); box.appendChild(content);
    function line(text) { content.appendChild(el("p", null, text)); }
    box.addEventListener("toggle", () => { if (box.open) ensure(tel); });
    // One popup reuses the lane's contextPromise; a reopen builds fresh lanes, so ensure() requests again and
    // api-transport's per-URL response cache answers what it still holds.
    tel._onContext = (p) => p.then((context) => {
      tel.context = context;
      tel._replayRedraw?.();
      content.textContent = ""; const s = context.summary;
      line(s.tyre ? "Tyres: " + (s.tyre.compound || "unknown") + " · age at stint start: " + (s.tyre.ageAtStintStart ?? "unknown") +
        " laps · " + s.tyre.lapsSinceStintStart + " laps since stint start" : "Tyres: unavailable or ambiguous stint");
      const w = s.weatherAtStart;
      line(w ? "Weather at lap start: track " + (w.track_temperature ?? "unknown") + " °C · air " + (w.air_temperature ?? "unknown") +
        " °C · rainfall " + (w.rainfall ?? "unknown") + " · sample age " + Math.round(s.weatherAgeSeconds) + " s" : "Weather at lap start: unavailable");
      const during = s.weatherDuringLap || [];
      if (during.length) {
        const last = during[during.length - 1];
        line("In-lap weather: " + during.length + " samples · last track " + (last.track_temperature ?? "unknown") + " °C · rainfall " + (last.rainfall ?? "unknown"));
      } else line("In-lap weather: no in-lap samples");
      line("Timing: sector sum difference " + (s.sectorSumErrorSeconds === null ? "unavailable" : s.sectorSumErrorSeconds.toFixed(3) + " s") +
        " · deletion report: " + (s.deletionReported === null ? "unknown" : s.deletionReported ? "deleted" : "reinstated"));
      line("Speed traps (km/h): S1 " + (s.speedTraps.sector1 ?? "—") + " · S2 " + (s.speedTraps.sector2 ?? "—") + " · ST " + (s.speedTraps.speedTrap ?? "—"));
      line("Native car samples: " + s.carQuality.samples + " · largest gap " + (s.carQuality.maxGapSeconds ?? "unknown") + " s");
      line("Location samples: " + s.locationQuality.samples + " · largest gap " + (s.locationQuality.maxGapSeconds ?? "unknown") + " s");
      line("Traffic: " + s.traffic.observations.length + " approximate proximity observations. Map units, not metres or confirmed interference.");
      line("Race-control messages during lap: " + s.eventsDuringLap.length + ". Full session history is retained in the download; clean running is not certified.");
      s.eventsDuringLap.forEach((event) => line(event.date + " · " + (event.message || event.flag || "Event")));
      const missing = Object.keys(context.sources).filter((k) => context.sources[k].status !== "available");
      if (missing.length) line("Unavailable sources: " + missing.join(", "));
      const save = el("button", "dh-livebtn", "Download telemetry + context JSON"); save.type = "button"; content.appendChild(save);
      save.addEventListener("click", async function () {
        save.disabled = true;
        try {
          const blob = new Blob([JSON.stringify({ lap: tel.lap, car: tel.nativeCar || tel.car, location: tel.nativeLoc || tel.loc, context }, null, 2)], { type: "application/json" });
          const name = "apex-telemetry-" + tel.sessionKey + "-" + tel.d.num + ".json";
          await DataTabUtils.saveBlob(blob, name);
        } catch (error) { line("Download failed. Try again."); Log.warn("data", "telemetry context download failed", error); }
        finally { save.disabled = false; }
      });
    }, () => { content.textContent = "Lap context unavailable. Reopen telemetry to retry."; if (tel.contextPromise === p) tel.contextPromise = null; });
    if (tel.contextPromise) tel._onContext(tel.contextPromise);
    return box;
  }
  return { load, ensure, pending: () => inflight, summarize, quality, traffic, panel };
})();
Object.freeze(DataTelemetryContext);
