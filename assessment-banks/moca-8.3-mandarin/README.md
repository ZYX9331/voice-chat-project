# MoCA-8.3-Mandarin

This folder is the implementation workspace for the Mandarin MoCA 8.3 battery.

Current status:

- Added to the screening entry selector.
- Set as the default selected battery in the intake form.
- Official administration guidance has been organized into `MoCA-8.3-Mandarin-Instructions.md`, based on the official instructions PDF.
- Fixed TTS review checklist is stored at `assets/tts-prompts/MoCA-8.3-Mandarin-TTS-Review-Checklist.md`.
- Fixed TTS generation manifest is stored at `assets/tts-prompts/fixed-tts-manifest.json`.
- Orientation follow-up dialogue prompt is stored at `orientation-ai-prompt.md`.
- Stage-level AI dialogue decisions are stored at `ai-dialogue-stage-map.md`.
- Stable battery metadata is stored at `battery.json`.
- Stable runtime decisions are stored at `runtime-contract.md`.
- Image file naming and render-mode mapping are stored at `assets/images/asset-manifest.json`.

Planning baseline:

- Source priority for future writing and implementation:
  - official instructions PDF for administration/scoring boundaries
  - translation certificate PDF for language-version provenance
  - `MoCA-8.3-Mandarin-Instructions.md` for engineering-ready task notes
  - `battery.json` and `runtime-contract.md` for runtime structure
  - `fixed-tts-manifest.json`, TTS review checklist, and `orientation-ai-prompt.md` for spoken delivery
- Scope of this folder:
  - build a strict `MoCA-8.3-Mandarin` battery spec
  - keep runtime decisions repo-backed and tablet-web oriented
  - separate fixed prompts, scoring logic, assets, and AI follow-up rules
- Delivery order:
  - finalize spec and scoring source of truth
  - freeze prompt and asset packages
  - wire runtime stage by stage
  - add QA and manual-review checkpoints before calling the battery complete

Planned contents to finish:

### 1. Exact stage/task mapping

Write the remaining stage definitions around the already-stable runtime shell:

- Stages `1-3`: keep drawing-first workflow exactly as fixed in `runtime-contract.md`.
- Stage `4`: sequential naming with `2-1.png`, `2-2.png`, `2-3.png`, plus accepted-answer mapping and image order freeze.
- Stage `5`: immediate learning and delayed-reminder flow, with explicit distinction between non-scored learning rounds and later delayed recall.
- Stage `6`: split into forward digits, backward digits, vigilance, and serial subtraction as separate sub-tasks under one attention stage.
- Stage `7`: sentence repetition with exact target lines and strict verbatim scoring.
- Stage `8`: timed vegetable fluency with start, reminder, and stop prompt boundaries.
- Stage `9`: abstraction with one example item and two scored formal items, plus allowed abstraction-level answers.
- Stage `10`: delayed recall, with room for later MIS cueing support as a separate stored result.
- Stage `11`: orientation as fixed TTS opening plus AI follow-up, not a single long fixed script.

For each stage, the final written spec should explicitly state:

- `taskId` / task type
- prompt source
- required assets
- expected input mode
- stored artifact type
- scoring owner: rule-based, AI-assisted, or manual review

### 2. Images and printable visual stimuli

Complete the asset plan as a controlled package instead of a loose file dump:

- Keep `assets/images/asset-manifest.json` as the index for stage-to-file mapping.
- Treat Stage `1`, `2`, and `4` assets as frozen runtime dependencies once validated.
- Add provenance notes for every visual item: official adaptation, engineering redraw, or temporary internal placeholder.
- Record which assets are screen-only and which also need print-safe export.
- For prompts with spatial/deictic language, plan synchronized UI highlighting rather than audio-only playback.

### 3. Fixed TTS prompt texts

Finish the spoken prompt package in two layers:

- fixed prompts that should remain pre-generated or cacheable TTS
- follow-up prompts that should remain dialogic and controlled by prompt logic

The current writing direction should be:

- use `fixed-tts-manifest.json` as the machine-readable source of truth
- use `MoCA-8.3-Mandarin-TTS-Review-Checklist.md` as the human review version
- keep orientation opening fixed, but leave date/location completion to `orientation-ai-prompt.md`
- avoid pure TTS for prompts that require visible pointing such as "start from here" or "this kind"

### 4. Scoring mapping

The unwritten scoring plan should be completed as a battery-level scoring spec:

- per-stage raw score
- accepted answers / synonym tables where needed
- error rules and zero-score conditions
- delayed recall vs MIS storage separation
- education bonus rule: `<= 12` years adds `1`, capped at `30`

Priority scoring work:

- Stage `4` naming answer table
- Stage `6` attention sub-task scoring
- Stage `7` sentence-level verbatim checks
- Stage `8` valid-word counting and repetition/category-error rules
- Stage `9` acceptable abstraction classes
- Stage `10` delayed recall plus later MIS cue result structure
- Stage `11` six orientation points and exact correctness boundary

### 5. Implementation notes

The remaining implementation notes should stop at engineering decisions and not restate the whole manual:

- how each stage maps to frontend presentation mode
- what gets persisted as audio, strokes, structured answers, or mixed artifacts
- where manual review is mandatory before automation is trusted
- which prompts must not be exposed verbatim on-screen
- which parts are already strict MoCA-aligned and which parts are still migration work from the older screening flow

Recommended next documents if this folder is expanded further:

- `stage-spec.md`
- `scoring-spec.md`
- `answer-acceptance.md`
- `asset-provenance.md`
- `qa-checklist.md`

Current fixed interfaces:

- Stage 1 reference asset: `assets/images/1-1.svg`
- Stage 2 reference asset: `assets/images/1-2.svg`
- Stage 3: blank canvas, no reference asset
- Stage 4 prompt images: `assets/images/2-1.png`, `assets/images/2-2.png`, `assets/images/2-3.png`

Important:

- The current runtime screening flow has not yet been fully switched to a strict MoCA 8.3 end-to-end implementation.
- At this stage, this folder and selector prepare the project structure and source materials for that migration.
