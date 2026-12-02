// @doc A recording stand-in for a 2D canvas context (#7925 m10): every method is a no-op, every property set is
// kept and read back, and `log` (an array, optional) gets one [key, value] per set, in order.
// For counters of specific calls (draws, arcs, gradients) write the stub by hand; this is the do-nothing recorder.
export function canvasCtx({ log } = {}) {
  const store = {};
  return new Proxy({}, {
    get: (_, k) => (k in store ? store[k] : () => {}),
    set: (_, k, v) => { store[k] = v; if (log) log.push([k, v]); return true; },
  });
}
