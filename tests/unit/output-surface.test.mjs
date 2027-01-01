import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT } from "../../tools/gen/gen-lib.mjs";
import { walkTools } from "../../tools/gen/gen-tools-readme.mjs";
import {
  classify, collect, render, TARGET, RUNNER, agentCommandFor, npmAgentCommand, resolveToolPolicy, catalogCounts, defaultToolPolicy,
} from "../../tools/gen/gen-output-surface.mjs";

import { ensureOnDemand } from "../../tools/gen/ensure-built.mjs";

ensureOnDemand(TARGET);

test("static inventory distinguishes commands from libraries, data and ambiguous modules", () => {
  assert.equal(classify("lib/math.mjs", "export const x = 1;").classification, "library");
  assert.equal(classify("mcp/helper.mjs", "export const x = 1;").classification, "ambiguous");
  assert.equal(classify("mcp/catalog.json", "{}").classification, "data");
  assert.equal(classify("carview.html", "<html>").classification, "asset");
  assert.equal(classify("check/x.mjs", "if (isMain(import.meta.url)) main();").classification, "entrypoint-candidate");
  assert.equal(classify("env/x.sh", "#!/bin/bash\necho ok").classification, "entrypoint-candidate");
  assert.equal(classify("check/x.mjs", "console.log(1)", ["x"]).classification, "entrypoint-candidate");
});

test("catalog covers every file, npm command and configured MCP route without fake native flags", () => {
  const inventory = collect();
  assert.equal(inventory.version, 3);
  assert.equal(inventory.counts, undefined, "no global aggregates on disk: they conflict on every unrelated merge");
  const counts = catalogCounts(inventory);
  assert.equal(counts.files, inventory.tools.length);
  assert.equal(Object.values(counts.classifications).reduce((a, b) => a + b, 0), inventory.tools.length);
  assert.equal(counts.npmScripts, inventory.npmScripts.length);
  assert.equal(counts.configuredMcpServers, inventory.mcpRoutes.length);
  assert.deepEqual(inventory.runner, RUNNER);
  assert.deepEqual(inventory.tools.map(row => row.path), walkTools().map(file => `tools/${file}`));
  const scripts = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts;
  assert.deepEqual(inventory.npmScripts.map(row => row.name), Object.keys(scripts).sort());
  for (const row of inventory.npmScripts) {
    assert.equal(row.command, scripts[row.name]);
    assert.equal(row.agentCommand, undefined, "compact catalog omits npm agentCommand arrays");
    assert.deepEqual(npmAgentCommand(row.name), ["node", "tools/agent-run.mjs", "--", "npm", "run", row.name]);
  }
  const servers = JSON.parse(fs.readFileSync(path.join(ROOT, ".mcp.json"), "utf8")).mcpServers;
  assert.deepEqual(inventory.mcpRoutes.map(row => row.name), Object.keys(servers).sort());
  for (const row of inventory.mcpRoutes) {
    assert.equal(row.command, servers[row.name].command);
    assert.deepEqual(row.args, servers[row.name].args);
    assert.equal(row.gatewayConfigured, true, `${row.name} bypasses output gateway`);
    assert.equal(row.scope, undefined, "scope lives under output.mcp");
    assert.equal(inventory.output.mcp.parameter, "outputLevel");
    assert.equal(inventory.output.mcp.retrievalTool, "output_read");
  }
  assert.equal(inventory.output.defaultLevel, "compact");
  assert.deepEqual(inventory.output.levels, ["compact", "diagnostic", "full"]);
  for (const row of inventory.tools) {
    assert.equal(!!agentCommandFor(row), row.classification === "entrypoint-candidate");
    if (row.classification === "entrypoint-candidate") {
      assert.equal(typeof row.interpreter, "string");
      assert.deepEqual(agentCommandFor(row).slice(0, 3), RUNNER);
      assert.equal(row.agentCommand, undefined, "compact catalog stores interpreter, not argv arrays");
    }
    assert.equal(row.outputContract, undefined, "preserve contracts stay in policies.json");
    assert.equal(row.doc, undefined);
    assert.equal(row.sourceBytes, undefined);
  }
  const policies = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/agent-output/policies.json"), "utf8"));
  const inventoryPaths = new Set(inventory.tools.map(row => row.path));
  for (const key of Object.keys(policies.tools)) {
    assert.ok(inventoryPaths.has(key), `${key} is a policies.json exception for a missing tool`);
    const raw = policies.tools[key];
    const contract = typeof raw.preserve === "string" && raw.preserve.startsWith("@");
    assert.ok(raw.action === "protocol-only" || !contract, `${key} is a default row and should be derived`);
  }
  for (const row of inventory.tools) {
    const source = fs.readFileSync(path.join(ROOT, row.path), "utf8");
    const derived = defaultToolPolicy(row.path, source, row.classification === "protocol-entrypoint" ? "entrypoint-candidate" : row.classification);
    const policy = resolveToolPolicy(policies, row.path, derived);
    assert.equal(row.outputPolicy, policy.action);
    assert.ok(policy.preserve !== undefined, row.path);
    if (row.outputPolicy === "protocol-only") assert.equal(agentCommandFor(row), undefined, row.path);
  }
  const protocol = Object.entries(policies.tools).filter(([, raw]) => raw.action === "protocol-only");
  assert.ok(protocol.length >= 1, "protocol-only exception rows remain");
  const realPreserve = Object.entries(policies.tools).filter(([, raw]) => !(typeof raw.preserve === "string" && raw.preserve.startsWith("@")));
  assert.ok(realPreserve.length >= 1, "real preserve text remains");
});

