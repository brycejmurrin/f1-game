// @doc Bounded semantic UI inspection and saved inspection comparison for Apex MCP.
// @skill ui-menu-a11y
// Protocol: https://modelcontextprotocol.io/specification/2025-06-18/server/tools
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { listScreenIds } from '../ui/menu-screen-ids.mjs';
import { diffInspections } from '../ui/explorer/inspector.mjs';
import { MISSIONS, MISSION_REPLAY_BOUNDS, missionReplayPlan, missionRunDirectory } from '../ui/explorer/catalog.mjs';

const size = { type: 'object', additionalProperties: false, required: ['width', 'height'], properties: {
  width: { type: 'integer', minimum: 240, maximum: 3840 }, height: { type: 'integer', minimum: 240, maximum: 2160 },
} };
// Saved evidence is untrusted JSON. Preserve the complete artifact on disk,
// while preventing one control's serialized runtime value flooding MCP.
function bounded(value, depth = 0) {
  if (typeof value === 'string') return value.length > 512 ? value.slice(0, 512) + '…[truncated]' : value;
  if (!value || typeof value !== 'object') return value;
  if (depth >= 5) return '[nested evidence omitted]';
  if (Array.isArray(value)) return value.slice(0, 100).map(v => bounded(v, depth + 1));
  return Object.fromEntries(Object.entries(value).slice(0, 40).map(([k, v]) => [k.slice(0, 512), bounded(v, depth + 1)]));
}
export const UI_INSPECT_SCHEMA = { type: 'object', additionalProperties: false, properties: {
  screen: { type: 'string', enum: listScreenIds(), description: 'Catalog route; default title. This is setup, not proof of player navigation.' },
  selector: { type: 'string', minLength: 1, maxLength: 512, description: 'Optional CSS scope for controls; must match exactly one element when set (not a tag name like "button").' },
  styles: { type: 'string', minLength: 1, maxLength: 512, description: 'Selector whose computed and matched CSS is inspected.' },
  viewports: { type: 'array', minItems: 1, maxItems: 8, items: size },
  roundtrip: { type: 'boolean', description: 'Return through the viewport sequence; requires viewports.' },
  touch: { type: 'boolean' }, boot: size,
  safe: { type: 'array', minItems: 4, maxItems: 4, items: { type: 'integer', minimum: 0, maximum: 200 }, description: 'Safe-area top,right,bottom,left in CSS pixels.' },
  out: { type: 'string', description: 'Output directory inside artifacts/ or scratch/.' },
  dryRun: { type: 'boolean' }
} };
export const UI_DIFF_SCHEMA = { type: 'object', additionalProperties: false, required: ['before', 'after'], properties: {
  before: { type: 'string', description: 'Saved inspection.json under artifacts/ or scratch/; max 5 MiB.' },
  after: { type: 'string', description: 'Saved inspection.json under artifacts/ or scratch/; max 5 MiB.' },
  dryRun: { type: 'boolean' }
} };
export const UI_MISSION_SCHEMA = { type: 'object', additionalProperties: false, required: ['mission'], properties: {
  mission: { type: 'string', enum: MISSIONS.map(m => m.id) },
  out: { type: 'string', description: 'Parent directory under artifacts/ or scratch/. Each plan gets a unique child directory for its scenario and evidence.' },
  maxShots: { type: 'integer', minimum: MISSION_REPLAY_BOUNDS.minShots, maximum: MISSION_REPLAY_BOUNDS.maxShots },
  timeoutSeconds: { type: 'integer', minimum: MISSION_REPLAY_BOUNDS.minTimeoutSeconds, maximum: MISSION_REPLAY_BOUNDS.maxTimeoutSeconds,
    description: 'Enforced by the named replay CLI for guided actions and evidence after the page boots.' },
  dryRun: { type: 'boolean' }
} };

// A sweep's requested size is a plan. The page records its actual CSS
// viewport separately, which can differ after rotation or mobile scaling.
function comparableViewports(a, b) {
  const x = a.inspection.viewport, y = b.inspection.viewport;
  return Number.isInteger(x?.width) && x.width > 0 && Number.isInteger(x.height) && x.height > 0
    && x.width === y?.width && x.height === y.height
    && isDeepStrictEqual(a.requestedViewport || x, b.requestedViewport || y);
}

