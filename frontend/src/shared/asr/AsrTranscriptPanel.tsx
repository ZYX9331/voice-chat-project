import type { AsrStatus, AsrDebugInfo } from "@shared/asr/useStreamAsr";

const HIDE_ASR_TRANSCRIPT_PANEL_FOR_DEMO = false;

type AsrTranscriptPanelProps = {
  status: AsrStatus;
  transcript: string;
  error: string | null;
  debug: AsrDebugInfo;
  /** Optional label override (default: "实时 ASR 转写") */
  label?: string;
  /** If true, show debug info (only renders in DEV mode) */
  showDebug?: boolean;
  debugTag?: string;
};

export function AsrTranscriptPanel({
  status,
  transcript,
  error,
  debug,
  label = "实时 ASR 转写",
  showDebug = false,
  debugTag,
}: AsrTranscriptPanelProps) {
  if (HIDE_ASR_TRANSCRIPT_PANEL_FOR_DEMO) return null;

  const isRecording = status === "recording";

  return (
    <div className="w-full max-w-3xl rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <p className="mb-2 text-xs font-semibold text-slate-500">
        {label}
        {isRecording ? (
          <span className="ml-2 text-emerald-500">● 识别中</span>
        ) : null}
      </p>
      <textarea
        value={transcript}
        readOnly
        rows={3}
        className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 outline-none"
        placeholder="等待识别结果..."
      />
      {error ? (
        <p className="mt-2 text-xs text-rose-500">{error}</p>
      ) : null}
      {showDebug && import.meta.env.DEV ? (
        <div className="mt-2 space-y-0.5">
          {debugTag ? (
            <p className="text-[11px] text-slate-300">debug bundle: {debugTag}</p>
          ) : null}
          <p className="text-[11px] text-slate-300">
            ws hasToken: {String(debug.hasToken)}
          </p>
          <p className="break-all text-[11px] text-slate-300">
            ws url: {debug.wsUrl || "(empty)"}
          </p>
          <p className="text-[11px] text-slate-300">
            input sample rate: {debug.inputSampleRate || 0}
          </p>
          <p className="text-[11px] text-slate-300">
            input rms: {debug.inputRms}
          </p>
          <p className="text-[11px] text-slate-300">
            sent pcm chunks: {debug.sentChunks}
          </p>
          <p className="text-[11px] text-slate-300">
            server received chunks: {debug.serverReceivedChunks}
          </p>
        </div>
      ) : null}
    </div>
  );
}
