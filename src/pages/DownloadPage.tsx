import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import {
  ArrowLeft,
  Box,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  ExternalLink,
  Info,
  Package,
  Palette,
  Puzzle,
  RefreshCw,
  Search,
  Sun,
} from "lucide-react";
import { BackLink } from "../components/BackLink";
import { DownloadQueue } from "../components/DownloadQueue";
import { ErrorState } from "../components/ErrorState";
import { GrassBlock } from "../components/GrassBlock";
import { LoadingState } from "../components/LoadingState";
import { Select } from "../components/Select";
import type { DownloadKind } from "../data";
import {
  downloadApi,
  formatBytes,
  isDesktop,
  latestFile,
  searchProjects,
  watchProgress,
  type InstalledVersion,
  type LauncherSettings,
  type LoaderVersion,
  type ManifestView,
  type ProjectHit,
  type TaskProgress,
  type VersionEntry,
} from "../lib/download";

const NAV: { title?: string; items: { value: DownloadKind; label: string; Icon: typeof Box }[] }[] = [
  { items: [{ value: "game", label: "原版游戏", Icon: Box }] },
  {
    title: "社区资源",
    items: [
      { value: "mod", label: "Mod", Icon: Puzzle },
      { value: "modpack", label: "整合包", Icon: Package },
      { value: "datapack", label: "数据包", Icon: Database },
      { value: "resourcepack", label: "资源包", Icon: Palette },
      { value: "shader", label: "光影包", Icon: Sun },
    ],
  },
];

const KIND_EMPTY: Record<DownloadKind, string> = {
  game: "没有匹配的游戏版本",
  mod: "没有匹配的 Mod",
  resourcepack: "没有匹配的资源包",
  shader: "没有匹配的光影",
  modpack: "没有匹配的整合包",
  datapack: "没有匹配的数据包",
};

const KIND_DIR: Record<DownloadKind, string> = {
  game: "",
  mod: "mods",
  resourcepack: "resourcepacks",
  shader: "shaderpacks",
  modpack: "modpacks",
  datapack: "datapacks",
};

type VersionGroup = "release" | "snapshot" | "ancient" | "april";

const GROUPS: { id: VersionGroup; label: string }[] = [
  { id: "release", label: "正式版" },
  { id: "snapshot", label: "预览版" },
  { id: "ancient", label: "远古版" },
  { id: "april", label: "愚人节版" },
];

const GROUP_PAGE = 40;

const LOADERS: { id: string; label: string; note: string; available: boolean }[] = [
  { id: "fabric", label: "Fabric", note: "选择加载器版本后安装", available: true },
  { id: "quilt", label: "Quilt", note: "选择加载器版本后安装", available: true },
  { id: "forge", label: "Forge", note: "需要官方安装器", available: false },
  { id: "neoforge", label: "NeoForge", note: "需要官方安装器", available: false },
];

const MIRRORS = [
  { value: "bmclapi", label: "BMCLAPI", sub: "国内镜像，推荐" },
  { value: "official", label: "官方源", sub: "Mojang 直连" },
  { value: "custom", label: "自定义源", sub: "兼容 BMCLAPI 路径" },
];

function groupOf(version: VersionEntry): VersionGroup {
  if (version.releaseTime.slice(5, 10) === "04-01") return "april";
  if (version.kind === "快照") return "snapshot";
  if (version.kind.startsWith("旧版")) return "ancient";
  return Number(version.releaseTime.slice(0, 4)) < 2011 ? "ancient" : "release";
}

function dateOf(releaseTime: string) {
  return releaseTime.slice(0, 10);
}

function errorText(error: unknown) {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "操作失败";
}

function joinPath(base: string, name: string) {
  return `${base.replace(/[\\/]+$/, "")}/${name}`;
}

interface DownloadPageProps {
  onToast: (message: string) => void;
  onBack: () => void;
}

