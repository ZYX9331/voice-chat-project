# AD 语音筛查量化规范

本文档是当前 `AD` 筛查评分链的工程真源，覆盖 `Stage1-Stage7`。目标不是生成一个不可解释的总分，而是把每个阶段的原始观察、派生指标、存储字段和后台展示统一起来，保证前端、后端和管理后台使用同一套定义。

## 总体原则

- 评分真源在后端，不在前端。
- 原始观察与派生分数分层存储。
- `results.trackA` / `results.trackB` 只保存阶段级结论，不覆盖原始记录。
- Stage3 改为更接近 MoCA 的注意/工作记忆模块。

## 顶层存储结构

- `adTest.clickReports[]`
  - 原始点击日志，保留完整行为轨迹。
- `adTest.audioUploads[]`
  - 各语音阶段录音、转写、回复和质量信息。
- `adTest.stage3Snapshot`
  - 第 3 阶段本轮任务快照。
- `adTest.stage3Responses`
  - 第 3 阶段结构化作答：
    - `digit_spans[]`
    - `vigilance`
    - `serial_sevens`
- `adTest.results.trackA["<stage>"]`
  - 规则评分主轨。
- `adTest.results.trackB["<stage>"]`
  - 复述/音频专项轨。

统一结果结构：

```json
{
  "stage": 3,
  "result": {},
  "updatedAt": "ISO-8601",
  "source": "rule_based_fallback"
}
```

## Stage1 日常对话

### 临床目标

- 观察自然表达
- 观察停顿和找词
- 观察信息密度

### 输入来源

- `audioUploads[]` 中 `stage == 1` 的 `transcript`

### 派生量化指标

- `is_off_topic`
- `hesitation_count`
- `repetition_count`
- `info_density`
- `transcript_length`

### 存储

- `results.trackA["1"].result`

### 后台展示

- `信息密度 + 停顿次数`

## Stage2 看图说话

### 临床目标

- 观察场景信息点覆盖
- 观察事件逻辑组织

### 输入来源

- `audioUploads[]` 中 `stage == 2` 的 `transcript`

### 派生量化指标

- `has_mother`
- `has_spilled_water`
- `has_boy`
- `has_falling_stool`
- `has_cookie_jar`
- `has_cookies`
- `has_boy_reaching`
- `has_boy_on_stool`
- `has_tap_running`
- `has_window`
- `has_sink`
- `has_dishes`
- `has_cabinet`
- `has_mother_unaware`
- `has_water_on_floor`
- `logic_level`
- `iu_count`

### 存储

- `results.trackA["2"].result`

### 后台展示

- `逻辑等级 + 信息点数`

## Stage3 注意与工作记忆

### 临床目标

- 评估数字广度
- 评估目标保持和警觉性
- 评估连续心算和工作记忆更新

### 输入来源

- 后端题库真源：`backend/app/features/ad_test/stage3_bank.py`
- `adTest.stage3Snapshot`
- `adTest.stage3Responses`

### 快照结构

`stage3Snapshot` 由后端生成并持久化。当前包含三类任务：

```json
{
  "digitSpanTrials": [
    {
      "id": "forward_digits",
      "mode": "forward",
      "instruction": "请听我说一串数字，听完后按顺序重复一遍。",
      "promptDigits": [2, 4, 8, 1, 5],
      "expectedDigits": [2, 4, 8, 1, 5],
      "scoreValue": 1
    },
    {
      "id": "backward_digits",
      "mode": "backward",
      "instruction": "请再听一串数字，听完后倒着说一遍。",
      "promptDigits": [4, 2, 7],
      "expectedDigits": [7, 2, 4],
      "scoreValue": 1
    }
  ],
  "vigilanceTask": {
    "id": "tap_on_one",
    "instruction": "接下来我会念一串数字。每次听到数字 1，就点一下按钮。",
    "promptDigits": [5, 2, 1, 3, 9, 4, 1, 1, 8, 0, 6, 2, 1, 5, 1, 9, 4, 5, 1, 1, 1, 4, 1, 9, 0, 5, 1, 1, 2],
    "targetDigit": 1,
    "maxErrorsForPoint": 1
  },
  "serialSevensTask": {
    "id": "serial_subtract_60",
    "instruction": "请从 60 开始，每次减去 7，把结果依次说出来。",
    "startNumber": 60,
    "expectedAnswers": [53, 46, 39, 32, 25]
  }
}
```

