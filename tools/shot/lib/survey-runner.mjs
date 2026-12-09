// survey-runner.mjs — one survey loop for the CLI and the synchronous MCP adapter.
// @doc Shared shot-survey runner: identical plans, failure state and gallery rows for CLI and MCP.
// @skill survey-track
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { buildSurveyGallery, writeSurveyPanel } from "../shot-gallery.cjs";
import {
  buildSurveyPlans,
  estimateSurveyMs,
  filterResumeShots,
  normalizeSurveyTracks,
  scoreShotFindings,
  writeCompareIndex,
  writeSurveyFindings,
  writeSurveyProgress,
} from "../../lib/track-shot-survey.mjs";
import { captureIdentity } from "../../lib/survey-scenarios.mjs";

export function prepareSurveyPlans(args, tracks) {
  return buildSurveyPlans(args, tracks, { disambiguateNames: true });
}

export function surveyBackend(value = "three") {
  if (value !== "three" && value !== "webgl2") throw new Error("survey backend must be three or webgl2");
  return value;
}

/** The request both transports turn flags / tool args into, before a browser starts. */
export function normalizeSurveyRequest(input = {}) {
  const tracks = normalizeSurveyTracks({
    track: input.track,
    tracks: input.tracks == null ? undefined : (Array.isArray(input.tracks) ? input.tracks : String(input.tracks).split(",").map((s) => s.trim()).filter(Boolean)),
  });
  const planArgs = { ...input, track: tracks[0], tracks };
  delete planArgs.out;
  delete planArgs.resume;
  delete planArgs.panel;
  delete planArgs.index;
  delete planArgs.dryRun;
  delete planArgs.async;
  delete planArgs.keepSession;
  delete planArgs.closeSession;
  delete planArgs.image;
  delete planArgs.gl;
  delete planArgs.backend;
  const plans = prepareSurveyPlans(planArgs, tracks);
  const profile = input.profile || (input.location || input.locations ? "preview" : "comparison");
  return {
    tracks,
    planArgs,
    plans,
    profile,
    backend: surveyBackend(input.backend),
    seed: input.seed == null ? 2391 : Number(input.seed),
    resume: !!input.resume,
    wantPanel: input.panel !== false && input.noPanel !== true,
    wantIndex: input.index !== false && input.noIndex !== true,
    coldSessions: !!input.coldSessions,
    estimateMs: [...plans.values()].reduce((sum, plan) => sum + estimateSurveyMs(plan.shots.length, 1), 0),
  };
}

function canonicalShot(shot) {
  const { png, kb, spread, timings, flags, resumed, file, ...rest } = shot;
  return { ...rest, flags: flags || [], png: png ? path.basename(png) : null };
}

/** Comparable manifest: progress state, findings rows, gallery image srcs. Absolute dirs are basenames. */
export function canonicalSurveyOutput(outDir) {
  const progress = JSON.parse(fs.readFileSync(path.join(outDir, "progress.json"), "utf8"));
  const findingsPath = path.join(outDir, "findings.json");
  const findings = fs.existsSync(findingsPath) ? JSON.parse(fs.readFileSync(findingsPath, "utf8")) : null;
  const htmlPath = path.join(outDir, "index.html");
  const html = fs.existsSync(htmlPath) ? fs.readFileSync(htmlPath, "utf8") : "";
  return {
    state: progress.state,
    failed: findings ? findings.failed : null,
    ok: findings ? findings.ok : null,
    shots: findings ? findings.shots.map(canonicalShot) : [],
    srcs: [...html.matchAll(/src="([^"]+)"/g)].map((m) => m[1]),
  };
}

const imageDigest = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function inspectResumeImage(file, format, receipt) {
  const { default: sharp } = await import("sharp");
  try {
    const bytes = await fs.promises.readFile(file);
    const image = sharp(bytes, { failOn: "warning" });
    if ((await image.metadata()).format !== format) return { problem: `not a ${format.toUpperCase()}` };
    await image.stats();
    if (receipt?.imageSha256 === undefined) return { measurements: {}, qualityKnown: false };
    if (imageDigest(bytes) !== receipt.imageSha256) return { problem: "image digest differs from its capture receipt" };
    const { spread, kb, timings } = receipt;
    const measurements = {
      ...(Number.isFinite(spread) && { spread }),
      ...(Number.isFinite(kb) && { kb }),
      ...(timings && { timings }),
    };
    return { measurements, qualityKnown: Number.isFinite(spread) && (format !== "png" || Number.isFinite(kb)) };
  } catch (error) {
    return { problem: error.message };
  }
}

