import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import gsap from "gsap";
import { X } from "lucide-react";

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  className?: string;
  /// 强制更新等场景不允许 Esc / 遮罩 / 关闭按钮退出。
  closable?: boolean;
}

export function Modal({
  open,
  title,
  onClose,
  children,
  width = 560,
  className,
  closable = true,
}: ModalProps) {
  const [render, setRender] = useState(open);
  const overlayRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  if (open && !render) setRender(true);

  useEffect(() => {
    if (!render) return;

    const previous = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    // 打开后把焦点移进弹窗，关闭时还给原来的触发元素。
    const focusables = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      ).filter((node) => node.offsetParent !== null);

    const first = focusables()[0];
    (first ?? panel)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (closable) closeRef.current();
        return;
      }
      // Tab 只在弹窗内循环，避免焦点跑到遮罩后的页面上。
      if (event.key !== "Tab") return;
      const list = focusables();
      if (list.length === 0) {
        event.preventDefault();
        return;
      }
      const start = list[0];
      const end = list[list.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === start || active === panel)) {
        event.preventDefault();
        end.focus();
      } else if (!event.shiftKey && active === end) {
        event.preventDefault();
        start.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (previous && previous.isConnected) previous.focus();
    };
  }, [render, closable]);

  useLayoutEffect(() => {
    if (!render) return;

    const overlay = overlayRef.current;
    const panel = panelRef.current;
    if (!overlay || !panel) return;

    gsap.killTweensOf([overlay, panel]);

    if (open) {
      gsap.fromTo(overlay, { opacity: 0 }, { opacity: 1, duration: 0.22, ease: "power2.out" });

      const timeline = gsap.timeline();
      timeline
        .fromTo(
          panel,
          { opacity: 0, y: 18, scale: 0.97 },
          { opacity: 1, y: 0, scale: 1, duration: 0.3, ease: "power3.out" }
        )
        .fromTo(
          panel.querySelectorAll("[data-modal-item]"),
          { opacity: 0, y: 10 },
          { opacity: 1, y: 0, duration: 0.26, stagger: 0.045, ease: "power3.out" },
          0.06
        );

      return () => {
        timeline.kill();
      };
    }

    // 关闭动画在窗口最小化 / 后台时 rAF 会暂停，onComplete 不触发，
    // 遮罩会以 opacity:0 残留并继续拦截点击。这里用定时器兜底，幂等收尾。
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      setRender(false);
    };

    const timeline = gsap.timeline({ onComplete: finish });
    timeline
      .to(panel, { opacity: 0, y: 10, scale: 0.98, duration: 0.18, ease: "power2.in" }, 0)
      .to(overlay, { opacity: 0, duration: 0.18, ease: "power2.in" }, 0);

    const guard = window.setTimeout(finish, 320);

    return () => {
      window.clearTimeout(guard);
      timeline.kill();
    };
  }, [open, render]);

  if (!render) return null;

  return createPortal(
    <div
      className="modal-overlay"
      ref={overlayRef}
      onPointerDown={(event) => {
        if (!closable) return;
        if (event.target === event.currentTarget) closeRef.current();
      }}
    >
      <section
        className={`modal${className ? ` ${className}` : ""}`}
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        style={{ width }}
      >
        <header className="modal-head" data-modal-item>
          <h2 className="modal-title">{title}</h2>
          {closable && (
            <button
              type="button"
              className="modal-close"
              aria-label="关闭"
              onClick={() => closeRef.current()}
            >
              <X size={16} strokeWidth={1.8} />
            </button>
          )}
        </header>
        <div className="modal-body">{children}</div>
      </section>
    </div>,
    document.body
  );
}
