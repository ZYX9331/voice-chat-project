type MocaPromptGuideCardProps = {
  isPromptPlaying: boolean;
  readyText?: string;
};

export default function MocaPromptGuideCard({
  isPromptPlaying,
  readyText = "请开始作答",
}: MocaPromptGuideCardProps) {
  return (
    <div className="moca-prompt-guide-area">
      <div className="moca-prompt-guide-card" role="status" aria-live="polite">
        <p>{isPromptPlaying ? "正在播放指导语" : readyText}</p>
      </div>
    </div>
  );
}
