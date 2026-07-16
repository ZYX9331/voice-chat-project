import {
  LLM_DIALOGUE_STAGES,
  type LlmDialogueByStage,
  type LlmDialogueSpeaker,
  type LlmDialogueStage,
} from "@features/ad-test/types/llmDialogue";

type Props = {
  dialogueByStage: LlmDialogueByStage;
  open: boolean;
  selectedStage: LlmDialogueStage;
  onSelectedStageChange: (stage: LlmDialogueStage) => void;
  onClose: () => void;
};

const STAGE_LABELS: Record<LlmDialogueStage, string> = {
  8: "第 8 题 · 词语流畅性",
  9: "第 9 题 · 抽象",
  10: "第 10 题 · 延迟回忆",
  11: "第 11 题 · 定向",
};

const SPEAKER_LABELS: Record<LlmDialogueSpeaker, string> = {
  examiner: "考官提示",
  participant: "受试者转写",
  system: "流程状态",
};

const SPEAKER_STYLES: Record<LlmDialogueSpeaker, string> = {
  examiner: "border-emerald-100 bg-emerald-50 text-emerald-950",
  participant: "border-slate-200 bg-white text-slate-900",
  system: "border-amber-100 bg-amber-50 text-amber-900",
};

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function MocaLlmDialogueDrawer({
  dialogueByStage,
  open,
  selectedStage,
  onSelectedStageChange,
  onClose,
}: Props) {
  if (!open) return null;

  const entries = dialogueByStage[selectedStage];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/30 p-3 sm:p-5"
      role="presentation"
      onMouseDown={onClose}
    >
      <aside
        aria-label="LLM 题目对话记录"
        aria-modal="true"
        className="flex h-full w-full max-w-xl flex-col rounded-[1.75rem] bg-[#fcfbf8] shadow-2xl"
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-5">
          <div>
            <p className="text-xs font-semibold tracking-[0.18em] text-emerald-700">操作记录</p>
            <h2 className="mt-1 text-xl font-semibold text-slate-900">LLM 题目对话记录</h2>
            <p className="mt-1 text-sm leading-6 text-slate-500">
              按题目隔离展示，不参与后续题目的上下文或评分。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭对话记录"
            className="rounded-full border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100"
            onClick={onClose}
          >
            关闭
          </button>
        </header>

        <div className="flex gap-2 overflow-x-auto border-b border-slate-200 px-4 py-3">
          {LLM_DIALOGUE_STAGES.map((stage) => (
            <button
              key={stage}
              type="button"
              className={`whitespace-nowrap rounded-full px-3 py-2 text-sm font-semibold transition ${
                selectedStage === stage
                  ? "bg-slate-900 text-white"
                  : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"
              }`}
              onClick={() => onSelectedStageChange(stage)}
            >
              {STAGE_LABELS[stage]}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {entries.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-5 text-sm leading-6 text-slate-500">
              本题尚未产生可展示的对话记录。
            </p>
          ) : (
            <ol className="space-y-3">
              {entries.map((entry) => (
                <li
                  key={entry.id}
                  className={`rounded-2xl border px-4 py-3 ${SPEAKER_STYLES[entry.speaker]}`}
                >
                  <div className="flex items-center justify-between gap-3 text-xs font-semibold">
                    <span>{SPEAKER_LABELS[entry.speaker]}</span>
                    <time className="font-normal opacity-70">{formatTime(entry.createdAt)}</time>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{entry.content}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      </aside>
    </div>
  );
}