test("a new or deleted tool needs no policies.json row", () => {
  const probe = ["zz", "output", "surface", "probe"].join("-");
  const rel = ["tools", "ci", `${probe}.mjs`].join("/");
  const walkRel = ["ci", `${probe}.mjs`].join("/");
  const abs = path.join(ROOT, rel);
  const policies = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/agent-output/policies.json"), "utf8"));
  assert.equal(policies.tools[rel], undefined);
  fs.writeFileSync(abs, "#!/usr/bin/env node\n// @doc Throwaway output-surface probe; never committed.\nprocess.argv;\n");
  try {
    const files = [...walkTools(), walkRel];
    const inventory = collect({ files });
    const row = inventory.tools.find(r => r.path === rel);
    assert.ok(row, "throwaway tool is in the injected inventory");
    assert.equal(typeof row.outputPolicy, "string");
    const source = fs.readFileSync(abs, "utf8");
    const derived = defaultToolPolicy(rel, source, classify(walkRel, source).classification);
    const policy = resolveToolPolicy(policies, rel, derived);
    assert.equal(row.outputPolicy, policy.action);
    assert.ok(policy.preserve !== undefined);
  } finally {
    fs.rmSync(abs, { force: true });
  }
  assert.equal(fs.existsSync(abs), false);
  const after = collect();
  assert.equal(after.tools.some(r => r.path === rel), false);
});

test("static flag mentions are labelled and generation is deterministic", () => {
  const options = { files: ["lib/pure.mjs", "check/x.mjs"], scripts: { z: "node tools/" + "check/x.mjs" }, servers: {},
    read: file => file.includes("pure") ? "export const x = 1;" : "// @doc Fixture command\n// --json is mentioned, not necessarily accepted\nprocess.argv;" };
  const data = collect(options);
  assert.deepEqual(data.tools.find(r => r.path.endsWith("check/x.mjs")).nativeOutputFlagMentions, ["--json"]);
  assert.match(data.output.limitations, /comments or subcommand-specific/);
  assert.equal(render(options), render({ ...options, files: [...options.files].reverse() }));
  assert.equal(render(), fs.readFileSync(path.join(ROOT, TARGET), "utf8"), "regenerate catalog from current source");
});

test("generator help, unknown arguments and a clean --check never write", () => {
  const before = fs.readFileSync(path.join(ROOT, TARGET), "utf8");
  for (const [arg, status] of [["--help", 0], ["--unknown", 2], ["--check", 0]]) {
    const result = spawnSync(process.execPath, ["tools/gen/gen-output-surface.mjs", arg], { cwd: ROOT, encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, status, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(path.join(ROOT, TARGET), "utf8"), before);
  }
});

test("emit --check on an absent BUILT/ON_DEMAND path is not drift (fresh clone)", async () => {
  const { emit } = await import("../../tools/gen/gen-lib.mjs");
  const rel = "docs/agent-output/catalog.json";
  const abs = new URL("../../" + rel, import.meta.url);
  const fs = await import("node:fs");
  const had = fs.existsSync(abs) ? fs.readFileSync(abs) : null;
  try {
    if (had) fs.rmSync(abs);
    const out = process.stdout.write; let captured = "";
    process.stdout.write = (c) => { captured += c; return true; };
    let rc; try { rc = emit(rel, "{}", ["--check"]); } finally { process.stdout.write = out; }
    assert.deepEqual([rc, captured.includes("absent (built path")], [0, true], captured);
  } finally { if (had) fs.writeFileSync(abs, had); }
});
