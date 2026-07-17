import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  getAssessmentBankAssetUrl,
  getOperatorStartPrefill,
  startAdTestSession,
  submitAdTestAudioInBackground,
  warmAdTestStageResultTransport,
  type OperatorStartPrefill,
  type StartAdTestSessionMetadata,
} from "@features/ad-test/api/adTestApi";
import AdTestContainer from "@features/ad-test/components/AdTestContainer";
import MocaCompletionStage from "@features/ad-test/components/moca/MocaCompletionStage";
import MocaLlmDialogueDrawer from "@features/ad-test/components/moca/MocaLlmDialogueDrawer";
import MocaLocalKeyboardNavigationBoundary, {
  type MocaLocalNavigationRenderContext,
} from "@features/ad-test/components/moca/MocaLocalKeyboardNavigationBoundary";
import { abortMocaNavigationRequests } from "@features/ad-test/components/moca/mocaLocalNavigation";
import { getStageAudioAssetNames } from "@features/ad-test/components/moca/mocaStageConfig";
import {
  MOCA_FIXED_STAGE_AUDIO as MOCA_FIXED_STAGE_AUDIO_RUNTIME,
  MOCA_FIXED_STAGE_TEXT as MOCA_FIXED_STAGE_TEXT_RUNTIME,
  MOCA_STAGE_META as MOCA_STAGE_META_RUNTIME,
} from "@features/ad-test/components/moca/mocaStageConfig";
import { useAdTestStage } from "@features/ad-test/hooks/useAdTestStage";
import { useLlmDialogue } from "@features/ad-test/hooks/useLlmDialogue";
import {
  getSystemAssignedParticipantId,
  isSelfAssessmentRole,
} from "@features/ad-test/utils/participantIdPolicy";
import type {
  AdTestAudioReadyOptions,
  TestBattery,
} from "@features/ad-test/types/adTest";
import type { LlmDialogueStage } from "@features/ad-test/types/llmDialogue";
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
  discardMocaActivityBeforeNavigation,
  requestDebugPauseRecording,
  settleTransientAudioBeforeTransition,
} from "@shared/audio/transientAudio";
import { playExclusiveAudioUrl, stopExclusiveAudioPlayback, forceStopAllRecording } from "@shared/audio/exclusiveAudio";
import {
  clearPreheatedAudioCache,
} from "@shared/audio/preheatedAudio";
import { useCompatibility } from "@shared/runtime/useCompatibility";
import { useBackendCapabilities } from "@shared/runtime/backendCapabilitiesContext";
import {
  SHOW_MOCA_DEBUG_SKIP,
  SHOW_MOCA_LLM_DIALOGUE,
} from "@shared/devMode";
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
  testEnvironment: "安静诊室",
  orientationLocationName: "记忆门诊",
  orientationLocationCity: "海南三亚",
  consentRecording: false,
  notes: "",
};

const OPERATOR_START_PREFILL_DEFAULTS: Required<OperatorStartPrefill> = {
  testEnvironment: "安静诊室",
  orientationLocationName: "记忆门诊",
  orientationLocationCity: "海南三亚",
};

const SELF_ASSESSMENT_START_PREFILL_DEFAULTS: Required<OperatorStartPrefill> = {
  testEnvironment: "线上自测",
  orientationLocationName: "个人居所",
  orientationLocationCity: "海南三亚",
};

function normalizeOperatorStartPrefill(
  values: OperatorStartPrefill | null | undefined
): Required<OperatorStartPrefill> {
  return {
    testEnvironment:
      values?.testEnvironment?.trim() || OPERATOR_START_PREFILL_DEFAULTS.testEnvironment,
    orientationLocationName:
      values?.orientationLocationName?.trim() ||
      OPERATOR_START_PREFILL_DEFAULTS.orientationLocationName,
    orientationLocationCity:
      values?.orientationLocationCity?.trim() ||
      OPERATOR_START_PREFILL_DEFAULTS.orientationLocationCity,
  };
}

function applyOperatorStartPrefill(
  metadata: StartAdTestSessionMetadata,
  prefill: OperatorStartPrefill | null | undefined
): StartAdTestSessionMetadata {
  return {
    ...metadata,
    ...normalizeOperatorStartPrefill(prefill),
  };
}

function buildResetStartMetadata(
  prefill: OperatorStartPrefill | null | undefined
): StartAdTestSessionMetadata {
  return applyOperatorStartPrefill({ ...EMPTY_START_METADATA }, prefill);
}

