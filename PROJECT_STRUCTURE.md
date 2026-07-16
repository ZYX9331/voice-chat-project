# Project Structure

This document describes the refactored source layout. Generated assets such as `backend/data`, `backend/tmp`, `frontend/dist`, `node_modules`, and virtual environments are intentionally omitted from the tree below.

## Layout Principles

- `backend/app/core`: shared backend infrastructure, configuration, models, and storage helpers.
- `backend/app/features`: backend feature domains, each owning its routes and service logic.
- `backend/scripts`: developer-facing scripts and diagnostics.
- `assessment-banks`: battery-level specifications, prompts, and future assets.
- `frontend/src/app`: application shell and top-level composition.
- `frontend/src/features`: feature-oriented frontend modules.
- `frontend/src/shared`: cross-feature frontend utilities and shared configuration.
- `frontend/.env.local`: optional local Vite overrides such as frontend-only mock mode.

## Source Tree

```text
voice-chat-project/
|-- assessment-banks/
|   |-- ad-voice-7-baseline/
|   |   |-- assets/
|   |   |   |-- images/
|   |   |   `-- tts-prompts/
|   |   `-- README.md
|   |-- moca-8.3-mandarin/
|   |   |-- assets/
|   |   |   |-- images/
|   |   |   `-- tts-prompts/
|   |   |-- MoCA-8.3-Mandarin-Instructions.md
|   |   `-- README.md
|   `-- README.md
|-- backend/
|   |-- app/
|   |   |-- core/
|   |   |   |-- config.py
|   |   |   |-- models.py
|   |   |   |-- storage.py
|   |   |   |-- utils.py
|   |   |   `-- __init__.py
|   |   |-- features/
|   |   |   |-- admin/
|   |   |   |   |-- routes.py
|   |   |   |   `-- __init__.py
|   |   |   |-- audio/
|   |   |   |   |-- routes.py
|   |   |   |   |-- service.py
|   |   |   |   `-- __init__.py
|   |   |   |-- auth/
|   |   |   |   |-- routes.py
|   |   |   |   |-- service.py
|   |   |   |   |-- storage.py
|   |   |   |   `-- __init__.py
|   |   |   |-- chat/
|   |   |   |   |-- routes.py
|   |   |   |   |-- service.py
|   |   |   |   `-- __init__.py
|   |   |   |-- companion/
|   |   |   |   |-- strategies/
|   |   |   |   |   |-- base.py
|   |   |   |   |   |-- light_checkin.py
|   |   |   |   |   |-- micro_prompt.py
|   |   |   |   |   |-- registry.py
|   |   |   |   |   |-- topic_continue.py
|   |   |   |   |   `-- __init__.py
|   |   |   |   |-- policy.py
|   |   |   |   |-- routes.py
|   |   |   |   `-- __init__.py
|   |   |   |-- research/
|   |   |   |   |-- asset_ingest.py
|   |   |   |   |-- asset_manifest.py
|   |   |   |   |-- asset_models.py
|   |   |   |   |-- asset_service.py
|   |   |   |   |-- export_service.py
|   |   |   |   |-- routes.py
|   |   |   |   `-- __init__.py
|   |   |   |-- sessions/
|   |   |   |   |-- routes.py
|   |   |   |   |-- service.py
|   |   |   |   `-- __init__.py
|   |   |   `-- tts/
|   |   |       |-- clients/
|   |   |       |   |-- v3_ws_client.py
|   |   |       |   `-- __init__.py
|   |   |       |-- models.py
|   |   |       |-- routes.py
|   |   |       |-- service.py
|   |   |       `-- __init__.py
|   |   |-- main.py
|   |   `-- __init__.py
|   |-- scripts/
|   |   |-- debug_tts_bidirection.py
|   |   |-- debug_tts_v1_http.py
|   |   |-- smoke_test.ps1
|   |   `-- __init__.py
|   |-- debug_tts_bidirection.py
|   |-- debug_tts_v1_http.py
|   |-- main.py
|   |-- requirements.txt
|   |-- run_dev.ps1
|   `-- smoke_test.ps1
|-- frontend/
|   |-- src/
|   |   |-- app/
|   |   |   |-- App.css
|   |   |   `-- App.tsx
|   |   |-- assets/
|   |   |   `-- react.svg
|   |   |-- features/
|   |   |   |-- admin/
|   |   |   |   |-- api/
|   |   |   |   |   `-- adminApi.ts
|   |   |   |   `-- components/
|   |   |   |       `-- AdminSessionsDrawer.tsx
|   |   |   |-- ad-test/
|   |   |   |   |-- api/
|   |   |   |   |   `-- adTestApi.ts
|   |   |   |   |-- components/
|   |   |   |   |   |-- AdTestContainer.tsx
|   |   |   |   |   |-- VoiceRecordButton.tsx
|   |   |   |   |   `-- stages/
|   |   |   |   |       |-- BaseChatStage.tsx
|   |   |   |   |       |-- Stage1Chat.tsx
|   |   |   |   |       |-- Stage2Picture.tsx
|   |   |   |   |       |-- Stage3Comprehension.tsx
|   |   |   |   |       |-- Stage4Naming.tsx
|   |   |   |   |       |-- Stage5Memory.tsx
|   |   |   |   |       |-- Stage6VFT.tsx
|   |   |   |   |       `-- Stage7Repetition.tsx
|   |   |   |   |-- hooks/
|   |   |   |   |   |-- useAdTestStage.ts
|   |   |   |   |   |-- useAudioRecorder.ts
|   |   |   |   |   `-- useCountdown.ts
|   |   |   |   |-- pages/
|   |   |   |   |   `-- AdTestPage.tsx
|   |   |   |   `-- types/
|   |   |   |       `-- adTest.ts
|   |   |   |-- auth/
|   |   |   |   |-- api/
|   |   |   |   |   `-- authApi.ts
|   |   |   |   |-- components/
|   |   |   |   |   `-- LoginCard.tsx
|   |   |   |   `-- hooks/
|   |   |   |       `-- useAuth.ts
|   |   |   |-- chat/
|   |   |   |   |-- api/
|   |   |   |   |   `-- chatApi.ts
|   |   |   |   |-- components/
|   |   |   |   |   |-- ChatMessageList.tsx
|   |   |   |   |   |-- Composer.tsx
|   |   |   |   |   |-- PromptEditor.tsx
|   |   |   |   |   |-- Sidebar.tsx
|   |   |   |   |   |-- StatusBar.tsx
|   |   |   |   |   |-- Topbar.tsx
|   |   |   |   |   `-- TtsPlayerCard.tsx
|   |   |   |   |-- hooks/
|   |   |   |   |   |-- useAudioChat.ts
|   |   |   |   |   |-- useRecorder.ts
|   |   |   |   |   |-- useSessionState.ts
|   |   |   |   |   |-- useTextChat.ts
|   |   |   |   |   `-- useTtsPlayback.ts
|   |   |   |   |-- types/
|   |   |   |   |   `-- chat.ts
|   |   |   |   `-- utils/
|   |   |   |       `-- chatUtils.ts
|   |   |   |-- companion/
|   |   |   |   |-- api/
|   |   |   |   |   `-- companionApi.ts
|   |   |   |   |-- pages/
|   |   |   |   |   `-- CompanionPage.tsx
|   |   |   |   |-- hooks/
|   |   |   |   |   `-- useProactiveChat.ts
|   |   |   |   `-- utils/
|   |   |   |       `-- companionState.ts
|   |   |   `-- research/
|   |   |       `-- api/
|   |   |           `-- researchApi.ts
|   |   |-- shared/
|   |   |   |-- config.ts
|   |   |   |-- devMode.ts
|   |   |   `-- mockBackend.ts
|   |   |-- index.css
|   |   `-- main.tsx
|   |-- tsconfig.app.json
|   `-- vite.config.ts
`-- PROJECT_STRUCTURE.md
```

## Compatibility Notes

- `backend/main.py` is a compatibility re-export; the formal backend entrypoint is `uvicorn app.main:app`.
- `backend/debug_tts_bidirection.py`, `backend/debug_tts_v1_http.py`, and `backend/smoke_test.ps1` remain as compatibility wrappers that delegate into `backend/scripts`.
- Frontend imports now use path aliases:
  - `@app/*`
  - `@features/*`
  - `@shared/*`
- Frontend can run without the backend by setting `VITE_FRONTEND_ONLY=true` in `frontend/.env.local`.
- App shell now routes `/` and `/companion` to `CompanionPage`, and `/ad-test` to `AdTestPage`.
