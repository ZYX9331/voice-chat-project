import { consumePreheatedAudio } from "./preheatedAudio";

type ExclusiveAudioCallbacks = {
  unlockAudio?: () => Promise<unknown>;
  onStarted?: () => void;
  onEnded?: () => void;
  onError?: () => void;
  stopOnDispose?: boolean;
};

let activeAudio: HTMLAudioElement | null = null;
const PLAYBACK_PIPELINE_SETTLE_MS = 200;
const UNLOCK_AUDIO_TIMEOUT_MS = 500;

/**
 * Recorder AudioContext registry.
 * Recording uses Web Audio API (AudioContext), playback uses HTMLAudioElement.
 * They share the same audio hardware. If an AudioContext is still running
 * when a new Audio() element initializes, the two compete for the output
 * pipeline → muffled/distorted playback.
 *
 * When a recorder registers its AudioContext here, exclusiveAudio will
 * suspend it before creating any new HTMLAudioElement.
 */
const recorderAudioContexts = new Set<AudioContext>();
const trackedMediaStreams = new Set<MediaStream>();

export function registerRecorderAudioContext(ctx: AudioContext | null) {
  if (ctx) {
    recorderAudioContexts.add(ctx);
  }
}

export function unregisterRecorderAudioContext(ctx: AudioContext | null) {
  if (ctx) {
    recorderAudioContexts.delete(ctx);
  }
}

/** Track a MediaStream so it can be force-stopped when the test completes. */
export function trackMediaStream(stream: MediaStream | null) {
  if (stream) {
    trackedMediaStreams.add(stream);
  }
}

/** Remove a MediaStream from tracking (call when the stream is already stopped). */
export function untrackMediaStream(stream: MediaStream | null) {
  if (stream) {
    trackedMediaStreams.delete(stream);
  }
}

/** Stop all tracked MediaStreams and optionally the recorder AudioContext. */
async function closeTrackedRecorderContexts() {
  const closeOps: Promise<unknown>[] = [];
  for (const ctx of recorderAudioContexts) {
    recorderAudioContexts.delete(ctx);
    if (ctx.state === "closed") {
      continue;
    }
    closeOps.push(
      (async () => {
        try {
          if (ctx.state === "running") {
            await ctx.suspend();
          }
        } catch {
          // ignore suspend failures during teardown
        }
        try {
          await ctx.close();
        } catch {
          // ignore close failures during teardown
        }
      })()
    );
  }
  if (closeOps.length > 0) {
    await Promise.allSettled(closeOps);
  }
}

export async function forceStopAllRecording() {
  for (const stream of trackedMediaStreams) {
    stream.getTracks().forEach((t) => t.stop());
  }
  trackedMediaStreams.clear();
  await closeTrackedRecorderContexts();
}

async function releaseRecorderPipelineForPlayback() {
  for (const stream of trackedMediaStreams) {
    stream.getTracks().forEach((track) => track.stop());
  }
  trackedMediaStreams.clear();
  await closeTrackedRecorderContexts();

  await new Promise((resolve) => {
    window.setTimeout(resolve, PLAYBACK_PIPELINE_SETTLE_MS);
  });
}

async function unlockAudioWithTimeout(unlockAudio?: () => Promise<unknown>) {
  if (!unlockAudio) return;
  await Promise.race([
    unlockAudio(),
    new Promise((resolve) => {
      window.setTimeout(resolve, UNLOCK_AUDIO_TIMEOUT_MS);
    }),
  ]);
}

// ---- Debug logging (set DEBUG_AUDIO=false to disable) ----
const DEBUG_AUDIO = true;
console.log("[audio] exclusiveAudio loaded");

function dbg(label: string, url: string, extra?: Record<string, unknown>) {
  if (!DEBUG_AUDIO) return;
  const shortUrl = url.split("/").slice(-2).join("/");
  const ts = performance.now().toFixed(1);
  console.log(`[audio][${ts}ms] ${label}`, shortUrl, extra ?? "");
}

function attachDebugListeners(audio: HTMLAudioElement, url: string) {
  if (!DEBUG_AUDIO) return;

  // network
  audio.addEventListener("loadstart", () => dbg("loadstart", url));
  audio.addEventListener("progress", () =>
    dbg("progress", url, {
      buffered: audio.buffered.length
        ? `${audio.buffered.end(0).toFixed(2)}s`
        : "0",
    })
  );
  audio.addEventListener("suspend", () =>
    dbg("suspend", url, { readyState: audio.readyState })
  );
  audio.addEventListener("stalled", () =>
    dbg("[RED] stalled", url, { readyState: audio.readyState })
  );
  audio.addEventListener("abort", () => dbg("abort", url));

  // decode / ready
  audio.addEventListener("canplay", () =>
    dbg("canplay", url, {
      readyState: audio.readyState,
      duration: audio.duration,
    })
  );
  audio.addEventListener("canplaythrough", () =>
    dbg("[OK] canplaythrough", url, { duration: audio.duration })
  );
  audio.addEventListener("durationchange", () =>
    dbg("durationchange", url, { duration: audio.duration })
  );

  // playback
  audio.addEventListener("play", () => dbg("play", url));
  audio.addEventListener("playing", () => dbg("[PLAY] playing", url));
  audio.addEventListener("waiting", () =>
    dbg("[WARN] waiting (buffer underrun)", url, {
      currentTime: audio.currentTime,
    })
  );
  audio.addEventListener("pause", () =>
    dbg("pause", url, { currentTime: audio.currentTime })
  );
  audio.addEventListener("ended", () => dbg("ended", url));

  // error
  audio.addEventListener("error", () => {
    const err = audio.error;
    const codeMap: Record<number, string> = {
      1: "MEDIA_ERR_ABORTED",
      2: "MEDIA_ERR_NETWORK",
      3: "MEDIA_ERR_DECODE",
      4: "MEDIA_ERR_SRC_NOT_SUPPORTED",
    };
    dbg("[RED] error", url, {
      code: err?.code,
      meaning: err ? (codeMap[err.code] ?? "unknown") : "no error object",
      message: err?.message,
    });
  });
}
// ----------------------------------------------------------