function omitOperatorStartPrefill(
  metadata: StartAdTestSessionMetadata
): StartAdTestSessionMetadata {
  const draftMetadata = { ...metadata };
  delete draftMetadata.testEnvironment;
  delete draftMetadata.orientationLocationName;
  delete draftMetadata.orientationLocationCity;
  return draftMetadata;
}

function getIntakeDraftStorageKey(userId: string | null | undefined) {
  const normalizedUserId = userId?.trim();
  if (!normalizedUserId) return null;
  return `${AD_TEST_INTAKE_DRAFT_KEY}:${encodeURIComponent(normalizedUserId)}`;
}

function getMocaStartMetadataError(metadata: StartAdTestSessionMetadata) {
  const battery = metadata.testBattery || AD_TEST_BATTERY_CURRENT;
  if (battery !== "moca-8.3-mandarin") return "";
  if (!metadata.orientationLocationName?.trim()) {
    return "开始 MoCA 8.3 前，请先填写定向题地点名称。";
  }
  if (!metadata.orientationLocationCity?.trim()) {
    return "开始 MoCA 8.3 前，请先填写定向题所在城市。";
  }
  return "";
}

type IntakeDraft = {
  metadata: StartAdTestSessionMetadata;
};


function getBatteryEstimatedDurationLabel(battery: TestBattery) {
  if (battery === "moca-8.3-mandarin") {
    return "\u7ea6 10-15 \u5206\u949f";
  }
  return "\u7ea6 8-12 \u5206\u949f";
}

