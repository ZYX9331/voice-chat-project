import { getAssessmentBankAssetUrl } from "@features/ad-test/api/adTestApi";
import {
  buildMocaLocalNavigationUnits,
  type MocaLocalNavigationUnit,
} from "@features/ad-test/components/moca/mocaLocalNavigation";

export const MOCA_TOTAL_STAGES = 11;

export const MOCA_STAGE_META = [
  { stage: 1, title: "交替连线", goal: "按数字和汉字的递增顺序交替连线" },
  { stage: 2, title: "视结构技能（床）", goal: "照着例图临摹一个尽量一样的图形" },
  { stage: 3, title: "视结构技能（钟）", goal: "画一个时钟，并标出 10 点 05 分" },
  { stage: 4, title: "命名", goal: "依次说出屏幕中动物的名称" },
  { stage: 5, title: "记忆", goal: "完成即时学习与记忆提示阶段" },
  { stage: 6, title: "注意", goal: "完成数字广度、警觉性和连续减 7" },
  { stage: 7, title: "复述句子", goal: "按语音提示完成句子复述" },
  { stage: 8, title: "词语流畅性", goal: "1 分钟内尽量多说蔬菜名称" },
  { stage: 9, title: "抽象思维", goal: "按提示概括两组词语的共同类别" },
  { stage: 10, title: "延迟回忆", goal: "回忆此前记忆阶段学习过的词语" },
  { stage: 11, title: "定向", goal: "回答当前日期与地点相关问题" },
] as const;

export const MOCA_FIXED_STAGE_TEXT: Record<number, string> = {
  1: "数字和汉字都有各自的递增顺序。请您按照递增的顺序，从一个数字连到一个汉字，用一条连线交替连接这些数字和汉字。从这里开始，然后连线到汉字（一），然后连到数字 2，这样连下去。最后连到这里。",
  2: "按照左上示范图案，画一个一样的图形，要尽量画得一模一样。",
  3: "请您画一个时钟，标出时钟的全部数字，时钟指针显示时间为十点零五分。",
  4: "告诉我这种动物的名字。",
  5: "现在进入记忆阶段。本页先保留正式题面与流程壳，稍后接入官方词表播报。",
  6: "现在进入注意力阶段。请依次完成数字广度、警觉性和连续减 7。",
  7: "现在进入复述句子阶段。本页先保留正式题面与录音流程壳，稍后接入官方逐句播报。",
  8: "现在，请您讲出尽可能多的能够想到的蔬菜的名字。1 分钟后我会叫停。您可以说想到起来的任何蔬菜。",
  9: "现在进入抽象思维阶段。请先根据语音提示完成练习，再依次回答两道正式题。",
  10: "之前记忆阶段学习过的词语，会在这一页做延迟回忆。本页先保留正式题面壳，稍后接入正式回忆播报。",
  11: "请回答当前的日期和地点信息。",
};

export const MOCA_FIXED_STAGE_AUDIO: Record<number, string> = {
  1: getAssessmentBankAssetUrl("moca-8.3-mandarin", "tts-audio/01-trail-making.mp3"),
  2: getAssessmentBankAssetUrl("moca-8.3-mandarin", "tts-audio/02-bed-copy.mp3"),
  3: getAssessmentBankAssetUrl("moca-8.3-mandarin", "tts-audio/03-clock-drawing.mp3"),
  8: getAssessmentBankAssetUrl("moca-8.3-mandarin", "tts-audio/08-verbal-fluency-intro.mp3"),
};

export const MOCA_SIMPLE_RECORD_STAGE_CONFIG: Record<
  number,
  {
    title: string;
    description: string;
    cards?: string[];
    maxSeconds?: number;
    buttonLabel?: string;
  }
> = {
  8: {
    title: "词语流畅性",
    description: "",
    cards: ["计时：60 秒", "无需看屏幕，直接口头作答"],
    maxSeconds: 60,
    buttonLabel: "开始 1 分钟作答",
  },
  11: {
    title: "定向",
    description: "请根据指导语回答当前日期、星期和地点信息。",
    cards: ["日期", "星期", "地点名称", "所在城市"],
    buttonLabel: "开始口头作答",
  },
};

export const MOCA_PLACEHOLDER_STAGE_CONFIG: Record<
  number,
  {
    title: string;
    description: string;
    cards: string[];
  }
> = {};

export const MOCA_NAMING_ITEMS = [
  { assetPath: "images/2-1.png", label: "马", audioAssetName: "tts-audio/04-naming-1.mp3" },
  { assetPath: "images/2-2.png", label: "老虎", audioAssetName: "tts-audio/04-naming-2.mp3" },
  { assetPath: "images/2-3.png", label: "鸭子", audioAssetName: "tts-audio/04-naming-3.mp3" },
] as const;

