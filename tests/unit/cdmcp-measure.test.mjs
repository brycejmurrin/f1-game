// cdmcp-measure.test.mjs — guards the Chromium MCP background measure harness.
// Does NOT launch Chromium (that is minutes + SwiftShader). Checks CLI surface,
// log terminal-marker contract, and that the bg launcher exists.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanEnv } from "../helpers/clean-env.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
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
