export type TestStage = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11;
export type TestBattery = "ad-voice-7-baseline" | "moca-8.3-mandarin";

export interface AdTestState {
  stage: TestStage;
  isActive: boolean;
}

export interface ClickReportPayload {
  clicked: string;
  stage: TestStage;
}

export interface Stage3DigitSpanTrial {
  id: string;
  mode: "forward" | "backward";
  instruction: string;
  promptDigits: number[];
  expectedDigits: number[];
  scoreValue: number;
}

export interface Stage3VigilanceTask {
  id: string;
  instruction: string;
  promptDigits: number[];
  targetDigit: number;
  maxErrorsForPoint: number;
}

export interface Stage3SerialSevensTask {
  id: string;
  instruction: string;
  startNumber: number;
  expectedAnswers: number[];
}

export interface Stage3Snapshot {
  digitSpanTrials: Stage3DigitSpanTrial[];
  vigilanceTask: Stage3VigilanceTask;
  serialSevensTask: Stage3SerialSevensTask;
  createdAt?: string;
}

export interface Stage3Responses {
  digit_spans?: Array<Record<string, unknown>>;
  vigilance?: Record<string, unknown> | null;
  serial_sevens?: Record<string, unknown> | null;
}

export interface SketchPoint {
  x: number;
  y: number;
  t: number;
}

export interface SketchStroke {
  id: string;
  tool: "pen" | "eraser";
  size: number;
  points: SketchPoint[];
}

export interface DrawingArtifactPayload {
  width: number;
  height: number;
  strokes: SketchStroke[];
  svgContent: string;
  backgroundAssetPath?: string;
  durationMs: number;
  viewport?: {
    canvasWidth: number;
    canvasHeight: number;
    background?: {
      sourceWidth: number;
      sourceHeight: number;
      fit: "contain" | "cover" | "stretch";
      placement: {
        x: number;
        y: number;
        width: number;
        height: number;
      };
    };
  };
}

export type AdTestAudioInteractionMode = "serial_sevens";

export interface AdTestAudioReadyOptions {
  shouldAdvanceStage?: boolean;
  advanceImmediately?: boolean;
  skipAudioUpload?: boolean;
  interactionMode?: AdTestAudioInteractionMode;
  transcriptText?: string;
  transcriptSource?: "sauc_realtime";
  _submissionMeta?: Record<string, unknown>;
  _segmentMeta?: Array<{
    segmentIndex: number;
    segmentStartAt: number;
    segmentEndAt: number | null;
    stopReason: string;
    isSystemInterrupted: boolean;
  }>;
}

export type AdTestAudioReadyHandler = (
  blob: Blob,
  options?: AdTestAudioReadyOptions
) => Promise<void> | void;
