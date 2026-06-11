import { stopExclusiveAudioPlayback } from "@shared/audio/exclusiveAudio";

const STOP_TRANSIENT_AUDIO_EVENT = "codex:stop-transient-audio";
const transitionHandlers = new Set<() => Promise<void> | void>();
const debugPauseHandlers = new Set<() => Promise<void> | void>();

export function stopTransientAudioPlayback() {
  stopExclusiveAudioPlayback();
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(STOP_TRANSIENT_AUDIO_EVENT));
}

export function registerTransientAudioTransitionHandler(
  handler: () => Promise<void> | void
) {
  transitionHandlers.add(handler);
  return () => {
    transitionHandlers.delete(handler);
  };
}

export async function settleTransientAudioBeforeTransition() {
  stopTransientAudioPlayback();
  const handlers = [...transitionHandlers];
  if (handlers.length === 0) {
    return;
  }
  await Promise.allSettled(
    handlers.map((handler) => Promise.resolve().then(() => handler()))
  );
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

export async function requestDebugPauseRecording() {
  stopTransientAudioPlayback();
  const handlers = [...debugPauseHandlers];
  if (handlers.length === 0) {
    return;
  }
  await Promise.allSettled(
    handlers.map((handler) => Promise.resolve().then(() => handler()))
  );
}

export function subscribeDebugPauseRecording(handler: () => Promise<void> | void) {
  debugPauseHandlers.add(handler);
  return () => {
    debugPauseHandlers.delete(handler);
  };
}
