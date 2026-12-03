import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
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
  const [anchor, setAnchor] = useState<CSSProperties | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const current = options.find((option) => option.value === value) ?? options[0];

  /// 菜单挂在 body 上，位置按触发器的视口坐标算，避免被滚动容器与卡片裁剪。
  const place = useCallback(() => {
    const trigger = rootRef.current?.querySelector<HTMLElement>(".select-trigger");
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const minWidth = Math.max(rect.width, 240);
    const edge = 8;
    const up = placement === "top";
    const room = up ? rect.top - edge - 6 : window.innerHeight - rect.bottom - edge - 6;
    setAnchor({
      position: "fixed",
      minWidth,
      maxHeight: Math.max(120, room),
      maxWidth: up
        ? `calc(100vw - ${Math.max(edge, rect.left) + edge}px)`
        : `calc(100vw - ${edge * 2}px)`,
      ...(up
        ? { bottom: window.innerHeight - rect.top + 6, left: Math.max(edge, rect.left) }
        : { top: rect.bottom + 6, right: Math.max(edge, window.innerWidth - rect.right) }),
    });
  }, [placement]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    place();
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    /// 滚动时跟随触发器重算位置：点击底部触发器可能触发焦点滚动，直接关闭会让菜单一开就消失。
    const follow = () => place();

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKey);
    window.addEventListener("resize", follow);
    window.addEventListener("scroll", follow, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKey);
      window.removeEventListener("resize", follow);
      window.removeEventListener("scroll", follow, true);
    };
  }, [open, place]);

  useLayoutEffect(() => {
    if (!open || !menuRef.current) return;

    const menu = menuRef.current;
    const offset = placement === "top" ? 6 : -6;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        menu,
        { opacity: 0, y: offset, scale: 0.98 },
        { opacity: 1, y: 0, scale: 1, duration: 0.18, ease: "power2.out" }
      );
      gsap.fromTo(
        ".select-option",
        { y: 4, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.16, stagger: 0.018, ease: "power2.out", delay: 0.02 }
      );
    }, menu);

    return () => ctx.revert();
  }, [open, placement]);

  return (
    <div className={`select${open ? " open" : ""}`} ref={rootRef}>
      <button
        type="button"
        className={`select-trigger${triggerClassName ? ` ${triggerClassName}` : ""}`}
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={toggle}
      >
        <span className="select-value">
          {current?.label}
          {current?.hint && <span className="select-hint">{current.hint}</span>}
        </span>
        <ChevronDown size={15} />
      </button>

      {open &&
        anchor &&
        createPortal(
          <div
            className={`select-menu${placement === "top" ? " up" : ""}`}
            style={anchor}
            ref={menuRef}
            role="listbox"
          >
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
                  <span>
                    {option.label}
                    {option.hint && !option.sub && (
                      <span className="option-hint">{option.hint}</span>
                    )}
                  </span>
                  {option.sub && <span className="option-sub">{option.sub}</span>}
                </span>
                {option.value === value && <Check size={14} className="select-check" />}
              </button>
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}
