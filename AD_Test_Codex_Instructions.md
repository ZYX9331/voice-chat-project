# AD 筛查模块 - 前端开发指令文档
# 版本：v1 | 供 Codex 直接阅读使用

---

## 写在最前面：你的任务

你需要为一个 AI 驱动的阿尔茨海默症（AD）语言能力筛查系统实现前端界面。

这个系统会引导老年患者完成 7 个阶段的语言测试，每个阶段有不同的 UI 和交互方式。

**在开始写任何代码之前，请完整阅读本文档。**

---

## 一、项目背景与技术栈

### 项目结构（Monorepo）

```
项目根目录/
├── frontend/          ← 你负责的部分
│   ├── src/
│   │   ├── features/
│   │   │   ├── companion/     ← 已有的陪伴模式，不要动
│   │   │   └── ad-test/       ← 你要实现的筛查模式
│   │   └── App.tsx            ← 路由已配置：/ad-test → AdTestPage
│   └── public/
│       └── images/            ← 静态图片资源
└── backend/           ← 不属于本次任务范围
```

### 前端技术栈

- **框架：** Vite + React + TypeScript
- **样式：** Tailwind CSS
- **图标库：** lucide-react
- **路由：** React Router（已配置）
- **请求：** 参考 `frontend/src/features/companion/api/` 的现有封装模式
- **SSE：** 复用项目现有的 SSE 流式请求实现，不新建 WebSocket 连接

### 路由现状

`/ad-test` 路由已存在，指向 `frontend/src/features/ad-test/pages/AdTestPage.tsx`，当前是占位符，你需要实现它。

---

## 二、核心设计理念

### 用户是老年患者

- 所有按钮要大、清晰
- 字体要大
- 交互要简单，不要复杂的多步操作
- 界面要安静，不要花哨的动效（录音动效除外）

### 阶段切换由内部状态 + SSE done 驱动

`AdTestPage` 内部管理 `stage` 状态，初始值为 `1`。

每次收到一次 SSE `done` 事件后，当前阶段递增 `1`，直到 `7` 为止。

测试完成后，`useAdTestStage.ts` 返回 `isActive = false`。

### 录音上传统一走 API

所有阶段的录音结束后，调用统一的上传接口：

```
POST /api/v1/ad-test/audio
Body: FormData { audio: Blob, stage: number }
```

---

## 三、目录结构（你需要创建的）

```
frontend/src/features/ad-test/
├── pages/
│   └── AdTestPage.tsx              ← 总入口页面（已存在，需实现）
├── components/
│   ├── AdTestContainer.tsx         ← Stage 路由容器
│   ├── VoiceRecordButton.tsx       ← 共用录音按钮组件
│   ├── stages/
│   │   ├── Stage1Chat.tsx          ← 自发言语
│   │   ├── Stage2Picture.tsx       ← 图片描述
│   │   ├── Stage3Comprehension.tsx ← 听觉理解
│   │   ├── Stage4Naming.tsx        ← 命名测试
│   │   ├── Stage5Memory.tsx        ← 延迟记忆
│   │   ├── Stage6VFT.tsx           ← 语言流畅性
│   │   └── Stage7Repetition.tsx    ← 复述测试
├── hooks/
│   ├── useAdTestStage.ts           ← 根据内部 stage 状态返回 { stage, isActive }
│   ├── useCountdown.ts             ← 60 秒倒计时
│   └── useAudioRecorder.ts         ← 录音（先检查是否已有）
├── api/
│   └── adTestApi.ts                ← 点击上报、音频上传
└── types/
    └── adTest.ts                   ← 类型定义
```

---

## 四、类型定义

**文件：** `frontend/src/features/ad-test/types/adTest.ts`

```typescript
export type TestStage = 1 | 2 | 3 | 4 | 5 | 6 | 7

export interface AdTestState {
  stage: TestStage
  isActive: boolean
}

export interface ClickReportPayload {
  clicked: string
  stage: TestStage
}

export interface Stage3Item {
  target: string
  distractors: string[]
}
```

---

## 五、API 层

**文件：** `frontend/src/features/ad-test/api/adTestApi.ts`

参考 `frontend/src/features/companion/api/` 的现有封装模式实现以下两个函数：

```typescript
// 上报点击结果（Stage 3 图片指认、是/否按钮）
reportClick(payload: ClickReportPayload): Promise<void>
// POST /api/v1/ad-test/click

// 上传录音文件
uploadAudio(audio: Blob, stage: TestStage): Promise<void>
// POST /api/v1/ad-test/audio
// Body: FormData { audio: Blob, stage: number }
```

---

## 六、Hooks

### useAdTestStage

**文件：** `frontend/src/features/ad-test/hooks/useAdTestStage.ts`

