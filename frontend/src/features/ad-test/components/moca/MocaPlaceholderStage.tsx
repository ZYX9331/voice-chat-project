import { completeAdTestStage } from "@features/ad-test/api/adTestApi";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import type { TestStage } from "@features/ad-test/types/adTest";
import { useState } from "react";

type MocaPlaceholderStageProps = {
  stage: TestStage;
  title: string;
  description: string;
  cards: string[];
  onStageComplete: () => void;
  disabled?: boolean;
};

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export default function MocaPlaceholderStage({
  stage,
  title,
  description,
  cards,
  onStageComplete,
  disabled = false,
}: MocaPlaceholderStageProps) {
  const [isAdvancing, setIsAdvancing] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function handleContinue() {
    if (disabled || isAdvancing) return;
    setIsAdvancing(true);
    setErrorMessage("");
    try {
      await completeAdTestStage(stage);
      onStageComplete();
    } catch (error: unknown) {
      setErrorMessage(getErrorMessage(error, "进入下一题失败，请稍后重试。"));
    } finally {
      setIsAdvancing(false);
    }
  }

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={description}
      footer={
        <div className="space-y-3">
          {errorMessage ? (
            <div className="rounded-[1.25rem] border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-700">
              {errorMessage}
            </div>
          ) : null}
          <button
            type="button"
            className="mx-auto flex h-14 w-[70vw] min-w-[18rem] max-w-4xl items-center justify-center rounded-full bg-slate-900 px-6 text-lg font-semibold text-slate-50 shadow-sm transition-colors duration-150 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => {
              void handleContinue();
            }}
            disabled={disabled || isAdvancing}
          >
            {isAdvancing ? "进入中..." : "继续到下一题"}
          </button>
        </div>
      }
    >
      <div className="rounded-[1.75rem] border border-slate-200 bg-white px-6 py-5 shadow-sm">
        <div className="text-sm font-medium uppercase tracking-[0.18em] text-slate-400">
          阶段结构
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {cards.map((card) => (
            <div
              key={card}
              className="rounded-[1.25rem] border border-slate-200 bg-slate-50 px-4 py-4 text-base font-medium text-slate-700"
            >
              {card}
            </div>
          ))}
        </div>
      </div>
    </MocaStageFrame>
  );
}
