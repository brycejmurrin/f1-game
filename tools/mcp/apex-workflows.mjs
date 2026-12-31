/** @doc Preferred Apex workflow routes backed by the existing tool handlers. */
const captureModes = {
  track_frame: "apex_shot",
  durable_frame: "apex_job_start",
  track_survey: "apex_shot_survey",
  capture_set: "apex_capture_set",
  hud_mock: "apex_hud_mock",
  hud_frame: "apex_hud_shot",
  hud_survey: "apex_hud_survey",
  menu_frame: "apex_ui_shot",
};
const controlProviders = {
  "claude-code": "apex_claude_cloud_control",
  "cursor-cloud": "apex_cursor_control",
  "grok-cloud": "apex_grok_control",
};
const verificationOperations = {
  pick_tests: "apex_pick_tests",
  select_specs: "apex_select_specs",
  unit_test: "apex_unit_test",
  cache_check: "apex_bump_cache_check",
  fast: "apex_verify_change_fast",
};
const evidenceOperations = {
  read: "output_read",
  compare: "apex_evidence_compare",
  pack: "apex_evidence_pack",
};
const sessionSources = {
  "claude-cli": "apex_claude_agents",
  "cursor-api": "apex_cursor_agents",
};
// #12228: the five vendor tools sit behind one listed router; each stays callable by its own name.
const harnessOps = {
  auth: "apex_harness_auth",
  sessions: "apex_harness_sessions",
  issue: "apex_harness_issue",
  inbox: "apex_harness_inbox",
  control: "apex_harness_control",
};
const captureFields = [
  "track", "tracks", "frac", "fracs", "cam", "profile", "backend", "gl", "gpu",
  "screen", "cells", "requestId", "dryRun", "async", "reports",
];

export const CAPTURE_SHOT_FIELDS = ["track", "frac", "view", "raceCamera", "backend", "gpu", "width", "height", "tod", "timeoutS", "requestId"];

