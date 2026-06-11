import { getAssessmentBankAssetUrl } from "@features/ad-test/api/adTestApi";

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
  9: "现在进入抽象思维阶段。本页先保留正式题面与作答流程壳，稍后接入官方词对播报。",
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
        [2.525, 0.3, 1.0],
        [6.725, 0.3, 1.0],
        [7.725, 0.3, 1.0],
        [12.925, 0.3, 1.0],
        [15.1, 0.3, 1.0],
        [19.35, 0.3, 1.0],
        [20.375, 0.3, 1.0],
        [21.375, 0.3, 1.0],
        [23.525, 0.3, 1.0],
        [27.95, 0.3, 1.0],
        [28.975, 0.3, 1.0],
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
      audioAssets: [
        "tts-audio/09-abstraction-example-intro.mp3",
        "tts-audio/09-abstraction-question-1.mp3",
      ],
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
    names.push(
      "tts-audio/05-memory-round-1.mp3",
      "tts-audio/05-memory-word-list-round-1.mp3",
      "tts-audio/05-memory-round-2.mp3",
      "tts-audio/05-memory-delay-reminder.mp3"
    );
  }

  if (stage === 8) {
    names.push("tts-audio/08-verbal-fluency-intro.mp3");
  }

  if (stage === 11) {
    names.push(
      "tts-audio/11-orientation-date.mp3",
      "tts-audio/11-orientation-date-follow-up.mp3",
      "tts-audio/11-orientation-location.mp3"
    );
  }

  if (MOCA_MULTI_STEP_STAGE_CONFIG[stage]) {
    for (const step of MOCA_MULTI_STEP_STAGE_CONFIG[stage]) {
      names.push(...step.audioAssets);
    }
  }

  return [...new Set(names)];
}
