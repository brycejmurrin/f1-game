// tooling-fast-wait-banner.test.mjs — retro #13401 K4 (#13537): a backgrounded `tooling-fast --await` names its wake
// (the task notification) and tells the caller to end the turn, so it never reaches for `sleep` or a tail of the
// task's .output. The banner prints once, after the start or attach line, on both paths.
//
// Run: node --test tests/unit/tooling-fast-wait-banner.test.mjs   (< 2 s)
import { test } from "node:test";
import assert from "node:assert/strict";

import { AWAIT_POLL_MS, AWAIT_WAIT_BANNER, awaitFloor } from "../../tools/ci/tooling-fast.mjs";

const HEAD = "[tooling-fast] --bg start at=x progress=00000000-0000-0000-0000-000000000000 argv=--changed\n";
const GREEN = `${HEAD}= tooling-fast passed (3 files)\n= bg exit 0\n`;

function deps({ logs, pids }) {
  let i = 0, p = 0, t = 1e9;
  const out = [];
  return {
    out,
    d: {
      log: "artifacts/logs/floor-x.log",
      read: () => logs[Math.min(i++, logs.length - 1)],
      livePid: () => pids[Math.min(p++, pids.length - 1)],
      mtime: () => 0,
      start: () => ({ pid: 77 }),
      alive: () => true,
      sleep: async () => { t += 1000; },
      now: () => t,
      timeoutMs: 10_000,
      out: (l) => out.push(l),
    },
  };
}

test("the banner names the task-notification wake and ending the turn", () => {
  assert.match(AWAIT_WAIT_BANNER, /^next: the task notification wakes you; end the turn \(never sleep, .*\.output\)$/);
});

test("the default --await poll is 250 ms", () => {
  assert.equal(AWAIT_POLL_MS, 250);
});

test("--await prints the banner once, right after it starts the floor", async () => {
  const s = deps({ logs: [null, HEAD, GREEN], pids: [null] });
  const r = await awaitFloor(["--changed", "--await"], s.d);
  assert.equal(r.code, 0);
  assert.ok(s.out[0].includes("pid=77"), s.out[0]);
  assert.equal(s.out[1], AWAIT_WAIT_BANNER);
  assert.equal(s.out.filter((l) => l === AWAIT_WAIT_BANNER).length, 1);
});

test("--await prints the banner once when it attaches to a live run", async () => {
  const s = deps({ logs: [HEAD, HEAD, GREEN], pids: [42] });
  await awaitFloor(["--changed", "--await"], s.d);
  assert.ok(s.out[0].includes("(pid 42)"), s.out[0]);
  assert.equal(s.out[1], AWAIT_WAIT_BANNER);
  assert.equal(s.out.length, 2);
});
