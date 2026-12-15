"""Run discovery on the built focused exports, with one clean profile per case."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "plugins/f1-dev-tools/variants/codex/tests"))
from hosts import HOSTS, compare  # noqa: E402
from host_clients import DISCOVER  # noqa: E402


def codex(run, base, pkg):
    name = pkg.name
    index = base / "market/.agents/plugins/marketplace.json"
    index.parent.mkdir(parents=True)
    index.write_text(json.dumps({"name": "focused", "interface": {"displayName": "Focused"},
        "plugins": [{"name": name, "category": "Developer Tools",
                     "source": {"source": "local", "path": "./plugins/" + name},
                     "policy": {"installation": "AVAILABLE", "authentication": "ON_INSTALL"}}]}))
    run("codex", "plugin", "marketplace", "add", base / "market", "--json")
    installed = json.loads(run("codex", "plugin", "add", name + "@focused", "--json"))
    if installed["version"] != json.loads((pkg / ".codex-plugin/plugin.json").read_text())["version"]:
        raise ValueError("wrong release")
    raw = json.loads(run("codex", "debug", "prompt-input", "List available skills"))
    text = "\n".join(part["text"] for item in raw if item.get("role") == "developer"
                     for part in item.get("content", []) if part.get("type") == "input_text")
    return re.findall(r"^- " + re.escape(name) + r":(f1-[\w-]+): \S", text, re.M)


def inspect(exporter, base, host, group, members):
    home, cwd = base / "home", base / "work"
    (home / ".codex").mkdir(parents=True)
    cwd.mkdir()
    pkg = base / "market/plugins" / ("f1-" + group)
    pkg.parent.mkdir(parents=True)
    env = dict(PATH=os.environ["PATH"], HOME=str(home), CODEX_HOME=str(home / ".codex"),
               XDG_CONFIG_HOME=str(home / ".config"), XDG_CACHE_HOME=str(home / ".cache"),
               XDG_DATA_HOME=str(home / ".local/share"), CI="1", NO_COLOR="1", TERM="dumb",
               CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1", GEMINI_TELEMETRY_ENABLED="false")

    def run(*cmd):
        return subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True,
                              check=True, timeout=90).stdout

    version = run(host, "--version").strip().splitlines()[0][:100]
    export = json.loads(run("node", exporter, host, pkg, group))
    expected = {"f1-" + s for s in ["dev-tools", "agent-view", "run-game", *members.split()]}
    staged = {p.parent.name for p in pkg.glob("skills/*/SKILL.md")}
    if staged != expected or export["skills"] != len(expected):
        raise ValueError("export inventory differs from group")
    if host == "codex":
        names = codex(run, base, pkg)
    elif host == "claude":
        run("claude", "plugin", "validate", "--strict", pkg)
        listing = run("claude", "--plugin-dir", pkg, "plugin", "details", pkg.name)
        names = re.search(r"^  Skills \(\d+\) +(.+)$", listing, re.M)[1].split(", ")
    else:
        names = DISCOVER[host](run, pkg, home)
    return dict(compare(host, version, expected, names), group=group, release=export["version"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("build", type=Path)
    parser.add_argument("--host", choices=HOSTS, action="append")
    parser.add_argument("--group", action="append")
    args = parser.parse_args()
    exporter = args.build.resolve() / "scripts/host-skills.mjs"
    if not exporter.is_file():
        parser.error("expected a built package with scripts/host-skills.mjs")
    groups = json.loads(subprocess.check_output([
        "node", "--input-type=module", "-e",
        "console.log(JSON.stringify((await import(process.argv[1])).groups))", exporter.as_uri()
    ], timeout=30))
    if not groups or set(args.group or []) - groups.keys():
        parser.error("choose from " + ", ".join(groups))
    failed = False
    for group in dict.fromkeys(args.group or groups):
        for host in dict.fromkeys(args.host or HOSTS):
            try:
                with tempfile.TemporaryDirectory(prefix="f1-focused-") as folder:
                    result = inspect(exporter, Path(folder), host, group, groups[group])
            except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError,
                    subprocess.SubprocessError) as exc:
                result = dict(host=host, group=group, passed=False, error=type(exc).__name__,
                              command=Path(exc.cmd[0]).name if hasattr(exc, "cmd") else host,
                              exitCode=getattr(exc, "returncode", None))
            print(json.dumps(result), flush=True)
            failed |= not result["passed"]
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