- 不新建 WebSocket 连接
- `stage` 状态由 `AdTestPage` 内部管理，初始值为 `1`
- 每次收到一次 SSE `done` 事件后，`stage + 1`
- 返回：`{ stage: TestStage, isActive: boolean }`
- 当所有阶段完成后，`isActive` 设为 `false`

### useCountdown

**文件：** `frontend/src/features/ad-test/hooks/useCountdown.ts`

```typescript
// 接口
useCountdown(totalSeconds?: number, onComplete?: () => void)

// 返回
{
  secondsLeft: number,
  isRunning: boolean,
  start: () => void,
  stop: () => void,
  reset: () => void
}
```

- 默认 totalSeconds = 60
- secondsLeft 归零时自动调用 stop() 和 onComplete()

### useAudioRecorder

**文件：** `frontend/src/features/ad-test/hooks/useAudioRecorder.ts`

- **先检查项目中是否已有此 hook**，有则直接从原位置重新导出
- 若不存在，封装 MediaRecorder API：

```typescript
// 返回
{
  isRecording: boolean,
  start: () => void,
  stop: () => void,
  audioBlob: Blob | null
}
```

---

## 七、共用组件：VoiceRecordButton

**文件：** `frontend/src/features/ad-test/components/VoiceRecordButton.tsx`

这是整个筛查模式最核心的交互组件，几乎每个 Stage 都会用到。

### Props

```typescript
interface VoiceRecordButtonProps {
  onRecordingComplete: (audioBlob: Blob) => void  // 录音结束回调
  maxSeconds?: number   // 最大录音秒数，默认不限制（传 60 则用于 VFT）
  showCountdown?: boolean  // 是否显示倒计时数字（VFT 阶段用）
  disabled?: boolean
}
```

### 外观与行为

**待机状态**
- 横向长条按钮，圆角（border-radius 充分圆润）
- 宽度约 70% 屏幕宽，居中显示
- 文字："点击说话"，字体大，清晰
- 深色背景，浅色文字

**录音中状态**
- 文字隐藏，替换为波形动效
- 按钮内部中央显示 7 根竖条
- 竖条颜色与按钮文字颜色一致
- 每根竖条高度做 scaleY 循环动画，形成高低起伏
- 波形从左向右传导：每根竖条 animation-delay 依次递增（0ms, 80ms, 160ms, 240ms, 320ms, 400ms, 480ms）
- 动画：ease-in-out，scaleY 在 0.3 到 1.0 之间循环，周期 0.9s
- 每根竖条：宽度 3px，高度基准 20px，间距 4px

**交互逻辑**
- 第一次点击：开始录音，切换到录音状态
- 第二次点击：停止录音，触发 onRecordingComplete(audioBlob)
- 如果设置了 maxSeconds，达到时间自动停止并触发回调

### 动画配置（在 tailwind.config.ts 中注册）

```javascript
keyframes: {
  waveBar: {
    '0%, 100%': { transform: 'scaleY(0.3)' },
    '50%': { transform: 'scaleY(1.0)' },
  }
},
animation: {
  'wave-bar': 'waveBar 0.9s ease-in-out infinite',
}
```

---

## 八、AdTestContainer（Stage 路由容器）

**文件：** `frontend/src/features/ad-test/components/AdTestContainer.tsx`

- 使用当前 `{ stage, isActive }` 状态获取当前阶段
- isActive 为 false 时显示"测试已结束"或空白
- 根据 stage 渲染对应组件：

```typescript
switch (stage) {
  case 1: return <Stage1Chat />
  case 2: return <Stage2Picture />
  case 3: return <Stage3Comprehension />
  case 4: return <Stage4Naming />
  case 5: return <Stage5Memory />
  case 6: return <Stage6VFT />
  case 7: return <Stage7Repetition />
}
```

---

## 九、各 Stage 组件实现规范

---

### Stage 1：自发言语（Stage1Chat.tsx）

**临床目标：** 评估自然状态下的语言流畅度

**UI 布局**
```
┌─────────────────────────────┐
│  [阶段标题：第一阶段 · 日常对话]  │
│                             │
│  [聊天消息区域，滚动]          │
│                             │
│  [VoiceRecordButton]        │
└─────────────────────────────┘
```

**行为**
- 展示 AI 与患者的对话历史
- 患者录音结束后，调用 `uploadAudio(blob, 1)`
- 无时间限制

---

### Stage 2：图片描述（Stage2Picture.tsx）

**临床目标：** 评估信息提取与逻辑构建能力

