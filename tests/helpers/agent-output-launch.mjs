// Existing server pin tests still inspect the original upstream launch. The
// separate output config test asserts the gateway itself and every mirrored route.
import assert from "node:assert/strict";

export function nativeMcpConfig(config) {
  return { ...config, mcpServers: Object.fromEntries(Object.entries(config.mcpServers).map(([name, row]) => {
    const gateway = row.args?.[0]?.startsWith("${workspaceFolder}/") ? row.args[0].slice("${workspaceFolder}/".length) : row.args?.[0];
    if (gateway !== "tools/mcp/output-level-mcp.sh") return [name, row];
    assert.deepEqual(row.args.slice(1, 4), ["--server", name, "--"], `${name}: malformed output gateway route`);
    assert.equal(row.args[4], "bash", `${name}: upstream must retain its pinned bash wrapper`);
    return [name, { ...row, command: row.args[4], args: row.args.slice(5) }];
  })) };
}

/** `.cursor/mcp.json` anchors the gateway at `${workspaceFolder}/` so a host that starts servers outside the repo
 *  root (Cursor Cloud's /agent cwd, a bot box) still finds it; the root `.mcp.json` stays repo-relative for Claude
 *  and Codex. Strip that one prefix to compare the two catalogs. */
export const WORKSPACE_PREFIX = "${workspaceFolder}/";
export function cursorAsRoot(config) {
  return { ...config, mcpServers: Object.fromEntries(Object.entries(config.mcpServers).map(([name, row]) => [name,
    { ...row, args: (row.args || []).map((a, i) => (i === 0 && a.startsWith(WORKSPACE_PREFIX) ? a.slice(WORKSPACE_PREFIX.length) : a)) }])) };
}