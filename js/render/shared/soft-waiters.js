/* Apex 26 — SoftWaiters: the one blit-generation waiter core.
 *
 * GLX (glx/soft.js) and TLX (tlx.js) each carried a copy of the same four
 * operations. This module is that copy, with no canvas, no readback and no
 * backend state. A caller owns the arrays and the generation counter.
 * WGX keeps its frozen copy. GLX adoption is a later change.
 *
 * notify bumps the generation, walks the waiters that were queued, and
 * re-queues any that return false. A throw is a harness waiter: it is
 * dropped, not re-queued. await and awaitFrame time out by splicing only
 * when indexOf hits. splice(-1, 1) would drop the last unrelated waiter.
 */
"use strict";

const SoftWaiters = (function () {

  /** Wake `waiters` with gen+1. Returns the new generation. */
  function notify(waiters, gen) {
    const next = (gen | 0) + 1;
    if (!waiters.length) return next;   // no garbage on the common empty present (#9038)
    const keep = [];
    const ws = waiters.splice(0);
    for (let i = 0; i < ws.length; i++) {
      try { if (!ws[i](next)) keep.push(ws[i]); } catch (_) { /* harness waiter */ }
    }
    for (let j = 0; j < keep.length; j++) waiters.push(keep[j]);
    return next;
  }

  /**
   * Resolve with the first generation strictly newer than `start`.
   * Rejects `awaitSoftPresent timeout after <ms> ms` and removes this waiter
   * only when it is still queued.
   */
  function waitGeneration(waiters, start, ms) {
    return new Promise(function (resolve, reject) {
      let waiter = null;
      const timer = setTimeout(function () {
        const i = waiters.indexOf(waiter);
        if (i >= 0) waiters.splice(i, 1);
        reject(new Error("awaitSoftPresent timeout after " + ms + " ms"));
      }, ms);
      waiter = function (gen) {
        if (gen > start) {
          try { clearTimeout(timer); } catch (_) { /* harness */ }
          resolve(gen);
          return true;
        }
        return false;
      };
      waiters.push(waiter);
    });
  }

  /** Headed present fence: "frame" from drainFrame, "stale" when none came. */
  function awaitFrame(waiters, ms) {
    return new Promise(function (resolve) {
      const w = function () { clearTimeout(t); resolve("frame"); };
      const t = setTimeout(function () {
        const i = waiters.indexOf(w);
        if (i >= 0) waiters.splice(i, 1);
        resolve("stale");
      }, ms);
      waiters.push(w);
    });
  }

  /** Wake every frame waiter inside the presenting task, then clear the list. */
  function drainFrame(waiters) {
    if (waiters.length) waiters.splice(0).forEach(function (w) { w(); });
  }

  return { notify, await: waitGeneration, awaitFrame, drainFrame };
})();
Object.freeze(SoftWaiters);
