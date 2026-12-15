// @doc Report job phases, cleanup and observed renderer evidence from a bounded status snapshot.
const CAPTURE_MARKER = /^\[capture-(phase|failure)\] ([a-z-]+)$/gm;

function captureRequest(argv) {
  const [, script, timeout, track, fraction, placement, , ...flags] = argv;
  if (!script?.endsWith("/shot/capture-job.mjs")) return undefined;
  const value = (flag) => {
    const index = flags.indexOf(flag);
    return index < 0 ? undefined : flags[index + 1];
  };
  return { track, fraction: Number(fraction), placement, timeoutS: Number(timeout),
    backend: value("--backend"), gpu: value("--gpu"), width: Number(value("--width")), height: Number(value("--height")) };
}

export function describeJobDiagnosis(view, stderr) {
  const { out, state, exit, cleanupPending } = view;
  const markers = [...stderr.matchAll(CAPTURE_MARKER)];
  const failurePhase = markers.findLast((marker) => marker[1] === "failure")?.[2];
  const activePhase = markers.findLast((marker) => marker[1] === "phase")?.[2];
  const failed = state === "failed";
  const capture = view.kind === "capture_shot";
  const requested = capture ? captureRequest(view.argv || []) : undefined;
  const verifiedCapture = capture && state === "done" && out?.ok === true;
  // The lease can settle after the producer exits, including cancellations without stdout.
  const cleared = !cleanupPending && view.cleanupVerified === true;
  // A producer's zero cannot confirm that a pending teardown has finished.
  const reported = cleanupPending && out?.remainingProcesses === 0 ? null : out?.remainingProcesses ?? null;
  return {
    phase: out?.phase ?? (failed ? failurePhase : null) ?? activePhase ?? null,
    failure: failed ? { code: out?.error ?? null, exit } : null,
    cleanup: { pending: !!cleanupPending, complete: cleanupPending ? false : cleared ? true : out?.cleanupComplete ?? null,
      remainingProcesses: cleared ? 0 : reported },
    ...(requested && { requested }),
    ...(verifiedCapture && { observed: { track: out.track, fraction: out.fraction, camera: out.camera,
      backend: out.backend, renderer: out.gpu, width: out.width, height: out.height } }),
  };
}
