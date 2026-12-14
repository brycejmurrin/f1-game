// assets-adopt-manifest-1214.test.mjs — #11880 A1: adopt() (a browser bake) bumps the load generation, so a
// manifest() already in flight resolves false. adopt() now drops that stale promise, as unload() does, and a
// later manifest() starts a fresh request instead of inheriting the old false.
//
// Run: node --test tests/unit/assets-adopt-manifest-1214.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function assetLoader(overrides) {
  const sandbox = { scheduler: { yield: () => Promise.resolve() }, ...overrides };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  seedLog(sandbox);
  for (const f of ["js/render/shared/strip.js", "js/render/shared/pack-decode.js", "js/render/shared/assets.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), sandbox, { filename: absSrc(f) });
  }
  return sandbox.Assets;
}

test("A1: a manifest() in flight at adopt() does not poison the next manifest()", async () => {
  const manifest = { materials: { size: 2, albedo: "a.png", layers: [{ mat: 1, scale: 1 }] } };
  const deferred = [];
  const assets = assetLoader({
    fetch(url) {
      assert.ok(url.split("?")[0].endsWith("manifest.json"), url);
      return new Promise((resolve) => deferred.push(() => resolve({ ok: true, json: async () => manifest })));
    },
  });
  assets.init({ createTextureArray: () => ({}), setMaterialMaps() {} });

  const first = assets.manifest();
  await Promise.resolve();
  assert.equal(deferred.length, 1, "the first manifest() is in flight");

  const st = assets.adopt(2, [{}], null, [1]);
  assert.equal(st.tier, "browser-bake", "the browser bake owns the pack");

  const second = assets.manifest();
  assert.notEqual(second, first, "adopt() dropped the stale in-flight promise");
  for (const resolve of deferred.splice(0)) resolve();
  await new Promise((r) => setImmediate(r));
  for (const resolve of deferred.splice(0)) resolve();

  assert.equal(await first, false, "the pre-adopt request belongs to the old generation");
  const got = await second;
  assert.ok(got, "the post-adopt manifest() resolves true");
  assert.deepEqual(got, manifest);
  assert.deepEqual(await assets.manifest(), manifest, "and the manifest is cached");
});
