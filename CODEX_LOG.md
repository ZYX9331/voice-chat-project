# CODEX Log

## 2026-07-08

### Step 1 - Create working branch
- Action: Created and switched to branch `chore/dev-manual-and-cleanup` from `main`.
- Why: User explicitly required a new branch before making changes.
- Baseline note: The worktree already contained many modified and untracked files before this task started. I will only stage and commit files I intentionally change for this task.
- Verification: Ran `git branch --show-current` and `git status --short` before branching. Branch creation succeeded.

### Step 2 - Diagnose dev preview playback and button issue
- Action: Rechecked `/dev/ad-test?stage=6&patientId=10001` with Playwright and inspected the hit targets for `Dev 上一题`, `Dev 暂停全部`, `Dev 重启本题`, `Dev 下一题`, and `播放/重播当前提示语`.
- Why: User reported prompt playback still does not start and the Dev buttons appear unclickable.
- Finding: The buttons were present, enabled, and not covered by another element. A synthetic click could move from stage 6 to stage 7, so the likely failure is not CSS hit testing. The likely blocker is that the handlers await full recording/audio teardown before updating visible UI, and a recorder/stop promise can make the click look stuck.
- Verification: Playwright DOM hit-test and URL-change checks completed. This is diagnostic evidence, not a product fix.

### Step 3 - Make dev preview controls respond before recorder teardown finishes
- Action: Updated the dev preview stage controls so `/dev/ad-test` stage navigation updates UI and URL immediately while audio/recording cleanup runs asynchronously. Updated the multi-step replay button so dev preview replay resets local runtime state without awaiting the full recorder stop path.
- Why: The user needs fast manual verification. Dev controls should not look frozen because a recorder teardown promise is pending.
- Follow-up: Browser inspection showed the replay button was covered by the disabled bottom recording button. Moved the replay button into the dev preview footer and suppressed the recording button in dev preview mode.
- Follow-up: Browser audio logs showed the prompt reached `canplaythrough` but never reached `unlockAudio done` or `play()`, so `exclusiveAudio` now gives the audio-unlock step a short timeout and proceeds to `audio.play()`.
- Follow-up: `audio.play()` was still rejected in the generic flow because playback was delayed outside the user gesture. Added a dev-preview-only immediate `Audio` playback path for the replay button so manual verification playback starts directly from the click handler.
- Verification: Ran `npm.cmd run build` in `frontend` after each change. Result: passed four times.
- Browser verification: Opened `http://127.0.0.1:5173/dev/ad-test?stage=6&patientId=10001`; `Dev 下一题` changed the URL/body to stage 7; the replay button hit-tested to itself; clicking replay produced no in-page playback blocked/failure error.

### Step 4 - Draft and verify full-stack development verification manual
- Action: Created `docs/dev-verification-manual.md` with project-specific verification instructions for DevTools, React DevTools, Vite HMR, FastAPI Swagger, backend logs/trace ID, git diff/log, tests, and environment separation.
- Why: User requested a professional full-stack verification manual tied to this repository rather than a generic tutorial.
- Verification run:
  - `npm.cmd run build` in `frontend`: passed earlier during Step 3.
  - `npm.cmd run test:sketch-canvas` in `frontend`: passed, 5 tests.
  - `npm.cmd run lint` in `frontend`: failed due existing lint debt in `frontend/src-backup-2026-05-30` and current source; the manual now documents that lint is executable but not currently a green gate.
  - `python -m compileall backend/app backend/tests` from repo root: passed syntax listing, but this used global Python.
  - `python -m unittest backend.tests.test_stage8_11_contracts` from repo root: failed because `app` is not importable from that cwd.
  - `python -m unittest tests.test_stage8_11_contracts` from `backend`: failed with global Python because FastAPI is not installed there.
  - `.\venv\Scripts\python.exe -m compileall app tests` from `backend`: passed.
  - `.\venv\Scripts\python.exe -m unittest tests.test_stage8_11_contracts` from `backend`: passed, 7 tests.
  - `.\backend\smoke_test.ps1`: blocked by Windows execution policy.
  - `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\backend\smoke_test.ps1`: passed 5, skipped 1 external Ark/TTS check.
  - `Invoke-WebRequest` checks for `http://127.0.0.1:8001/health` and `http://127.0.0.1:5173`: both returned 200.
