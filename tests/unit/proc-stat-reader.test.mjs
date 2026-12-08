/* proc-stat-reader.test.mjs — one /proc/<pid>/stat parser (issue #7935 m3). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { isZombie, parseProcStat, readProcStat } from "../../tools/lib/proc-stat-reader.mjs";

function line(comm, state, startTime) {
  const fields = [state, "1", "2", ...Array(16).fill("0"), startTime, "tail"];
  return `4242 (${comm}) ${fields.join(" ")}`;
}

test("parseProcStat reads state and starttime past a comm with spaces or ')'", () => {
  const normal = line("node", "S", "18446744073709551615");
  assert.deepEqual(parseProcStat(normal), { state: "S", startTime: "18446744073709551615" });
  assert.equal(isZombie(normal), false);

  const spaced = line("worker name", "R", "50");
  assert.deepEqual(parseProcStat(spaced), { state: "R", startTime: "50" });
  assert.equal(isZombie(spaced), false);

  const tricky = line("bad) Z name", "S", "77");
  assert.deepEqual(parseProcStat(tricky), { state: "S", startTime: "77" });
  assert.equal(isZombie(tricky), false);
  assert.equal(isZombie(parseProcStat(tricky)), false);

  const zombie = line("sleep", "Z", "999");
  assert.deepEqual(parseProcStat(zombie), { state: "Z", startTime: "999" });
  assert.equal(isZombie(zombie), true);
  // #9363: a task being reaped reads X (x on older kernels) after Z; it is exited too.
  for (const state of ["X", "x"]) assert.equal(isZombie(line("sleep", state, "999")), true, state);

  const truncated = "42 (cut off";
  assert.deepEqual(parseProcStat(truncated), { state: undefined, startTime: undefined });
  assert.equal(isZombie(truncated), false);
});

test("parseProcStat keeps the zombie fixtures the pid readers already pin", () => {
  assert.equal(isZombie("4242 (node) Z 1 4242 4242 0 -1"), true);
  assert.equal(isZombie("4242 (odd) name) Z 1 0"), true);
  assert.deepEqual(parseProcStat("4242 (Zed) R 1 4242"), { state: "R", startTime: undefined });
  assert.equal(isZombie("4242 (Zed) R 1 4242"), false);
  assert.equal(isZombie("4242 (node) S 1 4242"), false);
});

test("readProcStat parses the caller's /proc/<pid>/stat bytes", () => {
  const raw = line("node", "S", "3");
  const io = { readFileSync: (path) => { assert.equal(path, "/proc/7/stat"); return raw; } };
  assert.deepEqual(readProcStat(7, io), { state: "S", startTime: "3" });
});

test("parseProcStat reads this process", { skip: !fs.existsSync("/proc/self/stat") && "needs /proc" }, () => {
  const raw = fs.readFileSync("/proc/self/stat", "utf8");
  const parsed = parseProcStat(raw);
  assert.equal(parsed.state.length, 1);
  assert.equal(/^\d+$/.test(parsed.startTime), true);
  assert.equal(isZombie(parsed), parsed.state === "Z");
});
