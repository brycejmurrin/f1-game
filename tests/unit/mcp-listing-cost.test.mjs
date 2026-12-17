// The MCP listing-cost meter (tools/mcp/mcp-listing-cost.mjs) and the bound on
// what the output-level gateway adds to every tools/list entry
// (docs/notes/MCP-SINGLE-TOOL-REDESIGN-2026-10-20.md). Inline fixture server, ~1 s.
import test from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sizeListing, estTokens, listServer, preflightServers, formatPreflightLine, usageText, expandCursorMcpPath } from "../../tools/mcp/mcp-listing-cost.mjs";
import { SERVER_PREFACES, GATEWAY_INSTRUCTIONS, UNLISTED_TOOLS } from "../../tools/mcp/output-level-mcp.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const GATEWAY = fileURLToPath(new URL("../../tools/mcp/output-level-mcp.mjs", import.meta.url));
const FIXTURE = String.raw`
const {createInterface}=require('node:readline');
const tools=[
 {name:'plain',description:'Plain tool',inputSchema:{type:'object',properties:{x:{type:'string'}}}},
 {name:'typed',description:'Typed tool',inputSchema:{type:'object',properties:{}},outputSchema:{type:'object',properties:{ok:{type:'boolean'}}}}
];
const send=m=>process.stdout.write(JSON.stringify(m)+'\n');
createInterface({input:process.stdin}).on('line',l=>{const m=JSON.parse(l);
 if(m.method==='initialize')send({jsonrpc:'2.0',id:m.id,result:{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'fx',version:'1'},instructions:'fixture'}});
 else if(m.method==='tools/list')send({jsonrpc:'2.0',id:m.id,result:{tools}});});
`;
const raw = () => listServer(process.execPath, ["-e", FIXTURE], { timeoutMs: 15000 });
const wrapped = () => listServer(process.execPath, [GATEWAY, "--server", "fx", "--", process.execPath, "-e", FIXTURE], { timeoutMs: 15000 });

test("sizeListing: chars, names-only cost and the largest entries", () => {
  const tools = [{ name: "a", description: "xy", inputSchema: { type: "object" } }, { name: "bb", description: "", inputSchema: {} }];
  const r = sizeListing("srv", tools, "hi");
  assert.equal(r.tools, 2);
  assert.equal(r.descChars, 2);
  assert.equal(r.deferredChars, "mcp__srv__a\n".length + "mcp__srv__bb\n".length);
  assert.equal(r.fullChars, JSON.stringify(tools).length);
  assert.equal(r.fullTokens, estTokens(r.fullChars));
  assert.equal(r.instructionsChars, 2);
  assert.equal(r.largest[0], `a:${JSON.stringify(tools[0]).length}`);
});

test("listServer runs initialize + tools/list and returns the instructions", async () => {
  const { tools, instructions } = await raw();
  assert.deepEqual(tools.map((t) => t.name), ["plain", "typed"]);
  assert.equal(instructions, "fixture");
});

test("the output-level gateway adds a bounded amount per tool to tools/list", async () => {
  // Measured on this fixture 2026-10-20: +469 / +667 chars (plain / typed) while
  // LEVEL and a per-tool hint carried prose; +276 / +474 with bare LEVEL; the hint
  // then moved to initialize's instructions (once per server), leaving the level
  // key and, for a typed tool, the output envelope.
  const before = await raw(), after = await wrapped();
  const size = (t) => JSON.stringify(t).length;
  for (const t of before.tools) {
    const w = after.tools.find((x) => x.name === t.name);
    assert.ok(w, t.name);
    assert.equal(w.inputSchema.properties.outputLevel.description, undefined, "LEVEL carries no per-tool prose");
    const budget = t.outputSchema ? 300 : 120;
    assert.ok(size(w) - size(t) <= budget, `${t.name}: +${size(w) - size(t)} chars (budget ${budget})`);
  }
  const reader = after.tools.find((x) => x.name === "output_read");
  assert.ok(reader.inputSchema.properties.outputLevel.description, "output_read keeps the level prose, once per server");
  assert.ok(after.instructions.startsWith("fixture\n\n"), "upstream instructions come first");
  assert.ok(after.instructions.includes("outputLevel=compact"), "the gateway hint follows them");
});

