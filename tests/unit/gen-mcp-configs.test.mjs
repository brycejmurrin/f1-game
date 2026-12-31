/* gen-mcp-configs.test.mjs — `.cursor/mcp.json` and `.codex/config.toml`'s MCP tables are rendered from `.mcp.json`.
 *
 * tools/gen/gen-mcp-configs.mjs (the harness divergence plan (PR #12025) §4 rank 6). The lockstep tests
 * in agent-surface.test.mjs / agent-config.test.mjs still pin the result; this file pins the generator: fresh
 * output, per-host options, the marker splice that keeps hand-written TOML, and the refusals.
 *
 * Run: node --test tests/unit/gen-mcp-configs.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import {
  ANTIGRAVITY_OUT, CODEX_CLOSE, CODEX_OPEN, CODEX_OUT, CURSOR_ANCHOR, CURSOR_OUT, GEN, SRC,
  renderAntigravity, renderCodex, renderCodexBlock, renderCursor, run,
} from "../../tools/gen/gen-mcp-configs.mjs";

const quietly = (fn) => {
  const before = process.stdout.write;
  let printed = "";
  process.stdout.write = (s) => { printed += s; return true; };
  try { return { code: fn(), printed }; } finally { process.stdout.write = before; }
};

const SAMPLE = { mcpServers: {
  a: { type: "stdio", command: "bash", args: ["w.sh", "--", "bash", "a.sh"], timeout: 900000 },
  b: { type: "stdio", command: "bash", args: ["w.sh", "b"] },
} };

test("all generated MCP configs are fresh: --check is clean", () => {
  const { code, printed } = quietly(() => run(["--check"]));
  assert.equal(code, 0, `run \`node ${GEN}\`:\n${printed}`);
});

test("Cursor: only args[0] gets the ${workspaceFolder}/ anchor; everything else is the source", () => {
  const out = JSON.parse(renderCursor(SAMPLE));
  assert.deepEqual(out.mcpServers.a.args, [CURSOR_ANCHOR + "w.sh", "--", "bash", "a.sh"]);
  assert.equal(out.mcpServers.a.timeout, 900000);
  assert.deepEqual(Object.keys(out.mcpServers), ["a", "b"]);
  assert.equal(renderCursor(SAMPLE).at(-1), "\n");
});

test("Antigravity: drops type, forwards env, converts timeout ms to timeoutSeconds, and refuses unmapped keys", () => {
  const out = JSON.parse(renderAntigravity(SAMPLE));
  assert.deepEqual(out, {
    mcpServers: {
      a: { command: "bash", args: ["w.sh", "--", "bash", "a.sh"], timeoutSeconds: 900 },
      b: { command: "bash", args: ["w.sh", "b"] },
    },
  });
  assert.deepEqual(JSON.parse(renderAntigravity({ mcpServers: { e: { command: "x", env: { K: "v" } } } })), {
    mcpServers: { e: { command: "x", env: { K: "v" } } },
  });
  assert.equal(renderAntigravity(SAMPLE).at(-1), "\n");
  assert.throws(() => renderAntigravity({ mcpServers: { a: { command: "x", headers: { A: "b" } } } }), /headers has no Antigravity mapping/);
  assert.throws(() => renderAntigravity({ mcpServers: { a: { type: "http", url: "u" } } }), /url has no Antigravity mapping|type http/);
  assert.throws(() => renderAntigravity({ mcpServers: { a: { command: "x", timeout: 1500 } } }), /not whole seconds/);
});

test("Codex: timeout ms becomes tool_timeout_sec; startup timeout and comment are per-host options", () => {
  const block = renderCodexBlock(SAMPLE, { a: { toolTimeoutComment: ["why"] }, b: { startupTimeoutSec: 60 } });
  assert.equal(block, [
    "[mcp_servers.a]", 'command = "bash"', 'args = ["w.sh", "--", "bash", "a.sh"]', "# why", "tool_timeout_sec = 900",
    "", "[mcp_servers.b]", 'command = "bash"', 'args = ["w.sh", "b"]', "startup_timeout_sec = 60", "",
  ].join("\n"));
});

test("Codex: the splice keeps the hand-written header and any table outside the markers", () => {
  const current = `# header\n\n${CODEX_OPEN}\n[mcp_servers.old]\ncommand = "x"\n${CODEX_CLOSE}\n\n[features]\nfoo = true\n`;
  const out = renderCodex(current, SAMPLE, {});
  assert.equal(out, `# header\n\n${CODEX_OPEN}\n${renderCodexBlock(SAMPLE, {})}${CODEX_CLOSE}\n\n[features]\nfoo = true\n`,
    "header and [features] kept verbatim; the old table replaced");
  assert.equal(renderCodex(out, SAMPLE, {}), out, "idempotent");
  assert.throws(() => renderCodex("# no markers\n", SAMPLE, {}), /marker line/);
  assert.throws(() => renderCodex(`${CODEX_OPEN}\n`, SAMPLE, {}), /closing marker/);
});

test("Codex: a source key or transport with no Codex mapping is refused, not dropped", () => {
  assert.throws(() => renderCodexBlock({ mcpServers: { a: { command: "x", env: { K: "v" } } } }, {}), /env has no Codex mapping/);
  assert.throws(() => renderCodexBlock({ mcpServers: { a: { type: "http", url: "u" } } }, {}), /url has no Codex mapping|type http/);
  assert.throws(() => renderCodexBlock({ mcpServers: { a: { command: "x", timeout: 1500 } } }, {}), /not whole seconds/);
});

test("the committed Codex file keeps its hand-written header outside the generated block", () => {
  const toml = fs.readFileSync(path.join(ROOT, CODEX_OUT), "utf8");
  const a = toml.indexOf(CODEX_OPEN);
  assert.ok(a > 0, "the header comes first");
  const outside = (toml.slice(0, a) + toml.slice(toml.indexOf(CODEX_CLOSE))).split("\n");
  assert.deepEqual(outside.filter((l) => l.startsWith("[mcp_servers.")), [], "no MCP table outside the block");
  const apexTools = toml.slice(toml.indexOf("[mcp_servers.apex-tools]"), toml.indexOf("[mcp_servers.", toml.indexOf("[mcp_servers.apex-tools]") + 1));
  assert.notEqual(apexTools.indexOf("startup_timeout_sec = 60"), -1, "apex-tools sets startup_timeout_sec = 60 (#16054)");
});

test("run writes all three files in a temp tree and exits 2 when the markers are missing", () => {
  const root = mkTmpDir("gen-mcp-configs-");
  try {
    fs.mkdirSync(path.join(root, ".cursor"));
    fs.mkdirSync(path.join(root, ".codex"));
    fs.mkdirSync(path.join(root, ".agents"));
    fs.writeFileSync(path.join(root, SRC), JSON.stringify(SAMPLE));
    fs.writeFileSync(path.join(root, CODEX_OUT), "# header\n");
    const err = process.stderr.write;
    process.stderr.write = () => true;
    try { assert.equal(quietly(() => run([], { root, options: {} })).code, 2); } finally { process.stderr.write = err; }
    fs.writeFileSync(path.join(root, CODEX_OUT), `# header\n${CODEX_OPEN}\n${CODEX_CLOSE}\n`);
    assert.equal(quietly(() => run(["--check"], { root, options: {} })).code, 1, "stale before the write");
    assert.equal(quietly(() => run([], { root, options: {} })).code, 0);
    assert.equal(quietly(() => run(["--check"], { root, options: {} })).code, 0);
    assert.equal(fs.readFileSync(path.join(root, CURSOR_OUT), "utf8"), renderCursor(SAMPLE));
    assert.equal(fs.readFileSync(path.join(root, ANTIGRAVITY_OUT), "utf8"), renderAntigravity(SAMPLE));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
