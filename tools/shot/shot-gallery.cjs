"use strict";
// shot-gallery.cjs — survey HTML where two cells that share a name stay two entries.
// @doc Survey gallery entries stay distinct when shot names collide, including the image each card points at.
// @skill survey-track
const fs = require("node:fs");
const path = require("node:path");
const { screenshotCard, renderGallery, escapeHtml } = require("../lib/screenshot-gallery.cjs");

/** The stderr next step after a gallery build: Bryce is on a phone, so a gallery is handed over as a URL, never a local path (#12848). */
function publishHint(dir) {
  const rel = path.relative(process.cwd(), dir) || dir, quoted = /[\s'"$`\\]/.test(rel) ? JSON.stringify(rel) : rel;
  const label = path.basename(path.resolve(dir)).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+/, "").slice(0, 48) || "gallery";
  return `next: hand over a URL, not this path: node tools/shot/publish-evidence.mjs --dir ${quoted} --label ${label}`;
}

/** One gallery row per shot. A repeated name used to overwrite one image and one card (#1983). */
function galleryEntries(shots) {
  const seen = new Map();
  const entries = (shots || []).map((shot, index) => {
    const name = String(shot && shot.name ? shot.name : `cell-${index + 1}`);
    const n = (seen.get(name) || 0) + 1;
    seen.set(name, n);
    const image = shot && (shot.png || shot.file) ? String(shot.png || shot.file) : `${name}.png`;
    return {
      name,
      cellId: `${name}#${index}`,
      index,
      occurrence: n,
      frac: shot && shot.frac,
      cam: shot && shot.cam,
      tod: shot && shot.tod,
      weather: shot && shot.weather,
      image,
    };
  });
  const used = new Map();
  for (const entry of entries) {
    const base = path.basename(entry.image.replace(/\\/g, "/"));
    const count = (used.get(base) || 0) + 1;
    used.set(base, count);
    if (count > 1) {
      const ext = path.extname(base);
      const stem = path.basename(base, ext);
      entry.image = `${stem}--${entry.index}${ext || ".png"}`;
    } else {
      entry.image = base;
    }
  }
  return entries;
}

function buildSurveyGallery(outDir, meta = {}) {
  const entries = galleryEntries(meta.shots || []);
  const track = meta.track || "Track";
  const cards = entries.map((entry) => screenshotCard({
    title: entry.occurrence > 1 ? `${entry.name} (${entry.occurrence})` : entry.name,
    caption: [track, entry.frac != null ? `lap ${entry.frac}` : "", entry.cam, entry.tod, entry.weather, entry.cellId].filter(Boolean).join(" · "),
    image: entry.image,
    metadata: entry,
  }));
  const html = renderGallery({
    title: `${track} — ${meta.label || "survey"}`,
    summary: `${entries.length} captures · ${meta.preset || "custom"}`,
    groups: [{ title: track, cards }],
  });
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, "index.html");
  fs.writeFileSync(file, html);
  if (!meta.quiet) process.stderr.write(`${publishHint(outDir)}\n`);
  return { file, entries, html };
}

async function writeSurveyPanel(shots, png, cols = 0) {
  if (!shots.length) throw new Error("no shots yet");
  const destination = path.resolve(png);
  if (shots.some((shot) => path.resolve(shot.png) === destination)) {
    throw new Error("panel destination would overwrite a capture");
  }
  const sharp = require("sharp");
  const cell = 360, first = await sharp(shots[0].png).metadata();
  const ch = Math.round(cell * first.height / first.width), pad = 10, labelHeight = 18;
  const columns = cols || Math.min(shots.length, Math.max(1, Math.round(Math.sqrt(shots.length * 1.6))));
  const rows = Math.ceil(shots.length / columns);
  const width = columns * (cell + pad) + pad, height = rows * (ch + labelHeight + pad) + pad;
  const images = [], labels = [];
  for (const [i, shot] of shots.entries()) {
    const x = pad + (i % columns) * (cell + pad);
    const y = pad + Math.floor(i / columns) * (ch + labelHeight + pad);
    images.push({ input: await sharp(shot.png).resize(cell, ch, { fit: "fill" }).toBuffer(), left: x, top: y });
    const label = escapeHtml(`${shot.name} · ${shot.track} ${shot.frac} ${shot.cam} ${shot.tod}`);
    labels.push(`<text x="${x}" y="${y + ch + 13}" fill="#e6e9ef" font-family="monospace" font-size="11">${label}</text>`);
  }
  images.push({ input: Buffer.from(`<svg width="${width}" height="${height}">${labels.join("")}</svg>`), left: 0, top: 0 });
  await sharp({ create: { width, height, channels: 3, background: "#14161c" } }).composite(images).png().toFile(png);
  return { png, n: shots.length };
}

module.exports = { galleryEntries, buildSurveyGallery, publishHint, writeSurveyPanel, escapeHtml };
