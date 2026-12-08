"use strict";
// @doc One-way per-circuit count ratchet for the track audits: overCaps (gate) and lowerCaps (--update only lowers).
// One-way count ratchet for the track audits (#7935 m5, #7408 row 11): a committed baseline holds a cap per circuit;
// a measured count above its cap fails the gate, and `--update` only ever LOWERS a cap. centreline-kinks, clip-audit
// and ground-audit each hand-rolled both halves. Pure: the callers keep their own file formats, wording and exits.

/** Rows whose count is over its cap. A circuit with no cap is capped at 0. -> [{ id, n, cap }] */
function overCaps(counts, caps) {
  const out = [];
  for (const [id, n] of Object.entries(counts)) {
    const cap = (caps && caps[id]) || 0;
    if (n > cap) out.push({ id, n, cap });
  }
  return out;
}

/**
 * Lower each cap in `caps` (mutated) to its measured count when the count is below it. A circuit with no cap, or
 * not measured this run, keeps what it has. `dropZero`: a cap lowered to 0 is deleted instead of stored.
 * -> [{ id, from, to }] in `counts` order.
 */
function lowerCaps(caps, counts, { dropZero = false } = {}) {
  const lowered = [];
  for (const [id, n] of Object.entries(counts)) {
    if (!Object.prototype.hasOwnProperty.call(caps, id) || caps[id] == null || !(n < caps[id])) continue;
    lowered.push({ id, from: caps[id], to: n });
    if (dropZero && n === 0) delete caps[id]; else caps[id] = n;
  }
  return lowered;
}

module.exports = { overCaps, lowerCaps };
