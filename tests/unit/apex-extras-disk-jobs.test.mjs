// #11517 m5: listDiskJobs runs on every occupancy check (jobStart's slot count, runningBrowserJob). With unchanged
// manifests the second check parses nothing; a rewrite parses that one again; the occupancy path never retires.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createExtras } from "../../tools/mcp/apex-extras.mjs";
import { extrasCtx, jid } from "../helpers/apex-tools-mcp.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

function fixture(t) {
  const root = mkTmpDir("disk-jobs-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "artifacts/logs/apex-jobs");
  fs.mkdirSync(dir, { recursive: true });
  const write = (id, patch = {}) => {
    const base = `artifacts/logs/apex-jobs/${id}`;
    fs.writeFileSync(path.join(root, `${base}.log`), "");
    fs.writeFileSync(path.join(root, `${base}.json`), JSON.stringify({ id, kind: id.split("-")[0], state: "done", exit: 0,
      exitReceipt: true, started: 1, ended: Date.now(), argv: [], log: `${base}.log`, ...patch }));
    return path.join(root, `${base}.json`);
  };
  const { ctx } = extrasCtx({ ROOT: root });
  return { root, write, extras: createExtras(ctx) };
}

test("two occupancy calls over unchanged manifests: the second parses none", (t) => {
  const { write, extras } = fixture(t);
  write(jid("hud_mock", 1));
  write(jid("vm_lifecycle", 2));
  write(jid("capture_shot", 3));
  assert.equal(extras.runningBrowserJob(), null);
  const first = extras.diskJobStats().manifestParses;
  assert.equal(first, 3, "the first call parses each manifest once");
  assert.equal(extras.runningBrowserJob(), null);
  assert.equal(extras.diskJobStats().manifestParses - first, 0, "the second call parses none");
});

test("a rewritten manifest is parsed again, and its new state is seen", (t) => {
  const { write, extras } = fixture(t);
  const id = jid("hud_mock", 4);
  const file = write(id);
  assert.equal(extras.runningBrowserJob(), null);
  const before = extras.diskJobStats().manifestParses;
  // A live browser job: this process is the recorded pid, so refreshDiskJob keeps it running.
  write(id, { state: "running", exit: null, exitReceipt: false, ended: undefined, pid: process.pid, browser: true });
  const t1 = new Date(Date.now() + 5000);
  fs.utimesSync(file, t1, t1);
  assert.equal(extras.runningBrowserJob()?.id, id);
  assert.equal(extras.diskJobStats().manifestParses - before, 1);
});

test("the occupancy path never retires an expired job; it still parses only once", (t) => {
  const { root, write, extras } = fixture(t);
  const id = jid("hud_mock", 5);
  const file = write(id, { ended: Date.now() - 400 * 24 * 3600 * 1000 });
  assert.equal(extras.runningBrowserJob(), null);
  assert.equal(extras.runningBrowserJob(), null);
  assert.ok(fs.existsSync(file), "the manifest survives occupancy reads");
  assert.ok(fs.existsSync(path.join(root, `artifacts/logs/apex-jobs/${id}.log`)));
  assert.equal(extras.diskJobStats().manifestParses, 1);
});
