# 待人工确认清单

本清单只记录本次清理中看到但没有自动删除的调试/开发内容。原因通常是：仍被当前开发验证依赖、文件在任务开始前已经是 dirty 状态、或无法确认是不是长期维护工具。

## 1. `/dev/ad-test` 直达筛查补丁

- `frontend/src/app/App.tsx:96`、`frontend/src/app/App.tsx:125`
  - 疑虑：新增 `/dev/ad-test` 路由用于免登录直达指定题目。它是当前开发验证必需功能，但正式上线前应删除或用明确环境开关隔离。
- `frontend/src/features/ad-test/pages/AdTestPage.tsx:309`、`frontend/src/features/ad-test/pages/AdTestPage.tsx:613`、`frontend/src/features/ad-test/pages/AdTestPage.tsx:1465`
  - 疑虑：读取 `stage/patientId/battery` 查询参数、同步 URL、展示 Dev 上一题/暂停/重启/下一题按钮。现在用于逐题验证，正式上线前应删除或隔离。

## 2. Debug pause/stop 事件通道

- `frontend/src/shared/audio/transientAudio.ts:43`
  - 疑虑：`requestDebugPauseRecording()` 是调试暂停入口，目前被 Dev 暂停按钮和录音组件订阅使用。当前调试需要保留，上线前应确认是否改名为正式“全局停止”能力或移除。
- `frontend/src/features/ad-test/components/VoiceRecordButton.tsx:115`
  - 疑虑：按钮组件订阅 debug pause。当前用于 Dev 暂停全部；若正式产品没有此控制，需要移除订阅。
- `frontend/src/features/ad-test/hooks/useMocaPromptFlowController.ts:183`
  - 疑虑：提示语播放控制器订阅 debug pause。当前用于强制停止提示语；若正式产品没有此入口，需要移除。

## 3. 隐藏但仍存在的 ASR debug 面板能力

- `frontend/src/shared/asr/AsrTranscriptPanel.tsx:12`
  - 疑虑：组件仍支持 `showDebug` 和 `debugTag`，但本次已把 MoCA 使用处改成 `showDebug={false}`。如果正式产品不需要这个内部诊断能力，可以删除 prop 和 debug UI。
- `frontend/src/features/ad-test/components/moca/MocaMultiStepStage.tsx:36`
  - 疑虑：`HIDE_DEBUG_STEP_SKIP_FOR_DEMO = true` 只是隐藏小题跳过按钮，不是彻底删除。

## 4. 前端 mock / frontend-only 模式

- `frontend/src/shared/devMode.ts:1`
  - 疑虑：`VITE_FRONTEND_ONLY` 驱动本地 mock 后端。它适合无后端前端开发，但上线构建必须确认环境变量不会开启。
- `frontend/src/shared/mockBackend.ts:30`
  - 疑虑：本地 mock 数据会写入 localStorage。它被多个 API 层引用，不能在不知道部署策略的情况下直接删除。

## 5. 后端 TTS debug 脚本

- `backend/debug_tts_bidirection.py:1`
- `backend/debug_tts_v1_http.py:1`
- `backend/scripts/debug_tts_bidirection.py:12`
- `backend/scripts/debug_tts_v1_http.py:10`
  - 疑虑：文件名和内容都表明是 TTS 调试工具，且 `rg` 未发现产品代码引用。但 `backend/DEV_NOTES.md` 仍把它们列为开发脚本；如果仍要排查 TTS 供应商问题，可以保留，否则可删除并同步 DEV_NOTES。

## 6. 后端产品路径中的 `print` / debug payload

- `backend/app/features/tts/service.py:338`
- `backend/app/features/tts/clients/v3_ws_client.py:346`
- `backend/app/features/chat/routes.py:330`
- `backend/app/features/audio/routes.py:349`
- `backend/app/features/ad_test/routes.py:979`
  - 疑虑：这些文件在本任务开始前已经是 dirty 状态，且部分日志可能是 TTS/ASR 供应商排障所需。本次没有改动，避免把既有未提交后端改动一起 staged。建议后续单独把正式日志迁到 `logging`，把调试 payload 放到受控 debug 开关下。
