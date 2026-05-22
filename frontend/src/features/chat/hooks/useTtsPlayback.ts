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
    audio.onloadedmetadata = () =>
      console.log("[tts] merged audio loadedmetadata", {
        readyState: audio.readyState,
        networkState: audio.networkState,
        duration: audio.duration,
      });
    audio.oncanplay = () =>
      console.log("[tts] merged audio canplay", {
        readyState: audio.readyState,
        networkState: audio.networkState,
        duration: audio.duration,
      });
    audio.oncanplaythrough = () =>
      console.log("[tts] merged audio canplaythrough", {
        readyState: audio.readyState,
        networkState: audio.networkState,
        duration: audio.duration,
      });
    audio.onplay = () => {
      mergedPlaybackStartedRef.current = true;
      setTtsIsPlaying(true);
      console.log("[tts] merged audio play");
    };
    audio.onpause = () => {
      setTtsIsPlaying(false);
      console.log("[tts] merged audio pause");
    };
    audio.onended = () => {
      setTtsIsPlaying(false);
      console.log("[tts] merged audio ended");
    };
    audio.onerror = () =>
      console.log("[tts] merged audio error", {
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
    console.log("[tts] clearIncomingChunkBuffer");
    // Helps locate unexpected clears during stream ingestion.
    console.trace("[tts] clearIncomingChunkBuffer trace");
  }

  function beginIncomingTtsStream() {
    if (incomingStreamActiveRef.current) return;
    clearIncomingChunkBuffer();
    incomingStreamActiveRef.current = true;
    console.log("[tts] beginIncomingTtsStream");
  }

  function endIncomingTtsStream() {
    incomingStreamActiveRef.current = false;
    console.log("[tts] endIncomingTtsStream");
  }

  function disposeMergedPlaybackResource(force = false) {
    const audio = mergedAudioRef.current;
    if (audio && force) {
      audio.pause();
      console.log("[tts] audio paused for dispose");
      audio.removeAttribute("src");
      audio.load();
      console.log("[tts] audio src cleared");
    }

    if (mergedBlobUrlRef.current) {
      if (!force) {
        console.log("[tts] disposeMergedPlaybackResource skipped (preserve merged url)", mergedBlobUrlRef.current);
      } else {
        console.log("[tts] blob revoked", mergedBlobUrlRef.current);
        URL.revokeObjectURL(mergedBlobUrlRef.current);
        mergedBlobUrlRef.current = null;
      }
    }
  }

  function resetTtsPlayback() {
    if (incomingStreamActiveRef.current) {
      console.warn("[tts] resetTtsPlayback ignored (incoming stream active)");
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
    console.log("[tts] appendIncomingTtsChunk", {
      index: idx,
      bytes: bytes.length,
      totalBytes: totalIncomingBytesRef.current,
    });
  }

  function playMergedIncomingTts() {
    console.log("[tts] playMergedIncomingTts", {
      chunks: incomingChunksRef.current.length,
      totalBytes: totalIncomingBytesRef.current,
    });

    if (incomingChunksRef.current.length === 0) {
      console.warn("[tts] playMergedIncomingTts called with empty buffer");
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

    console.log("[tts] merged blob created", {
      chunks: incomingChunksRef.current.length,
      totalBytes,
      blobSize: blob.size,
      blobType: blob.type,
      url,
    });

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
            console.log("[tts] merged blob play started");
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
