import type { ReactNode } from "react";

type MocaFamilyPromptShellProps = {
  transcriptPanel?: ReactNode;
  centerText?: string;
  statusText?: string | null;
};

export default function MocaFamilyPromptShell({
  transcriptPanel,
  centerText = "认真倾听指导语后作答",
  statusText = null,
}: MocaFamilyPromptShellProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6">
      <div className="rounded-full border border-slate-200 bg-white px-8 py-3 text-xl font-medium text-slate-700 shadow-sm">
        {centerText}
      </div>
      {transcriptPanel ? (
        <div className="w-full max-w-3xl">{transcriptPanel}</div>
      ) : null}
      {statusText ? <p className="text-sm text-slate-400">{statusText}</p> : null}
    </div>
  );
}