export const MOCA_MEMORY_TRIALS = [
  {
    label: "即时学习第 1 轮",
    audioAssets: [
      "tts-audio/05-memory-round-1.mp3",
      "tts-audio/05-memory-word-list-round-1.mp3",
    ],
    completionAudioAssets: [],
  },
  {
    label: "即时学习第 2 轮",
    audioAssets: [
      "tts-audio/05-memory-round-2.mp3",
      "tts-audio/05-memory-word-list-round-1.mp3",
    ],
    completionAudioAssets: ["tts-audio/05-memory-delay-reminder.mp3"],
  },
] as const;

export type MocaMultiStep = {
  label: string;
  audioAssets: string[];
  mode?: "voice" | "click";
  targetWindows?: Array<[number, number, number]>;
};

export const MOCA_MULTI_STEP_STAGE_CONFIG: Record<number, MocaMultiStep[]> = {
  6: [
    {
      label: "正序数字广度 - 请重复听到的数字",
      audioAssets: [
        "tts-audio/06-1-digit-span-forward.mp3",
        "tts-audio/06-1-digit-span-forward-sequence.mp3",
      ],
    },
    {
      label: "逆序数字广度 - 请倒序重复听到的数字",
      audioAssets: [
        "tts-audio/06-2-digit-span-backward.mp3",
        "tts-audio/06-2-digit-span-backward-sequence.mp3",
      ],
    },
    {
      label: "警觉性 - 听到“一”时请迅速点击下方按钮",
      audioAssets: [
        "tts-audio/06-3-vigilance-intro.mp3",
        "tts-audio/06-3-vigilance.mp3",
      ],
      mode: "click",
      targetWindows: [
        [2.4, 0, 1.0],
        [6.6, 0, 1.0],
        [7.623, 0, 1.0],
        [12.815, 0, 1.0],
        [14.935, 0, 1.0],
        [19.2, 0, 1.0],
        [20.24, 0, 1.0],
        [21.259, 0, 1.0],
        [23.391, 0, 1.0],
        [27.781, 0, 1.0],
        [28.85, 0, 1.0],
      ],
    },
    {
      label: "连续减 7 - 请从 60 开始连续减 7",
      audioAssets: ["tts-audio/06-4-serial-sevens.mp3"],
    },
  ],
  7: [
    {
      label: "句子 1 - 请完整复述",
      audioAssets: [
        "tts-audio/07-sentence-repetition-intro-1.mp3",
        "tts-audio/07-sentence-repetition-line-1.mp3",
      ],
    },
    {
      label: "句子 2 - 请完整复述",
      audioAssets: [
        "tts-audio/07-sentence-repetition-intro-2.mp3",
        "tts-audio/07-sentence-repetition-line-2.mp3",
      ],
    },
  ],
  9: [
    {
      label: "示例 - 桔子和香蕉属于哪一类？",
      audioAssets: ["tts-audio/09-abstraction-question-1.mp3"],
    },
    {
      label: "题目 1 - 锤子和螺丝刀属于哪一类？",
      audioAssets: ["tts-audio/09-abstraction-question-2.mp3"],
    },
    {
      label: "题目 2 - 火柴和台灯属于哪一类？",
      audioAssets: ["tts-audio/09-abstraction-question-3.mp3"],
    },
  ],
  10: [
    {
      label: "请回忆之前学习的词语，说出你记得的",
      audioAssets: ["tts-audio/10-delayed-recall.mp3"],
    },
  ],
};

const MOCA_RECALL_CUE_WORDS = [
  {
    key: "leg",
    label: "腿",
    categoryAudio: "tts-audio/10-mis-leg-category.mp3",
    multipleChoiceAudio: "tts-audio/10-mis-leg-mc.mp3",
  },
  {
    key: "cotton",
    label: "棉布",
    categoryAudio: "tts-audio/10-mis-cotton-category.mp3",
    multipleChoiceAudio: "tts-audio/10-mis-cotton-mc.mp3",
  },
  {
    key: "school",
    label: "学校",
    categoryAudio: "tts-audio/10-mis-school-category.mp3",
    multipleChoiceAudio: "tts-audio/10-mis-school-mc.mp3",
  },
  {
    key: "tomato",
    label: "西红柿",
    categoryAudio: "tts-audio/10-mis-tomato-category.mp3",
    multipleChoiceAudio: "tts-audio/10-mis-tomato-mc.mp3",
  },
  {
    key: "white",
    label: "白色",
    categoryAudio: "tts-audio/10-mis-white-category.mp3",
    multipleChoiceAudio: "tts-audio/10-mis-white-mc.mp3",
  },
] as const;

type NavigationUnitWithoutStage = Omit<MocaLocalNavigationUnit, "stage">;

