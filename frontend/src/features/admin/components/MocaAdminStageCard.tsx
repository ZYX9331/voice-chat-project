import { useState } from "react";

type MocaAdminStageCardProps = {
  stage: number;
  title: string;
  score: number;
  maxScore: number;
  drawingUrl: string | null;
  question: string;
  onScoreChange: (nextScore: number) => void;
};

function clampScore(value: number, maxScore: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(maxScore, Math.round(value)));
}

export default function MocaAdminStageCard({
  stage,
  title,
  score,
  maxScore,
  drawingUrl,
  question,
  onScoreChange,
}: MocaAdminStageCardProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftScore, setDraftScore] = useState(String(score));

  const commitScore = () => {
    const parsed = Number(draftScore);
    onScoreChange(clampScore(parsed, maxScore));
    setIsEditing(false);
  };

  return (
    <article className="moca-admin-stage-card">
      <header className="moca-admin-stage-head">
        <div>
          <div className="moca-admin-stage-index">第 {stage} 题</div>
          <h4>{title}</h4>
        </div>
        <div
          className="moca-admin-stage-score"
          onClick={() => {
            if (isEditing) return;
            setDraftScore(String(score));
            setIsEditing(true);
          }}
          title="单击修改分数"
        >
          {isEditing ? (
            <>
              <input
                autoFocus
                type="number"
                inputMode="numeric"
                min={0}
                max={maxScore}
                step={1}
                value={draftScore}
                onChange={(event) => setDraftScore(event.target.value)}
                onBlur={commitScore}
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                  if (event.key === "Enter") commitScore();
                  if (event.key === "Escape") {
                    setDraftScore(String(score));
                    setIsEditing(false);
                  }
                }}
              />
              <span>/{maxScore}</span>
            </>
          ) : (
            <>
              <strong>{score}</strong>
              <span>/{maxScore}</span>
            </>
          )}
        </div>
      </header>

      <div className="moca-admin-stage-question">{question}</div>

      <div className="moca-admin-stage-drawing">
        {drawingUrl ? (
          <img src={drawingUrl} alt={`${title} 作答图`} />
        ) : (
          <div className="moca-admin-stage-empty">暂无作答图</div>
        )}
      </div>
    </article>
  );
}
