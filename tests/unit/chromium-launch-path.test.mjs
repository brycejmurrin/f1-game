// #9291 m1: one Playwright launch path. Every raw `chromium.launch(` / `chromium.launchPersistentContext(` in
// tools/ and tests/ goes through launchBrowser in tools/lib/chromium-path.mjs (harness.mjs's launchServer is
// the other, documented launcher). The helper passes options through unchanged.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { launchBrowser, resolveChromium } from "../../tools/lib/chromium-path.mjs";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const HELPER = "tools/lib/chromium-path.mjs";

test("launchBrowser passes the caller's options to launch unchanged", async () => {
  const calls = [];
  const fake = {
    launch: (o) => { calls.push(["launch", o]); return "browser"; },
    launchPersistentContext: (d, o) => { calls.push(["persistent", d, o]); return "context"; },
  };
  const opts = { executablePath: "/x/chrome", args: ["--a"], env: { K: "v" } };
  assert.equal(await launchBrowser(fake, opts), "browser");
  assert.equal(await launchBrowser(fake, opts, { userDataDir: "/p" }), "context");
  assert.equal(await launchBrowser(fake), "browser");
  assert.deepEqual(calls, [["launch", opts], ["persistent", "/p", opts], ["launch", {}]]);
  assert.equal(calls[0][1], opts, "the same object, not a copy");
});

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (/\.(mjs|cjs|js)$/.test(e.name)) yield p;
  }
}

test("chromium.launch( is called only from the one helper in tools/ and tests/", () => {
  // `\(\s*[^)\s]` skips prose such as "chromium.launch()s" in comments.
  const RAW = /\bchromium\.launch(?:PersistentContext)?\(\s*[^)\s]/;
  const hits = [];
  for (const top of ["tools", "tests"]) {
    for (const file of walk(path.join(ROOT, top))) {
      const rel = path.relative(ROOT, file).split(path.sep).join("/");
      if (rel === HELPER || rel === "tests/unit/chromium-launch-path.test.mjs") continue;
      readFileSync(file, "utf8").split("\n").forEach((line, i) => { if (RAW.test(line)) hits.push(`${rel}:${i + 1}`); });
    }
  }
  assert.deepEqual(hits, [], `route these through launchBrowser (${HELPER}):\n${hits.join("\n")}`);
});

function fakeExe(file) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "#!/bin/sh\n");
  chmodSync(file, 0o755);
}

test("resolveChromium finds Playwright Mac Google Chrome for Testing and legacy Chromium.app layouts", () => {
  const rev = "999997";
  const macCft = [
    "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    "chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
  ];
  for (const rel of macCft) {
    const root = mkTmpDir("pw-mac-cft-");
    const exe = path.join(root, `chromium-${rev}`, rel);
    fakeExe(exe);
    try {
      assert.equal(resolveChromium({ env: { PATH: "" }, roots: [root], systemPaths: [] }).path, exe);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
  const legacyRoot = mkTmpDir("pw-mac-legacy-");
  const legacyExe = path.join(legacyRoot, `chromium-${rev}`, "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium");
  fakeExe(legacyExe);
  try {
    assert.equal(resolveChromium({ env: { PATH: "" }, roots: [legacyRoot], systemPaths: [] }).path, legacyExe);
  } finally {
    rmSync(legacyRoot, { recursive: true, force: true });
  }
});
