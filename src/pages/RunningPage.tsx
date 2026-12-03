import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { FileText, RefreshCw, Square } from "lucide-react";
import { BackLink } from "../components/BackLink";
import { EmptyState } from "../components/EmptyState";
import { McVersionIcon } from "../components/McVersionIcon";
import { loaderLabel, type RunningGame } from "../data";
import { downloadApi, formatBytes, isDesktop } from "../lib/download";

interface RunningPageProps {
  games: RunningGame[];
  onToast: (message: string) => void;
  onStop: (id: string) => void;
  onOpenLogs: (game: RunningGame) => void;
  onRefresh: () => void;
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

export function RunningPage({
  games,
  onToast,
  onStop,
  onOpenLogs,
  onRefresh,
  onBack,
}: RunningPageProps) {
  const [now, setNow] = useState(() => Date.now());
  const [memory, setMemory] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const refresh = async () => {
    setNow(Date.now());
    onRefresh();
    if (!isDesktop() || games.length === 0) {
      onToast(games.length ? "刷新进程状态需在桌面窗口中运行" : "没有正在运行的游戏");
      return;
    }

    setRefreshing(true);
    try {
      const value = await downloadApi.gameMemory(games[0].pid).catch(() => null);
      setMemory(value);
      onToast(value ? `已刷新，当前占用 ${formatBytes(value)}` : "进程仍在运行，内存读取失败");
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error));
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isDesktop() || games.length === 0) return;
    let alive = true;
    const read = () => {
      const active = games[0];
      if (!active) return;
      downloadApi
        .gameMemory(active.pid)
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
  }, [games]);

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
            onClick={() => void refresh()}
            disabled={refreshing}
          >
            <RefreshCw size={15} className={refreshing ? "spin" : undefined} />
            刷新
          </button>
        </div>
      </header>

      {games.length === 0 ? (
        <EmptyState label="没有正在运行的游戏" hint="在首页点击启动游戏后会出现在这里" />
      ) : (
        <div className="row-list">
          {games.map((game) => (
            <div className="row running-row" key={game.id}>
              <McVersionIcon size={26} version={game.versionId} />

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
