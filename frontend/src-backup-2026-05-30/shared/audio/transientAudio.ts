import { stopExclusiveAudioPlayback } from "@shared/audio/exclusiveAudio";

const STOP_TRANSIENT_AUDIO_EVENT = "codex:stop-transient-audio";

export function stopTransientAudioPlayback() {
  stopExclusiveAudioPlayback();
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(STOP_TRANSIENT_AUDIO_EVENT));
}

export function subscribeTransientAudioStop(handler: () => void) {
  if (typeof window === "undefined") {
    return () => {};
  }
  window.addEventListener(STOP_TRANSIENT_AUDIO_EVENT, handler);
  return () => {
    window.removeEventListener(STOP_TRANSIENT_AUDIO_EVENT, handler);
  };
}
