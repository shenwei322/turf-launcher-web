import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import gsap from "gsap";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { dismissToast, subscribeToast, toastSnapshot, type ToastItem } from "../lib/toast";

const HOLD_SECONDS = 3.6;

export function ToastHost() {
  const list = useSyncExternalStore(subscribeToast, toastSnapshot);

  // 挂在 body 上：页面容器带 transform 与滚动，留在 .app 内会被裁切或被弹窗遮住。
  return createPortal(
    <div className="toast-host" aria-live="polite" aria-label="全局提示">
      {list.map((item) => (
        <ToastCard key={item.id} item={item} />
      ))}
    </div>,
    document.body
  );
}

const ICONS = {
  info: Info,
  success: CheckCircle2,
  error: AlertCircle,
};

function ToastCard({ item }: { item: ToastItem }) {
  const ref = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const timelineRef = useRef<gsap.core.Timeline | null>(null);
  const Icon = ICONS[item.kind];

  // 停留与退场挂在同一条时间线上，StrictMode 重跑时旧时间线被 kill，dismiss 不会重复触发。
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;

    const timeline = gsap.timeline();
    timeline
      .fromTo(
        element,
        { opacity: 0, x: 26, scale: 0.98 },
        { opacity: 1, x: 0, scale: 1, duration: 0.26, ease: "power3.out" }
      )
      .fromTo(
        barRef.current,
        { scaleX: 1 },
        { scaleX: 0, duration: HOLD_SECONDS, ease: "none" },
        0
      )
      .to(element, { opacity: 0, x: 14, duration: 0.22, ease: "power2.in" })
      .call(() => dismissToast(item.id));

    timelineRef.current = timeline;

    return () => {
      timeline.kill();
      timelineRef.current = null;
    };
  }, [item.id]);

  const close = () => {
    const timeline = timelineRef.current;
    const element = ref.current;
    if (!timeline || !element) {
      dismissToast(item.id);
      return;
    }

    timeline.kill();
    timelineRef.current = null;
    gsap.to(element, {
      opacity: 0,
      x: 14,
      duration: 0.16,
      ease: "power2.in",
      onComplete: () => dismissToast(item.id),
    });
  };

  return (
    <div
      className={`toast toast-${item.kind}`}
      ref={ref}
      onPointerEnter={() => timelineRef.current?.pause()}
      onPointerLeave={() => timelineRef.current?.resume()}
    >
      <Icon className="toast-icon" size={15} strokeWidth={2} />
      <span className="toast-text">{item.text}</span>
      <button type="button" className="toast-close" aria-label="关闭提示" onClick={close}>
        <X size={12} strokeWidth={2.2} />
      </button>
      <span className="toast-timer" aria-hidden="true">
        <span ref={barRef} />
      </span>
    </div>
  );
}
