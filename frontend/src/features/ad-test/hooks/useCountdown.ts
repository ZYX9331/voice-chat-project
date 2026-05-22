import { useCallback, useEffect, useRef, useState } from "react";

export function useCountdown(totalSeconds = 60, onComplete?: () => void) {
  const [secondsLeft, setSecondsLeft] = useState(totalSeconds);
  const [isRunning, setIsRunning] = useState(false);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    if (!isRunning) return undefined;

    const timerId = window.setInterval(() => {
      setSecondsLeft((current) => {
        if (current <= 1) {
          window.clearInterval(timerId);
          setIsRunning(false);
          onCompleteRef.current?.();
          return 0;
        }
        return current - 1;
      });
    }, 1000);

    return () => window.clearInterval(timerId);
  }, [isRunning]);

  const start = useCallback(() => {
    setSecondsLeft((current) => (current > 0 ? current : totalSeconds));
    setIsRunning(true);
  }, [totalSeconds]);

  const stop = useCallback(() => {
    setIsRunning(false);
  }, []);

  const reset = useCallback(() => {
    setIsRunning(false);
    setSecondsLeft(totalSeconds);
  }, [totalSeconds]);

  return {
    secondsLeft,
    isRunning,
    start,
    stop,
    reset,
  };
}
