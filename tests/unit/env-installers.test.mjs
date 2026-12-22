// env-installers: codex-setup.sh and install-lint-bins.sh report the right outcome (#11540 m2).
// Each installer runs from a copy in a scratch fixture with stubbed npm/go, never against this system.
import "../helpers/git-fixture-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

function fixtureDir(t, prefix) {
  const scratch = path.join(ROOT, "scratch");
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function copyScript(dir, rel) {
  const dest = path.join(dir, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(path.join(ROOT, rel), dest);
  return dest;
}

/** The output lines that start with `prefix`. */
const lines = (text, prefix) => text.split("\n").filter((l) => l.startsWith(prefix));

function stub(binDir, name, body) {
  fs.mkdirSync(binDir, { recursive: true });
  const p = path.join(binDir, name);
  fs.writeFileSync(p, `#!/usr/bin/env bash\n${body}\n`);
  fs.chmodSync(p, 0o755);
}

test("codex-setup.sh exits 0 with a WARN when the checkout has no origin", (t) => {
  const dir = fixtureDir(t, "codex-setup-");
  const script = copyScript(dir, "tools/env/codex-setup.sh");
  stub(path.join(dir, "tools/env"), "mirror-skills.sh", "exit 0");
  const bin = path.join(dir, "stub-bin");
  const cache = path.join(dir, "npm-cache");
  stub(bin, "node", "echo v22.12.0");
  stub(bin, "npm", `if [[ "$1 $2 $3" == "config get cache" ]]; then echo "${cache}"; fi\nexit 0`);
  assert.equal(spawnSync("git", ["init", "-q", dir]).status, 0);
  const r = spawnSync("bash", [script], {
    encoding: "utf8", timeout: 30000, env: cleanEnv({ PATH: `${bin}:${process.env.PATH}`, ...sandboxEnv(dir, "tini") }),
  });
  assert.equal(r.status, 0, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
  assert.deepEqual(lines(r.stderr, "WARN Codex setup: could not"), ["WARN Codex setup: could not fetch claude/f1-game-project-26h3ng from origin; skipped the behind check."]);
  assert.deepEqual(lines(r.stderr, "WARN: PID 1"), [], "tini reaps: no PID 1 warning");
  assert.equal(spawnSync("git", ["-C", dir, "config", "core.hooksPath"], { encoding: "utf8" }).stdout.trim(), ".githooks");
});

/** A task checkout `work` cloned from a bare origin whose deploy branch is one commit ahead of it (#12798). */
function behindCheckout(t) {
  const dir = fixtureDir(t, "codex-sync-");
  const git = (cwd, ...args) => {
    const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
    assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const origin = path.join(dir, "origin.git"), seed = path.join(dir, "seed"), work = path.join(dir, "work");
  git(dir, "init", "-q", "--bare", origin);
  git(dir, "init", "-q", seed);
  for (const n of ["a", "b"]) {
    fs.writeFileSync(path.join(seed, `${n}.txt`), n);
    git(seed, "add", "."); git(seed, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", n);
  }
  const tip = git(seed, "rev-parse", "HEAD"), first = git(seed, "rev-parse", "HEAD~1");
  git(seed, "push", "-q", origin, "HEAD:refs/heads/claude/f1-game-project-26h3ng");
  git(dir, "clone", "-q", origin, work);
  git(work, "checkout", "-q", "-B", "task", first);
  copyScript(work, "tools/env/codex-setup.sh");
  stub(path.join(work, "tools/env"), "mirror-skills.sh", "exit 0");
  const bin = path.join(dir, "stub-bin");
  stub(bin, "node", "echo v22.12.0");
  stub(bin, "npm", `if [[ "$1 $2 $3" == "config get cache" ]]; then echo "${path.join(dir, "npm-cache")}"; fi\nexit 0`);
  const run = (extra = {}) => spawnSync("bash", [path.join(work, "tools/env/codex-setup.sh")], {
    encoding: "utf8", timeout: 30000, env: cleanEnv({ PATH: `${bin}:${process.env.PATH}`, ...sandboxEnv(dir, "tini"), ...extra }),
  });
  return { work, git, tip, first, run };
}

test("codex-setup.sh fast-forwards a clean checkout that is only behind the deploy tip", (t) => {
  const { work, git, tip, run } = behindCheckout(t);
  const r = run();
  assert.equal(r.status, 0, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
  assert.deepEqual(lines(r.stdout, "Codex setup: fast-forwarded"), ["Codex setup: fast-forwarded HEAD 1 commit(s) to the tip of claude/f1-game-project-26h3ng."]);
  assert.equal(git(work, "rev-parse", "HEAD"), tip);
  assert.equal(lines(r.stdout, "Codex setup: before claiming").length, 1, "the board-check hint prints");
});

test("codex-setup.sh leaves a checkout with its own commit (or CODEX_SETUP_NO_SYNC) where it is and reports behind", (t) => {
  const { work, git, first, run } = behindCheckout(t);
  const r0 = run({ CODEX_SETUP_NO_SYNC: "1" });
  assert.equal(r0.status, 0, r0.stderr);
  assert.equal(git(work, "rev-parse", "HEAD"), first, "the opt-out keeps HEAD");
  fs.writeFileSync(path.join(work, "own.txt"), "x");
  git(work, "add", "own.txt"); git(work, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "own");
  const own = git(work, "rev-parse", "HEAD");
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(lines(r.stdout, "Codex setup: HEAD is behind"), ["Codex setup: HEAD is behind claude/f1-game-project-26h3ng by 1 commit(s); rebase onto it or report the stale checkout."]);
  assert.equal(git(work, "rev-parse", "HEAD"), own, "a checkout with its own work is never moved");
});

/** Redirect every system path codex-setup.sh writes or reads (HOME, bin dir, profile.d, /proc/1/comm) into `dir`. */
function sandboxEnv(dir, pid1) {
  const home = path.join(dir, "home");
  const binDir = path.join(dir, "usr-local-bin");
  const profileDir = path.join(dir, "profile.d");
  for (const d of [home, binDir, profileDir]) fs.mkdirSync(d, { recursive: true });
  const comm = path.join(dir, "pid1-comm");
  fs.writeFileSync(comm, `${pid1}\n`);
  return { HOME: home, CODEX_SETUP_BIN_DIR: binDir, CODEX_SETUP_PROFILE_DIR: profileDir, CODEX_SETUP_PID1_COMM: comm };
}

test("codex-setup.sh persists Node 22 for later shells, idempotently, and warns on a non-reaping PID 1", (t) => {
  const dir = fixtureDir(t, "codex-node22-");
  const script = copyScript(dir, "tools/env/codex-setup.sh");
  stub(path.join(dir, "tools/env"), "mirror-skills.sh", "exit 0");
  const pin = fs.readFileSync(copyScript(dir, ".nvmrc"), "utf8").trim();
  assert.deepEqual(pin.split(".").map((n, i) => (i ? Number.isInteger(+n) : n)), ["22", true, true], `.nvmrc pins a 22.x.y release, got ${pin}`);
  const bin = path.join(dir, "stub-bin");
  const cache = path.join(dir, "npm-cache");
  // The image's Node 24, and an npm whose `install --prefix X ... node-linux-x64@<pin>` lays down a Node 22 stub.
  stub(bin, "node", 'echo v24.22.3');
  stub(bin, "uname", "echo x86_64");
  stub(bin, "npm", `if [[ "$*" == "config get cache" ]]; then echo "${cache}"; exit 0; fi
if [[ "$1" == install ]]; then
  [[ "$6" == "node-linux-x64@${pin}" ]] || exit 45
  target="$3/node_modules/node-linux-x64/bin"
  mkdir -p "$target"
  printf '#!/usr/bin/env bash\\necho v${pin}\\n' > "$target/node"
  chmod +x "$target/node"
fi
exit 0`);
  assert.equal(spawnSync("git", ["init", "-q", dir]).status, 0);
  const env = cleanEnv({ PATH: `${bin}:${process.env.PATH}`, ...sandboxEnv(dir, "sleep") });
  fs.writeFileSync(path.join(env.HOME, ".bashrc"), "# the image's own bashrc\n");
  fs.writeFileSync(path.join(env.CODEX_SETUP_BIN_DIR, "node"), "#!/bin/sh\necho v24.22.3\n", { mode: 0o755 });
  const run = () => spawnSync("bash", [script], { encoding: "utf8", timeout: 60000, env });
  const r = run();
  assert.equal(r.status, 0, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
  assert.deepEqual(lines(r.stdout, "Codex setup: using Node"), [`Codex setup: using Node v${pin}. For new shells use bash tools/env/codex-setup.sh --run <command>.`]);
  assert.deepEqual(lines(r.stdout, "Codex setup: node -v in a new login shell"), [`Codex setup: node -v in a new login shell: v${pin}`], r.stderr);
  assert.deepEqual(lines(r.stderr, "WARN: PID 1"),
    ["WARN: PID 1 is sleep, which does not reap zombies; tooling-fast re-execs under tools/env/with-subreaper.py"]);

  const node22 = path.join(dir, ".git/codex-setup/node22/bin/node");
  const linked = path.join(env.CODEX_SETUP_BIN_DIR, "node");
  assert.equal(fs.readlinkSync(linked), node22, "the bin dir's node is a symlink to Node 22");
  assert.ok(fs.existsSync(`${linked}.pre-apex`), "the image's real node is kept aside");
  assert.ok(fs.existsSync(path.join(env.CODEX_SETUP_PROFILE_DIR, "apex-node22.sh")), "a profile.d snippet for login shells");

  assert.equal(run().status, 0, "a second run succeeds");
  for (const rc of [".bashrc", ".profile"]) {
    const text = fs.readFileSync(path.join(env.HOME, rc), "utf8");
    assert.equal(text.split("# apex-node22").length - 1, 1, `${rc} carries the source line once after two runs`);
  }
  assert.ok(fs.readFileSync(path.join(env.HOME, ".bashrc"), "utf8").startsWith("# the image's own bashrc\n"), "appends, never replaces");
  const shell = spawnSync("bash", ["-c", '. "$HOME/.bashrc"; node -v'], { encoding: "utf8", env });
  assert.equal(shell.stdout.trim(), `v${pin}`, "a later shell that reads ~/.bashrc runs Node 22 ahead of the stub Node 24");
});

test("codex-setup.sh persists an already-active Node 22 and keeps an existing bin-dir symlink as node.pre-apex", (t) => {
  const dir = fixtureDir(t, "codex-node22-active-");
  const script = copyScript(dir, "tools/env/codex-setup.sh");
  stub(path.join(dir, "tools/env"), "mirror-skills.sh", "exit 0");
  const bin = path.join(dir, "stub-bin");
  const cache = path.join(dir, "npm-cache");
  // The setup shell already has Node 22 on PATH (nvm); npm must not be asked to install one.
  stub(bin, "node", "echo v22.23.5");
  stub(bin, "npm", `if [[ "$*" == "config get cache" ]]; then echo "${cache}"; exit 0; fi
[[ "$1" == install ]] && exit 45
exit 0`);
  const image = path.join(dir, "image-bin");
  stub(image, "node", "echo v24.22.3");
  assert.equal(spawnSync("git", ["init", "-q", dir]).status, 0);
  const env = cleanEnv({ PATH: `${bin}:${process.env.PATH}`, ...sandboxEnv(dir, "tini") });
  const linked = path.join(env.CODEX_SETUP_BIN_DIR, "node");
  fs.symlinkSync(path.join(image, "node"), linked);
  const run = () => spawnSync("bash", [script], { encoding: "utf8", timeout: 60000, env });
  for (const attempt of ["first", "second"]) {
    const r = run();
    assert.equal(r.status, 0, `${attempt} run\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.equal(fs.readlinkSync(`${linked}.pre-apex`), path.join(image, "node"), `${attempt} run: the old symlink's target is kept`);
    assert.equal(fs.realpathSync(linked), path.join(bin, "node"), `${attempt} run: the bin dir's node runs the active Node 22`);
  }
  // A later login shell whose PATH starts with the image's Node 24 still runs Node 22 through the login rc.
  const shell = spawnSync("bash", ["-c", '. "$HOME/.profile"; node -v'], { encoding: "utf8", env: { ...env, PATH: `${image}:${process.env.PATH}` } });
  assert.equal(shell.stdout.trim(), "v22.23.5", shell.stderr);
});

test("#12861: codex-setup.sh exports F1_GAME_CHECKOUT, runs MCP readiness unless skipped, and keeps the newest 3 logs", (t) => {
  const dir = fixtureDir(t, "codex-setup-log-");
  const script = copyScript(dir, "tools/env/codex-setup.sh");
  stub(path.join(dir, "tools/env"), "mirror-skills.sh", "exit 0");
  const calls = path.join(dir, "mcp-calls");
  stub(path.join(dir, "tools/env"), "ensure-mcp-ready.sh", `echo "ready:$*" >> "${calls}"\necho MCP-READY-STUB`);
  const bin = path.join(dir, "stub-bin");
  stub(bin, "node", "echo v22.23.5");
  stub(bin, "npm", `if [[ "$*" == "config get cache" ]]; then echo "${path.join(dir, "npm-cache")}"; fi\nexit 0`);
  assert.equal(spawnSync("git", ["init", "-q", dir]).status, 0);
  const env = cleanEnv({ PATH: `${bin}:${process.env.PATH}`, ...sandboxEnv(dir, "tini") });
  const setupDir = path.join(dir, ".git/codex-setup");
  const logs = () => fs.readdirSync(setupDir).filter((f) => /^setup-.*\.log$/.test(f));
  let last;
  for (let i = 1; i <= 4; i++) {
    last = spawnSync("bash", [script], { encoding: "utf8", timeout: 60000, env });
    assert.equal(last.status, 0, `run ${i}\nstdout:\n${last.stdout}\nstderr:\n${last.stderr}`);
    assert.ok(logs().length <= 3, `run ${i}: at most 3 setup logs, got ${logs()}`);
  }
  assert.equal(logs().length, 3, "the newest 3 logs are kept");
  const [logLine] = lines(last.stdout, "Codex setup: log ");
  const logFile = logLine.slice("Codex setup: log ".length);
  assert.equal(path.dirname(logFile), setupDir);
  const logText = fs.readFileSync(logFile, "utf8");
  assert.match(logText, /MCP-READY-STUB/, "the readiness output reaches the log");
  assert.match(logText, /WARN Codex setup: could not fetch/, "stderr reaches the log too");
  assert.deepEqual(lines(last.stderr, "WARN Codex setup: could not"), ["WARN Codex setup: could not fetch claude/f1-game-project-26h3ng from origin; skipped the behind check."], "stderr stays stderr");
  assert.deepEqual(fs.readFileSync(calls, "utf8").trim().split("\n"), ["ready:", "ready:", "ready:", "ready:"], "readiness runs non-strict, once per setup");

  const skipped = spawnSync("bash", [script], { encoding: "utf8", timeout: 60000, env: { ...env, CODEX_SETUP_SKIP_MCP: "1" } });
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.deepEqual(lines(skipped.stdout, "Codex setup: MCP readiness skipped"), ["Codex setup: MCP readiness skipped (CODEX_SETUP_SKIP_MCP=1)."]);
  assert.equal(fs.readFileSync(calls, "utf8").trim().split("\n").length, 4, "the flag skips the readiness call");

  const envFile = path.join(setupDir, "node22-env.sh");
  assert.match(fs.readFileSync(envFile, "utf8"), new RegExp(`^export F1_GAME_CHECKOUT='${dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'$`, "m"));
  const fromRoot = spawnSync("sh", ["-c", `. "${envFile}"; printf %s "$F1_GAME_CHECKOUT"`], { cwd: "/", encoding: "utf8", env });
  assert.equal(fromRoot.stdout, dir, "a shell at / gets the checkout from the env file");
  const shell = spawnSync("bash", ["-c", '. "$HOME/.profile"; printf %s "$F1_GAME_CHECKOUT"'], { cwd: "/", encoding: "utf8", env });
  assert.equal(shell.stdout, dir, "a login shell's rc carries it");
});

test("Codex --run selects the local Node 22 across fresh shells and passes arguments and status through", (t) => {
  const dir = fixtureDir(t, "codex-run-");
  const script = copyScript(dir, "tools/env/codex-setup.sh");
  const pin = fs.readFileSync(copyScript(dir, ".nvmrc"), "utf8").trim();
  const bin = path.join(dir, "stub-bin");
  stub(bin, "git", `[[ "$*" == "rev-parse --absolute-git-dir" ]] || exit 44
echo "${dir}/git"`);
  stub(bin, "node", "echo v24.0.0");
  stub(bin, "uname", "echo x86_64");
  stub(bin, "npm", `if [[ "$*" == "config get cache" ]]; then echo "${dir}/cache"; exit; fi
[[ "$1" == install && "$6" == "node-linux-x64@${pin}" ]] || exit 45
target="$3/node_modules/node-linux-x64/bin"
mkdir -p "$target"
printf '#!/usr/bin/env bash\necho v${pin}\n' > "$target/node"
chmod +x "$target/node"
echo install >> "${dir}/calls"`);
  const run = (...args) => spawnSync("bash", [script, "--run", ...args], {
    encoding: "utf8", timeout: 30000, env: cleanEnv({ PATH: `${bin}:${process.env.PATH}` }),
  });
  assert.equal(run().status, 2);
  const first = run("node", "--version");
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stdout.trim(), `v${pin}`);
  const second = run("bash", "-c", 'echo "$(node --version) $1"; exit 19', "_", "two words");
  assert.equal(second.status, 19, second.stderr);
  assert.equal(second.stdout.trim(), `v${pin} two words`);
  assert.equal(fs.readFileSync(path.join(dir, "calls"), "utf8"), "install\n");
});

const LINT_BINS = "tools/env/install-lint-bins.sh";

function lintBins(t, args) {
  const dir = fixtureDir(t, "lint-bins-");
  const script = copyScript(dir, LINT_BINS);
  const bin = path.join(dir, "stub-bin");
  const goLog = path.join(dir, "go.log");
  stub(bin, "go", `echo "$@" >> "${goLog}"\nexit 1`);
  const r = spawnSync("bash", [script, ...args], {
    encoding: "utf8", timeout: 30000, env: cleanEnv({ PATH: `${bin}:${process.env.PATH}` }),
  });
  return { ...r, goRan: fs.existsSync(goLog) };
}

test("install-lint-bins.sh bogus actionlint --plan exits 2 and installs nothing", (t) => {
  const r = lintBins(t, ["bogus", "actionlint", "--plan"]);
  assert.equal(r.status, 2, r.stderr);
  assert.deepEqual(lines(r.stderr, "unknown tool"), ["unknown tool: bogus"]);
  assert.deepEqual(lines(r.stdout, "plan "), ["plan actionlint v1.7.12 via go install"]);
  assert.equal(r.goRan, false, "--plan must not run go install");
});

test("install-lint-bins.sh keeps the usage rc 2 when a later install fails", (t) => {
  const r = lintBins(t, ["bogus", "actionlint"]);
  assert.equal(r.goRan, true, "the stub go must have run");
  assert.deepEqual(lines(r.stderr, "FAIL "), ["FAIL actionlint"]);
  assert.equal(r.status, 2, r.stderr);
});

test("install-lint-bins.sh exits 1 when only an install fails", (t) => {
  const r = lintBins(t, ["actionlint"]);
  assert.equal(r.status, 1, r.stderr);
});

test("install-lint-bins.sh --help prints the usage line", () => {
  const r = spawnSync("bash", [path.join(ROOT, LINT_BINS), "--help"], { encoding: "utf8", env: cleanEnv() });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "usage: bash tools/env/install-lint-bins.sh [--plan] [tool…]   (default: all five)\n");
});

test("Linux subreaper collects a detached orphan and preserves the foreground failure", { skip: process.platform !== "linux" && "PR_SET_CHILD_SUBREAPER requires Linux" }, () => {
  const probe = `
import os, sys, time
r, w = os.pipe()
parent = os.fork()
if parent == 0:
    os.close(r)
    if os.fork() == 0:
        os.setsid()
        os.write(w, str(os.getpid()).encode())
    os._exit(0)
os.close(w)
pid = int(os.read(r, 64))
os.waitpid(parent, 0)
deadline = time.monotonic() + 5
while time.monotonic() < deadline:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        print(sys.argv[1])
        sys.exit(23)
    time.sleep(.01)
sys.exit("orphan was not reaped")
`;
  const r = spawnSync("python3", [path.join(ROOT, "tools/env/with-subreaper.py"), "python3", "-c", probe, "two words"],
    { encoding: "utf8", timeout: 10000, env: cleanEnv() });
  assert.equal(r.status, 23, r.stderr);
  assert.equal(r.stdout.trim(), "two words");
});

test("Linux subreaper can wait even when the caller ignores SIGCHLD", { skip: process.platform !== "linux" && "PR_SET_CHILD_SUBREAPER requires Linux" }, () => {
  const ignore = `
import os, signal, sys
signal.signal(signal.SIGCHLD, signal.SIG_IGN)
os.execv(sys.executable, [sys.executable, *sys.argv[1:]])
`;
  const r = spawnSync("python3", ["-c", ignore, path.join(ROOT, "tools/env/with-subreaper.py"), "python3", "-c", "raise SystemExit(19)"],
    { encoding: "utf8", timeout: 10000, killSignal: "SIGKILL", env: cleanEnv() });
  assert.equal(r.status, 19, r.stderr);
});

test("Linux subreaper relays termination and preserves the child's signal", { skip: process.platform !== "linux" && "PR_SET_CHILD_SUBREAPER requires Linux" }, async () => {
  const probe = `
import os, signal
# Block, then sigwait: with a handler and pause(), a TERM landing just before the
# syscall is deferred by Python and pause() sleeps until the alarm.
inherited = signal.pthread_sigmask(signal.SIG_BLOCK, {signal.SIGTERM})
assert signal.SIGTERM not in inherited, "the wrapper leaked its signal mask"
signal.alarm(5)
# Ask the wrapper directly: a stalled Node event loop must not delay the TERM.
os.kill(os.getppid(), signal.SIGTERM)
signal.sigwait({signal.SIGTERM})
os.kill(os.getpid(), signal.SIGUSR1)
`;
  const child = spawn("python3", [path.join(ROOT, "tools/env/with-subreaper.py"), "python3", "-c", probe],
    { timeout: 10000, killSignal: "SIGKILL", env: cleanEnv() });
  assert.deepEqual(await once(child, "close"), [null, "SIGUSR1"]);
});
