/* drive-upload.test.mjs — the pure parts of tools/env/drive-login.mjs and tools/env/drive-upload.mjs.
 * No network and no gcloud: URL extraction from the gcloud log, proxy-placeholder token detection,
 * Content-Range / chunk math, 308 Range parsing, argument parsing, the directory refusal that
 * happens before any token is read, the session-URL host check, and the retry loop driven by a fake fetch
 * (a failed status probe spends a retry instead of aborting). Usage lives in the two tools' headers.
 * Run: node --test tests/unit/drive-upload.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import {
  extractLoginUrl, isPlaceholderToken, gcloudEnv, parseLoginArgs,
} from "../../tools/env/drive-login.mjs";
import {
  CHUNK, checkSessionUrl, chunkPlan, contentRange, folderUrl, nextOffset, parseUploadArgs, resolveInputs, uploadFile,
} from "../../tools/env/drive-upload.mjs";

const GCLOUD_LOG = `Go to the following link in your browser, and complete the sign-in prompts:

    https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=32555940559.apps.googleusercontent.com&redirect_uri=https%3A%2F%2Fsdk.cloud.google.com%2Fauthcode.html&scope=openid+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fdrive&state=abc123&prompt=consent&token_usage=remote&access_type=offline&code_challenge=XyZ&code_challenge_method=S256

Once finished, enter the verification code provided in your browser: `;

test("extractLoginUrl pulls the whole sign-in URL out of the gcloud log", () => {
  const url = extractLoginUrl(GCLOUD_LOG);
  const want = GCLOUD_LOG.split("\n")[2].trim();
  assert.equal(url, want, "stops at whitespace, keeps every query parameter");
  assert.equal(url.startsWith("https://accounts.google.com/o/oauth2/auth?response_type=code&"), true);
  assert.equal(extractLoginUrl("Updating components...\n"), null);
  assert.equal(extractLoginUrl(""), null);
  assert.equal(extractLoginUrl(undefined), null);
  const two = `${GCLOUD_LOG}\n https://accounts.google.com/o/oauth2/auth?state=second \n`;
  assert.equal(extractLoginUrl(two), "https://accounts.google.com/o/oauth2/auth?state=second", "the latest URL wins");
});

test("isPlaceholderToken: the proxy placeholder and junk are not tokens; a real-shaped token is", () => {
  for (const bad of ["", null, undefined, "proxy-injected", "PROXY-injected-but-long-enough-to-pass-length", "short",
    "ya29.has a space in the middle of it which is wrong"]) {
    assert.equal(isPlaceholderToken(bad), true, String(bad));
  }
  assert.equal(isPlaceholderToken(`ya29.${"a".repeat(200)}`), false);
  assert.equal(isPlaceholderToken(`  ya29.${"b".repeat(100)}\n`), false, "surrounding whitespace is trimmed");
});

test("gcloudEnv drops only CLOUDSDK_AUTH_ACCESS_TOKEN", () => {
  const env = gcloudEnv({ CLOUDSDK_AUTH_ACCESS_TOKEN: "proxy-injected", PATH: "/bin", HTTPS_PROXY: "http://p" });
  assert.deepEqual(env, { PATH: "/bin", HTTPS_PROXY: "http://p" });
});

test("parseLoginArgs: start, --code (both spellings), --status, --cancel; bad input throws", () => {
  assert.deepEqual(parseLoginArgs([]), { mode: "start", code: null });
  assert.deepEqual(parseLoginArgs(["--code", " 4/0AbC-d_e "]), { mode: "code", code: "4/0AbC-d_e" });
  assert.deepEqual(parseLoginArgs(["--code=4/xyz"]), { mode: "code", code: "4/xyz" });
  assert.equal(parseLoginArgs(["--status"]).mode, "status");
  assert.equal(parseLoginArgs(["--cancel"]).mode, "cancel");
  assert.throws(() => parseLoginArgs(["--code"]), /needs the verification code/);
  assert.throws(() => parseLoginArgs(["--code", "--status"]), /needs the verification code/);
  assert.throws(() => parseLoginArgs(["--code", "a b"]), /no spaces/);
  assert.throws(() => parseLoginArgs(["--status", "--cancel"]), /pick one/);
  assert.throws(() => parseLoginArgs(["--bogus"]), /unknown argument/);
});

test("contentRange: inclusive byte ranges over the total; an empty file is bytes */0", () => {
  assert.equal(contentRange(0, 10, 10), "bytes 0-9/10");
  assert.equal(contentRange(CHUNK, 5, CHUNK + 5), `bytes ${CHUNK}-${CHUNK + 4}/${CHUNK + 5}`);
  assert.equal(contentRange(0, 0, 0), "bytes */0");
  assert.throws(() => contentRange(5, 10, 10), RangeError);
  assert.throws(() => contentRange(0, 0, 10), RangeError);
});

