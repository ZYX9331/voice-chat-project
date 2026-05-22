import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isDesktopViewportLocked } from "@shared/desktopViewport";
import {
  CompatibilityContext,
  type CompatibilityContextValue,
  type NetworkQuality,
  type OrientationKind,
  type PointerKind,
} from "@shared/runtime/CompatibilityContext";

function getCoarsePointer() {
  if (typeof window === "undefined") return false;
  return Boolean(
    window.matchMedia?.("(pointer: coarse)").matches ||
      window.matchMedia?.("(any-pointer: coarse)").matches
  );
}

function getOrientation(): OrientationKind {
  if (typeof window === "undefined") return "landscape";
  return window.innerWidth >= window.innerHeight ? "landscape" : "portrait";
}

function getIsFullscreenSupported() {
  return (
    typeof document !== "undefined" &&
    typeof document.documentElement.requestFullscreen === "function"
  );
}

function getIsFullscreen() {
  return typeof document !== "undefined" && document.fullscreenElement != null;
}

function getNetworkQuality(): NetworkQuality {
  if (typeof navigator === "undefined") return "normal";
  if (!navigator.onLine) return "offline";

  const connection = (navigator as Navigator & {
    connection?: { effectiveType?: string; saveData?: boolean };
  }).connection;
  if (!connection) return "normal";

  if (connection.saveData) return "slow";
  if (["slow-2g", "2g", "3g"].includes(connection.effectiveType || "")) {
    return "slow";
  }
  return "normal";
}

function normalizePointerType(value: string | undefined): PointerKind {
  if (value === "mouse" || value === "touch" || value === "pen") return value;
  return "unknown";
}

export function CompatibilityProvider({ children }: { children: ReactNode }) {
  const [coarsePointer, setCoarsePointer] = useState(() => getCoarsePointer());
  const [orientation, setOrientation] = useState<OrientationKind>(() => getOrientation());
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine
  );
  const [networkQuality, setNetworkQuality] = useState<NetworkQuality>(() =>
    getNetworkQuality()
  );
  const [isFullscreen, setIsFullscreen] = useState(() => getIsFullscreen());
  const [lastPointerType, setLastPointerType] = useState<PointerKind>("unknown");
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [audioAutoplayBlocked, setAudioAutoplayBlocked] = useState(false);
  const audioContextRef = useRef<AudioContext | null>(null);

  const desktopViewportLocked = isDesktopViewportLocked();
  const isFullscreenSupported = getIsFullscreenSupported();

  const unlockAudio = useCallback(async () => {
    if (typeof window === "undefined") return false;
    try {
      const AudioContextCtor =
        window.AudioContext ||
        // @ts-expect-error webkit fallback for older Chromium/WebView variants
        window.webkitAudioContext;

      if (!AudioContextCtor) {
        setAudioUnlocked(true);
        setAudioAutoplayBlocked(false);
        return true;
      }

      if (!audioContextRef.current) {
        audioContextRef.current = new AudioContextCtor();
      }

      const ctx = audioContextRef.current;
      if (ctx.state === "suspended") {
        await ctx.resume();
      }

      const source = ctx.createBufferSource();
      source.buffer = ctx.createBuffer(1, 1, 22050);
      source.connect(ctx.destination);
      source.start(0);

      setAudioUnlocked(true);
      setAudioAutoplayBlocked(false);
      return true;
    } catch {
      return false;
    }
  }, []);

  const enterFullscreen = useCallback(async () => {
    if (!isFullscreenSupported || typeof document === "undefined") return;
    await document.documentElement.requestFullscreen();
  }, [isFullscreenSupported]);

  const exitFullscreen = useCallback(async () => {
    if (typeof document === "undefined" || !document.fullscreenElement) return;
    await document.exitFullscreen();
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (getIsFullscreen()) {
      await exitFullscreen();
      return;
    }
    await enterFullscreen();
  }, [enterFullscreen, exitFullscreen]);

  const dismissAudioAutoplayBlocked = useCallback(() => {
    setAudioAutoplayBlocked(false);
  }, []);

  const notifyAudioAutoplayBlocked = useCallback(() => {
    setAudioAutoplayBlocked(true);
  }, []);

  useEffect(() => {
    function syncRuntime() {
      setCoarsePointer(getCoarsePointer());
      setOrientation(getOrientation());
      setIsOnline(typeof navigator === "undefined" ? true : navigator.onLine);
      setNetworkQuality(getNetworkQuality());
      setIsFullscreen(getIsFullscreen());
    }

    function handlePointerDown(event: PointerEvent) {
      setLastPointerType(normalizePointerType(event.pointerType));
      void unlockAudio();
    }

    function handleConnectionChange() {
      setIsOnline(typeof navigator === "undefined" ? true : navigator.onLine);
      setNetworkQuality(getNetworkQuality());
    }

    syncRuntime();
    window.addEventListener("resize", syncRuntime);
    window.addEventListener("orientationchange", syncRuntime);
    window.addEventListener("online", handleConnectionChange);
    window.addEventListener("offline", handleConnectionChange);
    document.addEventListener("fullscreenchange", syncRuntime);
    document.addEventListener("pointerdown", handlePointerDown, true);

    const connection = (navigator as Navigator & {
      connection?: { addEventListener?: (type: string, cb: () => void) => void; removeEventListener?: (type: string, cb: () => void) => void };
    }).connection;
    connection?.addEventListener?.("change", handleConnectionChange);

    return () => {
      window.removeEventListener("resize", syncRuntime);
      window.removeEventListener("orientationchange", syncRuntime);
      window.removeEventListener("online", handleConnectionChange);
      window.removeEventListener("offline", handleConnectionChange);
      document.removeEventListener("fullscreenchange", syncRuntime);
      document.removeEventListener("pointerdown", handlePointerDown, true);
      connection?.removeEventListener?.("change", handleConnectionChange);
    };
  }, [unlockAudio]);

  const value = useMemo<CompatibilityContextValue>(() => {
    return {
      audioAutoplayBlocked,
      audioUnlocked,
      coarsePointer,
      desktopViewportLocked,
      dismissAudioAutoplayBlocked,
      enterFullscreen,
      exitFullscreen,
      isFullscreen,
      isFullscreenSupported,
      isOnline,
      lastPointerType,
      networkQuality,
      notifyAudioAutoplayBlocked,
      orientation,
      shouldSuggestLandscape:
        desktopViewportLocked && coarsePointer && orientation === "portrait",
      toggleFullscreen,
      unlockAudio,
    };
  }, [
    audioAutoplayBlocked,
    audioUnlocked,
    coarsePointer,
    desktopViewportLocked,
    dismissAudioAutoplayBlocked,
    enterFullscreen,
    exitFullscreen,
    isFullscreen,
    isFullscreenSupported,
    isOnline,
    lastPointerType,
    networkQuality,
    notifyAudioAutoplayBlocked,
    orientation,
    toggleFullscreen,
    unlockAudio,
  ]);

  return (
    <CompatibilityContext.Provider value={value}>
      {children}
    </CompatibilityContext.Provider>
  );
}
