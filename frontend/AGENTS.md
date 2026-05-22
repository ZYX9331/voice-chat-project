# Frontend

## Stack
- Vite + React + TypeScript
- Entry: main.tsx → App.tsx

## Directory Convention
src/features/<feature>/
  api/        ← all backend calls, nowhere else
  components/ ← UI only, no business logic
  hooks/      ← reusable stateful logic
  types/      ← TypeScript interfaces for this feature

## Rules
- Never call fetch/axios directly in components — always go through api/ layer
- No business logic in components, extract to hooks or api/
- One component per file
- Types must stay in sync with backend core/models.py
- Audio/recording logic belongs in hooks/, not components