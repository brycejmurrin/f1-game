// #8142 / #8149: layout-audit --diff never reads a root-absent cell as clean, and --safe= reaches the CDP override
// and the paint verdicts (not only the CSS tokens).
import test from "node:test";
import assert from "node:assert/strict";
import { diffAudits, diffVerdict, formatDiff } from "../../tools/ui/audit-diff.mjs";
import { paintInsets, judgePaint } from "../../tools/lib/paint-floor.mjs";

const row = (o = {}) => ({ screen: "hud", viewport: "ios-phone", rootPresent: true, clipped: [], ...o });

test("#8142: a rootPresent:false row is reported non-clean, even when the baseline had it too", () => {
  const d = diffAudits({ rows: [row()] }, { rows: [row({ rootPresent: false })] });
  assert.deepEqual(d.absent, ["hud|ios-phone"]);
  assert.equal(diffVerdict(d), "ABSENT");
  assert.ok(formatDiff(d).some((l) => l.startsWith("! hud|ios-phone")));
  const both = diffAudits({ rows: [row({ rootPresent: false })] }, { rows: [row({ rootPresent: false })] });
  assert.notEqual(diffVerdict(both), "ok");
  assert.equal(diffVerdict(diffAudits({ rows: [row()] }, { rows: [row()] })), "ok", "a present root is still clean");
});

test("#8149: a --safe= override beats the owner preset and the stock entry insets (CDP + paint read one box)", () => {
  const entry = ["bryce-standalone", {}, "why", { t: 0, r: 62, b: 21, l: 62 }];
  const owner = { insets: { top: 0, right: 62, bottom: 21, left: 62 } };
  const safe = { l: 0, t: 0, r: 0, b: 0 };
  assert.deepEqual(paintInsets(entry, owner), owner.insets);
  assert.deepEqual(paintInsets(entry, owner, safe), { top: 0, right: 0, bottom: 0, left: 0 });
});
