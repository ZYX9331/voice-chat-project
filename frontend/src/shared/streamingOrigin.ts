function normalizeStreamingOrigin(value: unknown) {
  if (typeof value !== "string") return null;
  const origin = value.trim().replace(/\/+$/, "");
  return /^https?:\/\//.test(origin) ? origin : null;
}

function getCandidateOrigins() {
  const configuredOrigin = normalizeStreamingOrigin(
    import.meta.env.VITE_STREAM_ORIGIN
  );
  return configuredOrigin ? [configuredOrigin] : [window.location.origin];
}

export function getStreamingHttpCandidateUrls(path: string) {
  return getCandidateOrigins().map((origin) => new URL(path, origin).toString());
}

export function getStreamingHttpUrl(path: string) {
  return getStreamingHttpCandidateUrls(path)[0];
}

export function getStreamingWebSocketCandidateUrls(path: string) {
  return getStreamingHttpCandidateUrls(path).map((candidate) => {
    const url = new URL(candidate);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return url.toString();
  });
}

export async function openStreamingEventSource(path: string, signal?: AbortSignal) {
  let lastError: Error | null = null;

  for (const candidate of getStreamingHttpCandidateUrls(path)) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    try {
      return await new Promise<EventSource>((resolve, reject) => {
        const source = new EventSource(candidate);
        const timeoutId = window.setTimeout(() => {
          cleanup();
          source.close();
          reject(new Error(`SSE connection timed out: ${candidate}`));
        }, 8_000);

        const cleanup = () => {
          window.clearTimeout(timeoutId);
          source.removeEventListener("open", handleOpen);
          source.removeEventListener("error", handleError);
          signal?.removeEventListener("abort", handleAbort);
        };
        const handleOpen = () => {
          cleanup();
          resolve(source);
        };
        const handleError = () => {
          cleanup();
          source.close();
          reject(new Error(`SSE connection failed: ${candidate}`));
        };
        const handleAbort = () => {
          cleanup();
          source.close();
          reject(new DOMException("Aborted", "AbortError"));
        };

        source.addEventListener("open", handleOpen, { once: true });
        source.addEventListener("error", handleError, { once: true });
        signal?.addEventListener("abort", handleAbort, { once: true });
      });
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      lastError =
        error instanceof Error ? error : new Error("SSE connection failed.");
    }
  }

  throw lastError ?? new Error("No SSE endpoint is available.");
}
