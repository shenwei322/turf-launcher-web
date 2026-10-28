import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { FileText, RefreshCw, Square } from "lucide-react";
import { BackLink } from "../components/BackLink";
import { GrassBlock } from "../components/GrassBlock";
import { loaderLabel, type RunningGame } from "../data";
import { downloadApi, formatBytes, isDesktop } from "../lib/download";

interface RunningPageProps {
  games: RunningGame[];
  onToast: (message: string) => void;
  onStop: (id: string) => void;
  onOpenLogs: (game: RunningGame) => void;
  onBack: () => void;
}

function formatElapsed(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;

  if (hours > 0) return `${hours} 时 ${minutes} 分`;
  if (minutes > 0) return `${minutes} 分 ${seconds} 秒`;
  return `${seconds} 秒`;
}

export function RunningPage({ games, onToast, onStop, onOpenLogs, onBack }: RunningPageProps) {
  const [now, setNow] = useState(() => Date.now());
  const [memory, setMemory] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isDesktop() || games.length === 0) return;
    let alive = true;
    const read = () => {
      downloadApi
        .gameMemory()
        .then((value) => {
          if (alive) setMemory(value);
        })
        .catch(() => undefined);
    };
    read();
    const timer = window.setInterval(read, 3000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [games.length]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      gsap.from(".page-head > *", {
        y: 10,
        opacity: 0,
        duration: 0.4,
        stagger: 0.06,
        ease: "power3.out",
      });
      gsap.from(".running-row", {
        y: 12,
        opacity: 0,
        duration: 0.4,
        stagger: 0.05,
        ease: "power3.out",
        delay: 0.06,
      });
    }, root);

    return () => ctx.revert();
  }, []);

  return (
    <div className="page" ref={rootRef}>
      <header className="page-head">
        <div>
          <BackLink onBack={onBack} />
          <h1 className="page-title">运行游戏</h1>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className="btn outline"
            onClick={() => {
              setNow(Date.now());
              onToast("已刷新进程状态");
            }}
          >
            <RefreshCw size={15} />
            刷新
          </button>
        </div>
      </header>

      {games.length === 0 ? (
        <div className="empty">没有正在运行的游戏</div>
      ) : (
        <div className="row-list">
          {games.map((game) => (
            <div className="row running-row" key={game.id}>
              <GrassBlock size={26} />

              <div className="row-main">
                <div className="row-title">
                  {game.versionId}
                  <span className="badge accent">{loaderLabel[game.loader]}</span>
                  <span className="badge accent">运行中</span>
                </div>
                <div className="row-sub">PID {game.pid} · 启动于 {new Date(game.startedAt).toLocaleTimeString("zh-CN", { hour12: false })}</div>
              </div>

              <span className="running-meta">{formatElapsed(now - game.startedAt)}</span>
              <span className="running-meta">{memory ? formatBytes(memory) : "—"}</span>
              <span className="running-meta">PID {game.pid}</span>

              <div className="running-actions">
                <button type="button" className="btn outline" onClick={() => onOpenLogs(game)}>
                  <FileText size={14} />
                  日志
                </button>
                <button
                  type="button"
                  className="btn outline running-stop"
                  onClick={() => onStop(game.id)}
                >
                  <Square size={13} />
                  结束
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
