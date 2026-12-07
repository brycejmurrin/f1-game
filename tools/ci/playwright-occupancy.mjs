/**
 * @doc Classifies process-table lines for Playwright occupancy — the MCP lock oracle; an idle server is not busy.
 * @skill check-changes
 * Classify process-table lines for Playwright occupancy.
 *
 * Matches a live `playwright test` suite, a host `@playwright/mcp` server, or
 * Chromium with a managed profile or an isolated profile under the MCP's process tree, or the browser-use
 * plugin MCP's own Chromium (`browserUse`: it launches one when no local browser is attachable). Does NOT match
 * Cursor's exec-daemon `--mcp-config {"playwright":...}` JSON (that line is
 * not a live Playwright process).
 */
export function emptyPlaywright() {
  return { live: false, busy: false, suite: false, hostMcp: false, hostBrowser: false, browserUse: false, pids: [] };
}

export const PLAYWRIGHT_PS_COLUMNS = "pid,ppid,stat,args";
const chromiumExecutable = /^(?:chrome|chromium|chromium-browser|chrome-headless-shell|headless_shell)$/i;
const isolatedProfile = /(?:^|\s)--user-data-dir=\S*[/\\]playwright_chromium(?:dev)?_profile-/;
// browser-use's own Chromium: `<runtime>/bu[-<name>].chromium` (local.py `_own_chromium_dir`) or a
// `browser-use-chrome-` temp profile. Not the debug Chromium it attaches to (that one is debug-chrome's).
const browserUseProfile = /(?:^|\s)--user-data-dir=\S*[/\\](?:bu(?:-[\w.-]+)?\.chromium|browser-use-chrome-)/;

function processRow(line) {
  // Legacy canned tables have only pid,args. One live snapshot includes ancestry and process state.
  const match = /^\s*(\d+)\s+(?:(\d+)\s+(\S+)\s+)?(.+)$/.exec(String(line || ""));
  if (!match || match[3]?.startsWith("Z")) return null;
  const [, pid, ppid, , args] = match;
  return { pid: Number(pid), ppid: Number(ppid) || null, args, exe: args.trim().split(/\s+/, 1)[0].split("/").pop() };
}

function classifyProcess({ pid, args: text, exe }) {
  if (/--mcp-config/.test(text)) return null;
  // A shell whose COMMAND STRING mentions the suite (`bash -c '… npx playwright
  // test …'`, a waiter queued behind another run) is not the suite: a running
  // one always has its own node/npx line. Read as a suite, a queued waiter
  // refused every apex_* browser tool and explorer run (2026-10-17).
  if (/^(?:ba|z|da|k)?sh$/.test(exe)) return null;
  if (/(?:^|[\s/])playwright\s+test(?:\s|$)/.test(text)) {
    return { kind: "suite", pid };
  }
  // Chromium with a playwright-mcp profile is the host *browser*, not the
  // MCP server. Check before the generic playwright-mcp token. The EXECUTABLE
  // must be Chromium: the idle server itself is `node …/.bin/playwright-mcp
  // --executable-path …/chrome-linux/chrome --output-dir …/playwright-mcp`,
  // which carries both tokens as arguments, and read as a live browser it
  // refused every apex_* browser tool for the whole session (2026-10-05).
  if (chromiumExecutable.test(exe)) {
    if (/[./]playwright-mcp/.test(text)) return { kind: "hostBrowser", pid };
    return browserUseProfile.test(text) ? { kind: "browserUse", pid } : null;
  }
  if (/@playwright\/mcp/.test(text) || /\bplaywright-mcp\b/.test(text)) {
    return { kind: "hostMcp", pid };
  }
  return null;
}

export function classifyPlaywrightLine(line) {
  const row = processRow(line);
  return row ? classifyProcess(row) : null;
}

function isIsolatedMcpBrowser(row, byPid, hostPids) {
  if (!chromiumExecutable.test(row.exe) || !isolatedProfile.test(row.args)) return false;
  const visited = new Set([row.pid]);
  let parent = row.ppid;
  while (parent && !visited.has(parent)) {
    if (hostPids.has(parent)) return true;
    visited.add(parent);
    parent = byPid.get(parent)?.ppid;
  }
  return false;
}

export function scanPlaywrightLines(stdout) {
  const out = emptyPlaywright();
  const rows = String(stdout || "").split("\n").map(processRow).filter(Boolean);
  const byPid = new Map(rows.map(row => [row.pid, row]));
  const hits = new Map(rows.map(row => [row.pid, classifyProcess(row)]));
  const hostPids = new Set(rows.filter(row => hits.get(row.pid)?.kind === "hostMcp").map(row => row.pid));
  for (const row of rows) {
    const hit = hits.get(row.pid) ?? (isIsolatedMcpBrowser(row, byPid, hostPids) ? { kind: "hostBrowser", pid: row.pid } : null);
    if (!hit) continue;
    out.pids.push(hit.pid);
    if (hit.kind === "suite") out.suite = true;
    if (hit.kind === "hostMcp") out.hostMcp = true;
    if (hit.kind === "hostBrowser") out.hostBrowser = true;
    if (hit.kind === "browserUse") out.browserUse = true;
  }
  out.live = out.pids.length > 0;
  // BUSY is what a browser tool has to wait for: a running suite, or a host
  // MCP that has actually launched its Chromium. The @playwright/mcp SERVER
  // alone is a stdio process waiting for its first browser_* call — 0 % CPU,
  // no GPU, no canvas — and on a Cloud box it is attached for the whole
  // session, so treating it as occupancy refused every apex_* browser tool,
  // always (measured 2026-09-10: apex_garage open → playwright_live with the
  // server idle). It stays reported (`hostMcp`) and is not a refusal.
  out.busy = out.suite || out.hostBrowser || out.browserUse;
  return out;
}

// CLI, only when run directly: `--scan` classifies the live process table, anything else prints usage.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--scan")) {
    const ps = execFileSync("ps", ["-eo", PLAYWRIGHT_PS_COLUMNS], { encoding: "utf8" });
    console.log(JSON.stringify(scanPlaywrightLines(ps)));
  } else {
    console.log("usage: node tools/ci/playwright-occupancy.mjs --scan\n"
      + "  Prints {live,busy,suite,hostMcp,hostBrowser,browserUse,pids} for the process table as JSON (busy = a suite, a host browser or browser-use's own Chromium).");
  }
}
