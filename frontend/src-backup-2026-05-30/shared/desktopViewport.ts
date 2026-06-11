export function isDesktopViewportLocked() {
  return (
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("desktop-viewport-lock")
  );
}
