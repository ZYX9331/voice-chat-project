import assert from "node:assert/strict";
import test from "node:test";
import {
  EXPORT_BACKGROUND_FETCH_ATTEMPTS,
  fetchExportBackgroundBlob,
} from "../src/features/ad-test/utils/exportBackgroundFetch.ts";

test("export background retries transient failures and returns the successful blob", async () => {
  const signal = new AbortController().signal;
  let attempts = 0;
  const requestInits: Array<RequestInit | undefined> = [];
  const blob = await fetchExportBackgroundBlob("/background.svg", {
    signal,
    isActive: () => true,
    retryDelayMs: 0,
    fetchImpl: async (_input, init) => {
      attempts += 1;
      requestInits.push(init);
      if (attempts < EXPORT_BACKGROUND_FETCH_ATTEMPTS) {
        throw new TypeError("Failed to fetch");
      }
      return new Response("<svg />", { status: 200 });
    },
  });

  assert.equal(attempts, EXPORT_BACKGROUND_FETCH_ATTEMPTS);
  for (const init of requestInits) {
    assert.deepEqual(init, { signal, cache: "reload" });
  }
  assert.equal(await blob.text(), "<svg />");
});

test("export background exposes the final error after the retry limit", async () => {
  let attempts = 0;

  await assert.rejects(
    fetchExportBackgroundBlob("/background.svg", {
      signal: new AbortController().signal,
      isActive: () => true,
      retryDelayMs: 0,
      fetchImpl: async () => {
        attempts += 1;
        throw new TypeError("Failed to fetch");
      },
    }),
    /Failed to fetch/
  );

  assert.equal(attempts, EXPORT_BACKGROUND_FETCH_ATTEMPTS);
});

test("export background stops immediately when aborted", async () => {
  const controller = new AbortController();
  let attempts = 0;

  await assert.rejects(
    fetchExportBackgroundBlob("/background.svg", {
      signal: controller.signal,
      isActive: () => true,
      retryDelayMs: 0,
      fetchImpl: async () => {
        attempts += 1;
        controller.abort();
        throw new TypeError("Failed to fetch");
      },
    }),
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError"
  );

  assert.equal(attempts, 1);
});

test("export background aborts an active backoff without waiting for the retry delay", async () => {
  const controller = new AbortController();
  const retryDelayMs = 1_000;
  let attempts = 0;
  let signalFirstFailure = () => {};
  const firstFailure = new Promise<void>((resolve) => {
    signalFirstFailure = resolve;
  });

  const request = fetchExportBackgroundBlob("/background.svg", {
    signal: controller.signal,
    isActive: () => true,
    retryDelayMs,
    fetchImpl: async () => {
      attempts += 1;
      signalFirstFailure();
      throw new TypeError("Failed to fetch");
    },
  });

  await firstFailure;
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  assert.equal(attempts, 1);

  const abortedAt = performance.now();
  controller.abort();
  await assert.rejects(
    request,
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError"
  );

  const abortElapsedMs = performance.now() - abortedAt;
  assert.ok(
    abortElapsedMs < retryDelayMs / 2,
    `abort took ${abortElapsedMs.toFixed(1)}ms during a ${retryDelayMs}ms backoff`
  );
  assert.equal(attempts, 1);
});

test("export background stops retrying when the drawing activity changes", async () => {
  let attempts = 0;
  let active = true;

  await assert.rejects(
    fetchExportBackgroundBlob("/background.svg", {
      signal: new AbortController().signal,
      isActive: () => active,
      retryDelayMs: 0,
      fetchImpl: async () => {
        attempts += 1;
        active = false;
        throw new TypeError("Failed to fetch");
      },
    }),
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError"
  );

  assert.equal(attempts, 1);
});
