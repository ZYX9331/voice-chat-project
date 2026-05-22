import { resolveAudioUrl } from "@features/chat/utils/chatUtils";
import { useCompatibility } from "@shared/runtime/useCompatibility";

type ConversationTurn = {
  userText: string;
  userAudioUrl?: string;
  assistantText: string;
  assistantAudioUrl?: string;
  createdAt?: string;
};

type AdminStageConversationSectionProps = {
  stage: number;
  question: string;
  score: string;
  turns: ConversationTurn[];
};

export default function AdminStageConversationSection({
  stage,
  question,
  score,
  turns,
}: AdminStageConversationSectionProps) {
  const {
    dismissAudioAutoplayBlocked,
    notifyAudioAutoplayBlocked,
    unlockAudio,
  } = useCompatibility();

  async function replayAudio(audioSrc?: string, text?: string) {
    await unlockAudio();
    if (audioSrc) {
      const audio = new Audio(resolveAudioUrl(audioSrc));
      void audio
        .play()
        .then(() => dismissAudioAutoplayBlocked())
        .catch(() => notifyAudioAutoplayBlocked());
      return;
    }
    const spoken = (text || "").trim();
    if (!spoken || typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(spoken);
      utterance.lang = "zh-CN";
      window.speechSynthesis.speak(utterance);
      dismissAudioAutoplayBlocked();
    } catch {
      notifyAudioAutoplayBlocked();
    }
  }

  return (
    <section className="ad-admin-conversation-stage">
      <div className="ad-admin-conversation-left">
        <div className="ad-admin-conversation-stage-index">阶段 {stage}</div>
        <h3>{question}</h3>
        <div className="ad-admin-conversation-score">{score}</div>
      </div>

      <div className="ad-admin-conversation-right">
        {turns.length === 0 ? (
          <div className="ad-admin-conversation-empty">暂无对话记录</div>
        ) : (
          <div className="ad-admin-conversation-list">
            {turns.map((turn, idx) => (
              <div key={`${stage}-${idx}`} className="ad-admin-turn-group">
                <div className="message-row user">
                  <div className="message-bubble user">
                    <div className="message-text">{turn.userText || "(空白)"}</div>
                    {turn.userAudioUrl ? (
                      <audio
                        controls
                        preload="metadata"
                        src={resolveAudioUrl(turn.userAudioUrl)}
                        className="audio-player"
                      />
                    ) : null}
                  </div>
                </div>

                <div className="message-row assistant">
                  <div className="message-bubble assistant">
                    <div className="message-text">{turn.assistantText || "(空白)"}</div>
                    <button
                      type="button"
                      className="replay-audio-btn"
                      onClick={() => replayAudio(turn.assistantAudioUrl, turn.assistantText)}
                    >
                      重听
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
