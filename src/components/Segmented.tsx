import { useLayoutEffect, useRef } from "react";
import gsap from "gsap";

interface SegmentedProps<T extends string> {
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (value: T) => void;
}

export function Segmented<T extends string>({ value, options, onChange }: SegmentedProps<T>) {
  const rootRef = useRef<HTMLDivElement>(null);
  const firstRun = useRef(true);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const active = root.querySelector<HTMLElement>("button.on");
    if (!active) return;

    if (firstRun.current) {
      firstRun.current = false;
      return;
    }

    const tween = gsap.fromTo(
      active,
      { scale: 0.94 },
      { scale: 1, duration: 0.26, ease: "back.out(2)" }
    );

    return () => {
      tween.kill();
    };
  }, [value]);

  return (
    <div className="segmented" ref={rootRef}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? "on" : ""}
          disabled={option.disabled}
          style={option.disabled ? { opacity: 0.4, cursor: "default" } : undefined}
          onClick={() => !option.disabled && onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
