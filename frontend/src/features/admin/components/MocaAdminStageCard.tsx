import { useState } from "react";
import EditableStageScore from "@features/admin/components/EditableStageScore";

type MocaAdminStageCardProps = {
  sectionId?: string;
  stage: number;
  title: string;
  score: number;
  maxScore: number;
  drawingUrl: string | null;
  question: string;
  onScoreChange: (nextScore: number) => void;
};

function extractSvgMarkupFromDataUrl(dataUrl: string) {
  const marker = "data:image/svg+xml";
  if (!dataUrl.startsWith(marker)) return null;
  const commaIndex = dataUrl.indexOf(",");
  if (commaIndex < 0) return null;
  const payload = dataUrl.slice(commaIndex + 1);
  try {
    const decoded = decodeURIComponent(payload);
    return decoded.trim().startsWith("<svg") ? decoded : null;
  } catch {
    return null;
  }
}

export default function MocaAdminStageCard({
  sectionId,
  stage,
  title,
  score,
  maxScore,
  drawingUrl,
  question,
  onScoreChange,
}: MocaAdminStageCardProps) {
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const svgMarkup = drawingUrl ? extractSvgMarkupFromDataUrl(drawingUrl) : null;
  const shouldUseInlineSvg = Boolean(svgMarkup) && imageLoadFailed;

  return (
    <article className="moca-admin-stage-card" id={sectionId}>
      <header className="moca-admin-stage-head">
        <div>
          <div className="moca-admin-stage-index">第 {stage} 题</div>
          <h4>{title}</h4>
        </div>
        <EditableStageScore score={score} maxScore={maxScore} onScoreChange={onScoreChange} />
      </header>

      <div className="moca-admin-stage-question">{question}</div>

      <div className="moca-admin-stage-drawing">
        {drawingUrl ? (
          shouldUseInlineSvg ? (
            <div className="h-full w-full" dangerouslySetInnerHTML={{ __html: svgMarkup || "" }} />
          ) : (
            <img
              src={drawingUrl}
              alt={`${title} 作答图`}
              onError={() => setImageLoadFailed(true)}
            />
          )
        ) : (
          <div className="moca-admin-stage-empty">暂无作答图</div>
        )}
      </div>
    </article>
  );
}