/**
 * Capture, resume, sheet, gallery and findings. `host.sessionFor` is the only
 * transport difference between the CLI child and the MCP session.
 */
export async function runSurvey(spec, host) {
  const {
    tracks, plans, outRoot, resume, wantPanel, wantIndex, profile, backend = "three", seed, source, gpu,
    coldSessions = false,
  } = spec;
  const trackResults = [];
  let hardFail = false;
  let documentLost = false;
  let cleanupError;
  const log = host.log || (() => {});
  function recordCleanupFailure(error) {
    if (cleanupError) return;
    cleanupError = String(error.message || error);
    hardFail = true;
    log(`[shot-survey] browser cleanup failed: ${cleanupError}\n`);
  }
  async function closeHost() {
    if (cleanupError || !host.close) return;
    try { await host.close({ documentLost }); }
    catch (error) { recordCleanupFailure(error); }
  }
  try {
    for (let ti = 0; ti < tracks.length; ti++) {
      const track = tracks[ti];
      const plan = plans.get(track);
      if (!plan || !plan.shots.length) continue;
      const outDir = tracks.length === 1 ? outRoot : path.join(outRoot, track);
      fs.mkdirSync(outDir, { recursive: true });
      const identityContext = {
        extension: profile === "preview" ? "jpg" : "png",
        identities: Object.fromEntries(plan.shots.map((s) => [s.name, captureIdentity({
          source, track, shot: s, profile, seed, gpu, ...(backend === "three" ? {} : { backend }),
        })])),
      };
      const { pending, resumed, invalid } = filterResumeShots(outDir, plan.shots, resume, identityContext);
      const planOrder = new Map(plan.shots.map((shot, index) => [shot.name, index]));
      const comparePlanOrder = (a, b) => planOrder.get(a.name) - planOrder.get(b.name);
      const captured = [];
      for (const { captureReceipt, ...shot } of resumed) {
        const { problem, measurements, qualityKnown } = await inspectResumeImage(shot.png, profile === "preview" ? "jpeg" : "png", captureReceipt);
        if (problem) {
          invalid.push({ name: shot.name, reason: problem });
          pending.push(plan.shots[planOrder.get(shot.name)]);
        } else {
          const row = { ...shot, track, ...measurements };
          row.flags = scoreShotFindings(row);
          if (!qualityKnown) row.flags.push("quality_unverified");
          captured.push(row);
        }
      }
      pending.sort(comparePlanOrder);
      for (const bad of invalid) log(`shot-survey: cannot reuse ${track}/${bad.name}.${identityContext.extension} (${bad.reason}); recapturing\n`);
      const invalidNames = new Set(invalid.map((b) => b.name));
      for (const s of pending) {
        if (!documentLost && !cleanupError && !invalidNames.has(s.name) && fs.existsSync(path.join(outDir, `${s.name}.${identityContext.extension}`))) {
          throw new Error("Existing capture does not match this plan/revision; choose a new output directory: " + s.name);
        }
      }
      writeSurveyProgress(outRoot, {
        state: "running", track, tracks, trackIndex: ti, pending: pending.length, resumed: captured.length, invalid,
        shotsPerTrack: plan.shots.length, estimateMs: spec.estimateMs,
      });
      const failed = [];
      const unattempted = [];
      let panelPng = null;
      try {
        let session;
        let trackError;
        if (pending.length && !documentLost && !cleanupError) {
          try { session = await host.sessionFor(track, outDir); }
          catch (error) {
            if (error.cleanupError) recordCleanupFailure(error.cleanupError);
            if (error.code === "game_document_lost") documentLost = true;
            else if (!cleanupError) throw error;
            trackError = error.message;
          }
        }
        if (session) {
          fs.writeFileSync(path.join(outDir, "session.json"), JSON.stringify({
            source, profile, backend, seed, ...(session.record || session.boot || {}),
          }, null, 2));
          for (let si = 0; si < pending.length; si++) {
            const s = pending[si];
            writeSurveyProgress(outRoot, {
              state: "shooting", track, tracks, trackIndex: ti, shotIndex: si,
              shot: s.name, pendingLeft: pending.length - si, captured: captured.length,
            });
            let reply;
            try {
              reply = await session.send({
                ...s, shot: s.name, frac: s.frac, cam: s.cam, az: s.az, el: s.el, dist: s.dist,
                h: s.h, side: s.side, tod: s.tod, weather: s.weather, hud: s.hud,
              });
            } catch (e) {
              reply = { ok: false, error: String(e.message || e), code: e.code };
            }
            if (reply.ok) {
              if (host.onShot) host.onShot();
              const row = { ...s, track: reply.track || track, png: reply.png, spread: reply.spread, kb: reply.kb, timings: reply.timings };
              if (reply.png) {
                fs.writeFileSync(reply.png + ".capture.json", JSON.stringify({
                  identity: identityContext.identities[s.name], source, profile, backend, seed,
                  imageSha256: imageDigest(await fs.promises.readFile(reply.png)),
                  spread: reply.spread, kb: reply.kb,
                  job: { ...s, track }, timings: reply.timings, frame: reply.frame,
                  state: { plugin: { renderer: session.boot && session.boot.diagnostics } },
                }, null, 2));
              }
              row.flags = scoreShotFindings(row);
              captured.push(row);
            } else {
              failed.push({ ...s, track, error: reply.error || "shot failed", code: reply.code });
              if (reply.code === "game_document_lost") {
                documentLost = true;
                unattempted.push(...pending.slice(si + 1));
                break;
              }
            }
          }
        } else if (documentLost || cleanupError) unattempted.push(...pending);
        captured.sort(comparePlanOrder);
        if (wantPanel && captured.length) {
          try {
            const panel = await writeSurveyPanel(captured, path.join(outDir, `${plan.sheetName}.png`), plan.cols);
            panelPng = panel.png;
          } catch (error) {
            log(`[shot-survey] panel failed: ${error.message}\n`);
          }
        }
        let indexHtml = null;
        if (wantIndex && captured.length) {
          indexHtml = buildSurveyGallery(outDir, {
            track: captured[0]?.track || track, label: plan.label, preset: plan.preset, shots: captured,
          }).file;
        }
        const findings = writeSurveyFindings(outDir, {
          ok: !trackError && !unattempted.length && failed.length === 0 && captured.length > 0,
          failed: failed.length, failures: failed, error: trackError, unattempted: unattempted.length ? unattempted : undefined,
          track: captured[0]?.track || track, label: plan.label, preset: plan.preset, shots: captured, panelPng, indexHtml,
        });
        trackResults.push({
          track: captured[0]?.track || track, out: outDir, captured: captured.length, failed: failed.length,
          panel: panelPng, indexHtml, shots: captured, findings: findings.file, findingsSummary: findings.findings,
          failures: failed.length ? failed : undefined,
          unattempted: unattempted.length ? unattempted : undefined,
          error: trackError,
          relIndex: indexHtml ? path.relative(outRoot, indexHtml) : `${track}/index.html`,
        });
        if (!captured.length || failed.length || unattempted.length || trackError) hardFail = true;
      } catch (e) {
        hardFail = true;
        trackResults.push({ track, out: outDir, error: String(e.message || e) });
        log(`[shot-survey] ${track}: ${e.message || e}\n`);
        await closeHost();
      } finally {
        if (coldSessions && !documentLost) await closeHost();
      }
    }
  } finally {
    await closeHost();
  }

  let compareIndex = null;
  if (tracks.length > 1 && wantIndex) {
    compareIndex = writeCompareIndex(outRoot, {
      label: plans.get(tracks[0])?.label, preset: plans.get(tracks[0])?.preset,
      tracks: trackResults.map((t) => ({
        track: t.track, captured: t.captured, shots: t.shots, failed: t.failed, failures: t.failures,
        error: t.error, unattempted: t.unattempted,
        panel: t.panel ? path.relative(outRoot, t.panel) : null,
        relIndex: t.indexHtml ? t.relIndex || `${t.track}/index.html` : null,
      })),
    });
  }
  return { trackResults, hardFail, compareIndex, ...(cleanupError && { cleanupError }) };
}
