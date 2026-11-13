import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Check, ChevronsUpDown, Megaphone, Play } from "lucide-react";
import { LaunchProgressDialog } from "../components/LaunchProgressDialog";
import { McVersionIcon } from "../components/McVersionIcon";
import { Modal } from "../components/Modal";
import { PixelAvatar } from "../components/PixelAvatar";
import { Select } from "../components/Select";
import { loaderLabel, type Account, type Loader } from "../data";
import {
  downloadApi,
  isDesktop,
  toLoader,
  watchGameStage,
  watchPreflight,
  type Announcement,
  type GameStage,
  type GameStatus,
  type InstalledVersion,
  type LauncherSettings,
} from "../lib/download";

interface HomePageProps {
  onToast: (message: string) => void;
  onLaunched: (versionId: string, loader: Loader, status: GameStatus) => void;
  accounts: Account[];
  activeAccountId: string;
  onSelectAccount: (id: string) => void;
}

interface Entry {
  id: string;
  loader: Loader;
  note: string;
  date: string;
}

const keyOf = (id: string, loader: string) => `${id}:${loader}`;

function formatDate(modified: number) {
  if (!modified) return "本地已安装";
  const date = new Date(modified > 1e12 ? modified : modified * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function HomePage({
  onToast,
  onLaunched,
  accounts,
  activeAccountId,
  onSelectAccount,
}: HomePageProps) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [settings, setSettings] = useState<LauncherSettings | null>(null);
  const [selected, setSelected] = useState("");
  const [accountOpen, setAccountOpen] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [stage, setStage] = useState<GameStage | null>(null);
  const [launchStep, setLaunchStep] = useState(0);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("");
  const [blocked, setBlocked] = useState<{ label: string; detail: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkStep, setCheckStep] = useState("");
  const [repairing, setRepairing] = useState(false);
  const [repairPct, setRepairPct] = useState(0);
  const [repairNote, setRepairNote] = useState("");
  const [notices, setNotices] = useState<Announcement[]>([]);
  const [failure, setFailure] = useState<{ title: string; message: string; log: string[] } | null>(
    null
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const toastRef = useRef(onToast);
  const launchAbort = useRef(false);

  useLayoutEffect(() => {
    toastRef.current = onToast;
  });

  const current = entries.find((entry) => keyOf(entry.id, entry.loader) === selected) ?? entries[0];
  const activeAccount = accounts.find((account) => account.id === activeAccountId) ?? accounts[0] ?? null;

  // 点击卡片外部时收起账户菜单。
  useEffect(() => {
    if (!accountOpen) return;
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest(".notice-account-wrap")) setAccountOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [accountOpen]);

  const options = entries.map((entry) => {
    const label = loaderLabel[entry.loader];
    return {
      value: keyOf(entry.id, entry.loader),
      label: entry.id,
      hint: label,
      sub: entry.note.startsWith(label) ? entry.note : `${label} · ${entry.note}`,
    };
  });

  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;

    Promise.all([downloadApi.listInstalled(), downloadApi.getSettings()])
      .then(([installed, loadedSettings]) => {
        if (!alive) return;
        setSettings(loadedSettings);
        const list: Entry[] = installed.map((version: InstalledVersion) => ({
          id: version.id,
          loader: toLoader(version.loader),
          note: "本地",
          date: formatDate(version.modified),
        }));
        setEntries(list);
        setSelected(list.length ? keyOf(list[0].id, list[0].loader) : "");
      })
      .catch((error) => {
        if (alive) toastRef.current(error instanceof Error ? error.message : String(error));
      });

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;
    let dispose: (() => void) | undefined;

    watchPreflight((payload) => {
      if (alive) setCheckStep(`正在检查：${payload.label}`);
    })
      .then((unlisten) => {
        if (alive) dispose = unlisten;
        else unlisten();
      })
      .catch(() => undefined);

    return () => {
      alive = false;
      dispose?.();
    };
  }, []);

  // 公告来自自建更新服务，拉取失败时保持空态，不打断首页。
  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;
    downloadApi
      .fetchAnnouncements()
      .then((items) => {
        if (alive) setNotices(items);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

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
    }, root);

    return () => ctx.revert();
  }, []);

  // 启动阶段由后端流水线推送，覆盖检查完成之后的解析/Java/参数/进程四步。
  useEffect(() => {
    if (!launching) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void watchGameStage((event) => {
      if (!disposed) {
        setStage(event);
        const next =
          { resolve: 4, java: 5, arguments: 6, spawn: 7, ready: 8 }[event.stage] ?? 0;
        if (next > 0) setLaunchStep(next);
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
      setStage(null);
    };
  }, [launching]);

  const cancelLaunch = () => {
    launchAbort.current = true;
    setLaunching(false);
    setChecking(false);
    setRepairing(false);
    setProgress(0);
    setStatus("");
    setStage(null);
    setLaunchStep(0);
  };

  const waitRepair = async (versionId: string) => {
    for (let round = 0; round < 1500; round += 1) {
      const tasks = await downloadApi.listTasks();
      const task = tasks.find(
        (entry) => entry.versionId === versionId && entry.instanceId === versionId
      );
      if (task) {
        const pct = task.totalBytes ? (task.doneBytes / task.totalBytes) * 100 : 0;
        setRepairPct(pct);
        setRepairNote(task.message);
        if (task.phase === "done") return;
        if (task.phase === "error") throw new Error(task.error || "文件补全失败");
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    throw new Error("文件补全超时");
  };

  const handleLaunch = async () => {
    if (launching || !current) return;

    if (!isDesktop()) {
      onToast("启动游戏需在桌面窗口中运行");
      return;
    }

    setLaunching(true);
    launchAbort.current = false;
    setLaunchStep(0);
    const startedAt = Date.now();
    setChecking(true);
    setLaunchStep(2);
    setCheckStep("正在检查游戏文件");
    setProgress(0);
    setStatus("正在检查游戏文件");
    setBlocked(null);

    try {
      let report = await downloadApi.preflight(current.id);
      setChecking(false);

      let missing = report.items.filter((item) => item.status === "missing");

      if (missing.some((item) => item.fixable)) {
        setRepairing(true);
        setLaunchStep(3);
        setRepairPct(0);
        setRepairNote("正在准备补全");
        await downloadApi.repairVersion(current.id);
        await waitRepair(current.id);
        setRepairing(false);
        report = await downloadApi.preflight(current.id);
        missing = report.items.filter((item) => item.status === "missing");
      }

      if (!report.canLaunch) {
        const blocker = missing.find((item) => !item.fixable) ?? missing[0];
        setLaunching(false);
        setChecking(false);
        setRepairing(false);
        setProgress(0);
        setStatus("");
        setBlocked(
          blocker
            ? { label: blocker.label, detail: blocker.detail }
            : { label: "启动前检查未通过", detail: "" }
        );
        return;
      }

      if (launchAbort.current) {
        setLaunching(false);
        return;
      }

      setStatus("正在启动游戏");
      setLaunchStep(4);

      const launched = await downloadApi.startGame(current.id);
      setProgress(100);
      setStage({ versionId: current.id, stage: "ready", label: "游戏已启动", progress: 100, error: "" });
      setLaunchStep(8);
      const wait = Math.max(0, 2000 - (Date.now() - startedAt));
      if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
      if (launchAbort.current) return;
      setLaunching(false);
      onLaunched(current.id, current.loader, launched);
    } catch (error) {
      setLaunching(false);
      setStage(null);
      setChecking(false);
      setRepairing(false);
      setProgress(0);
      setStatus("");
      setLaunchStep(0);
      const message = error instanceof Error ? error.message : String(error);
      const log = await downloadApi.launchLogTail(120).catch(() => [] as string[]);
      setFailure({ title: "启动失败", message, log });
    }
  };

  const javaLabel = settings?.javaPath?.trim()
    ? settings.javaPath.split(/[\\/]/).slice(-2).join("\\")
    : "Java 自动选择";

  const launchSteps = [
    "Java 环境",
    "验证账户",
    "检查文件完整性",
    "补全文件",
    "准备环境",
    "解压原生库",
    "构建启动参数",
    "启动游戏",
  ];
  const launchPercent = stage?.progress ?? progress;
  const launchStatus = checking
    ? checkStep || "正在检查游戏文件"
    : repairing
      ? repairNote
      : stage?.label || status || "正在启动…";

  return (
    <div className="page" ref={rootRef}>
      <header className="page-head">
        <div>
          <h1 className="page-title">启动游戏</h1>
        </div>
      </header>

      <div className="home-top">
        <div className="home-side">
          <section className="account-card">
            <div className="notice-account-wrap">
              <button
                type="button"
                className={`notice-account${accountOpen ? " open" : ""}`}
                onClick={() => setAccountOpen((value) => !value)}
                aria-expanded={accountOpen}
                aria-haspopup="listbox"
              >
                <span className="notice-avatar">
                  <PixelAvatar tone={activeAccount?.tone ?? 0} size={28} />
                </span>
                <span className="notice-account-main">
                  <strong>{activeAccount?.name ?? "Player"}</strong>
                  <span>{activeAccount?.type ?? "离线账户"}</span>
                </span>
                <ChevronsUpDown size={14} className="notice-account-icon" />
              </button>

              {accountOpen && (
                <div className="notice-accounts" role="listbox" aria-label="切换账户">
                  {accounts.map((account) => (
                    <button
                      key={account.id}
                      type="button"
                      role="option"
                      aria-selected={account.id === activeAccountId}
                      className={`notice-account-item${
                        account.id === activeAccountId ? " on" : ""
                      }`}
                      onClick={() => {
                        setAccountOpen(false);
                        if (account.id !== activeAccountId) onSelectAccount(account.id);
                      }}
                    >
                      <PixelAvatar tone={account.tone} size={22} />
                      <span>{account.name}</span>
                      {account.id === activeAccountId && <Check size={13} />}
                    </button>
                  ))}
                  {accounts.length === 0 && (
                    <span className="notice-account-empty">暂无账户</span>
                  )}
                </div>
              )}
            </div>
          </section>

          <section className="notice-card">
            <div className="notice-head">
              <Megaphone size={13} />
              公告
            </div>
            {notices.length > 0 ? (
              <div className="notice-list">
                {notices.map((notice) => (
                  <div className="notice-item" key={notice.id}>
                    <span className="notice-date">
                      {notice.pinned ? "置顶" : formatDate(notice.createdAt)}
                    </span>
                    <span className="notice-text" title={notice.content || notice.title}>
                      {notice.title}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="notice-empty">暂无公告</p>
            )}
          </section>
        </div>
      </div>

      <div className="launch-bar card">
        <div className="launch-left">
          <McVersionIcon size={46} version={selected} />
          <div className="launch-version">
            <Select
              value={selected}
              options={options}
              onChange={(value) => {
                setSelected(value);
                setBlocked(null);
              }}
              ariaLabel="选择版本"
              placement="top"
              triggerClassName="hero"
            />
            <div className="launch-sub">
              {current ? `${current.note} · ${current.date}` : "先在下载中心安装一个版本"}
            </div>
          </div>
        </div>

        <div className="launch-facts">
          {launching || progress > 0 ? (
            <div className="launch-status">
              <span className="status">
                {repairing ? repairNote : checking ? checkStep || "正在检查游戏文件" : status}
              </span>
              <div className={`launch-track${checking && !repairing ? " indeterminate" : ""}`}>
                <div
                  className="fill"
                  style={
                    checking && !repairing
                      ? undefined
                      : { width: `${repairing ? repairPct : progress}%` }
                  }
                />
              </div>
              <span className="launch-pct">
                {repairing
                  ? `${Math.round(repairPct)}%`
                  : checking
                    ? "检查中"
                    : `${Math.round(progress)}%`}
              </span>
            </div>
          ) : blocked ? (
            <div className="launch-status">
              <span className="status danger" title={blocked.detail}>
                启动前检查未通过：{blocked.label}
              </span>
            </div>
          ) : (
            <>
              <span>{settings?.memoryMb ?? 4096} MB 内存</span>
              <span>{javaLabel}</span>
            </>
          )}
        </div>

        <button
          type="button"
          className="btn primary launch-btn"
          disabled={launching || !current}
          onClick={handleLaunch}
        >
          <Play size={14} fill="currentColor" />
          {launching ? "启动中" : "启动游戏"}
        </button>
      </div>

      <LaunchProgressDialog
        open={launching}
        steps={launchSteps}
        activeStep={launchStep}
        status={launchStatus}
        percent={launchPercent}
        onCancel={cancelLaunch}
      />

      <Modal
        open={failure !== null}
        title={failure?.title ?? "启动失败"}
        onClose={() => setFailure(null)}
        width={640}
      >
        {failure && (
          <>
            <p className="launch-error-message" data-modal-item>
              {failure.message}
            </p>
            <div className="launch-error-log" data-modal-item>
              {failure.log.length ? (
                failure.log.map((line, index) => (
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
                  void navigator.clipboard.writeText(failure.log.join("\n"));
                  onToast("启动日志已复制");
                }}
              >
                复制日志
              </button>
              <button type="button" className="btn primary" onClick={() => setFailure(null)}>
                关闭
              </button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
