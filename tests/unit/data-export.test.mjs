/* data-export.test.mjs — the Data Hub EXPORT zip, unzipped in Node.
 *
 * Gather runs the real F1API (api-transport + api) against the OpenF1 fixture
 * in tests/helpers/f1-api-mock.js. Download builds the hand-rolled ZIP. This
 * reads that archive back: file list, stored sizes, CRC-32 in both headers,
 * every JSON file's top-level shape, and an empty or failed feed.
 *
 * The gather paces itself with multi-second sleeps. The clock below fires
 * those timers in order and moves Date.now with them, so a 2-minute miss
 * retry does not wait on the wall clock. Fetch timeouts are cleared by
 * draining microtasks before the next timer fires.
 *
 * Run: node --test tests/unit/data-export.test.mjs
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { crc32 } from "node:zlib";
import { openF1Fixture } from "../helpers/f1-api-mock.js";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedNativeDownload } from "../helpers/seed-native-download.mjs";

const sources = (await Promise.all(
  ["api-transport.js", "api.js", "export.js"].map((name) =>
    readFile(new URL(`../../js/data/${name}`, import.meta.url), "utf8")),
)).join("\n");

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const EPOCH = Date.parse("2026-10-14T22:00:00.000Z");

function jsonResponse(body, status = 200) {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

function openF1Fetch(decide) {
  return async (url) => {
    const custom = decide ? decide(String(url)) : undefined;
    if (custom && custom.fail) {
      const error = new Error(custom.message || "HTTP " + (custom.status || 500));
      if (custom.status) error.status = custom.status;
      throw error;
    }
    if (custom && custom.status && custom.status !== 200) {
      return jsonResponse(custom.body ?? { detail: "failed" }, custom.status);
    }
    const body = custom && Object.prototype.hasOwnProperty.call(custom, "body")
      ? custom.body
      : openF1Fixture(url);
    return jsonResponse(body, 200);
  };
}

class El {
  constructor(tag, cls, text) {
    this.tagName = String(tag).toUpperCase();
    this.className = cls || "";
    this.textContent = text || "";
    this.children = [];
    this.disabled = false;
    this.on = {};
    const set = new Set(this.className.split(" ").filter(Boolean));
    this.classList = {
      toggle: (c, v) => (v ? set.add(c) : set.delete(c)),
      contains: (c) => set.has(c),
    };
  }
  appendChild(c) { this.children.push(c); return c; }
  setAttribute() {}
  addEventListener(type, fn) { this.on[type] = fn; }
  click() { if (this.on.click) this.on.click(); }
  remove() {}
}

function boot(fetchImpl, nativeDownload) {
  let now = EPOCH;
  let seq = 0;
  const timers = new Map();
  const store = new Map();
  let zipBlob = null;
  let downloadName = null;
  function Clock(...args) {
    const date = args.length ? new Date(...args) : new Date(now);
    Object.setPrototypeOf(date, Clock.prototype);
    return date;
  }
  Clock.prototype = Object.create(Date.prototype);
  Clock.prototype.constructor = Clock;
  Clock.now = () => now;
  Clock.parse = Date.parse;
  Clock.UTC = Date.UTC;

  const context = vm.createContext({
    console,
    Date: Clock,
    fetch: fetchImpl,
    AbortController,
    TextEncoder,
    Uint8Array,
    Uint32Array,
    Blob,
    NativeDownload: nativeDownload,
    setTimeout(fn, ms) {
      const id = ++seq;
      timers.set(id, { fn, at: now + (Number(ms) || 0) });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    localStorage: {
      get length() { return store.size; },
      key(i) { return [...store.keys()][i] ?? null; },
      getItem(k) { return store.has(k) ? store.get(k) : null; },
      setItem(k, v) { store.set(String(k), String(v)); },
      removeItem(k) { store.delete(k); },
    },
    URL: {
      createObjectURL(blob) { zipBlob = blob; return "blob:export"; },
      revokeObjectURL() {},
    },
    document: {
      body: {
        appendChild(node) { downloadName = node && node.download; },
      },
      createElement(tag) {
        if (tag === "canvas") {
          return {
            width: 0,
            height: 0,
            getContext: () => new Proxy({}, { get: () => () => {}, set: () => true }),
            toBlob(cb) { cb(new Blob([PNG], { type: "image/png" })); },
          };
        }
        return new El(tag);
      },
    },
  });
  seedLog(context);
  // export.js saves through DataTabUtils.saveBlob (js/data/tab-utils.js)
  seedNativeDownload(context);
  vm.runInContext(readFileSync(new URL("../../js/data/tab-utils.js", import.meta.url), "utf8") + ";globalThis.DataTabUtils=DataTabUtils", context, { filename: absSrc("js/data/tab-utils.js") });
  vm.runInContext(sources + "\nglobalThis.DataExport=DataExport;\nglobalThis.F1API=F1API;", context, {
    filename: "data-export-harness",
  });

  const flush = () => new Promise((resolve) => { setImmediate(resolve); });
  async function pump(done, limit = 20000) {
    for (let i = 0; i < limit; i++) {
      await flush();
      if (done()) return;
      let best = null;
      for (const [id, timer] of timers) {
        if (!best || timer.at < best.timer.at || (timer.at === best.timer.at && id < best.id)) {
          best = { id, timer };
        }
      }
      if (!best) {
        await flush();
        if (done()) return;
        if (timers.size === 0) break;
        continue;
      }
      timers.delete(best.id);
      now = best.timer.at;
      best.timer.fn();
    }
    if (!done()) {
      const error = new Error("export did not settle");
      error.timers = timers.size;
      throw error;
    }
  }

  return {
    context,
    pump,
    blob: () => zipBlob,
    downloadName: () => downloadName,
  };
}

function find(node, className) {
  if (!node) return null;
  if (node.className === className) return node;
  for (const child of node.children || []) {
    const hit = find(child, className);
    if (hit) return hit;
  }
  return null;
}

async function runExport(fetchImpl, onBoot) {
  const harness = boot(fetchImpl);
  if (onBoot) onBoot(harness);
  const wrap = await harness.context.DataExport.create({
    el: (tag, cls, text) => new El(tag, cls, text),
    clear() {},
    isOpen: () => true,
  }).loadExport();
  const row = find(wrap, "dh-export-row");
  const status = find(wrap, "dh-export-status");
  const [gather, download] = row.children;
  const year = Number(find(wrap, "dh-pick-years").children[0].textContent);
  gather.click();
  try {
    await harness.pump(() => /^Gather \d/.test(gather.textContent) && status.textContent.includes("ERROR")
      || (!download.disabled && /^Gather \d/.test(gather.textContent)));
  } catch (error) {
    error.message += "\nstatus: " + status.textContent;
    throw error;
  }
  if (!download.disabled) {
    download.click();
    await harness.pump(() => harness.blob() && /^Download \d/.test(download.textContent));
  }
  return {
    year,
    status: status.textContent,
    download,
    blob: harness.blob(),
    downloadName: harness.downloadName(),
  };
}

// DOS date: bits 0-4 day, 5-8 month, 9-15 years since 1980; 0 is month 0 day 0 (#9470).
function assertDosDate(date, where) {
  const month = (date >> 5) & 15, day = date & 31;
  assert.ok(month >= 1 && month <= 12, `${where} DOS month ${month} in 1..12`);
  assert.ok(day >= 1 && day <= 31, `${where} DOS day ${day} in 1..31`);
}

function unzip(bytes) {
  const z = Buffer.from(bytes);
  const local = [];
  let offset = 0;
  while (offset + 30 <= z.length && z.readUInt32LE(offset) === 0x04034b50) {
    const flags = z.readUInt16LE(offset + 6);
    const method = z.readUInt16LE(offset + 8);
    const crc = z.readUInt32LE(offset + 14);
    const compressed = z.readUInt32LE(offset + 18);
    const uncompressed = z.readUInt32LE(offset + 22);
    const nameLen = z.readUInt16LE(offset + 26);
    const extraLen = z.readUInt16LE(offset + 28);
    const name = z.toString("utf8", offset + 30, offset + 30 + nameLen);
    const start = offset + 30 + nameLen + extraLen;
    const data = z.subarray(start, start + compressed);
    assert.equal(flags, 0, `${name}: no data descriptor`);
    assert.equal(method, 0, `${name}: stored, not deflated`);
    assert.equal(compressed, uncompressed, `${name}: header compressed size`);
    assert.equal(uncompressed, data.length, `${name}: header size matches payload`);
    assert.equal(crc, crc32(data) >>> 0, `${name}: local CRC-32`);
    assertDosDate(z.readUInt16LE(offset + 12), `${name}: local`);
    local.push({ name, offset, data, crc, size: uncompressed });
    offset = start + compressed;
  }
  const eocd = z.length - 22;
  assert.ok(eocd >= offset, "EOCD fits after the entries");
  assert.equal(z.readUInt32LE(eocd), 0x06054b50, "end of central directory");
  assert.equal(z.readUInt16LE(eocd + 8), local.length, "disk entry count");
  assert.equal(z.readUInt16LE(eocd + 10), local.length, "total entry count");
  const cdSize = z.readUInt32LE(eocd + 12);
  let cursor = z.readUInt32LE(eocd + 16);
  assert.equal(cursor, offset, "central directory starts where local entries end");
  assert.equal(cursor + cdSize, eocd, "central directory ends at the EOCD");
  for (const entry of local) {
    assert.equal(z.readUInt32LE(cursor), 0x02014b50, `${entry.name}: central signature`);
    const nameLen = z.readUInt16LE(cursor + 28);
    const extraLen = z.readUInt16LE(cursor + 30);
    const commentLen = z.readUInt16LE(cursor + 32);
    assert.equal(z.toString("utf8", cursor + 46, cursor + 46 + nameLen), entry.name);
    assert.equal(z.readUInt32LE(cursor + 16), entry.crc, `${entry.name}: central CRC-32`);
    assertDosDate(z.readUInt16LE(cursor + 14), `${entry.name}: central`);
    assert.equal(z.readUInt32LE(cursor + 20), entry.size, `${entry.name}: central compressed size`);
    assert.equal(z.readUInt32LE(cursor + 24), entry.size, `${entry.name}: central uncompressed size`);
    assert.equal(z.readUInt32LE(cursor + 42), entry.offset, `${entry.name}: central offset`);
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  assert.equal(cursor, eocd, "central directory consumed");
  return local;
}

function assertStartlines(parsed, { year, keys }) {
  assert.deepEqual(Object.keys(parsed).sort(), ["circuits", "generatedAt", "year"]);
  assert.equal(parsed.year, year);
  assert.equal(typeof parsed.generatedAt, "string");
  assert.equal(Number.isNaN(Date.parse(parsed.generatedAt)), false);
  assert.equal(Array.isArray(parsed.circuits), false);
  assert.equal(parsed.circuits && typeof parsed.circuits, "object");
  assert.deepEqual(Object.keys(parsed.circuits), keys);
  for (const [key, circuit] of Object.entries(parsed.circuits)) {
    assert.deepEqual(Object.keys(circuit).sort(),
      ["circuit", "country", "driver", "lapDur", "nLoc", "sf", "trace"]);
    assert.equal(circuit.circuit, key);
    assert.equal(typeof circuit.country, "string");
    assert.ok(circuit.country.length > 0);
    assert.equal(circuit.driver, "NOR");
    assert.equal(typeof circuit.lapDur, "number");
    assert.ok(circuit.lapDur > 0);
    assert.equal(typeof circuit.nLoc, "number");
    assert.ok(circuit.nLoc >= 20);
    assert.ok(Array.isArray(circuit.trace));
    assert.ok(circuit.trace.length >= 2 && circuit.trace.length <= 240);
    assert.ok(circuit.trace.every((point) =>
      Array.isArray(point) && point.length === 2 && Number.isInteger(point[0]) && Number.isInteger(point[1])));
    assert.deepEqual(circuit.sf, circuit.trace[0]);
  }
}

function jsonFiles(entries) {
  return entries.filter((entry) => entry.name.endsWith(".json"));
}

test("native ZIP download waits for sharing and never reports a cancelled or failed share as downloaded", async () => {
  for (const outcome of ["success", "cancel", "failure"]) {
    let resolve, reject, saved;
    const held = new Promise((yes, no) => { resolve = yes; reject = no; });
    const h = boot(openF1Fetch(() => ({ body: [] })), {
      viable: () => true, saveBlob: (blob, name) => { saved = { blob, name }; return held; },
    });
    const wrap = await h.context.DataExport.create({ el: (tag, cls, text) => new El(tag, cls, text), clear() {}, isOpen: () => true }).loadExport();
    const [gather, download] = find(wrap, "dh-export-row").children;
    const status = find(wrap, "dh-export-status");
    gather.click();
    await h.pump(() => !download.disabled && /^Gather \d/.test(gather.textContent));
    download.click();
    await h.pump(() => !!saved);
    assert.equal(saved.name, "apex-startlines-2026.zip");
    assert.equal(saved.blob.type, "application/zip");
    assert.equal(download.disabled, true);
    assert.equal(status.textContent, "Gathering 2026 — this can take ~10 min…\nmeetings: 0 — gathering (~10 min, paced to avoid rate limits)…\ndone — 0 circuits captured\nReady to download.\nrendering 0 circuit map image(s)…");
    assert.equal(h.downloadName(), null, "native ZIP must not fall back to an intercepted anchor");
    if (outcome === "success") resolve(); else reject(new Error(outcome === "cancel" ? "Share canceled" : "disk full"));
    await h.pump(() => !download.disabled);
    assert.match(status.textContent, outcome === "success" ? /Downloaded apex-startlines-2026.zip/ : outcome === "cancel" ? /ZIP ERROR: Share canceled/ : /ZIP ERROR: disk full/);
    if (outcome !== "success") assert.doesNotMatch(status.textContent, /Downloaded/);
  }
});

test("export zip lists every circuit from the OpenF1 mock, with CRC-32 and JSON shape", async () => {
  const out = await runExport(openF1Fetch());
  assert.equal(out.year, 2026);
  assert.match(out.status, /Ready to download/);
  assert.doesNotMatch(out.status, /ERROR/);
  assert.equal(out.downloadName, "apex-startlines-2026.zip");
  assert.equal(out.blob.type, "application/zip");
  const entries = unzip(await out.blob.arrayBuffer());
  const meetings = openF1Fixture("https://api.openf1.org/v1/meetings?year=2026");
  const safe = (name) => String(name || "circuit").replace(/[^a-z0-9_-]+/gi, "_");
  assert.deepEqual(entries.map((entry) => entry.name), [
    "startlines-2026.json",
    ...meetings.map((meeting) => "img/" + safe(meeting.circuit_short_name) + ".png"),
  ]);
  const parsedFiles = jsonFiles(entries).map((entry) => JSON.parse(entry.data.toString("utf8")));
  assert.equal(parsedFiles.length, 1);
  assertStartlines(parsedFiles[0], {
    year: 2026,
    keys: meetings.map((meeting) => meeting.circuit_short_name),
  });
  const laps = openF1Fixture("https://api.openf1.org/v1/laps?session_key=9997&driver_number=1");
  const best = laps.filter((lap) => lap.lap_duration && lap.date_start && !lap.is_pit_out_lap)
    .reduce((a, b) => (a.lap_duration < b.lap_duration ? a : b));
  const location = openF1Fixture("https://api.openf1.org/v1/location?session_key=9997&driver_number=1");
  for (const [key, circuit] of Object.entries(parsedFiles[0].circuits)) {
    const meeting = meetings.find((item) => item.circuit_short_name === key);
    assert.equal(circuit.country, meeting.country_name);
    assert.equal(circuit.lapDur, best.lap_duration);
    assert.equal(circuit.nLoc, location.length);
    assert.equal(circuit.trace.length, location.length);
    assert.deepEqual(circuit.sf, [Math.round(location[0].x), Math.round(location[0].y)]);
  }
  for (const entry of entries) {
    if (entry.name.endsWith(".png")) assert.deepEqual(Buffer.from(entry.data), Buffer.from(PNG));
  }
});

test("an empty meetings body still downloads a valid zip with no circuits", async () => {
  const out = await runExport(openF1Fetch((url) => (
    url.includes("/meetings") ? { body: [] } : undefined
  )));
  assert.equal(out.status, "Gathering 2026 — this can take ~10 min…\nmeetings: 0 — gathering (~10 min, paced to avoid rate limits)…\ndone — 0 circuits captured\nReady to download.\nrendering 0 circuit map image(s)…\nDownloaded apex-startlines-2026.zip — 1 file(s), 0 KB");
  assert.equal(out.download.disabled, false);
  const entries = unzip(await out.blob.arrayBuffer());
  assert.deepEqual(entries.map((entry) => entry.name), ["startlines-2026.json"]);
  const parsed = jsonFiles(entries).map((entry) => JSON.parse(entry.data.toString("utf8")));
  assert.equal(parsed.length, 1);
  assertStartlines(parsed[0], { year: 2026, keys: [] });
});

test("an empty location body skips every circuit and still zips", async () => {
  const out = await runExport(openF1Fetch((url) => (
    url.includes("/location") ? { body: [] } : undefined
  )));
  assert.match(out.status, /no lap\/loc/);
  assert.match(out.status, /0 circuits captured/);
  assert.doesNotMatch(out.status, /ERROR/);
  const entries = unzip(await out.blob.arrayBuffer());
  assert.deepEqual(entries.map((entry) => entry.name), ["startlines-2026.json"]);
  const parsed = JSON.parse(jsonFiles(entries)[0].data.toString("utf8"));
  assertStartlines(parsed, { year: 2026, keys: [] });
});

test("a failed OpenF1 response leaves Download disabled and records the error", async () => {
  const out = await runExport(openF1Fetch(() => ({ status: 404, body: { detail: "not found" } })));
  assert.equal(out.blob, null);
  assert.equal(out.download.disabled, true);
  assert.equal(out.download.textContent, "Download");
  assert.equal(out.status, "Gathering 2026 — this can take ~10 min…\nERROR: not found");
});

for (const defect of ["start", "end", "middle"]) {
  test(`export rejects a timestamp-${defect} partial trace despite sufficient samples`, async () => {
    const out = await runExport(openF1Fetch((url) => {
      if (!url.includes("/location")) return;
      const rows = openF1Fixture(url);
      return { body: rows.filter((_, i) => defect === "start" ? i >= 38 :
        defect === "end" ? i < 102 : i < 45 || i >= 83) };
    }));
    const parsed = JSON.parse(jsonFiles(unzip(await out.blob.arrayBuffer()))[0].data.toString("utf8"));
    assert.deepEqual(parsed.circuits, {});
  });
}

test("export tries the next driver after a partial trace, independent of coordinate scale", async () => {
  const out = await runExport(openF1Fetch((url) => {
    // #13720: /laps is one session-wide body filtered by driver_number, so the next driver needs its own rows.
    if (url.includes("/laps")) return { body: openF1Fixture("https://api.openf1.org/v1/drivers").flatMap((d) =>
      openF1Fixture(url).map((lap) => ({ ...lap, driver_number: d.driver_number }))) };
    if (!url.includes("/location")) return;
    const rows = openF1Fixture(url);
    return { body: new URL(url).searchParams.get("driver_number") === "1" ? rows.slice(38) :
      rows.map((p) => ({ ...p, x: p.x * 10, y: p.y * 10 })) };
  }));
  const parsed = JSON.parse(jsonFiles(unzip(await out.blob.arrayBuffer()))[0].data.toString("utf8"));
  assert.ok(Object.keys(parsed.circuits).length > 0);
  const rows = openF1Fixture("https://api.openf1.org/v1/location");
  for (const circuit of Object.values(parsed.circuits)) {
    assert.deepEqual(circuit.sf, [rows[0].x * 10, rows[0].y * 10]);
    assert.equal(circuit.nLoc, rows.length);
  }
});

test("export keeps one Sakhir trace: skips a second Testing weekend and prefers a later GP", async () => {
  // Live 2026 OpenF1: two Pre-Season Testing meetings share circuit_short_name
  // "Sakhir". 2025 pairs Testing with the Bahrain Grand Prix on the same key.
  // Without a preference the second write silently overwrote the first, and a
  // Testing→Testing pair burned a full OpenF1 gather for nothing.
  const meetings = [
    { meeting_key: 1304, meeting_name: "Pre-Season Testing", country_name: "Bahrain",
      circuit_short_name: "Sakhir", date_start: "2026-02-11T10:00:00Z" },
    { meeting_key: 1305, meeting_name: "Pre-Season Testing", country_name: "Bahrain",
      circuit_short_name: "Sakhir", date_start: "2026-02-18T10:00:00Z" },
    { meeting_key: 1308, meeting_name: "Bahrain Grand Prix", country_name: "Bahrain",
      circuit_short_name: "Sakhir", date_start: "2026-04-12T10:00:00Z" },
  ];
  const sessionFetches = [];
  const out = await runExport(openF1Fetch((url) => {
    if (url.includes("/meetings")) return { body: meetings };
    if (url.includes("/sessions") && url.includes("meeting_key=")) {
      const mk = Number(new URL(url).searchParams.get("meeting_key"));
      sessionFetches.push(mk);
      return {
        body: [{
          session_key: 9000 + mk, meeting_key: mk, year: 2026,
          session_name: "Qualifying", session_type: "Qualifying",
          circuit_short_name: "Sakhir", country_name: "Bahrain",
          date_start: "2026-02-12T10:00:00Z"
        }]
      };
    }
  }));
  // equal(+.test) avoids the source-pin shapes that raise assertPinsAll.
  assert.equal(/already have Sakhir/.test(out.status), true);
  assert.deepEqual(sessionFetches, [1304, 1308],
    "second Testing weekend skipped; Bahrain GP still fetched to replace Testing");
  const parsed = JSON.parse(jsonFiles(unzip(await out.blob.arrayBuffer()))[0].data.toString("utf8"));
  assert.deepEqual(Object.keys(parsed.circuits), ["Sakhir"]);
  assert.equal(parsed.circuits.Sakhir.circuit, "Sakhir");
  assert.equal(/fromTesting|testingKeys/.test(JSON.stringify(parsed.circuits.Sakhir)), false);
});

test("export instances keep independent UI state while producing identical archives", async () => {
  const h = boot(openF1Fetch(() => ({ body: [] })));
  const views = await Promise.all([0, 1].map(() => h.context.DataExport.create({
    el: (tag, cls, text) => new El(tag, cls, text), clear() {}, isOpen: () => true,
  }).loadExport()));
  const archives = [];
  for (const [i, view] of views.entries()) {
    const [gather, download] = find(view, "dh-export-row").children;
    assert.equal(download.disabled, true, "another instance must not unlock Download");
    gather.click();
    await h.pump(() => !download.disabled && /^Gather \d/.test(gather.textContent));
    download.click();
    await h.pump(() => /^Download \d/.test(download.textContent));
    const bytes = Buffer.from(await h.blob().arrayBuffer());
    assert.equal(unzip(bytes).length, 1);
    archives.push(bytes);
    assert.equal(find(views[1 - i], "dh-export-row").children[0].textContent, "Gather 2026");
  }
  assert.deepEqual(archives[0], archives[1]);
});


// W23 #5: F1API.cancelAll() is one global switch. TELEMETRY's COMPARE abort or
// leaving WATCH mid-load rejected the ~10 min EXPORT gather's request too, and
// it stopped with "Cancelled — data hub closed." while the hub was still open.
test("an unrelated F1API.cancelAll() with the hub open retries the step instead of ending the gather", async () => {
  let h = null, cancelled = 0;
  const base = openF1Fetch();
  const out = await runExport(async (url) => {
    if (String(url).includes("/laps") && cancelled < 2) {
      cancelled++;
      h.context.F1API.cancelAll();   // another tab resets the API while this request is in flight
      return new Promise(() => {});
    }
    return base(url);
  }, (harness) => { h = harness; });
  assert.equal(cancelled, 2);
  const lines = out.status.split("\n");
  assert.equal(lines.filter((l) => l === "· Bahrain interrupted by another Data Hub tab — retrying").length, 2,
    "each foreign cancel retries the step, once");
  assert.equal(lines.filter((l) => l === "Cancelled — data hub closed.").length, 0);
  assert.equal(out.download.disabled, false, "the gather completed");
  const parsed = JSON.parse(jsonFiles(unzip(await out.blob.arrayBuffer()))[0].data.toString("utf8"));
  assert.ok(Object.keys(parsed.circuits).length > 0);
});

// #7313 R2: the tryMeeting catch read e.status unguarded, so a null or
// undefined rejection threw a TypeError there and ended the whole gather
// instead of skipping the circuit and retrying it in the missed pass.
test("a null rejection skips the circuit and the missed pass retries it", async () => {
  let rejected = 0;
  const out = await runExport(openF1Fetch(), (harness) => {
    const api = harness.context.F1API;
    const real = api.sessionsForMeeting;
    api.sessionsForMeeting = function (...args) {
      if (rejected++ === 0) return Promise.reject(null);
      return real.apply(this, args);
    };
  });
  assert.equal(rejected > 1, true, "the missed pass asked again");
  assert.ok(out.status.split("\n").includes("· skip Bahrain: null"), out.status);
  assert.equal(out.download.disabled, false, "the gather completed");
  const parsed = JSON.parse(jsonFiles(unzip(await out.blob.arrayBuffer()))[0].data.toString("utf8"));
  assert.ok(Object.keys(parsed.circuits).length > 0);
});

// #13141: the ~10 min gather had no stop but closing the hub. Cancel ends it at the
// next checkpoint with the hub still open, and no OpenF1 request follows.
test("Cancel stops the gather with the hub open and makes no further request", async () => {
  let requests = 0;
  const base = openF1Fetch();
  const h = boot(async (url) => { requests++; return base(url); });
  const wrap = await h.context.DataExport.create({
    el: (tag, cls, text) => new El(tag, cls, text), clear() {}, isOpen: () => true,
  }).loadExport();
  const [gather, download, cancel] = find(wrap, "dh-export-row").children;
  const status = find(wrap, "dh-export-status");
  assert.equal(cancel.textContent, "Cancel");
  assert.equal(cancel.disabled, true, "Cancel is dead before a gather");
  gather.click();
  assert.equal(cancel.disabled, false, "Cancel is live while gathering");
  await h.pump(() => requests >= 3);
  cancel.click();
  const atCancel = requests;
  await h.pump(() => /^Gather \d/.test(gather.textContent));
  assert.equal(requests, atCancel, "no OpenF1 request after Cancel");
  assert.equal(download.disabled, true, "a cancelled gather unlocks no Download");
  assert.equal(cancel.disabled, true);
  const lines = status.textContent.split("\n");
  assert.equal(lines[lines.length - 1], "Cancelled — press Gather to start again.", status.textContent);
  assert.equal(lines.some((l) => l.includes("interrupted by another Data Hub tab")), false, "a user stop is not retried");
});

// #13141 review: Cancel during the 90 s rate-limit wait ends the gather within a
// second, not after the whole wait.
test("Cancel during the 90 s rate-limit wait stops within a second", async () => {
  const base = openF1Fetch();
  const h = boot(async (url) => (String(url).includes("/laps") ? jsonResponse({ detail: "slow down" }, 429) : base(url)));
  const wrap = await h.context.DataExport.create({
    el: (tag, cls, text) => new El(tag, cls, text), clear() {}, isOpen: () => true,
  }).loadExport();
  const [gather, , cancel] = find(wrap, "dh-export-row").children;
  const status = find(wrap, "dh-export-status");
  gather.click();
  await h.pump(() => status.textContent.includes("waiting 90 s"));
  const at = h.context.Date.now();
  cancel.click();
  await h.pump(() => /^Gather \d/.test(gather.textContent));
  assert.ok(h.context.Date.now() - at <= 1000, `stopped ${h.context.Date.now() - at} ms after Cancel`);
  assert.ok(status.textContent.endsWith("Cancelled — press Gather to start again."), status.textContent);
});

// #13447: a gather handed the rows an earlier run stored asks OpenF1 nothing for them.
function resumeRig(meetings) {
  const h = boot(async () => { throw new Error("the stub F1API makes no fetch"); });
  const calls = [], logs = [];
  const t0 = Date.parse("2026-07-26T14:00:00.000Z");
  const note = (name, meeting) => { calls.push(name + ":" + meeting); };
  Object.assign(h.context.F1API, {
    meetings: async () => meetings,
    sessionsForMeeting: async (mk) => { note("session", mk); return [{ sessionKey: mk, name: "Qualifying" }]; },
    sessionDrivers: async (sk) => { note("drivers", sk); return [{ num: 16, code: "LEC" }]; },
    fastestLap: async (sk) => { note("lap", sk); return { dateStart: new Date(t0).toISOString(), lapDuration: 80 }; },
    locationData: async (sk) => {
      note("location", sk);
      return Array.from({ length: 300 }, (_, i) => ({ x: sk * 1000 + i, y: i, date: t0 + i * 80000 / 299 }));
    },
  });
  const { gatherStartLines } = h.context.DataExport.create({ el: () => ({}), clear() {}, isOpen: () => true });
  async function gather(stop, resume) {
    let done = null;
    const from = h.context.Date.now();
    calls.length = logs.length = 0;
    gatherStartLines(2026, (m) => logs.push(m), stop, resume)
      .then((out) => { done = { out }; }, (error) => { done = { error }; });
    await h.pump(() => !!done);
    return { ...done, calls: calls.slice(), logs: logs.slice(), ms: h.context.Date.now() - from };
  }
  return { gather };
}
const GPS = ["Monza", "Spa", "Suzuka", "Imola"].map((circuit, i) =>
  ({ meetingKey: i + 1, circuit, country: "X", name: circuit + " Grand Prix" }));
const askedFor = (calls) => [...new Set(calls.map((c) => Number(c.split(":")[1])))];

test("a cancelled gather resumes from its stored rows without asking for them again", async () => {
  const { gather } = resumeRig(GPS);
  const rows = [], stop = { on: false, wake: new Set() };
  const first = await gather(stop, { rows: [], onTrace(key, row, meta) {
    rows.push({ key, row, ...meta });
    if (rows.length === 2) stop.on = true;
    return true;
  } });
  assert.equal(first.error.userStop, true);
  assert.deepEqual(rows.map((r) => [r.key, r.meetingKey, r.testing, r.row.circuit]),
    [["Monza", 1, false, "Monza"], ["Spa", 2, false, "Spa"]]);

  const second = await gather(null, { rows, onTrace: async (key, row, meta) => { rows.push({ key, row, ...meta }); return true; } });
  assert.deepEqual(askedFor(second.calls), [3, 4], "no session, driver, lap or location request for a stored circuit");
  assert.deepEqual(Object.keys(second.out.circuits), ["Monza", "Spa", "Suzuka", "Imola"]);
  assert.equal(second.out.circuits.Monza, rows[0].row);

  const full = await gather(null, { rows });
  assert.deepEqual(full.calls, []);
  assert.equal(full.ms, 0, "nothing requested, so nothing to pace");
  assert.equal(Object.keys(full.out.circuits).length, 4);
});

test("a stored testing lap is replaced by the Grand Prix lap, never by another testing one", async () => {
  const { gather } = resumeRig([
    { meetingKey: 1, circuit: "Sakhir", country: "Bahrain", name: "Pre-Season Testing" },
    { meetingKey: 2, circuit: "Sakhir", country: "Bahrain", name: "Bahrain Grand Prix" },
  ]);
  const saved = [], stored = { circuit: "Sakhir", trace: [[0, 0]] };
  const { out, calls } = await gather(null, { rows: [{ key: "Sakhir", testing: true, row: stored }],
    onTrace(key, row, meta) { saved.push([key, meta.meetingKey, meta.testing]); } });
  assert.deepEqual(askedFor(calls), [2]);
  assert.equal(out.circuits.Sakhir.sf[0], 2000);
  assert.deepEqual(saved, [["Sakhir", 2, false]]);
});

for (const [how, onTrace] of [
  ["throws", () => { throw new Error("quota"); }],
  ["rejects", () => Promise.reject(new Error("quota"))],
  ["answers false", async () => false],
  ["never settles", () => new Promise(() => {})],
]) {
  test(`a save that ${how} does not stop the gather`, async () => {
    const { gather } = resumeRig(GPS.slice(0, 2));
    const { out, logs } = await gather(null, { onTrace });
    assert.deepEqual(Object.keys(out.circuits), ["Monza", "Spa"]);
    assert.equal(logs.filter((l) => l.startsWith("· could not save ")).length, how === "never settles" ? 0 : 2);
  });
}

test("a gather without a resume argument keeps its pause after a circuit it already has", async () => {
  const twice = [GPS[0], { ...GPS[0], meetingKey: 9 }, GPS[1]];
  const { gather } = resumeRig(twice);
  const plain = await gather(null), resumed = await gather(null, {});
  assert.equal(plain.ms - resumed.ms, 5000);
});

for (const endpoint of ["/meetings", "/location"]) {
  test(`Cancel while awaiting ${endpoint} stops before another request or a successful export`, async () => {
    let release;
    const requests = [];
    const h = boot(async (url) => {
      const path = new URL(url).pathname;
      requests.push(path);
      if (path.endsWith(endpoint)) await new Promise((resolve) => { release = resolve; });
      const rows = openF1Fixture(url);
      return jsonResponse(path.endsWith("/meetings") ? rows.slice(0, 1) : rows);
    });
    const wrap = await h.context.DataExport.create({
      el: (tag, cls, text) => new El(tag, cls, text), clear() {}, isOpen: () => true,
    }).loadExport();
    const [gather, download, cancel] = find(wrap, "dh-export-row").children;
    gather.click();
    await h.pump(() => !!release);
    const count = requests.length;
    cancel.click();
    release();
    await h.pump(() => /^Gather \d/.test(gather.textContent));
    assert.equal(requests.length, count, requests.join(", "));
    const status = find(wrap, "dh-export-status").textContent;
    assert.equal(status.split("\n").at(-1), "Cancelled — press Gather to start again.", status);
    assert.equal(status.includes("Ready to download."), false, status);
    if (endpoint === "/location") assert.equal(status.includes("✓"), false, "late location must not be recorded");
    assert.equal(download.disabled, true);
    assert.equal(cancel.disabled, true);
  });
}

// #15793: Download saves the GATHERED year, so both buttons name theirs.
test("Gather and Download name their years when the pick moves mid-gather and after", async () => {
  const harness = boot(openF1Fetch((url) => (url.includes("/meetings") ? { body: [] } : undefined)));
  const wrap = await harness.context.DataExport.create({
    el: (tag, cls, text) => new El(tag, cls, text), clear() {}, isOpen: () => true,
  }).loadExport();
  const years = find(wrap, "dh-pick-years").children;
  const [gather, download] = find(wrap, "dh-export-row").children;
  assert.deepEqual([gather.textContent, download.textContent], ["Gather 2026", "Download"]);
  gather.click();
  assert.equal(gather.textContent, "Gathering 2026…");
  years[1].click();
  assert.equal(gather.textContent, "Gathering 2026…", "the running gather keeps its year");
  await harness.pump(() => !download.disabled && /^Gather \d/.test(gather.textContent));
  assert.deepEqual([gather.textContent, download.textContent], ["Gather 2025", "Download 2026"]);
  download.click();
  await harness.pump(() => harness.blob() && /^Download \d/.test(download.textContent));
  assert.equal(harness.downloadName(), "apex-startlines-2026.zip");
  assert.equal(download.textContent, "Download 2026");
});
