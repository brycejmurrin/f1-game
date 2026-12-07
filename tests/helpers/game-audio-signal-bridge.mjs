/** When signal.js is not in the VM, lazy audio modules still call GameAudioSignal.audio(). */
export function seedGameAudioSignalBridge(sb) {
  const prev = sb.GameAudioSignal;
  if (prev && typeof prev.audio === "function") return;
  sb.GameAudioSignal = {
    ...prev,
    audio() {
      return typeof sb.GameAudio !== "undefined" && sb.GameAudio ? sb.GameAudio : null;
    },
  };
}