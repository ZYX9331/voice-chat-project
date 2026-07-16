type MocaFamilyActionButtonProps = {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  active?: boolean;
  hideWhenDisabled?: boolean;
};

export default function MocaFamilyActionButton({
  label,
  onClick,
  disabled = false,
  active = false,
  hideWhenDisabled = false,
}: MocaFamilyActionButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={[
        "mx-auto flex h-20 w-full max-w-2xl items-center justify-center rounded-[2.25rem] px-8 text-center text-2xl font-semibold tracking-tight shadow-[0_24px_60px_rgba(15,23,42,0.16)] transition-all duration-200",
        disabled && !active
          ? hideWhenDisabled
            ? "invisible cursor-not-allowed bg-slate-200 text-slate-400"
            : "cursor-not-allowed bg-slate-200 text-slate-400"
          : "bg-emerald-600 text-white hover:bg-emerald-500",
      ].join(" ")}
    >
      {label}
    </button>
  );
}