function disposeAudio(audio: HTMLAudioElement) {
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
}

export function stopExclusiveAudioPlayback() {
  if (!activeAudio) return;
  const audio = activeAudio;
  activeAudio = null;
  disposeAudio(audio);
}

export function playExclusiveAudioUrl(
  url: string,
  callbacks: ExclusiveAudioCallbacks = {}
) {
  stopExclusiveAudioPlayback();

  // Try to reuse preheated Audio instance to avoid duplicate decoder resources.
  // Only reuse if the cached instance still has sufficient buffered data —
  // browsers may evict decoded PCM from long-idle instances, causing stuttering.
  let audio: HTMLAudioElement;
  let needsSrc = false; // true if we created a bare Audio() and need to set .src later
  const preheated = consumePreheatedAudio(url);
  if (preheated) {
    const bufLen = preheated.buffered.length;
    const bufferedEnd = bufLen > 0 ? preheated.buffered.end(bufLen - 1) : 0;
    const duration = preheated.duration || 0;

    // Reuse only if we have ≥90% of the audio buffered and duration is valid
    if (duration > 0 && bufferedEnd >= duration * 0.9) {
      audio = preheated;
      // Reset to clean playback state
      audio.pause();
      audio.currentTime = 0;
      audio.volume = 1.0;
      audio.muted = false;
      audio.playbackRate = 1.0;
      audio.oncanplaythrough = null;
      audio.onerror = null;
      dbg("[START] reuse preheated (healthy)", url, {
        bufferedEnd: bufferedEnd.toFixed(2),
        duration: duration.toFixed(2),
        readyState: audio.readyState,
      });
    } else {
      dbg("[START] skip stale preheated, create new", url, {
        bufferedEnd: bufferedEnd.toFixed(2),
        duration: duration.toFixed(2),
        reason:
          duration <= 0
            ? "invalid-duration"
            : `buffered-ratio-${(bufferedEnd / duration).toFixed(2)}`,
      });
      audio = new Audio();
      audio.preload = "auto";
      needsSrc = true;
    }
  } else {
    audio = new Audio();
    audio.preload = "auto";
    needsSrc = true;
    dbg("[START] new Audio (no cache)", url);
  }
  activeAudio = audio;
  let released = false;

  attachDebugListeners(audio, url);

  const release = () => {
    if (released) return;
    released = true;
    if (activeAudio === audio) {
      activeAudio = null;
    }
  };

  audio.onended = () => {
    release();
    callbacks.onEnded?.();
  };

  audio.onerror = () => {
    release();
    callbacks.onError?.();
  };

  void (async () => {
    try {
      await releaseRecorderPipelineForPlayback();
      if (released || activeAudio !== audio) return;

      // Defer .src assignment for new instances: give the browser one
      // microtask tick to finish tearing down the previous audio pipeline.
      // Setting .src on a bare Audio() starts media pipeline init — doing
      // it too soon after disposeAudio() can cause degraded output quality.
      if (needsSrc) {
        await new Promise((r) => setTimeout(r, 0));
        if (released || activeAudio !== audio) return;
        audio.src = url;
      }

      dbg("unlockAudio start", url);
      await unlockAudioWithTimeout(callbacks.unlockAudio);
      dbg("unlockAudio done", url, {
        released,
        isActive: activeAudio === audio,
      });

      if (released || activeAudio !== audio) return;

      // Only wait for canplay if the buffer is clearly insufficient.
      // Forcing a wait on new instances is dangerous: canplay may fire
      // during unlockAudio() before we add the listener, causing a 3s timeout
      // and degraded decoder state from prolonged idle.
      if (
        audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA
      ) {
        dbg("waiting for canplay (low buffer)", url, {
          readyState: audio.readyState,
        });
        await new Promise<void>((resolve) => {
          const onCanPlay = () => {
            audio.removeEventListener("canplay", onCanPlay);
            resolve();
          };
          audio.addEventListener("canplay", onCanPlay);
          // Fallback timeout in case canplay never fires
          setTimeout(resolve, 3000);
        });
        if (released || activeAudio !== audio) return;
      }

      dbg("calling play()", url, { readyState: audio.readyState, currentTime: audio.currentTime });
      await audio.play();
      dbg("play() resolved", url);
      callbacks.onStarted?.();
    } catch (e) {
      dbg("[RED] play() rejected", url, { error: String(e) });
      release();
      callbacks.onError?.();
    }
  })();

  return () => {
    if (callbacks.stopOnDispose === false) {
      return;
    }
    dbg("dispose", url);
    release();
    disposeAudio(audio);
  };
}
