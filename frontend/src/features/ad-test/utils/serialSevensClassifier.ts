export type SerialSevensClassification =
  | "noise"
  | "number"
  | "question"
  | "give_up";

const CHINESE_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

const NOISE_EXACT = new Set([
  "嗯",
  "啊",
  "呃",
  "那个",
  "等一下",
  "稍等",
  "让我想想",
  "emmm",
  "umm",
  "um",
  "uh",
]);

const QUESTION_PATTERNS = [
  "多少",
  "减几",
  "减什么",
  "刚才",
  "前面",
  "之前",
  "忘了",
  "什么数",
  "几来着",
] as const;

const GIVE_UP_PATTERNS = [
  "不知道",
  "不会",
  "不记得",
  "想不起来",
  "算不出来",
] as const;

const NOISE_CHARS = new Set("嗯啊呃额哦唔诶欸….,!?？！。，、 ".split(""));

function parseChineseNumber(token: string): number | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  if ([...trimmed].every((char) => char in CHINESE_DIGITS)) {
    let value = 0;
    for (const char of trimmed) {
      value = value * 10 + CHINESE_DIGITS[char]!;
    }
    return value;
  }
  if (!trimmed.includes("十")) return null;
  const [left, right] = trimmed.split("十", 2);
  const tens =
    left === ""
      ? 1
      : left.length === 1 && left in CHINESE_DIGITS
        ? CHINESE_DIGITS[left]!
        : null;
  if (tens === null) return null;
  const ones =
    right === ""
      ? 0
      : right.length === 1 && right in CHINESE_DIGITS
        ? CHINESE_DIGITS[right]!
        : null;
  if (ones === null) return null;
  return tens * 10 + ones;
}

export function extractSerialSevensNumbers(text: string): number[] {
  if (!text) return [];
  const arabic = Array.from(text.matchAll(/\d{1,4}/g))
    .map((match) => Number(match[0]))
    .filter((value) => Number.isFinite(value));
  if (arabic.length > 0) {
    return arabic;
  }
  const values: number[] = [];
  for (const match of text.matchAll(/[零〇一二两三四五六七八九十]{1,4}/g)) {
    const value = parseChineseNumber(match[0]);
    if (value !== null) {
      values.push(value);
    }
  }
  return values;
}

export function isSerialSevensNoise(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (trimmed.length <= 1) return true;
  if (NOISE_EXACT.has(trimmed.toLowerCase())) return true;
  return [...trimmed].every((char) => NOISE_CHARS.has(char));
}

export function classifySerialSevensText(text: string): {
  classification: SerialSevensClassification;
  numbers: number[];
} {
  const trimmed = text.trim();
  if (isSerialSevensNoise(trimmed)) {
    return { classification: "noise", numbers: [] };
  }
  const numbers = extractSerialSevensNumbers(trimmed);
  if (numbers.length > 0) {
    return { classification: "number", numbers };
  }
  if (GIVE_UP_PATTERNS.some((pattern) => trimmed.includes(pattern))) {
    return { classification: "give_up", numbers: [] };
  }
  if (QUESTION_PATTERNS.some((pattern) => trimmed.includes(pattern))) {
    return { classification: "question", numbers: [] };
  }
  return { classification: "noise", numbers: [] };
}
