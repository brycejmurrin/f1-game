// Create a new staging directory only. Never install, enable trust or touch a host profile.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const names = `agent-view ai-racecraft asset-pack audio-debug career-mode check-changes code-nav
data-hub dev-tools garage-parts-livery input-controls js-debugger lighting-tuner multiplayer-debug
new-track pwa-cache-service-worker race-incidents-control race-weekend renderer-debug run-game
runtime-hunt scenery-dress survey-track survey-ui-matrix tune-physics ui-menu-a11y`;
export const portable = names.split(/\s+/).map(name => "f1-" + name);
export const hosts = ["claude", "copilot", "gemini", "opencode"];

export function stage(host, destination) {
  if (!hosts.includes(host) || !destination) throw new Error("expected HOST NEW_DIRECTORY");
  const out = path.resolve(destination);
  const dir = path.join(out, "skills");
  const source = path.join(root, "skills");
  if (!fs.existsSync(path.join(source, "f1-dev-tools/references/helpers.md")))
    throw new Error("use the built package with shared references");
  if (out.startsWith(source + path.sep)) throw new Error("choose a directory outside skills");
  fs.mkdirSync(out, { mode: 0o700 });
  for (const name of portable) {
    const from = path.join(source, name);
    const to = path.join(dir, name);
    fs.cpSync(from, to, { recursive: true, filter(file) {
      if (fs.lstatSync(file).isSymbolicLink()) throw new Error("unexpected symlink");
      return true;
    } });
  }
  const base = path.join(dir, "f1-dev-tools");
  const setup = path.join(base, "references", "host.md");
  const body = fs.readFileSync(setup, "utf8");
  if (!body.includes("1. Discover")) throw new Error("unexpected host guide");
  fs.writeFileSync(setup, `## Host setup for ${host}

Start with the intended game checkout and its instructions. Discover available tools on this host. This export configures no servers. Use F1 Cloud MCP only if connected and verified. Otherwise use documented local commands. Codex account and executor steps below apply only in those environments. Run readiness from the full package.

` + body.slice(body.indexOf("1. Discover")));
  const router = path.join(base, "SKILL.md");
  const [game, roles] = fs.readFileSync(router, "utf8").split("\n## Codex roles\n");
  if (!roles) throw new Error("unexpected role section");
  fs.writeFileSync(router, game + "\nUse the current host's available tools and checkout rules. Codex-specific services and coordination are outside this export.\n");
  for (const ref of ["helpers", "readiness"]) {
    const file = path.join(base, "references", ref + ".md");
    const body = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, body.replace(/\[([^\]]+)\]\(\.\.\/\.\.\/f1-agent-coordination\/references\/codex-workflows\.md\)/g,
      "$1 (available in the full Codex package)"));
  }
  const { version, author } = JSON.parse(fs.readFileSync(path.join(root, "plugin.json")));
  const manifest = { name: "f1-dev-tools", version, author: { name: author.name },
    description: "Run and debug Apex 26 in a game checkout." };
  if (host === "claude" || host === "copilot") {
    const meta = host === "claude" ? path.join(out, ".claude-plugin") : out;
    if (meta !== out) fs.mkdirSync(meta);
    fs.writeFileSync(path.join(meta, "plugin.json"), JSON.stringify(manifest, null, 2) + "\n");
  }
  return { host, version: manifest.version, skills: portable.length, directory: dir };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(stage(...process.argv.slice(2)))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
