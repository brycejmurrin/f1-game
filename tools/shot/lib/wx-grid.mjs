// Pure parts of wx-grid.mjs: weather×time cell layout, luminance / saturation maths,
// ratio helpers for the #3387 lighting baseline. No browser, no fs.
// @doc Weather×time grid maths: TODS×WEATHERS layout, Rec.709 luminance, cell ratios.
// @skill playwright-probe

/** Time-of-day rows (top → bottom on the contact sheet). */
export const TODS = Object.freeze(["dawn", "day", "dusk", "night"]);

/** Weather columns (left → right). Storm sits after rain — look-survey lacked it. */
export const WEATHERS = Object.freeze(["dry", "wet", "rain", "storm", "overcast", "fog"]);

export const CELL_COUNT = TODS.length * WEATHERS.length; // 24

/** Static grid conditions only. Arcs and local showers are outside this tool. */
export function verifyRoadWetness(weather, actual) {
  const expected = { dry: 0, wet: 0.5, rain: 1, storm: 1, overcast: 0, fog: 0 }[weather];
  if (!Number.isFinite(expected) || actual !== expected)
    throw Error(`Unsettled road for ${weather}: got ${actual}, expected ${expected}`);
  return actual;
}

/** Serialized into the page. Only a headless zero-step snaps WeatherArc's road and segments. */
export function snapGridRoad(a = window.__apex) {
  const previous = a.headless();
  try {
    a.headless(true);
    a.step(0, 1);
    return a.lightState().wetness;
  } finally {
    a.headless(previous);
  }
}

/** Default capture framing (metres / degrees) — matches the Fleet D weather review pin. */
export const DEFAULT_EYE_H = 4.25;
export const DEFAULT_FOV = 60;
export const DEFAULT_SEED = 42;

/**
 * Build the 24 cells in sheet order (row-major: tod outer, weather inner).
 * @returns {{ tod: string, weather: string, row: number, col: number, key: string }[]}
 */
export function cellLayout(tods = TODS, weathers = WEATHERS) {
  const out = [];
  for (let row = 0; row < tods.length; row++) {
    for (let col = 0; col < weathers.length; col++) {
      const tod = tods[row];
      const weather = weathers[col];
      out.push({ tod, weather, row, col, key: `${tod}-${weather}` });
    }
  }
  return out;
}

/** Sheet pixel size for tileW×tileH cells with a label strip under each tile. */
export function sheetSize(cols, rows, tileW, tileH, labelH = 18) {
  if (!(cols >= 1 && rows >= 1 && tileW >= 1 && tileH >= 1 && labelH >= 0)) {
    throw new Error("sheetSize: positive cols/rows/tileW/tileH required");
  }
  return { width: cols * tileW, height: rows * (tileH + labelH), cellH: tileH + labelH, labelH };
}

/** Rec.709 relative luminance of one sRGB byte triple (0..255 → 0..255 scale). */
export function luma709(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** HSV-style saturation in 0..1 from one sRGB byte triple. */
export function saturation01(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max <= 0) return 0;
  return (max - min) / max;
}

/**
 * Whole-frame stats from a packed RGB(A) buffer (Uint8Array / Buffer).
 * @param {Uint8Array|Buffer} data
 * @param {number} width
 * @param {number} height
 * @param {number} [channels=3]
 */
export function luminanceStats(data, width, height, channels = 3) {
  const w = width | 0;
  const h = height | 0;
  const ch = channels | 0;
  if (!(w > 0 && h > 0 && (ch === 3 || ch === 4))) {
    throw new Error("luminanceStats: need positive WxH and 3 or 4 channels");
  }
  const n = w * h;
  if (data.length < n * ch) throw new Error("luminanceStats: buffer shorter than WxH×channels");
  let sumL = 0, sumR = 0, sumG = 0, sumB = 0, sumSat = 0;
  for (let i = 0, p = 0; i < n; i++, p += ch) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    sumL += luma709(r, g, b);
    sumR += r;
    sumG += g;
    sumB += b;
    sumSat += saturation01(r, g, b);
  }
  return {
    meanL: sumL / n,
    meanRGB: [sumR / n, sumG / n, sumB / n],
    saturation: sumSat / n,
    pixels: n,
    width: w,
    height: h,
  };
}

