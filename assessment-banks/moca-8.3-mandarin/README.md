# MoCA-8.3-Mandarin

This folder is the implementation workspace for the Mandarin MoCA 8.3 battery.

Current status:

- Added to the screening entry selector.
- Set as the default selected battery in the intake form.
- Official administration guidance has been organized into a markdown note in this folder.
- TTS-ready administration prompts are stored at `assets/tts-prompts/MoCA-8.3-Mandarin-Administration-Prompts.md`.
- Fixed TTS review checklist is stored at `assets/tts-prompts/MoCA-8.3-Mandarin-TTS-Review-Checklist.md`.
- Fixed TTS generation manifest is stored at `assets/tts-prompts/fixed-tts-manifest.json`.
- Orientation follow-up dialogue prompt is stored at `orientation-ai-prompt.md`.
- Stable battery metadata is stored at `battery.json`.
- Stable runtime decisions are stored at `runtime-contract.md`.
- Image file naming and render-mode mapping are stored at `assets/images/asset-manifest.json`.

Planned contents:

- exact stage/task mapping
- images and printable visual stimuli
- fixed TTS prompt texts
- scoring mapping
- implementation notes

Current fixed interfaces:

- Stage 1 reference asset: `assets/images/1-1.svg`
- Stage 2 reference asset: `assets/images/1-2.svg`
- Stage 3: blank canvas, no reference asset

Important:

- The current runtime screening flow has not yet been fully switched to a strict MoCA 8.3 end-to-end implementation.
- At this stage, this folder and selector prepare the project structure and source materials for that migration.
