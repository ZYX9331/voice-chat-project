export type Role = "user" | "assistant";

export type ChatMsg = {
  id: string;
  role: Role;
  text?: string;
  audioId?: string;
  audioUrl?: string;
  inputType?: "text" | "audio";
  createdAt?: string;
  localOnly?: boolean;
  initiative?: boolean;
  topicType?: string;
  triggerReason?: string;
};

export type SessionMeta = {
  id: string;
  title: string;
  createdAt?: string;
  updatedAt?: string;
  lastPreview?: string;
  promptMode?: string;
  patientId?: string;
  adTest?: unknown;
};

export type SessionDetail = {
  id: string;
  title: string;
  createdAt?: string;
  updatedAt?: string;
  messages: ChatMsg[];
  promptMode?: string;
  initiativeEnabled?: boolean;
  initiativeMuted?: boolean;
  unansweredInitiativeCount?: number;
  initiativeTriggerCount?: number;
  initiativeAcceptedCount?: number;
  lastInitiativeAcceptedAt?: string;
  lastAssistantInitiativeAt?: string;
};

export type StreamEvent =
  | {
      type: "start";
      sessionId?: string;
      sessionTitle?: string;
      transcript?: string;
    }
  | { type: "delta"; content?: string }
  | {
      type: "audio_segment";
      segmentId?: string;
      audioUrl?: string;
      audio?: string;
      encoding?: string;
      index?: number;
    }
  | { type: "audio_done" }
  | {
      type: "done";
      stage?: number;
      stageComplete?: boolean;
      suppressAssistantPlaceholder?: boolean;
      serialSevens?: {
        mode?: "serial_sevens";
        action?: "replay_guidance" | "continue_listening" | "complete" | "give_up";
        heardNumbers?: number[];
        acceptedNumbers?: number[];
        validCount?: number;
        repeatUsed?: boolean;
        isComplete?: boolean;
        classification?: "noise" | "number" | "question" | "give_up";
        shouldAdvanceStage?: boolean;
        transcript?: string;
      } | null;
    }
  | { type: "error"; message?: string };
