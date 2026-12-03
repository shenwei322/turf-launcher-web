import { createElement, useLayoutEffect, useRef, type ComponentType } from "react";
import gsap from "gsap";
import type { LucideIcon } from "lucide-react";
import {
  allocOutputs,
  buildPlan,
  interpolate,
  sampleIcon,
  serialize,
  shapeFromSvg,
  type MorphPlan,
} from "../lib/svg-morph";

interface MorphIconProps {
  icon: LucideIcon;
  size?: number;
  strokeWidth?: number;
  className?: string;
  title?: string;
  duration?: number;
}

interface PlanCache {
  from: string;
  to: string;
  plan: MorphPlan;
}

/**
 * 图标切换时不换 DOM 节点，而是把旧图标的 path 形变成新图标的 path。
 *
 * 两个 svg 分工：隐藏的那棵挂了真实图标组件，只负责在每次切换时提供几何；
 * 可见的那棵只有一条 `<path>`，逐帧改写 `d`。之所以这样做，是因为 lucide-react
 * 只导出渲染组件，拿不到 path 数据；而解析 `d` 必须要有几何，读 DOM 是唯一不绑定
 * 包内部路径的取法。隐藏节点必须留在 React 树里，`display: none` 仍可读属性。
 */
export function MorphIcon({
  icon,
  size = 16,
  strokeWidth = 1.8,
  className,
  title,
  duration = 0.3,
}: MorphIconProps) {
  const protoRef = useRef<SVGSVGElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const tweenRef = useRef<gsap.core.Tween | null>(null);
  const planRef = useRef<PlanCache | null>(null);
  const shapeRef = useRef("");
  const iconRef = useRef<LucideIcon | null>(null);
  const durationRef = useRef(duration);

  useLayoutEffect(() => {
    durationRef.current = duration;
  }, [duration]);

  useLayoutEffect(() => {
    // StrictMode 下 effect 双跑：同一个图标的第二次执行不能重播形变。
    if (iconRef.current === icon && shapeRef.current) return;
    iconRef.current = icon;

    const proto = protoRef.current;
    const path = pathRef.current;
    if (!proto || !path) return;

    const next = shapeFromSvg(proto);
    if (!next) return;

    const from = shapeRef.current;
    tweenRef.current?.kill();

    if (!from || from === next) {
      shapeRef.current = next;
      path.setAttribute("d", next);
      return;
    }

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      shapeRef.current = next;
      path.setAttribute("d", next);
      return;
    }

    let cached = planRef.current;
    if (!cached || cached.from !== from || cached.to !== next) {
      cached = { from, to: next, plan: buildPlan(sampleIcon(from), sampleIcon(next)) };
      planRef.current = cached;
    }
    const plan = cached.plan;
    if (plan.items.length === 0) {
      shapeRef.current = next;
      path.setAttribute("d", next);
      return;
    }

    const buffers = allocOutputs(plan);
    const closed = plan.items.map((item) => item.closed);
    const state = { t: 0 };

    tweenRef.current = gsap.to(state, {
      t: 1,
      duration: durationRef.current,
      ease: "back.out(1.15)",
      onUpdate: () => {
        interpolate(plan, state.t, buffers);
        const d = serialize(buffers, closed);
        path.setAttribute("d", d);
        // 飞行中被打断时，下一段形变从这个折线形状接着走，不回跳到起点。
        shapeRef.current = d;
      },
      onComplete: () => {
        shapeRef.current = next;
        path.setAttribute("d", next);
      },
    });
  }, [icon]);

  useLayoutEffect(
    () => () => {
      tweenRef.current?.kill();
    },
    []
  );

  return (
    <span className={className ? `morph-icon ${className}` : "morph-icon"}>
      <svg
        ref={protoRef}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        className="morph-icon-proto"
        aria-hidden="true"
      >
        {createElement(icon as ComponentType<{ size: number; strokeWidth: number }>, {
          size,
          strokeWidth,
        })}
      </svg>
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="morph-icon-view"
        role={title ? "img" : undefined}
        aria-hidden={title ? undefined : true}
      >
        {title ? <title>{title}</title> : null}
        <path ref={pathRef} />
      </svg>
    </span>
  );
}
