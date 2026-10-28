import { useLayoutEffect, useRef } from "react";
import gsap from "gsap";
import { RefreshCw, TriangleAlert } from "lucide-react";

interface ErrorStateProps {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}

export function ErrorState({ message, onRetry, retryLabel = "重试" }: ErrorStateProps) {
  const rootRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        ".error-state-icon",
        { scale: 0.7, opacity: 0 },
        { scale: 1, opacity: 1, duration: 0.3, ease: "back.out(2.2)" }
      );
      gsap.fromTo(
        ".error-state-icon svg",
        { rotate: -12 },
        { rotate: 0, duration: 0.42, ease: "power2.out" }
      );
      gsap.fromTo(
        ".error-state-message",
        { y: 8, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.3, ease: "power3.out", delay: 0.06 }
      );
      gsap.fromTo(
        ".error-state-action",
        { y: 6, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.28, ease: "power3.out", delay: 0.12 }
      );
    }, root);

    const ring = gsap.fromTo(
      ".error-state-ring",
      { scale: 0.85, opacity: 0.5 },
      {
        scale: 1.25,
        opacity: 0,
        duration: 1.5,
        ease: "power1.out",
        repeat: -1,
        repeatDelay: 0.35,
      }
    );

    const shake = gsap.fromTo(
      ".error-state-icon",
      { x: -2 },
      {
        x: 2,
        duration: 0.11,
        ease: "power1.inOut",
        repeat: 3,
        yoyo: true,
        delay: 0.3,
        clearProps: "x",
      }
    );

    return () => {
      ring.kill();
      shake.kill();
      ctx.revert();
    };
  }, [message]);

  return (
    <div className="error-state" ref={rootRef} role="alert">
      <span className="error-state-icon">
        <span className="error-state-ring" aria-hidden="true" />
        <TriangleAlert size={24} strokeWidth={1.9} />
      </span>
      <span className="error-state-message">{message}</span>
      {onRetry && (
        <button type="button" className="btn outline error-state-action" onClick={onRetry}>
          <RefreshCw size={14} />
          {retryLabel}
        </button>
      )}
    </div>
  );
}
