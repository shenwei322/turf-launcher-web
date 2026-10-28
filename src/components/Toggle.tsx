import { useLayoutEffect, useRef } from "react";
import gsap from "gsap";

interface ToggleProps {
  checked: boolean;
  onChange: (value: boolean) => void;
  label?: string;
}

export function Toggle({ checked, onChange, label }: ToggleProps) {
  const knobRef = useRef<HTMLSpanElement>(null);
  const firstRun = useRef(true);

  useLayoutEffect(() => {
    const knob = knobRef.current;
    if (!knob) return;

    if (firstRun.current) {
      firstRun.current = false;
      gsap.set(knob, { x: checked ? 16 : 0 });
      return;
    }

    gsap.to(knob, { x: checked ? 16 : 0, duration: 0.28, ease: "power3.out" });
  }, [checked]);

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`switch${checked ? " is-on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-knob" ref={knobRef} />
    </button>
  );
}