export default function AdTestPage({ currentUser, onLogout }: AdTestPageProps) {
  const capabilities = useBackendCapabilities();
  const canUseAudioChat =
    !capabilities.isLoading &&
    capabilities.hasChatModel &&
    capabilities.hasSaucEnv;
  const navigate = useNavigate();
  const isSelfAssessmentUser = isSelfAssessmentRole(currentUser?.role);
  const canViewLlmDialogue =
    SHOW_MOCA_LLM_DIALOGUE &&
    (import.meta.env.DEV || currentUser?.role === "clinician" || currentUser?.role === "admin");
  const selfAssessmentPatientId = getSystemAssignedParticipantId(
    currentUser?.role,
    currentUser?.id
  );
  const startPrefillDefaults = isSelfAssessmentUser
    ? SELF_ASSESSMENT_START_PREFILL_DEFAULTS
    : OPERATOR_START_PREFILL_DEFAULTS;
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
  const [operatorStartPrefill, setOperatorStartPrefill] = useState<
    Required<OperatorStartPrefill>
  >(startPrefillDefaults);
  const [isReviewingStartInfo, setIsReviewingStartInfo] = useState(false);
  const [hasStartedTest, setHasStartedTest] = useState(false);
  const [isStartingTest, setIsStartingTest] = useState(false);
  const [startError, setStartError] = useState("");
  const [stageIndex, setStageIndex] = useState(1);
  const batteryConfig = BATTERY_STAGE_CONFIG[activeBattery];
  const totalStages = batteryConfig.stages.length;
  const { stage: currentStage, isActive } = useAdTestStage(stageIndex, totalStages);
  const [pendingAudioBlob, setPendingAudioBlob] = useState<Blob | null>(null);
  const [pendingAudioInteractionMode, setPendingAudioInteractionMode] = useState<string | null>(null);
  const [pendingTranscriptText, setPendingTranscriptText] = useState<string | null>(null);
  const [pendingTranscriptSource, setPendingTranscriptSource] = useState<
    AdTestAudioReadyOptions["transcriptSource"] | null
  >(null);
  const [pendingSegmentMeta, setPendingSegmentMeta] = useState<AdTestAudioReadyOptions["_segmentMeta"]>(undefined);
  const [serialSevensDirective, setSerialSevensDirective] = useState<{
    token: number;
    action: "replay_guidance" | "continue_listening" | "complete" | "give_up";
    heardNumbers: number[];
    transcript: string;
  } | null>(null);
  const advanceOnStreamDoneRef = useRef(false);
  const stageTransitionLockRef = useRef(false);
  const debugSkipTargetStageRef = useRef<number | null>(null);
  const stageSuccessfulAudioCountRef = useRef<Record<number, number>>({});
  const stageTimerRef = useRef<number | null>(null);
  const stageIntroTimerRef = useRef<number | null>(null);
  const deferredAdvanceTimerRef = useRef<number | null>(null);
  const stageActivityGenerationRef = useRef(0);
  const pendingAudioActivityRef = useRef<number | null>(null);
  const routeLeavingRef = useRef(false);
  const mocaLocalSelectionActiveRef = useRef(false);
  const backgroundSubmitControllersRef = useRef(
    new Set<AbortController>()
  );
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
  const [llmDialogueOpen, setLlmDialogueOpen] = useState(false);
  const [llmDialogueStage, setLlmDialogueStage] = useState<LlmDialogueStage>(8);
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
  const intakeDraftStorageKey = getIntakeDraftStorageKey(currentUser?.id);

  useEffect(() => {
    warmAdTestStageResultTransport();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setIntakeHydrated(false);
    setPatientId(selfAssessmentPatientId);
    let draft: Partial<IntakeDraft> = {};
    try {
      const raw = intakeDraftStorageKey
        ? localStorage.getItem(intakeDraftStorageKey)
        : null;
      if (raw) {
        draft = JSON.parse(raw) as Partial<IntakeDraft>;
      }
    } catch {
      if (intakeDraftStorageKey) {
        localStorage.removeItem(intakeDraftStorageKey);
      }
    }

    void (async () => {
      let prefill = startPrefillDefaults;
      if (currentUser?.id) {
        try {
          prefill = normalizeOperatorStartPrefill(await getOperatorStartPrefill());
        } catch {
          // Keep the system defaults available when a saved preference cannot load.
        }
      }
      if (cancelled) return;

      setOperatorStartPrefill(prefill);
      setPatientId(selfAssessmentPatientId);
      const draftMetadata =
        draft.metadata && typeof draft.metadata === "object"
          ? omitOperatorStartPrefill(draft.metadata)
          : {};
      setStartMetadata(
        applyOperatorStartPrefill(
          { ...EMPTY_START_METADATA, ...draftMetadata },
          prefill
        )
      );
      setIntakeHydrated(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [
    currentUser?.id,
    intakeDraftStorageKey,
    isSelfAssessmentUser,
    selfAssessmentPatientId,
    startPrefillDefaults,
  ]);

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
  }, [isTopbarCollapsed]);

  useEffect(() => {
    if (!intakeHydrated || !intakeDraftStorageKey) return;
    const draft: IntakeDraft = {
      metadata: omitOperatorStartPrefill(startMetadata),
    };
    localStorage.setItem(intakeDraftStorageKey, JSON.stringify(draft));
  }, [intakeDraftStorageKey, intakeHydrated, startMetadata]);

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

  const clearMocaPageTimers = useCallback(() => {
    if (stageTimerRef.current != null) {
      window.clearTimeout(stageTimerRef.current);
      stageTimerRef.current = null;
    }
    if (stageIntroTimerRef.current != null) {
      window.clearTimeout(stageIntroTimerRef.current);
      stageIntroTimerRef.current = null;
    }
    if (deferredAdvanceTimerRef.current != null) {
      window.clearTimeout(deferredAdvanceTimerRef.current);
      deferredAdvanceTimerRef.current = null;
    }
  }, []);

  const handleMocaBeforeNavigate = useCallback(async () => {
    if (!import.meta.env.DEV) return;

    stageTransitionLockRef.current = true;
    stageActivityGenerationRef.current += 1;
    pendingAudioActivityRef.current = null;
    abortMocaNavigationRequests(backgroundSubmitControllersRef.current);
    clearMocaPageTimers();
    advanceOnStreamDoneRef.current = false;
    setWaitingStageAdvanceByTimeout(false);
    setPendingAudioBlob(null);
    setPendingAudioInteractionMode(null);
    setPendingTranscriptText(null);
    setPendingTranscriptSource(null);
    setPendingSegmentMeta(undefined);
    setSerialSevensDirective(null);
    setAutoPlayAudioUrl("");
    setIsStageRecording(false);

    const failures: unknown[] = [];
    try {
      await discardMocaActivityBeforeNavigation();
    } catch (error) {
      failures.push(error);
    }
    try {
      await forceStopAllRecording();
    } catch (error) {
      failures.push(error);
    }

    setIsUploading(false);
    setPendingSince(null);
    setThinkingSeconds(0);
    setLastLatencySeconds(null);

    if (failures.length > 0) {
      stageTransitionLockRef.current = false;
      throw new AggregateError(
        failures,
        "Failed to discard the current MoCA activity before navigation."
      );
    }
  }, [clearMocaPageTimers, setAutoPlayAudioUrl]);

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
  const { dialogueByStage, appendDialogueEntry } = useLlmDialogue(currentSessionId);

  useEffect(() => {
    if (!hasStartedTest) return;
    const scopeKey = `${currentSessionId || "__local__"}:${activeBattery}:${currentStage}`;
    if (stageDialogScopeRef.current === scopeKey) return;
    stageDialogScopeRef.current = scopeKey;
    setMessages([]);
    setAutoPlayAudioUrl("");
  }, [
    activeBattery,
    currentSessionId,
    currentStage,
    hasStartedTest,
    setAutoPlayAudioUrl,
    setMessages,
  ]);

  const finalizeAdTestAudioTurn = useCallback(
    (shouldAdvanceStage: boolean) => {
      pendingAudioActivityRef.current = null;
      const stage = currentStageRef.current;
      const successCount = (stageSuccessfulAudioCountRef.current[stage] || 0) + 1;
      stageSuccessfulAudioCountRef.current[stage] = successCount;
      setSerialSevensDirective(null);
      if (shouldAdvanceStage) {
        setStageIndex((current) => current + 1);
        setPendingAudioBlob(null);
        setPendingAudioInteractionMode(null);
        return;
      }
      const minTurns = batteryConfig.autoAdvanceMinAudio[stage];
      if (typeof minTurns === "number" && successCount >= minTurns) {
        setStageIndex((current) => (current < totalStages ? current + 1 : current));
      }
      setPendingAudioBlob(null);
      setPendingAudioInteractionMode(null);
    },
    [batteryConfig.autoAdvanceMinAudio, totalStages]
  );

  const handleAdTestStreamDone = useCallback(
    (event?: Extract<StreamEvent, { type: "done" }>) => {
      // 切题锁持有期间，忽略所有 SSE 响应，防止旧录音回调触发新轮次启动
      if (
        stageTransitionLockRef.current ||
        pendingAudioActivityRef.current !== stageActivityGenerationRef.current
      ) {
        return;
      }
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
    if (
      stageTransitionLockRef.current ||
      pendingAudioActivityRef.current !== stageActivityGenerationRef.current
    ) {
      return;
    }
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
    setPendingTranscriptSource(null);
    pendingAudioActivityRef.current = null;
  }, [pendingAudioInteractionMode]);

  const handleStageComplete = useCallback(async () => {
    if (stageTransitionLockRef.current) return;
    stageTransitionLockRef.current = true;
    stageActivityGenerationRef.current += 1;
    pendingAudioActivityRef.current = null;
    try {
      // 提前清空 pending 状态，防止切题期间 SSE 回调误判 isSerialTurn
      setPendingAudioBlob(null);
      setPendingAudioInteractionMode(null);
      await stopStagePlayback();
      setWaitingStageAdvanceByTimeout(false);
      setStageIndex((current) => current + 1);
    } finally {
      stageTransitionLockRef.current = false;
    }
  }, [stopStagePlayback]);

  const handleDebugSkipCurrentQuestion = useCallback(async () => {
    if (!import.meta.env.DEV || stageTransitionLockRef.current) return;
    const stage = currentStageRef.current;
    if (stage > totalStages) return;
    stageTransitionLockRef.current = true;
    stageActivityGenerationRef.current += 1;
    pendingAudioActivityRef.current = null;
    clearMocaPageTimers();
    try {
      await requestDebugPauseRecording();
      stopExclusiveAudioPlayback();
      await forceStopAllRecording();
      setPendingAudioBlob(null);
      setPendingAudioInteractionMode(null);
      setPendingTranscriptText(null);
      setPendingTranscriptSource(null);
      setPendingSegmentMeta(undefined);
      setSerialSevensDirective(null);
      setAutoPlayAudioUrl("");
      setIsStageRecording(false);
      setWaitingStageAdvanceByTimeout(false);
      debugSkipTargetStageRef.current = stage + 1;
      setStageIndex(stage + 1);
    } catch {
      stageTransitionLockRef.current = false;
    }
  }, [clearMocaPageTimers, setAutoPlayAudioUrl, totalStages]);

  const handleAudioReady = useCallback(async (
    audioBlob: Blob,
    options?: AdTestAudioReadyOptions
  ) => {
    if (stageTransitionLockRef.current) return;
    const activityGeneration = stageActivityGenerationRef.current;
    const shouldAdvanceStage = Boolean(options?.shouldAdvanceStage);
    const advanceImmediately = Boolean(options?.advanceImmediately);
    const skipAudioUpload = Boolean(options?.skipAudioUpload);
    const interactionMode = options?.interactionMode || null;
    const transcriptText = options?.transcriptText ?? null;
    const transcriptSource = options?.transcriptSource || null;
    const submissionMeta = options?._submissionMeta || null;
    const segmentMeta = options?._segmentMeta || null;
    const stageAtSubmission = currentStageRef.current as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11;

    if (advanceImmediately) {
      stageTransitionLockRef.current = true;
      try {
        advanceOnStreamDoneRef.current = false;
        setPendingAudioBlob(null);
        setPendingAudioInteractionMode(null);
        setPendingTranscriptText(null);
        setPendingTranscriptSource(null);
        setPendingSegmentMeta(undefined);
        await stopStagePlayback();
        if (
          activityGeneration !== stageActivityGenerationRef.current
        ) {
          return;
        }
        finalizeAdTestAudioTurn(shouldAdvanceStage);
        setPendingAudioInteractionMode(null);

      if (skipAudioUpload) {
        setBackendStatus(`Backend: stage ${stageAtSubmission} handled by custom flow`);
        setPendingAudioBlob(null);
        setPendingAudioInteractionMode(null);
        setPendingTranscriptText(null);
        setPendingTranscriptSource(null);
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
      const backgroundController = new AbortController();
      backgroundSubmitControllersRef.current.add(backgroundController);
      void submitAdTestAudioInBackground({
        audio: audioBlob,
        sessionId: currentSessionId || undefined,
        promptMode: "screening",
        systemPromptOverride: screeningPrompt,
        stage: stageAtSubmission,
        interactionMode: interactionMode || undefined,
        transcriptText: transcriptText || undefined,
        transcriptSource: transcriptSource || undefined,
        submissionMeta: submissionMeta ?? undefined,
        segmentMeta: segmentMeta ?? undefined,
        signal: backgroundController.signal,
      }).then(() => {
        if (activityGeneration !== stageActivityGenerationRef.current) return;
        setBackendStatus(`Backend: stage ${stageAtSubmission} audio processed in background`);
      }).catch((error: unknown) => {
        if (backgroundController.signal.aborted) return;
        if (activityGeneration !== stageActivityGenerationRef.current) return;
        setBackendStatus(
          `Backend: stage ${stageAtSubmission} background processing failed ❌ ${getErrorMessage(error, "未知错误")}`
        );
      }).finally(() => {
        backgroundSubmitControllersRef.current.delete(
          backgroundController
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
      if (deferredAdvanceTimerRef.current != null) {
        window.clearTimeout(deferredAdvanceTimerRef.current);
      }
      deferredAdvanceTimerRef.current = window.setTimeout(() => {
        deferredAdvanceTimerRef.current = null;
        if (activityGeneration !== stageActivityGenerationRef.current) return;
        finalizeAdTestAudioTurn(shouldAdvanceStage);
      }, 120);
      return;
    }

    setPendingAudioInteractionMode(interactionMode);
    setPendingTranscriptText(transcriptText);
    setPendingTranscriptSource(transcriptSource);
    setPendingSegmentMeta(segmentMeta ?? undefined);
    pendingAudioActivityRef.current = activityGeneration;
    setPendingAudioBlob(audioBlob);
  }, [currentSessionId, finalizeAdTestAudioTurn, screeningPrompt, stopStagePlayback]);

  const resetAdTestViewState = useCallback(() => {
    cleanupAudioUrls(messages);
    resetSessionState();
    resetTtsPlayback();
    textInputSetterRef.current("");
    setAutoPlayAudioUrl("");
    setPendingAudioBlob(null);
    setPendingAudioInteractionMode(null);
    setPendingTranscriptText(null);
    setPendingTranscriptSource(null);
    setPendingSegmentMeta(undefined);
    pendingAudioActivityRef.current = null;
    stageActivityGenerationRef.current += 1;
    abortMocaNavigationRequests(backgroundSubmitControllersRef.current);
    setSerialSevensDirective(null);
    setStageIndex(1);
    stageSuccessfulAudioCountRef.current = {};
    stageDialogScopeRef.current = "";
    setIsStageRecording(false);
    setWaitingStageAdvanceByTimeout(false);
    clearMocaPageTimers();
    setIsUploading(false);
    setIsHydratingSession(false);
    setPendingSince(null);
    setThinkingSeconds(0);
    setLastLatencySeconds(null);
  }, [
    messages,
    clearMocaPageTimers,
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
    canUseAudioChat,
    promptMode: "screening",
    systemPromptOverride: screeningPrompt,
    stage: currentStage,
    interactionMode: pendingAudioInteractionMode || undefined,
    transcriptText: pendingTranscriptText,
    transcriptSource: pendingTranscriptSource,
    segmentMeta: pendingSegmentMeta,
    onStreamDone: handleAdTestStreamDone,
    onStreamError: handleAdTestStreamError,
    setCurrentSessionPromptMode,
    setCurrentSessionUnansweredCount,
    enableMocaNavigationDiscard:
      import.meta.env.DEV &&
      hasStartedTest &&
      isActive &&
      activeBattery === "moca-8.3-mandarin",
  });

  const handleLogout = useCallback(() => {
    routeLeavingRef.current = true;
    onLogout?.();
    void stopStagePlayback();
    resetAdTestViewState();
    resetTopbarViewport();
    setPatientId(selfAssessmentPatientId);
    setStartMetadata(buildResetStartMetadata(operatorStartPrefill));
    setActiveBattery(AD_TEST_BATTERY_CURRENT);
    setIsReviewingStartInfo(false);
    setHasStartedTest(false);
    setIsTopbarCollapsed(false);
    setIsStartingTest(false);
    setStartError("");
    setBackendStatus("Backend: signed out");
  }, [
    onLogout,
    operatorStartPrefill,
    resetAdTestViewState,
    resetTopbarViewport,
    selfAssessmentPatientId,
    stopStagePlayback,
  ]);

  const handleOpenStartReview = useCallback(() => {
    const trimmedPatientId = patientId.trim();
    if (!trimmedPatientId || isStartingTest) return;
    const metadataError = getMocaStartMetadataError(startMetadata);
    if (metadataError) {
      setStartError(metadataError);
      return;
    }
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
    startMetadata,
  ]);

  const handleExitToStart = useCallback(() => {
    routeLeavingRef.current = true;
    void stopStagePlayback();
    resetAdTestViewState();
    resetTopbarViewport();
    setPatientId(selfAssessmentPatientId);
    setStartMetadata(buildResetStartMetadata(operatorStartPrefill));
    setActiveBattery(AD_TEST_BATTERY_CURRENT);
    setIsReviewingStartInfo(false);
    setHasStartedTest(false);
    setIsStartingTest(false);
    setStartError("");
    navigate("/ad-test");
  }, [
    navigate,
    operatorStartPrefill,
    resetAdTestViewState,
    resetTopbarViewport,
    selfAssessmentPatientId,
    stopStagePlayback,
  ]);

  const startTestSession = useCallback(async (
    nextPatientId: string,
    metadataOverride?: StartAdTestSessionMetadata
  ) => {
    const trimmedPatientId = nextPatientId.trim();
    if (!trimmedPatientId || isStartingTest) return;
    const nextMetadata = metadataOverride ?? startMetadata;
    const metadataError = getMocaStartMetadataError(nextMetadata);
    if (metadataError) {
      setStartError(metadataError);
      return;
    }

    setIsStartingTest(true);
    routeLeavingRef.current = false;
    setStartError("");
    setPatientId(trimmedPatientId);

    try {
      const session = await startAdTestSession(trimmedPatientId, nextMetadata);
      setOperatorStartPrefill(normalizeOperatorStartPrefill(nextMetadata));
      const nextBattery =
        (nextMetadata.testBattery as TestBattery) || AD_TEST_BATTERY_CURRENT;

      await stopStagePlayback();
      resetAdTestViewState();
      resetTopbarViewport();
      setActiveBattery(nextBattery);
      setStageIndex(1);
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
      routeLeavingRef.current = false;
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
    setOperatorStartPrefill,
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

  const handlePromptModeChange = useCallback(
    (nextMode: "screening" | "companion") => {
      if (nextMode === "screening") return;
      routeLeavingRef.current = true;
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
      hasStartedTest &&
        activeBattery === "moca-8.3-mandarin" &&
        currentStage >= 1 &&
        currentStage <= 3;

    document.body.dataset.hideCompatibilityBanners = shouldHideCompatibilityBanners
      ? "true"
      : "false";

    return () => {
      document.body.dataset.hideCompatibilityBanners = "false";
    };
  }, [activeBattery, currentStage, hasStartedTest]);

  useEffect(() => {
    currentStageRef.current = currentStage;
    if (debugSkipTargetStageRef.current === stageIndex) {
      debugSkipTargetStageRef.current = null;
      stageTransitionLockRef.current = false;
    }
  }, [currentStage, stageIndex]);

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
    if (
      import.meta.env.DEV &&
      activeBattery === "moca-8.3-mandarin" &&
      mocaLocalSelectionActiveRef.current
    ) {
      return;
    }
    setWaitingStageAdvanceByTimeout(false);
    if (stageTimerRef.current != null) {
      window.clearTimeout(stageTimerRef.current);
      stageTimerRef.current = null;
    }
    const limitSec = batteryConfig.timeLimits[currentStage];
    if (!limitSec) return;
    const activityGeneration = stageActivityGenerationRef.current;
    stageTimerRef.current = window.setTimeout(() => {
      stageTimerRef.current = null;
      if (
        activityGeneration !== stageActivityGenerationRef.current ||
        stageTransitionLockRef.current ||
        (import.meta.env.DEV &&
          mocaLocalSelectionActiveRef.current)
      ) {
        return;
      }
      setWaitingStageAdvanceByTimeout(true);
    }, limitSec * 1000);

    return () => {
      if (stageTimerRef.current != null) {
        window.clearTimeout(stageTimerRef.current);
        stageTimerRef.current = null;
      }
    };
  }, [
    activeBattery,
    batteryConfig.timeLimits,
    currentStage,
    hasStartedTest,
    isActive,
  ]);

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
    if (
      import.meta.env.DEV &&
      activeBattery === "moca-8.3-mandarin" &&
      mocaLocalSelectionActiveRef.current
    ) {
      return;
    }
    if (stageHasManagedPromptAudio(activeBattery, currentStage)) return;
    const text = batteryConfig.fixedStageText[currentStage];
    if (!text) return;

    const messageId = uid();
    let cancelled = false;
    const activityGeneration = stageActivityGenerationRef.current;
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
      if (
        cancelled ||
        activityGeneration !== stageActivityGenerationRef.current ||
        !resolvedAudioUrl
      ) {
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
      if (stageIntroTimerRef.current != null) {
        window.clearTimeout(stageIntroTimerRef.current);
      }
      const timerId = window.setTimeout(() => {
        if (stageIntroTimerRef.current === timerId) {
          stageIntroTimerRef.current = null;
        }
        if (
          cancelled ||
          activityGeneration !== stageActivityGenerationRef.current ||
          stageTransitionLockRef.current
        ) {
          return;
        }
        setAutoPlayAudioUrl(resolvedAudioUrl);
      }, remainingDelayMs);
      stageIntroTimerRef.current = timerId;
      setBackendStatus(`Backend: fixed stage ${currentStage} intro ready`);
    })();

    return () => {
      cancelled = true;
      if (stageIntroTimerRef.current != null) {
        window.clearTimeout(stageIntroTimerRef.current);
        stageIntroTimerRef.current = null;
      }
    };
  }, [activeBattery, batteryConfig.fixedStageAudio, batteryConfig.fixedStageText, currentSessionId, currentStage, hasStartedTest, setAutoPlayAudioUrl, setBackendStatus, setMessages]);

  const currentStageMeta = batteryConfig.stages[currentStage - 1];
  const progressPct = Math.min(100, Math.max(0, ((currentStage - 1) / totalStages) * 100));
  const renderAdTestContainer = (
    localNavigation?: MocaLocalNavigationRenderContext
  ) => {
    const renderedStage = currentStage;
    const renderedActivity = stageActivityGenerationRef.current;
    return (
      <AdTestContainer
        key={`${activeBattery}-${currentStage}`}
        battery={activeBattery}
        stage={currentStage}
        isActive={isActive}
        autoPlayAudioUrl={autoPlayAudioUrl}
        onAutoPlayHandled={() => {
          if (
            stageTransitionLockRef.current ||
            renderedActivity !== stageActivityGenerationRef.current
          ) {
            return;
          }
          setAutoPlayAudioUrl("");
        }}
        onAudioReady={(audioBlob, options) => {
          if (
            stageTransitionLockRef.current ||
            renderedStage !== currentStageRef.current ||
            renderedActivity !== stageActivityGenerationRef.current
          ) {
            return;
          }
          return handleAudioReady(audioBlob, options);
        }}
        onStageComplete={() => {
          if (
            stageTransitionLockRef.current ||
            renderedStage !== currentStageRef.current ||
            renderedActivity !== stageActivityGenerationRef.current
          ) {
            return;
          }
          return handleStageComplete();
        }}
        onRecordingStateChange={(state) => {
          if (
            renderedActivity !== stageActivityGenerationRef.current
          ) {
            return;
          }
          setIsStageRecording(state.isRecording);
        }}
        disabled={isUploading || isHydratingSession}
        serialSevensDirective={serialSevensDirective}
        onLlmDialogueEntry={(entry) => {
          if (
            stageTransitionLockRef.current ||
            renderedActivity !== stageActivityGenerationRef.current
          ) {
            return;
          }
          appendDialogueEntry(entry);
        }}
        localNavigationSelection={localNavigation?.selection}
        onMocaUnitChange={
          localNavigation
            ? (unitId) => {
                if (
                  stageTransitionLockRef.current ||
                  renderedActivity !== stageActivityGenerationRef.current
                ) {
                  return;
                }
                localNavigation.onMocaUnitChange(unitId);
              }
            : undefined
        }
        onMocaDrawingSaved={
          localNavigation
            ? (unitId, artifact) => {
                if (
                  stageTransitionLockRef.current ||
                  renderedActivity !== stageActivityGenerationRef.current
                ) {
                  return;
                }
                localNavigation.onDrawingSaved(unitId, artifact);
              }
            : undefined
        }
        onMocaLocalUnitComplete={
          localNavigation
            ? (unitId) => {
                if (
                  stageTransitionLockRef.current ||
                  renderedActivity !== stageActivityGenerationRef.current
                ) {
                  return;
                }
                localNavigation.onLocalUnitComplete(unitId);
              }
            : undefined
        }
        onNavigationBlockingChange={
          localNavigation?.onNavigationBlockingChange
        }
        mocaLocalNavigationIsolation={Boolean(localNavigation)}
      />
    );
  };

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
              ? () => {
                  routeLeavingRef.current = true;
                  navigate("/screening-admin");
                }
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
                  {SHOW_MOCA_DEBUG_SKIP ? (
                    <button
                      type="button"
                      className="ad-test-dev-skip-button"
                      disabled={isUploading || isHydratingSession}
                      onClick={() => {
                        void handleDebugSkipCurrentQuestion();
                      }}
                    >
                      {currentStage < totalStages ? "Dev 跳过本题" : "Dev 完成筛查"}
                    </button>
                  ) : null}
                  {canViewLlmDialogue &&
                  activeBattery === "moca-8.3-mandarin" &&
                  currentStage >= 8 ? (
                    <button
                      type="button"
                      className="ad-test-dialogue-button rounded-full border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
                      onClick={() => {
                        setLlmDialogueStage(currentStage as LlmDialogueStage);
                        setLlmDialogueOpen(true);
                      }}
                    >
                      对话记录
                    </button>
                  ) : null}
                  <div className="ad-test-stage-count hidden" aria-hidden="true">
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

            {import.meta.env.DEV &&
            hasStartedTest &&
            isActive &&
            activeBattery === "moca-8.3-mandarin" ? (
              <MocaLocalKeyboardNavigationBoundary
                stage={currentStage}
                beforeNavigate={handleMocaBeforeNavigate}
                onStageChange={(stage) => setStageIndex(stage)}
                onTargetMounted={() => {
                  stageTransitionLockRef.current = false;
                }}
                isBlocked={() =>
                  stageTransitionLockRef.current ||
                  isHydratingSession ||
                  isStartingTest ||
                  routeLeavingRef.current
                }
                onSelectionModeChange={(active) => {
                  mocaLocalSelectionActiveRef.current = active;
                }}
              >
                {(localNavigation) =>
                  renderAdTestContainer(localNavigation)
                }
              </MocaLocalKeyboardNavigationBoundary>
            ) : (
              renderAdTestContainer()
            )}

            {canViewLlmDialogue ? (
              <MocaLlmDialogueDrawer
                dialogueByStage={dialogueByStage}
                open={llmDialogueOpen}
                selectedStage={llmDialogueStage}
                onSelectedStageChange={setLlmDialogueStage}
                onClose={() => setLlmDialogueOpen(false)}
              />
            ) : null}

          </>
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
                    !startMetadata.consentRecording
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
                  <p>
                    {isSelfAssessmentUser
                      ? "系统将使用本账号的专属受试者 ID 开始认知筛查。"
                      : "请输入受试者 ID，系统将开始认知筛查。"}
                  </p>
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
                  受试者 ID
                </label>
                <input
                  id="ad-test-patient-id"
                  type="text"
                  value={patientId}
                  readOnly={isSelfAssessmentUser}
                  onChange={(event) => {
                    setPatientId(event.target.value);
                    if (startError) {
                      setStartError("");
                    }
                  }}
                  placeholder={
                    isSelfAssessmentUser ? "系统自动分配的受试者 ID" : "请输入受试者编号"
                  }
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
