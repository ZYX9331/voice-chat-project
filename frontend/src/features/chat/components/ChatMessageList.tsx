import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { ChatMsg } from "@features/chat/types/chat";
import { requestFullTts } from "@features/chat/api/chatApi";
import { resolveAudioUrl } from "@features/chat/utils/chatUtils";
import { useCompatibility } from "@shared/runtime/useCompatibility";
import { playExclusiveAudioUrl } from "@shared/audio/exclusiveAudio";
import {
  speakWithBrowserTts,
  stopBrowserTtsPlayback,
} from "@shared/audio/browserTts";

type ChatMessageListProps = {
  messages: ChatMsg[];
  currentSessionId?: string;
  autoPlayAudioUrl: string;
  onMessageAudioUrl?: (messageId: string, audioUrl: string) => void;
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
  currentSessionId,
  autoPlayAudioUrl,
  onMessageAudioUrl,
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

  function replayWithBrowserTts(spoken: string) {
    const started = speakWithBrowserTts(spoken, {
      onStarted: () => dismissAudioAutoplayBlocked(),
      onError: () => notifyAudioAutoplayBlocked(),
    });
    if (!started) {
      notifyAudioAutoplayBlocked();
    }
  }

  async function replayAudio(message: ChatMsg, audioSrc?: string) {
    const spoken = (message.text || "").trim();

    if (audioSrc) {
      stopBrowserTtsPlayback();
      playExclusiveAudioUrl(audioSrc, {
        unlockAudio,
        onStarted: () => dismissAudioAutoplayBlocked(),
        onError: () => {
          if (spoken) {
            replayWithBrowserTts(spoken);
            return;
          }
          notifyAudioAutoplayBlocked();
        },
      });
      return;
    }
    if (!spoken) {
      return;
    }

    await unlockAudio();
    try {
      const generatedAudioUrl = await requestFullTts(spoken, currentSessionId, {
        cacheKey: message.id,
        messageId: currentSessionId ? message.id : undefined,
      });
      if (!generatedAudioUrl) {
        replayWithBrowserTts(spoken);
        return;
      }
      onMessageAudioUrl?.(message.id, generatedAudioUrl);
      playExclusiveAudioUrl(resolveAudioUrl(generatedAudioUrl), {
        unlockAudio,
        onStarted: () => dismissAudioAutoplayBlocked(),
        onError: () => replayWithBrowserTts(spoken),
      });
    } catch {
      replayWithBrowserTts(spoken);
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
                <img src="/logo.svg" alt="" />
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
                        onClick={() => replayAudio(m, audioSrc)}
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
