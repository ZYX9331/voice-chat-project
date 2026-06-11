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

type OrientationState = "DATE_OPEN" | "DATE_FOLLOWUP" | "LOCATION" | "DONE";
type UiPhase = "booting" | "playing" | "listening" | "thinking" | "done";
type OrientationScores = {
  year: number | null;
  month: number | null;
  day: number | null;
  weekday: number | null;
  place: number | null;
  city: number | null;
};
type FinalReport = {
  raw_total: number;
  education_bonus: number;
  final_total: number;
  is_normal: boolean;
};
const DEFAULT_SCORES: OrientationScores = {
  year: null,
  month: null,
  day: null,
  weekday: null,
  place: null,
  city: null,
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

export default function MocaOrientationStage({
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
  const [orientationState, setOrientationState] = useState<OrientationState>("DATE_OPEN");
  const [promptLabel, setPromptLabel] = useState("鏃ユ湡");
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [scores, setScores] = useState<OrientationScores>(DEFAULT_SCORES);
  const [totalScore, setTotalScore] = useState<number | null>(null);
  const [finalReport, setFinalReport] = useState<FinalReport | null>(null);
  const [latestTranscript, setLatestTranscript] = useState("");

  const sseRef = useRef<EventSource | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const isSubmittingRef = useRef(false);
  const didInitRef = useRef(false);
  const recorderStatusRef = useRef(recorder.status);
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

  const clearCountdown = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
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

  const submitTimeout = useCallback(async () => {
    if (recorderStatusRef.current === "recording") {
      clearCountdown();
      ignoreNextBlobRef.current = true;
      setUiPhase("thinking");
      onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
      await recorder.stop();
      return;
    }

    isSubmittingRef.current = true;
    setUiPhase("thinking");
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
    const response = await post("/api/v1/ad-test/orientation/respond", new FormData());
    try {
      const payload = (await response.json()) as { transcript?: string };
      setLatestTranscript(payload.transcript?.trim() || "(timeout: no response)");
    } catch {
      setLatestTranscript("(timeout: no response)");
    }
  }, [clearCountdown, onRecordingStateChange, post, recorder]);

  const submitCurrent = useCallback(async () => {
    if (recorderStatusRef.current === "recording") {
      clearCountdown();
      setUiPhase("thinking");
      onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
      await recorder.stop();
      return;
    }

    isSubmittingRef.current = true;
    setUiPhase("thinking");
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
    const response = await post("/api/v1/ad-test/orientation/respond", new FormData());
    try {
      const payload = (await response.json()) as { transcript?: string };
      setLatestTranscript(payload.transcript?.trim() || "(timeout: no response)");
    } catch {
      setLatestTranscript("(timeout: no response)");
    }
  }, [clearCountdown, onRecordingStateChange, post, recorder]);

  const submitCurrentAndAdvance = useCallback(async () => {
    await submitCurrent();
    onStageComplete?.();
  }, [onStageComplete, submitCurrent]);

  const startCountdown = useCallback(
    (timeoutSeconds: number | null) => {
      if (!timeoutSeconds) {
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
        clearCountdown();
        void submitTimeout();
      }, 200);
    },
    [clearCountdown, onRecordingStateChange, submitTimeout]
  );

  const playAudioSequence = useCallback(
    async (files: string[]) => {
      clearCountdown();
      await recorder.stop();
      setUiPhase("playing");
      onRecordingStateChange?.({ isRecording: false, secondsLeft: null });

      for (const file of files) {
        await playPromptAudio(
          getAssessmentBankAssetUrl("moca-8.3-mandarin", `tts-audio/${file}`)
        );
      }

      await post("/api/v1/ad-test/orientation/audio-done");
    },
    [clearCountdown, onRecordingStateChange, playPromptAudio, post, recorder]
  );

  const handleStartRecordingEvent = useCallback(
    async (event: { state?: OrientationState; timeout_seconds?: number }) => {
      setOrientationState(event.state || "DATE_OPEN");
      setUiPhase("listening");
      clearCountdown();
      await startRecorder();
      recorderStatusRef.current = "recording";
      onRecordingStateChange?.({
        isRecording: true,
        secondsLeft: event.timeout_seconds ?? null,
      });
      startCountdown(event.timeout_seconds ?? 15);
    },
    [clearCountdown, onRecordingStateChange, startCountdown, startRecorder]
  );

  const connectSse = useCallback(async () => {
    const token = localStorage.getItem("auth_token") ?? "";
    const eventSource = new EventSource(
      `/api/v1/ad-test/orientation/stream?token=${encodeURIComponent(token)}`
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
          reject(new Error("orientation sse failed"));
        }
      };

      eventSource.addEventListener("play_audio", (raw) => {
        if (!mountedRef.current) return;
        const event = JSON.parse(raw.data) as {
          files?: string[];
          label?: string;
          state?: OrientationState;
        };
        if (event.label) setPromptLabel(event.label);
        if (event.state) setOrientationState(event.state);
        if (Array.isArray(event.files) && event.files.length > 0) {
          void playAudioSequence(event.files);
        }
      });

      eventSource.addEventListener("start_recording", (raw) => {
        if (!mountedRef.current) return;
        const event = JSON.parse(raw.data) as {
          label?: string;
          state?: OrientationState;
          timeout_seconds?: number;
        };
        if (event.label) setPromptLabel(event.label);
        isSubmittingRef.current = false;
        void handleStartRecordingEvent(event);
      });

      eventSource.addEventListener("task_complete", (raw) => {
        if (!mountedRef.current) return;
        const event = JSON.parse(raw.data) as {
          scores?: OrientationScores;
          total_score?: number;
          final_report?: FinalReport;
        };
        clearCountdown();
        recorder.stop();
        setUiPhase("done");
        setOrientationState("DONE");
        setScores(event.scores || DEFAULT_SCORES);
        setTotalScore(event.total_score ?? 0);
        setFinalReport(event.final_report || null);
        onRecordingStateChange?.({ isRecording: false, secondsLeft: 0 });
        onAudioReady(new Blob([], { type: "audio/webm" }), {
          shouldAdvanceStage: true,
          advanceImmediately: true,
          skipAudioUpload: true,
        });
      });
    });
  }, [
    clearCountdown,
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
    await post("/api/v1/ad-test/orientation/init");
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
    clearCountdown();
    setUiPhase("thinking");
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });

    const formData = new FormData();
    formData.append("audio", audioBlob, `stage${stage}-orientation.webm`);

    void post("/api/v1/ad-test/orientation/respond", formData)
      .then(async (response) => {
        try {
          const payload = (await response.json()) as { transcript?: string };
          setLatestTranscript(payload.transcript?.trim() || "(no clear speech detected)");
        } catch {
          setLatestTranscript("(transcript unavailable)");
        }
      })
      .finally(() => {
        recorder.reset();
      });
  }, [clearCountdown, onRecordingStateChange, post, recorder, stage, submitTimeout]);

  useEffect(() => {
    if (!recorder.audioBlob) return;
    setLatestTranscript("Uploading audio for recognition...");
  }, [recorder.audioBlob]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    return () => {
      clearCountdown();
      sseRef.current?.close();
      sseRef.current = null;
      recorder.stop();
    };
  }, [clearCountdown, recorder]);

  useEffect(() => {
    return registerTransientAudioTransitionHandler(async () => {
      clearCountdown();
      sseRef.current?.close();
      sseRef.current = null;
      if (recorderStatusRef.current !== "recording") {
        return;
      }
      await recorder.stop();
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });
  }, [clearCountdown, recorder]);

  useEffect(() => {
    return subscribeDebugPauseRecording(async () => {
      clearCountdown();
      sseRef.current?.close();
      sseRef.current = null;
      isSubmittingRef.current = true;
      if (recorderStatusRef.current === "recording") {
        await recorder.stop();
      }
      recorder.reset();
      setUiPhase("done");
      onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
    });
  }, [clearCountdown, onRecordingStateChange, recorder]);

  const transcriptStatus =
    recorder.status === "recording"
      ? "recording"
      : uiPhase === "booting" || uiPhase === "playing"
        ? "connecting"
        : "idle";
  const badgeText =
    uiPhase === "booting"
      ? "???"
      : uiPhase === "playing"
        ? "????"
        : uiPhase === "thinking"
          ? "?????"
          : uiPhase === "done"
            ? "??"
            : orientationState === "DATE_OPEN"
              ? "??"
              : orientationState === "DATE_FOLLOWUP"
                ? "????"
                : "??";

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={description}
      footer={
        uiPhase === "done" ? (
          <div className="space-y-2 text-center text-sm text-slate-400">
            <p>????...</p>
            {finalReport ? <p>???? {finalReport.final_total}/30</p> : null}
          </div>
        ) : (
          <MocaFamilyActionButton
            label={uiPhase === "listening" ? "????" : "??????????"}
            onClick={uiPhase === "listening" ? () => void submitCurrentAndAdvance() : undefined}
            disabled={disabled || uiPhase !== "listening"}
            active={uiPhase === "listening"}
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
              <div className="mt-2 text-sm text-slate-500">?? {secondsLeft} ?</div>
            ) : null}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <ScoreCard title="?" score={scores.year} />
            <ScoreCard title="?" score={scores.month} />
            <ScoreCard title="?" score={scores.day} />
            <ScoreCard title="??" score={scores.weekday} />
            <ScoreCard title="????" score={scores.place} />
            <ScoreCard title="??" score={scores.city} />
          </div>

          <div className="mt-4 rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 shadow-sm">
            <div className="text-sm font-semibold tracking-[0.2em] text-slate-500">????</div>
            <p className="mt-2 text-base leading-7 text-slate-700">
              {uiPhase === "booting"
                ? "????????????"
                : uiPhase === "playing"
                  ? "?????????????"
                  : uiPhase === "listening"
                    ? "????????????????????"
                    : uiPhase === "thinking"
                      ? "??????? ASR ???????"
                      : `???? ${totalScore ?? 0}/6?MoCA ?? ${finalReport?.final_total ?? 0}/30?`}
            </p>
            {finalReport ? (
              <p className="mt-2 text-sm text-slate-500">
                ???? {finalReport.raw_total}????? {finalReport.education_bonus}??? {finalReport.final_total}?{finalReport.is_normal ? ">= 26" : "< 26"}?
              </p>
            ) : null}
          </div>
        </div>

        <AsrTranscriptPanel
          status={transcriptStatus}
          transcript={latestTranscript}
          error={recorder.errorMessage || null}
          showDebug
          debugTag="orientation-ui-2026-06-04-01"
          debug={{
            wsUrl: "",
            hasToken: false,
            inputSampleRate: 0,
            sentChunks: 0,
            inputRms: Number(recorder.inputLevel.toFixed(4)),
            serverReceivedChunks: 0,
          }}
          label="鍒嗘璇嗗埆"
        />
      </div>
    </MocaStageFrame>
  );
}

function ScoreCard({ title, score }: { title: string; score: number | null }) {
  return (
    <div className="rounded-[1.5rem] border border-slate-200 bg-white px-4 py-4 shadow-sm">
      <div className="text-xs font-semibold tracking-[0.2em] text-slate-400">{title}</div>
      <div className="mt-2 text-2xl font-semibold text-slate-900">
        {score === null ? "-" : `${score}/1`}
      </div>
    </div>
  );
}
