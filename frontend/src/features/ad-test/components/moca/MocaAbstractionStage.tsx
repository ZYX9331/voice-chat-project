import { useCallback, useEffect, useRef, useState } from "react";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import MocaFamilyActionButton from "@features/ad-test/components/moca/MocaFamilyActionButton";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import { useAudioRecorder } from "@features/ad-test/hooks/useAudioRecorder";
import type { AdTestAudioReadyOptions, TestStage } from "@features/ad-test/types/adTest";
import { playExclusiveAudioUrl } from "@shared/audio/exclusiveAudio";
import { AsrTranscriptPanel } from "@shared/asr/AsrTranscriptPanel";
import {
  registerTransientAudioTransitionHandler,
  subscribeDebugPauseRecording,
} from "@shared/audio/transientAudio";

type Phase = "preparing" | "playing" | "listening" | "thinking" | "done";
type Scores = {
  pair1: number | null;
  pair2: number | null;
};

type Props = {
  stage: TestStage;
  title: string;
  description: string;
  onAudioReady: (blob: Blob, options?: AdTestAudioReadyOptions) => void;
  onStageComplete?: () => void;
  onRecordingStateChange?: (s: { isRecording: boolean; secondsLeft: number | null }) => void;
  disabled?: boolean;
};

const AUDIO_BASE = "/api/v1/ad-test/banks/moca-8.3-mandarin/assets/tts-audio";
const DEFAULT_LABEL = "练习题：桔子和香蕉";
const TIMEOUT_SECONDS = 30;

