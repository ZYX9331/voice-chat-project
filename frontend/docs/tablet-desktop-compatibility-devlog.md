# Tablet Desktop Compatibility Development Log

This document follows:

- [tablet-desktop-compatibility-plan.md](./tablet-desktop-compatibility-plan.md)

## Summary

This round focused on the shared runtime foundation instead of a framework rewrite.

Implemented:

- desktop-mode viewport lock for tablets
- app-height stabilization for browser UI chrome changes
- shared compatibility runtime provider
- global notices for offline / slow network / portrait guidance / audio unlock
- fullscreen wiring for the main pages
- audio autoplay recovery path
- initial stylus vs finger tuning for the MoCA drawing canvas
- companion auto-scroll fix so the top bar is no longer pushed away by page-level scroll behavior

## What Was Built

### 1. Tablet desktop-mode viewport lock

Files:

- [frontend/index.html](../index.html)

Implemented:

- detect coarse-pointer tablet-like devices early in the HTML entry
- switch viewport to a fixed desktop width
- disable zoom in that runtime path
- sync a shared `--app-height` CSS variable before React mounts

Reason:

- avoid responsive breakpoint collapse and browser zoom drift
- avoid delayed layout correction after the app already rendered

### 2. Shared compatibility runtime

Files:

- [frontend/src/shared/runtime/CompatibilityProvider.tsx](../src/shared/runtime/CompatibilityProvider.tsx)
- [frontend/src/shared/runtime/CompatibilityBanners.tsx](../src/shared/runtime/CompatibilityBanners.tsx)
- [frontend/src/main.tsx](../src/main.tsx)
- [frontend/src/app/App.tsx](../src/app/App.tsx)

Implemented runtime state:

- online / offline
- slow-network detection
- landscape / portrait detection
- fullscreen capability and toggle
- coarse pointer detection
- last pointer type
- audio unlock state
- autoplay blocked state

Implemented UI:

- global offline banner
- global slow-network banner
- portrait guidance banner
- audio unlock recovery banner

### 3. Desktop shell stabilization

Files:

- [frontend/src/app/App.css](../src/app/App.css)
- [frontend/src/app/App.tsx](../src/app/App.tsx)
- [frontend/src/features/companion/pages/CompanionPage.tsx](../src/features/companion/pages/CompanionPage.tsx)
- [frontend/src/features/ad-test/pages/AdTestPage.tsx](../src/features/ad-test/pages/AdTestPage.tsx)
- [frontend/src/features/admin/pages/AdScreeningAdminPage.tsx](../src/features/admin/pages/AdScreeningAdminPage.tsx)

Implemented:

- replace key `100vh` usage with `var(--app-height)` on main shells
- add `desktop-ui` shell markers for the major pages
- add desktop-locked CSS overrides at the end of the cascade
- prevent companion history auto-collapse when the desktop viewport is intentionally locked

Reason:

- browser chrome on tablets changes visual height while keeping CSS viewport behavior inconsistent
- the app needs one consistent shell model across companion, ad-test, admin, and login

### 4. Fullscreen entry points

Files:

- [frontend/src/features/chat/components/Topbar.tsx](../src/features/chat/components/Topbar.tsx)
- [frontend/src/features/companion/pages/CompanionPage.tsx](../src/features/companion/pages/CompanionPage.tsx)
- [frontend/src/features/ad-test/pages/AdTestPage.tsx](../src/features/ad-test/pages/AdTestPage.tsx)
- [frontend/src/features/admin/pages/AdScreeningAdminPage.tsx](../src/features/admin/pages/AdScreeningAdminPage.tsx)

Implemented:

- fullscreen toggle capability in the shared runtime
- fullscreen action in companion / ad-test topbar settings
- fullscreen action in admin page actions

### 5. Audio autoplay recovery

Files:

- [frontend/src/features/chat/hooks/useTtsPlayback.ts](../src/features/chat/hooks/useTtsPlayback.ts)
- [frontend/src/features/chat/components/ChatMessageList.tsx](../src/features/chat/components/ChatMessageList.tsx)
- [frontend/src/features/admin/components/AdminStageConversationSection.tsx](../src/features/admin/components/AdminStageConversationSection.tsx)

Implemented:

- unified unlock path before playback
- autoplay-blocked state reporting
- visible recovery action through the global banner

Reason:

- tablet Chrome autoplay policy is gesture-gated and was previously treated as a best-effort side effect

### 6. Stylus / finger tuning

Files:

- [frontend/src/features/ad-test/components/moca/SketchCanvas.tsx](../src/features/ad-test/components/moca/SketchCanvas.tsx)

Implemented:

- pointer-type-aware default stroke sizing
- preserve touch behavior while giving pen input a finer stroke

## What Was Not Fully Implemented Yet

### 1. Real-device validation checklist

Not yet added:

- scripted per-device QA checklist inside the repo
- browser-matrix verification notes

### 2. Low-bandwidth request retry strategy

Current state:

- network state is visible globally

Not yet added:

- request queueing
- retry/backoff per feature
- staged reconnection for session hydration and audio fetches

### 3. Fullscreen persistence rules

Current state:

- fullscreen can be entered and exited

Not yet added:

- preferred auto-enter policy by page
- page-specific fullscreen affordance tuning

### 4. Orientation-specific layout tuning

Current state:

- portrait is explicitly warned about

Not yet added:

- dedicated portrait desktop-canvas fallback design

## Verification

Executed:

```powershell
npm.cmd run build
```

Result:

- build passed successfully

## Recommended Next Steps

1. Test on the actual tablet in both landscape and portrait with desktop mode enabled.
2. Verify companion page history load, proactive message playback, and replay audio.
3. Verify AD test drawing with finger and stylus separately.
4. Verify fullscreen entry from companion, ad-test, and admin.
5. If specific pages still differ from PC, continue with page-level finish work instead of changing frameworks.