const workflows = {
  apex_capture: {
    selector: "mode", leaves: captureModes, kind: "browser",
    description: "Browser (lock first) — scene, capture set, HUD and menu modes. Check apex_status. See apex_help for mode-specific inputs.",
  },
  apex_harness_control: {
    selector: "provider", leaves: controlProviders, kind: "tree",
    description: "Tree — control Claude, Cursor or Grok Cloud using the host's dedicated write configuration. Use dryRun first.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  // After apex_harness_control: workflowCatalog builds in order and this router reads that entry.
  apex_harness: {
    selector: "op", leaves: harnessOps, kind: "tree",
    description: "Tree — vendor sessions, one route per op. sessions reads sessions and transcripts ({source}); issue reads an issue's references; inbox reads the orchestrator bus; auth checks credentials or starts a CLI sign-in; control {provider} writes to Claude, Cursor or Grok Cloud, dryRun first. See apex_help {tool} for an op's inputs.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  apex_verify: {
    selector: "operation", leaves: verificationOperations, kind: "tree",
    description: "Tree — pick test groups, rank specs, run one unit test, check cache versions or submit fast verification.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  apex_evidence: {
    selector: "operation", leaves: evidenceOperations, kind: "tree",
    description: "Tree — read a retained MCP result, compare pinned PNGs, or pack and optionally export evidence.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
};

export const preferredWorkflow = Object.fromEntries([
  ...Object.entries(workflows).flatMap(([name, { leaves }]) =>
    Object.values(leaves).filter(leaf => leaf !== "apex_job_start").map(leaf => [leaf, name])),
  ...Object.values(sessionSources).map(name => [name, "apex_harness_sessions"]),
  ["apex_claude_auth", "apex_harness_auth"],
]);

// #9419: a tree route behind a router leaves tools/list (−13 names, ~8.8 kB) and stays callable by name
// (tools/call, `apex-tools-mcp.sh call`, apex_help). #11184: the seven capture routes behind apex_capture left too
// (−7, ~11.9 kB): the browser-guard matcher and APEX_BROWSER name apex_capture since #9953, and the route names stay
// there for a call by name. apex_job_start is no route (preferredWorkflow skips it); output_read is the gateway's reader.
export const unlistedRoutes = new Set(Object.keys(preferredWorkflow).filter((leaf) => leaf !== "output_read"));

export const savedOutputInput = {
  type: "object", required: ["artifact"], additionalProperties: false,
  properties: {
    artifact: { type: "string", description: "Saved artifact.path." },
    format: { type: "string", enum: ["page", "collection", "original"] },
    offset: { type: "integer", minimum: 0 },
    limit: { type: "integer", minimum: 1, maximum: 65536 },
    pointer: { type: "string", description: "Collection only. RFC 6901 JSON pointer from the stored envelope (/structuredContent/...), not from the retained array alone." },
    outputLevel: { type: "string", enum: ["compact", "diagnostic", "full"], description: "Original replay requires full." },
  },
};

// The flat list names every argument a provider accepts, without a union operation
// enum. variants (apex_help {variant}) and the refusal name each provider's operations.
const harnessArgRules = new Map();

function noteHarnessProviders(modes) {
  harnessArgRules.clear();
  for (const [provider, schema] of modes) {
    harnessArgRules.set(provider, {
      operations: [...(schema.properties.operation?.enum ?? [])],
      arguments: new Set(Object.keys(schema.properties)),
    });
  }
}

function harnessDescription(modes) {
  const lines = modes.map(([provider, schema]) => `${provider}: ${schema.properties.operation.enum.join(", ")}`);
  return `Tree — one provider. ${lines.join(". ")}. See apex_help variant. dryRun first.`;
}

function harnessDiscoverySchema(selector, leaves, modes, merged) {
  const owners = (key) => modes.filter(([, schema]) => Object.hasOwn(schema.properties, key)).map(([provider]) => provider);
  const properties = { [selector]: { type: "string", enum: Object.keys(leaves) } };
  for (const [key, shape] of Object.entries(merged)) {
    if (key === "operation") {
      const lines = modes.map(([provider, schema]) => `${provider}: ${schema.properties.operation.enum.join(", ")}`);
      properties.operation = { type: "string", description: `${lines.join(". ")}.` };
      continue;
    }
    const who = owners(key);
    properties[key] = { ...shape, description: who.length === modes.length ? "Every provider." : `${who.join(", ")} only.` };
  }
  return {
    type: "object", additionalProperties: false, required: [selector, "operation"], properties,
  };
}

export function resolveWorkflow(name, args) {
  if (!Object.hasOwn(workflows, name)) return null;
  const { selector, leaves } = workflows[name];
  const { [selector]: choice, ...forwarded } = args;
  if (typeof choice !== "string" || !Object.hasOwn(leaves, choice)) return null;
  if (name === "apex_capture") {
    const { options, ...fields } = forwarded;
    const extra = options ?? {};
    if (Object.keys(extra).some(key => key === selector || Object.hasOwn(fields, key))) {
      return { error: "Capture options must not repeat the mode or any top-level argument." };
    }
    const captureArgs = { ...extra, ...fields };
    if (choice === "durable_frame") {
      if (Object.keys(captureArgs).some(key => key !== "dryRun" && !CAPTURE_SHOT_FIELDS.includes(key))) {
        return { error: "The durable frame accepts only capture_shot settings. See apex_help." };
      }
      captureArgs.kind = "capture_shot";
    }
    return { name: leaves[choice], args: captureArgs };
  }
  if (name === "apex_harness_control") {
    const rule = harnessArgRules.get(choice);
    if (rule) {
      const ops = rule.operations.join(", ");
      const unknown = Object.keys(forwarded).filter((key) => !rule.arguments.has(key));
      const badOperation = !rule.operations.includes(forwarded.operation);
      if (badOperation || unknown.length) {
        const parts = [];
        if (badOperation) parts.push(`${choice} operation must be one of ${ops}`);
        if (unknown.length) parts.push(`unknown argument ${unknown.join(", ")}`);
        return { error: `${parts.join("; ")}.` };
      }
    }
  }
  if (name === "apex_evidence" && choice !== "read") delete forwarded.outputLevel;
  if (name === "apex_harness") {
    const leaf = leaves[choice];
    if (leaf === "apex_harness_inbox" || leaf === "apex_harness_issue") delete forwarded.operation;
    if (leaf === "apex_harness_inbox" || leaf === "apex_harness_issue" || leaf === "apex_harness_auth") {
      delete forwarded.source;
      delete forwarded.options;
    }
    if (leaf === "apex_harness_control") delete forwarded.op;
  }
  return { name: leaves[choice], args: forwarded };
}

// Connector clients discover the flat property set. The selected native tool
// enforces its complete schema and all operation-specific constraints.
function mergedProperties(schemas) {
  const properties = {};
  for (const schema of schemas) for (const [key, spec] of Object.entries(schema.properties)) {
    const { description: _description, ...shape } = spec;
    const prior = properties[key] || [];
    if (!prior.some(item => JSON.stringify(item) === JSON.stringify(shape))) prior.push(shape);
    properties[key] = prior;
  }
  return Object.fromEntries(Object.entries(properties).map(([key, shapes]) => [key, mergeShapes(shapes)]));
}

function mergeShapes([first, ...rest]) {
  if (!rest.length) return first;
  const shapes = [first, ...rest];
  // Repeated scalar options need one discoverable type. The leaf restores
  // narrower enums, patterns and bounds as part of normal dispatch.
  if (["string", "number", "integer"].includes(first.type) && rest.every(s => s.type === first.type)) {
    return {
      type: first.type,
      ...(shapes.every(s => s.enum) && { enum: [...new Set(shapes.flatMap(s => s.enum))] }),
    };
  }
  return { anyOf: shapes };
}

const TRACK_SCENE_CAMS = ["park", "eye", "orbit", "cinematic", "trackside"];

/** #13145: listed apex_capture.cam must name per-mode values, not a union of scene + HUD enums. */
export function captureCamProperty(modes) {
  const trackModes = [];
  const hudModes = [];
  for (const [mode, schema] of modes) {
    const spec = schema.properties?.cam;
    if (!spec?.enum) continue;
    const trackOnly = spec.enum.length === TRACK_SCENE_CAMS.length &&
      TRACK_SCENE_CAMS.every((id) => spec.enum.includes(id));
    if (trackOnly) trackModes.push(mode);
    else hudModes.push(mode);
  }
  const lines = [];
  if (trackModes.length) lines.push(`${trackModes.join("|")}: ${TRACK_SCENE_CAMS.join("|")}`);
  for (const mode of hudModes) lines.push(`${mode}: CamModes (apex_help)`);
  if (!lines.length) return null;
  return { type: "string", description: lines.join("; ") };
}

export function workflowCatalog(schemaFor, captureShotSchema) {
  // A router over a router (apex_harness → apex_harness_control) reads the entry built just before it.
  const built = [];
  const leafSchema = (leaf) => built.find((entry) => entry.name === leaf)?.inputSchema ?? schemaFor(leaf);
  for (const [name, { selector, leaves, ...entry }] of Object.entries(workflows)) built.push((() => {
    const modes = Object.entries(leaves).map(([mode, leaf]) => {
      if (leaf === "output_read") return [mode, savedOutputInput];
      if (mode !== "durable_frame") return [mode, leafSchema(leaf)];
      const { kind: _kind, ...properties } = captureShotSchema.properties;
      return [mode, { ...captureShotSchema, properties, required: captureShotSchema.required.filter(key => key !== "kind") }];
    });
    const properties = mergedProperties(modes.map(([, schema]) => schema));
    if (name === "apex_capture") {
      const cam = captureCamProperty(modes);
      if (cam) properties.cam = cam;
    }
    const harness = name === "apex_harness_control";
    if (harness) noteHarnessProviders(modes);
    return {
      name, ...entry,
      ...(harness && { description: harnessDescription(modes) }),
      inputSchema: harness ? harnessDiscoverySchema(selector, leaves, modes, properties) : {
        type: "object", additionalProperties: false,
        required: [selector],
        properties: {
          [selector]: { type: "string", enum: Object.keys(leaves) },
          ...(name === "apex_capture" ? {
            ...Object.fromEntries(captureFields.map(key => [key, properties[key]])),
            options: { type: "object", additionalProperties: true, description: "Additional fields from this mode's apex_help schema." },
          } : properties),
        },
      },
      variants: Object.fromEntries(modes),
    };
  })());
  return built;
}

export function extendHarnessSessions(schema, schemaFor, cursorVerbs) {
  const scopedOperations = schema.properties.operation.enum;
  const cliVerbs = { "claude-cli": schemaFor(sessionSources["claude-cli"]).properties.verb.enum, "cursor-api": cursorVerbs };
  const variants = { scoped: { ...schema, properties: { ...schema.properties } } };
  for (const [source, tool] of Object.entries(sessionSources)) {
    const { id, options, dryRun, account } = schemaFor(tool).properties;
    variants[source] = {
      type: "object", additionalProperties: false, required: ["operation"],
      properties: { operation: { type: "string", enum: cliVerbs[source] }, sessionId: id, options, dryRun,
        ...(account && { account }) },
    };
  }
  schema.properties.source = {
    type: "string", enum: ["scoped", ...Object.keys(sessionSources)],
    description: "cursor-api reads all agents one key can see (default key, or account a/b).",
  };
  schema.properties.operation = { ...schema.properties.operation, enum: [...new Set([
    ...scopedOperations, ...Object.values(cliVerbs).flat(),
  ])] };
  schema.properties.options = { type: "object", description: "Provider read options. See apex_help for this source." };
  return { scopedOperations, cliVerbs, variants };
}

export function selectHarnessRead(args, { scopedOperations, cliVerbs }) {
  const { source = "scoped", operation, options, ...rest } = args;
  if (source === "scoped") {
    if (!scopedOperations.includes(operation) || options !== undefined) return null;
    return { name: "apex_harness_sessions", args: { operation, ...rest } };
  }
  if (!Object.hasOwn(sessionSources, source) || !cliVerbs[source].includes(operation)) return null;
  const { sessionId, dryRun, account, ...unexpected } = rest;
  if (Object.keys(unexpected).length || (account !== undefined && !["claude-cli", "cursor-api"].includes(source))) return null;
  return {
    name: sessionSources[source],
    args: {
      verb: operation,
      ...(sessionId !== undefined && { id: sessionId }),
      ...(options !== undefined && { options }),
      ...(dryRun !== undefined && { dryRun }),
      ...(account !== undefined && { account }),
    },
  };
}