test("a server with no instructions of its own gets its preface, then the gateway hint", async () => {
  const silent = FIXTURE.replace(",instructions:'fixture'", "");
  const as = (server) => listServer(process.execPath, [GATEWAY, "--server", server, "--", process.execPath, "-e", silent], { timeoutMs: 15000 });
  for (const server of Object.keys(SERVER_PREFACES)) {
    const { instructions } = await as(server);
    assert.equal(instructions, `${SERVER_PREFACES[server]}\n\n${GATEWAY_INSTRUCTIONS}`, server);
    // 240 -> 300 (2026-10-30): the preface now names the URL and serve command a cold agent spent two calls finding.
    assert.ok(SERVER_PREFACES[server].length <= 300, `${server}: preface stays one short sentence pair`);
  }
  assert.equal((await as("unlisted")).instructions, GATEWAY_INSTRUCTIONS, "no preface invented for an unlisted server");
});

test("a server that exits at once rejects with the exit reason, never EPIPE", async () => {
  const die = "process.stderr.write('BOOM at start\\n'); process.exit(3);";
  await assert.rejects(
    () => listServer(process.execPath, ["-e", die], { timeoutMs: 5000 }),
    (err) => {
      assert.equal(err.message, "exited 3 mid-listing; BOOM at start");
      return true;
    },
  );
});

