import type { ReactNode } from "react";

type MocaStageFrameProps = {
  stage: number;
  title: string;
  totalStages: number;
  description: string;
  children: ReactNode;
  footer?: ReactNode;
  headerAside?: ReactNode;
};

export default function MocaStageFrame({
  stage,
  title,
  totalStages,
  description,
  children,
  footer,
  headerAside,
}: MocaStageFrameProps) {
  return (
    <section className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-4 py-3">
      <header className="mb-3 flex items-start justify-between gap-4">
        <div>
          <div className="text-sm font-medium uppercase tracking-[0.22em] text-slate-400">
            MoCA 8.3
          </div>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            第 {stage} 题
          </h2>
          <p className="mt-1 text-sm text-slate-600">{description}</p>
        </div>

        {headerAside ?? (
          <div className="rounded-[1.5rem] border border-slate-200 bg-slate-50 px-4 py-2 text-right text-slate-600 shadow-sm">
            <div className="text-xs font-medium uppercase tracking-[0.2em] text-slate-400">
              当前题目
            </div>
            <div className="mt-0.5 text-lg font-semibold text-slate-900">{title}</div>
            <div className="mt-0.5 text-sm">
              {stage} / {totalStages}
            </div>
          </div>
        )}
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-3">{children}</div>

      {footer ? <div className="mt-auto">{footer}</div> : null}
    </section>
  );
}
