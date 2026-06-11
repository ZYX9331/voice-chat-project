import { useEffect } from "react";
import { getAssessmentBankAssetUrl } from "@features/ad-test/api/adTestApi";
import { resolveAudioUrl } from "@features/chat/utils/chatUtils";
import { playExclusiveAudioUrl } from "@shared/audio/exclusiveAudio";

const COMPLETION_AUDIO_URL = getAssessmentBankAssetUrl(
  "moca-8.3-mandarin",
  "tts-audio/12-completion-thanks.mp3"
);

type MocaCompletionStageProps = {
  onExit: () => void;
};

export default function MocaCompletionStage({ onExit }: MocaCompletionStageProps) {
  useEffect(() => {
    const dispose = playExclusiveAudioUrl(
      resolveAudioUrl(COMPLETION_AUDIO_URL),
      { onError: () => {} } // silently ignore — same as original catch
    );
    return () => { dispose(); };
  }, []);

  return (
    <section className="mx-auto flex min-h-[calc(100vh-8rem)] w-full max-w-6xl flex-col px-4 py-6">
      <div className="fixed right-6 top-24 z-20 md:right-10">
        <button
          type="button"
          onClick={onExit}
          className="inline-flex h-12 items-center justify-center rounded-full bg-rose-600 px-7 text-base font-semibold text-white shadow-[0_16px_36px_rgba(225,29,72,0.28)] transition-colors hover:bg-rose-500"
        >
          退出
        </button>
      </div>

      <div className="flex flex-1 items-center justify-center">
        <div className="relative w-full max-w-4xl overflow-hidden rounded-[2.5rem] border border-emerald-100 bg-white px-10 py-16 shadow-[0_30px_80px_rgba(15,23,42,0.08)]">
          <div className="absolute inset-x-0 top-0 h-2 bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-400" />
          <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
            <div className="mb-6 inline-flex h-20 w-20 items-center justify-center rounded-full bg-emerald-50 text-4xl text-emerald-600">
              ✓
            </div>
            <h1 className="text-4xl font-semibold tracking-tight text-slate-900">
              本次筛查已完成
            </h1>
            <p className="mt-6 text-2xl leading-relaxed text-slate-700">
              感谢您的耐心配合，请联系医护人员进行后续流程。
            </p>
            <p className="mt-4 max-w-xl text-base leading-7 text-slate-500">
              系统会同步保留本次筛查记录，医护人员将根据流程继续为您提供协助。
            </p>
            <button
              type="button"
              onClick={onExit}
              className="mt-10 inline-flex h-14 items-center justify-center rounded-full border border-slate-200 bg-slate-50 px-8 text-lg font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100"
            >
              返回填写页
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
