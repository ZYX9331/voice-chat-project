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
