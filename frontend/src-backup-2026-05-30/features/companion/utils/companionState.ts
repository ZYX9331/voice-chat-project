export type CompanionStatus = {
  enabled: boolean;
  muted: boolean;
  pausedByUnanswered: boolean;
  coolingDown: boolean;
  eligible: boolean;
};

const DEFAULT_COOLDOWN_SEC = 180;
const DEFAULT_MAX_UNANSWERED = 2;

function parseIso(value?: string) {
  if (!value) return null;
  const ts = Date.parse(value);
  return Number.isNaN(ts) ? null : ts;
}

export function deriveCompanionStatus(opts: {
  isCompanion: boolean;
  initiativeEnabled: boolean;
  initiativeMuted?: boolean | null;
  unansweredCount?: number | null;
  lastInitiativeAt?: string;
  cooldownSec?: number;
  maxUnanswered?: number;
  nowMs?: number;
}): CompanionStatus {
  const {
    isCompanion,
    initiativeEnabled,
    initiativeMuted,
    unansweredCount,
    lastInitiativeAt,
    cooldownSec = DEFAULT_COOLDOWN_SEC,
    maxUnanswered = DEFAULT_MAX_UNANSWERED,
    nowMs = Date.now(),
  } = opts;

  const muted = initiativeMuted === true;
  const pausedByUnanswered = (unansweredCount ?? 0) >= maxUnanswered;
  const lastTs = parseIso(lastInitiativeAt);
  const coolingDown =
    lastTs != null && nowMs - lastTs < cooldownSec * 1000;

  const enabled = Boolean(isCompanion && initiativeEnabled);
  const eligible = enabled && !muted && !pausedByUnanswered && !coolingDown;

  return {
    enabled,
    muted,
    pausedByUnanswered,
    coolingDown,
    eligible,
  };
}

export function getInitiativeStatusLabel(status: CompanionStatus) {
  if (status.muted) return "本会话已静音主动陪聊";
  if (status.pausedByUnanswered) return "本会话主动陪聊已暂停";
  if (status.coolingDown) return "本会话主动陪聊冷却中";
  if (status.enabled) return "主动陪聊已开启";
  return "主动陪聊已关闭";
}

export function shouldShowRestoreInitiative(status: CompanionStatus) {
  return status.muted || status.pausedByUnanswered;
}
