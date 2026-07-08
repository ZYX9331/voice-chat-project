import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  getAssessmentBankAssetUrl,
  startAdTestSession,
  submitAdTestAudioInBackground,
  type StartAdTestSessionMetadata,
} from "@features/ad-test/api/adTestApi";
import AdTestContainer from "@features/ad-test/components/AdTestContainer";
import MocaCompletionStage from "@features/ad-test/components/moca/MocaCompletionStage";
import { getStageAudioAssetNames } from "@features/ad-test/components/moca/mocaStageConfig";
import {
  MOCA_FIXED_STAGE_AUDIO as MOCA_FIXED_STAGE_AUDIO_RUNTIME,
  MOCA_FIXED_STAGE_TEXT as MOCA_FIXED_STAGE_TEXT_RUNTIME,
  MOCA_STAGE_META as MOCA_STAGE_META_RUNTIME,
} from "@features/ad-test/components/moca/mocaStageConfig";
import { useAdTestStage } from "@features/ad-test/hooks/useAdTestStage";
import type {
  AdTestAudioReadyOptions,
  TestBattery,
} from "@features/ad-test/types/adTest";
import { useTtsPlayback } from "@features/chat/hooks/useTtsPlayback";
import { useSessionState } from "@features/chat/hooks/useSessionState";
import { useAudioChat } from "@features/chat/hooks/useAudioChat";
import { requestFullTts, setUnauthorizedHandler } from "@features/chat/api/chatApi";
import { setAdminUnauthorizedHandler } from "@features/admin/api/adminApi";
import { setCompanionUnauthorizedHandler } from "@features/companion/api/companionApi";
import {
  exportResearchMaterialsZip,
  setResearchUnauthorizedHandler,
} from "@features/research/api/researchApi";
import { cleanupAudioUrls, resolveAudioUrl, uid } from "@features/chat/utils/chatUtils";
import type { StreamEvent } from "@features/chat/types/chat";
import Topbar from "@features/chat/components/Topbar";
import PromptEditor from "@features/chat/components/PromptEditor";
import AdminSessionsDrawer from "@features/admin/components/AdminSessionsDrawer";
import {
  requestDebugPauseRecording,
  settleTransientAudioBeforeTransition,
} from "@shared/audio/transientAudio";
import { playExclusiveAudioUrl, stopExclusiveAudioPlayback, forceStopAllRecording } from "@shared/audio/exclusiveAudio";
import {
  clearPreheatedAudioCache,
} from "@shared/audio/preheatedAudio";
import { useCompatibility } from "@shared/runtime/useCompatibility";
import { getErrorMessage } from "@shared/errorUtils";
import { DEFAULT_SCREENING_PROMPT, DEFAULT_COMPANION_PROMPT } from "@shared/prompts";
import {
  PROMPT_SCREENING_KEY,
  PROMPT_COMPANION_KEY,
  AD_TEST_INTAKE_DRAFT_KEY,
} from "@shared/storageKeys";
import type { AuthUser } from "@features/auth/api/authApi";

type AdTestPageProps = {
  currentUser: AuthUser | null;
  onLogout?: () => void;
};

const STAGE1_GREETING_TEXT =
  "您好呀！今天咱们先随便拉拉家常，想到什么就说什么。想请您跟我聊聊，今儿早上您都吃了些什么？准备好了，就按一下下方的说话按钮，咱们开始聊吧。";

const BASELINE_STAGES = [
  {
    stage: 1,
    title: "日常对话",
    goal: "观察自然表达、找词和信息密度",
  },
  {
    stage: 2,
    title: "看图说话",
    goal: "描述图片内容和事件逻辑",
  },
  {
    stage: 3,
    title: "注意与工作记忆",
    goal: "完成数字广度、警觉性和连续减7",
  },
  {
    stage: 4,
    title: "物品命名",
    goal: "依次说出屏幕中的物品名称",
  },
  {
    stage: 5,
    title: "延迟记忆",
    goal: "回忆前面看过的图片和物品",
  },
  {
    stage: 6,
    title: "语义流畅性",
    goal: "一分钟内尽量多说动物名称",
  },
  {
    stage: 7,
    title: "复述任务",
    goal: "按难度完成三句复述",
  },
] as const;

const MOCA_DRAWING_STAGES = [
  {
    stage: 1,
    title: "交替连线",
    goal: "按数字和汉字的递增顺序交替连线",
  },
  {
    stage: 2,
    title: "视结构技能（床）",
    goal: "照着例图临摩一个尽量一样的图形",
  },
  {
    stage: 3,
    title: "视结构技能（钟）",
    goal: "画一个时钟，并标出 10 点 05 分",
  },
] as const;

void MOCA_DRAWING_STAGES;

const BASELINE_STAGE_AUTO_ADVANCE_MIN_AUDIO: Record<number, number> = {
  1: 3,
  2: 3,
  5: 2,
  6: 1,
};

const BASELINE_STAGE_TIME_LIMIT_SEC: Record<number, number> = {
  1: 120,
  2: 180,
  3: 150,
  4: 120,
  5: 120,
  6: 60,
  7: 90,
};

const STAGE2_GUIDANCE_TEXT =
  "接下来请您看这张图，慢慢说一说您看到了什么，发生了什么事。想到哪里就说到哪里，不着急。";
const AD_TEST_BATTERY_BASELINE = "ad-voice-7-baseline";
const AD_TEST_BATTERY_CURRENT = "moca-8.3-mandarin";
const AD_TEST_BATTERY_OPTIONS = [
  { value: AD_TEST_BATTERY_CURRENT, label: "MoCA-8.3-Mandarin" },
  { value: AD_TEST_BATTERY_BASELINE, label: "AD-Voice-7 基线题库" },
] as const;
const AD_TEST_TOPBAR_TITLE = "认知筛查";
const TEST_INTAKE_WELCOME_AUDIO_URL = getAssessmentBankAssetUrl(
  "moca-8.3-mandarin",
  "tts-audio/00-intake-welcome.mp3"
);
const TEMP_DISABLE_AD_TEST_AUDIO_UPLOAD = false;
const MOCA_STAGE_AUDIO_DELAY_MS = 500;
const MOCA_STAGE1_AUDIO_DELAY_MS = 1000;
const BASELINE_STAGE_AUDIO_DELAY_MS = 2000;
const DEBUG_STAGE_QUERY_KEY = "debugStage";
const DEV_STAGE_QUERY_KEY = "stage";
const DEV_PATIENT_QUERY_KEY = "patientId";
const DEV_BATTERY_QUERY_KEY = "battery";
const DEBUG_STAGE_AUTO_PATIENT_ID = "10001";
const ENABLE_DEV_STAGE_DIRECT_URL = true;
const HIDE_DEBUG_STAGE_SKIP_FOR_DEMO = true;
const BASELINE_FIXED_STAGE_AUDIO: Record<number, string> = {
  1: getAssessmentBankAssetUrl("ad-voice-7-baseline", "tts-audio/stage1-greeting.mp3"),
  2: getAssessmentBankAssetUrl("ad-voice-7-baseline", "tts-audio/stage2-guidance.mp3"),
  3: getAssessmentBankAssetUrl("ad-voice-7-baseline", "tts-audio/stage3-intro.mp3"),
  4: getAssessmentBankAssetUrl("ad-voice-7-baseline", "tts-audio/stage4-intro.mp3"),
  5: getAssessmentBankAssetUrl("ad-voice-7-baseline", "tts-audio/stage5-intro.mp3"),
  6: getAssessmentBankAssetUrl("ad-voice-7-baseline", "tts-audio/stage6-intro.mp3"),
  7: getAssessmentBankAssetUrl("ad-voice-7-baseline", "tts-audio/stage7-intro.mp3"),
};

const BASELINE_FIXED_STAGE_TEXT: Record<number, string> = {
  1: STAGE1_GREETING_TEXT,
  2: STAGE2_GUIDANCE_TEXT,
  3: "现在开始注意与工作记忆任务。请先听数字并复述，再完成听到数字 1 就点击，以及从 60 开始连续减 7。",
  4: "现在开始物品命名，请看到什么就说什么。",
  5: "现在进入延迟记忆，请回忆前面看到和说过的内容。",
  6: "现在是一分钟语义流畅任务，请尽量多说动物名称。",
  7: "最后是复述任务，请跟着提示完成三句复述。",
};

