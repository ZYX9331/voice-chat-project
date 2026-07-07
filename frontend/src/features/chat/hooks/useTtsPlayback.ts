import { useRef, useState } from "react";
import { useCompatibility } from "@shared/runtime/useCompatibility";

export function useTtsPlayback() {
  const { dismissAudioAutoplayBlocked, notifyAudioAutoplayBlocked, unlockAudio } =
    useCompatibility();
  const [ttsPlayerVisible, setTtsPlayerVisible] = useState(false);
  const [ttsCurrentSegmentIndex, setTtsCurrentSegmentIndex] = useState<number | null>(
    null
  );
  const [ttsIsPlaying, setTtsIsPlaying] = useState(false);
  const [ttsCurrentSrc, setTtsCurrentSrc] = useState("");
  const [autoPlayAudioUrl, setAutoPlayAudioUrl] = useState("");

  const ttsPlayerRef = useRef<HTMLAudioElement | null>(null);
  const ttsAudioDoneRef = useRef(false);

  const incomingChunksRef = useRef<Uint8Array[]>([]);
  const totalIncomingBytesRef = useRef(0);
  const incomingStreamActiveRef = useRef(false);
  const mergedBlobUrlRef = useRef<string | null>(null);
  const mergedAudioRef = useRef<HTMLAudioElement | null>(null);
  const mergedPlaybackStartedRef = useRef(false);
  const lastEncodingRef = useRef("mp3");

  function resolveAudioMime(encoding?: string) {
    const val = (encoding || "").toLowerCase();
    if (val === "mp3" || val === "mpeg") return "audio/mpeg";
    if (val === "ogg_opus" || val === "ogg") return "audio/ogg";
    if (val === "pcm") return "audio/pcm";
    return "application/octet-stream";
  }

  function base64ToBytes(base64: string) {
    const cleaned = base64.replace(/\s+/g, "");
    try {
      const binary = atob(cleaned);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes;
    } catch (err) {
      console.error("[tts] base64 decode failed", err);
      return new Uint8Array();
    }
  }

  function getMergedAudio() {
    if (mergedAudioRef.current) return mergedAudioRef.current;
    const audio = new Audio();
    audio.preload = "auto";
    audio.autoplay = false;
    audio.controls = false;
    audio.onplay = () => {
      mergedPlaybackStartedRef.current = true;
      setTtsIsPlaying(true);
    };
    audio.onpause = () => {
      setTtsIsPlaying(false);
    };
    audio.onended = () => {
      setTtsIsPlaying(false);
    };
    audio.onerror = () =>
      console.error("[tts] merged audio error", {
        readyState: audio.readyState,
        networkState: audio.networkState,
        errorCode: audio.error?.code ?? null,
      });
    mergedAudioRef.current = audio;
    return audio;
  }

  function clearIncomingChunkBuffer() {
    incomingChunksRef.current = [];
    totalIncomingBytesRef.current = 0;
  }

  function beginIncomingTtsStream() {
    if (incomingStreamActiveRef.current) return;
    clearIncomingChunkBuffer();
    incomingStreamActiveRef.current = true;
  }

  function endIncomingTtsStream() {
    incomingStreamActiveRef.current = false;
  }

  function disposeMergedPlaybackResource(force = false) {
    const audio = mergedAudioRef.current;
    if (audio && force) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }

    if (mergedBlobUrlRef.current) {
      if (force) {
        URL.revokeObjectURL(mergedBlobUrlRef.current);
        mergedBlobUrlRef.current = null;
      }
    }
  }

  function resetTtsPlayback() {
    if (incomingStreamActiveRef.current) {
      return;
    }

    clearIncomingChunkBuffer();
    incomingStreamActiveRef.current = false;
    disposeMergedPlaybackResource(true);
    mergedPlaybackStartedRef.current = false;
    ttsAudioDoneRef.current = false;

    setTtsPlayerVisible(false);
    setTtsCurrentSegmentIndex(null);
    setTtsCurrentSrc("");
    setTtsIsPlaying(false);
  }

  function appendIncomingTtsChunk(base64: string, encoding?: string, index?: number) {
    if (!base64) return;
    const bytes = base64ToBytes(base64);
    if (!bytes.length) return;
    incomingChunksRef.current.push(bytes);
    totalIncomingBytesRef.current += bytes.length;
    lastEncodingRef.current = encoding || lastEncodingRef.current;

    const idx = index ?? incomingChunksRef.current.length;
    setTtsPlayerVisible(true);
    setTtsCurrentSegmentIndex(idx);
  }

  function playMergedIncomingTts() {
    if (incomingChunksRef.current.length === 0) {
      endIncomingTtsStream();
      return null;
    }

    const totalBytes = totalIncomingBytesRef.current;
    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of incomingChunksRef.current) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }

    const mime = resolveAudioMime(lastEncodingRef.current);
    const blob = new Blob([merged], { type: mime });

    const url = URL.createObjectURL(blob);
    mergedBlobUrlRef.current = url;

    const audio = getMergedAudio();
    audio.src = url;
    audio.load();

    setTtsPlayerVisible(true);
    setTtsCurrentSrc(url);

    window.setTimeout(() => {
      void (async () => {
        await unlockAudio();
        audio
          .play()
          .then(() => {
            dismissAudioAutoplayBlocked();
          })
          .catch((err) => {
            notifyAudioAutoplayBlocked();
            console.error("[tts] merged blob autoplay failed", err);
          });
      })();
    }, 0);

    clearIncomingChunkBuffer();
    endIncomingTtsStream();
    return url;
  }

  function enqueueTtsSegment(base64: string, encoding?: string, index?: number) {
    appendIncomingTtsChunk(base64, encoding, index);
  }

  function playNextTtsSegment() {
    return playMergedIncomingTts();
  }

  return {
    ttsPlayerVisible,
    ttsCurrentSegmentIndex,
    ttsIsPlaying,
    ttsCurrentSrc,
    autoPlayAudioUrl,
    setAutoPlayAudioUrl,
    ttsPlayerRef,
    ttsAudioDoneRef,
    resetTtsPlayback,
    playNextTtsSegment,
    enqueueTtsSegment,
    appendIncomingTtsChunk,
    playMergedIncomingTts,
    clearIncomingChunkBuffer,
    beginIncomingTtsStream,
    endIncomingTtsStream,
    disposeMergedPlaybackResource,
  };
}
