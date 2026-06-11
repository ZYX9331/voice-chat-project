import { useStreamAsr } from "@shared/asr/useStreamAsr";
import { AsrTranscriptPanel } from "@shared/asr/AsrTranscriptPanel";
import { useState, useCallback } from "react";

/**
 * 独立 ASR 测试页面 — 绕过所有 Stage 逻辑，直接测试麦克风 → SAUC
 * 访问路径: 在 App.tsx 临时挂载即可
 */
export default function AsrTestPage() {
  const [stage] = useState(6);
  const asr = useStreamAsr({ stage, onTranscript: () => {} });

  const handleStart = useCallback(() => {
    // 用户点击触发 → 确保有 user gesture
    asr.start();
  }, [asr]);

  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="mb-2 text-xl font-semibold">ASR 独立测试</h1>
      <p className="mb-6 text-sm text-slate-500">
        点击按钮开始，对着麦克风说话。如果 rms 仍然为 0，说明问题在浏览器/驱动层面。
      </p>

      <AsrTranscriptPanel
        status={asr.status}
        transcript={asr.transcript}
        error={asr.error}
        debug={asr.debug}
        showDebug
        debugTag="asr-test-page"
      />

      <div className="mt-6 flex gap-3">
        <button
          onClick={asr.status === "idle" ? handleStart : asr.stop}
          disabled={asr.status === "stopping"}
          className="rounded-xl px-6 py-3 text-white font-medium transition-colors"
          style={{
            background:
              asr.status === "recording"
                ? "#dc2626"
                : asr.status === "connecting"
                  ? "#f59e0b"
                  : "#2563eb",
          }}
        >
          {asr.status === "idle"
            ? "开始录音"
            : asr.status === "connecting"
              ? "连接中..."
              : asr.status === "recording"
                ? "停止录音"
                : "停止中..."}
        </button>
      </div>

      <div className="mt-8 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <h2 className="mb-2 text-sm font-semibold">排查指引</h2>
        <ol className="list-inside list-decimal space-y-1 text-xs text-slate-600">
          <li>打开 Chrome DevTools → Console</li>
          <li>点击"开始录音"后看 browser tab 是否出现麦克风图标</li>
          <li>如果 rms = 0：检查 Windows 麦克风设置 → 隐私 → 麦克风访问权限</li>
          <li>如果 rms = 0：检查 Chrome 是否静音了该 Tab（喇叭图标有叉）</li>
          <li>如果 rms = 0：用 <code>chrome://media-internals</code> 查看 audio capture 状态</li>
          <li>如果 rms = 0：在 Console 运行 <code>navigator.mediaDevices.getUserMedia(&#123;audio:true&#125;)</code> 测试</li>
        </ol>
      </div>
    </div>
  );
}
