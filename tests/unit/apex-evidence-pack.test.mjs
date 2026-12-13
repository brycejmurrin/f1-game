// A short readSync is not a verify failure (#11518 m3): the bundle reader loops to EOF.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { evidenceVersion, verifyEvidenceBundle } from "../../tools/mcp/apex-evidence-pack.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

function writeBundle() {
  const directory = mkTmpDir("evidence-pack-read-");
  const report = Buffer.from(JSON.stringify({ ok: true, rows: Array.from({ length: 64 }, (_, i) => ({ i, note: "fixture" })) }));
  const version = evidenceVersion(report);
  const file = `files/${version.slice("sha256:".length)}.json`;
  fs.mkdirSync(path.join(directory, "files"));
  fs.writeFileSync(path.join(directory, file), report);
  const manifest = Buffer.from(JSON.stringify({ format: "apex-evidence-bundle-v1", entries: [{
    jobId: "track_survey-abc-1-0123456789ab", role: "report", version, name: "report.json",
    mimeType: "application/json", file, totalBytes: report.length,
  }] }) + "\n");
  fs.writeFileSync(path.join(directory, "manifest.json"), manifest);
  return { directory, version: evidenceVersion(manifest), bytes: report.length };
}

test("verifyEvidenceBundle reads through partial readSync returns", (t) => {
  const { directory, version, bytes } = writeBundle();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const real = fs.readSync;
  let calls = 0;
  // At most 7 bytes per call: every file needs many reads to reach EOF.
  t.mock.method(fs, "readSync", (fd, buffer, offset = 0, length = buffer.length - offset, position = null) => {
    calls++;
    return real(fd, buffer, offset, Math.min(7, length), position);
  });
  assert.deepEqual(verifyEvidenceBundle(directory, version), { ok: true, version, entries: 1, files: 1, totalBytes: bytes });
  assert.ok(calls > 20, `expected many short reads, saw ${calls}`);
});

test("verifyEvidenceBundle still refuses a file that changed size", (t) => {
  const { directory, version } = writeBundle();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, "manifest.json"), "utf8"));
  fs.appendFileSync(path.join(directory, manifest.entries[0].file), "x");
  assert.throws(() => verifyEvidenceBundle(directory, version), /size or type|digest/);
});