const BATTERY_STAGE_CONFIG: Record<
  TestBattery,
  {
    stages: readonly { stage: number; title: string; goal: string }[];
    autoAdvanceMinAudio: Record<number, number>;
    timeLimits: Record<number, number>;
    fixedStageAudio: Record<number, string>;
    fixedStageText: Record<number, string>;
  }
> = {
  "ad-voice-7-baseline": {
    stages: BASELINE_STAGES,
    autoAdvanceMinAudio: BASELINE_STAGE_AUTO_ADVANCE_MIN_AUDIO,
    timeLimits: BASELINE_STAGE_TIME_LIMIT_SEC,
    fixedStageAudio: BASELINE_FIXED_STAGE_AUDIO,
    fixedStageText: BASELINE_FIXED_STAGE_TEXT,
  },
  "moca-8.3-mandarin": {
    stages: MOCA_STAGE_META_RUNTIME,
    autoAdvanceMinAudio: {},
    timeLimits: {},
    fixedStageAudio: MOCA_FIXED_STAGE_AUDIO_RUNTIME,
    fixedStageText: MOCA_FIXED_STAGE_TEXT_RUNTIME,
  },
};

function getVisibleStageHeading(
  battery: TestBattery,
  stage: number,
  fallbackTitle: string
) {
  if (battery === "moca-8.3-mandarin") {
    return `第 ${stage} 题`;
  }
  return `第 ${stage} 阶段 · ${fallbackTitle}`;
}

function getVisibleStageGoal(
  battery: TestBattery,
  fallbackGoal: string
) {
  if (battery === "moca-8.3-mandarin") {
    return "请听指导语后作答。";
  }
  return fallbackGoal;
}

function stageHasManagedPromptAudio(battery: TestBattery, stage: number) {
  return (
    battery === "moca-8.3-mandarin" &&
    [4, 5, 6, 7, 8, 9, 10, 11].includes(stage) &&
    getStageAudioAssetNames(stage).length > 0
  );
}

async function resolveStageIntroAudioUrl(
  stage: number,
  text: string,
  sessionId: string,
  fixedStageAudio: Record<number, string>
) {
  const fixedAudioUrl = fixedStageAudio[stage];
  if (fixedAudioUrl?.trim()) {
    return resolveAudioUrl(fixedAudioUrl);
  }

  if (!text.trim() || !sessionId.trim()) return null;

  try {
    return await requestFullTts(text, sessionId, {
      cacheKey: `ad-test-stage-intro-${stage}`,
    });
  } catch {
    return null;
  }
}

const EMPTY_START_METADATA: StartAdTestSessionMetadata = {
  patientName: "",
  age: undefined,
  gender: "",
  educationYears: undefined,
  nativeLanguage: "",
  testBattery: AD_TEST_BATTERY_CURRENT,
  hearingVisionNote: "",
  testEnvironment: "",
  orientationLocationName: "",
  orientationLocationCity: "",
  consentRecording: false,
  notes: "",
};

function buildResetStartMetadata(
  current: StartAdTestSessionMetadata,
  options?: { preserveOrientationDefaults?: boolean }
): StartAdTestSessionMetadata {
  if (!options?.preserveOrientationDefaults) {
    return { ...EMPTY_START_METADATA };
  }

  return {
    ...EMPTY_START_METADATA,
    orientationLocationName: current.orientationLocationName || "",
    orientationLocationCity: current.orientationLocationCity || "",
  };
}

type IntakeDraft = {
  patientId: string;
  metadata: StartAdTestSessionMetadata;
};


function getBatteryEstimatedDurationLabel(battery: TestBattery) {
  if (battery === "moca-8.3-mandarin") {
    return "\u7ea6 10-15 \u5206\u949f";
  }
  return "\u7ea6 8-12 \u5206\u949f";
}

function readRequestedDebugStage(totalStages: number) {
  if (!isDevStageDirectUrl() || typeof window === "undefined") {
    return null;
  }
  const params = new URLSearchParams(window.location.search);
  const rawValue =
    params.get(DEV_STAGE_QUERY_KEY) || params.get(DEBUG_STAGE_QUERY_KEY);
  if (!rawValue && window.location.pathname === "/dev/ad-test") {
    return 1;
  }
  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return null;
  }
  return Math.min(parsed, totalStages);
}

function resolveDebugStage(totalStages: number) {
  return readRequestedDebugStage(totalStages) ?? 1;
}

function readDevPatientId() {
  if (!ENABLE_DEV_STAGE_DIRECT_URL || typeof window === "undefined") {
    return DEBUG_STAGE_AUTO_PATIENT_ID;
  }
  const value = new URLSearchParams(window.location.search)
    .get(DEV_PATIENT_QUERY_KEY)
    ?.trim();
  return value || DEBUG_STAGE_AUTO_PATIENT_ID;
}

function readDevBattery(): TestBattery {
  if (!ENABLE_DEV_STAGE_DIRECT_URL || typeof window === "undefined") {
    return AD_TEST_BATTERY_CURRENT;
  }
  const value = new URLSearchParams(window.location.search).get(DEV_BATTERY_QUERY_KEY);
  if (value === AD_TEST_BATTERY_BASELINE || value === AD_TEST_BATTERY_CURRENT) {
    return value;
  }
  return AD_TEST_BATTERY_CURRENT;
}

function isDevStageDirectUrl() {
  if (!ENABLE_DEV_STAGE_DIRECT_URL || typeof window === "undefined") {
    return false;
  }
  const params = new URLSearchParams(window.location.search);
  return (
    window.location.pathname === "/dev/ad-test" ||
    params.has(DEV_STAGE_QUERY_KEY) ||
    params.has(DEBUG_STAGE_QUERY_KEY)
  );
}


