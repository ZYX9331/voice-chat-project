import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { ChatMsg } from "@features/chat/types/chat";
import { resolveAudioUrl } from "@features/chat/utils/chatUtils";
import { useCompatibility } from "@shared/runtime/useCompatibility";
import { playExclusiveAudioUrl } from "@shared/audio/exclusiveAudio";

type ChatMessageListProps = {
  messages: ChatMsg[];
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  endRef: RefObject<HTMLDivElement | null>;
  scrollContainerRef?: RefObject<HTMLElement | null>;
  emptyState?: {
    variant?: "default" | "companion";
    title?: string;
    description?: string;
    hints?: string[];
  };
};

export default function ChatMessageList({
  messages,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  endRef,
  scrollContainerRef,
  emptyState,
}: ChatMessageListProps) {
  const lastAutoPlayRef = useRef("");
  const {
    unlockAudio,
    dismissAudioAutoplayBlocked,
    notifyAudioAutoplayBlocked,
  } = useCompatibility();
  const emptyVariant = emptyState?.variant ?? "default";
  const emptyTitle = emptyState?.title ?? "开始一段新的对话";
  const emptyDescription =
    emptyState?.description ??
    "文字 + 语音都可用：输入文本或点击录音发送，系统会自动生成回复。";
  const emptyHints = emptyState?.hints ?? [
    "“你好，我们先测试一下。”",
    "“我叫张三，你记住了吗？”",
    "“请用一句话介绍你自己。”",
  ];

  async function replayAudio(audioSrc?: string, text?: string) {
    if (audioSrc) {
      playExclusiveAudioUrl(audioSrc, {
        unlockAudio,
        onStarted: () => dismissAudioAutoplayBlocked(),
        onError: () => notifyAudioAutoplayBlocked(),
      });
      return;
    }
    await unlockAudio();
    const spoken = (text || "").trim();
    if (!spoken || typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(spoken);
      utterance.lang = "zh-CN";
      window.speechSynthesis.speak(utterance);
    } catch {
      // ignore browser TTS errors
    }
  }

  useEffect(() => {
    const target = (autoPlayAudioUrl || "").trim();
    if (!target || target === lastAutoPlayRef.current) return;
    lastAutoPlayRef.current = target;

    return playExclusiveAudioUrl(target, {
      unlockAudio,
      stopOnDispose: false,
      onStarted: () => {
        dismissAudioAutoplayBlocked();
        onAutoPlayHandled();
      },
      onError: () => {
        notifyAudioAutoplayBlocked();
        onAutoPlayHandled();
      },
    });
  }, [
    autoPlayAudioUrl,
    dismissAudioAutoplayBlocked,
    notifyAudioAutoplayBlocked,
    onAutoPlayHandled,
    unlockAudio,
  ]);

  return (
    <section ref={scrollContainerRef} className="chat-scroll h-full min-h-0">
      {messages.length === 0 ? (
        <div
          className={`empty-state ${
            emptyVariant === "companion" ? "companion-empty-state" : ""
          }`}
        >
          {emptyVariant === "companion" ? (
            <div className="companion-empty-greeting">
              <span className="companion-empty-logo" aria-hidden="true">
                <img src="/vite.svg" alt="" />
              </span>
              <span>{emptyTitle}</span>
            </div>
          ) : (
            <div className="empty-title">{emptyTitle}</div>
          )}
          {emptyDescription ? <div className="empty-desc">{emptyDescription}</div> : null}
          {emptyHints.length > 0 ? (
            <div className="empty-hints">
              {emptyHints.map((hint) => (
                <div className="hint-card" key={hint}>
                  {hint}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="message-list">
          {messages.map((m) => {
            const audioSrc = resolveAudioUrl(m.audioUrl);
            const shouldAutoPlay = audioSrc === autoPlayAudioUrl;

            return (
              <div
                key={m.id}
                className={`message-row ${m.role === "user" ? "user" : "assistant"}`}
              >
                <div className={`message-bubble ${m.role}`}>
                  {m.initiative ? <div className="initiative-badge">主动话题</div> : null}
                  {m.text && <div className="message-text">{m.text}</div>}

                  {m.role === "assistant" && (audioSrc || m.text) ? (
                    <>
                      {shouldAutoPlay ? <audio src={audioSrc} className="sr-only-audio" /> : null}
                      <button
                        type="button"
                        className="replay-audio-btn"
                        onClick={() => replayAudio(audioSrc, m.text)}
                      >
                        重听
                      </button>
                    </>
                  ) : null}

                  {audioSrc && m.role === "user" ? (
                    <audio
                      controls
                      preload="metadata"
                      src={audioSrc}
                      className="audio-player"
                      autoPlay={shouldAutoPlay}
                      onPlay={() => {
                        if (shouldAutoPlay) onAutoPlayHandled();
                      }}
                    />
                  ) : null}
                </div>
              </div>
            );
          })}
          <div ref={endRef} />
        </div>
      )}
    </section>
  );
}
