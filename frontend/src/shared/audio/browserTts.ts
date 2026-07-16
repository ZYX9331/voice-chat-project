import { stopExclusiveAudioPlayback } from "./exclusiveAudio";

type BrowserTtsCallbacks = {
  onStarted?: () => void;
  onEnded?: () => void;
  onError?: () => void;
};

let activeUtterance: SpeechSynthesisUtterance | null = null;

function getSpeechSynthesis() {
  if (typeof window === "undefined") return null;
  return window.speechSynthesis ?? null;
}

function resolveChineseVoice(synthesis: SpeechSynthesis) {
  const voices = synthesis.getVoices();
  return (
    voices.find((voice) => voice.lang === "zh-CN") ||
    voices.find((voice) => voice.lang.toLowerCase().startsWith("zh")) ||
    null
  );
}

export function stopBrowserTtsPlayback() {
  const synthesis = getSpeechSynthesis();
  if (!synthesis) return;
  activeUtterance = null;
  synthesis.cancel();
}

export function speakWithBrowserTts(
  text: string,
  callbacks: BrowserTtsCallbacks = {}
) {
  const spoken = text.trim();
  const synthesis = getSpeechSynthesis();
  if (!spoken || !synthesis || typeof SpeechSynthesisUtterance === "undefined") {
    return false;
  }

  stopExclusiveAudioPlayback();
  synthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(spoken);
  utterance.lang = "zh-CN";
  utterance.rate = 0.92;
  utterance.pitch = 1;
  utterance.voice = resolveChineseVoice(synthesis);
  activeUtterance = utterance;

  utterance.onstart = () => {
    callbacks.onStarted?.();
  };
  utterance.onend = () => {
    if (activeUtterance === utterance) activeUtterance = null;
    callbacks.onEnded?.();
  };
  utterance.onerror = () => {
    if (activeUtterance === utterance) activeUtterance = null;
    callbacks.onError?.();
  };

  try {
    synthesis.speak(utterance);
    return true;
  } catch {
    if (activeUtterance === utterance) activeUtterance = null;
    callbacks.onError?.();
    return false;
  }
}
