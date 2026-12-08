/* hunt-systems-qr-dark-module.test.mjs — the QR "dark module" is dark.
 *
 * ISO 18004 fixes one module at (x 8, y size-8) permanently dark. makeMatrix
 * set it, then the format-area reservation loop wrote the same cell back to
 * light, and writeFormat never touches it — every code shipped with it light.
 * Phone cameras tolerate that; a strict decoder or validator need not.
 *
 * Run: node --test tests/unit/hunt-systems-qr-dark-module.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import jsQR from "jsqr";
import { ROOT } from "../helpers/root.mjs";

const NetQr = eval(fs.readFileSync(path.join(ROOT, "js/net/qr.js"), "utf8") + ";NetQr");

const INPUTS = ["HELLO", "x".repeat(60), "y".repeat(140), "z".repeat(260), "https://example.test/#pad=" + "A".repeat(500)];

test("the always-dark module at (8, size-8) is dark at every version", () => {
  const versions = new Set();
  for (const text of INPUTS) {
    const qr = NetQr.encode(text);
    versions.add(qr.version);
    assert.equal(qr.modules[(qr.size - 8) * qr.size + 8], 1, "dark module light at version " + qr.version);
  }
  assert.ok(versions.size >= 4 && Math.max(...versions) >= 7, "covers small and version-info sizes: " + [...versions]);
});

test("codes with the dark module set still decode through jsQR", () => {
  for (const text of INPUTS) {
    const qr = NetQr.encode(text), q = NetQr.QUIET, scale = 3, side = (qr.size + q * 2) * scale;
    const data = new Uint8ClampedArray(side * side * 4).fill(255);
    for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) {
      if (!qr.modules[y * qr.size + x]) continue;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        const px = (((y + q) * scale + dy) * side + (x + q) * scale + dx) * 4;
        data[px] = data[px + 1] = data[px + 2] = 0;
      }
    }
    const out = jsQR(data, side, side);
    assert.equal(out && out.data, text);
  }
});