test("chunkPlan covers the file exactly, every chunk but the last at full size", () => {
  const size = 2 * CHUNK + 123;
  const plan = chunkPlan(size);
  assert.deepEqual(plan, [{ start: 0, len: CHUNK }, { start: CHUNK, len: CHUNK }, { start: 2 * CHUNK, len: 123 }]);
  assert.equal(plan.reduce((s, c) => s + c.len, 0), size);
  assert.deepEqual(chunkPlan(CHUNK), [{ start: 0, len: CHUNK }], "an exact multiple has no empty tail chunk");
  assert.deepEqual(chunkPlan(0), [{ start: 0, len: 0 }]);
  assert.equal(CHUNK % (256 * 1024), 0, "Drive needs non-final chunks in 256 KiB multiples");
  assert.throws(() => chunkPlan(10, 1000), RangeError);
  const ranges = chunkPlan(size).map((c) => contentRange(c.start, c.len, size));
  assert.equal(ranges.at(-1), `bytes ${2 * CHUNK}-${size - 1}/${size}`);
});

test("nextOffset reads Drive's 308 Range header", () => {
  assert.equal(nextOffset("bytes=0-67108863"), CHUNK);
  assert.equal(nextOffset(null), 0, "no Range: Drive holds nothing yet");
  assert.equal(nextOffset("garbage"), 0);
});

test("parseUploadArgs: --mkdir and --folder modes, both flag spellings, and the refusals", () => {
  const id = "1AbCdEfGhIjKlMnOp";
  assert.deepEqual(parseUploadArgs(["--mkdir", "codex history"]),
    { mode: "mkdir", name: "codex history", parent: null, folder: null, files: [], tar: false });
  assert.equal(parseUploadArgs(["--mkdir=x", `--parent=${id}`]).parent, id);
  const up = parseUploadArgs(["--folder", id, "a.tar", "b.json", "--tar"]);
  assert.deepEqual([up.mode, up.folder, up.files, up.tar], ["upload", id, ["a.tar", "b.json"], true]);
  assert.deepEqual(parseUploadArgs(["--folder", id, "--", "--odd-name"]).files, ["--odd-name"]);
  assert.throws(() => parseUploadArgs([]), /usage/);
  assert.throws(() => parseUploadArgs(["--folder", id]), /at least one file/);
  assert.throws(() => parseUploadArgs(["--folder", "bad id!", "f"]), /not a Drive id/);
  assert.throws(() => parseUploadArgs(["--mkdir", "x", "--folder", id]), /not both/);
  assert.throws(() => parseUploadArgs(["--mkdir", "x", "f"]), /folder name only/);
  assert.throws(() => parseUploadArgs(["--mkdir"]), /needs a value/);
  assert.throws(() => parseUploadArgs(["--folder", id, "f", "--parent", id]), /goes with --mkdir/);
  assert.throws(() => parseUploadArgs(["--folder", id, "f", "--bogus"]), /unknown flag/);
  assert.equal(folderUrl(id), `https://drive.google.com/drive/folders/${id}`);
});