function inspections(report) {
  const rows = report.records || [{ inspection: report }];
  if (!Array.isArray(rows) || !rows.length || rows.length > 16) throw new Error('Expected 1..16 inspection records');
  for (const r of rows) {
    const i = r?.inspection;
    if (!i || !Array.isArray(i.controls) || i.controls.length > 5000 || i.controls.some(c => !c || typeof c.selector !== 'string')) throw new Error('Invalid or oversized inspection controls');
    if (i.issues != null && (!Array.isArray(i.issues) || i.issues.length > 5000)) throw new Error('Invalid inspection issues');
    if (i.feedback != null && (!Array.isArray(i.feedback) || i.feedback.length > 5000 || i.feedback.some(f => !f || typeof f !== 'object'))) throw new Error('Invalid or oversized feedback observations');
    if (i.layoutContexts != null && (!Array.isArray(i.layoutContexts) || i.layoutContexts.length > 5000)) throw new Error('Invalid layout contexts');
  }
  return rows;
}

export function summarizeUIInspection(report, { compact = true } = {}) {
  const advisoryCap = compact ? 25 : 100;
  const feedbackCap = compact ? 5 : 10;
  const records = inspections(report);
  const errors = Array.isArray(report.errors) ? report.errors : null;
  const requests = Array.isArray(report.requests) ? report.requests : null;
  const diagnostics = {
    errorsAvailable: errors !== null, requestsAvailable: requests !== null,
    pageErrors: errors?.filter(e => e?.kind === 'pageerror').length ?? null,
    consoleErrors: errors?.filter(e => e?.kind === 'console' && e.level === 'error').length ?? null,
    consoleWarnings: errors?.filter(e => e?.kind === 'console' && e.level === 'warning').length ?? null,
    failedRequests: requests?.length ?? null,
    errorSamples: bounded(errors?.slice(0, 10) ?? null), requestSamples: bounded(requests?.slice(0, 10) ?? null),
    truncated: (errors?.length || 0) > 10 || (requests?.length || 0) > 10,
  };
  return { provenance: bounded(report.provenance || null), diagnostics, records: records.map(r => {
    const i = r.inspection, counts = {};
    for (const c of i.controls) { const s = c.binding?.status || 'unmapped'; counts[s] = (counts[s] || 0) + 1; }
    return { viewport: bounded(r.requestedViewport || i.viewport || null), phase: bounded(r.phase || null),
      settlement: bounded(r.settlement || i.settlement || null), controls: i.controls.length, bindings: counts,
      advisories: bounded((i.issues || []).slice(0, advisoryCap)), advisoryTotal: (i.issues || []).length,
      feedback: { available: Array.isArray(i.feedback), observed: i.feedback?.length ?? null,
        coverage: bounded(i.coverage?.feedback || null), samples: bounded(i.feedback?.slice(0, feedbackCap) ?? null),
        truncated: (i.feedback?.length || 0) > feedbackCap || (i.coverage?.feedback?.omitted || 0) > 0 },
      truncated: (i.issues || []).length > advisoryCap || (i.feedback?.length || 0) > feedbackCap || (i.coverage?.feedback?.omitted || 0) > 0 };
  }), limitation: 'Probe completion is not a UI pass. Issues are advisories; unavailable and unmapped bindings are unknown. Catalog setup does not establish player navigation.' };
}

function compactDiagnostics(diagnostics) {
  if (!diagnostics) return undefined;
  const { errorSamples, requestSamples, ...counts } = diagnostics;
  return { ...counts, truncated: counts.truncated || !!(errorSamples?.length || requestSamples?.length) };
}

function compactComparison(comparison) {
  const { index, viewport, changedTotal, totals, feedbackChanged, viewportChanged, environmentChanged,
    focusChanged, rootsChanged, viewsChanged } = comparison;
  const dimensions = Object.fromEntries(['width', 'height', 'textScale']
    .filter(key => Number.isFinite(viewport?.[key])).map(key => [key, viewport[key]]));
  return { index, viewport: Object.keys(dimensions).length ? dimensions : null, changedTotal, totals,
    feedbackChanged, viewportChanged, environmentChanged, focusChanged, rootsChanged, viewsChanged, truncated: true };
}

