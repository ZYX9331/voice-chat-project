const preheatedAudioMap = new Map<string, HTMLAudioElement>();
const preheatedAudioPromiseMap = new Map<string, Promise<HTMLAudioElement>>();
const preheatedAudioSet = new WeakSet<HTMLAudioElement>();

function waitForCanPlay(audio: HTMLAudioElement) {
  if (audio.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) {
    return Promise.resolve(audio);
  }

  return new Promise<HTMLAudioElement>((resolve, reject) => {
    const cleanup = () => {
      audio.oncanplaythrough = null;
      audio.onerror = null;
    };

    audio.oncanplaythrough = () => {
      cleanup();
      resolve(audio);
    };

    audio.onerror = () => {
      cleanup();
      reject(new Error("audio preload failed"));
    };
  });
}

export function preheatAudioUrl(url: string) {
  const cached = preheatedAudioMap.get(url);
  if (cached) {
    return Promise.resolve(cached);
  }

  const existing = preheatedAudioPromiseMap.get(url);
  if (existing) {
    return existing;
  }

  const audio = new Audio();
  audio.preload = "auto";
  audio.src = url;
  audio.load();
  preheatedAudioSet.add(audio);

  const pending = waitForCanPlay(audio)
    .then((readyAudio) => {
      preheatedAudioMap.set(url, readyAudio);
      return readyAudio;
    })
    .finally(() => {
      preheatedAudioPromiseMap.delete(url);
    });

  preheatedAudioPromiseMap.set(url, pending);
  return pending;
}

export function preheatAudioUrls(urls: string[]) {
  const normalized = [...new Set(urls.map((url) => url.trim()).filter(Boolean))];
  return Promise.allSettled(normalized.map((url) => preheatAudioUrl(url)));
}

export function getPreheatedAudio(url: string) {
  return preheatedAudioMap.get(url) || null;
}

/**
 * Consume (remove and return) a preheated audio instance for the given URL.
 * Returns null if no cached instance exists.
 * Use this when handing off a preheated element to an active player (e.g. exclusiveAudio)
 * to avoid creating duplicate HTMLAudioElement instances for the same URL.
 */
export function consumePreheatedAudio(url: string): HTMLAudioElement | null {
  const cached = preheatedAudioMap.get(url);
  if (!cached) return null;
  preheatedAudioMap.delete(url);
  return cached;
}

export function isPreheatedAudio(audio: HTMLAudioElement) {
  return preheatedAudioSet.has(audio);
}

export function clearPreheatedAudioCache() {
  preheatedAudioPromiseMap.clear();
  preheatedAudioMap.forEach((audio) => {
    audio.oncanplaythrough = null;
    audio.onerror = null;
    audio.onended = null;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  });
  preheatedAudioMap.clear();
}
