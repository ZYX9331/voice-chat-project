import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { ArrowUp, Mic } from "lucide-react";

type ComposerProps = {
  status: string;
  isUploading: boolean;
  isHydratingSession: boolean;
  levelPct?: number;
  textInput: string;
  onTextChange: (value: string) => void;
  onTextKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onSendText: () => void;
  canSendText: boolean;
  onRecordClick: () => void;
  onNewChat?: () => void;
  voiceEnabled?: boolean;
};

const MAX_TEXTAREA_HEIGHT = 220;

export default function Composer({
  status,
  isUploading,
  isHydratingSession,
  textInput,
  onTextChange,
  onTextKeyDown,
  onSendText,
  canSendText,
  onRecordClick,
  voiceEnabled = true,
}: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const hasText = textInput.trim().length > 0;
  const isRecording = voiceEnabled && status === "recording";

  function resizeTextarea() {
    const element = textareaRef.current;
    if (!element) return;

    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
    element.style.overflowY =
      element.scrollHeight > MAX_TEXTAREA_HEIGHT ? "auto" : "hidden";
  }

  useLayoutEffect(() => {
    resizeTextarea();
  }, [textInput]);

  const buttonDisabled = hasText
    ? !canSendText
    : voiceEnabled
    ? isUploading || isHydratingSession
    : true;

  const buttonLabel = hasText
    ? "Send message"
    : voiceEnabled
    ? isRecording
      ? "Stop recording"
      : "Start recording"
    : "Send message";

  return (
    <div className="composer">
      <textarea
        ref={textareaRef}
        className="text-input"
        placeholder="输入文字，Enter 发送，Shift+Enter 换行"
        value={textInput}
        onChange={(e) => {
          onTextChange(e.target.value);
          resizeTextarea();
        }}
        onKeyDown={onTextKeyDown}
        rows={1}
        disabled={isUploading || isHydratingSession}
      />

      <div className="composer-footer">
        <button
          type="button"
          className={`composer-action ${hasText || !voiceEnabled ? "send" : "voice"} ${
            isRecording && !hasText ? "recording" : ""
          }`}
          onClick={hasText || !voiceEnabled ? onSendText : onRecordClick}
          disabled={buttonDisabled}
          aria-label={buttonLabel}
          title={buttonLabel}
        >
          {hasText || !voiceEnabled ? (
            <ArrowUp size={18} strokeWidth={2.4} />
          ) : (
            <Mic size={18} strokeWidth={2.35} />
          )}
        </button>
      </div>
    </div>
  );
}
