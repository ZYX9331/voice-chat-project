# Tablet Desktop Compatibility Plan

## Goal

Make the frontend behave as close as possible to the current PC desktop UI when opened in Chrome on a tablet with "Desktop site" enabled, while reducing browser-specific issues caused by viewport resizing, autoplay policy, touch input differences, and unstable network conditions.

This is not a framework rewrite plan. The current `React + Vite` stack stays in place. The strategy is to add a compatibility runtime layer and then progressively move the key pages onto that layer.

## Scope

Pages in scope for the first compatibility pass:

- Login
- Companion
- AD test
- Screening admin

## Constraints

- Keep existing routes and feature boundaries.
- Prefer shared runtime utilities over page-specific hacks.
- Avoid introducing a second layout system that diverges from the existing desktop UI.

## Compatibility Topics

### 1. Real-device touch validation

Strategy:

- Treat tablet Chrome desktop-mode as a separate runtime profile.
- Collect runtime state from real browser signals instead of inferring from CSS width only.
- Normalize coarse-pointer devices onto the desktop layout path before React renders.

Implementation direction:

- Shared compatibility provider with device, pointer, network, fullscreen, orientation, and audio state.
- Tablet desktop-mode lock at HTML entry.

### 2. Landscape / portrait strategy

Strategy:

- Desktop-like layout is landscape-first.
- Portrait is allowed, but treated as a degraded mode with explicit guidance instead of silent layout collapse.

Implementation direction:

- Keep desktop canvas width stable in tablet desktop-mode.
- Show a global portrait notice when a coarse-pointer device is in portrait.
- Stop mobile breakpoint logic from collapsing desktop shells in tablet desktop-mode.

### 3. Disable zoom

Strategy:

- In tablet desktop-mode, zoom must be disabled to prevent the browser from drifting away from the desktop layout grid.

Implementation direction:

- Override viewport meta in the HTML entry only for the tablet desktop-mode runtime profile.
- Keep the default viewport for ordinary desktop and phone modes.

### 4. Fullscreen mode

Strategy:

- Expose a consistent fullscreen action so the desktop canvas can occupy the entire tablet display.

Implementation direction:

- Add shared fullscreen capability detection and toggle actions.
- Surface the action in existing page controls instead of creating a parallel UI system.

### 5. Stylus / finger differences

Strategy:

- Detect last pointer type globally.
- Keep handwriting/drawing interactions optimized for `pen` and still usable with `touch`.

Implementation direction:

- Tune drawing stroke defaults by pointer type.
- Preserve `touch-action: none` for drawing surfaces.
- Keep pointer-type-aware refinements isolated to drawing features.

### 6. Audio autoplay strategy

Strategy:

- Treat audio as "gesture-unlocked" runtime state instead of assuming autoplay will work.
- If autoplay is blocked, downgrade gracefully and provide a clear recovery action.

Implementation direction:

- Shared audio unlock helper using user gesture + `AudioContext` resume path.
- Global notice when autoplay remains blocked.
- TTS and replay actions call the shared unlock path before playback.

### 7. Low bandwidth / offline recovery

Strategy:

- Detect offline and slow-network states centrally.
- Show user-facing state early rather than waiting for request failures.

Implementation direction:

- Global network banner for offline / slow connection.
- Mark reconnection as a first-class runtime event.
- Leave request retry policy as a second-stage task after the global runtime is stable.

## Development Phases

### Phase 1: Runtime foundation

- Tablet desktop-mode viewport lock
- Shared app-height variable
- Shared compatibility provider
- Shared audio unlock handling
- Shared network / orientation / fullscreen state

### Phase 2: Shell integration

- Companion page integration
- AD test integration
- Admin page integration
- Login shell integration

### Phase 3: Input and recovery refinement

- Pointer-aware drawing tuning
- More precise offline recovery flows
- Real-device validation checklist

## First-pass deliverables

- Shared compatibility runtime
- Global compatibility notices
- Desktop-locked tablet layout path
- Fullscreen action wiring
- Audio unlock wiring
- Initial stylus vs finger tuning for the MoCA drawing canvas

## Risks

- "Exactly identical" rendering across all tablet Chrome variants cannot be guaranteed by CSS alone because browser UI chrome, GPU text rendering, and device pixel ratios still differ.
- Disabling zoom improves layout stability but reduces accessibility flexibility.
- Fullscreen support can vary by user gesture timing and browser policy.

## Definition of done for this pass

- Tablet Chrome desktop-mode no longer falls into phone/tablet responsive collapse for the main shells.
- Companion topbar and composer remain stable during history load and playback.
- Audio autoplay failures become recoverable through a visible user action.
- Offline and slow-network states are visible globally.
- Orientation and fullscreen behavior are explicit rather than implicit.