/** Look up a cell's meanL from a cells map keyed `${tod}-${weather}`. */
export function cellMeanL(cells, tod, weather) {
  const c = cells[`${tod}-${weather}`] || cells[`${tod}|${weather}`];
  if (!c || !(typeof c.meanL === "number" && Number.isFinite(c.meanL))) {
    throw new Error(`missing meanL for ${tod}-${weather}`);
  }
  return c.meanL;
}

/**
 * Ratio helpers for the lighting-lane baseline (#3387).
 * storm≈rain by day → stormDay / rainDay ≈ 1; fog night milky → fogNight / dryNight ≫ 1.
 */
export function lightingRatios(cells) {
  const stormDay = cellMeanL(cells, "day", "storm");
  const rainDay = cellMeanL(cells, "day", "rain");
  const fogNight = cellMeanL(cells, "night", "fog");
  const dryNight = cellMeanL(cells, "night", "dry");
  const overcastNight = cellMeanL(cells, "night", "overcast");
  return {
    stormVsRainDay: stormDay / Math.max(rainDay, 1e-6),
    fogNightVsDryNight: fogNight / Math.max(dryNight, 1e-6),
    overcastNightVsDryNight: overcastNight / Math.max(dryNight, 1e-6),
    values: { stormDay, rainDay, fogNight, dryNight, overcastNight },
  };
}

/**
 * Resolve a 1-based turn index against curated `def.turns` fractions.
 * @param {number[]} turns
 * @param {number} turn1Based
 */
export function turnFrac(turns, turn1Based) {
  if (!Array.isArray(turns) || !turns.length) throw new Error("turnFrac: circuit has no def.turns");
  const n = Number(turn1Based);
  if (!Number.isInteger(n) || n < 1 || n > turns.length) {
    throw new Error(`turnFrac: turn must be 1..${turns.length} (got ${turn1Based})`);
  }
  const f = Number(turns[n - 1]);
  if (!Number.isFinite(f) || f < 0 || f > 1) throw new Error(`turnFrac: turns[${n - 1}] out of 0..1`);
  return f;
}

/** Sort combos so day↔dark rebuilds at most once (same idea as look-survey). */
export function sortCombosMinRebuild(cells, preferDark = false) {
  const wxOrder = Object.fromEntries(WEATHERS.map((w, i) => [w, i]));
  const todOrder = Object.fromEntries(TODS.map((t, i) => [t, i]));
  const dark = (tod) => tod !== "day";
  return [...cells].sort((a, b) => {
    const ga = dark(a.tod) === preferDark ? 0 : 1;
    const gb = dark(b.tod) === preferDark ? 0 : 1;
    if (ga !== gb) return ga - gb;
    const ta = todOrder[a.tod] ?? 9;
    const tb = todOrder[b.tod] ?? 9;
    if (ta !== tb) return ta - tb;
    return (wxOrder[a.weather] ?? 9) - (wxOrder[b.weather] ?? 9);
  });
}

// Everything needed to review a grid travels with the PNGs. Relative links
// also work when the archive is extracted and opened with file://.
function viewLabel({ turn, frac, angle }) {
  const location = turn == null ? (Number(frac) * 100).toFixed(2) + "% lap" : "Turn " + Number(turn);
  return angle ? location + " · " + (angle > 0 ? "+" : "") + Number(angle) + "°" : location;
}

