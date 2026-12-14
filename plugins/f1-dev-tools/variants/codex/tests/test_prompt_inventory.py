"""Run with python3 -B -m unittest test_prompt_inventory from tests/."""
import json
from pathlib import Path
import tempfile
import unittest

from prompt_inventory import inventory


class PromptTest(unittest.TestCase):
    def test_descriptions_follow_their_own_skill(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            descriptions = {"f1-a": 'Use for "A".', "f1-b": "Use for B.", "f1-c": "Use for C."}
            for name, description in descriptions.items():
                (root / name).mkdir()
                (root / name / "SKILL.md").write_text("---\ndescription: " + json.dumps(description) + "\n---\n")
            lines = [
                '- f1-dev-tools:f1-a: Use for "A". (file: r3/f1-a/SKILL.md)',
                '- f1-dev-tools:f1-b: Use for C. (file: r3/f1-b/SKILL.md)',
                '- f1-dev-tools:f1-c:  (file: r3/f1-c/SKILL.md)',
                '- another: unrelated (file: r1/other/SKILL.md)',
            ]
            part = {"type": "input_text", "text": "\n".join(lines)}
            raw = json.dumps([{"role": role, "content": [part]} for role in ("user", "developer")])
            self.assertEqual(inventory(raw, root), {"visible": list(descriptions), "described": ["f1-a"]})
