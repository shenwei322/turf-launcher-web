import { useLayoutEffect, useRef, type ComponentType } from "react";
import gsap from "gsap";
import { Activity, ChevronRight, Download, Layers, Play, Settings, UserRound } from "lucide-react";
import { GrassBlock } from "./GrassBlock";
import { PixelAvatar } from "./PixelAvatar";
import type { PageId } from "../types";

interface NavEntry {
  id: PageId;
  label: string;
  Icon: ComponentType<{ size?: number }>;
}

const NAV: NavEntry[] = [
  { id: "home", label: "启动游戏", Icon: Play },
  { id: "download", label: "下载中心", Icon: Download },
  { id: "versions", label: "实例管理", Icon: Layers },
  { id: "account", label: "账户管理", Icon: UserRound },
  { id: "settings", label: "设置", Icon: Settings },
];

function PlayerHead({ tone }: { tone: number }) {
  return <PixelAvatar tone={tone} size={28} />;
}

interface SidebarProps {
  page: PageId;
  collapsed: boolean;
  accountName: string;
  accountType: string;
  accountTone: number;
  runningCount: number;
  runningLabel: string;
  onNavigate: (page: PageId) => void;
  onToggle: () => void;
}

export function Sidebar({
  page,
  collapsed,
  accountName,
  accountType,
  accountTone,
  runningCount,
  runningLabel,
  onNavigate,
  onToggle,
}: SidebarProps) {
  const rootRef = useRef<HTMLElement>(null);
  const brandRef = useRef<HTMLDivElement>(null);
  const chevRef = useRef<HTMLSpanElement>(null);
  const runningRef = useRef<HTMLButtonElement>(null);
  const runningFirst = useRef(true);
  const firstRun = useRef(true);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const brand = brandRef.current;
    const chev = chevRef.current;
    if (!root || !brand || !chev) return;

    const labels = root.querySelectorAll<HTMLElement>("[data-label]");
    const navItems = root.querySelectorAll<HTMLElement>(".nav-item");

    const width = collapsed ? 76 : 188;
    const navPad = collapsed ? 17 : 12;
    const brandPad = collapsed ? 14 : 7;

    if (firstRun.current) {
      firstRun.current = false;
      gsap.set(root, { width });
      gsap.set(navItems, { paddingLeft: navPad });
      gsap.set(brand, { paddingLeft: brandPad });
      gsap.set(labels, { opacity: collapsed ? 0 : 1, x: collapsed ? -6 : 0 });
      gsap.set(chev, { rotate: collapsed ? 0 : 180 });
      return;
    }

    const timeline = gsap.timeline({ defaults: { ease: "power3.inOut" } });
    timeline
      .to(root, { width, duration: 0.42 }, 0)
      .to(navItems, { paddingLeft: navPad, duration: 0.42 }, 0)
      .to(brand, { paddingLeft: brandPad, duration: 0.42 }, 0)
      .to(
        labels,
        {
          opacity: collapsed ? 0 : 1,
          x: collapsed ? -6 : 0,
          duration: collapsed ? 0.14 : 0.24,
          stagger: collapsed ? 0 : 0.01,
        },
        collapsed ? 0 : 0.14
      )
      .to(chev, { rotate: collapsed ? 0 : 180, duration: 0.36, ease: "power2.out" }, 0);

    return () => {
      timeline.kill();
    };
  }, [collapsed]);

  useLayoutEffect(() => {
    const element = runningRef.current;
    if (!element) return;

    gsap.killTweensOf(element);

    if (runningFirst.current) {
      runningFirst.current = false;
      gsap.set(element, {
        display: runningCount > 0 ? "flex" : "none",
        opacity: runningCount > 0 ? 1 : 0,
      });
      return;
    }

    if (runningCount > 0) {
      gsap.set(element, { display: "flex" });
      const enter = gsap.from(element, {
        y: 10,
        opacity: 0,
        scale: 0.96,
        duration: 0.3,
        ease: "power3.out",
      });

      return () => {
        enter.kill();
      };
    }

    const leave = gsap.to(element, {
      y: 8,
      opacity: 0,
      scale: 0.96,
      duration: 0.2,
      ease: "power2.in",
      onComplete: () => gsap.set(element, { display: "none" }),
    });

    return () => {
      leave.kill();
    };
  }, [runningCount]);

  return (
    <aside className={`sidebar${collapsed ? " is-collapsed" : ""}`} ref={rootRef}>
      <div className="brand" ref={brandRef}>
        <span className="brand-mark">
          <GrassBlock size={24} />
        </span>
        <span className="brand-text" data-label>
          <strong>Turf</strong>
          <span>Launcher</span>
        </span>
      </div>

      <nav className="nav">
        {NAV.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            className={`nav-item${page === id ? " active" : ""}`}
            onClick={() => onNavigate(id)}
            title={label}
          >
            <Icon size={18} />
            <span className="nav-label" data-label>
              {label}
            </span>
          </button>
        ))}
      </nav>

      <div className="sidebar-bottom">
        <button
          type="button"
          ref={runningRef}
          className="running-entry"
          title={`运行中 ${runningCount} 个 · ${runningLabel}`}
          onClick={() => onNavigate("running")}
        >
          <Activity size={16} />
          <span className="running-text">
            <strong>运行中</strong>
            <span>{runningLabel}</span>
          </span>
          <span className="running-count">{runningCount}</span>
        </button>

        <button
          type="button"
          className="account"
          title={`${accountName} · ${accountType}`}
          onClick={() => onNavigate("account")}
        >
          <span className="avatar">
            <PlayerHead tone={accountTone} />
          </span>
          <span className="account-meta" data-label>
            <strong>{accountName}</strong>
            <span>{accountType}</span>
          </span>
        </button>

        <button
          type="button"
          className="collapse-btn"
          onClick={onToggle}
          aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"}
          title={collapsed ? "展开侧边栏" : "收起侧边栏"}
        >
          <span ref={chevRef} style={{ display: "grid", placeItems: "center" }}>
            <ChevronRight size={17} />
          </span>
        </button>
      </div>
    </aside>
  );
}