**UI 布局**
```
┌─────────────────────────────┐
│  [阶段标题：第二阶段 · 看图说话]  │
│                             │
│  ┌─────────────────────┐   │
│  │  Cookie Theft 图片   │   │
│  │  (占上半屏约 40%)    │   │
│  └─────────────────────┘   │
│                             │
│  [聊天消息区域]               │
│                             │
│  [VoiceRecordButton]        │
└─────────────────────────────┘
```

**图片资源：** `public/images/stage2/cookie-theft.svg`

**行为**
- 图片始终展示在上方，不会消失
- 患者录音结束后，调用 `uploadAudio(blob, 2)`
- 无时间限制

---

### Stage 3：听觉理解（Stage3Comprehension.tsx）

**临床目标：** 评估词级理解和句级理解

**包含两个子阶段，顺序进行：**

#### 子阶段 A：图片指认

**UI 布局**
```
┌─────────────────────────────┐
│  [阶段标题：第三阶段 · 听指令]   │
│                             │
│  [AI 语音指令文字显示区]       │
│                             │
│  ┌────┐ ┌────┐ ┌────┐ ┌────┐│
│  │图1 │ │图2 │ │图3 │ │图4 ││  ← 4-6 张图片网格
│  └────┘ └────┘ └────┘ └────┘│
│                             │
└─────────────────────────────┘
```

**图片资源：** `public/images/stage3/targets/` 和 `public/images/stage3/distractors/`

**行为**
- 无录音按钮
- 患者点击图片后，调用 `reportClick({ clicked: 图片名称, stage: 3 })`
- 当前版本先不依赖 WebSocket 切换题目，题目切换由组件内部状态管理

#### 子阶段 B：是/否判断

**UI 布局**
```
┌─────────────────────────────┐
│  [阶段标题：第三阶段 · 是或否]   │
│                             │
│  [AI 问题文字显示，大字体]      │
│                             │
│   ┌──────────┐ ┌──────────┐ │
│   │    是    │ │   不是   │ │  ← 两个大按钮
│   └──────────┘ └──────────┘ │
└─────────────────────────────┘
```

**行为**
- 无录音按钮
- 患者点击"是"或"不是"后，调用 `reportClick({ clicked: "是"/"否", stage: 3 })`
- 按钮要足够大，老年人容易点击

---

### Stage 4：命名测试（Stage4Naming.tsx）

**临床目标：** 评估命名性失语程度

**UI 布局**
```
┌─────────────────────────────┐
│  [阶段标题：第四阶段 · 这是什么] │
│  [进度：3 / 10]              │
│                             │
│  ┌─────────────────────┐   │
│  │     物品图片         │   │
│  │  (居中，清晰展示)    │   │
│  └─────────────────────┘   │
│                             │
│  [聊天消息区域]               │
│                             │
│  [VoiceRecordButton]        │
└─────────────────────────────┘
```

**图片资源：** `public/images/stage4/`，按序号命名：
```
01-watch.svg, 02-pencil.svg, 03-glasses.svg, 04-scissors.svg,
05-wrench.svg, 06-binoculars.svg, 07-scale.svg, 08-rhino.svg,
09-snail.svg, 10-palette.svg
```

**行为**
- 内部维护 currentItem 状态（0-9）
- 患者录音结束后：
  1. 调用 `uploadAudio(blob, 4)`
  2. 等待约 1 秒
  3. 自动切换到下一张图片（currentItem + 1）
- 显示进度"X / 10"
- 10 张全部完成后，等待当前轮 SSE `done` 后进入下一阶段

---

### Stage 5：延迟记忆测试（Stage5Memory.tsx）

**临床目标：** 评估延迟回忆能力

**UI 布局**
```
┌─────────────────────────────┐
│  [阶段标题：第五阶段 · 回忆一下] │
│                             │
│  [聊天消息区域，滚动]          │
│                             │
│  [VoiceRecordButton]        │
└─────────────────────────────┘
```

**行为**
- 与 Stage 1 UI 完全相同，仅标题不同
- 患者录音结束后，调用 `uploadAudio(blob, 5)`
- 无时间限制

---

### Stage 6：语言流畅性（Stage6VFT.tsx）

**临床目标：** 评估语义检索与执行功能（1分钟内说出尽可能多的动物）

**UI 布局**
```
┌─────────────────────────────┐
│  [阶段标题：第六阶段 · 说动物]   │
│                             │
│  [聊天消息区域]               │
│                             │
│  ┌───────────────────────┐  │
│  │       45              │  │  ← 倒计时数字，大字体
│  │      秒               │  │
│  └───────────────────────┘  │
│                             │
│  [VoiceRecordButton         │
│   showCountdown={true}      │
│   maxSeconds={60}]          │
└─────────────────────────────┘
```

