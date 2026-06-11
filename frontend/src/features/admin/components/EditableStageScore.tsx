import { useEffect, useState } from "react";

type EditableStageScoreProps = {
  score: number;
  maxScore: number;
  onScoreChange?: (nextScore: number) => void;
  className?: string;
  title?: string;
};

function clampScore(value: number, maxScore: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(maxScore, Math.round(value)));
}

export default function EditableStageScore({
  score,
  maxScore,
  onScoreChange,
  className = "moca-admin-stage-score",
  title,
}: EditableStageScoreProps) {
  const isEditable = typeof onScoreChange === "function";
  const [isEditing, setIsEditing] = useState(false);
  const [draftScore, setDraftScore] = useState(String(score));

  useEffect(() => {
    if (!isEditing) {
      setDraftScore(String(score));
    }
  }, [isEditing, score]);

  const commitScore = () => {
    if (!onScoreChange) {
      setIsEditing(false);
      return;
    }
    const parsed = Number(draftScore);
    onScoreChange(clampScore(parsed, maxScore));
    setIsEditing(false);
  };

  return (
    <div
      className={isEditable ? className : `${className} is-readonly`}
      onClick={() => {
        if (!isEditable || isEditing) return;
        setDraftScore(String(score));
        setIsEditing(true);
      }}
      title={title || (isEditable ? "单击修改分数" : undefined)}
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
  );
}
