// The MCP listing-cost meter (tools/mcp/mcp-listing-cost.mjs) and the bound on
// what the output-level gateway adds to every tools/list entry
// (docs/notes/MCP-SINGLE-TOOL-REDESIGN-2026-10-20.md). Inline fixture server, ~1 s.
import test from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sizeListing, estTokens, listServer, preflightServers, formatPreflightLine, usageText } from "../../tools/mcp/mcp-listing-cost.mjs";
import { SERVER_PREFACES, GATEWAY_INSTRUCTIONS, LISTED_TOOLS } from "../../tools/mcp/output-level-mcp.mjs";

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

// #11182: the upstream catalogs measured 2026-12-12 (chrome-devtools 45, playwright-official 24 tools), minus
// what LISTED_TOOLS keeps, must be exactly the tail the issue hides; listed = kept + output_read,
// release_browser and tool_call.
const HIDDEN = {
  "chrome-devtools": ["analyze_heapsnapshot_contexts", "drag", "fill", "fill_form", "get_css_styles", "get_heapsnapshot_details",
    "get_heapsnapshot_dominators", "get_heapsnapshot_edges", "get_heapsnapshot_object_details", "get_heapsnapshot_retainers",
    "handle_dialog", "hover", "query_heapsnapshot_objects", "resize_page", "screencast_start", "screencast_stop", "type_text", "upload_file"],
  "playwright-official": ["browser_click", "browser_console_messages", "browser_drop", "browser_file_upload", "browser_fill_form",
    "browser_handle_dialog", "browser_hover", "browser_navigate_back", "browser_network_requests", "browser_press_key",
    "browser_select_option", "browser_type", "browser_wait_for"],
};
for (const [server, listedCount] of [["chrome-devtools", 30], ["playwright-official", 14]]) {
  test(`the gateway lists ${listedCount} ${server} tools of the full catalog (#11182)`, async () => {
    const names = [...LISTED_TOOLS[server], ...HIDDEN[server]];
    const catalog = FIXTURE.replace(/const tools=\[[\s\S]*?\];/, `const tools=${JSON.stringify(names.map((name) => ({ name, inputSchema: { type: "object" } })))};`);
    const env = { ...process.env };
    delete env.APEX_PW_CDP; delete env.APEX_CDT_BROWSER_URL;
    const { tools } = await listServer(process.execPath, [GATEWAY, "--server", server, "--", process.execPath, "-e", catalog], { timeoutMs: 15000, env });
    const listed = tools.map((t) => t.name);
    assert.equal(tools.length, listedCount, listed.join(","));
    assert.deepEqual(listed.slice(-3), ["output_read", "release_browser", "tool_call"]);
    assert.deepEqual(HIDDEN[server].filter((name) => listed.indexOf(name) >= 0), [], "the tail is hidden");
    assert.deepEqual(tools.at(-1).inputSchema.properties.tool.enum, [...HIDDEN[server]].sort(), "tool_call names exactly the hidden tail");
  });
}

test("--help prints a usage block: no shebang, no @doc/@skill lines", () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("../../tools/mcp/mcp-listing-cost.mjs", import.meta.url)), "--help"], { encoding: "utf8" });
  const junk = r.stdout.split("\n").filter((l) => /^#!|@doc|@skill|\/\*/.test(l));
  assert.deepEqual([r.status, r.stdout.split("\n")[0], junk, r.stdout.includes("--preflight")], [0, "usage:", [], true]);
  assert.equal(usageText("#!x\n/* name\n *\n *   cmd --a\n */\ncode"), "usage:\nname\n\n  cmd --a\n");
});
