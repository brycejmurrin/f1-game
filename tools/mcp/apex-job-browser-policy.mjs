// @doc Classifies Apex browser jobs, cancellable runners, and external browser endpoints for shared admission.
const BROWSER_JOB_KINDS = new Set([
  'survey_track', 'shot_survey', 'capture_shot', 'capture_set',
  'hud_shot', 'hud_survey', 'hud_mock', 'profile',
  'ui_gallery', 'ui_matrix', 'flicker_gate',
  'memory_census', 'gpu_memory_census', 'renderer_probe',
]);
const CANCELLABLE_RUNNERS = new Set(['apex_ui_fit', 'apex_ui_shot', 'apex_ui_inspect', 'apex_shot']);
export const EXTERNAL_BROWSER_ENDPOINTS = Object.freeze({
  'playwright-official': 'APEX_PW_CDP',
  'chrome-devtools': 'APEX_CDT_BROWSER_URL',
});

export function apexJobUsesBrowser(kind) {
  return BROWSER_JOB_KINDS.has(kind);
}

export function apexBrowserRunnerCanCancel(name) {
  return CANCELLABLE_RUNNERS.has(name);
}

// A failed capture can leave children after the supervisor and durable lock exit.
export function apexJobNeedsCleanupDetail(job) {
  return job?.state === 'failed' &&
    (job.kind === 'capture_set' || (job.kind === 'capture_shot' && job.exit === 124));
}
