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

export const groups = {
  drive: "",
  debug: "code-nav js-debugger check-changes runtime-hunt",
  track: "new-track survey-track scenery-dress lighting-tuner",
  race: "ai-racecraft race-incidents-control race-weekend multiplayer-debug",
  garage: "asset-pack garage-parts-livery tune-physics input-controls",
  screen: "renderer-debug survey-ui-matrix ui-menu-a11y pwa-cache-service-worker",
  career: "career-mode data-hub audio-debug",
};

export function stage(host, destination, group) {
  if (group !== undefined && !Object.hasOwn(groups, group)) throw new Error("unknown group");
  const selected = group === undefined ? portable :
    ("dev-tools run-game agent-view " + groups[group]).trim().split(" ").map(n => "f1-" + n);
  if ((!hosts.includes(host) && host !== "codex") || !destination) throw new Error("expected HOST NEW_DIRECTORY [GROUP]");
  const target = path.resolve(destination);
  const out = path.join(fs.realpathSync(path.dirname(target)), path.basename(target));
  const dir = path.join(out, "skills");
  const source = path.join(root, "skills");
  if (!fs.existsSync(path.join(source, "f1-dev-tools/references/helpers.md")))
    throw new Error("use the built package with shared references");
  if (out.startsWith(source + path.sep)) throw new Error("choose a directory outside skills");
  fs.mkdirSync(out, { mode: 0o700 });
  for (const name of selected) {
    const from = path.join(source, name);
    const to = path.join(dir, name);
    fs.cpSync(from, to, { recursive: true, filter(file) {
      if (group === "drive" && name === "f1-dev-tools" && file !== from && file !== path.join(from, "SKILL.md")) return false;
      if (fs.lstatSync(file).isSymbolicLink()) throw new Error("unexpected symlink");
      return true;
    } });
  }
  const base = path.join(dir, "f1-dev-tools");
  if (group === "drive") {
    const refs = path.join(base, "references");
    fs.mkdirSync(refs);
    const skill = path.join(base, "SKILL.md");
    const front = fs.readFileSync(skill, "utf8").split("\n---\n")[0];
    fs.writeFileSync(skill, front + `\n---\n
# Drive and compare

Check [ownership](references/host.md). Use [run game](../f1-run-game/SKILL.md) for menus and screenshots, [agent view](../f1-agent-view/SKILL.md) for telemetry.

Match revision, circuit, seed, car, driver, weather, clock and warmup. Preserve store.json and store.raw including wheelState. Phone replay uses {carWeight:10,...store.json} to respect saved overrides. Desktop defaults to 5. Compare yawDamp and yawInertia via __apex.tuning().

From boot report the first differing tick, field and values. Clean requires lastLapS > 0 and zero offTrackS and wallContacts. Check traffic before blaming walls. Separate timeouts from invalid laps. Verify pixels separately.
`);
    fs.writeFileSync(path.join(refs, "host.md"), `# Host checks

Read AGENTS.md. Verify the intended checkout with git rev-parse HEAD and git status --short. Check dependencies and the browser lock per the local run-f1-game instructions. Only the parent starts a browser and only its owner releases it. Stop on a busy lock or an unrelated server. Keep settings exports private.

This pack connects no services. On F1 Cloud MCP call apex_status first, honor wait advice and compare the hosted checkout SHA with the target even if stale is false. If different, use the intended local checkout or label evidence with the actual revision. Never claim a remote run tested unpushed edits. Inspect live schemas before calling tools.
`);
    fs.writeFileSync(path.join(refs, "environment.md"), `# Hosted stills

Check [ownership and revision](host.md). Inspect apex_job_start for capture_shot and preview the request with dryRun true. Only the browser owner may submit a supported job. Follow apex_job_status wait advice, check the final state and inspect the actual artifact on its host. A preview or path alone cannot verify a frame. If unsupported, use the local driver in the intended checkout.
`);
  } else {
    if (group) {
      const routes = path.join(base, "references", "routes.md");
      const rows = fs.readFileSync(routes, "utf8").split("\n").filter(line => {
        const skill = line.match(/\.\.\/\.\.\/(f1-[\w-]+)\/SKILL\.md/);
        return !skill || selected.includes(skill[1]);
      });
      fs.writeFileSync(routes, rows.join("\n"));
    }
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
  }
  const { version, author } = JSON.parse(fs.readFileSync(path.join(root, "plugin.json")));
  const manifest = { name: group ? "f1-" + group : "f1-dev-tools", version, author: { name: author.name },
    description: "Run and debug Apex 26 in a game checkout." };
  if (host === "codex") {
    const meta = path.join(out, ".codex-plugin");
    fs.mkdirSync(meta);
    const info = JSON.parse(fs.readFileSync(path.join(root, ".codex-plugin/plugin.json"), "utf8")).interface;
    const label = group ? group[0].toUpperCase() + group.slice(1) : "Game";
    const topic = group === "drive" ? "lap validation and cross-host trace comparisons" : group ? groups[group].split(" ").map(x => x.replaceAll("-", " ")).join(", ") : "game workflows";
    const ui = { ...info, displayName: "F1 " + label + " Tools", shortDescription: "Apex 26 " + label.toLowerCase() + " tools",
      longDescription: "Run Apex 26 locally and inspect VM telemetry. This standalone export includes " + topic + ".",
      defaultPrompt: ["Run Apex 26 locally and show the available " + label.toLowerCase() + " workflows."] };
    fs.writeFileSync(path.join(meta, "plugin.json"), JSON.stringify({ ...manifest, interface: ui, skills: "./skills" }, null, 2) + "\n");
  } else if (host === "claude" || host === "copilot") {
    const meta = host === "claude" ? path.join(out, ".claude-plugin") : out;
    if (meta !== out) fs.mkdirSync(meta);
    fs.writeFileSync(path.join(meta, "plugin.json"), JSON.stringify(manifest, null, 2) + "\n");
  }
  return { host, version: manifest.version, skills: selected.length, directory: dir };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(stage(...process.argv.slice(2)))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