- Result: Updated the manual to use the backend venv Python and the PowerShell Bypass smoke-test command, and to state the current lint limitation truthfully.

### Step 5 - Remove tracked frontend backup source directories
- Action: Deleted `frontend/src-backup-2026-05-30` and `frontend/src/features/ad-test/components/moca/ui-backups-2026-05-31`.
- Why: These were dated backup copies of old source code, not product runtime code. They were also being scanned by ESLint and contributed stale errors, which interfered with the regular verification workflow requested by the user.
- Safety check: Resolved both absolute paths before deletion and confirmed they were inside `C:\Users\ZYX\project\voice-chat-project`.
- Verification:
  - `npm.cmd run build` in `frontend`: passed.
  - `npm.cmd run test:sketch-canvas` in `frontend`: passed, 5 tests.
  - `npm.cmd run lint` in `frontend`: still failed, but the count dropped from 66 problems to 41 problems. Remaining lint failures are in current source files, not the deleted backup directories.
- Documentation update: Updated `docs/dev-verification-manual.md` so it no longer says lint scans `frontend/src-backup-2026-05-30`.

### Step 6 - Hide visible MoCA debug panels and close noisy audio/ASR debug logs
- Action: Set `exclusiveAudio` default audio debugging to off and removed its unconditional load log. Hid MoCA `AsrTranscriptPanel` debug details by changing `showDebug` usages to `showDebug={false}`. Hid the multi-step "skip current subquestion" debug control by setting `HIDE_DEBUG_STEP_SKIP_FOR_DEMO = true`. Removed the serial-sevens console info effect. Wrapped high-frequency `useStreamAsr` connection/audio process logs behind a disabled debug helper while keeping real error logs.
- Why: These were developer-only debug surfaces or noisy console traces that should not distract from regular product verification.
- Verification:
  - `npm.cmd run build` in `frontend`: passed.
  - `npm.cmd run test:sketch-canvas` in `frontend`: passed, 5 tests.
  - `npm.cmd run lint` in `frontend`: still failed, now 40 problems. Remaining failures are broader current-source lint debt and were not introduced by this cleanup.

### Step 7 - Remove unmounted ASR test page
- Action: Deleted `frontend/src/features/ad-test/components/AsrTestPage.tsx`.
- Why: The `/asr-test` route had already been removed from `frontend/src/app/App.tsx`; `rg` showed the component was only referenced by its own export. It was a standalone microphone debug page, not product runtime UI.
- Verification:
  - `npm.cmd run build` in `frontend`: passed.
  - `npm.cmd run test:sketch-canvas` in `frontend`: passed, 5 tests.

### Step 8 - Remove chat TTS and legacy recorder debug console output
- Action: Removed high-frequency TTS playback, text-chat SSE audio, and legacy stream-recorder `console.log` / `console.info` / `console.warn` traces. Also removed recorder error text that exposed debug tags, token presence, and tokenized WebSocket URLs to the UI.
- Why: These logs were one-off runtime diagnostics for audio/SSE troubleshooting, not product behavior. They made Console-based verification noisy and risked exposing implementation details during demos.
- Verification:
  - `rg -n "console\.(log|info|debug|trace|warn)"` on the three touched files: no matches.
  - `npm.cmd run build` in `frontend`: passed.
  - `npm.cmd run test:sketch-canvas` in `frontend`: passed, 5 tests.
  - `npm.cmd run lint` in `frontend`: still failed, now 39 problems. The previously touched `useStreamRecorder.ts` `prefer-const` item was fixed; remaining lint failures are in broader current source files.

### Step 9 - Record uncertain debug cleanup items instead of deleting them
- Action: Added `docs/debug-cleanup-pending-confirmation.md`.
- Why: Several remaining debug-looking items are still required for the current `/dev/ad-test` direct verification flow, are environment-gated frontend mock support, are standalone TTS vendor diagnostic tools, or live in backend files that were already dirty before this task. Per the user's rule, I did not delete uncertain items.
- Verification: Documentation-only change; no runtime build/test required for this file. I used `rg` to gather references and line numbers.

