import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Sidebar } from "./components/Sidebar";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LauncherNotices } from "./components/LauncherNotices";
import { Modal } from "./components/Modal";
import { TitleBar } from "./components/TitleBar";
import { ToastHost } from "./components/Toast";
import { pushToast } from "./lib/toast";
import { AccountPage } from "./pages/AccountPage";
import { DownloadPage } from "./pages/DownloadPage";
import { HomePage } from "./pages/HomePage";
import { RunningPage } from "./pages/RunningPage";
import { SettingsPage } from "./pages/SettingsPage";
import { VersionsPage } from "./pages/VersionsPage";
import { loaderLabel, type Account, type Loader, type RunningGame } from "./data";
import { applyAppearance, loadAppearance } from "./lib/appearance";
import { downloadApi, isDesktop, toLoader, type GameStatus } from "./lib/download";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { PageId } from "./types";
import "./styles/pages.css";

const PAGES: PageId[] = ["home", "running", "download", "versions", "account", "settings"];

function pageFromHash(): PageId {
  const value = window.location.hash.replace(/^#\/?/, "").split("/")[0];
  return (PAGES as string[]).includes(value) ? (value as PageId) : "home";
}

export default function App() {
  const [page, setPage] = useState<PageId>(pageFromHash);
  const [collapsed, setCollapsed] = useState(true);

  useEffect(() => {
    applyAppearance(loadAppearance());
  }, []);
  const [accountList, setAccountList] = useState<Account[]>([]);
  const [activeAccountId, setActiveAccountId] = useState("");
  const [running, setRunning] = useState<RunningGame[]>([]);
  const [crash, setCrash] = useState<{ versionId: string; log: string[] } | null>(null);
  const [droppedPack, setDroppedPack] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const activeAccount = accountList.find((account) => account.id === activeAccountId) ?? {
    id: "loading",
    name: "Player",
    type: "离线账户",
    uuid: "",
    tone: 0,
  };

  const mainRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const syncRunningRef = useRef<() => void>(() => undefined);

  const showToast = pushToast;

  const navigate = (next: PageId) => {
    setPage(next);
    // 比较完整路径：页面内子路由（如 #versions/mods）也应在点侧栏时回到默认页。
    const path = window.location.hash.replace(/^#\/?/, "");
    if (path !== next) window.location.hash = next;
  };

  const goHome = () => navigate("home");

  // 拖入整合包：WebView2 的拖放由 Tauri 转成事件，路径是绝对路径。
  useEffect(() => {
    if (!isDesktop()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (disposed) return;
        if (event.payload.type === "over" || event.payload.type === "enter") {
          setDragging(true);
          return;
        }
        setDragging(false);
        if (event.payload.type !== "drop") return;
        const paths = event.payload.paths;
        const pack = paths.find((path) => /\.(mrpack|zip)$/i.test(path));
        if (!pack) {
          if (paths.length > 0) showToast("只支持拖入 .mrpack 或整合包 .zip");
          return;
        }
        setPage("versions");
        window.location.hash = "versions";
        setDroppedPack(pack);
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch((error) => {
        if (!disposed) showToast(`拖放功能不可用：${String(error)}`);
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [showToast]);

  const switchAccount = (id: string) => {
    if (!isDesktop()) {
      setActiveAccountId(id);
      return;
    }
    downloadApi
      .selectAccount(id)
      .then(() => {
        setActiveAccountId(id);
        showToast("已切换账户");
      })
      .catch((error) => showToast(error instanceof Error ? error.message : String(error)));
  };

  const startGame = (versionId: string, loader: Loader, status: GameStatus) => {
    setRunning((prev) => [
      ...prev.filter((game) => game.pid !== status.pid),
      {
        id: `run-${status.pid}`,
        versionId,
        loader,
        pid: status.pid,
        startedAt: status.startedAt,
      },
    ]);
    navigate("running");
    showToast(`已启动 Minecraft ${versionId}`);

    // 启动计数上报自建更新服务；离线或服务未部署时静默失败。
    if (isDesktop()) void downloadApi.reportLaunch().catch(() => undefined);

    window.setTimeout(() => {
      if (!isDesktop()) return;
      void downloadApi
        .gameStatus()
        .then((list) => {
          if (list.some((game) => game.pid === status.pid)) return;
          return downloadApi
            .launchLogTail(120)
            .then((log) => setCrash({ versionId, log }))
            .catch(() => setCrash({ versionId, log: [] }));
        })
        .catch(() => undefined);
    }, 8000);
  };

  const stopGame = (id: string) => {
    if (!isDesktop()) {
      setRunning((prev) => prev.filter((game) => game.id !== id));
      return;
    }

    const pid = Number(id.replace("run-", ""));
    downloadApi
      .stopGame(pid)
      .then(() => {
        setRunning((prev) => prev.filter((game) => game.id !== id));
        showToast("已结束游戏进程");
      })
      .catch((error) => {
        showToast(error instanceof Error ? error.message : String(error));
      });
  };

  const openLogs = (game: RunningGame) => {
    // 先定位到实例日志，再切页；不能走 navigate，否则会把子路由重置成 #versions。
    window.location.hash = `versions/logs/${game.versionId}`;
    setPage("versions");
  };

  useEffect(() => {
    if (!isDesktop()) return;
    const sync = () => {
      downloadApi
        .listAccounts()
        .then((data) => {
          setAccountList(
            data.accounts.map((account) => ({
              id: account.id,
              name: account.username,
              type: account.accountType as Account["type"],
              uuid: account.uuid,
              tone: account.uuid.length % 8,
              status: account.accountType === "离线账户" ? "本地可用" : "正版账户",
            }))
          );
          setActiveAccountId(data.activeId);
        })
        .catch(() => undefined);
    };
    sync();
    window.addEventListener("focus", sync);
    const timer = window.setInterval(sync, 10000);
    return () => {
      window.removeEventListener("focus", sync);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const onHashChange = () => setPage(pageFromHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;

    const sync = async () => {
      try {
        const [running, installed] = await Promise.all([
          downloadApi.gameStatus(),
          downloadApi.listInstalled(),
        ]);
        if (!alive) return;

        const next = running.map((status) => {
          const match = installed.find((entry) => entry.id === status.versionId);
          return {
            id: `run-${status.pid}`,
            versionId: status.versionId,
            loader: match ? toLoader(match.loader) : "Vanilla",
            pid: status.pid,
            startedAt: status.startedAt,
          };
        });

        setRunning((prev) =>
          prev.length === next.length && prev.every((game, index) => game.id === next[index].id)
            ? prev
            : next
        );
      } catch {
        // 后端未就绪时保持当前状态
      }
    };

    void sync();
    syncRunningRef.current = () => void sync();
    const timer = window.setInterval(sync, 5000);

    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  useLayoutEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
    const content = contentRef.current;
    if (!content) return;

    /// 结束时清掉 transform，否则残留位移会让页面内的 fixed 元素（回顶按钮）相对容器定位。
    const tween = gsap.fromTo(
      content,
      { opacity: 0, y: 8 },
      { opacity: 1, y: 0, duration: 0.34, ease: "power3.out", clearProps: "transform" }
    );

    return () => {
      tween.kill();
    };
  }, [page]);

  return (
    <div className="app">
      {dragging && (
        <div className="drop-hint" aria-hidden="true">
          <div className="drop-hint-card">
            <strong>松开以导入整合包</strong>
            <span>支持 .mrpack 与 CurseForge .zip</span>
          </div>
        </div>
      )}
      <Sidebar
        page={page}
        collapsed={collapsed}
        accountName={activeAccount.name}
        accountType={activeAccount.type}
        accountTone={activeAccount.tone}
        runningCount={running.length}
        runningLabel={
          running[0] ? `${running[0].versionId} · ${loaderLabel[running[0].loader]}` : ""
        }
        onNavigate={navigate}
        onToggle={() => setCollapsed((value) => !value)}
      />

      <div className="main-wrap">
        <TitleBar />

        <main className="main" ref={mainRef}>
          <div ref={contentRef} key={page} className="page-wrap">
            <ErrorBoundary>
              {page === "home" && (
                <HomePage
                  onToast={showToast}
                  onLaunched={startGame}
                  accounts={accountList}
                  activeAccountId={activeAccountId}
                  onSelectAccount={switchAccount}
                />
              )}
              {page === "running" && (
                <RunningPage
                  games={running}
                  onToast={showToast}
                  onStop={stopGame}
                  onOpenLogs={openLogs}
                  onRefresh={() => syncRunningRef.current()}
                  onBack={goHome}
                />
              )}
              {page === "download" && <DownloadPage onToast={showToast} onBack={goHome} />}
              {page === "versions" && (
                <VersionsPage
                  onToast={showToast}
                  onLaunched={startGame}
                  onBack={goHome}
                  onNavigate={navigate}
                  droppedPack={droppedPack}
                  onDropConsumed={() => setDroppedPack(null)}
                />
              )}
              {page === "account" && (
                <AccountPage onToast={showToast} onBack={goHome} />
              )}
              {page === "settings" && (
                <SettingsPage
                  onToast={showToast}
                  onBack={goHome}
                  onNavigate={navigate}
                />
              )}
            </ErrorBoundary>
          </div>
        </main>
      </div>

      <Modal
        open={crash !== null}
        title="游戏启动失败"
        onClose={() => setCrash(null)}
        width={640}
      >
        {crash && (
          <>
            <p className="launch-error-message" data-modal-item>
              {crash.versionId} 的进程启动后已退出，请检查下面的日志。
            </p>
            <div className="launch-error-log" data-modal-item>
              {crash.log.length ? (
                crash.log.map((line, index) => (
                  <div className="launch-error-line" key={`${index}-${line}`}>
                    {line}
                  </div>
                ))
              ) : (
                <div className="launch-error-line dim">没有可用的启动日志</div>
              )}
            </div>
            <div className="launch-error-actions" data-modal-item>
              <button
                type="button"
                className="btn outline"
                onClick={() => {
                  void navigator.clipboard.writeText(crash.log.join("\n"));
                  showToast("启动日志已复制");
                }}
              >
                复制日志
              </button>
              <button type="button" className="btn primary" onClick={() => setCrash(null)}>
                关闭
              </button>
            </div>
          </>
        )}
      </Modal>

      <LauncherNotices onToast={showToast} />
      <ToastHost />
    </div>
  );
}
