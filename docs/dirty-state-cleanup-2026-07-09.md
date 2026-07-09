# 工作区清理记录 - 2026-07-09

## 背景

接手时工作区包含 39 个已修改文件和大量未跟踪文件，为上一个带教/开发周期留下的未提交改动。为了给实习生提供干净基线，先执行清理。

## 已执行操作

1. **创建备份分支**：`backup/2026-07-09-pre-cleanup`
   - 注意：`git branch` 只记录当前 commit（`11b91fb`），不保存未提交的工作区改动。
   - 已跟踪但未提交的修改在后续 `git reset --hard HEAD` 后已被丢弃。
   - 未跟踪文件（untracked）不受 reset 影响，仍保留在工作区。

2. **重置已跟踪文件到 HEAD**：`git reset --hard HEAD`
   - 丢弃所有已跟踪文件的未提交修改。
   - 保留所有未跟踪文件（包括新代码、音频素材、文档等）。

3. **删除临时调试脚本**：
   - `tmp_check_audio_levels.py`
   - `tmp_check_audio_url.py`
   - `tmp_check_list_chunk.py`
   - `tmp_check_wav_headers.py`
   - `tmp_check_wav_structure.py`

4. **更新 `.gitignore`**：
   - 忽略运行时日志：`*.log`、`backend/*.log`
   - 忽略密钥目录：`backend/.secrets/`

## 保留的未跟踪文件（仍需后续处理）

### 前端代码（任务 A 会直接用到）
- `frontend/src/features/ad-test/hooks/useRealtimeAsrTask.ts` —— stage 8 流畅性任务 hook
- `frontend/src/features/ad-test/hooks/useSseDrivenMocaStage.ts` —— stage 9-11 SSE 驱动任务 hook

### 后端代码
- `backend/app/features/ad_test/runtime/` —— 运行时辅助模块（asr.py、auth.py、llm.py、sse.py）
- `backend/tests/test_stage8_11_contracts.py` —— stage 8-11 契约测试

### 音频素材
- `assessment-banks/moca-8.3-mandarin/assets/tts-audio/10-mis-*.mp3` —— stage 10 新音频素材

### 文档
- `docs/ai-handoff-context-2026-07-09.md`
- `docs/companion-ui-competitive-analysis-2026-07-08.md`
- `docs/moca-llm-realtime-runtime-review.md`
- `docs/screening-admin-doctor-review-dev-note-2026-07-08.md`
- `docs/stage8-11-runtime-refactor-log.md`
- `docs/xingye-lessons-for-elderly-companion.md`

### 运行时日志（被 `.gitignore` 排除，但当前进程占用无法删除）
- `backend/.run-dev.stderr.log`
- `backend/.run-dev.stdout.log`

### 密钥
- `backend/.secrets/volc_tts_api_key.dpapi` —— 已在 `.gitignore` 中排除，切勿提交

## 当前基线

- 分支：`chore/dev-manual-and-cleanup`
- HEAD：`11b91fb fix: unblock direct ad-test dev entry`
- 已跟踪文件：干净
- 前端 build：通过
- 后端 compileall：通过

## 建议

- 后端 `runtime/` 和 `tests/` 以及 stage 10 音频素材，看起来是合理的新增内容，但属于独立的工作项，建议后续单独评审、提交。
- `backend/.secrets/` 必须持续保持未提交状态。
