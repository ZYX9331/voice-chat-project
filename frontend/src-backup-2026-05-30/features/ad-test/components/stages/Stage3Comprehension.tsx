import { useEffect, useMemo, useRef, useState } from "react";
import {
  completeAdTestStage,
  fetchStage3Snapshot,
  reportClick,
} from "@features/ad-test/api/adTestApi";
import type {
  Stage3DigitSpanTrial,
  Stage3SerialSevensTask,
  Stage3Snapshot,
  Stage3VigilanceTask,
} from "@features/ad-test/types/adTest";

type Stage3ComprehensionProps = {
  onStageComplete: () => void;
  disabled?: boolean;
};

type Stage3Step = "forward" | "backward" | "vigilance" | "serial7";

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function speakDigits(digits: number[]) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(digits.join(" "));
    utterance.lang = "zh-CN";
    utterance.rate = 0.75;
    window.speechSynthesis.speak(utterance);
  } catch {
    // ignore browser TTS issues
  }
}

function DigitInputPad({
  value,
  onAppend,
  onDelete,
  onClear,
  disabled,
}: {
  value: number[];
  onAppend: (digit: number) => void;
  onDelete: () => void;
  onClear: () => void;
  disabled: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 text-center shadow-sm">
        <div className="text-sm font-medium text-slate-500">当前输入</div>
        <div className="mt-2 min-h-[2.5rem] text-3xl font-semibold tracking-[0.35em] text-slate-900">
          {value.length ? value.join(" ") : "—"}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((digit) => (
          <button
            key={digit}
            type="button"
            className="rounded-[1.25rem] border border-slate-200 bg-white px-4 py-4 text-2xl font-semibold shadow-sm hover:border-slate-400 disabled:cursor-default disabled:opacity-60"
            disabled={disabled}
            onClick={() => onAppend(digit)}
          >
            {digit}
          </button>
        ))}
        <button
          type="button"
          className="rounded-[1.25rem] border border-slate-200 bg-white px-4 py-4 text-lg font-semibold shadow-sm hover:border-slate-400 disabled:cursor-default disabled:opacity-60"
          disabled={disabled}
          onClick={onClear}
        >
          清空
        </button>
        <button
          type="button"
          className="rounded-[1.25rem] border border-slate-200 bg-white px-4 py-4 text-2xl font-semibold shadow-sm hover:border-slate-400 disabled:cursor-default disabled:opacity-60"
          disabled={disabled}
          onClick={() => onAppend(0)}
        >
          0
        </button>
        <button
          type="button"
          className="rounded-[1.25rem] border border-slate-200 bg-white px-4 py-4 text-lg font-semibold shadow-sm hover:border-slate-400 disabled:cursor-default disabled:opacity-60"
          disabled={disabled}
          onClick={onDelete}
        >
          删除
        </button>
      </div>
    </div>
  );
}