export function gridGallery(report, comparisons = null) {
  const { track, viewport, backend } = report;
  const entries = comparisons ?? [{ report, id: "" }];
  if (!/^[a-z0-9_]+$/.test(track) || entries.some(v => !/^[a-zA-Z0-9_.-]*$/.test(v.id) || v.id === "..")) throw Error("Invalid grid id");
  const title = track.replaceAll("_", " ").replace(/\b\w/g, c => c.toUpperCase());
  const position = comparisons ? entries.length + " views" : viewLabel(report);
  const columns = comparisons && entries.length % 2 === 0 ? 2 : 3;
  const renderer = String(backend).replace(/[^a-zA-Z0-9_-]/g, "");
  const links = entries.map(({ report: row, id }) => {
    const prefix = id ? id + "/" : "";
    return `<nav>${id ? viewLabel(row) : ""}<a href="${prefix}${track}-wx-grid.png">Contact sheet</a><a href="${prefix}luminance.json">Data</a></nav>`;
  }).join("");
  const groups = TODS.map(tod => {
    const shots = WEATHERS.flatMap(weather => entries.map(({ report: row, id }) => {
      const key = tod + "-" + weather;
      const label = tod + " · " + weather + (id ? " · " + viewLabel(row) : "");
      const src = (id ? id + "/" : "") + key + ".png";
      return `<a data-weather="${weather}" data-view="${id}" href="${src}"><img alt="${label}" src="${src}">
        <span>${label}<small>L ${row.cells[key].meanL.toFixed(1)}</small></span></a>`;
    }));
    return `<section aria-label="${tod}">${shots.join("\n")}</section>`;
  });
  const picker = comparisons ? `<label>View <select id="view"><option value="">All</option>${entries.map(v =>
    `<option value="${v.id}">${viewLabel(v.report)}</option>`).join("")}</select></label>` : "";
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · ${position} · Lighting</title>
<style>
*{box-sizing:border-box}body{margin:3vw auto;padding:0 3vw;max-width:1800px;color:#f6f7f9;background:#101215;font:16px system-ui}
header,nav,span{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h1{letter-spacing:-.045em;margin:0}p,small{color:#bac2ce}p{font-size:14px}
section{display:grid;grid-template-columns:repeat(${columns},1fr);gap:14px;border-top:1px solid #353b43;padding:22px 0}
a,select{color:inherit;background:#242931;border:none;border-radius:6px;text-decoration:none;overflow:hidden}
nav a,select,span{padding:9px 12px}a:hover,a:focus-visible{background:#e9eff6;color:#0f141a}
a:hover small,a:focus-visible small{color:inherit}img{width:100%;display:block}span,select{text-transform:capitalize}
@media(max-width:900px){section{grid-template-columns:repeat(2,1fr)}}@media(max-width:540px){section{grid-template-columns:1fr}}
</style>
<header><h1>${title} · ${position}</h1>${links}</header>
<p>${renderer} · ${Number(viewport.width)} × ${Number(viewport.height)} · Camera ${Number(report.eye)} m · ${Number(report.fov)}° field of view · Seed ${Number(report.seed)}</p>
<header><p>Open a shot for full size. L is average image brightness from 0 to 255.</p>
${picker}<label>Weather <select id="weather"><option value="">All</option>${WEATHERS.map(w => '<option>'+w+'</option>').join("")}</select></label></header>
${groups.join("\n")}
<script>
const filters = [...document.querySelectorAll("select")];
function filterShots() {
  for (const shot of document.querySelectorAll("[data-weather]"))
    shot.hidden = filters.some(f => f.value && shot.dataset[f.id] !== f.value);
}
for (const filter of filters) filter.onchange = filterShots;
filterShots();
</script></html>\n`;
}

// A positive yaw looks right of the road, keeping height, pitch and distance fixed.
export function yawTarget(eye, target, degrees) {
  if (!degrees) return target;
  const a = degrees * Math.PI / 180;
  const x = target[0] - eye[0], z = target[2] - eye[2];
  return [eye[0] + x * Math.cos(a) - z * Math.sin(a), target[1],
    eye[2] + x * Math.sin(a) + z * Math.cos(a)];
}

export function gridViews(turns, frac, angles = "0") {
  function list(raw, pattern, valid, name) {
    const parts = raw.split(",").map(v => v.trim());
    const numbers = parts.map(Number);
    if (parts.some((v, i) => !pattern.test(v) || !valid(numbers[i]))) throw Error("Invalid " + name);
    if (new Set(numbers).size !== numbers.length) throw Error("Duplicate " + name);
    return numbers;
  }
  const positions = frac == null ? list(turns, /^[1-9]\d*$/, Number.isSafeInteger, "turn") : [null];
  const yaw = list(angles, /^[+-]?\d+(?:\.\d+)?$/, n => Math.abs(n) <= 180, "angle (expected −180 to 180 degrees)");
  if (yaw.includes(180) && yaw.includes(-180)) throw Error("180 and -180 face the same direction");
  return positions.flatMap(turn => yaw.map(angle => {
    const location = turn == null ? "f" + Number(frac) : "T" + turn;
    return { turn, frac: turn == null ? Number(frac) : null, angle,
      id: location + (angle ? "-yaw" + angle : "") };
  }));
}

/**
 * Advisory checks for fixed, road-facing views. Sample the lower centre for
 * asphalt, bright stripes against neighbouring pavement for markings and
 * lateral colour transitions for kerbs. These regions can also contain
 * reflections, grass or walls, so a flag always needs a visual check.
 */
export function roadVisibility(rgb, width, height, camera = {}) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      rgb.length !== width * height * 3) throw Error("Expected packed RGB pixels");
  // The default Hockenheim T5 camera looks across a traffic island. Only
  // shift the pavement sample for the verified framing, not the edge checks.
  const island = camera.track === "hockenheim" && camera.turn === 5 && camera.angle === 0 &&
    camera.eye === DEFAULT_EYE_H && camera.fov === DEFAULT_FOV && width * 9 === height * 16;
  const pavementX = island ? 0.275 : 0.5;
  const road = [], stripes = [], sides = [];
  const step = Math.max(1, Math.round(width / 64));
  const luma = i => luma709(rgb[i], rgb[i + 1], rgb[i + 2]);
  for (let y = Math.floor(height * 0.65); y < Math.ceil(height * 0.93); y++) {
    let stripe = 0, side = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const centre = Math.abs((x + 0.5) / width - 0.5);
      if (Math.abs((x + 0.5) / width - pavementX) <= 0.065 && y >= Math.floor(height * 0.77)) road.push(luma(i));
      if (x < step || x + step >= width) continue;
      const left = i - step * 3, right = i + step * 3;
      if (centre < 0.15) stripe = Math.max(stripe, luma(i) - Math.max(luma(left), luma(right)));
      if (centre >= 0.18 && centre < 0.45) {
        const edge = (Math.abs(rgb[left] - rgb[right]) + Math.abs(rgb[left + 1] - rgb[right + 1]) +
          Math.abs(rgb[left + 2] - rgb[right + 2])) / 3;
        side = Math.max(side, edge);
      }
    }
    stripes.push(stripe);
    sides.push(side);
  }
  const percentile = (values, q) => Math.round(values.sort((a, b) => a - b)[Math.floor(q * values.length)] ?? 0);
  const brightness = percentile(road, 0.5), marking = percentile(stripes, 0.9), kerb = percentile(sides, 0.5);
  const clipped = Math.round(100 * road.filter(v => v >= 245).length / Math.max(1, road.length));
  const flags = [];
  if (brightness < 28) flags.push("dark road");
  if (marking < 12) flags.push("weak markings");
  if (kerb < 20) flags.push("weak edges");
  if (clipped >= 5) flags.push("glare");
  return { brightness, marking, kerb, clipped, flags };
}

/** Keep local weather matches visible even when other turns are very different. */
export function weatherMatchesByView(samples, count, limit = 8) {
  if (samples.some(s => s.views.length !== count)) throw Error("Mismatched view count");
  return Array.from({ length: count }, (_, i) =>
    weatherMatches(samples.map(s => ({ ...s, views: [s.views[i]] })), limit));
}

/** Compare only matching views from the same circuit. Distance is in RGB byte levels. */
export function weatherMatches(samples, limit = 8) {
  const matches = [];
  for (let i = 0; i < samples.length; i++) {
    const a = samples[i];
    for (const b of samples.slice(0, i)) {
      if (a.tod !== b.tod || a.weather === b.weather) continue;
      if (!a.views.length || a.views.length !== b.views.length) throw Error("Mismatched view count");
      const distances = a.views.map((buf, n) => {
        const other = b.views[n];
        if (!buf.length || buf.length !== other.length) throw Error("Mismatched thumbnail size");
        let total = 0;
        for (let k = 0; k < buf.length; k++) total += Math.abs(buf[k] - other[k]);
        return total / buf.length;
      });
      const mean = distances.reduce((sum, d) => sum + d, 0) / distances.length;
      if (mean < limit) matches.push({ first: b.key, second: a.key, distance: +mean.toFixed(2) });
    }
  }
  return matches.sort((a, b) => a.distance - b.distance);
}
