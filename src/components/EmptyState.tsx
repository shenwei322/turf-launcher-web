import { useLayoutEffect, useRef } from "react";
import gsap from "gsap";
import { Inbox } from "lucide-react";

interface EmptyStateProps {
  label: string;
  hint?: string;
}

export function EmptyState({ label, hint }: EmptyStateProps) {
  const rootRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        ".empty-state-icon",
        { scale: 0.84, opacity: 0 },
        { scale: 1, opacity: 1, duration: 0.3, ease: "power3.out" }
      );
      gsap.fromTo(
        ".empty-state-text > *",
        { y: 6, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.28, stagger: 0.06, ease: "power3.out", delay: 0.04 }
      );
    }, root);

    return () => ctx.revert();
  }, [label]);

  return (
    <div className="empty-state" ref={rootRef}>
      <span className="empty-state-icon">
        <Inbox size={22} strokeWidth={1.8} />
      </span>
      <div className="empty-state-text">
        <span className="empty-state-label">{label}</span>
        {hint && <span className="empty-state-hint">{hint}</span>}
      </div>
    </div>
  );
}