export default function AdTestPage({ currentUser, onLogout }: AdTestPageProps) {
  const navigate = useNavigate();
  const {
    coarsePointer,
    dismissAudioAutoplayBlocked,
    isFullscreen,
    isFullscreenSupported,
    notifyAudioAutoplayBlocked,
    toggleFullscreen,
  } = useCompatibility();
  const [patientId, setPatientId] = useState("");
  const [activeBattery, setActiveBattery] = useState<TestBattery>(AD_TEST_BATTERY_CURRENT);
  const [startMetadata, setStartMetadata] =
    useState<StartAdTestSessionMetadata>(EMPTY_START_METADATA);
  const [isReviewingStartInfo, setIsReviewingStartInfo] = useState(false);
  const [hasStartedTest, setHasStartedTest] = useState(false);
  const [isStartingTest, setIsStartingTest] = useState(false);
  const [startError, setStartError] = useState("");
  const [stageIndex, setStageIndex] = useState(1);
  const [stageRestartNonce, setStageRestartNonce] = useState(0);
  const batteryConfig = BATTERY_STAGE_CONFIG[activeBattery];
  const totalStages = batteryConfig.stages.length;
  const { stage: currentStage, isActive } = useAdTestStage(stageIndex, totalStages);
  const [pendingAudioBlob, setPendingAudioBlob] = useState<Blob | null>(null);
  const [pendingAudioInteractionMode, setPendingAudioInteractionMode] = useState<string | null>(null);
  const [pendingTranscriptText, setPendingTranscriptText] = useState<string | null>(null);
  const [pendingSegmentMeta, setPendingSegmentMeta] = useState<AdTestAudioReadyOptions["_segmentMeta"]>(undefined);
  const [serialSevensDirective, setSerialSevensDirective] = useState<{
    token: number;
    action: "replay_guidance" | "continue_listening" | "complete" | "give_up";
    heardNumbers: number[];
    transcript: string;
  } | null>(null);
  const advanceOnStreamDoneRef = useRef(false);
  const stageTransitionLockRef = useRef(false);
  const stageSuccessfulAudioCountRef = useRef<Record<number, number>>({});
  const stageTimerRef = useRef<number | null>(null);
  const [isStageRecording, setIsStageRecording] = useState(false);
  const [waitingStageAdvanceByTimeout, setWaitingStageAdvanceByTimeout] = useState(false);
  const stageDialogScopeRef = useRef("");
  const currentStageRef = useRef<number>(1);
  const [, setBackendStatus] = useState<string>("Backend: idle");
  const [isUploading, setIsUploading] = useState(false);
  const [isHydratingSession, setIsHydratingSession] = useState(false);
  const [, setPendingSince] = useState<number | null>(null);
  const [, setThinkingSeconds] = useState(0);
  const [, setLastLatencySeconds] = useState<number | null>(null);
  const [promptEditorOpen, setPromptEditorOpen] = useState(false);
  const [adminDrawerOpen, setAdminDrawerOpen] = useState(false);
  const [isExportingResearchMaterials, setIsExportingResearchMaterials] =
    useState(false);
  const [isTopbarCollapsed, setIsTopbarCollapsed] = useState(false);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const pullDownCountRef = useRef(0);
  const pullDownTimerRef = useRef(0);
  const touchStartYRef = useRef(0);
  const lastScrollTopRef = useRef(0);
  const [screeningPrompt, setScreeningPrompt] = useState(() => {
    return localStorage.getItem(PROMPT_SCREENING_KEY) || DEFAULT_SCREENING_PROMPT;
  });
  const [companionPrompt, setCompanionPrompt] = useState(() => {
    return localStorage.getItem(PROMPT_COMPANION_KEY) || DEFAULT_COMPANION_PROMPT;
  });
  const [intakeHydrated, setIntakeHydrated] = useState(false);
  const debugAutoStartTriggeredRef = useRef(false);
  const isDevStageDirectMode = isDevStageDirectUrl();
  const devStageBattery = readDevBattery();
  const requestedDebugStage = readRequestedDebugStage(
    isDevStageDirectMode ? BATTERY_STAGE_CONFIG[devStageBattery].stages.length : totalStages
  );
  const shouldAutoStartFromDebugStage = requestedDebugStage !== null;
  const showDebugSkipButton =
    isDevStageDirectMode ||
    (!HIDE_DEBUG_STAGE_SKIP_FOR_DEMO &&
    (import.meta.env.DEV ||
      requestedDebugStage !== null ||
      currentUser?.role === "admin"));

  useEffect(() => {
    if (isDevStageDirectMode) {
      setIntakeHydrated(true);
      return;
    }
    try {
      const raw = localStorage.getItem(AD_TEST_INTAKE_DRAFT_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<IntakeDraft>;
      if (typeof parsed.patientId === "string") {
        setPatientId(parsed.patientId);
      }
      if (parsed.metadata && typeof parsed.metadata === "object") {
        setStartMetadata({
          ...EMPTY_START_METADATA,
          ...parsed.metadata,
        });
      }
    } catch {
      localStorage.removeItem(AD_TEST_INTAKE_DRAFT_KEY);
    } finally {
      setIntakeHydrated(true);
    }
  }, [isDevStageDirectMode]);

  /* 进入完成页自动收起 topbar */
  useEffect(() => {
    if (hasStartedTest && !isActive) {
      setIsTopbarCollapsed(true);
    }
  }, [hasStartedTest, isActive]);

  /* 非画布区域双下拉召回 topbar */
  useEffect(() => {
    const el = mainScrollRef.current;
    if (!el) return;

    function handleTouchStart(e: TouchEvent) {
      touchStartYRef.current = e.touches[0].clientY;
    }

    function handleTouchEnd(e: TouchEvent) {
      const dy = e.changedTouches[0].clientY - touchStartYRef.current;
      const scrollTop = el!.scrollTop;
      if (scrollTop < 10 && dy > 40) {
        const now = Date.now();
        if (now - pullDownTimerRef.current < 800) {
          pullDownCountRef.current += 1;
        } else {
          pullDownCountRef.current = 1;
        }
        pullDownTimerRef.current = now;

        if (pullDownCountRef.current >= 2 && isTopbarCollapsed) {
          setIsTopbarCollapsed(false);
          pullDownCountRef.current = 0;
        }
      }
    }

    el.addEventListener("touchstart", handleTouchStart, { passive: true });
    el.addEventListener("touchend", handleTouchEnd);
    return () => {
      el.removeEventListener("touchstart", handleTouchStart);
      el.removeEventListener("touchend", handleTouchEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTopbarCollapsed]);

  useEffect(() => {
    if (isDevStageDirectMode) return;
    const draft: IntakeDraft = {
      patientId,
      metadata: startMetadata,
    };
    localStorage.setItem(AD_TEST_INTAKE_DRAFT_KEY, JSON.stringify(draft));
  }, [isDevStageDirectMode, patientId, startMetadata]);

  // NOTE: Bulk audio preheating disabled.
  // HTMLAudioElement instances lose decoded PCM data when idle (browser LRU eviction).
  // Pre-loading ALL files at test start fills the shared media buffer pool,
  // causing later-played files to stutter or drop their heads.
  // exclusiveAudio now handles on-demand loading with healthy-cache checks.
  // If needed in the future, use fetch + ArrayBuffer blob caching instead of Audio elements.
  useEffect(() => {
    /* no-op: was preheatAudioUrls(collectAdTestFixedAudioUrls(...)) */
    return () => {
      clearPreheatedAudioCache();
    };
  }, []);

  const {
    autoPlayAudioUrl,
    setAutoPlayAudioUrl,
    resetTtsPlayback,
  } = useTtsPlayback();

  const stopStagePlayback = useCallback(async () => {
    await settleTransientAudioBeforeTransition();
    stopExclusiveAudioPlayback();
    await forceStopAllRecording();
    setAutoPlayAudioUrl("");
  }, [setAutoPlayAudioUrl]);

  const stopDevStageRuntime = useCallback(() => {
    void requestDebugPauseRecording();
    stopExclusiveAudioPlayback();
    void forceStopAllRecording();
    setAutoPlayAudioUrl("");
    setIsStageRecording(false);
    setWaitingStageAdvanceByTimeout(false);
  }, [setAutoPlayAudioUrl]);

  const resetTopbarViewport = useCallback(() => {
    setIsTopbarCollapsed(false);
    lastScrollTopRef.current = 0;
    mainScrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  const textInputSetterRef = useRef<(value: string) => void>(() => {});
  const resetTtsPlaybackRef = useRef(resetTtsPlayback);
  const resetRecorder = useCallback(() => {}, []);

  const {
    currentSessionId,
    messages,
    setCurrentSessionId,
    setCurrentSessionTitle,
    setCurrentSessionPromptMode,
    setCurrentSessionUnansweredCount,
    setMessages,
    refreshSessions,
    resetSessionState,
  } = useSessionState({
    isUploading,
    resetTtsPlayback,
    cleanupAudioUrls,
    setBackendStatus,
    setTextInput: (value: string) => textInputSetterRef.current(value),
    setPendingSince,
    setThinkingSeconds,
    setLastLatencySeconds,
    resetRecorder,
    setIsHydratingSession,
  });

  useEffect(() => {
    if (!hasStartedTest) return;
    const scopeKey = `${currentSessionId || "__local__"}:${activeBattery}:${currentStage}:${stageRestartNonce}`;
    if (stageDialogScopeRef.current === scopeKey) return;
    stageDialogScopeRef.current = scopeKey;
    setMessages([]);
    setAutoPlayAudioUrl("");
  }, [
    activeBattery,
    currentSessionId,
    currentStage,
    hasStartedTest,
    stageRestartNonce,
    setAutoPlayAudioUrl,
    setMessages,
  ]);

  const updateDevStageUrl = useCallback(
    (
      nextStage: number,
      options?: { battery?: TestBattery; patientId?: string }
    ) => {
      if (!isDevStageDirectMode || typeof window === "undefined") return;
      const nextBattery = options?.battery || activeBattery;
      const nextPatientId = options?.patientId || patientId;
      const params = new URLSearchParams(window.location.search);
      params.set(DEV_STAGE_QUERY_KEY, String(nextStage));
      params.delete(DEBUG_STAGE_QUERY_KEY);
      params.set(DEV_BATTERY_QUERY_KEY, nextBattery);
      params.set(DEV_PATIENT_QUERY_KEY, nextPatientId.trim() || DEBUG_STAGE_AUTO_PATIENT_ID);
      navigate(
        {
          pathname: "/dev/ad-test",
          search: `?${params.toString()}`,
        },
        { replace: true }
      );
    },
    [activeBattery, isDevStageDirectMode, navigate, patientId]
  );

  const finalizeAdTestAudioTurn = useCallback(
    (shouldAdvanceStage: boolean) => {
      const stage = currentStageRef.current;
      const successCount = (stageSuccessfulAudioCountRef.current[stage] || 0) + 1;
      stageSuccessfulAudioCountRef.current[stage] = successCount;
      setSerialSevensDirective(null);
      if (shouldAdvanceStage) {
        if (isDevStageDirectMode) {
          const nextStage = Math.min(totalStages, stage + 1);
          setStageIndex(nextStage);
          updateDevStageUrl(nextStage);
        } else {
          setStageIndex((current) => current + 1);
        }
        setPendingAudioBlob(null);
        setPendingAudioInteractionMode(null);
        return;
      }
      const minTurns = batteryConfig.autoAdvanceMinAudio[stage];
      if (typeof minTurns === "number" && successCount >= minTurns) {
        const nextStage = Math.min(totalStages, stage + 1);
        setStageIndex((current) => (current < totalStages ? current + 1 : current));
        updateDevStageUrl(nextStage);
      }
      setPendingAudioBlob(null);
      setPendingAudioInteractionMode(null);
    },
    [batteryConfig.autoAdvanceMinAudio, isDevStageDirectMode, totalStages, updateDevStageUrl]
  );

  const handleAdTestStreamDone = useCallback(
    (event?: Extract<StreamEvent, { type: "done" }>) => {
      // 切题锁持有期间，忽略所有 SSE 响应，防止旧录音回调触发新轮次启动
      if (stageTransitionLockRef.current) return;
      const isSerialTurn =
        currentStageRef.current === 6 &&
        pendingAudioInteractionMode === "serial_sevens";
      const serialEvent = event?.serialSevens;
      const shouldAdvance = isSerialTurn
        ? Boolean(serialEvent?.shouldAdvanceStage) ||
          Boolean(event?.stageComplete) ||
          advanceOnStreamDoneRef.current
        : Boolean(event?.stageComplete) || advanceOnStreamDoneRef.current;
      if (isSerialTurn && !shouldAdvance) {
        const fallbackAction = event?.stageComplete ? "complete" : "continue_listening";
        const action = serialEvent?.action || fallbackAction;
        if (
          action === "replay_guidance" ||
          action === "continue_listening" ||
          action === "complete" ||
          action === "give_up"
        ) {
          setSerialSevensDirective({
            token: Date.now(),
            action,
            heardNumbers: Array.isArray(serialEvent?.heardNumbers)
              ? serialEvent?.heardNumbers ?? []
              : [],
            transcript:
              typeof serialEvent?.transcript === "string" ? serialEvent.transcript : "",
          });
        }
      }
      finalizeAdTestAudioTurn(shouldAdvance);
    },
    [finalizeAdTestAudioTurn, pendingAudioInteractionMode]
  );

  const handleAdTestStreamError = useCallback(() => {
    // 切题锁持有期间，忽略 SSE 错误回调，防止旧录音回调触发新轮次启动
    if (stageTransitionLockRef.current) return;
    const isSerialTurn =
      currentStageRef.current === 6 &&
      pendingAudioInteractionMode === "serial_sevens";
    if (isSerialTurn && !advanceOnStreamDoneRef.current) {
      setSerialSevensDirective({
        token: Date.now(),
        action: "continue_listening",
        heardNumbers: [],
        transcript: "",
      });
    }
    advanceOnStreamDoneRef.current = false;
    setPendingAudioBlob(null);
    setPendingAudioInteractionMode(null);
    setPendingTranscriptText(null);
  }, [pendingAudioInteractionMode]);

  const handleStageComplete = useCallback(async () => {
    if (stageTransitionLockRef.current) return;
    stageTransitionLockRef.current = true;
    try {
      // 提前清空 pending 状态，防止切题期间 SSE 回调误判 isSerialTurn
      setPendingAudioBlob(null);
      setPendingAudioInteractionMode(null);
      if (isDevStageDirectMode) {
        stopDevStageRuntime();
      } else {
        await stopStagePlayback();
      }
      setWaitingStageAdvanceByTimeout(false);
      if (isDevStageDirectMode) {
        const nextStage = Math.min(totalStages, currentStageRef.current + 1);
        setStageIndex(nextStage);
        updateDevStageUrl(nextStage);
      } else {
        setStageIndex((current) => current + 1);
      }
    } finally {
      stageTransitionLockRef.current = false;
    }
  }, [isDevStageDirectMode, stopDevStageRuntime, stopStagePlayback, totalStages, updateDevStageUrl]);

  const handlePrevStage = useCallback(async () => {
    if (stageTransitionLockRef.current) return;
    stageTransitionLockRef.current = true;
    try {
      if (isDevStageDirectMode) {
        stopDevStageRuntime();
      } else {
        await stopStagePlayback();
      }
      const prev = currentStageRef.current - 1;
      if (prev < 1) return;
      // 清除目标阶段的已播放标记，让音频和动画重新触发
      setStageIndex(prev);
      updateDevStageUrl(prev);
    } finally {
      stageTransitionLockRef.current = false;
    }
  }, [currentSessionId, isDevStageDirectMode, stopDevStageRuntime, stopStagePlayback, updateDevStageUrl]);

  const handleDebugPauseRecording = useCallback(async () => {
    if (isDevStageDirectMode) {
      stopDevStageRuntime();
      return;
    }
    await requestDebugPauseRecording();
    stopExclusiveAudioPlayback();
    await forceStopAllRecording();
    setAutoPlayAudioUrl("");
    setIsStageRecording(false);
    setWaitingStageAdvanceByTimeout(false);
  }, [isDevStageDirectMode, setAutoPlayAudioUrl, stopDevStageRuntime]);

  const handleDebugRestartStage = useCallback(async () => {
    await handleDebugPauseRecording();
    advanceOnStreamDoneRef.current = false;
    setPendingAudioBlob(null);
    setPendingAudioInteractionMode(null);
    setPendingTranscriptText(null);
    setPendingSegmentMeta(undefined);
    setSerialSevensDirective(null);
    setAutoPlayAudioUrl("");
    setStageRestartNonce((value) => value + 1);
  }, [handleDebugPauseRecording, setAutoPlayAudioUrl]);

  const handleAudioReady = useCallback(async (
    audioBlob: Blob,
    options?: AdTestAudioReadyOptions
  ) => {
    if (stageTransitionLockRef.current) return;
    const shouldAdvanceStage = Boolean(options?.shouldAdvanceStage);
    const advanceImmediately = Boolean(options?.advanceImmediately);
    const skipAudioUpload = Boolean(options?.skipAudioUpload);
    const interactionMode = options?.interactionMode || null;
    const transcriptText = options?.transcriptText || null;
    const submissionMeta = options?._submissionMeta || null;
    const segmentMeta = options?._segmentMeta || null;
    const stageAtSubmission = currentStageRef.current as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11;

    if (isDevStageDirectMode) {
      setBackendStatus(`Dev preview: stage ${stageAtSubmission} audio captured locally; upload skipped`);
      setPendingAudioBlob(null);
      setPendingAudioInteractionMode(null);
      setPendingTranscriptText(null);
      setPendingSegmentMeta(undefined);
      setPendingSince(null);
      setThinkingSeconds(0);
      setLastLatencySeconds(null);
      if (advanceImmediately || shouldAdvanceStage) {
        window.setTimeout(() => {
          finalizeAdTestAudioTurn(shouldAdvanceStage);
        }, 120);
      }
      return;
    }

    if (advanceImmediately) {
      stageTransitionLockRef.current = true;
      try {
        advanceOnStreamDoneRef.current = false;
        setPendingAudioBlob(null);
        setPendingAudioInteractionMode(null);
        setPendingTranscriptText(null);
        setPendingSegmentMeta(undefined);
        await stopStagePlayback();
        finalizeAdTestAudioTurn(shouldAdvanceStage);
        setPendingAudioInteractionMode(null);

      if (skipAudioUpload) {
        setBackendStatus(`Backend: stage ${stageAtSubmission} handled by custom flow`);
        setPendingAudioBlob(null);
        setPendingAudioInteractionMode(null);
        setPendingTranscriptText(null);
        setPendingSegmentMeta(undefined);
        setPendingSince(null);
        setThinkingSeconds(0);
        setLastLatencySeconds(null);
        return;
      }

      if (TEMP_DISABLE_AD_TEST_AUDIO_UPLOAD) {
        setBackendStatus("Backend: audio upload temporarily disabled for UI testing");
        setPendingAudioBlob(null);
        setPendingAudioInteractionMode(null);
        setPendingSince(null);
        setThinkingSeconds(0);
        setLastLatencySeconds(null);
        return;
      }

      setBackendStatus(`Backend: stage ${stageAtSubmission} audio queued in background`);
      void submitAdTestAudioInBackground({
        audio: audioBlob,
        sessionId: currentSessionId || undefined,
        promptMode: "screening",
        systemPromptOverride: screeningPrompt,
        stage: stageAtSubmission,
        submissionMeta: submissionMeta ?? undefined,
      }).then(() => {
        setBackendStatus(`Backend: stage ${stageAtSubmission} audio processed in background`);
      }).catch((error: unknown) => {
        setBackendStatus(
          `Backend: stage ${stageAtSubmission} background processing failed ❌ ${getErrorMessage(error, "未知错误")}`
        );
      });
      } finally {
        stageTransitionLockRef.current = false;
      }
      return;
    }

    advanceOnStreamDoneRef.current = shouldAdvanceStage;

    if (TEMP_DISABLE_AD_TEST_AUDIO_UPLOAD) {
      setBackendStatus("Backend: audio upload temporarily disabled for UI testing");
      setPendingAudioBlob(null);
      setPendingAudioInteractionMode(null);
      setPendingSince(null);
      setThinkingSeconds(0);
      setLastLatencySeconds(null);
      window.setTimeout(() => {
        finalizeAdTestAudioTurn(shouldAdvanceStage);
      }, 120);
      return;
    }

    setPendingAudioInteractionMode(interactionMode);
    setPendingTranscriptText(transcriptText);
    setPendingSegmentMeta(segmentMeta ?? undefined);
    setPendingAudioBlob(audioBlob);
  }, [currentSessionId, finalizeAdTestAudioTurn, isDevStageDirectMode, screeningPrompt, stopStagePlayback]);

  const resetAdTestViewState = useCallback(() => {
    cleanupAudioUrls(messages);
    resetSessionState();
    resetTtsPlayback();
    textInputSetterRef.current("");
    setAutoPlayAudioUrl("");
    setPendingAudioBlob(null);
    setPendingAudioInteractionMode(null);
    setPendingTranscriptText(null);
    setSerialSevensDirective(null);
    setStageIndex(1);
    stageSuccessfulAudioCountRef.current = {};
    stageDialogScopeRef.current = "";
    setIsStageRecording(false);
    setWaitingStageAdvanceByTimeout(false);
    if (stageTimerRef.current != null) {
      window.clearTimeout(stageTimerRef.current);
      stageTimerRef.current = null;
    }
    setIsUploading(false);
    setIsHydratingSession(false);
    setPendingSince(null);
    setThinkingSeconds(0);
    setLastLatencySeconds(null);
  }, [
    messages,
    resetSessionState,
    resetTtsPlayback,
    setAutoPlayAudioUrl,
  ]);

  useAudioChat({
    audioBlob: pendingAudioBlob,
    audioStreamPath: "/api/v1/ad-test/audio/stream",
    currentSessionId,
    setCurrentSessionId,
    setCurrentSessionTitle,
    setMessages,
    refreshSessions,
    resetTtsPlayback,
    setBackendStatus,
    setIsUploading,
    setPendingSince,
    setThinkingSeconds,
    setLastLatencySeconds,
    setAutoPlayAudioUrl,
    promptMode: "screening",
    systemPromptOverride: screeningPrompt,
    stage: currentStage,
    interactionMode: pendingAudioInteractionMode || undefined,
    transcriptText: pendingTranscriptText,
    segmentMeta: pendingSegmentMeta,
    onStreamDone: handleAdTestStreamDone,
    onStreamError: handleAdTestStreamError,
    setCurrentSessionPromptMode,
    setCurrentSessionUnansweredCount,
  });

  const handleLogout = useCallback(() => {
    debugAutoStartTriggeredRef.current = false;
    onLogout?.();
    void stopStagePlayback();
    resetAdTestViewState();
    resetTopbarViewport();
    setPatientId("");
    setStartMetadata(buildResetStartMetadata(startMetadata, { preserveOrientationDefaults: true }));
    setActiveBattery(AD_TEST_BATTERY_CURRENT);
    setIsReviewingStartInfo(false);
    setHasStartedTest(false);
    setIsTopbarCollapsed(false);
    setIsStartingTest(false);
    setStartError("");
    setBackendStatus("Backend: signed out");
  }, [onLogout, resetAdTestViewState, resetTopbarViewport, startMetadata, stopStagePlayback]);

  const handleOpenStartReview = useCallback(() => {
    const trimmedPatientId = patientId.trim();
    if (!trimmedPatientId || isStartingTest) return;
    setStartError("");
    resetTopbarViewport();
    setIsReviewingStartInfo(true);

    playExclusiveAudioUrl(resolveAudioUrl(TEST_INTAKE_WELCOME_AUDIO_URL), {
      onStarted: () => dismissAudioAutoplayBlocked(),
      onError: () => notifyAudioAutoplayBlocked(),
    });
  }, [
    dismissAudioAutoplayBlocked,
    isStartingTest,
    notifyAudioAutoplayBlocked,
    patientId,
    resetTopbarViewport,
  ]);

  const handleExitToStart = useCallback(() => {
    debugAutoStartTriggeredRef.current = false;
    void stopStagePlayback();
    resetAdTestViewState();
    resetTopbarViewport();
    setPatientId("");
    setStartMetadata(buildResetStartMetadata(startMetadata, { preserveOrientationDefaults: true }));
    setActiveBattery(AD_TEST_BATTERY_CURRENT);
    setIsReviewingStartInfo(false);
    setHasStartedTest(false);
    setIsStartingTest(false);
    setStartError("");
    navigate("/ad-test");
  }, [navigate, resetAdTestViewState, resetTopbarViewport, startMetadata, stopStagePlayback]);

  const startTestSession = useCallback(async (
    nextPatientId: string,
    metadataOverride?: StartAdTestSessionMetadata
  ) => {
    const trimmedPatientId = nextPatientId.trim();
    if (!trimmedPatientId || isStartingTest) return;
    const nextMetadata = metadataOverride ?? startMetadata;

    setIsStartingTest(true);
    setStartError("");
    setPatientId(trimmedPatientId);

    try {
      const session = await startAdTestSession(trimmedPatientId, nextMetadata);
      const nextBattery =
        (nextMetadata.testBattery as TestBattery) || AD_TEST_BATTERY_CURRENT;
      const nextTotalStages = BATTERY_STAGE_CONFIG[nextBattery].stages.length;

      await stopStagePlayback();
      resetAdTestViewState();
      resetTopbarViewport();
      setActiveBattery(nextBattery);
      setStageIndex(resolveDebugStage(nextTotalStages));
      setCurrentSessionId(
        typeof session.sessionId === "string"
          ? session.sessionId
          : typeof session.session_id === "string"
            ? session.session_id
            : typeof session.id === "string"
              ? session.id
              : ""
      );
      setCurrentSessionTitle(
        typeof session.title === "string" && session.title.trim()
          ? session.title
          : "AD \u7b5b\u67e5"
      );
      setBackendStatus("Backend: ad test session started");
      setIsReviewingStartInfo(false);
      setHasStartedTest(true);
    } catch (error: unknown) {
      setStartError(getErrorMessage(error, "\u542f\u52a8\u7b5b\u67e5\u5931\u8d25\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5\u3002"));
      setBackendStatus(
        `Backend: ad test session start failed - ${getErrorMessage(error, "Unknown error")}`
      );
    } finally {
      setIsStartingTest(false);
    }
  }, [
    startMetadata,
    isStartingTest,
    resetAdTestViewState,
    resetTopbarViewport,
    setCurrentSessionId,
    setCurrentSessionTitle,
    stopStagePlayback,
  ]);

  const handleStartTest = useCallback(() => {
    void startTestSession(patientId);
  }, [patientId, startTestSession]);

  const startDevPreviewSession = useCallback(async () => {
    if (isStartingTest) return;
    const nextBattery = readDevBattery();
    const nextTotalStages = BATTERY_STAGE_CONFIG[nextBattery].stages.length;
    const nextStage = readRequestedDebugStage(nextTotalStages) ?? 1;
    const devPatientId = readDevPatientId();
    const nextMetadata = {
      ...EMPTY_START_METADATA,
      testBattery: nextBattery,
      consentRecording: true,
    };

    setIsStartingTest(true);
    setStartError("");
    await stopStagePlayback();
    resetAdTestViewState();
    resetTopbarViewport();
    setPatientId(devPatientId);
    setStartMetadata(nextMetadata);
    setActiveBattery(nextBattery);
    setStageIndex(nextStage);
    setCurrentSessionId("");
    setCurrentSessionTitle("Dev stage preview");
    setBackendStatus("Dev preview: local-only stage view, no session stored");
    setIsReviewingStartInfo(false);
    setHasStartedTest(true);
    updateDevStageUrl(nextStage, {
      battery: nextBattery,
      patientId: devPatientId,
    });
    setIsStartingTest(false);
  }, [
    isStartingTest,
    resetAdTestViewState,
    resetTopbarViewport,
    setCurrentSessionId,
    setCurrentSessionTitle,
    stopStagePlayback,
    updateDevStageUrl,
  ]);

  useEffect(() => {
    if (!intakeHydrated || hasStartedTest || isStartingTest || isReviewingStartInfo) {
      return;
    }
    if (debugAutoStartTriggeredRef.current) {
      return;
    }
    const requestedDebugStage = readRequestedDebugStage(totalStages);
    if (requestedDebugStage === null) {
      return;
    }

    debugAutoStartTriggeredRef.current = true;
    if (isDevStageDirectMode) {
      void startDevPreviewSession();
      return;
    }
    const nextMetadata = {
      ...startMetadata,
      consentRecording: true,
    };
    setPatientId(DEBUG_STAGE_AUTO_PATIENT_ID);
    setStartMetadata(nextMetadata);
    void startTestSession(DEBUG_STAGE_AUTO_PATIENT_ID, nextMetadata);
  }, [
    hasStartedTest,
    intakeHydrated,
    isDevStageDirectMode,
    isReviewingStartInfo,
    isStartingTest,
    startDevPreviewSession,
    startMetadata,
    startTestSession,
    totalStages,
  ]);

  const handlePromptModeChange = useCallback(
    (nextMode: "screening" | "companion") => {
      if (nextMode === "screening") return;
      navigate("/companion");
    },
    [navigate]
  );

  const handlePromptSave = useCallback(
    (next: { screeningPrompt: string; companionPrompt: string }) => {
      const nextScreening = next.screeningPrompt || DEFAULT_SCREENING_PROMPT;
      const nextCompanion = next.companionPrompt || DEFAULT_COMPANION_PROMPT;
      setScreeningPrompt(nextScreening);
      setCompanionPrompt(nextCompanion);
      localStorage.setItem(PROMPT_SCREENING_KEY, nextScreening);
      localStorage.setItem(PROMPT_COMPANION_KEY, nextCompanion);
    },
    []
  );

  const handlePromptReset = useCallback(() => {
    setScreeningPrompt(DEFAULT_SCREENING_PROMPT);
    setCompanionPrompt(DEFAULT_COMPANION_PROMPT);
    localStorage.setItem(PROMPT_SCREENING_KEY, DEFAULT_SCREENING_PROMPT);
    localStorage.setItem(PROMPT_COMPANION_KEY, DEFAULT_COMPANION_PROMPT);
  }, []);

  const handleExportResearchMaterials = useCallback(async () => {
    if (isExportingResearchMaterials) return;
    setIsExportingResearchMaterials(true);
    setBackendStatus("Backend: exporting research bundle");
    try {
      const { blob, filename } = await exportResearchMaterialsZip();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename || "research_materials_export.zip";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      setBackendStatus("Backend: research bundle exported");
    } catch (error: unknown) {
      setBackendStatus(
        `Backend: research bundle export failed - ${getErrorMessage(error, "Unknown error")}`
      );
      window.alert(getErrorMessage(error, "Failed to export research bundle."));
    } finally {
      setIsExportingResearchMaterials(false);
    }
  }, [isExportingResearchMaterials]);

  useEffect(() => {
    resetTtsPlaybackRef.current = resetTtsPlayback;
  }, [resetTtsPlayback]);

  useEffect(() => {
    return () => {
      resetTtsPlaybackRef.current();
    };
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(handleLogout);
    return () => setUnauthorizedHandler(null);
  }, [handleLogout]);

  useEffect(() => {
    setAdminUnauthorizedHandler(handleLogout);
    return () => setAdminUnauthorizedHandler(null);
  }, [handleLogout]);

  useEffect(() => {
    setCompanionUnauthorizedHandler(handleLogout);
    return () => setCompanionUnauthorizedHandler(null);
  }, [handleLogout]);

  useEffect(() => {
    setResearchUnauthorizedHandler(handleLogout);
    return () => setResearchUnauthorizedHandler(null);
  }, [handleLogout]);

  useEffect(() => {
    if (isReviewingStartInfo && !hasStartedTest) return;
    // Stop welcome audio when transitioning from review to test
    stopExclusiveAudioPlayback();
  }, [hasStartedTest, isReviewingStartInfo]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const shouldHideCompatibilityBanners =
      isDevStageDirectMode ||
      (hasStartedTest &&
        activeBattery === "moca-8.3-mandarin" &&
        currentStage >= 1 &&
        currentStage <= 3);

    document.body.dataset.hideCompatibilityBanners = shouldHideCompatibilityBanners
      ? "true"
      : "false";

    return () => {
      document.body.dataset.hideCompatibilityBanners = "false";
    };
  }, [activeBattery, currentStage, hasStartedTest, isDevStageDirectMode]);

  useEffect(() => {
    currentStageRef.current = currentStage;
  }, [currentStage]);

  // 预加载下一个 stage 的音频
  useEffect(() => {
    if (activeBattery !== "moca-8.3-mandarin") return;
    const nextStage = currentStage + 1;
    if (nextStage > totalStages) return;
    const assetNames = getStageAudioAssetNames(nextStage);
    for (const name of assetNames) {
      const url = getAssessmentBankAssetUrl(activeBattery, name);
      // 后台 fetch 触发浏览器缓存
      fetch(url).catch(() => {});
    }
  }, [currentStage, activeBattery, totalStages]);

  useEffect(() => {
    if (!coarsePointer) {
      setIsTopbarCollapsed(false);
      return;
    }
    const container = mainScrollRef.current;
    if (!container) return;
    const scrollContainer = container;

    function handleScroll() {
      const nextScrollTop = Math.max(0, scrollContainer.scrollTop);
      const delta = nextScrollTop - lastScrollTopRef.current;
      lastScrollTopRef.current = nextScrollTop;

      if (nextScrollTop <= 8) {
        setIsTopbarCollapsed(false);
        return;
      }

      if (delta >= 10 && nextScrollTop > 48) {
        setIsTopbarCollapsed(true);
        return;
      }

      if (delta <= -6) {
        setIsTopbarCollapsed(false);
      }
    }

    scrollContainer.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      scrollContainer.removeEventListener("scroll", handleScroll);
    };
  }, [coarsePointer]);

  useEffect(() => {
    if (!hasStartedTest || !isActive) return;
    setWaitingStageAdvanceByTimeout(false);
    if (stageTimerRef.current != null) {
      window.clearTimeout(stageTimerRef.current);
      stageTimerRef.current = null;
    }
    const limitSec = batteryConfig.timeLimits[currentStage];
    if (!limitSec) return;
    stageTimerRef.current = window.setTimeout(() => {
      setWaitingStageAdvanceByTimeout(true);
      stageTimerRef.current = null;
    }, limitSec * 1000);

    return () => {
      if (stageTimerRef.current != null) {
        window.clearTimeout(stageTimerRef.current);
        stageTimerRef.current = null;
      }
    };
  }, [batteryConfig.timeLimits, currentStage, hasStartedTest, isActive]);

  useEffect(() => {
    if (!waitingStageAdvanceByTimeout || !hasStartedTest || !isActive) return;
    if (isStageRecording || isUploading || pendingAudioBlob) return;
    const successCount = stageSuccessfulAudioCountRef.current[currentStage] || 0;
    if (successCount < 1) {
      setWaitingStageAdvanceByTimeout(false);
      setBackendStatus("后端：当前阶段尚无有效作答，请先完成一次作答再进入下一阶段");
      return;
    }
    setWaitingStageAdvanceByTimeout(false);
    void handleStageComplete();
  }, [
    currentStage,
    handleStageComplete,
    hasStartedTest,
    isActive,
    isStageRecording,
    isUploading,
    pendingAudioBlob,
    waitingStageAdvanceByTimeout,
  ]);

  useEffect(() => {
    if (!hasStartedTest) return;
    if (stageHasManagedPromptAudio(activeBattery, currentStage)) return;
    const text = batteryConfig.fixedStageText[currentStage];
    if (!text) return;

    const messageId = uid();
    let cancelled = false;
    let stagePlayTimer: number | null = null;
    const effectStartedAt = performance.now();
    setBackendStatus(`Backend: loading fixed stage ${currentStage} intro audio`);
    setMessages((prev) => [
      ...prev,
      {
        id: messageId,
        role: "assistant",
        text,
        createdAt: new Date().toISOString(),
        localOnly: true,
      },
    ]);

    void (async () => {
      const resolvedAudioUrl = await resolveStageIntroAudioUrl(
        currentStage,
        text,
        currentSessionId || "",
        batteryConfig.fixedStageAudio
      );
      if (cancelled || !resolvedAudioUrl) {
        if (!cancelled) {
          setBackendStatus(`Backend: stage ${currentStage} intro audio unavailable`);
        }
        return;
      }
      setMessages((prev) =>
        prev.map((message) =>
          message.id === messageId
            ? { ...message, audioUrl: resolvedAudioUrl }
            : message
        )
      );
      const targetDelayMs =
        activeBattery === "moca-8.3-mandarin"
          ? currentStage === 1
            ? MOCA_STAGE1_AUDIO_DELAY_MS
            : MOCA_STAGE_AUDIO_DELAY_MS
          : BASELINE_STAGE_AUDIO_DELAY_MS;
      const remainingDelayMs = Math.max(
        0,
        targetDelayMs - Math.floor(performance.now() - effectStartedAt)
      );
      stagePlayTimer = window.setTimeout(() => {
        if (cancelled) return;
        setAutoPlayAudioUrl(resolvedAudioUrl);
      }, remainingDelayMs);
      setBackendStatus(`Backend: fixed stage ${currentStage} intro ready`);
    })();

    return () => {
      cancelled = true;
      if (stagePlayTimer != null) {
        window.clearTimeout(stagePlayTimer);
      }
    };
  }, [activeBattery, batteryConfig.fixedStageAudio, batteryConfig.fixedStageText, currentSessionId, currentStage, hasStartedTest, stageRestartNonce, setAutoPlayAudioUrl, setBackendStatus, setMessages]);

  const currentStageMeta = batteryConfig.stages[currentStage - 1];
  const progressPct = Math.min(100, Math.max(0, ((currentStage - 1) / totalStages) * 100));

  return (
    <div className="ad-test-shell desktop-ui">
      <main
        ref={(node) => {
          mainScrollRef.current = node;
        }}
        className="main-panel ad-test-main"
      >
        <Topbar
          className={isTopbarCollapsed ? "topbar-collapsed" : ""}
          currentSessionTitle={AD_TEST_TOPBAR_TITLE}
          currentSessionId={currentSessionId}
          currentUsername={currentUser?.username}
          onLogout={handleLogout}
          promptMode="screening"
          onPromptModeChange={handlePromptModeChange}
          promptModeLocked={false}
          onOpenPromptEditor={() => setPromptEditorOpen(true)}
          onOpenAdminDrawer={
            currentUser?.role === "admin" ? () => setAdminDrawerOpen(true) : undefined
          }
          onOpenAdScreeningAdmin={
            currentUser?.role === "admin"
              ? () => navigate("/screening-admin")
              : undefined
          }
          onExportResearchMaterials={
            currentUser?.role === "admin" ? handleExportResearchMaterials : undefined
          }
          exportResearchMaterialsLoading={isExportingResearchMaterials}
          showFullscreenToggle={coarsePointer && isFullscreenSupported}
          isFullscreen={isFullscreen}
          onToggleFullscreen={() => {
            void toggleFullscreen();
          }}
        />

        {hasStartedTest && !isActive ? (
          <MocaCompletionStage onExit={handleExitToStart} />
        ) : hasStartedTest ? (
          <>
            <section className="ad-test-progress-panel">
              <div className="ad-test-progress-main">
                <div>
                  <div className="ad-test-eyebrow">
                    {"\u53d7\u8bd5\u8005 ID \u00b7 "}
                    {patientId.trim()}
                  </div>
                  <h1 className="ad-test-stage-heading">
                    {getVisibleStageHeading(
                      activeBattery,
                      currentStage,
                      currentStageMeta.title
                    )}
                  </h1>
                  <p className="ad-test-stage-goal">
                    {getVisibleStageGoal(activeBattery, currentStageMeta.goal)}
                  </p>
                </div>
                <div className="ad-test-stage-tools">
                  {showDebugSkipButton ? (
                    <>
                    <button
                      type="button"
                      className="ad-test-dev-skip-button"
                      onClick={() => {
                        void handlePrevStage();
                      }}
                      disabled={isUploading || isHydratingSession || currentStage <= 1}
                    >
                      Dev 上一题
                    </button>
                    <button
                      type="button"
                      className="ad-test-dev-skip-button"
                      onClick={() => {
                        void handleDebugPauseRecording();
                      }}
                      disabled={isUploading || isHydratingSession}
                    >
                      Dev 暂停全部
                    </button>
                    <button
                      type="button"
                      className="ad-test-dev-skip-button"
                      onClick={() => {
                        void handleDebugRestartStage();
                      }}
                      disabled={isUploading || isHydratingSession}
                    >
                      Dev 重启本题
                    </button>
                    <button
                      type="button"
                      className="ad-test-dev-skip-button"
                      onClick={() => {
                        void handleStageComplete();
                      }}
                      disabled={isUploading || isHydratingSession}
                    >
                      Dev 下一题
                    </button>
                    </>
                  ) : null}
                  <div className="ad-test-stage-count">
                    <span>{currentStage}</span>
                    <small>/ {totalStages}</small>
                  </div>
                </div>
              </div>
              <div className="ad-test-progress-track" aria-hidden="true">
                <div
                  className="ad-test-progress-fill"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </section>

            <AdTestContainer
              key={`${activeBattery}-${currentStage}-${stageRestartNonce}`}
              battery={activeBattery}
              stage={currentStage}
              isActive={isActive}
              autoPlayAudioUrl={autoPlayAudioUrl}
              onAutoPlayHandled={() => setAutoPlayAudioUrl("")}
              onAudioReady={handleAudioReady}
              onStageComplete={handleStageComplete}
              onPrevStage={handlePrevStage}
              onRecordingStateChange={(state) => {
                setIsStageRecording(state.isRecording);
              }}
              disabled={isUploading || isHydratingSession}
              devPreviewMode={isDevStageDirectMode}
              serialSevensDirective={serialSevensDirective}
            />

          </>
        ) : shouldAutoStartFromDebugStage ? (
          <section className="ad-test-start-wrap">
            <div className="ad-test-start-panel">
              <div className="ad-test-start-main">
                <div className="ad-test-start-copy">
                  <div className="ad-test-start-brand">
                    <div className="ad-test-start-logo" aria-hidden="true">
                      <img src="/logo.svg" alt="" />
                    </div>
                    <p className="ad-test-eyebrow">快速调试入口</p>
                  </div>
                  <h1>正在进入第 {requestedDebugStage ?? 1} 题</h1>
                  <p>系统将使用用户 ID 10001 自动创建会话，并直接跳转到指定题目。</p>
                </div>
              </div>

              {startError ? (
                <p className="ad-test-start-error" role="alert">
                  {startError}
                </p>
              ) : null}

              <div className="ad-test-review-table" aria-label="快速调试参数">
                <div className="ad-test-review-row">
                  <span>用户 ID</span>
                  <strong>{DEBUG_STAGE_AUTO_PATIENT_ID}</strong>
                </div>
                <div className="ad-test-review-row">
                  <span>目标题号</span>
                  <strong>第 {requestedDebugStage ?? 1} 题</strong>
                </div>
              </div>
            </div>
          </section>
        ) : isReviewingStartInfo ? (
          <section className="ad-test-start-wrap">
            <div className="ad-test-start-panel ad-test-review-panel">
              <div className="ad-test-start-main">
                <div className="ad-test-start-copy">
                  <div className="ad-test-start-brand">
                    <div className="ad-test-start-logo" aria-hidden="true">
                      <img src="/logo.svg" alt="" />
                    </div>
                    <p className="ad-test-eyebrow">测试前确认</p>
                  </div>
                  <h1>开始测试前确认</h1>
                  <p>请确认屏幕上的姓名和测试信息是否正确，准备好后再开始测试。</p>
                </div>
              </div>

              <section className="ad-test-review-table" aria-label="测试前确认信息">
                <div className="ad-test-review-row">
                  <span>用户姓名</span>
                  <strong>{startMetadata.patientName?.trim() || "未填写"}</strong>
                </div>
                <div className="ad-test-review-row">
                  <span>用户 ID</span>
                  <strong>{patientId.trim()}</strong>
                </div>
                <div className="ad-test-review-row">
                  <span>题库</span>
                  <strong>
                    {AD_TEST_BATTERY_OPTIONS.find(
                      (item) =>
                        item.value ===
                        (((startMetadata.testBattery as TestBattery) ||
                          AD_TEST_BATTERY_CURRENT) as TestBattery)
                    )?.label || "未选择"}
                  </strong>
                </div>
                <div className="ad-test-review-row">
                  <span>预计时间</span>
                  <strong>
                    {getBatteryEstimatedDurationLabel(
                      (((startMetadata.testBattery as TestBattery) ||
                        AD_TEST_BATTERY_CURRENT) as TestBattery)
                    )}
                  </strong>
                </div>
              </section>

              {startError ? (
                <p className="ad-test-start-error" role="alert">
                  {startError}
                </p>
              ) : null}

              <label className="ad-test-consent-row ad-test-review-consent-row">
                <input
                  type="checkbox"
                  checked={Boolean(startMetadata.consentRecording)}
                  onChange={(event) =>
                    setStartMetadata((current) => ({
                      ...current,
                      consentRecording: event.target.checked,
                    }))
                  }
                />
                已取得录音与筛查数据使用授权
              </label>

              <div className="ad-test-review-actions">
                <button
                  type="button"
                  className="ad-test-review-back-button"
                  onClick={() => {
                    setIsReviewingStartInfo(false);
                    setStartError("");
                  }}
                >
                  返回修改
                </button>
                <button
                  type="button"
                  disabled={
                    !patientId.trim() ||
                    isStartingTest ||
                    !Boolean(startMetadata.consentRecording)
                  }
                  className="ad-test-start-button"
                  onClick={() => {
                    void handleStartTest();
                  }}
                >
                  {isStartingTest ? "启动中..." : "开始测试"}
                </button>
              </div>
            </div>
          </section>
        ) : (
          <section className="ad-test-start-wrap">
            <div className="ad-test-start-panel">
              <div className="ad-test-start-main">
                <div className="ad-test-start-copy">
                  <div className="ad-test-start-brand">
                    <div className="ad-test-start-logo" aria-hidden="true">
                      <img src="/logo.svg" alt="" />
                    </div>
                    <p className="ad-test-eyebrow">{"AD \u8bed\u97f3\u7b5b\u67e5"}</p>
                  </div>
                  <h1>{"\u5f00\u59cb\u4e00\u6b21\u8ba4\u77e5\u7b5b\u67e5"}</h1>
                  <p>{"\u8bf7\u8f93\u5165\u53d7\u8bd5\u8005 ID\uff0c\u7cfb\u7edf\u5c06\u5f00\u59cb\u8ba4\u77e5\u7b5b\u67e5\u3002"}</p>
                </div>
              </div>

              <form
                className="ad-test-start-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  handleOpenStartReview();
                }}
              >
                <label htmlFor="ad-test-patient-name">
                  受试者姓名
                </label>
                <input
                  id="ad-test-patient-name"
                  type="text"
                  value={startMetadata.patientName || ""}
                  onChange={(event) => {
                    setStartMetadata((current) => ({
                      ...current,
                      patientName: event.target.value,
                    }));
                    if (startError) {
                      setStartError("");
                    }
                  }}
                  placeholder="请输入姓名"
                  autoComplete="off"
                  className="ad-test-patient-input"
                />

                <label htmlFor="ad-test-patient-id">
                  {"\u53d7\u8bd5\u8005 ID"}
                </label>
                <input
                  id="ad-test-patient-id"
                  type="text"
                  value={patientId}
                  onChange={(event) => {
                    setPatientId(event.target.value);
                    if (startError) {
                      setStartError("");
                    }
                  }}
                  placeholder={"\u8bf7\u8f93\u5165\u53d7\u8bd5\u8005\u7f16\u53f7"}
                  autoComplete="off"
                  className="ad-test-patient-input"
                />

                <div className="ad-test-metadata-grid">
                  <label>
                    性别
                    <select
                      value={startMetadata.gender || ""}
                      onChange={(event) =>
                        setStartMetadata((current) => ({
                          ...current,
                          gender: event.target.value,
                        }))
                      }
                    >
                      <option value="">可选</option>
                      <option value="female">女</option>
                      <option value="male">男</option>
                      <option value="other">其他/未说明</option>
                    </select>
                  </label>
                  <label>
                    受教育年限
                    <input
                      type="number"
                      min={0}
                      max={40}
                      value={startMetadata.educationYears ?? ""}
                      onChange={(event) =>
                        setStartMetadata((current) => ({
                          ...current,
                          educationYears: event.target.value
                            ? Number(event.target.value)
                            : undefined,
                        }))
                      }
                      placeholder="可选"
                    />
                  </label>
                  <label>
                    母语/方言
                    <input
                      type="text"
                      value={startMetadata.nativeLanguage || ""}
                      onChange={(event) =>
                        setStartMetadata((current) => ({
                          ...current,
                          nativeLanguage: event.target.value,
                        }))
                      }
                      placeholder="如普通话、粤语"
                    />
                  </label>
                </div>

                <details className="ad-test-start-details">
                  <summary>补充记录</summary>
                  <label>
                    感官状态记录（不计分）
                    <input
                      type="text"
                      value={startMetadata.hearingVisionNote || ""}
                      onChange={(event) =>
                        setStartMetadata((current) => ({
                          ...current,
                          hearingVisionNote: event.target.value,
                        }))
                      }
                      placeholder="如佩戴助听器、戴眼镜"
                    />
                  </label>
                  <label>
                    测试环境
                    <input
                      type="text"
                      value={startMetadata.testEnvironment || ""}
                      onChange={(event) =>
                        setStartMetadata((current) => ({
                          ...current,
                          testEnvironment: event.target.value,
                        }))
                      }
                      placeholder="如安静诊室、家中远程"
                    />
                  </label>
                  <label>
                    定向题地点名称
                    <input
                      type="text"
                      value={startMetadata.orientationLocationName || ""}
                      onChange={(event) =>
                        setStartMetadata((current) => ({
                          ...current,
                          orientationLocationName: event.target.value,
                        }))
                      }
                      placeholder="如：记忆门诊、神经内科诊室、病房"
                    />
                  </label>
                  <label>
                    定向题所在城市
                    <input
                      type="text"
                      value={startMetadata.orientationLocationCity || ""}
                      onChange={(event) =>
                        setStartMetadata((current) => ({
                          ...current,
                          orientationLocationCity: event.target.value,
                        }))
                      }
                      placeholder="如：上海、北京"
                    />
                  </label>
                  <label>
                    题库选择
                    <select
                      value={startMetadata.testBattery || AD_TEST_BATTERY_CURRENT}
                      onChange={(event) =>
                        setStartMetadata((current) => ({
                          ...current,
                          testBattery: event.target.value,
                        }))
                      }
                    >
                      {AD_TEST_BATTERY_OPTIONS.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    备注
                    <textarea
                      value={startMetadata.notes || ""}
                      onChange={(event) =>
                        setStartMetadata((current) => ({
                          ...current,
                          notes: event.target.value,
                        }))
                      }
                      placeholder="当天睡眠、情绪、用药、是否有人协助等"
                    />
                  </label>
                  <label className="ad-test-consent-row">
                    <input
                      type="checkbox"
                      checked={Boolean(startMetadata.consentRecording)}
                      onChange={(event) =>
                        setStartMetadata((current) => ({
                          ...current,
                          consentRecording: event.target.checked,
                        }))
                      }
                    />
                    已取得录音与筛查数据使用授权
                  </label>
                </details>

                {startError ? (
                  <p className="ad-test-start-error" role="alert">
                    {startError}
                  </p>
                ) : null}

                <button
                  type="submit"
                  disabled={!patientId.trim() || isStartingTest}
                  className="ad-test-start-button"
                >
                  {isStartingTest
                    ? "\u542f\u52a8\u4e2d..."
                    : "开始测试前确认"}
                </button>
              </form>
            </div>
          </section>
        )}
      </main>

      {promptEditorOpen ? (
        <PromptEditor
          screeningPrompt={screeningPrompt}
          companionPrompt={companionPrompt}
          onSave={handlePromptSave}
          onReset={handlePromptReset}
          onClose={() => setPromptEditorOpen(false)}
        />
      ) : null}

      <AdminSessionsDrawer
        open={adminDrawerOpen}
        onClose={() => setAdminDrawerOpen(false)}
      />
    </div>
  );
}
