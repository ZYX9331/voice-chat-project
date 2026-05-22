import { useState } from "react";

type PromptEditorProps = {
  screeningPrompt: string;
  companionPrompt: string;
  onSave: (next: { screeningPrompt: string; companionPrompt: string }) => void;
  onReset: () => void;
  onClose: () => void;
};

export default function PromptEditor({
  screeningPrompt,
  companionPrompt,
  onSave,
  onReset,
  onClose,
}: PromptEditorProps) {
  const [localScreening, setLocalScreening] = useState(screeningPrompt);
  const [localCompanion, setLocalCompanion] = useState(companionPrompt);

  return (
    <div className="prompt-editor-backdrop" role="dialog" aria-modal="true">
      <div className="prompt-editor-panel">
        <div className="prompt-editor-header">
          <div>
            <div className="prompt-editor-title">提示词调试</div>
            <div className="prompt-editor-subtitle">
              修改后仅影响新会话，保存后会写入本地浏览器。
            </div>
          </div>
          <button className="prompt-editor-close" onClick={onClose}>
            关闭
          </button>
        </div>

        <div className="prompt-editor-body">
          <div className="prompt-editor-section">
            <div className="prompt-editor-label">筛查模式提示词</div>
            <textarea
              className="prompt-editor-textarea"
              value={localScreening}
              onChange={(e) => setLocalScreening(e.target.value)}
            />
          </div>

          <div className="prompt-editor-section">
            <div className="prompt-editor-label">陪伴模式提示词</div>
            <textarea
              className="prompt-editor-textarea"
              value={localCompanion}
              onChange={(e) => setLocalCompanion(e.target.value)}
            />
          </div>
        </div>

        <div className="prompt-editor-footer">
          <button className="secondary-btn" onClick={onReset}>
            恢复默认
          </button>
          <button
            className="primary-btn"
            onClick={() =>
              onSave({
                screeningPrompt: localScreening.trim(),
                companionPrompt: localCompanion.trim(),
              })
            }
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