export function DownloadPage({ onToast, onBack }: DownloadPageProps) {
  const [kind, setKind] = useState<DownloadKind>("game");
  const [openGroup, setOpenGroup] = useState<VersionGroup | null>("release");
  const [groupLimit, setGroupLimit] = useState<Record<string, number>>({});
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState<VersionEntry | null>(null);
  const [draftId, setDraftId] = useState("");
  const [instanceName, setInstanceName] = useState("");
  const [loaderPick, setLoaderPick] = useState<{ id: string; label: string } | null>(null);
  const [loaderVersions, setLoaderVersions] = useState<LoaderVersion[]>([]);
  const [loaderVersion, setLoaderVersion] = useState("");
  const [loaderBusy, setLoaderBusy] = useState(false);

  const [settings, setSettings] = useState<LauncherSettings | null>(null);
  const [manifest, setManifest] = useState<ManifestView | null>(null);
  const [installed, setInstalled] = useState<InstalledVersion[]>([]);
  const [tasks, setTasks] = useState<TaskProgress[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");

  const [projects, setProjects] = useState<ProjectHit[]>([]);
  const [projectLoading, setProjectLoading] = useState(false);
  const [projectError, setProjectError] = useState("");

  const rootRef = useRef<HTMLDivElement>(null);
  const desktop = isDesktop();

  const keyword = query.trim().toLowerCase();
  const installedIds = new Set(installed.map((entry) => entry.id));

  const refreshInstalled = useCallback(() => {
    if (!isDesktop()) return;
    downloadApi
      .listInstalled()
      .then(setInstalled)
      .catch(() => undefined);
  }, []);

  const loadManifest = useCallback(async (force = false) => {
    if (!isDesktop()) return;
    setLoading(true);
    setLoadError("");
    try {
      const data = await downloadApi.listVersions(force);
      setManifest(data);
    } catch (error) {
      setLoadError(errorText(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;

    Promise.all([downloadApi.getSettings(), downloadApi.listInstalled(), downloadApi.listTasks()])
      .then(([loadedSettings, loadedInstalled, loadedTasks]) => {
        if (!alive) return;
        setSettings(loadedSettings);
        setInstalled(loadedInstalled);
        setTasks(loadedTasks);
      })
      .catch((error) => {
        if (alive) setLoadError(errorText(error));
      });

    void Promise.resolve().then(() => loadManifest(false));

    return () => {
      alive = false;
    };
  }, [loadManifest]);

  useEffect(() => {
    if (!isDesktop()) return;
    let dispose: (() => void) | undefined;
    let alive = true;

    watchProgress((payload) => {
      if (payload.phase === "cancelled") {
        setTasks((prev) => prev.filter((task) => task.taskId !== payload.taskId));
        return;
      }
      if (payload.phase === "done") refreshInstalled();
      setTasks((prev) => {
        const index = prev.findIndex((task) => task.taskId === payload.taskId);
        if (index === -1) return [...prev, payload];
        const next = [...prev];
        next[index] = payload;
        return next;
      });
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
  }, [refreshInstalled]);

  useEffect(() => {
    if (kind === "game") return;
    let alive = true;

    const timer = window.setTimeout(() => {
      setProjectLoading(true);
      setProjectError("");

      searchProjects(kind, query)
        .then((list) => {
          if (alive) setProjects(list);
        })
        .catch((error) => {
          if (alive) {
            setProjectError(errorText(error));
            setProjects([]);
          }
        })
        .finally(() => {
          if (alive) setProjectLoading(false);
        });
    }, 320);

    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [kind, query]);

  const loaded = kind !== "game" || manifest !== null;

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !loaded) return;

    const ctx = gsap.context(() => {
      gsap.from(".dl-toolbar > *", {
        y: 8,
        opacity: 0,
        duration: 0.3,
        stagger: 0.04,
        ease: "power3.out",
      });
      gsap.from(".dl-latest", {
        y: 10,
        opacity: 0,
        duration: 0.32,
        ease: "power3.out",
      });
      gsap.from(".dl-group", {
        y: 10,
        opacity: 0,
        duration: 0.3,
        stagger: 0.05,
        ease: "power3.out",
      });
    }, root);

    return () => ctx.revert();
  }, [loaded]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const nav = root.querySelector(".dl-nav");
    if (!nav) return;

    const enter = gsap.from(nav, {
      x: -8,
      opacity: 0,
      duration: 0.3,
      ease: "power2.out",
    });

    return () => {
      enter.kill();
    };
  }, []);

  const versions: VersionEntry[] = manifest?.versions ?? [];
  const searched = versions.filter(
    (version) => !keyword || version.id.toLowerCase().includes(keyword)
  );
  const grouped = GROUPS.map((group) => ({
    ...group,
    list: searched.filter((version) => groupOf(version) === group.id),
  }));

  const installedCount = versions.filter((version) => installedIds.has(version.id)).length;
  const taskOf = (id: string) => tasks.find((task) => task.taskId === id);

  const latestRows = manifest
    ? [
        { version: versions.find((version) => version.id === manifest.latestRelease), label: "最新正式版" },
        { version: versions.find((version) => version.id === manifest.latestSnapshot), label: "最新预览版" },
      ].filter((row): row is { version: VersionEntry; label: string } => Boolean(row.version))
    : [];

  const startInstall = async (versionId: string, name: string) => {
    try {
      await downloadApi.start(versionId, name || undefined);
      onToast(`已创建实例：${name || versionId}`);
    } catch (error) {
      onToast(errorText(error));
    }
  };

  const nextInstanceName = (base: string) => {
    if (!installedIds.has(base)) return base;
    for (let index = 2; index < 1000; index += 1) {
      const candidate = `${base}-${index}`;
      if (!installedIds.has(candidate)) return candidate;
    }
    return `${base}-copy`;
  };

  const openDetail = (version: VersionEntry) => {
    setDetail(version);
    setDraftId(version.id);
    setInstanceName(nextInstanceName(version.id));
    setLoaderPick(null);
    setLoaderVersions([]);
    setLoaderVersion("");
  };

  const openLoader = async (id: string) => {
    if (loaderPick?.id === id) {
      setLoaderPick(null);
      return;
    }
    const label = LOADERS.find((loader) => loader.id === id)?.label ?? id;
    setLoaderPick({ id, label });
    setLoaderVersions([]);
    setLoaderVersion("");
    try {
      const list = await downloadApi.listLoaderVersions(id);
      setLoaderVersions(list);
      setLoaderVersion(list.find((entry) => entry.stable)?.version ?? list[0]?.version ?? "");
    } catch (error) {
      onToast(errorText(error));
    }
  };

  const installLoader = async () => {
    if (!loaderPick || !loaderVersion) return;
    const gameVersion = draftId.trim();
    if (!gameVersion) {
      onToast("请先填写原版版本号");
      return;
    }
    setLoaderBusy(true);
    try {
      const name = instanceName.trim();
      const versionId = await downloadApi.installLoader(
        loaderPick.id,
        gameVersion,
        loaderVersion,
        name || undefined
      );
      onToast(`已创建实例：${versionId}`);
      setLoaderPick(null);
      setDetail(null);
      refreshInstalled();
    } catch (error) {
      onToast(errorText(error));
    } finally {
      setLoaderBusy(false);
    }
  };

  const startFromDetail = async () => {
    if (!desktop) {
      onToast("下载需在桌面窗口中运行");
      return;
    }
    const versionId = draftId.trim();
    if (!versionId) {
      onToast("请输入版本号");
      return;
    }
    const name = instanceName.trim();
    if (!name) {
      onToast("请填写实例名");
      return;
    }
    await startInstall(versionId, name);
    setDetail(null);
  };

  const handlePause = (taskId: string) => {
    downloadApi.pause(taskId).catch((error) => onToast(errorText(error)));
  };

  const handleResume = (taskId: string) => {
    downloadApi.resume(taskId).catch((error) => onToast(errorText(error)));
  };

  const handleCancel = (taskId: string) => {
    downloadApi.cancel(taskId).catch((error) => onToast(errorText(error)));
  };

  const handleClear = () => {
    downloadApi
      .clearFinished()
      .then(() => setTasks((prev) => prev.filter((task) => !["done", "error", "cancelled"].includes(task.phase))))
      .catch((error) => onToast(errorText(error)));
  };

  const changeMirror = async (value: string) => {
    if (!settings) return;
    try {
      const saved = await downloadApi.saveSettings({
        ...settings,
        mirror: value as LauncherSettings["mirror"],
      });
      setSettings(saved);
      await loadManifest(true);
      onToast("下载源已切换");
    } catch (error) {
      onToast(errorText(error));
    }
  };

  const openQueueWindow = () => {
    downloadApi.openQueueWindow().catch((error) => onToast(errorText(error)));
  };

  const downloadProject = async (project: ProjectHit) => {
    if (!desktop || !settings) {
      onToast("资源下载需在桌面窗口中运行");
      return;
    }
    try {
      const file = await latestFile(project.id);
      await downloadApi.startFile({
        taskId: `res:${project.id}`,
        label: `${project.title} ${file.versionNumber}`,
        url: file.url,
        destDir: joinPath(settings.gameDir, KIND_DIR[kind]),
        fileName: file.fileName,
        sha1: file.sha1,
        size: file.size,
      });
      onToast(`已加入下载队列：${project.title}`);
    } catch (error) {
      onToast(errorText(error));
    }
  };

  const taskState = (versionId: string) => {
    const task = taskOf(versionId);
    const isInstalled = installedIds.has(versionId) || task?.phase === "done";
    const busy =
      task?.phase === "prepare" || task?.phase === "download" || task?.phase === "natives";
    const percent =
      task && task.totalBytes > 0 ? Math.round((task.doneBytes / task.totalBytes) * 100) : 0;
    return { task, isInstalled, busy, percent };
  };

  const installState = (versionId: string) => {
    const { task, busy, percent } = taskState(versionId);
    if (busy) return <span className="dl-version-state busy">{percent}%</span>;
    if (task?.phase === "paused") return <span className="dl-version-state">已暂停</span>;
    if (task?.phase === "error") return <span className="dl-version-state error">失败</span>;
    if (installedIds.has(versionId)) return <span className="dl-version-state done">已安装</span>;
    return null;
  };

  return (
    <div className="page dl-page" ref={rootRef}>
      <header className="page-head">
        <div>
          <BackLink onBack={onBack} />
          <h1 className="page-title">下载中心</h1>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className="btn outline"
            onClick={openQueueWindow}
            disabled={!desktop}
          >
            <ExternalLink size={15} />
            下载窗口
          </button>
          <button
            type="button"
            className="btn outline"
            onClick={() => loadManifest(true)}
            disabled={!desktop || loading}
          >
            <RefreshCw size={15} />
            刷新
          </button>
        </div>
      </header>

      <div className="dl-layout">
        <nav className="dl-nav" aria-label="下载分类">
          {NAV.map((section, index) => (
            <div className="dl-nav-group" key={section.title ?? `section-${index}`}>
              {section.title && <div className="dl-nav-title">{section.title}</div>}
              {section.items.map(({ value, label, Icon }) => (
                <button
                  key={value}
                  type="button"
                  className={`dl-nav-item${kind === value ? " on" : ""}`}
                  aria-current={kind === value ? "page" : undefined}
                  onClick={() => {
                    setKind(value);
                    setQuery("");
                    setDetail(null);
                  }}
                >
                  <Icon size={16} strokeWidth={1.7} />
                  {label}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="dl-body">
          <div className="dl-toolbar">
            <div className="dl-tool">
              <span className="dl-tool-label">下载源</span>
              <Select
                value={settings?.mirror ?? "bmclapi"}
                options={MIRRORS}
                onChange={changeMirror}
                ariaLabel="下载源"
                triggerClassName="dl-select"
              />
            </div>
          </div>

          <DownloadQueue
            tasks={tasks}
            onPause={handlePause}
            onResume={handleResume}
            onCancel={handleCancel}
            onClear={handleClear}
          />

          {!(kind === "game" && detail) && (
            <div className="search dl-search">
              <Search size={15} />
              <input
                className="input"
                placeholder={kind === "game" ? "搜索版本号" : "搜索资源（Modrinth）"}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
          )}

          {kind === "game" ? (
            detail ? (
              <div className="dl-detail">
                <div className="dl-detail-top">
                  <button
                    type="button"
                    className="dl-detail-back"
                    aria-label="返回版本列表"
                    onClick={() => setDetail(null)}
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <GrassBlock size={30} />
                  <div className="dl-detail-fields">
                    <label className="dl-field">
                      <span>实例名</span>
                      <input
                        className="input dl-detail-id"
                        value={instanceName}
                        onChange={(event) => setInstanceName(event.target.value)}
                        placeholder="用于区分同版本的多个实例"
                        aria-label="实例名"
                      />
                    </label>
                    <label className="dl-field">
                      <span>游戏版本</span>
                      <input
                        className="input dl-detail-id"
                        value={draftId}
                        onChange={(event) => setDraftId(event.target.value)}
                        aria-label="游戏版本"
                      />
                    </label>
                  </div>
                </div>

                {LOADERS.map((loader) => (
                  <button
                    type="button"
                    className="dl-loader"
                    key={loader.id}
                    disabled={!loader.available || loaderBusy}
                    onClick={() => openLoader(loader.id)}
                  >
                    <span className="dl-loader-name">{loader.label}</span>
                    <span className="dl-loader-note">{loader.note}</span>
                    {loader.available && <ChevronRight size={16} />}
                  </button>
                ))}

                {loaderPick && (
                  <section className="dl-loader-pick">
                    <div className="dl-loader-pick-head">
                      <span>{loaderPick.label} 版本</span>
                      <button type="button" className="btn plain" onClick={() => setLoaderPick(null)}>
                        收起
                      </button>
                    </div>
                    <div className="dl-loader-list">
                      {loaderVersions.map((entry) => (
                        <button
                          key={entry.version}
                          type="button"
                          className={`dl-loader-item${entry.version === loaderVersion ? " on" : ""}`}
                          onClick={() => setLoaderVersion(entry.version)}
                        >
                          {entry.version}
                          {entry.stable && <span className="badge">稳定</span>}
                        </button>
                      ))}
                      {loaderVersions.length === 0 && (
                        <LoadingState label="正在读取加载器版本" />
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn primary"
                      disabled={!loaderVersion || loaderBusy}
                      onClick={installLoader}
                    >
                      <Download size={14} />
                      {loaderBusy ? "正在安装" : `安装 ${loaderPick.label} ${loaderVersion}`}
                    </button>
                  </section>
                )}

                <div className="dl-detail-foot">
                  <button type="button" className="btn primary dl-start" onClick={startFromDetail}>
                    <Download size={16} />
                    创建实例并下载
                  </button>
                </div>

                <div className="dl-detail-hint">
                  实例名可自定义，同一游戏版本可重复创建多个实例；加载器会叠加在当前实例上。
                </div>
              </div>
            ) : (
            <>
              {manifest && latestRows.length > 0 && (
                <section className="dl-latest">
                  <div className="dl-latest-head">最新版本</div>
                  {latestRows.map(({ version, label }) => (
                    <div
                      className="dl-latest-row"
                      key={version.id}
                      onClick={() => openDetail(version)}
                    >
                      <GrassBlock size={30} />
                      <div className="dl-latest-main">
                        <div className="dl-latest-title">{version.id}</div>
                        <div className="dl-latest-sub">
                          {label}，发布于 {dateOf(version.releaseTime)}
                        </div>
                      </div>
                      <div className="dl-latest-actions">
                        <span className="dl-row-hint">点击选择</span>
                        <button
                          type="button"
                          className="dl-icon-btn"
                          title="版本信息"
                          onClick={() =>
                            onToast(
                              `${version.id} · ${version.kind} · 发布于 ${dateOf(version.releaseTime)}`
                            )
                          }
                        >
                          <Info size={15} />
                        </button>
                      </div>
                    </div>
                  ))}
                </section>
              )}

              {!desktop && <div className="empty">下载功能需在桌面窗口中运行</div>}
              {desktop && loading && !manifest && (
                <LoadingState label="正在获取版本清单" hint="从下载源读取 Minecraft 版本列表" />
              )}
              {desktop && loadError && !manifest && (
                <ErrorState message={loadError} onRetry={() => loadManifest(true)} />
              )}

              {manifest &&
                grouped.map((group) => {
                  const expanded = openGroup === group.id;
                  const limit = groupLimit[group.id] ?? GROUP_PAGE;

                  return (
                    <section
                      className={`dl-group${expanded ? " open" : ""}`}
                      key={group.id}
                    >
                      <button
                        type="button"
                        className="dl-group-head"
                        aria-expanded={expanded}
                        onClick={() => setOpenGroup(expanded ? null : group.id)}
                      >
                        <span className="dl-group-label">{group.label}</span>
                        <span className="dl-group-count">{group.list.length}</span>
                        <ChevronDown size={16} className="dl-group-chevron" />
                      </button>

                      {expanded && (
                        <div className="dl-group-body">
                          {group.list.slice(0, limit).map((version) => (
                            <div
                              className="dl-version-row"
                              key={version.id}
                              onClick={() => openDetail(version)}
                            >
                              <GrassBlock size={22} />
                              <span className="dl-version-id">{version.id}</span>
                              {version.id === manifest.latestRelease && (
                                <span className="badge accent">最新</span>
                              )}
                              {installState(version.id)}
                              <span className="dl-version-date">{dateOf(version.releaseTime)}</span>
                              <ChevronRight size={16} className="dl-version-chevron" />
                            </div>
                          ))}

                          {group.list.length === 0 && (
                            <div className="empty">{KIND_EMPTY.game}</div>
                          )}

                          {group.list.length > limit && (
                            <div className="dl-more">
                              <button
                                type="button"
                                className="btn outline"
                                onClick={() =>
                                  setGroupLimit((prev) => ({
                                    ...prev,
                                    [group.id]: limit + GROUP_PAGE,
                                  }))
                                }
                              >
                                显示更多（剩余 {group.list.length - limit}）
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })}

              {manifest && (
                <div className="dl-foot">
                  {versions.length} 个版本 · 已安装 {installedCount} · {manifest.source}
                  {manifest.cached ? "（缓存）" : ""}
                </div>
              )}
            </>
            )
          ) : (
            <div className="row-list">
              {projects.map((project) => {
                const task = taskOf(`res:${project.id}`);
                const busy =
                  task?.phase === "prepare" ||
                  task?.phase === "download" ||
                  task?.phase === "natives";
                const percent =
                  task && task.totalBytes > 0
                    ? Math.round((task.doneBytes / task.totalBytes) * 100)
                    : 0;

                return (
                  <div className="row download-row" key={project.id}>
                    <span className={`dl-mark ${kind}`}>
                      {project.iconUrl ? (
                        <img src={project.iconUrl} alt="" loading="lazy" />
                      ) : (
                        project.title.slice(0, 1).toUpperCase()
                      )}
                    </span>

                    <div className="row-main">
                      <div className="row-title">
                        {project.title}
                        <span className="badge">{project.author}</span>
                        {project.categories.slice(0, 2).map((category) => (
                          <span className="badge" key={category}>
                            {category}
                          </span>
                        ))}
                      </div>
                      <div className="row-sub">{project.description}</div>
                    </div>

                    <span className="row-meta">{formatBytes(project.downloads)} 下载</span>

                    <button
                      type="button"
                      className="btn outline dl-btn"
                      disabled={!desktop || busy || task?.phase === "done"}
                      onClick={() => downloadProject(project)}
                    >
                      {task?.phase === "done" ? (
                        "已下载"
                      ) : busy ? (
                        `${percent}%`
                      ) : (
                        <>
                          <Download size={14} />
                          下载
                        </>
                      )}
                    </button>
                  </div>
                );
              })}

              {projectLoading && projects.length === 0 && (
                <LoadingState label="正在搜索资源" hint="按关键词检索 Modrinth" />
              )}
              {projectError && <ErrorState message={projectError} />}
              {!projectLoading && !projectError && projects.length === 0 && (
                <div className="empty">{KIND_EMPTY[kind]}</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
