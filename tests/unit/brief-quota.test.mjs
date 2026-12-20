// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// @doc brief.mjs quota gate and model (#8502 item 10, #10182): the opt-in --quota / APEX_QUOTA gate refuses at allowed_warning without Bryce's quoted override; the LAUNCH block prints the model, default inherited; any role may take any listed model with a one-line modelWhy, which the sent brief carries as MODEL (plus ESCALATE below Opus).
import { test } from "node:test";
import assert from "node:assert/strict";
import { main, renderBrief, splitLaunch, specProblems, quotaState, quotaRefusal, modelOf, QUOTA_ENV, MODELS, MODEL_ESCALATE, needsModelWhy, isBelowOpus, SENTINEL_STOP_AT } from "../../tools/ci/brief.mjs";

const SPEC = {
  kind: "ISSUE", number: 6400, role: "worker", ask: "fix all of those", askAt: "2026-11-25 02:47Z",
  task: "t", scope: "ONE PR", owned: ["js/ui/hud.js"], stopAt: "start+150k", tip: { state: "green", sha: "c1e4f959aaaa" },
};
const lineOf = (text, prefix) => String(text).split("\n").find((l) => l.startsWith(prefix));
const run = (spec, argv = [], opts = {}) => {
  const out = [];
  const rc = main(["render", "--spec", "s.json", "--no-hold", ...argv], { log: (l) => out.push(l), read: () => JSON.stringify({ model: "inherited", ...spec }), listOpen: () => ({ json: [] }),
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

test("the model prints in the LAUNCH block; default inherited; Opus-tier and the role row's model need no modelWhy", () => {
  assert.equal(modelOf(SPEC), "inherited");
  assert.equal(lineOf(splitLaunch(renderBrief(SPEC)).launch, "  model:"), "  model: inherited (omit create_session model)");
  assert.equal(lineOf(renderBrief(SPEC), "MODEL:"), undefined, "an inherited launch sends no MODEL line");
  assert.equal(lineOf(renderBrief(SPEC), "ESCALATE:"), undefined);
  for (const model of ["opus", "claude-opus-5-5"]) assert.deepEqual(specProblems({ ...SPEC, model }), [], model);
  assert.equal(lineOf(splitLaunch(renderBrief({ ...SPEC, model: "opus" })).brief, "ESCALATE:"), undefined, "opus is not below Opus");
  assert.deepEqual(specProblems({ ...SPEC, model: "gpt-5" }), ["model must be one of inherited | opus | sonnet | haiku | fable or a claude-… id"]);
});

test("#10182: any role on any listed model with a modelWhy; refused without it; MODEL and ESCALATE lines; fable accepted", () => {
  assert.deepEqual([...MODELS], ["inherited", "opus", "sonnet", "haiku", "fable"]);
  const why = "single-module bug batch with a unit-test Done-when";
  // #12757: a sentinel spec also carries its absolute STOP AT and a lean-reconcile scope.
  const ofRole = (role) => (role === "pr-sentinel" ? { ...SPEC, role, stopAt: SENTINEL_STOP_AT, scope: "each act line `sentinel-reconcile --board` prints" } : { ...SPEC, role });
  for (const role of ["worker", "pr-sentinel", "doc-writer", "ci-red-triage", "hunter"]) {
    for (const model of ["sonnet", "haiku", "fable", "claude-sonnet-5-5"]) {
      assert.deepEqual(specProblems({ ...ofRole(role), model, modelWhy: why }), [], `${role} on ${model}`);
      assert.deepEqual(specProblems({ ...ofRole(role), model }), [`model "${model}" needs modelWhy: one line on why this task fits ${model} (skill dispatcher §Model choice; the default stays inherited)`], `${role} on ${model} without a why`);
    }
  }
  const { brief, launch } = splitLaunch(renderBrief({ ...SPEC, model: "sonnet", modelWhy: why }));
  assert.equal(lineOf(brief, "MODEL:"), `MODEL: sonnet — ${why}`, "the worker knows its tier");
  assert.equal(lineOf(brief, "ESCALATE:"), `ESCALATE: ${MODEL_ESCALATE}`);
  assert.deepEqual(["a STOP", "a second red on the same test", "a hook or classifier denial", "relaunch on the inherited model"].filter((x) => !MODEL_ESCALATE.includes(x)), []);
  assert.equal(lineOf(launch, "  model:"), "  model: sonnet (create_session model)");
  assert.equal(lineOf(launch, "  model why:"), `  model why: ${why}`);
  const fable = splitLaunch(renderBrief({ ...SPEC, model: "fable", modelWhy: "Bryce's word" }));
  assert.equal(lineOf(fable.brief, "MODEL:"), "MODEL: fable — Bryce's word");
  assert.equal(lineOf(fable.brief, "ESCALATE:"), undefined, "fable is unmeasured, not ranked below Opus");
  assert.equal(lineOf(splitLaunch(renderBrief({ ...SPEC, model: "haiku", modelWhy: "read-only GitHub reads" })).brief, "ESCALATE:"), `ESCALATE: ${MODEL_ESCALATE}`);
  assert.deepEqual([isBelowOpus("sonnet"), isBelowOpus("claude-haiku-5-5"), isBelowOpus("inherited"), isBelowOpus("fable")], [true, true, false, false]);
  assert.equal(needsModelWhy({ model: "sonnet" }, { model: "sonnet", role: "sync" }), false, "the role row's own model needs no why");
  assert.deepEqual(specProblems({ ...SPEC, model: "sonnet", modelWhy: "two\nlines" }), ["modelWhy must be one line of text"]);
  assert.deepEqual(specProblems({ ...SPEC, model: "sonnet", modelWhy: "   " }).length, 1, "a blank why is no why");
});

test("#10182 Done-when: render on a worker sonnet spec with a modelWhy passes and prints `sonnet (create_session model)`; without it, refused", () => {
  const spec = { ...SPEC, model: "sonnet", modelWhy: "single-module tooling change" };
  const [rc, out] = run(spec, ["--no-dup", "--no-tip"]);
  assert.equal(rc, 0, out);
  assert.equal(lineOf(out, "  model:"), "  model: sonnet (create_session model)", out);
  const { modelWhy, ...bare } = spec;
  const [rc2, out2] = run(bare, ["--no-dup", "--no-tip"]);
  assert.notEqual(rc2, 0, out2);
  assert.equal(out2.split("\n").filter((l) => l.startsWith('spec: model "sonnet" needs modelWhy')).length, 1, out2);
});