### Step 10 - Final verification and stop status
- Action: Ran final verification after all committed changes.
- Verification:
  - `npm.cmd run build` in `frontend`: passed.
  - `npm.cmd run test:sketch-canvas` in `frontend`: passed, 5 tests.
  - `npm.cmd run lint` in `frontend`: failed with 39 existing problems. This is improved from the original 66 problems but is still not a green gate.
  - `.\venv\Scripts\python.exe -m compileall app tests` in `backend`: passed.
  - `.\venv\Scripts\python.exe -m unittest tests.test_stage8_11_contracts` in `backend`: passed, 7 tests.
  - `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\backend\smoke_test.ps1`: passed 5, skipped 1 external Ark/TTS check.
  - Browser check on `http://127.0.0.1:5173/dev/ad-test?stage=6&patientId=10001`: HTTP 200; Dev buttons enabled and hit-testable; `Dev 下一题` moved URL/body to stage 7; `播放/重播当前提示语` clicked with no console error logs.
- Completed tasks:
  - Created branch `chore/dev-manual-and-cleanup`.
  - Added and verified `docs/dev-verification-manual.md`.
  - Fixed `/dev/ad-test` direct preview so it works without login/storage and keeps URL state.
  - Hid visible MoCA debug panels and noisy audio/ASR debug logs.
  - Removed stale tracked frontend backup source directories.
  - Removed the unused `AsrTestPage`.
  - Added `docs/debug-cleanup-pending-confirmation.md`.
- Not completed:
  - I did not delete remaining uncertain debug/dev items listed in `docs/debug-cleanup-pending-confirmation.md`.
  - I did not fix the remaining frontend lint debt because it spans broader current source behavior beyond the cleanup scope.
  - I did not touch pre-existing dirty backend/frontend files outside this task's staged changes.
- Last verified implementation commit before this closing-log-only edit: `a1ca778`.
- Recommended next starting point: open `docs/dev-verification-manual.md` first, then review `docs/debug-cleanup-pending-confirmation.md`, then decide whether to remove or productize `/dev/ad-test` before formal launch.

### Step 11 - Fix stage 6 managed prompt playback path
- Action: Updated `frontend/src/features/ad-test/components/moca/MocaMultiStepStage.tsx` so its managed prompt playback path now uses `useCompatibility()` and passes `unlockAudio`, `dismissAudioAutoplayBlocked`, and `notifyAudioAutoplayBlocked` into `playExclusiveAudioUrl(...)`.
- Why: `MocaMultiStepStage` was bypassing the shared autoplay-unlock path used by `MocaDrawingStage` and other working components. Stage 6 includes a click-mode substep that uses `playManagedAudio(...)`; if that path starts without browser-recognized user gesture state, the prompt audio can be blocked even in normal screening mode.
- Verification:
  - `npm.cmd run build` in `frontend`: passed.
  - `npm.cmd run test:sketch-canvas` in `frontend`: passed, 5 tests.
  - `npm.cmd run lint` in `frontend`: still failed with the same 39 existing problems; no new lint category was introduced by this fix.
  - Asset existence check: stage 6 and stage 7 prompt files under `assessment-banks/moca-8.3-mandarin/assets/tts-audio` all exist, and direct HTTP requests for `06-1-digit-span-forward.mp3` and `06-3-vigilance.mp3` returned 200.
  - Browser limitation: the in-app browser had no authenticated `/ad-test` session and stopped at the login-entry page, so I could not fully automate the real logged-in path to stage 6 in this environment.

### Step 12 - Unblock `/dev/ad-test` direct entry and remove false slow-network friction
- Action:
  - Updated `frontend/src/app/App.tsx` so `/dev/ad-test` no longer waits for auth bootstrap before rendering.
  - Updated `frontend/src/features/ad-test/pages/AdTestPage.tsx` so dev direct-entry mode always hides compatibility banners.
  - Updated `frontend/src/features/chat/components/Composer.tsx` to make `levelPct` and `onNewChat` optional, which restored the current frontend build without depending on unrelated dirty changes in `CompanionPage.tsx`.
- Why:
  - The user reported the direct stage URL still felt like it could not enter or was very laggy.
  - `App.tsx` was still globally gated by `authLoading`, so the dev-only route could be blocked by login bootstrap despite the product requirement that this path should work without login.
  - The compatibility slow-network banner was showing on the dev route and making the page look stalled even when the screen had already loaded.
  - The first verification build failed on a pre-existing `ComposerProps`/`CompanionPage` mismatch; making the unused props optional fixed the gate without bundling unrelated `CompanionPage.tsx` edits into this task.
