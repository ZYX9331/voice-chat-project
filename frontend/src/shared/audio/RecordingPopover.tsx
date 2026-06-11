import { Mic } from "lucide-react";

type RecordingPopoverProps = {
  inputLevel: number;
  message?: string;
  countdownText?: string | null;
};

function buildMeterBars(inputLevel: number) {
  return Array.from({ length: 8 }, (_, index) => {
    const threshold = (index + 1) / 8;
    const isActive = inputLevel >= threshold;
    const progress = index / 7;
    const baseHeight = 8 + progress * 36;
    const activeBoost = isActive ? inputLevel * (10 + progress * 28) : 0;
    const colors = [
      "bg-cyan-300",
      "bg-teal-300",
      "bg-emerald-300",
      "bg-green-300",
      "bg-lime-300",
    ];
    const colorIndex = Math.min(
      Math.floor(progress * (colors.length - 1) + 0.5),
      colors.length - 1
    );

    return {
      id: index,
      height: Math.min(52, Math.round(baseHeight + activeBoost)),
      opacity: isActive ? 0.9 : 0.22,
      colorClass: colors[colorIndex],
      animationDelay: `${index * 50}ms`,
    };
  });
}

export default function RecordingPopover({
  inputLevel,
  message = "再次点击，结束回答",
  countdownText = null,
}: RecordingPopoverProps) {
  const meterBars = buildMeterBars(inputLevel);

  return (
    <div className="mx-auto w-fit rounded-[2rem] bg-slate-950/80 px-5 py-4 text-white shadow-[0_24px_60px_rgba(15,23,42,0.25)]">
      <div className="flex items-center gap-4">
        <div className="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-[1.5rem] bg-white/10 animate-meter-glow">
          <Mic size={30} strokeWidth={2} />
        </div>
        <div className="flex items-end gap-[3px]">
          {meterBars.map((bar) => (
            <span
              key={bar.id}
              className={`w-[8px] rounded-full transition-all duration-100 ${bar.colorClass}`}
              style={{
                height: `${bar.height}px`,
                opacity: bar.opacity,
                animationDelay: bar.animationDelay,
              }}
            />
          ))}
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3 text-sm text-slate-200">
        <span>{message}</span>
        {countdownText ? (
          <span className="rounded-full bg-white/10 px-3 py-1 font-medium text-white">
            {countdownText}
          </span>
        ) : null}
      </div>
    </div>
  );
}
