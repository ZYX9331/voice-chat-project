import assert from "node:assert/strict";
import test from "node:test";
import {
  mapStage9PayloadToMocaUnitId,
  mapStage10PayloadToMocaUnitId,
  mapStage11PayloadToMocaUnitId,
} from "../src/features/ad-test/components/moca/mocaRuntimeUnitMapping.ts";

test("Stage 9 maps only real question playback or recording labels", () => {
  assert.equal(
    mapStage9PayloadToMocaUnitId({
      type: "play_audio",
      files: ["09-abstraction-question-1.mp3"],
      label: "练习：橘子和香蕉",
    }),
    "9-practice"
  );
  assert.equal(
    mapStage9PayloadToMocaUnitId({
      type: "play_audio",
      files: ["09-abstraction-question-2.mp3"],
      label: "题目 1：锤子和螺丝刀",
    }),
    "9-pair1"
  );
  assert.equal(
    mapStage9PayloadToMocaUnitId({
      type: "start_recording",
      label: "题目 2：火柴和台灯",
    }),
    "9-pair2"
  );
  assert.equal(
    mapStage9PayloadToMocaUnitId({
      type: "play_audio",
      files: ["09-abstraction-hint.mp3"],
      label: "练习：橘子和香蕉",
    }),
    null
  );
  assert.equal(
    mapStage9PayloadToMocaUnitId({
      type: "play_audio",
      files: ["09-abstraction-example-reveal.mp3"],
      label: "练习：橘子和香蕉",
    }),
    null
  );
});

test("Stage 10 maps exact audio_key values and leaves MIS intro on the current unit", () => {
  assert.equal(
    mapStage10PayloadToMocaUnitId({ audio_key: "stage10_delayed_recall" }),
    "10-free_recall"
  );
  assert.equal(
    mapStage10PayloadToMocaUnitId({ audio_key: "stage10_p1_category" }),
    "10-leg-category"
  );
  assert.equal(
    mapStage10PayloadToMocaUnitId({ audio_key: "stage10_p3_mc" }),
    "10-school-multiple_choice"
  );
  assert.equal(
    mapStage10PayloadToMocaUnitId({ audio_key: "stage10_p5_mc_alt" }),
    "10-white-multiple_choice"
  );
  assert.equal(
    mapStage10PayloadToMocaUnitId({ audio_key: "stage10_mis_intro" }),
    null
  );
  assert.equal(mapStage10PayloadToMocaUnitId({ step: "category" }), null);
});

test("Stage 11 maps the runtime state without inventing a DONE unit", () => {
  assert.equal(mapStage11PayloadToMocaUnitId({ state: "DATE_OPEN" }), "11-DATE_OPEN");
  assert.equal(
    mapStage11PayloadToMocaUnitId({ state: "DATE_FOLLOWUP" }),
    "11-DATE_FOLLOWUP"
  );
  assert.equal(mapStage11PayloadToMocaUnitId({ state: "LOCATION" }), "11-LOCATION");
  assert.equal(mapStage11PayloadToMocaUnitId({ state: "DONE" }), null);
  assert.equal(mapStage11PayloadToMocaUnitId({ state: "UNKNOWN" }), null);
});
