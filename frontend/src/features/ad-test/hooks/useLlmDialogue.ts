import { useCallback, useEffect, useState } from "react";
import {
  createEmptyLlmDialogueByStage,
  LLM_DIALOGUE_STAGES,
  type LlmDialogueByStage,
  type LlmDialogueEntry,
  type LlmDialogueEntryInput,
} from "@features/ad-test/types/llmDialogue";

const STORAGE_PREFIX = "ad-test-llm-dialogue:";

function isDialogueEntry(value: unknown): value is LlmDialogueEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<LlmDialogueEntry>;
  return (
    typeof entry.id === "string" &&
    LLM_DIALOGUE_STAGES.includes(entry.stage as (typeof LLM_DIALOGUE_STAGES)[number]) &&
    (entry.speaker === "examiner" || entry.speaker === "participant" || entry.speaker === "system") &&
    typeof entry.content === "string" &&
    typeof entry.createdAt === "string"
  );
}

function readStoredDialogue(sessionId: string): LlmDialogueByStage {
  if (!sessionId) return createEmptyLlmDialogueByStage();
  try {
    const stored = window.sessionStorage.getItem(`${STORAGE_PREFIX}${sessionId}`);
    if (!stored) return createEmptyLlmDialogueByStage();
    const parsed = JSON.parse(stored) as Partial<Record<number, unknown>>;
    return LLM_DIALOGUE_STAGES.reduce<LlmDialogueByStage>((result, stage) => {
      const entries = Array.isArray(parsed[stage]) ? parsed[stage].filter(isDialogueEntry) : [];
      result[stage] = entries;
      return result;
    }, createEmptyLlmDialogueByStage());
  } catch {
    return createEmptyLlmDialogueByStage();
  }
}

export function useLlmDialogue(sessionId: string) {
  const [dialogueByStage, setDialogueByStage] = useState<LlmDialogueByStage>(() =>
    readStoredDialogue(sessionId)
  );

  useEffect(() => {
    setDialogueByStage(readStoredDialogue(sessionId));
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) return;
    window.sessionStorage.setItem(
      `${STORAGE_PREFIX}${sessionId}`,
      JSON.stringify(dialogueByStage)
    );
  }, [dialogueByStage, sessionId]);

  const appendDialogueEntry = useCallback((input: LlmDialogueEntryInput) => {
    const content = input.content.trim();
    if (!content) return;
    setDialogueByStage((current) => ({
      ...current,
      [input.stage]: [
        ...current[input.stage],
        {
          id: `${input.stage}-${Date.now()}-${crypto.randomUUID()}`,
          ...input,
          content,
          createdAt: new Date().toISOString(),
        },
      ],
    }));
  }, []);

  return { dialogueByStage, appendDialogueEntry };
}
