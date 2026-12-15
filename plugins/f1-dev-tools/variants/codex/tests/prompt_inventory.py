"""Compare rendered Codex descriptions to the build without retaining prompt content."""
import json
import re


def inventory(raw, skills):
    text = "\n".join(part.get("text", "") for item in json.loads(raw) if item.get("role") == "developer"
                     for part in item.get("content", []) if part.get("type") == "input_text")
    visible = re.findall(r"\(file: r\d+/(f1-[\w-]+)/SKILL.md\)", text)
    rows = re.findall(r"^- f1-dev-tools:(f1-[\w-]+): ([^\n]+?) \(file: r\d+/\1/SKILL.md\)$", text, re.M)
    described = []
    for name, actual in rows:
        source = (skills / name / "SKILL.md").read_text(encoding="utf-8").split("---", 2)[1]
        expected = json.loads(re.search(r"^description: (.+)$", source, re.M)[1])
        if isinstance(expected, str) and expected.strip() and actual == expected:
            described.append(name)
    return {"visible": visible, "described": described}