function SerialSevenList({
  task,
  answers,
}: {
  task: Stage3SerialSevensTask;
  answers: number[];
}) {
  return (
    <div className="rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 shadow-sm">
      <div className="text-sm font-medium text-slate-500">输入进度</div>
      <div className="mt-3 space-y-2">
        {task.expectedAnswers.map((_expected, index) => {
          const current = answers[index];
          const hint =
            index === 0
              ? `${task.startNumber} - 7 = ?`
              : `${answers[index - 1] ?? "上一个结果"} - 7 = ?`;
          return (
            <div
              key={`${task.id}-${index}`}
              className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3 text-base"
            >
              <span>{hint}</span>
              <strong>{typeof current === "number" ? current : "待输入"}</strong>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function Stage3Comprehension({
  onStageComplete,
  disabled = false,
}: Stage3ComprehensionProps) {
  const transitionTimerRef = useRef<number | null>(null);
  const vigilanceTimerRef = useRef<number | null>(null);
  const [snapshot, setSnapshot] = useState<Stage3Snapshot | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [step, setStep] = useState<Stage3Step>("forward");
  const [digitInput, setDigitInput] = useState<number[]>([]);
  const [hasPlayedForward, setHasPlayedForward] = useState(false);
  const [hasPlayedBackward, setHasPlayedBackward] = useState(false);
  const [currentVigilanceIndex, setCurrentVigilanceIndex] = useState<number | null>(null);
  const [selectedVigilanceIndices, setSelectedVigilanceIndices] = useState<number[]>([]);
  const [isVigilanceRunning, setIsVigilanceRunning] = useState(false);
  const [serialAnswers, setSerialAnswers] = useState<number[]>([]);
  const [serialCurrentDigits, setSerialCurrentDigits] = useState<number[]>([]);

  const forwardTrial =
    snapshot?.digitSpanTrials?.find((item) => item.id === "forward_digits") || null;
  const backwardTrial =
    snapshot?.digitSpanTrials?.find((item) => item.id === "backward_digits") || null;
  const vigilanceTask = snapshot?.vigilanceTask || null;
  const serialTask = snapshot?.serialSevensTask || null;

  useEffect(() => {
    let alive = true;
    void fetchStage3Snapshot()
      .then((payload) => {
        if (!alive) return;
        setSnapshot(payload.snapshot);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setErrorMessage(getErrorMessage(error, "第 3 阶段任务加载失败，请稍后重试。"));
      })
      .finally(() => {
        if (alive) setIsLoading(false);
      });

    return () => {
      alive = false;
      if (transitionTimerRef.current != null) {
        window.clearTimeout(transitionTimerRef.current);
      }
      if (vigilanceTimerRef.current != null) {
        window.clearTimeout(vigilanceTimerRef.current);
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const stepTitle = useMemo(() => {
    if (step === "forward") return "第三阶段 · 数字正背";
    if (step === "backward") return "第三阶段 · 数字倒背";
    if (step === "vigilance") return "第三阶段 · 警觉性";
    return "第三阶段 · 连续减 7";
  }, [step]);

  function moveAfterShortPause(nextStep: Stage3Step | null) {
    transitionTimerRef.current = window.setTimeout(() => {
      setErrorMessage("");
      setDigitInput([]);
      if (nextStep) {
        setStep(nextStep);
      } else {
        onStageComplete();
      }
      transitionTimerRef.current = null;
    }, 450);
  }

  function replayTrial(trial: Stage3DigitSpanTrial | null, mode: "forward" | "backward") {
    if (!trial || disabled || isSubmitting) return;
    speakDigits(trial.promptDigits);
    if (mode === "forward") setHasPlayedForward(true);
    if (mode === "backward") setHasPlayedBackward(true);
  }

  async function submitDigitSpan(trial: Stage3DigitSpanTrial, nextStep: Stage3Step) {
    if (disabled || isSubmitting || digitInput.length === 0) return;
    setIsSubmitting(true);
    setErrorMessage("");
    try {
      await reportClick({
        clicked: `digit_span:${trial.id}:${digitInput.join(",")}`,
        stage: 3,
      });
      moveAfterShortPause(nextStep);
    } catch (error: unknown) {
      setErrorMessage(getErrorMessage(error, "提交失败，请稍后重试。"));
    } finally {
      setIsSubmitting(false);
    }
  }

  function runVigilanceSequence(task: Stage3VigilanceTask) {
    if (disabled || isSubmitting || isVigilanceRunning) return;
    setSelectedVigilanceIndices([]);
    setCurrentVigilanceIndex(null);
    setIsVigilanceRunning(true);
    speakDigits(task.promptDigits);

    let index = 0;
    const tick = () => {
      setCurrentVigilanceIndex(index);
      index += 1;
      if (index >= task.promptDigits.length) {
        vigilanceTimerRef.current = window.setTimeout(() => {
          setCurrentVigilanceIndex(null);
          setIsVigilanceRunning(false);
          vigilanceTimerRef.current = null;
        }, 850);
        return;
      }
      vigilanceTimerRef.current = window.setTimeout(tick, 1000);
    };
    tick();
  }

  function tapVigilance() {
    if (!isVigilanceRunning || currentVigilanceIndex == null) return;
    setSelectedVigilanceIndices((current) =>
      current.includes(currentVigilanceIndex) ? current : [...current, currentVigilanceIndex]
    );
  }

  async function submitVigilance() {
    if (!vigilanceTask || disabled || isSubmitting || isVigilanceRunning) return;
    setIsSubmitting(true);
    setErrorMessage("");
    try {
      await reportClick({
        clicked: `vigilance:${selectedVigilanceIndices.join(",")}`,
        stage: 3,
      });
      moveAfterShortPause("serial7");
    } catch (error: unknown) {
      setErrorMessage(getErrorMessage(error, "提交失败，请稍后重试。"));
    } finally {
      setIsSubmitting(false);
    }
  }

  function appendSerialDigit(digit: number) {
    setSerialCurrentDigits((current) => [...current, digit]);
  }

  function deleteSerialDigit() {
    setSerialCurrentDigits((current) => current.slice(0, -1));
  }

  function clearSerialDigit() {
    setSerialCurrentDigits([]);
  }

  function commitSerialAnswer() {
    if (!serialTask || serialCurrentDigits.length === 0) return;
    if (serialAnswers.length >= serialTask.expectedAnswers.length) return;
    const value = Number(serialCurrentDigits.join(""));
    setSerialAnswers((current) => [...current, value]);
    setSerialCurrentDigits([]);
  }

  async function submitSerialSevens() {
    if (!serialTask || disabled || isSubmitting || serialAnswers.length === 0) return;
    setIsSubmitting(true);
    setErrorMessage("");
    try {
      await reportClick({
        clicked: `serial7:${serialAnswers.join(",")}`,
        stage: 3,
      });
      await completeAdTestStage(3);
      moveAfterShortPause(null);
    } catch (error: unknown) {
      setErrorMessage(getErrorMessage(error, "提交失败，请稍后重试。"));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isLoading) {
    return (
      <section className="mx-auto flex min-h-0 flex-1 w-full max-w-4xl flex-col px-4 py-6">
        <div className="rounded-[1.75rem] border border-slate-200 bg-slate-50 px-6 py-5 text-base text-slate-600">
          正在加载第 3 阶段任务...
        </div>
      </section>
    );
  }

  if (!snapshot || !forwardTrial || !backwardTrial || !vigilanceTask || !serialTask) {
    return (
      <section className="mx-auto flex min-h-0 flex-1 w-full max-w-4xl flex-col px-4 py-6">
        <div className="rounded-[1.75rem] border border-rose-200 bg-rose-50 px-6 py-5 text-base text-rose-700">
          {errorMessage || "第 3 阶段任务不可用。"}
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto flex min-h-0 flex-1 w-full max-w-4xl flex-col px-4 py-6">
      <header className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">{stepTitle}</h2>
          <p className="mt-2 text-sm text-slate-600">
            这一阶段改为注意力和工作记忆任务，更接近 MoCA 的数字广度、警觉性和连续减 7。
          </p>
        </div>
        <div className="rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-600">
          {step === "forward" && "1 / 4"}
          {step === "backward" && "2 / 4"}
          {step === "vigilance" && "3 / 4"}
          {step === "serial7" && "4 / 4"}
        </div>
      </header>

      {step === "forward" || step === "backward" ? (
        <div className="space-y-5">
          <div className="rounded-[1.5rem] border border-slate-200 bg-white px-6 py-5 text-base leading-7 text-slate-800 shadow-sm">
            {(step === "forward" ? forwardTrial : backwardTrial).instruction}
          </div>
          <button
            type="button"
            className="rounded-[1.25rem] border border-slate-200 bg-slate-900 px-5 py-4 text-base font-semibold text-white shadow-sm disabled:cursor-default disabled:opacity-60"
            disabled={disabled || isSubmitting}
            onClick={() => replayTrial(step === "forward" ? forwardTrial : backwardTrial, step)}
          >
            {step === "forward"
              ? hasPlayedForward
                ? "重播数字"
                : "开始播放数字"
              : hasPlayedBackward
                ? "重播数字"
                : "开始播放数字"}
          </button>
          <DigitInputPad
            value={digitInput}
            onAppend={(digit) => setDigitInput((current) => [...current, digit])}
            onDelete={() => setDigitInput((current) => current.slice(0, -1))}
            onClear={() => setDigitInput([])}
            disabled={disabled || isSubmitting}
          />
          <button
            type="button"
            className="rounded-[1.25rem] border border-slate-200 bg-emerald-600 px-5 py-4 text-base font-semibold text-white shadow-sm disabled:cursor-default disabled:opacity-60"
            disabled={disabled || isSubmitting || digitInput.length === 0}
            onClick={() =>
              void submitDigitSpan(
                step === "forward" ? forwardTrial : backwardTrial,
                step === "forward" ? "backward" : "vigilance"
              )
            }
          >
            提交本题
          </button>
        </div>
      ) : null}

      {step === "vigilance" ? (
        <div className="space-y-5">
          <div className="rounded-[1.5rem] border border-slate-200 bg-white px-6 py-5 text-base leading-7 text-slate-800 shadow-sm">
            {vigilanceTask.instruction}
          </div>
          <button
            type="button"
            className="rounded-[1.25rem] border border-slate-200 bg-slate-900 px-5 py-4 text-base font-semibold text-white shadow-sm disabled:cursor-default disabled:opacity-60"
            disabled={disabled || isSubmitting || isVigilanceRunning}
            onClick={() => runVigilanceSequence(vigilanceTask)}
          >
            {isVigilanceRunning ? "播放中..." : "开始播放数字序列"}
          </button>

          <div className="rounded-[1.5rem] border border-slate-200 bg-white px-6 py-5 text-center shadow-sm">
            <div className="text-sm font-medium text-slate-500">当前数字</div>
            <div className="mt-3 text-6xl font-semibold tracking-tight text-slate-900">
              {currentVigilanceIndex == null ? "—" : vigilanceTask.promptDigits[currentVigilanceIndex]}
            </div>
          </div>

          <button
            type="button"
            className="rounded-[1.75rem] border border-slate-200 bg-emerald-600 px-5 py-6 text-xl font-semibold text-white shadow-sm disabled:cursor-default disabled:opacity-60"
            disabled={disabled || isSubmitting || !isVigilanceRunning}
            onClick={tapVigilance}
          >
            听到数字 1 就点击
          </button>

          <div className="rounded-[1.5rem] border border-slate-200 bg-white px-6 py-5 text-sm text-slate-600 shadow-sm">
            已点击位置：
            {selectedVigilanceIndices.length > 0
              ? selectedVigilanceIndices.map((index) => index + 1).join("、")
              : " 暂无"}
          </div>

          <button
            type="button"
            className="rounded-[1.25rem] border border-slate-200 bg-emerald-600 px-5 py-4 text-base font-semibold text-white shadow-sm disabled:cursor-default disabled:opacity-60"
            disabled={disabled || isSubmitting || isVigilanceRunning}
            onClick={() => void submitVigilance()}
          >
            提交本题
          </button>
        </div>
      ) : null}

      {step === "serial7" ? (
        <div className="space-y-5">
          <div className="rounded-[1.5rem] border border-slate-200 bg-white px-6 py-5 text-base leading-7 text-slate-800 shadow-sm">
            {serialTask.instruction}
          </div>
          <SerialSevenList task={serialTask} answers={serialAnswers} />
          <DigitInputPad
            value={serialCurrentDigits}
            onAppend={appendSerialDigit}
            onDelete={deleteSerialDigit}
            onClear={clearSerialDigit}
            disabled={disabled || isSubmitting || serialAnswers.length >= serialTask.expectedAnswers.length}
          />
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="rounded-[1.25rem] border border-slate-200 bg-white px-5 py-4 text-base font-semibold text-slate-900 shadow-sm disabled:cursor-default disabled:opacity-60"
              disabled={disabled || isSubmitting || serialCurrentDigits.length === 0}
              onClick={commitSerialAnswer}
            >
              记入当前结果
            </button>
            <button
              type="button"
              className="rounded-[1.25rem] border border-slate-200 bg-emerald-600 px-5 py-4 text-base font-semibold text-white shadow-sm disabled:cursor-default disabled:opacity-60"
              disabled={disabled || isSubmitting || serialAnswers.length === 0}
              onClick={() => void submitSerialSevens()}
            >
              提交阶段结果
            </button>
          </div>
        </div>
      ) : null}

      {errorMessage ? (
        <div className="mt-5 rounded-[1.25rem] border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-700">
          {errorMessage}
        </div>
      ) : null}
    </section>
  );
}
