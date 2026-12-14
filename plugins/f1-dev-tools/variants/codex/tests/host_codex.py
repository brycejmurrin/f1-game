"""Isolated marketplace installation and Codex app-server discovery."""
from pathlib import Path
import json, os, re, subprocess, sys, shutil


def discover(run, base, root):
    market = base / "market"
    index = market / ".agents/plugins/marketplace.json"
    index.parent.mkdir(parents=True)
    shutil.copytree(root, market / "plugins/f1-dev-tools")
    index.write_text(json.dumps({"name": "f1-eval", "interface": {"displayName": "F1 eval"},
        "plugins": [{"name": "f1-dev-tools", "category": "Developer Tools",
                     "source": {"source": "local", "path": "./plugins/f1-dev-tools"},
                     "policy": {"installation": "AVAILABLE", "authentication": "ON_INSTALL"}}]}))
    run("codex", "plugin", "marketplace", "add", market, "--json")
    install = json.loads(run("codex", "plugin", "add", "f1-dev-tools@f1-eval", "--json"))
    if install["version"] != json.loads((root / "plugin.json").read_text())["version"]:
        raise ValueError("wrong release")
    names = json.loads(run(sys.executable, Path(__file__).resolve()))
    # Keep the raw session context in memory only. Export just F1 names.
    prompt = run("codex", "debug", "prompt-input", "List available skills")
    visible = re.findall(r"\(file: r\d+/(f1-[\w-]+)/SKILL.md\)", prompt)
    described = re.findall(r"- f1-dev-tools:(f1-[\w-]+): .{1,1024}? \(file: r\d+/\1/SKILL.md\)", prompt)
    return names, Path(install["installedPath"]) / "skills", {"visible": visible, "described": described}


def codex_skills():
    with subprocess.Popen(["codex", "app-server"], text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
        try:
            for number, method, params in [
                (1, "initialize", {"clientInfo": {"name": "f1_eval", "version": "1.0"},
                                   "capabilities": {"experimentalApi": True}}),
                (None, "initialized", {}),
                (2, "skills/list", {"cwds": [os.getcwd()], "forceReload": True}),
            ]:
                msg = dict(method=method, params=params)
                if number:
                    msg["id"] = number
                print(json.dumps(msg), file=proc.stdin, flush=True)
                if number:
                    for line in proc.stdout:
                        reply = json.loads(line)
                        if reply.get("id") == number:
                            if "error" in reply:
                                raise ValueError("RPC failed")
                            break
                    else:
                        raise ValueError("RPC closed")
            workspace, = reply["result"]["data"]
            if workspace.get("errors"):
                raise ValueError("incomplete inventory")
            return [s["name"].removeprefix("f1-dev-tools:") for s in workspace["skills"]
                    if s.get("enabled", True) and s["name"].startswith("f1-dev-tools:")]
        finally:
            proc.stdin.close()
            proc.terminate()


if __name__ == "__main__":
    print(json.dumps(codex_skills()))