**行为**
- 倒计时区域默认不显示（等患者点击开始后才显示）
- 患者点击录音按钮后：
  1. 开始录音
  2. 显示 60 秒倒计时
  3. 倒计时更新每秒刷新
- 患者可提前点击结束，或 60 秒到自动结束
- 录音结束后调用 `uploadAudio(blob, 6)`

---

### Stage 7：复述测试（Stage7Repetition.tsx）

**临床目标：** 评估听觉理解与语言复述路径

**UI 布局**
```
┌─────────────────────────────┐
│  [阶段标题：第七阶段 · 跟我说]   │
│  [难度：1 / 3]               │
│                             │
│  [聊天消息区域]               │
│                             │
│  [VoiceRecordButton]        │
└─────────────────────────────┘
```

**行为**
- 内部维护 currentSentence 状态（0-2，对应三个难度）
- 患者录音结束后：
  1. 调用 `uploadAudio(blob, 7)`
  2. 切换到下一个难度
- 显示进度"X / 3"
- 三句全部完成后，等待后端推送下一阶段或测试结束信号

---

## 十、AdTestPage（总入口）

**文件：** `frontend/src/features/ad-test/pages/AdTestPage.tsx`

```
┌─────────────────────────────┐
│  [顶部导航：AD 筛查模式]      │
│  [返回陪伴模式 按钮]          │
├─────────────────────────────┤
│                             │
│  [AdTestContainer]          │
│  （根据 stage 渲染对应组件）  │
│                             │
└─────────────────────────────┘
```

- 如果 isActive 为 false 且 stage 未开始，显示等待界面："测试即将开始，请稍候"
- 如果测试已结束（stage > 7），显示："测试已完成，感谢您的配合"

---

## 十一、静态资源目录结构

你需要在 `public/images/` 下创建以下目录结构（图片文件暂时用占位图，目录必须建好）：

```
public/images/
├── stage2/
│   └── cookie-theft.svg          ← 项目内自制 Cookie Theft 类线稿
├── stage3/
│   ├── targets/                  ← 目标图片（杯子、钥匙等常见物品）
│   │   ├── cup.svg
│   │   ├── key.svg
│   │   └── ...
│   └── distractors/              ← 干扰图片（同语义类别）
│       ├── bowl.svg
│       ├── plate.svg
│       └── ...
└── stage4/
    ├── 01-watch.svg
    ├── 02-pencil.svg
    ├── 03-glasses.svg
    ├── 04-scissors.svg
    ├── 05-wrench.svg
    ├── 06-binoculars.svg
    ├── 07-scale.svg
    ├── 08-rhino.svg
    ├── 09-snail.svg
    └── 10-palette.svg
```

---

## 十二、Stage 状态推进规范

| 触发条件 | 前端行为 |
|---------|---------|
| 收到一次 SSE `done` 事件 | `AdTestPage` 内部 `stage + 1` |
| `stage` 递增到最后一个阶段后再次完成 | `useAdTestStage.ts` 返回 `isActive = false` |

---

## 十三、REST API 规范

| 方法 | 路径 | 请求体 | 用途 |
|------|------|--------|------|
| POST | `/api/v1/ad-test/click` | `{ clicked: string, stage: number }` | 图片指认、是否按钮点击上报 |
| POST | `/api/v1/ad-test/audio` | FormData: `{ audio: Blob, stage: number }` | 录音文件上传 |

---

## 十四、开发顺序建议

按以下顺序实现，每步完成后验证再继续：

1. `types/adTest.ts` — 类型定义
2. `api/adTestApi.ts` — API 封装
3. `hooks/useAudioRecorder.ts` — 检查是否已有，没有则新建
4. `hooks/useCountdown.ts` — 倒计时
5. `hooks/useAdTestStage.ts` — 内部 stage 状态派生
6. `components/VoiceRecordButton.tsx` — 录音按钮（最核心，先做好）
7. `components/stages/Stage1Chat.tsx` — 最简单的 Stage，验证整体流程
8. `components/AdTestContainer.tsx` — Stage 路由容器
9. `pages/AdTestPage.tsx` — 总入口
10. Stage 2-7 各组件 — 逐个实现

---

## 十五、注意事项

- **不要动 `frontend/src/features/companion/` 下的任何文件**
- **不要改动 `App.tsx` 的路由配置**（已配置好 `/ad-test`）
- 所有组件使用 TypeScript，不要用 `any`
- 图片加载失败时要有 fallback 处理（显示物品名称文字）
- 录音权限被拒绝时要有错误提示
- 每个 Stage 组件独立，不要互相引用（通过 AdTestContainer 统一管理）
- 不新建 WebSocket 连接，沿用项目现有 SSE 实时机制

---

*文档版本：v1 | 对应流程文档：AD_Test_Flow_v3.md*
