import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Check, ChevronDown } from "lucide-react";

export interface SelectOption {
  value: string;
  label: string;
  sub?: string;
  hint?: string;
}

interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  placement?: "bottom" | "top";
  triggerClassName?: string;
}

export function Select({
  value,
  options,
  onChange,
  ariaLabel,
  placement = "bottom",
  triggerClassName,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const current = options.find((option) => option.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !menuRef.current) return;

    const offset = placement === "top" ? 6 : -6;
    const tween = gsap.fromTo(
      menuRef.current,
      { opacity: 0, y: offset, scale: 0.98 },
      { opacity: 1, y: 0, scale: 1, duration: 0.18, ease: "power2.out" }
    );

    return () => {
      tween.kill();
    };
  }, [open, placement]);

  return (
    <div className={`select${open ? " open" : ""}`} ref={rootRef}>
      <button
        type="button"
        className={`select-trigger${triggerClassName ? ` ${triggerClassName}` : ""}`}
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="select-value">
          {current?.label}
          {current?.hint && <span className="select-hint">{current.hint}</span>}
        </span>
        <ChevronDown size={15} />
      </button>

      {open && (
        <div className={`select-menu${placement === "top" ? " up" : ""}`} ref={menuRef} role="listbox">
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              className={`select-option${option.value === value ? " on" : ""}`}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
            >
              <span className="option-main">
                <span>{option.label}</span>
                {option.sub && <span className="option-sub">{option.sub}</span>}
              </span>
              {option.value === value && <Check size={14} className="select-check" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