test("preflight expands ${workspaceFolder}/ in args like Cursor before spawn (#12979)", async () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const dir = fs.mkdtempSync(path.join(root, "scratch/mcp-listing-cursor-vars-"));
  const cfg = path.join(dir, "mcp.json");
  const gateway = path.join(root, "tools/mcp/output-level-mcp.mjs");
  try {
    fs.writeFileSync(cfg, JSON.stringify({
      mcpServers: {
        cur: {
          command: process.execPath,
          args: ["${workspaceFolder}/tools/mcp/output-level-mcp.mjs", "--server", "cur", "--", process.execPath, "-e", FIXTURE],
        },
      },
    }));
    assert.equal(
      expandCursorMcpPath("${workspaceFolder}/tools/mcp/output-level-mcp.mjs", root),
      gateway,
    );
    const rows = await preflightServers({ configPath: cfg, timeoutMs: 15_000 });
    const cur = rows.find((r) => r.server === "cur");
    assert.equal(cur?.ok, true, cur?.reason);
    assert.ok(cur.tools >= 2, `listed ${cur.tools} tools through the gateway`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("preflight records that server's FAIL line and still probes the next", async () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const dir = fs.mkdtempSync(path.join(root, "scratch/mcp-listing-exit-"));
  const cfg = path.join(dir, "mcp.json");
  const die = "process.stderr.write('BOOM at start\\n'); process.exit(3);";
  try {
    fs.writeFileSync(cfg, JSON.stringify({
      mcpServers: {
        dead: { command: process.execPath, args: ["-e", die] },
        good: { command: process.execPath, args: ["-e", FIXTURE] },
      },
    }));
    const rows = await preflightServers({ configPath: cfg, timeoutMs: 8000 });
    const dead = rows.find((r) => r.server === "dead");
    const good = rows.find((r) => r.server === "good");
    assert.equal(dead.ok, false);
    assert.equal(dead.reason, "exited 3 mid-listing; BOOM at start");
    assert.equal(formatPreflightLine(dead), "FAIL dead: exited 3 mid-listing; BOOM at start");
    assert.equal(good.ok, true);
    assert.equal(good.tools, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// #11182: the upstream tools that stay listed on the catalogs measured 2026-12-12 (chrome-devtools 45,
// playwright-official 24 tools); listed = these + output_read, release_browser and tool_call.
const KEPT = {
  "chrome-devtools": ["click", "close_heapsnapshot", "close_page", "compare_heapsnapshots", "emulate", "evaluate_script",
    "get_console_message", "get_heapsnapshot_class_nodes", "get_heapsnapshot_duplicate_strings",
    "get_heapsnapshot_retaining_paths", "get_heapsnapshot_summary", "get_network_request", "lighthouse_audit",
    "list_console_messages", "list_network_requests", "list_pages", "navigate_page", "new_page",
    "performance_analyze_insight", "performance_start_trace", "performance_stop_trace", "press_key",
    "select_page", "take_heapsnapshot", "take_screenshot", "take_snapshot", "wait_for"],
  "playwright-official": ["browser_close", "browser_drag", "browser_evaluate", "browser_find", "browser_navigate",
    "browser_network_request", "browser_resize", "browser_run_code_unsafe", "browser_snapshot",
    "browser_tabs", "browser_take_screenshot"],
};
for (const [server, listedCount] of [["chrome-devtools", 30], ["playwright-official", 14]]) {
  test(`the gateway lists ${listedCount} ${server} tools of the full catalog (#11182)`, async () => {
    const hidden = UNLISTED_TOOLS[server];
    const names = [...KEPT[server], ...hidden];
    const catalog = FIXTURE.replace(/const tools=\[[\s\S]*?\];/, `const tools=${JSON.stringify(names.map((name) => ({ name, inputSchema: { type: "object" } })))};`);
    const env = cleanEnv({ APEX_PW_CDP: "", APEX_CDT_BROWSER_URL: "" });
    const { tools } = await listServer(process.execPath, [GATEWAY, "--server", server, "--", process.execPath, "-e", catalog], { timeoutMs: 15000, env });
    assert.deepEqual(tools.map((t) => t.name), [...KEPT[server], "output_read", "release_browser", "tool_call"]);
    assert.equal(tools.length, listedCount);
    assert.deepEqual(tools.at(-1).inputSchema.properties.tool.enum, [...hidden].sort(), "tool_call names exactly the hidden tail");
  });
}

test("--help prints a usage block: no shebang, no @doc/@skill lines", () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("../../tools/mcp/mcp-listing-cost.mjs", import.meta.url)), "--help"], { encoding: "utf8" });
  const junk = r.stdout.split("\n").filter((l) => /^#!|@doc|@skill|\/\*/.test(l));
  assert.deepEqual([r.status, r.stdout.split("\n")[0], junk, r.stdout.includes("--preflight")], [0, "usage:", [], true]);
  assert.equal(usageText("#!x\n/* name\n *\n *   cmd --a\n */\ncode"), "usage:\nname\n\n  cmd --a\n");
});

// #11517 m2: a timeout stops the whole group and escalates to SIGKILL for a server that ignores SIGTERM.
const gone = (pid) => { try { process.kill(pid, 0); return false; } catch (e) { return e.code === "ESRCH"; } };
const groupGone = (pid) => { try { process.kill(-pid, 0); return false; } catch (e) { return e.code === "ESRCH"; } };
async function until(pred, ms) { const end = Date.now() + ms; while (Date.now() < end) { if (pred()) return true; await new Promise((r) => setTimeout(r, 25)); } return pred(); }

test("a timed-out server that ignores SIGTERM is SIGKILLed with its whole group", async () => {
  // The leader ignores SIGTERM and starts a grandchild that ignores it too; neither answers initialize.
  const stubborn = String.raw`
process.on('SIGTERM',()=>{});
require('node:child_process').spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"],{stdio:'ignore'});
setInterval(()=>{},1000);`;
  let child;
  const t0 = Date.now();
  await assert.rejects(
    () => listServer(process.execPath, ["-e", stubborn], { timeoutMs: 400, killGraceMs: 300, onSpawn: (c) => { child = c; } }),
    /timeout after 400 ms/,
  );
  assert.ok(child?.pid, "spawned");
  assert.ok(await until(() => groupGone(child.pid), 5000), "the group (leader + grandchild) is gone after the escalation");
  assert.ok(gone(child.pid));
  assert.ok(Date.now() - t0 >= 600, "SIGKILL waited out the grace");
});

const CLI = fileURLToPath(new URL("../../tools/mcp/mcp-listing-cost.mjs", import.meta.url));
test("the table mode exits 1 with an error row, and honours --config and --timeout-ms outside --preflight", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const dir = fs.mkdtempSync(path.join(root, "scratch/mcp-listing-cli-"));
  const cfg = path.join(dir, "mcp.json");
  try {
    fs.writeFileSync(cfg, JSON.stringify({ mcpServers: {
      good: { command: process.execPath, args: ["-e", FIXTURE] },
      hang: { command: process.execPath, args: ["-e", "setInterval(()=>{},1000)"] },
    } }));
    const r = spawnSync(process.execPath, [CLI, "--json", `--config=${cfg}`, "--timeout-ms=500"], { encoding: "utf8", timeout: 30000 });
    assert.equal(r.status, 1, r.stderr);
    const rows = JSON.parse(r.stdout);
    assert.deepEqual(rows.map((x) => x.server), ["good", "hang"], "the --config servers, not .mcp.json's");
    assert.equal(rows[0].tools, 2);
    assert.equal(rows[1].error, "timeout after 500 ms", "--timeout-ms reached listServer");
    fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { good: { command: process.execPath, args: ["-e", FIXTURE] } } }));
    const ok = spawnSync(process.execPath, [CLI, "--config", cfg, "--timeout-ms", "5000"], { encoding: "utf8", timeout: 30000 });
    assert.equal(ok.status, 0, ok.stderr);
    const goodRow = ok.stdout.split("\n").map((l) => l.trim().split(/\s+/)).find((cols) => cols[0] === "good");
    assert.equal(goodRow?.[1], "2", ok.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
