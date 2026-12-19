// codex-login.test.mjs — the pure parsers of tools/env/codex-login.mjs, offline:
// no network, no real codex binary, no login started.
import test from "node:test";
import assert from "node:assert/strict";
import { parseDeviceAuth, stripAnsi, maskEmails, parseArgs, websocketsOk, WEBSOCKETS_SPEC, restoreSavedLogin, codexEnv } from "../../tools/env/codex-login.mjs";

// Shape of Codex CLI 0.178 `codex login --device-auth` output (synthetic code, ANSI as the CLI emits it).
const CLI_0178 =
  "\nFollow these steps to sign in with ChatGPT using device code authorization:\n\n" +
  "1. Open this link in your browser and sign in to your account\n" +
  "   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\n\n" +
  "2. Enter this one-time code \x1b[90m(expires in 15 minutes)\x1b[0m\n" +
  "   \x1b[94mABCD-12EF\x1b[0m\n\n" +
  "Continue only if you started this login in Codex. If a website or another person gave you this code, cancel.\n";

test("parses the URL and one-time code out of ANSI-coloured 0.178 output", () => {
  const p = parseDeviceAuth(CLI_0178);
  assert.deepEqual(p, { url: "https://auth.openai.com/codex/device", code: "ABCD-12EF", ready: true, done: false, error: null });
});

test("not ready while the CLI is still requesting the code", () => {
  const p = parseDeviceAuth("Preparing device code login\r\nRequesting a one-time code...\n");
  assert.equal(p.ready, false);
  assert.equal(p.code, null);
  assert.equal(p.error, null, "\"one-time code...\" is a prompt, not a failure");
});

test("a partial log (URL only) is not ready", () => {
  const half = CLI_0178.slice(0, CLI_0178.indexOf("2. Enter"));
  const p = parseDeviceAuth(half);
  assert.equal(p.url, "https://auth.openai.com/codex/device");
  assert.equal(p.ready, false);
});

test("the code may sit on the prompt's own line; prose words are never taken as the code", () => {
  const p = parseDeviceAuth("Open this link: https://example.test/device.\nEnter this one-time code: WXYZ-9876 (expires in 15 minutes)\n");
  assert.equal(p.url, "https://example.test/device");
  assert.equal(p.code, "WXYZ-9876");
});

test("success and failure states map to fixed reasons", () => {
  assert.equal(parseDeviceAuth(CLI_0178 + "Successfully logged in\n").done, true);
  assert.equal(parseDeviceAuth(CLI_0178 + "Successfully logged in\n").error, null);
  assert.equal(parseDeviceAuth("Error: device code login is not enabled for this workspace\n").error, "device_auth_not_enabled");
  assert.equal(parseDeviceAuth(CLI_0178 + "Error: the device code expired\n").error, "code_expired");
  assert.equal(parseDeviceAuth("Error: failed to request device code: 500\n").error, "login_failed");
  assert.equal(parseDeviceAuth(CLI_0178).error, null, "\"expires in 15 minutes\" is not an expiry");
});

test("stripAnsi and maskEmails", () => {
  assert.equal(stripAnsi("\x1b[1;94mX\x1b[0m\r"), "X");
  assert.equal(maskEmails("Logged in using ChatGPT (someone.x+y@example.org)"), "Logged in using ChatGPT (<email>)");
  assert.equal(maskEmails("Logged in using ChatGPT"), "Logged in using ChatGPT");
});

test("parseArgs modes, timeout and unknown flags", () => {
  assert.deepEqual(parseArgs([]), { mode: "login", force: false, timeout: 60 });
  assert.equal(parseArgs(["--status"]).mode, "status");
  assert.equal(parseArgs(["--deps"]).mode, "deps");
  assert.deepEqual(parseArgs(["--force", "--timeout=5"]), { mode: "login", force: true, timeout: 5 });
  assert.equal(parseArgs(["--restore"]).mode, "restore");
  assert.throws(() => parseArgs(["--nope"]), /unknown argument/);
});

test("websockets version range matches the exporter's >=15,<17", () => {
  assert.equal(WEBSOCKETS_SPEC, "websockets>=15,<17");
  for (const v of ["15.0", "16.1.1\n"]) assert.equal(websocketsOk(v), true, v);
  for (const v of ["14.2", "17.0", "", undefined, "x"]) assert.equal(websocketsOk(v), false, String(v));
});

test("restoreSavedLogin writes the saved sign-in once, 0600, and never over an existing file", () => {
  const b64 = Buffer.from('{"tokens":{"access_token":"saved-secret"}}').toString("base64");
  const env = { APEX_CODEX_AUTH_JSON_B64: b64, APEX_CODEX_HOME: "/saved/codex" };
  const files = new Map(), calls = [];
  const io = {
    existsSync: (f) => files.has(f),
    mkdirSync: (d, o) => calls.push(["mkdir", d, o.mode]),
    writeFileSync: (f, text, o) => { files.set(f, text); calls.push(["write", f, o.mode]); },
  };
  const first = restoreSavedLogin(env, io);
  assert.deepEqual(first, { ok: true, reason: "restored", home: "/saved/codex" });
  assert.deepEqual(calls, [["mkdir", "/saved/codex", 0o700], ["write", "/saved/codex/auth.json", 0o600]]);
  assert.equal(JSON.parse(files.get("/saved/codex/auth.json")).tokens.access_token, "saved-secret");
  assert.ok(!JSON.stringify(first).includes("saved-secret"), "the result never carries the value");
  assert.equal(restoreSavedLogin(env, io).reason, "kept");
  assert.equal(calls.length, 2, "an existing file is left alone (the CLI refreshes tokens in place)");
});

test("restoreSavedLogin refuses a missing or malformed saved sign-in; codexEnv selects the saved home", () => {
  const io = { existsSync: () => false, mkdirSync: () => assert.fail("no write"), writeFileSync: () => assert.fail("no write") };
  assert.deepEqual(restoreSavedLogin({}, io), { ok: false, reason: "no_saved_login", home: null });
  assert.equal(restoreSavedLogin({ APEX_CODEX_HOME: "/saved/codex" }, io).reason, "no_saved_login");
  assert.equal(restoreSavedLogin({ APEX_CODEX_AUTH_JSON_B64: "bm90IGpzb24=", HOME: "/h" }, io).reason, "saved_login_not_json");
  assert.equal(codexEnv({ APEX_CODEX_AUTH_JSON_B64: "e30=", HOME: "/h", CODEX_HOME: "/other" }).CODEX_HOME, "/h/.codex-apex");
  const plain = { HOME: "/h" };
  assert.equal(codexEnv(plain), plain, "no saved sign-in: the environment is passed through");
});
