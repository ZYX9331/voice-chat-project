# Backend

## Stack
- Python + FastAPI
- Entry: main.py (only does app setup + include_router, nothing else)

## Directory Convention
backend/app/features/<feature>/
  routes.py   ← request/response only, no logic
  service.py  ← all business logic
  storage.py  ← feature-specific data access (optional)

backend/core/
  models.py   ← shared Pydantic models, source of truth for types
  config.py   ← env vars only, never hardcode credentials
  storage.py  ← shared storage utilities

## Rules
- routes.py only: validate input, call service, return response
- All logic in service.py — routes.py must stay thin
- External integrations (TTS WebSocket etc.) wrapped in their own module, not inline
- data/ files accessed only through storage layer, never directly in service
- .env for all secrets, never commit credentials