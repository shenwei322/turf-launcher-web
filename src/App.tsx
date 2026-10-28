import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { AccountPage } from "./pages/AccountPage";
import { DownloadPage } from "./pages/DownloadPage";
import { HomePage } from "./pages/HomePage";
import { RunningPage } from "./pages/RunningPage";
import { SettingsPage } from "./pages/SettingsPage";
import { VersionsPage } from "./pages/VersionsPage";
import { loaderLabel, type Account, type Loader, type RunningGame } from "./data";
import { downloadApi, isDesktop, toLoader, type GameStatus } from "./lib/download";
import type { PageId } from "./types";
import "./styles/pages.css";

interface ToastState {
  id: number;
  text: string;
}

const PAGES: PageId[] = ["home", "running", "download", "versions", "account", "settings"];

function pageFromHash(): PageId {
  const value = window.location.hash.replace(/^#\/?/, "").split("/")[0];
  return (PAGES as string[]).includes(value) ? (value as PageId) : "home";
}

export default function App() {
  const [page, setPage] = useState<PageId>(pageFromHash);
  const [collapsed, setCollapsed] = useState(true);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [accountList, setAccountList] = useState<Account[]>([]);
  const [activeAccountId, setActiveAccountId] = useState("");
  const [running, setRunning] = useState<RunningGame[]>([]);

  const activeAccount = accountList.find((account) => account.id === activeAccountId) ?? {
    id: "loading",
    name: "Player",
    type: "离线账户",
    uuid: "",
    tone: 0,
  };

  const mainRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const toastRef = useRef<HTMLDivElement>(null);

  const showToast = (text: string) => {
    setToast({ id: Date.now() + Math.random(), text });
  };

  const navigate = (next: PageId) => {
    setPage(next);
    if (pageFromHash() !== next) window.location.hash = next;
  };

  const goHome = () => navigate("home");

  const startGame = (versionId: string, loader: Loader, status: GameStatus) => {
    setRunning([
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
  };

  const stopGame = (id: string) => {
    if (!isDesktop()) {
      setRunning((prev) => prev.filter((game) => game.id !== id));
      return;
    }

    downloadApi
      .stopGame()
      .then(() => {
        setRunning((prev) => prev.filter((game) => game.id !== id));
        showToast("已结束游戏进程");
      })
      .catch((error) => {
        showToast(error instanceof Error ? error.message : String(error));
      });
  };

  const openLogs = (game: RunningGame) => {
    navigate("versions");
    window.location.hash = "versions/logs";
    showToast(`打开 ${game.versionId} 的日志`);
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
        const [status, installed] = await Promise.all([
          downloadApi.gameStatus(),
          downloadApi.listInstalled(),
        ]);
        if (!alive) return;

        if (!status) {
          setRunning([]);
          return;
        }

        const match = installed.find((entry) => entry.id === status.versionId);
        setRunning([
          {
            id: `run-${status.pid}`,
            versionId: status.versionId,
            loader: match ? toLoader(match.loader) : "Vanilla",
            pid: status.pid,
            startedAt: status.startedAt,
          },
        ]);
      } catch {
        // 后端未就绪时保持当前状态
      }
    };

    void sync();
    const timer = window.setInterval(sync, 5000);

    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  useLayoutEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
    if (!contentRef.current) return;

    const tween = gsap.fromTo(
      contentRef.current,
      { opacity: 0 },
      { opacity: 1, duration: 0.32, ease: "power2.out" }
    );

    return () => {
      tween.kill();
    };
  }, [page]);

  useLayoutEffect(() => {
    if (!toast || !toastRef.current) return;

    const element = toastRef.current;
    const timeline = gsap.timeline();
    timeline
      .fromTo(
        element,
        { opacity: 0, y: 10, scale: 0.98 },
        { opacity: 1, y: 0, scale: 1, duration: 0.28, ease: "power3.out" }
      )
      .to(element, { opacity: 0, y: 8, duration: 0.26, delay: 1.9, ease: "power2.in" });

    return () => {
      timeline.kill();
    };
  }, [toast]);

  return (
    <div className="app">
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
            {page === "home" && <HomePage onToast={showToast} onLaunched={startGame} />}
            {page === "running" && (
              <RunningPage
                games={running}
                onToast={showToast}
                onStop={stopGame}
                onOpenLogs={openLogs}
                onBack={goHome}
              />
            )}
            {page === "download" && <DownloadPage onToast={showToast} onBack={goHome} />}
            {page === "versions" && (
              <VersionsPage onToast={showToast} onLaunched={startGame} onBack={goHome} />
            )}
            {page === "account" && (
              <AccountPage onToast={showToast} onBack={goHome} />
            )}
            {page === "settings" && <SettingsPage onToast={showToast} onBack={goHome} />}
          </div>
        </main>
      </div>

      {toast && (
        <div className="toast" key={toast.id} ref={toastRef}>
          {toast.text}
        </div>
      )}
    </div>
  );
}
