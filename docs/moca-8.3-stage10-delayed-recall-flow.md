# MoCA 8.3 第 10 题：延迟回忆与 MIS 执行说明

## 依据与范围

- 依据：`MoCA-8.3-Mandarin-Instructions.pdf` 的第 10 题说明。
- 本题的五个目标词沿用第 5 题实际学习并持久化的词表；不能在前端或 SSE 中把词表下发给受试者界面。
- 本题的 MoCA 得分只来自无提示自由回忆，满分 5 分；MIS 是独立的 15 分记忆指标，绝不并入 MoCA `/30`。

## 受试者流程

1. 进入第 10 题，播放 `10-delayed-recall.mp3`。
2. 音频结束后开始自由回忆录音，并显示“我说完了”。自由回忆没有固定时长、没有静默自动结束；只有受试者点击“我说完了”或测评者终止，才能进入下一步。
3. 每个自由回忆成功的词计 MoCA 1 分，同时计 MIS 3 分。
4. 对尚未回忆的词，先逐个播放类别提示；答对计 MIS 2 分。
5. 类别提示后仍未回忆的词，再逐个播放三选一提示；答对计 MIS 1 分。
6. 完成全部未回忆词后结束本题。保存完整审计资料，前端只提示流程完成。

第 9 题中提到过的同名目标词，选择题使用备用音频版本，以避免题间泄漏。

## 音频与时序协议

- 后端 SSE 的 `play_audio` 仅包含不透明 `audio_key`、一次性 `audio_id`、阶段和步骤；不包含目标词、类别、选项、分数、文件路径或结果。`audio_key` 不使用词语或答案的可读名称。
- 前端不保存或映射第 10 题的静态文件名。只会使用当前 `audio_id` 向受保护的音频端点取回二进制音频，再以临时 Blob URL 播放；播放完成时回传同一 `audio_id`。
- 后端只接受当前等待中的 `audio_id`；缺失、过期、重复或旧 `audio_id` 都不推进流程。
- 自由回忆的 `start_recording` 不含 `timeout_seconds`；类别和选择题保留 15 秒操作时限。

## 评分与审计

- 自由回忆：每词 1 分，累计为 `freeScore`，写入 MoCA 第 10 题 `score/maxScore`。
- MIS：`自由回忆数 × 3 + 类别提示答对数 × 2 + 三选一答对数 × 1`，写入 `mis.misTotal`。
- 每个分段保存原始转写、当前提示步骤、LLM 原始返回、判定来源、是否正确、人工复核标志与原因，并按词保存 `wordBreakdown`。
- 类别/选择题 LLM 只接受 JSON 布尔值 `is_correct: true|false` 与 `review_required: true|false`。字符串、缺字段、格式错误或请求异常一律不计分，并标为 `review_required`。
- 自由回忆在 LLM 未配置、请求失败或返回无效 JSON 时同样不自动按字符串匹配计分，返回空命中并标为 `review_required`；这避免短别名被普通句子误命中。
- LLM 请求只发送判定必需字段：自由回忆为 `target_words`、`aliases`、`text`、`already_recalled`；类别提示为 `target_word`、`aliases`、`category_hint`、`text`；三选一为 `target_word`、`aliases`、`options`、`text`。不发送 `mode`、`spoken_prompt` 或重复 `step`。
- 温度固定为 `0`。自由回忆最大输出设为 64 tokens，足以容纳最多五个词和 JSON；线索/选择题设为 32 tokens，足以容纳布尔 JSON。复核原因仅保存短代码：`asr_uncertain`、`llm_unavailable`、`llm_invalid` 或 `llm_error`。
- 三选一回答若完整复述三个播放选项且没有明确作答（例如“手掌、腿、面孔中选一个”），后端固定判错，不能因其中含正确选项而计分；若出现“我选/答案是 + 正确词或正确序号”，或裸正确序号（如“第二个”或“2号”），即使同时枚举和否定另两个选项，仍由 LLM 判定。第一项不把题干中的“中选一个”当作答案，只接受“第一个 / 第一项 / 1号”等明确序号。
- 管理端必须展示：`MoCA 自由回忆 x/5；MIS y/15（MIS 不并入 /30）`，并可查看逐词和逐段审计资料。

## SSE 访问保护

- 第 10 题所有变更请求（初始化、分段提交、停止、音频完成）均使用 Authorization header，不在 URL 写入 Bearer token；后端仍暂时兼容旧 query token，供已发布旧客户端平滑过渡。
- 第 10 题流订阅前，前端以 Authorization header 向 `POST /api/v1/ad-test/recall/stream-ticket` 换取短期不透明 ticket。
- `GET /api/v1/ad-test/recall/stream?ticket=...` 仅接收 ticket，不接收 Bearer token；后端验证有效期后建立连接。
- `GET /api/v1/ad-test/recall/audio/{audio_id}` 仅接受 Authorization header，并且只有当前等待播放的 `audio_id` 可用。端点返回标准 Range 响应；当前音频可重播，旧、重复完成或过期 ID 统一拒绝。
- ticket 到期或流断开时前端重新申请 ticket 连接；新流建立后会以 Authorization header 调用 `POST /api/v1/ad-test/recall/resume`。后端不初始化或重置会话，只按当前运行状态重新发送待播放音频、开始录音或完成事件，恢复断线期间丢失的 SSE 事件。

## 验收边界

- 自由回忆不会因为 8 秒静默、识别到全部词或识别到结束口语而自动结束。
- SSE/UI 对受试者不泄露目标词、类别、选项、词级命中、MIS 或分数。
- 重复或旧音频完成回调不会播放下一段提示或启动录音。
- 断线重连后不会重置第 10 题；丢失的待播放音频或录音开始事件能按原 `audio_id` 恢复。
- 若恢复事件到达时浏览器已经在录音，前端只同步录音状态，不会再次申请麦克风、重置录音器或重启计时器。
- MoCA 总分只读取第 10 题 `score`，不读取 `mis.misTotal`。
