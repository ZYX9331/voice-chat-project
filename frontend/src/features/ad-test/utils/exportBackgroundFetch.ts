export const EXPORT_BACKGROUND_FETCH_ATTEMPTS = 3;
export const EXPORT_BACKGROUND_RETRY_DELAY_MS = 200;

type FetchExportBackgroundBlobOptions = {
  signal: AbortSignal;
  isActive: () => boolean;
  fetchImpl?: typeof fetch;
  retryDelayMs?: number;
};

function createAbortError() {
  return new DOMException("Export background request aborted.", "AbortError");
}

function ensureActive(signal: AbortSignal, isActive: () => boolean) {
  if (signal.aborted || !isActive()) {
    throw createAbortError();
  }
}

function waitForRetry(
  delayMs: number,
  signal: AbortSignal,
  isActive: () => boolean
) {
  return new Promise<void>((resolve, reject) => {
    try {
      ensureActive(signal, isActive);
    } catch (error) {
      reject(error);
      return;
    }

    const timeoutId = setTimeout(() => {
      signal.removeEventListener("abort", handleAbort);
      try {
        ensureActive(signal, isActive);
        resolve();
      } catch (error) {
        reject(error);
      }
    }, delayMs);

    function handleAbort() {
      clearTimeout(timeoutId);
      signal.removeEventListener("abort", handleAbort);
      reject(createAbortError());
    }

    signal.addEventListener("abort", handleAbort, { once: true });
  });
}

export async function fetchExportBackgroundBlob(
  assetUrl: string,
  {
    signal,
    isActive,
    fetchImpl = fetch,
    retryDelayMs = EXPORT_BACKGROUND_RETRY_DELAY_MS,
  }: FetchExportBackgroundBlobOptions
) {
  for (let attempt = 1; attempt <= EXPORT_BACKGROUND_FETCH_ATTEMPTS; attempt += 1) {
    ensureActive(signal, isActive);
    try {
      const response = await fetchImpl(assetUrl, { signal, cache: "reload" });
      if (!response.ok) {
        throw new Error(`Failed to load export background: ${response.status}`);
      }
      return await response.blob();
    } catch (error) {
      ensureActive(signal, isActive);
      if (attempt === EXPORT_BACKGROUND_FETCH_ATTEMPTS) {
        throw error;
      }
      await waitForRetry(retryDelayMs, signal, isActive);
    }
  }

  throw new Error("Failed to load export background.");
}
