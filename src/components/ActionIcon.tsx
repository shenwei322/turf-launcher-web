import { useLayoutEffect, useRef, useState } from "react";
import { Check, Copy, type LucideIcon } from "lucide-react";
import { MorphIcon } from "./MorphIcon";

interface ActionIconProps {
  /** 异步操作进行中。true → 「进行中图标」，回落 → 勾选 flash 一次再回「静息图标」。 */
  active: boolean;
  busy: LucideIcon;
  idle: LucideIcon;
  done?: LucideIcon;
  className?: string;
  /** 勾选态停留时长，与后端完成提示的节奏一致。 */
  flashMs?: number;
}

/**
 * 按钮上的异步动作图标：静息 → 进行中 → 勾选 → 静息，每次切换都是一次 path 形变。
 *
 * phase 用 state 而不是直接由 props 派生：`active` 回落的同一帧就要切到勾选态，
 * 派生写法会先渲染一帧静息图标，形变会多绕一段。用 layout effect 在 paint 前落定。
 */
export function ActionIcon({
  active,
  busy,
  idle,
  done = Check,
  className,
  flashMs = 900,
}: ActionIconProps) {
  const [phase, setPhase] = useState<"idle" | "busy" | "done">(active ? "busy" : "idle");
  const previous = useRef(active);

  useLayoutEffect(() => {
    if (active === previous.current) return;
    previous.current = active;
    if (active) {
      setPhase("busy");
      return;
    }
    setPhase("done");
    const timer = window.setTimeout(() => setPhase("idle"), flashMs);
    return () => window.clearTimeout(timer);
  }, [active, flashMs]);

  const icon = phase === "busy" ? busy : phase === "done" ? done : idle;
  return <MorphIcon icon={icon} className={className} duration={phase === "busy" ? 0.24 : 0.3} />;
}

interface CopyActionIconProps {
  copied: boolean;
  className?: string;
  flashMs?: number;
}

/**
 * 复制按钮的反馈图标：Copy → Check（强调色）→ Copy。
 *
 * 复位定时器放 ref 且不在 `copied` 回落时清理：调用方通常也在同样的时长把 `copied`
 * 置回 false，若把定时器挂在依赖 `copied` 的 effect 里返回 cleanup，那次清理会恰好
 * 掐掉尚未触发的复位，图标永久停在勾选态，第二次点击也不再触发。
 */
export function CopyActionIcon({ copied, className, flashMs = 900 }: CopyActionIconProps) {
  const [done, setDone] = useState(copied);
  const timerRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (!copied) return;
    setDone(true);
    // 连点续期：先清掉上一次未触发的复位，避免旧定时器提前抹掉新的勾选态。
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setDone(false);
    }, flashMs);
  }, [copied, flashMs]);

  useLayoutEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    []
  );

  return (
    <MorphIcon
      icon={done ? Check : Copy}
      className={done ? `is-done${className ? ` ${className}` : ""}` : className}
    />
  );
}
