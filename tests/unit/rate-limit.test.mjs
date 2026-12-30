/**
 * tools/ci/rate-limit.mjs (#13184 D5): the hourly `= rate_limit` line a standing watcher prints for the next retro.
 *
 * Run: node --test tests/unit/rate-limit.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { reading, line, lowBuckets, main } from "../../tools/ci/rate-limit.mjs";

const NOW = Date.parse("2026-12-17T09:40:00Z");
const payload = (core = 10586, search = 30) => ({ resources: {
  core: { limit: 15000, remaining: core, used: 15000 - core, reset: Date.parse("2026-12-17T10:10:00Z") / 1000 },
  search: { limit: 30, remaining: search, used: 30 - search, reset: 1797500182 },
  graphql: { limit: 5000, remaining: 4980, used: 20, reset: 1797500182 },
  integration_manifest: { limit: 5000, remaining: 5000 } } });

test("one line names each bucket that runs out, core's reset in Pacific time", () => {
  const r = reading(payload(), NOW);
  assert.equal(line(r), "= rate_limit ok core 10586/15000 (resets 02:10 PT) search 30/30 graphql 4980/5000 at 01:40 PT");
  assert.equal(r.integration_manifest, undefined, "only the buckets that ran out on 12-09 and 12-16");
});

test("LOW names every bucket at or under a tenth of its limit", () => {
  const r = reading(payload(1500, 2), NOW);
  assert.deepEqual(lowBuckets(r), ["core", "search"]);
  assert.equal(line(r), "= rate_limit LOW(core,search) core 1500/15000 (resets 02:10 PT) search 2/30 graphql 4980/5000 at 01:40 PT");
});

test("a malformed payload is no reading", () => {
  assert.equal(reading(null), null);
  assert.equal(reading({ resources: {} }), null);
  assert.equal(reading({ message: "Bad credentials" }), null);
});

test("main prints and annotates; the retired --log and --force are refused as unknown", () => {
  const out = [], errs = [];
  const go = (argv) => main(argv, { gh: () => payload(), now: NOW, log: (s) => out.push(s), err: (s) => errs.push(s) });
  assert.equal(go(["--annotate"]), 0);
  assert.equal(out[1], `::notice title=rate_limit::${out[0].slice(2)}`, "the annotation is the printed line");
  assert.equal(go(["--log"]), 2);
  assert.equal(go(["--annotate", "--force"]), 2);
  assert.deepEqual(errs, ["rate-limit: unknown arg: --log", "rate-limit: unknown arg: --force"]);
  assert.equal(out.length, 2, "a refused call prints no reading");
  assert.equal(main([], { gh: () => null, log: (s) => out.push(s) }), 1);
  assert.equal(out.at(-1), "= rate_limit unknown — gh could not read rate_limit");
  const json = [];
  main(["--json"], { gh: () => payload(1000), now: NOW, log: (s) => json.push(s) });
  assert.deepEqual(JSON.parse(json[0]).low, ["core"]);
});
