export type LlmDialogueStage = 8 | 9 | 10 | 11;

export type LlmDialogueSpeaker = "examiner" | "participant" | "system";

export type LlmDialogueEntry = {
  id: string;
  stage: LlmDialogueStage;
  speaker: LlmDialogueSpeaker;
  content: string;
  createdAt: string;
};

export type LlmDialogueEntryInput = Pick<
  LlmDialogueEntry,
  "stage" | "speaker" | "content"
>;

export type LlmDialogueByStage = Record<LlmDialogueStage, LlmDialogueEntry[]>;

export const LLM_DIALOGUE_STAGES: LlmDialogueStage[] = [8, 9, 10, 11];

export function createEmptyLlmDialogueByStage(): LlmDialogueByStage {
  return {
    8: [],
    9: [],
    10: [],
    11: [],
  };
}
