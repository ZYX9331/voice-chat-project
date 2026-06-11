import type { TestStage } from "@features/ad-test/types/adTest";

type MocaDrawingTaskConfigBase = {
  stage: TestStage;
  title: string;
  goal: string;
  taskId: string;
  taskType: "trail-making" | "copy-drawing" | "clock-drawing";
  promptText: string;
  canvasWidth: number;
  canvasHeight: number;
};

type OverlayDrawingTaskConfig = MocaDrawingTaskConfigBase & {
  backgroundMode: "overlay";
  backgroundAssetPath: string;
  backgroundSourceWidth: number;
  backgroundSourceHeight: number;
  backgroundFit?: "contain" | "cover" | "stretch";
};

type ExampleDrawingTaskConfig = MocaDrawingTaskConfigBase & {
  backgroundMode: "example";
  backgroundAssetPath: string;
};

type BlankDrawingTaskConfig = MocaDrawingTaskConfigBase & {
  backgroundMode: "blank";
  backgroundAssetPath?: undefined;
};

export type MocaDrawingTaskConfig =
  | OverlayDrawingTaskConfig
  | ExampleDrawingTaskConfig
  | BlankDrawingTaskConfig;

export const MOCA_DRAWING_TASKS: MocaDrawingTaskConfig[] = [
  {
    stage: 1,
    title: "交替连线",
    goal: "按数字和汉字的递增顺序交替连线",
    taskId: "moca-trail-making",
    taskType: "trail-making",
    promptText:
      "数字和汉字都有各自的递增顺序。请您按照递增的顺序，从一个数字连到一个汉字，用一条连线交替连接这些数字和汉字。从这里开始，然后连线到汉字（一），然后连到数字②，这样连下去。最后连到这里。",
    canvasWidth: 920,
    canvasHeight: 520,
    backgroundAssetPath: "images/1-1.svg",
    backgroundMode: "overlay",
    backgroundSourceWidth: 293,
    backgroundSourceHeight: 305,
    backgroundFit: "contain",
  },
  {
    stage: 2,
    title: "视结构技能（床）",
    goal: "照着例图临摹一个尽量一样的图形",
    taskId: "moca-bed-copy",
    taskType: "copy-drawing",
    promptText: "按照这个图案，画个一样的图，要尽量画得一模一样。",
    canvasWidth: 920,
    canvasHeight: 520,
    backgroundAssetPath: "images/1-2.svg",
    backgroundMode: "example",
  },
  {
    stage: 3,
    title: "视结构技能（钟）",
    goal: "画一个时钟并标出 10 点 05 分",
    taskId: "moca-clock-drawing",
    taskType: "clock-drawing",
    promptText: "请您画一个时钟，标出时钟的全部数字，时钟指针显示时间为 10 点 05 分。",
    canvasWidth: 920,
    canvasHeight: 520,
    backgroundMode: "blank",
  },
];

export function getMocaDrawingTask(stage: TestStage) {
  return MOCA_DRAWING_TASKS.find((item) => item.stage === stage) || null;
}
