type RuntimePayload = Record<string, unknown>;

const STAGE9_QUESTION_FILE_TO_UNIT: ReadonlyMap<string, string> = new Map([
  ["09-abstraction-question-1.mp3", "9-practice"],
  ["09-abstraction-question-2.mp3", "9-pair1"],
  ["09-abstraction-question-3.mp3", "9-pair2"],
] as const);

const STAGE10_WORD_BY_CUE = [
  "leg",
  "cotton",
  "school",
  "tomato",
  "white",
] as const;

function readString(payload: RuntimePayload, key: string) {
  return typeof payload[key] === "string" ? String(payload[key]).trim() : "";
}

export function mapStage9PayloadToMocaUnitId(payload: RuntimePayload) {
  const files = Array.isArray(payload.files)
    ? payload.files.filter((file): file is string => typeof file === "string")
    : [];
  if (files.length > 0) {
    for (const file of files) {
      const unitId = STAGE9_QUESTION_FILE_TO_UNIT.get(file);
      if (unitId) return unitId;
    }
    return null;
  }

  const label = readString(payload, "label");
  if (/^练习[：:]/.test(label)) return "9-practice";
  if (/^题目\s*1[：:]/.test(label)) return "9-pair1";
  if (/^题目\s*2[：:]/.test(label)) return "9-pair2";
  return null;
}

export function mapStage10PayloadToMocaUnitId(payload: RuntimePayload) {
  const audioKey = readString(payload, "audio_key");
  if (audioKey === "stage10_delayed_recall") return "10-free_recall";

  const match = /^stage10_p([1-5])_(category|mc|mc_alt)$/.exec(audioKey);
  if (!match) return null;
  const word = STAGE10_WORD_BY_CUE[Number(match[1]) - 1];
  if (!word) return null;
  return match[2] === "category"
    ? `10-${word}-category`
    : `10-${word}-multiple_choice`;
}

export function mapStage11PayloadToMocaUnitId(payload: RuntimePayload) {
  const state = readString(payload, "state");
  if (
    state === "DATE_OPEN" ||
    state === "DATE_FOLLOWUP" ||
    state === "LOCATION"
  ) {
    return `11-${state}`;
  }
  return null;
}
