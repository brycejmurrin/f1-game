// Planner cost and the frame report agree on subject size (#7965).
// korea landmark2 used to step back until the whole stand was in frame and
// the report scored that smaller stand SUBJECT_SMALL plus EMPTY_GROUND
// (67-70, was 77-78). hockenheim wide used to tilt until the lap was a
// thread (SUBJECT_SMALL at 0.2%). Both are judged at 852x393, the aspect
// the planner judges at.
import { test } from "node:test";
import assert from "node:assert";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function frameReport(id) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [path.join(ROOT, "tools/shot/frame-report.mjs"), "--track", id, "--json", "--thumb", "0", "--aspect", "852/393"],
      { cwd: ROOT, maxBuffer: 64 * 1024 * 1024, timeout: 240000 }, (err, out) => {
        if (err) return reject(err);
        const byShot = {};
        for (const f of JSON.parse(out).frames) (byShot[f.shot] = byShot[f.shot] || []).push(f);
        resolve(byShot);
      });
  });
}
const flagged = (fs, re) => fs.flatMap((f) => f.flags).filter((s) => re.test(s));

test("korea landmark2 keeps the stand the report scores, not a smaller one held fully in frame", async () => {
  const korea = await frameReport("korea");
  const shots = korea.landmark2;
  assert.ok(shots && shots.length === 3, "landmark2 has start, mid and end");
  assert.deepEqual(flagged(shots, /SUBJECT_SMALL|EMPTY_GROUND/), [], "no small-subject or lawn flag: " + shots.map((f) => f.flags.join(" ")).join(" | "));
  for (const f of shots) {
    assert.ok(f.score >= 77, `score ${f.score} (was 67-70, base 77-78)`);
    assert.ok(f.subject.coverPct >= 3, `cover ${f.subject.coverPct}% (the small framing was 1.5%)`);
    assert.ok(f.subject.inFramePct <= 80, `in frame ${f.subject.inFramePct}% (the small framing held 100%)`);
  }
});

test("hockenheim wide does not tilt the lap down to a thread", async () => {
  const hock = await frameReport("hockenheim");
  const shots = hock.wide;
  assert.ok(shots && shots.length === 3, "wide has start, mid and end");
  assert.deepEqual(flagged(shots, /SUBJECT_SMALL/), [], "the lap is not a thread: " + shots.map((f) => f.flags.join(" ")).join(" | "));
  for (const f of shots) {
    assert.ok(f.score >= 70, `score ${f.score} (base 67-70, the thread was 61-65)`);
    assert.ok(f.subject.coverPct >= 2, `cover ${f.subject.coverPct}% (the thread was 0.2-0.5%)`);
  }
});
