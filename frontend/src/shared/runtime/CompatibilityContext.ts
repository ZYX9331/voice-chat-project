import { createContext } from "react";

export type PointerKind = "unknown" | "mouse" | "touch" | "pen";
export type OrientationKind = "landscape" | "portrait";
export type NetworkQuality = "offline" | "slow" | "normal";

export type CompatibilityContextValue = {
  audioAutoplayBlocked: boolean;
  audioUnlocked: boolean;
  coarsePointer: boolean;
  desktopViewportLocked: boolean;
  dismissAudioAutoplayBlocked: () => void;
  enterFullscreen: () => Promise<void>;
  exitFullscreen: () => Promise<void>;
  isFullscreen: boolean;
  isFullscreenSupported: boolean;
  isOnline: boolean;
  lastPointerType: PointerKind;
  networkQuality: NetworkQuality;
  notifyAudioAutoplayBlocked: () => void;
  orientation: OrientationKind;
  shouldSuggestLandscape: boolean;
  toggleFullscreen: () => Promise<void>;
  unlockAudio: () => Promise<boolean>;
};

export const CompatibilityContext = createContext<CompatibilityContextValue | null>(null);