export default function MocaAbstractionStage({
  stage,
  title,
  description,
  onAudioReady,
  onStageComplete,
  onRecordingStateChange,
  disabled = false,
}: Props) {
  const recorder = useAudioRecorder({
    autoStopOnSilence: true,
    silenceMs: 1200,
    minRecordingMs: 600,
  });

  const [phase, setPhase] = useState<Phase>("preparing");
  const [promptLabel, setPromptLabel] = useState(DEFAULT_LABEL);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [latestTranscript, setLatestTranscript] = useState("");
  const [scores, setScores] = useState<Scores>({ pair1: null, pair2: null });

  const sseRef = useRef<EventSource | null>(null);
  const recordingTimerRef = useRef<number | null>(null);
  const didStartRef = useRef(false);
  const isSubmittingRef = useRef(false);
  const mountedRef = useRef(false);
  const ignoreNextBlobRef = useRef(false);

  const playPromptAudio = useCallback((url: string) => {
    return new Promise<void>((resolve) => {
      playExclusiveAudioUrl(url, {
        onEnded: () => resolve(),
        onError: () => resolve(),
      });
    });
  }, []);

  const clearRecordingTimer = useCallback(() => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    setSecondsLeft(null);
  }, []);

  const postForm = useCallback(async (path: string, body?: BodyInit | null) => {
    const token = localStorage.getItem("auth_token") ?? "";
    return fetch(`${path}?token=${encodeURIComponent(token)}`, {
      method: "POST",
      body: body ?? undefined,
    });
  }, []);

  const submitTimeout = useCallback(async () => {
    if (recorder.status === "recording") {
      clearRecordingTimer();
      ignoreNextBlobRef.current = true;
      setPhase("thinking");
      onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
      await recorder.stop();
      return;
    }

    isSubmittingRef.current = true;
    setPhase("thinking");
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
    const response = await postForm("/api/v1/ad-test/abstraction/respond", new FormData());
    try {
      const payload = (await response.json()) as { transcript?: string };
      setLatestTranscript(payload.transcript?.trim() || "(timeout: no response)");
    } catch {
      setLatestTranscript("(timeout: no response)");
    }
  }, [clearRecordingTimer, onRecordingStateChange, postForm, recorder]);

  const submitCurrent = useCallback(async () => {
    if (recorder.status === "recording") {
      clearRecordingTimer();
      setPhase("thinking");
      onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
      await recorder.stop();
      return;
    }

    isSubmittingRef.current = true;
    setPhase("thinking");
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
    const response = await postForm("/api/v1/ad-test/abstraction/respond", new FormData());
    try {
      const payload = (await response.json()) as { transcript?: string };
      setLatestTranscript(payload.transcript?.trim() || "(timeout: no response)");
    } catch {
      setLatestTranscript("(timeout: no response)");
    }
  }, [clearRecordingTimer, onRecordingStateChange, postForm, recorder]);

  const submitCurrentAndAdvance = useCallback(async () => {
    await submitCurrent();
    onStageComplete?.();
  }, [onStageComplete, submitCurrent]);

  const startRecordingTimer = useCallback(() => {
    clearRecordingTimer();
    const endAt = Date.now() + TIMEOUT_SECONDS * 1000;
    setSecondsLeft(TIMEOUT_SECONDS);
    recordingTimerRef.current = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      setSecondsLeft(remaining);
      onRecordingStateChange?.({ isRecording: recorder.status === "recording", secondsLeft: remaining });
      if (remaining > 0) return;
      clearRecordingTimer();
      void submitTimeout();
    }, 200);
  }, [clearRecordingTimer, onRecordingStateChange, recorder.status, submitTimeout]);

  const playAudioSequence = useCallback(
    async (files: string[]) => {
      clearRecordingTimer();
      await recorder.stop();
      setPhase("playing");
      onRecordingStateChange?.({ isRecording: false, secondsLeft: null });

      for (const file of files) {
        await playPromptAudio(`${AUDIO_BASE}/${file}`);
      }

      await postForm("/api/v1/ad-test/abstraction/audio-done");
    },
    [clearRecordingTimer, onRecordingStateChange, playPromptAudio, postForm, recorder]
  );

  const connectSse = useCallback(async () => {
    const token = localStorage.getItem("auth_token") ?? "";
    const eventSource = new EventSource(
      `/api/v1/ad-test/abstraction/stream?token=${encodeURIComponent(token)}`
    );
    sseRef.current = eventSource;

    await new Promise<void>((resolve, reject) => {
      let settled = false;

      eventSource.onopen = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      eventSource.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error("abstraction sse failed"));
        }
      };

      eventSource.addEventListener("play_audio", (event) => {
        if (!mountedRef.current) return;
        const data = JSON.parse(event.data) as { files?: string[]; label?: string };
        if (data.label) setPromptLabel(data.label);
        if (Array.isArray(data.files) && data.files.length > 0) {
          void playAudioSequence(data.files);
        }
      });

      eventSource.addEventListener("start_recording", (event) => {
        if (!mountedRef.current) return;
        const data = JSON.parse(event.data) as { label?: string };
        if (data.label) setPromptLabel(data.label);
        isSubmittingRef.current = false;
        setPhase("listening");
        onRecordingStateChange?.({ isRecording: true, secondsLeft: TIMEOUT_SECONDS });
        void recorder.start().then(() => {
          startRecordingTimer();
        });
      });

      eventSource.addEventListener("task_complete", (event) => {
        if (!mountedRef.current) return;
        const data = JSON.parse(event.data) as { scores?: Scores };
        clearRecordingTimer();
        recorder.stop();
        setScores(data.scores ?? { pair1: null, pair2: null });
        setPhase("done");
        onRecordingStateChange?.({ isRecording: false, secondsLeft: 0 });
        onAudioReady(new Blob([], { type: "audio/webm" }), {
          shouldAdvanceStage: true,
          advanceImmediately: true,
          skipAudioUpload: true,
        });
      });
    });
  }, [
    clearRecordingTimer,
    onAudioReady,
    onRecordingStateChange,
    playAudioSequence,
    recorder,
    startRecordingTimer,
  ]);

  const bootstrap = useCallback(async () => {
    if (disabled || didStartRef.current) return;
    didStartRef.current = true;
    setScores({ pair1: null, pair2: null });
    setPromptLabel(DEFAULT_LABEL);
    setPhase("preparing");
    await connectSse();
    await postForm("/api/v1/ad-test/abstraction/init");
  }, [connectSse, disabled, postForm]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!recorder.audioBlob || isSubmittingRef.current) return;
    if (ignoreNextBlobRef.current) {
      ignoreNextBlobRef.current = false;
      recorder.reset();
      void submitTimeout().finally(() => {
        isSubmittingRef.current = false;
      });
      return;
    }
    const audioBlob = recorder.audioBlob;

    isSubmittingRef.current = true;
    clearRecordingTimer();
    setPhase("thinking");
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });

    const formData = new FormData();
    formData.append("audio", audioBlob, `stage${stage}-abstraction.webm`);

    void postForm("/api/v1/ad-test/abstraction/respond", formData)
      .then(async (response) => {
        try {
          const payload = (await response.json()) as { transcript?: string };
          setLatestTranscript(payload.transcript?.trim() || "（未识别到清晰语音）");
        } catch {
          setLatestTranscript("（识别结果不可用）");
        }
      })
      .finally(() => {
        recorder.reset();
      });
  }, [clearRecordingTimer, onRecordingStateChange, postForm, recorder, stage, submitTimeout]);

  useEffect(() => {
    if (!recorder.audioBlob) return;
    setLatestTranscript("正在上传音频并识别...");
  }, [recorder.audioBlob]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    return () => {
      clearRecordingTimer();
      sseRef.current?.close();
      sseRef.current = null;
      recorder.stop();
    };
  }, [clearRecordingTimer, recorder]);

  useEffect(() => {
    return registerTransientAudioTransitionHandler(async () => {
      clearRecordingTimer();
      sseRef.current?.close();
      sseRef.current = null;
      if (recorder.status !== "recording") {
        return;
      }
      await recorder.stop();
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });
  }, [clearRecordingTimer, recorder]);

  useEffect(() => {
    return subscribeDebugPauseRecording(async () => {
      clearRecordingTimer();
      sseRef.current?.close();
      sseRef.current = null;
      isSubmittingRef.current = true;
      if (recorder.status === "recording") {
        await recorder.stop();
      }
      recorder.reset();
      setPhase("done");
      onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
    });
  }, [clearRecordingTimer, onRecordingStateChange, recorder]);

  const transcriptStatus =
    recorder.status === "recording"
      ? "recording"
      : phase === "preparing" || phase === "playing"
        ? "connecting"
        : "idle";

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={description}
      footer={
        phase === "done" ? (
          <p className="text-center text-sm text-slate-400">等待跳转...</p>
        ) : (
          <MocaFamilyActionButton
            label={phase === "listening" ? "我说完了" : "认真倾听指导语后作答"}
            onClick={phase === "listening" ? () => void submitCurrentAndAdvance() : undefined}
            disabled={disabled || phase !== "listening"}
            active={phase === "listening"}
          />
        )
      }
    >
      <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col px-4 py-6">
        <div className="mt-4 rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 text-base leading-7 text-slate-800 shadow-sm">
          我告诉您两个词语。请告诉我，它们属于哪一类。
        </div>

        <div className="mt-6 rounded-[1.75rem] border border-slate-200 bg-white px-6 py-5 text-center shadow-sm">
          <div className="text-sm font-semibold tracking-[0.2em] text-slate-500">
            {phase === "preparing"
              ? "准备中"
              : phase === "playing"
                ? "正在播报"
                : phase === "listening"
                  ? "请作答"
                  : phase === "thinking"
                    ? "识别处理中"
                    : "完成"}
          </div>
          <div className="mt-3 text-lg font-semibold text-slate-700">{promptLabel}</div>
          {phase === "listening" && secondsLeft !== null ? (
            <div className="mt-2 text-sm text-slate-500">剩余 {secondsLeft} 秒</div>
          ) : null}
          <div className="mt-2 text-sm text-slate-500">
            题目 1: {scores.pair1 === null ? "—" : scores.pair1 === 1 ? "✓" : "✗"} | 题目 2:{" "}
            {scores.pair2 === null ? "—" : scores.pair2 === 1 ? "✓" : "✗"}
          </div>
        </div>

        <div className="mt-6">
          <AsrTranscriptPanel
            status={transcriptStatus}
            transcript={latestTranscript}
            error={recorder.errorMessage || null}
            showDebug
            debugTag="abstraction-ui-2026-06-04-01"
            debug={{
              wsUrl: "",
              hasToken: false,
              inputSampleRate: 0,
              sentChunks: 0,
              inputRms: Number(recorder.inputLevel.toFixed(4)),
              serverReceivedChunks: 0,
            }}
            label="实时转写"
          />
        </div>
      </div>
    </MocaStageFrame>
  );
}
