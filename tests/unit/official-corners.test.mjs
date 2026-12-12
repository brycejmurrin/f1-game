// official-corners.test.mjs — the --fetch download must never cache an HTTP
// error page as <id>-<year>.json (#11443 T14): curl runs with -f, and a failed
// fetch removes whatever partial file it left.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fixture } from "../helpers/validation-cli.mjs";

const require2 = createRequire(import.meta.url);
const { curlArgs, fetchToCache } = require2("../../tools/track/official-corners.cjs");

test("curl argv carries -f so an HTTP error exits non-zero", () => {
  const argv = curlArgs("https://api.example/c/1/2026", "/x/cache.json");
  assert.deepEqual(argv, ["-f", "-sS", "-m", "30", "-o", "/x/cache.json", "https://api.example/c/1/2026"],
    "curl must run with -f (--fail)");
});

test("a failed fetch leaves no cache file", (t) => {
  const file = path.join(fixture(t), "montreal-2026.json");
  const curlError = new Error("curl: (22) The requested URL returned error: 404");
  const run = (cmd, argv) => {
    assert.equal(cmd, "curl");
    fs.writeFileSync(argv[argv.indexOf("-o") + 1], "<html>404</html>");
    throw curlError;
  };
  assert.throws(() => fetchToCache("https://api.example/c/1/2026", file, run), (err) => err === curlError);
  assert.equal(fs.existsSync(file), false, "error body was left as the cache");
});

test("a successful fetch keeps the cache file", (t) => {
  const file = path.join(fixture(t), "montreal-2026.json");
  fetchToCache("https://api.example/c/1/2026", file, (cmd, argv) => {
    fs.writeFileSync(argv[argv.indexOf("-o") + 1], "{}");
  });
  assert.equal(fs.readFileSync(file, "utf8"), "{}");
});
