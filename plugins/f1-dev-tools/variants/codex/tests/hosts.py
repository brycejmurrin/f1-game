"""Opt-in discovery and helper tests. Run from a built package. No model calls or shared installs."""
from pathlib import Path
import json, os, subprocess, sys, tempfile

sys.dont_write_bytecode = True
import host_codex
from host_clients import DISCOVER

ROOT = Path(__file__).resolve().parents[1]
HOSTS = ("codex", *DISCOVER)
ADMIN = {"f1-" + n for n in ("agent-coordination", "automations", "goals", "orchestrator", "pr-review", "pr-steward")}


def inspect(host, base):
    home, cwd, pkg = base / "home", base / "work", base / "f1-dev-tools"
    home.mkdir()
    (home / ".codex").mkdir()
    cwd.mkdir()
    env = dict(PATH=os.environ["PATH"], HOME=str(home), CODEX_HOME=str(home / ".codex"),
               XDG_CONFIG_HOME=str(home / ".config"), XDG_CACHE_HOME=str(home / ".cache"),
               XDG_DATA_HOME=str(home / ".local/share"), CI="1", NO_COLOR="1", TERM="dumb",
               CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1", GEMINI_TELEMETRY_ENABLED="false")
    def run(*cmd):
        return subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True,
                              check=True, timeout=60).stdout

    version = run(host, "--version").strip().splitlines()[0][:100]
    expected = {p.parent.name for p in ROOT.glob("skills/*/SKILL.md")}
    prompt = None
    if host == "codex":
        names, skills, prompt = host_codex.discover(run, base, ROOT)
    else:
        expected -= ADMIN
        run("node", ROOT / "scripts/host-skills.mjs", host, pkg)
        names = DISCOVER[host](run, pkg, home)
        skills = {"gemini": home / ".gemini/skills", "opencode": home / ".agents/skills"}.get(host, pkg / "skills")
    result = compare(host, version, expected, names)
    behavior = json.loads(run("node", ROOT / "tests/behavior.mjs", skills))
    result["prompt"] = prompt
    result["behavior"] = behavior
    result["passed"] = result["passed"] and behavior["score"] == behavior["total"] == 6
    return result


def compare(host, version, expected, names):
    missing, extra = sorted(expected - set(names)), sorted(set(names) - expected)
    duplicates = sorted({n for n in names if names.count(n) > 1})
    return dict(host=host, version=version, discovered=len(names), missing=missing, extra=extra,
                duplicates=duplicates, passed=bool(expected) and not any((missing, extra, duplicates)))


if __name__ == "__main__":
    targets = sys.argv[1:] or HOSTS
    if set(targets) - set(HOSTS):
        sys.exit("Choose from " + ", ".join(HOSTS))
    results = []
    for target in targets:
        try:
            with tempfile.TemporaryDirectory(prefix="f1-eval-") as folder:
                results.append(inspect(target, Path(folder)))
        except (OSError, ValueError, AttributeError, KeyError, TypeError, IndexError,
                subprocess.SubprocessError) as exc:
            results.append(dict(host=target, passed=False, error=type(exc).__name__,
                                command=Path(exc.cmd[0]).name if hasattr(exc, "cmd") else target))
    print(json.dumps(results, indent=2))
    sys.exit(int(any(not row["passed"] for row in results)))
