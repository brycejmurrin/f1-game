// ai-tactics-ab.test.mjs — medians and saved-file diff of tools/check/ai-tactics-ab.mjs (no race run).
import { test } from "node:test";
import assert from "node:assert/strict";
import { medians, diffSaved, METRICS } from "../../tools/check/ai-tactics-ab.mjs";

const run = (contact, swap, within05) => ({ contact: { aiAiEpisodes: contact }, passes: { swapBackPct: swap, settledAI: 3 }, byLap: [{ within05 }],
  attacks: { successPct: 20 }, stuck: { episodesOver10s: 1 }, sideBySide: { over3s: 0 } });

test("medians reads every headline metric as the median over runs", () => {
  const m = medians({ rows: [run(4, 10, 50), run(8, 20, 40), run(6, 30, 45)] });
  assert.equal(m["contact.aiAiEpisodes"], 6);
  assert.equal(m["byLap.0.within05"], 45);
  assert.equal(Object.keys(m).length, METRICS.length);
});

test("diffSaved: same track in both files, delta = now - base; a track missing after is skipped", () => {
  const before = { tracks: { monza: { rows: [run(6, 10, 50)] }, spa: { rows: [run(1, 1, 1)] } } };
  const after = { tracks: { monza: { rows: [run(4, 12, 50)] } } };
  const rows = diffSaved(before, after);
  assert.ok(rows.every((r) => r.track === "monza"));
  const c = rows.find((r) => r.metric === "contact.aiAiEpisodes");
  assert.deepEqual([c.base, c.now, c.delta], [6, 4, -2]);
});
