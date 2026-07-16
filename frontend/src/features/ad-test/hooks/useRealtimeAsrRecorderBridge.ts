import { useCallback, useRef } from "react";
import { useStreamAsr } from "@shared/asr/useStreamAsr";

export function useRealtimeAsrRecorderBridge(stage: number) {
  const latestTranscriptRef = useRef("");
  const asr = useStreamAsr({
    stage,
    onTranscript: (text) => {
      latestTranscriptRef.current = text.trim();
    },
  });

  const onRecorderStreamStart = useCallback(
    async (stream: MediaStream) => {
      latestTranscriptRef.current = "";
      await asr.start(stream);
    },
    [asr.start]
  );

  const onRecorderStreamStop = useCallback(async () => {
    const finalTranscript = await asr.stop();
    return finalTranscript.trim() || latestTranscriptRef.current;
  }, [asr.stop]);

  const getRealtimeTranscript = useCallback(
    () => latestTranscriptRef.current,
    []
  );

  return {
    onRecorderStreamStart,
    onRecorderStreamStop,
    getRealtimeTranscript,
  };
}
