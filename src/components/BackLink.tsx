import { useRef } from "react";
import gsap from "gsap";
import { AnimatedIcon } from "./AnimatedIcon";

interface BackLinkProps {
  onBack: () => void;
  label?: string;
}

export function BackLink({ onBack, label = "返回" }: BackLinkProps) {
  const iconRef = useRef<HTMLSpanElement>(null);

  const shift = (x: number) => {
    if (!iconRef.current) return;
    gsap.to(iconRef.current, { x, duration: 0.18, ease: "power2.out" });
  };

  return (
    <button
      type="button"
      className="back-link"
      onClick={onBack}
      onMouseEnter={() => shift(-2)}
      onMouseLeave={() => shift(0)}
      onFocus={() => shift(-2)}
      onBlur={() => shift(0)}
    >
      <span className="back-link-icon" ref={iconRef}>
        <AnimatedIcon name="arrowLeft" size={14} />
      </span>
      {label}
    </button>
  );
}
