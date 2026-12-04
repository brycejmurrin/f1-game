// @doc brief.mjs quota gate and model (#8502 item 10): the opt-in --quota / APEX_QUOTA gate refuses at allowed_warning without Bryce's quoted override; the LAUNCH block prints the model, default inherited.
import { test } from "node:test";
import assert from "node:assert/strict";
import { main, renderBrief, splitLaunch, specProblems, quotaState, quotaRefusal, modelOf, QUOTA_ENV } from "../../tools/ci/brief.mjs";

const SPEC = {
  kind: "ISSUE", number: 6400, role: "worker", ask: "fix all of those", askAt: "2026-11-25 02:47Z",
  task: "t", scope: "ONE PR", owned: ["js/ui/hud.js"], stopAt: "start+150k", tip: { state: "green", sha: "c1e4f959aaaa" },
};
const lineOf = (text, prefix) => String(text).split("\n").find((l) => l.startsWith(prefix));
const run = (spec, argv = [], opts = {}) => {
  const out = [];
  const rc = main(["render", "--spec", "s.json", "--no-hold", ...argv], { log: (l) => out.push(l), read: () => JSON.stringify(spec), listOpen: () => ({ json: [] }),
    readHold: () => null, env: {}, ...opts });
  return [rc, out.join("\n")];
};

test("the quota gate is opt-in; at allowed_warning render exits 2 unless the spec quotes Bryce's override", () => {
  assert.equal(quotaState([], {}), "", "no flag, no variable: no gate (Bryce, 00:05Z: keep current pace)");
  assert.equal(quotaState(["--quota=allowed_warning"], {}), "allowed_warning");
  assert.equal(quotaState(["--quota", "ALLOWED_WARNING"], {}), "allowed_warning");
  assert.equal(quotaState([], { [QUOTA_ENV]: "allowed_warning" }), "allowed_warning");
  assert.equal(quotaRefusal(SPEC, "allowed"), null);
  assert.equal(quotaRefusal(SPEC, ""), null);
  const REFUSED = (q) => `= brief quota-refused — the rate limit reads ${q}: launch nothing new unless Bryce says so; quote his words and time as quotaOverride: { "words": "…", "at": "…" } (#8502 item 10)`;
  assert.equal(quotaRefusal(SPEC, "allowed_warning"), REFUSED("allowed_warning"));
  assert.equal(quotaRefusal(SPEC, "rejected"), REFUSED("rejected"));
  assert.equal(quotaRefusal({ ...SPEC, quotaOverride: { words: "go anyway" } }, "allowed_warning"), REFUSED("allowed_warning"), "words without a time are no override");
  const ov = { ...SPEC, quotaOverride: { words: "launch the 3 anyway", at: "2026-12-04 00:08Z" } };
  assert.equal(quotaRefusal(ov, "allowed_warning"), null);
  let [rc, out] = run(SPEC, ["--no-dup"]);
  assert.equal(rc, 0, out);
  [rc, out] = run(SPEC, ["--quota=allowed_warning"]);
  assert.equal(rc, 2);
  assert.equal(out, REFUSED("allowed_warning"), "a refused launch prints no brief and checks nothing else");
  [rc] = run(SPEC, [], { env: { [QUOTA_ENV]: "allowed_warning" } });
  assert.equal(rc, 2, "the environment variable gates too");
  [rc, out] = run(ov, ["--quota=allowed_warning", "--no-dup"]);
  assert.equal(rc, 0, out);
  assert.equal(lineOf(out, "warning: the rate"), "warning: the rate limit reads allowed_warning; launching on Bryce's override (2026-12-04 00:08Z)");
  assert.equal(lineOf(splitLaunch(out).launch, "  quota override"), `  quota override (Bryce's words, 2026-12-04 00:08Z): "launch the 3 anyway"`);
  assert.equal(lineOf(splitLaunch(out).brief, "  quota override"), undefined, "the override is launch metadata, not sent text");
  assert.deepEqual(specProblems({ ...SPEC, quotaOverride: "go" }), ['quotaOverride must quote Bryce: { "words": "<his words>", "at": "<time>" }']);
});

test("the model prints in the LAUNCH block; default inherited; only sentinel, doc and triage roles may go cheaper", () => {
  assert.equal(modelOf(SPEC), "inherited");
  assert.equal(lineOf(splitLaunch(renderBrief(SPEC)).launch, "  model:"), "  model: inherited (omit create_session model)");
  const sentinel = { ...SPEC, kind: "TASK", slug: "pr-sentinel", owned: [], readOnly: true, role: "pr-sentinel", model: "sonnet" };
  assert.deepEqual(specProblems(sentinel), []);
  assert.equal(lineOf(splitLaunch(renderBrief(sentinel)).launch, "  model:"), "  model: sonnet (create_session model)");
  for (const role of ["doc-writer", "ci-red-triage"]) assert.deepEqual(specProblems({ ...SPEC, role, model: "sonnet" }), [], role);
  assert.deepEqual(specProblems({ ...SPEC, model: "sonnet" }), ['model "sonnet": only a sentinel, doc or triage role may launch on a cheaper model (the default stays inherited)']);
  assert.deepEqual(specProblems({ ...SPEC, model: "opus" }), []);
  assert.deepEqual(specProblems({ ...SPEC, model: "gpt-5" }), ["model must be one of inherited | opus | sonnet | haiku or a claude-… id"]);
});