export function createUITools(ctx) {
  const { ROOT, assertSafeOut, toolResult, refuse, runSpawn, occupancyRefuse, mockMode } = ctx;
  const compactResult = body => {
    if (Buffer.byteLength(JSON.stringify(body)) <= 512 * 1024) return toolResult(body);
    const relative = file => file === undefined ? undefined : path.relative(ROOT, path.resolve(ROOT, file));
    return toolResult({ ok: true, browser: body.browser, truncated: true, report: body.report,
      beforeFile: relative(body.beforeFile), afterFile: relative(body.afterFile),
      diagnostics: compactDiagnostics(body.diagnostics), beforeDiagnostics: compactDiagnostics(body.before?.diagnostics),
      afterDiagnostics: compactDiagnostics(body.after?.diagnostics), comparisons: body.comparisons?.map(compactComparison),
      limitation: 'Inspection details exceed the 512 KiB MCP budget. Read the saved inspection artifacts; this is not a correctness verdict.' });
  };
  const INSPECTION_JSON = 'needs inspection JSON (inspection.json from apex_ui_inspect)';
  const OUT_DIRECTORY = 'out is an output directory inside artifacts/ or scratch/, not a .json file.';
  const read = raw => {
    const file = assertSafeOut(raw, { role: 'input' });
    let st;
    try { st = fs.statSync(file); } catch (e) {
      if (e?.code === 'ENOENT') throw new Error(`Missing inspection file: ${raw}`);
      throw e;
    }
    if (st.isDirectory()) throw new Error(`Inspection path is a directory, not a file: ${raw}`);
    if (!st.isFile() || st.size > 5 * 1024 * 1024) throw new Error('Inspection must be a file of at most 5 MiB');
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { throw new Error(INSPECTION_JSON); }
    try { return JSON.parse(text); } catch { throw new Error(INSPECTION_JSON); }
  };
  const assertOutDirectory = (raw, resolved) => {
    const named = String(raw || '').replace(/[/\\]+$/, '');
    if (named.toLowerCase().endsWith('.json') || path.extname(resolved).toLowerCase() === '.json') throw new Error(OUT_DIRECTORY);
  };
  const bad = e => e.refuse || refuse('bad_args', e.message, 'Use bounded inspection JSON and paths under artifacts/ or scratch/.');
  return { handlers: {
    apex_ui_mission_plan(args) {
      try {
        const mission = MISSIONS.find(m => m.id === args.mission);
        if (!mission) throw new Error('Unknown named mission');
        const out = assertSafeOut(args.out || `artifacts/ui-missions/${mission.id}`);
        const planDir = assertSafeOut(missionRunDirectory(out));
        const scenario = path.join(planDir, 'scenario.json');
        const evidence = path.join(planDir, 'run');
        const plan = missionReplayPlan(mission, evidence, args);
        const argv = [process.execPath, path.join(ROOT, 'tools/ui/explorer.mjs'), 'replay', '--mission', mission.id, '--out', evidence,
          '--max-shots', String(plan.limits.maxShots), '--timeout-seconds', String(plan.limits.timeoutMs / 1000)];
        if (!args.dryRun && !mockMode()) {
          fs.mkdirSync(out, { recursive: true });
          fs.mkdirSync(planDir);
          fs.writeFileSync(scenario, JSON.stringify(mission, null, 2) + '\n', { flag: 'wx' });
        }
        return toolResult({ ok: true, browser: false, planOnly: true, ...(args.dryRun ? { dryRun: true } : {}), ...plan,
          scenario: path.relative(ROOT, scenario), written: !args.dryRun && !mockMode(), argv,
          limitation: 'The named replay command loads the catalog mission directly and takes the existing explorer browser lock. Its session deadline starts after page boot. This plan has no runtime verdict.' });
      } catch (e) { return bad(e); }
    },
    async apex_ui_inspect(args = {}, { signal } = {}) {
      try {
        if (args.roundtrip && !args.viewports) throw new Error('roundtrip requires viewports');
        const out = assertSafeOut(args.out || 'artifacts/ui-inspect');
        assertOutDirectory(args.out, out);
        // explorer owns the shared lock itself; acquiring it in this parent
        // would deadlock the child. dryRun returns the argv plan without occupancy.
        const argv = [process.execPath, path.join(ROOT, 'tools/ui/explorer.mjs'), 'inspect', '--screen', args.screen || 'title', '--out', out, '--summary'];
        for (const k of ['selector', 'styles']) if (args[k] != null) argv.push('--' + k + '=' + args[k]);
        if (args.viewports) argv.push('--viewports', args.viewports.map(v => `${v.width}x${v.height}`).join(','));
        if (args.boot) argv.push('--boot', `${args.boot.width}x${args.boot.height}`);
        if (args.safe) argv.push('--safe', args.safe.join(','));
        for (const k of ['touch', 'roundtrip']) if (args[k]) argv.push('--' + k);
        if (args.dryRun || mockMode()) return toolResult({ ok: true, dryRun: !!args.dryRun, mock: mockMode(), argv, lockOwner: 'tools/ui/explorer.mjs', timeoutMs: 180000 });
        if (!mockMode()) { const occupied = occupancyRefuse(); if (occupied) return occupied; }
        const result = await runSpawn(argv, { timeoutMs: 180000, signal });
        const body = JSON.parse(result.content[0].text);
        if (result.isError || body.ok === false) {
          const blob = `${body.stderr || ''}\n${body.stdout || ''}`;
          const badRoot = /Inspector root must identify exactly one element \(matched (\d+)\): ([^\n]+)/.exec(blob);
          if (badRoot) {
            return refuse('selector_not_unique',
              `selector matched ${badRoot[1]} elements, not one (${badRoot[2].trim()})`,
              'Use a unique id or data-attribute selector that matches exactly one element for the inspection root.');
          }
          return result;
        }
        const file = path.join(out, 'inspection.json');
        return compactResult({ ok: true, browser: true, report: path.relative(ROOT, file), ...summarizeUIInspection(read(file)) });
      } catch (e) { return bad(e); }
    },
    apex_ui_diff(args) {
      try {
        if (args.dryRun) {
          for (const label of ["before", "after"]) {
            try { read(args[label]); }
            catch (e) {
              return toolResult({ ok: false, dryRun: true, browser: false, error: "missing_file", message: e.message || `Missing inspection file (${label}): ${args[label]}` });
            }
          }
          return toolResult({ ok: true, dryRun: true, browser: false });
        }
        const before = read(args.before), after = read(args.after);
        const a = inspections(before), b = inspections(after);
        if (before.provenance?.screen !== after.provenance?.screen) return refuse('incompatible_inspections', 'Catalog screens differ.', 'Compare the same screen.');
        const comparable = a.length === b.length && a.every((r, n) => r.phase === b[n].phase && comparableViewports(r, b[n]));
        if (!comparable) return refuse('incompatible_inspections', 'Missing or mismatched measured viewport, record count, requested viewport sequence, or phase.', 'Compare inspections made with the same viewport sequence and roundtrip setting.');
        const comparisons = a.map((r, n) => ({ index: n,
          viewport: r.requestedViewport || r.inspection.viewport || null,
          ...(() => {
            const d = diffInspections(r.inspection, b[n].inspection);
            const totals = {};
            for (const key of ['added', 'removed', 'layout', 'layoutContexts', 'issues']) {
              if (Array.isArray(d[key])) { totals[key] = d[key].length; if (d[key].length > 100) d.truncated = true; d[key] = d[key].slice(0, 100); }
            }
            const changedTotal = typeof d.changedTotal === "number" ? d.changedTotal : 0;
            const changed = changedTotal > 0 || Object.values(totals).some((n) => n > 0);
            const flags = { viewportChanged: d.viewportChanged, environmentChanged: d.environmentChanged,
              focusChanged: d.focusChanged, rootsChanged: d.rootsChanged, viewsChanged: d.viewsChanged, feedbackChanged: d.feedbackChanged };
            return { ...flags, totals, changedTotal, ...(changed ? bounded(d) : { unchanged: true }) };
          })() }));
        const allUnchanged = comparisons.every((c) => !c.changedTotal);
        return compactResult({ ok: true, browser: false, beforeFile: args.before, afterFile: args.after, comparisons,
          ...(allUnchanged ? {} : { before: summarizeUIInspection(before), after: summarizeUIInspection(after) }),
          limitation: 'Differences are observations, not correctness verdicts. Missing bindings remain unknown; source and state changes can explain differences.' });
      } catch (e) { return bad(e); }
    },
  } };
}
