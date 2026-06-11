import { useCallback, useEffect, useRef, useState } from "react";
import { getAssessmentBankAssetUrl } from "@features/ad-test/api/adTestApi";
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

type RecallPhase = "free_recall" | "cued_recall" | "done";
type UiPhase = "booting" | "playing" | "listening" | "thinking" | "done";
type RecallStep = "category" | "multiple_choice" | "free_recall";
type RecallSummary = {
  free_recalled: string[];
  category_cued: string[];
  mc_cued: string[];
  not_recalled: string[];
  free_score: number | null;
  mis_total: number | null;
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

const FREE_SILENCE_TIMEOUT_MS = 8000;
const INPUT_ACTIVITY_THRESHOLD = 0.045;

export default function MocaRecallStage({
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

  const [uiPhase, setUiPhase] = useState<UiPhase>("booting");
  const [recallPhase, setRecallPhase] = useState<RecallPhase>("free_recall");
  const [currentStep, setCurrentStep] = useState<RecallStep>("free_recall");
  const [promptLabel, setPromptLabel] = useState("自由回忆");
  const [showStopButton, setShowStopButton] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [latestTranscript, setLatestTranscript] = useState("");
  const [summary, setSummary] = useState<RecallSummary>({
    free_recalled: [],
    category_cued: [],
    mc_cued: [],
    not_recalled: [],
    free_score: null,
    mis_total: null,
  });

  const sseRef = useRef<EventSource | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const freeSilenceTimerRef = useRef<number | null>(null);
  const freeLastActivityAtRef = useRef<number>(Date.now());
  const isSubmittingRef = useRef(false);
  const didInitRef = useRef(false);
  const recorderStatusRef = useRef(recorder.status);
  const pendingStopAfterSubmitRef = useRef(false);
  const mountedRef = useRef(false);

  const playPromptAudio = useCallback((url: string) => {
    return new Promise<void>((resolve) => {
      playExclusiveAudioUrl(url, {
        onEnded: () => resolve(),
        onError: () => resolve(),
      });
    });
  }, []);

  const clearTimers = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (freeSilenceTimerRef.current !== null) {
      window.clearInterval(freeSilenceTimerRef.current);
      freeSilenceTimerRef.current = null;
    }
    setSecondsLeft(null);
  }, []);

  const post = useCallback(
    async (path: string, body?: BodyInit | null, contentType?: string) => {
      const token = localStorage.getItem("auth_token") ?? "";
      const headers: Record<string, string> = {};
      if (contentType) headers["Content-Type"] = contentType;
      return fetch(`${path}?token=${encodeURIComponent(token)}`, {
        method: "POST",
        headers,
        body: body ?? undefined,
      });
    },
    []
  );

  const startRecorder = useCallback(async () => {
    if (disabled) return;
    if (recorder.status === "stopped" || recorder.status === "error") {
      recorder.reset();
    }
    await recorder.start();
  }, [disabled, recorder]);

  const stopWithTimeout = useCallback(async () => {
    if (recorderStatusRef.current !== "recording") {
      await post("/api/v1/ad-test/recall/stop");
      return;
    }
    pendingStopAfterSubmitRef.current = true;
    await recorder.stop();
    window.setTimeout(() => {
      if (!pendingStopAfterSubmitRef.current) return;
      if (recorderStatusRef.current === "recording") return;
      pendingStopAfterSubmitRef.current = false;
      recorder.reset();
      void post("/api/v1/ad-test/recall/stop");
    }, 0);
  }, [post, recorder]);

  const startCountdown = useCallback(
    (timeoutSeconds: number | null) => {
      if (!timeoutSeconds || recallPhase === "done") {
        setSecondsLeft(null);
        return;
      }
      const endAt = Date.now() + timeoutSeconds * 1000;
      setSecondsLeft(timeoutSeconds);
      countdownTimerRef.current = window.setInterval(() => {
        const remaining = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
        setSecondsLeft(remaining);
        onRecordingStateChange?.({
          isRecording: recorderStatusRef.current === "recording",
          secondsLeft: remaining,
        });
        if (remaining > 0) return;
        clearTimers();
        void stopWithTimeout();
      }, 200);
    },
    [clearTimers, onRecordingStateChange, recallPhase, stopWithTimeout]
  );

  const startFreeSilenceWatcher = useCallback(() => {
    freeLastActivityAtRef.current = Date.now();
    freeSilenceTimerRef.current = window.setInterval(() => {
      const inactiveFor = Date.now() - freeLastActivityAtRef.current;
      if (inactiveFor < FREE_SILENCE_TIMEOUT_MS) return;
      clearTimers();
      void stopWithTimeout();
    }, 200);
  }, [clearTimers, stopWithTimeout]);

  const stopWithTimeoutAndAdvance = useCallback(async () => {
    await stopWithTimeout();
    onStageComplete?.();
  }, [onStageComplete, stopWithTimeout]);

  const playAudioSequence = useCallback(
    async (files: string[]) => {
      clearTimers();
      await recorder.stop();
      setUiPhase("playing");
      onRecordingStateChange?.({ isRecording: false, secondsLeft: null });

      for (const file of files) {
        await playPromptAudio(
          getAssessmentBankAssetUrl("moca-8.3-mandarin", `tts-audio/${file}`)
        );
      }

      await post("/api/v1/ad-test/recall/audio-done");
    },
    [clearTimers, onRecordingStateChange, playPromptAudio, post, recorder]
  );

  const handleStartRecordingEvent = useCallback(
    async (event: { phase?: RecallPhase; step?: RecallStep; timeout_seconds?: number }) => {
      setRecallPhase(event.phase || "free_recall");
      setCurrentStep(event.step || "free_recall");
      setUiPhase("listening");
      clearTimers();
      await startRecorder();
      recorderStatusRef.current = "recording";
      onRecordingStateChange?.({
        isRecording: true,
        secondsLeft: event.phase === "cued_recall" ? event.timeout_seconds ?? null : null,
      });
      if (event.phase === "free_recall") {
        startFreeSilenceWatcher();
      } else {
        startCountdown(event.timeout_seconds ?? 15);
      }
    },
    [clearTimers, onRecordingStateChange, startCountdown, startFreeSilenceWatcher, startRecorder]
  );

  const connectSse = useCallback(async () => {
    const token = localStorage.getItem("auth_token") ?? "";
    const eventSource = new EventSource(
      `/api/v1/ad-test/recall/stream?token=${encodeURIComponent(token)}`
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
          reject(new Error("recall sse failed"));
        }
      };

      eventSource.addEventListener("play_audio", (raw) => {
        if (!mountedRef.current) return;
        const event = JSON.parse(raw.data) as {
          files?: string[];
          label?: string;
          phase?: RecallPhase;
          step?: RecallStep;
        };
        if (event.label) setPromptLabel(event.label);
        if (event.phase) setRecallPhase(event.phase);
        if (event.step) setCurrentStep(event.step);
        if (Array.isArray(event.files) && event.files.length > 0) {
          void playAudioSequence(event.files);
        }
      });

      eventSource.addEventListener("show_stop_button", () => {
        if (!mountedRef.current) return;
        setShowStopButton(true);
      });

      eventSource.addEventListener("hide_stop_button", () => {
        if (!mountedRef.current) return;
        setShowStopButton(false);
      });

      eventSource.addEventListener("start_recording", (raw) => {
        if (!mountedRef.current) return;
        const event = JSON.parse(raw.data) as {
          label?: string;
          phase?: RecallPhase;
          step?: RecallStep;
          timeout_seconds?: number;
        };
        if (event.label) setPromptLabel(event.label);
        isSubmittingRef.current = false;
        pendingStopAfterSubmitRef.current = false;
        void handleStartRecordingEvent(event);
      });

      eventSource.addEventListener("update_recalled", (raw) => {
        if (!mountedRef.current) return;
        const event = JSON.parse(raw.data) as Partial<RecallSummary>;
        setSummary((current) => ({
          ...current,
          free_recalled: event.free_recalled ?? current.free_recalled,
          category_cued: event.category_cued ?? current.category_cued,
          mc_cued: event.mc_cued ?? current.mc_cued,
          not_recalled: event.not_recalled ?? current.not_recalled,
        }));
      });

      eventSource.addEventListener("task_complete", (raw) => {
        if (!mountedRef.current) return;
        const event = JSON.parse(raw.data) as RecallSummary;
        clearTimers();
        recorder.stop();
        setUiPhase("done");
        setRecallPhase("done");
        setShowStopButton(false);
        setSummary(event);
        onRecordingStateChange?.({ isRecording: false, secondsLeft: 0 });
        onAudioReady(new Blob([], { type: "audio/webm" }), {
          shouldAdvanceStage: true,
          advanceImmediately: true,
          skipAudioUpload: true,
        });
      });
    });
  }, [
    clearTimers,
    handleStartRecordingEvent,
    onAudioReady,
    onRecordingStateChange,
    playAudioSequence,
    recorder,
  ]);

  const bootstrap = useCallback(async () => {
    if (disabled || didInitRef.current) return;
    didInitRef.current = true;
    await connectSse();
    await post("/api/v1/ad-test/recall/init");
  }, [connectSse, disabled, post]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    recorderStatusRef.current = recorder.status;
  }, [recorder.status]);

  useEffect(() => {
    if (uiPhase !== "listening" || recallPhase !== "free_recall") return;
    if (recorder.inputLevel >= INPUT_ACTIVITY_THRESHOLD) {
      freeLastActivityAtRef.current = Date.now();
    }
  }, [recallPhase, recorder.inputLevel, uiPhase]);

  useEffect(() => {
    if (!recorder.audioBlob) return;
    if (isSubmittingRef.current) return;
    const audioBlob = recorder.audioBlob;

    isSubmittingRef.current = true;
    clearTimers();
    setUiPhase("thinking");
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });

    const formData = new FormData();
    formData.append("audio", audioBlob, `stage${stage}-recall.webm`);

    void post("/api/v1/ad-test/recall/segment", formData)
      .then(async (response) => {
        try {
          const payload = (await response.json()) as { transcript?: string };
          setLatestTranscript(payload.transcript?.trim() || "(no clear speech detected)");
        } catch {
          setLatestTranscript("(transcript unavailable)");
        }
        if (pendingStopAfterSubmitRef.current) {
          pendingStopAfterSubmitRef.current = false;
          await post("/api/v1/ad-test/recall/stop");
        }
      })
      .finally(() => {
        recorder.reset();
      });
  }, [clearTimers, onRecordingStateChange, post, recorder, stage]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    return () => {
      clearTimers();
      sseRef.current?.close();
      sseRef.current = null;
      recorder.stop();
    };
  }, [clearTimers, recorder]);

  useEffect(() => {
    return registerTransientAudioTransitionHandler(async () => {
      clearTimers();
      sseRef.current?.close();
      sseRef.current = null;
      if (recorderStatusRef.current !== "recording") {
        return;
      }
      pendingStopAfterSubmitRef.current = true;
      await recorder.stop();
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });
  }, [clearTimers, recorder]);

  useEffect(() => {
    return subscribeDebugPauseRecording(async () => {
      clearTimers();
      sseRef.current?.close();
      sseRef.current = null;
      isSubmittingRef.current = true;
      pendingStopAfterSubmitRef.current = false;
      if (recorderStatusRef.current === "recording") {
        await recorder.stop();
      }
      recorder.reset();
      setUiPhase("done");
      setShowStopButton(false);
      onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
    });
  }, [clearTimers, onRecordingStateChange, recorder]);

  useEffect(() => {
    if (!recorder.audioBlob) return;
    setLatestTranscript("正在上传音频并识别...");
  }, [recorder.audioBlob]);

  const actionLabel =
    uiPhase === "listening" && showStopButton
      ? "我说完了"
      : recallPhase === "cued_recall" && currentStep === "multiple_choice"
        ? "认真倾听指导语后作答"
        : "认真倾听指导语后作答";
  const transcriptStatus =
    recorder.status === "recording"
      ? "recording"
      : uiPhase === "booting" || uiPhase === "playing"
        ? "connecting"
        : "idle";
  const badgeText =
    uiPhase === "booting"
      ? "准备中"
      : uiPhase === "playing"
        ? "正在播报"
        : uiPhase === "thinking"
          ? "识别处理中"
          : uiPhase === "done"
            ? "完成"
            : recallPhase === "free_recall"
              ? "自由回忆"
              : currentStep === "category"
                ? "类别提示"
                : "多选提示";

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={description}
      footer={
        uiPhase === "done" ? (
          <p className="text-center text-sm text-slate-400">等待跳转...</p>
        ) : (
          <MocaFamilyActionButton
            label={actionLabel}
            onClick={uiPhase === "listening" && showStopButton ? () => void stopWithTimeoutAndAdvance() : undefined}
            disabled={disabled || uiPhase !== "listening" || !showStopButton}
            active={uiPhase === "listening" && showStopButton}
          />
        )
      }
    >
      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="flex min-h-0 flex-col rounded-[1.75rem] border border-slate-200 bg-slate-50 p-6">
          <div className="rounded-[1.5rem] bg-white px-5 py-4 shadow-sm">
            <div className="text-sm font-semibold tracking-[0.2em] text-slate-500">{badgeText}</div>
            <div className="mt-2 text-2xl font-semibold text-slate-900">{promptLabel}</div>
            {secondsLeft !== null ? (
              <div className="mt-2 text-sm text-slate-500">剩余 {secondsLeft} 秒</div>
            ) : null}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <SummaryCard title="自由回忆" words={summary.free_recalled} accent="text-slate-900" />
            <SummaryCard title="类别提示后" words={summary.category_cued} accent="text-emerald-700" />
            <SummaryCard title="多选提示后" words={summary.mc_cued} accent="text-amber-700" />
            <SummaryCard title="仍未回忆" words={summary.not_recalled} accent="text-rose-700" />
          </div>

          <div className="mt-4 rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 shadow-sm">
            <div className="text-sm font-semibold tracking-[0.2em] text-slate-500">当前状态</div>
            <p className="mt-2 text-base leading-7 text-slate-700">
              {uiPhase === "booting"
                ? "正在建立连接并准备题目。"
                : uiPhase === "playing"
                  ? "正在播放提示音，请先听完。"
                  : uiPhase === "listening"
                    ? "请直接口头作答，系统会在停顿后自动识别。"
                    : uiPhase === "thinking"
                      ? "正在使用原来的非流式 ASR 识别本段录音。"
                      : `自由回忆得分 ${summary.free_score ?? 0}，MIS 总分 ${summary.mis_total ?? 0}。`}
            </p>
          </div>
        </div>

        <AsrTranscriptPanel
          status={transcriptStatus}
          transcript={latestTranscript}
          error={recorder.errorMessage || null}
          showDebug
          debugTag="recall-ui-2026-06-04-01"
          debug={{
            wsUrl: "",
            hasToken: false,
            inputSampleRate: 0,
            sentChunks: 0,
            inputRms: Number(recorder.inputLevel.toFixed(4)),
            serverReceivedChunks: 0,
          }}
          label="分段识别"
        />
      </div>
    </MocaStageFrame>
  );
}

function SummaryCard({
  title,
  words,
  accent,
}: {
  title: string;
  words: string[];
  accent: string;
}) {
  return (
    <div className="rounded-[1.5rem] border border-slate-200 bg-white px-4 py-4 shadow-sm">
      <div className="text-xs font-semibold tracking-[0.2em] text-slate-400">{title}</div>
      <div className={`mt-2 min-h-7 text-base font-medium ${accent}`}>
        {words.length > 0 ? words.join("、") : "—"}
      </div>
    </div>
  );
}
