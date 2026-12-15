// Inspect names only. No host configuration is modified and no skill content is loaded.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const families = ["apex-tools", "apex-lsp", "js-debugger", "playwright-official", "chrome-devtools"];

function configuration(file) {
  try {
    const servers = JSON.parse(fs.readFileSync(file, "utf8")).mcpServers;
    return servers && typeof servers === "object" && !Array.isArray(servers) ? Object.keys(servers) : null;
  } catch { return null; }
}

export function inventory(checkout, names) {
  const local = configuration(path.join(checkout, ".mcp.json"));
  const packaged = configuration(path.join(root, "mcp.json"));
  const version = JSON.parse(fs.readFileSync(path.join(root, "plugin.json"), "utf8")).version;
  const servers = {};
  const assigned = new Set();
  for (const family of families) {
    // Scope generic tools such as output_read to their provider. Never join by leaf name alone.
    const qualified = new RegExp(`(?:^|[_.:-])${family.replace("-", "[-_]")}(?:__|[.:])`);
    const matched = names?.filter(n => qualified.test(n)) ?? [];
    for (const n of matched) assigned.add(n);
    servers[family] = {
      packageDeclared: packaged?.includes(family) ?? null,
      checkoutDeclared: local?.includes(family) ?? null,
      qualifiedCount: names === null ? null : matched.length,
    };
  }
  return { version, servers, toolCount: names?.length ?? null,
    otherOrUnqualified: names === null ? null : names.length - assigned.size };
}

const aliases = new Map([
  ["run-f1-game", "f1-run-game"], ["dispatcher", "f1-orchestrator"], ["steward", "f1-pr-steward"],
]);
const manual = new Set(["f1-orchestrator", "f1-pr-steward"]);

export function skillInventory(input, available = fs.readdirSync(path.join(root, "skills"))) {
  const data = input?.result?.data ?? input?.data;
  if (Array.isArray(data) && data.length !== 1) throw new Error("select one workspace per skill inventory");
  if (data?.[0]?.errors?.length) throw new Error("incomplete skill inventory");
  const entries = Array.isArray(input) ? input : data?.[0]?.skills ?? input?.skills;
  if (!Array.isArray(entries) || entries.length > 10000) throw new Error("expected a bounded skill list");
  const known = new Set(available);
  const grouped = new Map();
  for (const entry of entries) {
    const name = typeof entry === "string" ? entry : entry?.name;
    if (typeof name !== "string" || !name.trim() || name.length > 256) throw new Error("invalid skill name");
    if (entry.enabled === false) continue;
    const plain = name.replace(/^f1-dev-tools:/, "");
    const scope = entry.scope ?? entry.source;
    if (!known.has(plain) && scope && !["repo", "project", "workspace"].includes(scope)) continue;
    const key = known.has(plain) ? plain : aliases.get(plain) ?? "f1-" + plain;
    if (!known.has(key)) continue;
    const source = entry.source ?? entry.scope;
    const origin = typeof source === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(source) ? source : "unknown";
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push({ name, origin });
  }
  const overlaps = [...grouped].filter(([, entries]) => entries.length > 1)
    .map(([workflow, entries]) => ({ workflow, entries }));
  return { workflows: grouped.size,
    overlaps: overlaps.filter(row => !manual.has(row.workflow)),
    manualCounterparts: overlaps.filter(row => manual.has(row.workflow)) };
}