test("resolveInputs refuses a directory without --tar and a missing path", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drive-upload-"));
  try {
    const file = path.join(dir, "f.txt");
    fs.writeFileSync(file, "x");
    assert.deepEqual(resolveInputs([file]), [{ src: file, dir: false }]);
    assert.throws(() => resolveInputs([dir]), /is a directory: pass --tar/);
    assert.deepEqual(resolveInputs([dir], { tar: true }), [{ src: dir, dir: true }]);
    assert.throws(() => resolveInputs([path.join(dir, "missing")]), /not found/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("CLIs: --help exits 0 with usage; bad args and a bare directory exit 2 before any gcloud call", () => {
  // PATH without gcloud proves nothing reached it: a token read would fail differently (exit 1).
  const run = (tool, args) => nodeRun(path.join(ROOT, "tools/env", tool), args, { PATH: path.dirname(process.execPath) });
  for (const tool of ["drive-login.mjs", "drive-upload.mjs"]) {
    const r = run(tool, ["--help"]);
    assert.equal(r.status, 0, tool);
    assert.equal(r.stdout.split(" ").slice(0, 3).join(" "), `usage: node tools/env/${tool}`, tool);
  }
  assert.equal(run("drive-login.mjs", ["--bogus"]).status, 2);
  assert.equal(run("drive-upload.mjs", ["--bogus"]).status, 2);
  const r = run("drive-upload.mjs", ["--folder", "1AbCdEfGhIjKlMnOp", "tools"]);
  assert.equal(r.status, 2);
  assert.equal(r.stderr.trim(), "tools is a directory: pass --tar to upload it as <name>.tar.gz");
});

test("checkSessionUrl accepts only https on googleapis.com", () => {
  for (const ok of ["https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=x",
    "https://content.googleapis.com/upload/x", "HTTPS://WWW.GOOGLEAPIS.COM/upload/x"]) {
    assert.equal(checkSessionUrl(ok), null, ok);
  }
  for (const bad of ["http://www.googleapis.com/upload/x", "https://evil.example/upload/x",
    "https://googleapis.com.evil.example/x", "https://evilgoogleapis.com/x", "https://www.googleapis.com:8443/x",
    "https://user:pw@www.googleapis.com/x", "/upload/drive/v3/files", "", null, undefined]) {
    assert.ok(checkSessionUrl(bad) instanceof Error, String(bad));
  }
});

/** A fake Response for the scripted fetch. */
const resp = (status, { headers = {}, body = {} } = {}) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => body, text: async () => JSON.stringify(body),
});
const SESSION = "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=abc";

/** Run uploadFile on a small temp file with fetch answered from `script` in order; returns { out|err, calls }. */
async function scripted(script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drive-upload-"));
  const file = path.join(dir, "f.bin");
  fs.writeFileSync(file, "0123456789");
  const calls = [];
  const sleeps = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, method: init.method, range: init.headers["Content-Range"] ?? null });
    const step = script.shift();
    if (!step) throw new Error("unexpected extra fetch");
    if (step instanceof Error) throw step;
    return step;
  };
  try {
    const out = await uploadFile("1AbCdEfGhIjKlMnOp", file, { fetchFn, token: () => "fake-token", sleep: async (ms) => { sleeps.push(ms); } });
    return { out, calls, sleeps };
  } catch (err) {
    return { err, calls, sleeps };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("uploadFile refuses a session Location off googleapis.com before any PUT", async () => {
  const r = await scripted([resp(200, { headers: { location: "https://evil.example/upload?id=1" } })]);
  assert.match(r.err.message, /not https on googleapis\.com.*refusing to send the token/);
  assert.equal(r.calls.length, 1, "only the session-start POST went out");
});

test("uploadFile: a network error in the status probe spends a retry, then the upload resumes", async () => {
  const net = () => new TypeError("fetch failed");
  const r = await scripted([
    resp(200, { headers: { location: SESSION } }),
    net(), // chunk PUT fails
    net(), // status probe fails: retry, do not abort
    resp(308, { headers: { range: "bytes=0-3" } }), // probe: Drive holds 4 bytes
    resp(201, { body: { id: "file1", size: "10" } }),
  ]);
  assert.equal(r.err, undefined, r.err?.message);
  assert.deepEqual(r.out, { id: "file1", size: "10" });
  assert.deepEqual(r.calls.map((c) => c.range), [null, "bytes 0-9/10", "bytes */10", "bytes */10", "bytes 4-9/10"]);
  assert.deepEqual(r.sleeps, [2000, 4000], "each failure backs off longer");
});

test("uploadFile: probes that keep failing stop after 4 retries; a non-transient probe error stops at once", async () => {
  const net = () => new TypeError("fetch failed");
  const r = await scripted([resp(200, { headers: { location: SESSION } }), resp(503), net(), net(), net(), net()]);
  assert.match(r.err.message, /upload status: fetch failed/);
  assert.equal(r.calls.length, 6, "start + PUT + 4 probes");
  const gone = await scripted([resp(200, { headers: { location: SESSION } }), resp(500), resp(404)]);
  assert.match(gone.err.message, /upload status: HTTP 404/);
  assert.equal(gone.calls.length, 3);
});