const drawingUnits: Record<number, NavigationUnitWithoutStage> = {
  1: {
    id: "1-drawing",
    kind: "drawing",
    label: "交替连线",
    audioAssets: ["tts-audio/01-trail-making.mp3"],
  },
  2: {
    id: "2-drawing",
    kind: "drawing",
    label: "视结构技能（床）",
    audioAssets: ["tts-audio/02-bed-copy.mp3"],
  },
  3: {
    id: "3-drawing",
    kind: "drawing",
    label: "视结构技能（钟）",
    audioAssets: ["tts-audio/03-clock-drawing.mp3"],
  },
};

const navigationUnitsByStage: Record<number, NavigationUnitWithoutStage[]> = {
  1: [drawingUnits[1]],
  2: [drawingUnits[2]],
  3: [drawingUnits[3]],
  4: MOCA_NAMING_ITEMS.map((item, index) => ({
    id: `4-naming-${index + 1}`,
    kind: "voice",
    label: `命名 ${index + 1}：${item.label}`,
    audioAssets: [item.audioAssetName],
    visualAssetPath: item.assetPath,
  })),
  5: MOCA_MEMORY_TRIALS.map((trial, index) => ({
    id: `5-memory-${index + 1}`,
    kind: "voice",
    label: trial.label,
    audioAssets: [...trial.audioAssets],
    completionAudioAssets: trial.completionAudioAssets
      ? [...trial.completionAudioAssets]
      : undefined,
  })),
  6: MOCA_MULTI_STEP_STAGE_CONFIG[6].map((step, index) => ({
    id: `6-attention-${index + 1}`,
    kind: step.mode === "click" ? "click" : "voice",
    label: step.label,
    audioAssets: [...step.audioAssets],
  })),
  7: MOCA_MULTI_STEP_STAGE_CONFIG[7].map((step, index) => ({
    id: `7-repetition-${index + 1}`,
    kind: "voice",
    label: step.label,
    audioAssets: [...step.audioAssets],
  })),
  8: [
    {
      id: "8-fluency",
      kind: "voice",
      label: "词语流畅性",
      audioAssets: ["tts-audio/08-verbal-fluency-intro.mp3"],
    },
  ],
  9: MOCA_MULTI_STEP_STAGE_CONFIG[9].map((step, index) => ({
    id: ["9-practice", "9-pair1", "9-pair2"][index],
    kind: "voice",
    label: step.label,
    audioAssets: [...step.audioAssets],
  })),
  10: [
    {
      id: "10-free_recall",
      kind: "voice",
      label: "自由回忆",
      audioAssets: ["tts-audio/10-delayed-recall.mp3"],
    },
    ...MOCA_RECALL_CUE_WORDS.flatMap((word) => [
      {
        id: `10-${word.key}-category`,
        kind: "voice" as const,
        label: `${word.label}：类别提示`,
        audioAssets: [word.categoryAudio],
        conditional: true,
      },
      {
        id: `10-${word.key}-multiple_choice`,
        kind: "voice" as const,
        label: `${word.label}：选择提示`,
        audioAssets: [word.multipleChoiceAudio],
        conditional: true,
      },
    ]),
  ],
  11: [
    {
      id: "11-DATE_OPEN",
      kind: "voice",
      label: "日期",
      audioAssets: ["tts-audio/11-orientation-date.mp3"],
    },
    {
      id: "11-DATE_FOLLOWUP",
      kind: "voice",
      label: "日期补充",
      audioAssets: ["tts-audio/11-orientation-date-follow-up.mp3"],
      conditional: true,
    },
    {
      id: "11-LOCATION",
      kind: "voice",
      label: "地点",
      audioAssets: ["tts-audio/11-orientation-location.mp3"],
    },
  ],
};

export const MOCA_LOCAL_NAVIGATION_UNITS = buildMocaLocalNavigationUnits(
  MOCA_STAGE_META,
  navigationUnitsByStage
);

export function getStageAudioAssetNames(stage: number): string[] {
  const names: string[] = [];

  if (stage >= 1 && stage <= 3) {
    const map: Record<number, string> = {
      1: "tts-audio/01-trail-making.mp3",
      2: "tts-audio/02-bed-copy.mp3",
      3: "tts-audio/03-clock-drawing.mp3",
    };
    if (map[stage]) names.push(map[stage]);
  }

  if (stage === 4) {
    for (const item of MOCA_NAMING_ITEMS) names.push(item.audioAssetName);
  }

  if (stage === 5) {
    for (const trial of MOCA_MEMORY_TRIALS) {
      names.push(...trial.audioAssets, ...(trial.completionAudioAssets ?? []));
    }
  }

  if (stage === 8) {
    names.push("tts-audio/08-verbal-fluency-intro.mp3");
  }

  if (stage === 11) {
    for (const unit of navigationUnitsByStage[11]) {
      names.push(...unit.audioAssets);
    }
  }

  if (MOCA_MULTI_STEP_STAGE_CONFIG[stage]) {
    for (const step of MOCA_MULTI_STEP_STAGE_CONFIG[stage]) {
      names.push(...step.audioAssets);
    }
  }

  return [...new Set(names)];
}
