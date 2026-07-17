import { useCallback, useEffect, useRef, useState } from "react";
import {
  playExclusiveAudioUrl,
  stopExclusiveAudioPlayback,
} from "@shared/audio/exclusiveAudio";
import {
  registerMocaNavigationDiscardHandler,
  registerTransientAudioTransitionHandler,
  subscribeDebugPauseRecording,
} from "@shared/audio/transientAudio";
import { useCompatibility } from "@shared/runtime/useCompatibility";

export type MocaPromptFlowItem = {
  audioUrl: string;
  delayMs?: number;
};

type MocaPromptFlowOptions = {
  autoStartRecordingOnEnd?: boolean;
  onSequenceStart?: () => void;
  onSequenceEnd?: () => void;
  onSequenceError?: () => void;
};

type MocaPromptFlowState = "idle" | "waiting_delay" | "playing_sequence";

const RETRY_DELAY_MS = 350;
const MAX_RETRY_COUNT = 2;

export function useMocaPromptFlowController() {
  const [state, setState] = useState<MocaPromptFlowState>("idle");
  const [autoStartCount, setAutoStartCount] = useState(0);
  const timerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);
  const flowTokenRef = useRef(0);
  const currentPlaybackRef = useRef<{
    items: MocaPromptFlowItem[];
    options: MocaPromptFlowOptions;
  } | null>(null);
  const currentItemIndexRef = useRef(0);
  const playItemAtIndexRef = useRef<(playbackToken: number, index: number) => void>(() => {});
  const {
    unlockAudio,
    dismissAudioAutoplayBlocked,
    notifyAudioAutoplayBlocked,
  } = useCompatibility();

  const clearTimers = useCallback(() => {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (retryTimerRef.current != null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const cancelFlow = useCallback(() => {
    flowTokenRef.current += 1;
    clearTimers();
    retryCountRef.current = 0;
    currentPlaybackRef.current = null;
    stopExclusiveAudioPlayback();
    setState("idle");
  }, [clearTimers]);

  const playItemAtIndex = useCallback(
    (playbackToken: number, index: number) => {
      const playback = currentPlaybackRef.current;
      if (!playback || flowTokenRef.current !== playbackToken) return;

      const item = playback.items[index];
      if (!item?.audioUrl.trim()) {
        setState("idle");
        playback.options.onSequenceError?.();
        return;
      }

      currentItemIndexRef.current = index;
      playExclusiveAudioUrl(item.audioUrl, {
        unlockAudio,
        stopOnDispose: false,
        onStarted: () => {
          if (flowTokenRef.current !== playbackToken) return;
          dismissAudioAutoplayBlocked();
          retryCountRef.current = 0;
          clearTimers();
          setState("playing_sequence");
          if (index === 0) {
            playback.options.onSequenceStart?.();
          }
        },
        onEnded: () => {
          if (flowTokenRef.current !== playbackToken) return;
          const nextIndex = index + 1;
          if (nextIndex >= playback.items.length) {
            setState("idle");
            playback.options.onSequenceEnd?.();
            if (playback.options.autoStartRecordingOnEnd) {
              setAutoStartCount((count) => count + 1);
            }
            return;
          }
          const nextItem = playback.items[nextIndex];
          const nextDelayMs = Math.max(0, nextItem.delayMs ?? 0);
          setState(nextDelayMs > 0 ? "waiting_delay" : "playing_sequence");
          timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            playItemAtIndexRef.current(playbackToken, nextIndex);
          }, nextDelayMs);
        },
        onError: () => {
          if (flowTokenRef.current !== playbackToken) return;
          notifyAudioAutoplayBlocked();
          if (retryCountRef.current < MAX_RETRY_COUNT) {
            retryCountRef.current += 1;
            retryTimerRef.current = window.setTimeout(() => {
              retryTimerRef.current = null;
              playItemAtIndexRef.current(playbackToken, index);
            }, RETRY_DELAY_MS);
            return;
          }
          setState("idle");
          playback.options.onSequenceError?.();
        },
      });
    },
    [
      clearTimers,
      dismissAudioAutoplayBlocked,
      notifyAudioAutoplayBlocked,
      unlockAudio,
    ]
  );

  useEffect(() => {
    playItemAtIndexRef.current = playItemAtIndex;
  }, [playItemAtIndex]);

  const startFlow = useCallback(
    (items: MocaPromptFlowItem[], options: MocaPromptFlowOptions = {}) => {
      const normalizedItems = items.filter((item) => item.audioUrl.trim());
      cancelFlow();

      if (normalizedItems.length === 0) {
        options.onSequenceEnd?.();
        if (options.autoStartRecordingOnEnd) {
          setAutoStartCount((count) => count + 1);
        }
        return;
      }

      const playbackToken = flowTokenRef.current;
      currentPlaybackRef.current = {
        items: normalizedItems,
        options,
      };
      currentItemIndexRef.current = 0;
      retryCountRef.current = 0;

      const firstDelayMs = Math.max(0, normalizedItems[0].delayMs ?? 0);
      setState(firstDelayMs > 0 ? "waiting_delay" : "playing_sequence");
      if (firstDelayMs > 0) {
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          playItemAtIndex(playbackToken, 0);
        }, firstDelayMs);
        return;
      }
      playItemAtIndex(playbackToken, 0);
    },
    [cancelFlow, playItemAtIndex]
  );

  useEffect(() => {
    return () => {
      clearTimers();
      stopExclusiveAudioPlayback();
    };
  }, [clearTimers]);

  useEffect(() => {
    return registerTransientAudioTransitionHandler(() => {
      cancelFlow();
    });
  }, [cancelFlow]);

  useEffect(() => {
    return subscribeDebugPauseRecording(() => {
      cancelFlow();
    });
  }, [cancelFlow]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    return registerMocaNavigationDiscardHandler(() => {
      cancelFlow();
    });
  }, [cancelFlow]);

  return {
    autoStartCount,
    isPromptBusy: state !== "idle",
    state,
    startFlow,
    cancelFlow,
  };
}
