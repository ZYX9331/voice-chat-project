import { useCallback, useEffect, useRef, useState } from "react";
import { trackMediaStream, untrackMediaStream } from "@shared/audio/exclusiveAudio";

export type SegmentStopReason =
  | "manual_stop"
  | "replay_guidance"
  | "complete"
  | "give_up"
  | "restart"
  | "stage_change"
  | "debug_pause"
  | "timeout"
  | "unmount"
  | "error";

export type SegmentMeta = {
  segmentIndex: number;
  segmentStartAt: number;
  segmentEndAt: number | null;
  stopReason: SegmentStopReason;
  isSystemInterrupted: boolean;
};

export function useSerialRawRecorder() {
  const [isRecording, setIsRecording] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const segmentsRef = useRef<Blob[][]>([]);
  const currentChunksRef = useRef<Blob[]>([]);
  const metaRef = useRef<SegmentMeta[]>([]);
  const mimeTypeRef = useRef("audio/webm");
  const currentSegmentStartRef = useRef(0);
  const genRef = useRef(0);
  const stopReasonRef = useRef<SegmentStopReason>("manual_stop");
  const stopResolveRef = useRef<(() => void) | null>(null);

  const saveCurrentSegment = useCallback((stopReason: SegmentStopReason) => {
    if (currentChunksRef.current.length === 0) return;
    const idx = segmentsRef.current.length;
    segmentsRef.current.push([...currentChunksRef.current]);
    currentChunksRef.current = [];

    const segMeta: SegmentMeta = {
      segmentIndex: idx,
      segmentStartAt: currentSegmentStartRef.current,
      segmentEndAt: Date.now(),
      stopReason,
      isSystemInterrupted:
        stopReason === "replay_guidance" ||
        stopReason === "complete" ||
        stopReason === "restart",
    };
    metaRef.current.push(segMeta);
  }, []);

  const cleanupMedia = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state === "recording") {
      try {
        recorder.requestData();
      } catch {}
      recorder.stop();
    }
    mediaRecorderRef.current = null;

    if (mediaStreamRef.current) {
      untrackMediaStream(mediaStreamRef.current);
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  }, []);

  /** 停止录音，返回 Promise<void>——若 recorder 活跃则等 onstop 尾包落地后 resolve。
   *  最终落段统一在 onstop 中按 stopReasonRef 执行，避免 requestData() 前后分裂为两段。 */
  const stop = useCallback(
    (stopReason: SegmentStopReason = "manual_stop"): Promise<void> => {
      return new Promise<void>((resolve) => {
        stopReasonRef.current = stopReason;
        const recorder = mediaRecorderRef.current;
        if (!recorder || recorder.state !== "recording") {
          setIsRecording(false);
          resolve();
          return;
        }
        stopResolveRef.current = resolve;
        try {
          recorder.requestData();
        } catch {}
        recorder.stop();
        setIsRecording(false);
      });
    },
    []  // 不依赖 saveCurrentSegment——由 onstop 统一落段
  );

  const start = useCallback(async (inputStream?: MediaStream) => {
    // 先停上一轮（await 等异步尾包落地）
    await stop("restart");

    const gen = ++genRef.current;

    try {
      const stream =
        inputStream ??
        (await navigator.mediaDevices.getUserMedia({
          audio: { sampleRate: 16000, channelCount: 1, echoCancellation: true },
        }));
      if (gen !== genRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      mediaStreamRef.current = stream;
      trackMediaStream(stream);

      mimeTypeRef.current = MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";

      const recorder = new MediaRecorder(
        stream,
        mimeTypeRef.current ? { mimeType: mimeTypeRef.current } : undefined
      );
      recorder.ondataavailable = (event) => {
        if (gen !== genRef.current) return;
        if (event.data && event.data.size > 0) {
          currentChunksRef.current.push(event.data);
        }
      };
      recorder.onstop = () => {
        if (gen !== genRef.current) {
          // 旧代 recorder 的 onstop：不写段，但需 resolve 旧 stop promise
          const prevResolve = stopResolveRef.current;
          stopResolveRef.current = null;
          prevResolve?.();
          return;
        }
        const reason = stopReasonRef.current;
        saveCurrentSegment(reason);
        const resolve = stopResolveRef.current;
        stopResolveRef.current = null;
        resolve?.();
      };
      recorder.onerror = () => {
        saveCurrentSegment("error");
        cleanupMedia();
        setIsRecording(false);
        const resolve = stopResolveRef.current;
        stopResolveRef.current = null;
        resolve?.();
      };
      recorder.start(1000);
      mediaRecorderRef.current = recorder;
      currentSegmentStartRef.current = Date.now();
      setIsRecording(true);
    } catch (err) {
      console.error("[serialRawRecorder] start failed:", err);
      const resolve = stopResolveRef.current;
      stopResolveRef.current = null;
      resolve?.();
      throw err;
    }
  }, [cleanupMedia, saveCurrentSegment, stop]);

  const getMergedBlob = useCallback((): Blob => {
    const allChunks = segmentsRef.current.flat();
    return new Blob(allChunks, { type: mimeTypeRef.current || "audio/webm" });
  }, []);

  const getSegmentsMeta = useCallback((): SegmentMeta[] => {
    return [...metaRef.current];
  }, []);

  const getSegmentCount = useCallback((): number => {
    return segmentsRef.current.length;
  }, []);

  const clear = useCallback(() => {
    genRef.current++;
    cleanupMedia();
    segmentsRef.current = [];
    currentChunksRef.current = [];
    metaRef.current = [];
    setIsRecording(false);
    const resolve = stopResolveRef.current;
    stopResolveRef.current = null;
    resolve?.();
  }, [cleanupMedia]);

  useEffect(() => {
    return () => {
      genRef.current++;
      cleanupMedia();
    };
  }, [cleanupMedia]);

  return {
    isRecording,
    start,
    stop,
    getMergedBlob,
    getSegmentsMeta,
    getSegmentCount,
    clear,
  };
}