### 原始观察字段

#### `stage3Responses.digit_spans[]`

- `trialId`
- `kind`
- `mode`
- `instruction`
- `promptDigits`
- `expectedDigits`
- `selectedDigits`
- `isCorrect`
- `createdAt`

#### `stage3Responses.vigilance`

- `kind`
- `selectedIndices`
- `expectedIndices`
- `createdAt`

#### `stage3Responses.serial_sevens`

- `kind`
- `startNumber`
- `expectedAnswers`
- `answers`
- `createdAt`

### 记录规则

- `clickReports` 保留完整点击日志。
- 结构化响应只记录第一次有效作答。
- 前端不再计算分数，只负责上报和阶段完成。
- 阶段完成通过 `POST /api/v1/ad-test/stage/complete` 触发结算。

### 派生量化指标

保存到 `results.trackA["3"].result`：

- `digit_span_score`
- `digit_span_total`
- `digit_span_trials`
- `vigilance_score`
- `vigilance_task`
- `serial_sevens_score`
- `serial_sevens_total`
- `serial_sevens`
- `attention_working_memory_score`
- `attention_working_memory_total`
- `completion_status`

### 评分规则

- 数字正背：完全正确记 1 分。
- 数字倒背：完全正确记 1 分。
- 警觉性：目标点击错误数不超过 `maxErrorsForPoint` 记 1 分。
- 连续减 7：
  - 4-5 个正确记 3 分
  - 2-3 个正确记 2 分
  - 1 个正确记 1 分
  - 0 个正确记 0 分

总分：

- `attention_working_memory_score = digit_span_score + vigilance_score + serial_sevens_score`
- `attention_working_memory_total = 6`

### 后台展示

- `数字广度 x/2`
- `警觉性 x/1`
- `连续减7 x/3`
- 逐题展示数字广度、警觉性命中/漏点/误点、连续减 7 各次答案

## Stage4 物品命名

### 临床目标

- 评估命名能力
- 观察语义替代和迂回表达

### 输入来源

- `audioUploads[]` 中 `stage == 4` 的 `transcript`

### 派生量化指标

- `correct_count`
- `total`
- `accuracy`
- `items[]`
  - `index`
  - `target`
  - `transcript`
  - `is_correct`
  - `paraphasia_type`

### 存储

- `results.trackA["4"].result`

### 后台展示

- `命名 x/y`

## Stage5 延迟回忆

### 临床目标

- 评估对前序材料的延迟提取能力

### 输入来源

- `audioUploads[]` 中 `stage == 5` 的 `transcript`
- `results.trackA["2"].result`

### 派生量化指标

- `stage2_recall_count`
- `stage4_recall_count`
- `recall_accuracy`

### 存储

- `results.trackA["5"].result`

### 后台展示

- `回忆准确率`

## Stage6 语义流畅性

### 临床目标

- 评估语义流畅性
- 观察重复与越类

### 输入来源

- `audioUploads[]` 中 `stage == 6` 的 `transcript`

### 派生量化指标

- `valid_count`
- `perseveration_errors`
- `category_errors`

### 存储

- `results.trackA["6"].result`

### 后台展示

- `有效数 + 重复数`

## Stage7 复述任务

### 临床目标

- 评估句子复述能力
- 观察音韵和句法保持

### 输入来源

- `audioUploads[]` 中 `stage == 7` 的 `transcript`

### 派生量化指标

- `items[]`
  - `index`
  - `target`
  - `transcript`
  - `accuracy_rate`
- `average_accuracy_rate`

### 存储

- `results.trackB["7"].result`

### 后台展示

- `复述准确率`

## MoCA-like 汇总映射

当前汇总仍是近似映射，不是原版 MoCA 总分。第 3 阶段映射如下：

- `attention_3 = round((attention_working_memory_score / 6) * 3)`

也就是说，Stage3 现在直接承担 MoCA-like 的注意/工作记忆域，不再使用旧的“图片指认 + 是非判断”代理逻辑。
