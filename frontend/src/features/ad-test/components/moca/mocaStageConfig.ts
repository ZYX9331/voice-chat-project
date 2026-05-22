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
  4: "告诉我这种动物的名字。",
  5: "现在进入记忆阶段。本页先保留正式题面与流程壳，稍后接入官方词表播报。",
  6: "现在进入注意力阶段。请依次完成数字广度、警觉性和连续减 7。",
  7: "现在进入复述句子阶段。本页先保留正式题面与录音流程壳，稍后接入官方逐句播报。",
  8: "现在，请您讲出尽可能多的能够想到的蔬菜的名字。1 分钟后我叫停。您可以说想起来的任何蔬菜。",
  9: "现在进入抽象思维阶段。本页先保留正式题面与作答流程壳，稍后接入官方词对播报。",
  10: "之前记忆阶段学习过的词语，会在这一页做延迟回忆。本页先保留正式题面壳，稍后接入正式回忆播报。",
  11: "请回答当前的日期和地点信息。",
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
    description: "按指导语在 1 分钟内尽量多说蔬菜名称。",
    cards: ["目标类别：蔬菜", "计时：60 秒", "无需看屏幕，直接口头作答"],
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
> = {
  5: {
    title: "记忆",
    description: "正式词表和双轮学习播报尚未接入，本页先保留标准阶段壳和说明区。",
    cards: ["第一轮即时学习", "第二轮重复学习", "延迟回忆提醒已预留"],
  },
  6: {
    title: "注意",
    description: "正式数字广度、警觉性和连续减 7 的交互页后续单独接入，本页先保留标准阶段壳。",
    cards: ["正序数字广度", "逆序数字广度", "警觉性 / 听到 1 点击", "连续减 7"],
  },
  7: {
    title: "复述句子",
    description: "官方逐句播报尚未接入，本页先保留阶段说明、进度和后续录音位。",
    cards: ["句子 1", "句子 2", "按原句完整复述"],
  },
  9: {
    title: "抽象思维",
    description: "官方词对播报尚未接入，本页先保留正式阶段壳和题型说明。",
    cards: ["示例分类", "正式词对 1", "正式词对 2"],
  },
  10: {
    title: "延迟回忆",
    description: "延迟回忆依赖记忆词表联动，本页先保留正式阶段壳和回忆入口。",
    cards: ["自由回忆", "类别提示位", "多选提示位"],
  },
};

export const MOCA_NAMING_ITEMS = [
  { assetPath: "images/2-1.png", label: "马" },
  { assetPath: "images/2-2.png", label: "老虎" },
  { assetPath: "images/2-3.png", label: "鸭子" },
] as const;