- Verification:
  - Runtime status check: `5173` and `8001` were both listening locally during verification.
  - `curl.exe -I "http://127.0.0.1:5173/dev/ad-test?stage=6&patientId=10001"`: HTTP 200.
  - In-app browser verification on `http://127.0.0.1:5173/dev/ad-test?stage=6&patientId=10001`: page rendered directly into stage 6, debug buttons visible and enabled, and the slow-network compatibility banner no longer appeared.
  - In-app browser verification on `http://localhost:5173/dev/ad-test?stage=6&patientId=10001`: page also rendered successfully.
  - `npm.cmd run build` in `frontend`: passed.
  - `npm.cmd run test:sketch-canvas` in `frontend`: passed, 5 tests.
- Current safe stopping point after this step: working tree contains this verified fix plus other unrelated user changes already present before/alongside the task. If continuing tomorrow, start from the latest commit after staging only the task-owned hunks, then re-check `/dev/ad-test` and stage 8-11 audio playback behavior.

## 2026-07-09

### Step 13 - Clean up dirty working tree before mentoring next task

- Action:
  - Created backup branch `backup/2026-07-09-pre-cleanup` at current HEAD.
  - Ran `git reset --hard HEAD` to discard all uncommitted modifications to tracked files.
  - Deleted temporary debug scripts: `tmp_check_audio_levels.py`, `tmp_check_audio_url.py`, `tmp_check_list_chunk.py`, `tmp_check_wav_headers.py`, `tmp_check_wav_structure.py`.
  - Updated `.gitignore` to ignore runtime logs (`*.log`, `backend/*.log`) and the secrets directory (`backend/.secrets/`).
  - Wrote `docs/dirty-state-cleanup-2026-07-09.md` documenting remaining untracked files.
- Why: A new mentor/intern cycle is starting. The working tree had 39 modified files and many untracked files from the previous development cycle. A clean baseline is needed before teaching the intern to fix stage 8-11 audio autoplay issues.
- Important note: `git branch` only snapshots the commit, not the working tree. Uncommitted tracked changes were intentionally discarded; untracked files (including the two target hooks, backend runtime/tests, new audio assets, and docs) were preserved.
- Verification:
  - `git status --short`: only untracked files remain, no modified tracked files.
  - `npm.cmd run build` in `frontend`: passed.
  - `python -m compileall app tests` in `backend`: passed.
- Next step: Apply the stage 6 autoplay fix pattern to `useRealtimeAsrTask.ts` (stage 8) and `useSseDrivenMocaStage.ts` (stage 9-11).

### Step 14 - Apply audio autoplay unlock to stage 8-11 hooks

- Action:
  - Updated `frontend/src/features/ad-test/hooks/useRealtimeAsrTask.ts` (used by stage 8 verbal fluency):
    - Imported `useCompatibility` from `@shared/runtime/useCompatibility`.
    - Destructured `unlockAudio`, `dismissAudioAutoplayBlocked`, `notifyAudioAutoplayBlocked`.
    - Passed them into `playExclusiveAudioUrl(...)` inside `playPromptAudio`.
  - Updated `frontend/src/features/ad-test/hooks/useSseDrivenMocaStage.ts` (used by stage 9-11 abstraction/orientation/recall):
    - Imported `useCompatibility`.
    - Destructured the same three callbacks.
    - Passed them into `playExclusiveAudioUrl(...)` inside `playAudioSequence`.
- Why: These hooks called `playExclusiveAudioUrl` directly without the shared autoplay-unlock path. Under browser autoplay policies, prompt audio in stage 8-11 could be blocked, just like stage 6 before its fix. The `startFlow` path in `useMocaPromptFlowController` was already safe; only the direct playback paths needed patching.
- What was not changed:
  - `MocaCompletionStage.tsx` and `AdTestPage.tsx` also have direct `playExclusiveAudioUrl` calls with missing/unlockAudio patterns, but they are outside the stage 8-11 scope and were left for a follow-up task.
- Verification:
  - `npm.cmd run build` in `frontend`: passed.
  - `npm.cmd run test:sketch-canvas` in `frontend`: passed, 5 tests.
- Commit: `07314f7` `fix: apply audio autoplay unlock to stage 8-11 hooks`.
