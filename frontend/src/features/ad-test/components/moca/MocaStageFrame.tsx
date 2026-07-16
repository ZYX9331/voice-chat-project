import type { ReactNode } from "react";

type MocaStageFrameProps = {
  stage: number;
  title: string;
  totalStages: number;
  description: string;
  children: ReactNode;
  footer?: ReactNode;
  headerAside?: ReactNode;
  participantTitle?: string;
  compact?: boolean;
};

export default function MocaStageFrame({
  stage,
  children,
  footer,
  participantTitle,
  compact = false,
}: MocaStageFrameProps) {
  const displayedTitle = participantTitle ?? `第 ${stage} 题`;
  const layoutClass = compact ? "flex-none" : "flex-1";

  return (
    <section
      className={`moca-task-shell ${compact ? "moca-task-shell--compact" : ""} flex min-h-0 ${layoutClass} flex-col`}
    >
      <div className={`moca-task-card moca-participant-baseplate flex min-h-0 ${layoutClass} flex-col`}>
        <header className="moca-participant-baseplate-header">
          <div className="moca-task-index">MoCA 8.3 · {displayedTitle}</div>
          <h3>{displayedTitle}</h3>
          <p>请听指导语后作答。</p>
        </header>
        <div className={`flex min-h-0 ${layoutClass} flex-col gap-3`}>{children}</div>
        {footer ? <div className={compact ? undefined : "mt-auto"}>{footer}</div> : null}
      </div>
    </section>
  );
}
