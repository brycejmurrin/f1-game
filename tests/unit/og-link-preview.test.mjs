/* og-link-preview.test.mjs — static Open Graph / Twitter tags for link previews (#13567).
 *
 * Run: node --test tests/unit/og-link-preview.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { ROOT } from "../helpers/root.mjs";

const SITE = "https://brycejmurrin.github.io/f1-game/";
const OG_IMAGE = "assets/og/apex-link-preview.jpg";
const html = readFileSync(join(ROOT, "index.html"), "utf8");

function metaProperty(prop) {
  const m = html.match(new RegExp(`<meta property="${prop}" content="([^"]*)"`));
  return m && m[1];
}

function metaName(name) {
  const m = html.match(new RegExp(`<meta name="${name}" content="([^"]*)"`));
  return m && m[1];
}

test("index.html exposes Open Graph tags for link previews", () => {
  assert.equal(typeof metaProperty("og:title"), "string");
  assert.ok(metaProperty("og:title").length > 0);
  assert.equal(typeof metaProperty("og:description"), "string");
  assert.ok(metaProperty("og:description").length > 0);
  assert.equal(metaProperty("og:url"), SITE);
  assert.equal(metaProperty("og:type"), "website");
  const img = metaProperty("og:image");
  assert.ok(img);
  assert.equal(img, `${SITE}${OG_IMAGE}`);
});

test("index.html exposes Twitter large-image card tags", () => {
  assert.equal(metaName("twitter:card"), "summary_large_image");
  assert.equal(metaName("twitter:title"), metaProperty("og:title"));
  assert.equal(metaName("twitter:description"), metaProperty("og:description"));
  assert.equal(metaName("twitter:image"), metaProperty("og:image"));
});

test("committed og:image asset exists at 1200×630", async () => {
  const rel = OG_IMAGE;
  const abs = join(ROOT, rel);
  assert.ok(statSync(abs).size < 300e3, "WhatsApp wants a preview under 600 KB: keep it well below");
  const { width, height } = await sharp(abs).metadata();
  assert.equal(width, 1200);
  assert.equal(height, 630);
});