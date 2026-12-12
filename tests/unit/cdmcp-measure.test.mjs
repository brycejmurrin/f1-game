// cdmcp-measure.test.mjs — guards the Chromium MCP background measure harness.
// Does NOT launch Chromium (that is minutes + SwiftShader). Checks CLI surface,
// log terminal-marker contract, and that the bg launcher exists.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import { MARKER, owned } from "../../tools/mcp/cdmcp-bg.mjs";
import { processBirth } from "../../tools/lib/process-tree.mjs";
const MEASURE = path.join(ROOT, "tools/mcp/cdmcp-measure.py");
const LAMPS = path.join(ROOT, "tools/mcp/cdmcp-lamps.py");
const LAMPS_TUNE = path.join(ROOT, "tools/mcp/cdmcp-lamps-tune.py");
const CLI = path.join(ROOT, "tools/mcp/cdmcp-cli.py");
const BG = path.join(ROOT, "tools/mcp/cdmcp-bg.mjs");
const N10 = path.join(ROOT, "tools/lighting/look-survey-n10.mjs");

test("apex-shot build failure refuses server reuse/start and MCP navigation", () => {
  const r = spawnSync("python3", ["-c", `
import importlib.util, subprocess, tempfile
from pathlib import Path
spec = importlib.util.spec_from_file_location("cdmcp_cli", ${JSON.stringify(CLI)})
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
with tempfile.TemporaryDirectory(dir=${JSON.stringify(path.join(ROOT, "scratch"))}) as d:
    m.ROOT = Path(d)
    builder = m.ROOT / "tools/gen/ensure-built.mjs"
    builder.parent.mkdir(parents=True)
    builder.write_text('console.error("fixture builder failed"); process.exit(7);')
    def forbidden(*args, **kwargs):
        raise AssertionError("server or MCP continued after failed build")
    original_popen = subprocess.Popen
    def only_builder(argv, *args, **kwargs):
        if argv[0] != "node":
            forbidden()
        return original_popen(argv, *args, **kwargs)
    m._port_open = forbidden
    m.subprocess.Popen = only_builder
    m.McpClient = forbidden
    try:
        m.cmd_apex_shot(["--no-file"])
    except subprocess.CalledProcessError as e:
        assert e.returncode == 7, e
    else:
        raise AssertionError("failed builder was ignored")
print("refused before server and MCP")
`], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(r.stdout, "refused before server and MCP\n");
  assert.equal(r.stderr, "fixture builder failed\n");
});

test("cdmcp-measure.py and cdmcp-bg.mjs exist and are executable-ish", () => {
  assert.ok(fs.existsSync(MEASURE));
  assert.ok(fs.existsSync(BG));
  const py = fs.readFileSync(MEASURE, "utf8");
  assert.match(py, /= run (passed|failed|timedout|interrupted)/);
  assert.match(py, /artifacts\/logs\/cdmcp-measure\.log/);
  assert.match(py, /roots\/list/);
  const bg = fs.readFileSync(BG, "utf8");
  assert.match(bg, /cdmcp-measure\.py/);
  assert.match(bg, /--status/);
  assert.match(bg, /= run \(passed\|failed\|timedout\|interrupted\)/);
});

test("cdmcp-cli.py advertises roots so filePath writes under /workspace work", () => {
  assert.ok(fs.existsSync(CLI));
  const py = fs.readFileSync(CLI, "utf8");
  assert.match(py, /roots\/list/);
  assert.match(py, /listChanged/);
  assert.match(py, /file:\/\/\{ROOT\}/);
});

test("cdmcp-lamps.py exists with terminal-marker log contract", () => {
  assert.ok(fs.existsSync(LAMPS));
  const py = fs.readFileSync(LAMPS, "utf8");
  assert.match(py, /= run (passed|failed|timedout|interrupted)/);
  assert.match(py, /artifacts\/logs\/cdmcp-lamps\.log/);
  assert.match(py, /lampDensity/);
  assert.match(py, /--bg/);
  assert.match(py, /--status/);
});

test("cdmcp-lamps-tune.py asserts dens + warmth + energy with terminal marker", () => {
  assert.ok(fs.existsSync(LAMPS_TUNE));
  const py = fs.readFileSync(LAMPS_TUNE, "utf8");
  assert.match(py, /= run (passed|failed|timedout|interrupted)/);
  assert.match(py, /artifacts\/logs\/cdmcp-lamps-tune\.log/);
  assert.match(py, /lampDensity/);
  assert.match(py, /lampTemp/);
  assert.match(py, /poolEnergy/);
  assert.match(py, /meanLampRGB/);
  assert.match(py, /rOverB/);
  assert.match(py, /--bg/);
  assert.match(py, /--port/);
  assert.match(py, /APEX_PORT/);
});

test("apex lightState documents meanLampRGB / bakedLights / lampPosts probes", () => {
  const apex = fs.readFileSync(path.join(ROOT, "js/agent/apex.js"), "utf8");
  assert.match(apex, /meanLampRGB/);
  assert.match(apex, /bakedLights/);
  assert.match(apex, /_alwaysLights/);
  assert.match(apex, /lampPosts/);
  const hooks = fs.readFileSync(path.join(ROOT, "docs/DEBUG-HOOKS.md"), "utf8");
  assert.match(hooks, /meanLampRGB/);
  assert.match(hooks, /cdmcp-lamps-tune/);
});

test("cdmcp-measure --help exits 0 and lists profiles", () => {
  const r = spawnSync("python3", [MEASURE, "--help"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /boot/);
  assert.match(r.stdout, /--bg/);
  assert.match(r.stdout, /artifacts\/logs/);
});

test("cdmcp-lamps --help exits 0 and mentions background mode", () => {
  const r = spawnSync("python3", [LAMPS, "--help"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /--bg/);
  assert.match(r.stdout, /--port/);
  assert.match(r.stdout, /APEX_PORT|--only/);
});

test("cdmcp-lamps-tune --help exits 0 and lists slider assertions", () => {
  const r = spawnSync("python3", [LAMPS_TUNE, "--help"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /--bg/);
  assert.match(r.stdout, /--port/);
  assert.match(r.stdout, /lampTemp|LAMP TEMPERATURE|warmth/i);
});

test("cdmcp-measure and cdmcp-lamps honour APEX_PORT in --help defaults", () => {
  const env = { ...cleanEnv(), APEX_PORT: "3462" };
  const m = spawnSync("python3", [MEASURE, "--help"], { encoding: "utf8", env });
  assert.equal(m.status, 0, m.stderr);
  assert.match(m.stdout, /3462/);
  const l = spawnSync("python3", [LAMPS, "--help"], { encoding: "utf8", env });
  assert.equal(l.status, 0, l.stderr);
  assert.match(l.stdout, /3462/);
  const t = spawnSync("python3", [LAMPS_TUNE, "--help"], { encoding: "utf8", env });
  assert.equal(t.status, 0, t.stderr);
  assert.match(t.stdout, /3462/);
});

test("cdmcp-lamps.py documents --port and APEX_PORT", () => {
  const py = fs.readFileSync(LAMPS, "utf8");
  assert.match(py, /--port/);
  assert.match(py, /APEX_PORT/);
  assert.match(py, /--only/);
  assert.match(py, /--limit/);
});

test("cdmcp-bg with no args exits 2 and prints usage", () => {
  const r = spawnSync("node", [BG], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.equal(r.stderr + r.stdout, "usage: node tools/mcp/cdmcp-bg.mjs <boot|ui|full> [--port N] [--url URL] [--force]\n       node tools/mcp/cdmcp-bg.mjs --status | --wait | --stop\n       node tools/mcp/cdmcp-bg.mjs --help\n");
});

test("cdmcp-bg --help exits 0 and does NOT detach a measure", () => {
  // Regression 2026-10-01: --help fell into start(), which rewrites a leading
  // `--…` as `boot --…` and spawned Chromium. Must stay side-effect-free.
  const before = fs.existsSync(path.join(ROOT, "artifacts/logs/cdmcp-bg.json"))
    ? fs.readFileSync(path.join(ROOT, "artifacts/logs/cdmcp-bg.json"), "utf8")
    : null;
  const r = spawnSync("node", [BG, "--help"], { encoding: "utf8", cwd: ROOT, timeout: 5000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "usage: node tools/mcp/cdmcp-bg.mjs <boot|ui|full> [--port N] [--url URL] [--force]\n       node tools/mcp/cdmcp-bg.mjs --status | --wait | --stop\n       node tools/mcp/cdmcp-bg.mjs --help\n");
  const after = fs.existsSync(path.join(ROOT, "artifacts/logs/cdmcp-bg.json"))
    ? fs.readFileSync(path.join(ROOT, "artifacts/logs/cdmcp-bg.json"), "utf8")
    : null;
  assert.equal(after, before, "cdmcp-bg --help must not rewrite the bg state file");
});

test("cdmcp-cli --help exits 0 (not 'unknown: --help')", () => {
  const r = spawnSync("python3", [CLI, "--help"], { encoding: "utf8", timeout: 5000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /list-tools/);
  assert.match(r.stdout, /apex-shot/);
  assert.equal(r.stderr, "");
});

test("cdmcp-bg --status is safe when idle", () => {
  const r = spawnSync("node", [BG, "--status"], { encoding: "utf8", cwd: ROOT });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "cdmcp-measure   (no run recorded)\n");
});

test("look-survey settles 1.6s only on day/dark rebuild, not every weather flip", () => {
  const py = fs.readFileSync(CLI, "utf8");
  assert.match(py, /def look_settle_js/);
  assert.match(py, /def sort_combos_min_rebuild/);
  assert.match(py, /sessionDark|tod !== "day"/);
  assert.match(py, /builtNight/);
  assert.match(py, /const rebuilt = prevDark == null \|\| nowDark !== prevDark/);
  assert.match(py, /if \(prevTod !== tod && a\.setTimeOfDay\)/);
  assert.match(py, /await a\.race/);
  assert.match(py, /await a\.awaitPresent/);
  assert.match(py, /pageId/);
  assert.doesNotMatch(py, /await wait\(1600\)/);
  const help = spawnSync("python3", [CLI, "look-survey", "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--plan/);
  assert.match(help.stdout, /tod\|wx|time-of-day|weather/i);
});

test("look-survey-sheet.py writes ignored artifacts/lighting/sheets grids", () => {
  const sheet = path.join(ROOT, "tools/lighting/look-survey-sheet.py");
  assert.ok(fs.existsSync(sheet));
  const py = fs.readFileSync(sheet, "utf8");
  assert.match(py, /artifacts.*lighting.*sheets/s);
  assert.doesNotMatch(py, /OUT = ROOT \/ "docs"/);
  assert.match(py, /--ready/);
  const help = spawnSync("python3", [sheet, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--ready/);
  assert.match(help.stdout, /20 PNGs|shots/);
});

test("sort_combos_min_rebuild groups sessionDark so loadTrack flips once", () => {
  const r = spawnSync("python3", ["-c", `
import importlib.util
from pathlib import Path
p = Path("tools/mcp/cdmcp-cli.py")
spec = importlib.util.spec_from_file_location("cdmcp_cli", p)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
combos = [("night","rain"),("day","dry"),("dawn","wet"),("day","fog"),("dusk","dry")]
dark_first = m.sort_combos_min_rebuild(combos, True)
assert [c[0] == "day" for c in dark_first] == [False, False, False, True, True], dark_first
day_first = m.sort_combos_min_rebuild(combos, False)
assert [c[0] == "day" for c in day_first] == [True, True, False, False, False], day_first
js = m.look_settle_js("dawn", "wet", 0.12, "dawn", True)
assert "await wait(1600)" not in js
assert "builtNight" in js
print("ok")
`], { encoding: "utf8", cwd: ROOT });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(r.stdout, "ok\n");
});

test("N10 look-survey command is dry-runnable and targets ignored artifacts", () => {
  assert.ok(fs.existsSync(N10));
  const r = spawnSync("node", [N10, "--dry-run"], {
    encoding: "utf8",
    cwd: ROOT,
    timeout: 5000,
  });
  assert.equal(r.status, 0, r.stderr);
  // The ids come from the plan the command itself runs, not a copied list.
  const plan = JSON.parse(fs.readFileSync(path.join(ROOT, "tools/lighting/look-survey-n10.json"), "utf8"));
  assert.ok(plan.tracks.length >= 1, "the N10 plan names circuits");
  for (const { id } of plan.tracks) assert.match(r.stdout, new RegExp(`\\b${id}\\b`));
  assert.equal(r.stdout, "tracks: anderstorp, brands_hatch, buddh, dijon, donington, fuji, jerez, korea, mont_tremblant, mosport, okayama, zolder\n$ python3 tools/mcp/cdmcp-cli.py look-survey --plan tools/lighting/look-survey-n10.json\n$ python3 tools/lighting/look-survey-sheet.py anderstorp brands_hatch buddh dijon donington fuji jerez korea mont_tremblant mosport okayama zolder --out artifacts/lighting/sheets\n");
});

test("lamps tuner fatal navigation keeps exit, terminal marker and report failed", () => {
  const script = `
import importlib.util,json,tempfile,types
from pathlib import Path
spec=importlib.util.spec_from_file_location("lamps", ${JSON.stringify(LAMPS_TUNE)})
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
with tempfile.TemporaryDirectory(dir=${JSON.stringify(path.join(ROOT, "scratch"))}) as d:
    root=Path(d)
    (root/"version.json").write_text('{"build":1}')
    m.ROOT=root;m.OUT=root/"out";m.STATUS_PATH=root/"status";m.JSON_PATH=root/"report.json"
    class Client:
        def __init__(self,**kw):pass
        def start(self):pass
        def call(self,*a):return "ERR_CONNECTION_REFUSED"
        def close(self):pass
    class Log:
        def log(self,*a):pass
        def terminal(self,status):self.status=status
    m.load_cdmcp=lambda:types.SimpleNamespace(McpClient=Client,text_result=lambda r:r)
    log=Log()
    code=m.run(log,"http://127.0.0.1:1",shots=False)
    print(json.dumps({"exit":code,"terminal":log.status,"status":m.STATUS_PATH.read_text().splitlines()[0],"failures":json.loads(m.JSON_PATH.read_text())["failures"]}))
`;
  const r = spawnSync("python3", ["-c", script], { cwd: ROOT, encoding: "utf8", timeout: 5000 });
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.exit, 1);
  assert.equal(result.terminal, "failed");
  assert.equal(result.status, "failed");
  assert.equal(result.failures.join("\n"), "navigation failed: ERR_CONNECTION_REFUSED");
});

test("measure retains complete private JSON beyond the former saved-character cap", () => {
  const script = `
import contextlib, importlib.util, io, json, pathlib, stat, tempfile
spec=importlib.util.spec_from_file_location("measure", "tools/mcp/cdmcp-measure.py")
m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
with tempfile.TemporaryDirectory() as directory:
    m.ROOT=pathlib.Path(directory); m.LOGDIR=m.ROOT/"logs"
    m.LOG_PATH=m.LOGDIR/"measure.log"; m.JSON_PATH=m.LOGDIR/"measure.json"
    m.LOGDIR.mkdir(); m.JSON_PATH.write_text("old"); m.JSON_PATH.chmod(0o644)
    class Client:
        def __init__(self,*args): pass
        def start(self): pass
        def close(self): pass
    m.McpClient=Client
    def boot(c,log,url,summary): summary.update(boot={"ok":True},payload="x"*600000,tail="retained")
    m.measure_boot=boot
    with contextlib.redirect_stdout(io.StringIO()): code=m.run_measure("boot","about:blank")
    result=json.loads(m.JSON_PATH.read_text())
    assert code==0 and result["status"]=="passed" and result["tail"]=="retained"
    assert result["payload"]=="x"*600000
    assert stat.S_IMODE(m.JSON_PATH.stat().st_mode)==0o600
print("ok")
`;
  const r = spawnSync("python3", ["-c", script], { cwd: ROOT, encoding: "utf8", timeout: 5000 });
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout.trim(), "ok");
});

// #11031: the Python MCP clients and the probe-mcp chrome daemon's /call gate.
// G451: probe-mcp parse_call_request refuses a foreign Host/Origin, a non-JSON Content-Type, an
// oversized body and a non-object body. G452/G453: cdmcp-cli and cdmcp-measure McpClient against a
// fake child that floods stderr and answers concurrent requests (no Chromium, no network).

const py = (code) => spawnSync("python3", ["-I", "-c", code], { cwd: ROOT, encoding: "utf8", timeout: 60000 });
const load = (name, rel) => `
import importlib.util
spec = importlib.util.spec_from_file_location(${JSON.stringify(name)}, ${JSON.stringify(path.join(ROOT, rel))})
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
`;

test("G451 probe-mcp /call refuses cross-origin, non-JSON, oversized and non-object requests", () => {
  const r = py(`${load("probe", "tools/mcp/probe-mcp.py")}
import io, json
def call(headers, body=b"{}"):
    h = {"Host": "127.0.0.1:3712", "Content-Type": "application/json", "Content-Length": str(len(body))}
    h.update(headers)
    h = {k: v for k, v in h.items() if v is not None}
    return m.parse_call_request(h, io.BytesIO(body))
ok = json.dumps({"name": "chrome_list_pages", "arguments": {}}).encode()
assert call({}, ok) == (200, {"name": "chrome_list_pages", "arguments": {}}), call({}, ok)
assert call({"Origin": "http://127.0.0.1:3456"}, ok)[0] == 200
assert call({"Host": "localhost:3712"}, ok)[0] == 200
assert call({"Host": "[::1]:3712"}, ok)[0] == 200
assert call({"Content-Type": "application/json; charset=utf-8"}, ok)[0] == 200
assert call({"Origin": "https://evil.example"}, ok)[0] == 403
assert call({"Origin": "null"}, ok)[0] == 403
assert call({"Host": "evil.example:3712"}, ok)[0] == 403, "DNS rebinding: a foreign Host"
assert call({"Host": None}, ok)[0] == 403
assert call({"Content-Type": "text/plain"}, ok)[0] == 415, "a no-cors simple POST"
assert call({"Content-Type": None}, ok)[0] == 415
assert call({"Content-Length": str(m.CALL_BODY_MAX + 1)}, ok)[0] == 413
assert call({"Content-Length": "-5"}, ok)[0] == 413
assert call({"Content-Length": "abc"}, ok)[0] == 400
for bad in (b"[1,2]", b'"x"', b"7", b"null", b"not json", b'{"arguments": [1]}'):
    code, out = call({}, bad)
    assert code == 400 and "error" in out, (bad, code, out)
print("ok")
`);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(r.stdout.trim(), "ok");
});

// The fake child floods stderr well past a 64 KiB pipe buffer BEFORE answering, then echoes each
// request's params back out of order; an undrained stderr pipe blocks it and every request times out.
const FAKE = `
import json, sys, threading
sys.stderr.write(("chatty child log line " * 8 + "\\n") * 4000); sys.stderr.flush()
lock = threading.Lock()
def answer(msg):
    with lock:
        if msg.get("method") == "never":
            return
        sys.stderr.write("noise %s\\n" % msg.get("id")); sys.stderr.flush()
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": {"echo": msg.get("params")}}) + "\\n")
        sys.stdout.flush()
for line in sys.stdin:
    msg = json.loads(line)
    if "id" not in msg:
        continue
    threading.Timer(0.001 * (msg["id"] % 7), answer, (msg,)).start()
`;

for (const [label, rel, make] of [
  ["cdmcp-cli", "tools/mcp/cdmcp-cli.py", "m.McpClient(cmd=[sys.executable, '-c', FAKE])"],
  ["cdmcp-measure", "tools/mcp/cdmcp-measure.py", "m.McpClient(type('L', (), {'line': lambda self, s: None})(), cmd=[sys.executable, '-c', FAKE])"],
]) {
  test(`G452/G453 ${label} McpClient: noisy stderr plus concurrent requests complete, timeouts are popped`, { timeout: 60000 }, () => {
    const r = py(`${load(label.replace("-", "_"), rel)}
import sys, threading
FAKE = ${JSON.stringify(FAKE)}
c = ${make}
errors, results = [], {}
def worker(t):
    try:
        for i in range(25):
            key = "%d-%d" % (t, i)
            got = c._request("echo", {"k": key}, timeout=20)
            results[key] = got["echo"]["k"]
    except Exception as e:  # noqa: BLE001
        errors.append(repr(e))
threads = [threading.Thread(target=worker, args=(t,)) for t in range(8)]
for t in threads: t.start()
for t in threads: t.join(40)
assert not errors, errors[:3]
assert len(results) == 200 and all(k == v for k, v in results.items()), len(results)
try:
    c._request("never", timeout=0.3)
except TimeoutError:
    pass
else:
    raise AssertionError("no timeout")
assert c._pending == {}, c._pending
assert len(c.stderr_tail) > 0
c.proc.kill()
print("ok")
`);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(r.stdout.trim(), "ok");
  });
}

// cdmcp-bg (#11490 m2): a state PID that is not the recorded measure is never signalled, waited on or "running".
const BIRTH = "proc:00000000-0000-0000-0000-000000000001:42";

test("owned: marker in the command line AND the recorded birth, else not ours", () => {
  const st = { pid: 4242, marker: MARKER, birth: BIRTH };
  const live = { read: () => `python3 ${MARKER} boot`, birthOf: () => BIRTH };
  assert.equal(owned(st, live), true);
  assert.equal(owned(st, { ...live, birthOf: () => "proc:00000000-0000-0000-0000-000000000001:43" }), false, "PID reused");
  assert.equal(owned(st, { ...live, read: () => "/usr/sbin/sshd -D" }), false, "another program");
  assert.equal(owned(st, { read: () => null, birthOf: () => null }), false, "gone");
  assert.equal(owned({ pid: 4242 }, live), false, "a pre-#11490 state proves nothing");
  assert.equal(owned(null, live), false);
});

test("a state PID owned by another process: --status is not running and --stop sends nothing", async () => {
  fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "cdmcp-bg-"));
  // an unrelated live process this test launched (and alone kills)
  const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { detached: true, stdio: "ignore" });
  const exited = new Promise((r) => other.once("exit", (code, sig) => r(sig)));
  try {
    const cli = (arg) => nodeRun(BG, [arg], { APEX_CDMCP_BG_DIR: dir });
    for (const st of [
      { pid: other.pid, marker: MARKER, birth: processBirth(other.pid) },                      // right birth, wrong program
      { pid: other.pid, marker: "node", birth: "proc:00000000-0000-0000-0000-000000000009:1" }, // right program, wrong birth
      { pid: other.pid },                                                                      // no identity recorded
    ]) {
      fs.writeFileSync(path.join(dir, "cdmcp-bg.json"), JSON.stringify(st));
      const status = cli("--status");
      assert.equal(status.status, 0, status.stderr);
      assert.equal(status.stdout.trim().split(/\s{2,}/)[2], "died before finishing", JSON.stringify(st));
      const stop = cli("--stop");
      assert.equal(stop.status, 0, stop.stderr);
      assert.equal(stop.stdout, `nothing running (pid=${other.pid} is not ours: gone, or its identity does not match; left alone)\n`);
      const wait = cli("--wait");
      assert.equal(wait.status, 1, "returns at once with the died outcome, never loops on a foreign PID");
    }
    assert.equal(other.exitCode, null, "the unrelated process is still alive");
    assert.doesNotThrow(() => process.kill(other.pid, 0));
  } finally {
    other.kill("SIGKILL");
    await exited;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
