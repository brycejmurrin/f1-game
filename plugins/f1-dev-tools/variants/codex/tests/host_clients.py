"""Extract the skill names each CLI exposes in a fresh profile."""
import json, re, shutil


def claude(run, pkg, home):
    run("claude", "plugin", "validate", "--strict", pkg)
    listing = run("claude", "--plugin-dir", pkg, "plugin", "details", "f1-dev-tools")
    return re.search(r"^  Skills \(\d+\) +(.+)$", listing, re.M)[1].split(", ")


def copilot(run, pkg, home):
    rows = json.loads(run("copilot", "--plugin-dir", pkg, "skill", "list", "--json"))
    return [s["name"] for s in rows if s["source"] == "plugin" and s["enabled"]]


def gemini(run, pkg, home):
    shutil.copytree(pkg / "skills", home / ".gemini/skills")
    return re.findall(r"^(f1-[\w-]+) \[Enabled\]", run("gemini", "skills", "list"), re.M)


def opencode(run, pkg, home):
    shutil.copytree(pkg / "skills", home / ".agents/skills")
    return [s["name"] for s in json.loads(run("opencode", "debug", "skill")) if s["name"].startswith("f1-")]


DISCOVER = {"claude": claude, "copilot": copilot, "gemini": gemini, "opencode": opencode}
