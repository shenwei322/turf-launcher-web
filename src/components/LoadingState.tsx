import { useLayoutEffect, useRef } from "react";
import gsap from "gsap";
import { Loader2 } from "lucide-react";

interface LoadingStateProps {
  label: string;
  hint?: string;
}

export function LoadingState({ label, hint }: LoadingStateProps) {
  const rootRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        ".loading-state-icon",
        { scale: 0.82, opacity: 0 },
        { scale: 1, opacity: 1, duration: 0.34, ease: "power3.out" }
      );
      gsap.fromTo(
        ".loading-state-text > *",
        { y: 8, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.3, stagger: 0.06, ease: "power3.out", delay: 0.05 }
      );
    }, root);

    const spin = gsap.to(".loading-state-spinner", {
      rotate: 360,
      duration: 0.95,
      ease: "none",
      repeat: -1,
      transformOrigin: "50% 50%",
    });

    const dots = gsap.to(".loading-state-dot", {
      opacity: 0.25,
      scale: 0.7,
      duration: 0.42,
      ease: "power2.inOut",
      repeat: -1,
      yoyo: true,
      stagger: 0.14,
    });

    return () => {
      spin.kill();
      dots.kill();
      ctx.revert();
      gsap.set(".loading-state-dot", { clearProps: "opacity,transform" });
    };
  }, []);

  return (
    <div className="loading-state" ref={rootRef} role="status" aria-live="polite">
      <span className="loading-state-icon">
        <Loader2 className="loading-state-spinner" size={26} strokeWidth={1.8} />
      </span>
      <div className="loading-state-text">
        <span className="loading-state-label">
          {label}
          <span className="loading-state-dots" aria-hidden="true">
            <i className="loading-state-dot" />
            <i className="loading-state-dot" />
            <i className="loading-state-dot" />
          </span>
        </span>
        {hint && <span className="loading-state-hint">{hint}</span>}
      </div>
    </div>
  );
}
