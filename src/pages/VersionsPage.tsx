import { useCallback, useEffect, useState } from "react";
import {
  ChevronRight,
  Copy,
  FolderOpen,
  Play,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { BackLink } from "../components/BackLink";
import { GrassBlock } from "../components/GrassBlock";
import { Toggle } from "../components/Toggle";
import {
  downloadApi,
  formatBytes,
  isDesktop,
  toLoader,
  type GameStatus,
  type InstanceOverview,
  type InstanceResources,
  type InstalledVersion,
  type ResourceFile,
} from "../lib/download";
import type { Loader } from "../data";

type Tab = "overview" | "mods" | "resourcepacks" | "shaders" | "worlds" | "logs" | "settings";

const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "概览" },
  { id: "mods", label: "Mod" },
  { id: "resourcepacks", label: "资源包" },
  { id: "shaders", label: "光影" },
  { id: "worlds", label: "世界" },
  { id: "logs", label: "日志" },
  { id: "settings", label: "设置" },
];

const EMPTY: InstanceResources = {
  mods: [],
  resourcepacks: [],
  shaders: [],
  datapacks: [],
  worlds: [],
  logs: [],
  options: {},
};

function readTab(): Tab {
  const value = window.location.hash.replace(/^#\/?/, "").split("/")[1];
  return TABS.some((tab) => tab.id === value) ? (value as Tab) : "overview";
}

function dateOf(seconds: number) {
  if (!seconds) return "未知";
  return new Date(seconds * 1000).toLocaleString("zh-CN", { hour12: false });
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

interface VersionsPageProps {
  onToast: (message: string) => void;
  onLaunched: (versionId: string, loader: Loader, status: GameStatus) => void;
  onBack: () => void;
}

export function VersionsPage({ onToast, onLaunched, onBack }: VersionsPageProps) {
  const [tab, setTab] = useState<Tab>(readTab);
  const [installed, setInstalled] = useState<InstalledVersion[]>([]);
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const [resourceQuery, setResourceQuery] = useState("");
  const [overview, setOverview] = useState<InstanceOverview | null>(null);
  const [resources, setResources] = useState<InstanceResources>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [logName, setLogName] = useState("latest.log");
  const [gameDir, setGameDir] = useState("");

  const current = installed.find((entry) => entry.id === selected) ?? installed[0];
  const currentId = current?.id ?? "";
  const loader = current ? toLoader(current.loader) : "Vanilla";
  const filtered = installed.filter((entry) => {
    const keyword = query.trim().toLowerCase();
    return !keyword || entry.id.toLowerCase().includes(keyword) || entry.loader.toLowerCase().includes(keyword);
  });

  const refresh = useCallback(async () => {
    if (!isDesktop()) return;
    setLoading(true);
    try {
      const list = await downloadApi.listInstalled();
      setInstalled(list);
      setSelected((value) => (list.some((entry) => entry.id === value) ? value : list[0]?.id ?? ""));
    } catch (error) {
      onToast(errorText(error));
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;
    downloadApi
      .getSettings()
      .then((loaded) => {
        if (alive) setGameDir(loaded.gameDir);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const refreshResources = useCallback(async () => {
    if (!currentId || !isDesktop()) {
      setResources(EMPTY);
      setOverview(null);
      return;
    }
    try {
      const [nextOverview, nextResources] = await Promise.all([
        downloadApi.instanceOverview(currentId),
        downloadApi.instanceResources(currentId),
      ]);
      setOverview(nextOverview);
      setResources(nextResources);
    } catch (error) {
      onToast(errorText(error));
    }
  }, [currentId, onToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refreshResources(), 0);
    return () => window.clearTimeout(timer);
  }, [refreshResources]);

  useEffect(() => {
    const sync = () => setTab(readTab());
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const goTab = (next: Tab) => {
    setTab(next);
    window.location.hash = next === "overview" ? "versions" : `versions/${next}`;
  };

  const toggle = async (file: ResourceFile, enabled: boolean) => {
    try {
      await downloadApi.setResourceEnabled(file.path, enabled);
      await refreshResources();
      onToast(`${enabled ? "已启用" : "已禁用"} ${file.name}`);
    } catch (error) {
      onToast(errorText(error));
    }
  };

  const removeFile = async (file: ResourceFile) => {
    if (!window.confirm(`删除 ${file.name}？此操作不可撤销。`)) return;
    try {
      await downloadApi.deleteResource(file.path);
      await refreshResources();
      onToast("文件已删除");
    } catch (error) {
      onToast(errorText(error));
    }
  };

  const open = (path: string) => {
    downloadApi.openPath(path).catch((error) => onToast(errorText(error)));
  };

  const launch = async () => {
    if (!currentId || launching) return;
    setLaunching(true);
    try {
      const status = await downloadApi.startGame(currentId);
      onLaunched(currentId, loader, status);
    } catch (error) {
      onToast(errorText(error));
    } finally {
      setLaunching(false);
    }
  };

  const removeInstance = async () => {
    if (!currentId || !window.confirm(`删除实例 ${currentId}？只会删除 versions 下的该版本目录。`)) return;
    try {
      await downloadApi.deleteInstance(currentId);
      setSelected("");
      await refresh();
      goTab("overview");
      onToast("实例已删除");
    } catch (error) {
      onToast(errorText(error));
    }
  };

  const copyLogs = async () => {
    await navigator.clipboard.writeText(resources.logs.join("\n"));
    onToast("已复制当前日志");
  };

  const changeLog = async (name: string) => {
    setLogName(name);
    try {
      const lines = await downloadApi.readInstanceLog(name);
      setResources((previous) => ({ ...previous, logs: lines }));
    } catch (error) {
      onToast(errorText(error));
    }
  };

  const visibleFiles = (files: ResourceFile[]) => {
    const keyword = resourceQuery.trim().toLowerCase();
    return files.filter((file) => !keyword || file.name.toLowerCase().includes(keyword));
  };

  const fileRows = (files: ResourceFile[], label: string) => {
    const visible = visibleFiles(files);
    return (
      <>
        <div className="mods-bar">
          <div className="search">
            <Search size={15} />
            <input
              className="input"
              placeholder={`搜索${label}`}
              value={resourceQuery}
              onChange={(event) => setResourceQuery(event.target.value)}
            />
          </div>
          <span className="mods-count">{files.filter((file) => file.enabled).length} / {files.length} 启用</span>
        </div>
        <div className="row-list">
          {visible.map((file) => (
            <div className="row pack-row" key={file.id}>
              <span className="mod-mark">{file.name.slice(0, 1).toUpperCase()}</span>
              <div className="row-main">
                <div className="row-title">
                  {file.name}
                  {file.version && <span className="badge">{file.version}</span>}
                </div>
                <div className="row-sub">{file.description || dateOf(file.modified)}</div>
              </div>
              <span className="row-meta">{formatBytes(file.size)}</span>
              <Toggle checked={file.enabled} onChange={(value) => toggle(file, value)} label={`启用 ${file.name}`} />
              <button type="button" className="icon-btn" title="删除" onClick={() => removeFile(file)}>
                <Trash2 size={15} />
              </button>
            </div>
          ))}
          {visible.length === 0 && <div className="empty">{files.length ? `没有匹配的${label}` : `游戏目录中还没有${label}`}</div>}
        </div>
      </>
    );
  };

  const title = TABS.find((entry) => entry.id === tab)?.label ?? "概览";
  const isSubPage = tab !== "overview";
  const selectedVersion = currentId || "未选择";

  return (
    <div className="page">
      <header className="page-head">
        <div>
          {isSubPage ? <BackLink onBack={() => goTab("overview")} label="返回实例" /> : <BackLink onBack={onBack} />}
          <h1 className="page-title">
            {isSubPage ? title : "实例管理"}
            {isSubPage && <span className="badge accent">{selectedVersion} · {current?.loader || "原版"}</span>}
          </h1>
        </div>
        <div className="head-actions">
          <button type="button" className="btn outline" onClick={() => { void refresh(); void refreshResources(); }} disabled={loading}>
            <RefreshCw size={15} />
            刷新
          </button>
          {tab === "logs" && (
            <button type="button" className="btn outline" onClick={copyLogs}>
              <Copy size={15} />
              复制日志
            </button>
          )}
        </div>
      </header>

      {tab === "overview" && (
        <div className="split">
          <div>
            <div className="filter-bar">
              <span className="section-caption">本地已安装版本</span>
              <div className="search">
                <Search size={15} />
                <input className="input" placeholder="搜索版本或加载器" value={query} onChange={(event) => setQuery(event.target.value)} />
              </div>
            </div>
            <div className="row-list">
              {filtered.map((entry) => (
                <div
                  key={entry.id}
                  role="button"
                  tabIndex={0}
                  className={`row row-version${entry.id === currentId ? " on" : ""}`}
                  onClick={() => setSelected(entry.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") setSelected(entry.id);
                  }}
                >
                  <GrassBlock size={26} />
                  <div className="row-main">
                    <div className="row-title">
                      {entry.id}
                      <span className={`badge${entry.loader !== "vanilla" ? " accent" : ""}`}>{entry.loader}</span>
                      {!entry.hasJar && <span className="badge warn">缺少客户端</span>}
                    </div>
                    <div className="row-sub">{entry.hasJar ? "本地实例，可启动" : "版本资料存在，客户端文件需要补齐"}</div>
                  </div>
                  <span className="row-date">{dateOf(entry.modified)}</span>
                  <div className="row-actions always">
                    <button type="button" className="icon-btn" title="打开实例目录" onClick={(event) => { event.stopPropagation(); open(overview?.path ?? ""); }}>
                      <FolderOpen size={15} />
                    </button>
                  </div>
                </div>
              ))}
              {!loading && filtered.length === 0 && <div className="empty">{installed.length ? "没有匹配的实例" : "还没有本地版本，请先到下载中心安装"}</div>}
              {loading && <div className="empty">正在扫描本地版本</div>}
            </div>
          </div>

          <aside className="card detail">
            <div className="detail-head">
              <GrassBlock size={44} />
              <div>
                <div className="detail-name">{selectedVersion}</div>
                <div className="detail-sub">{current?.loader ?? "原版"} · 本地实例</div>
              </div>
            </div>
            <div className="detail-rows">
              <div className="detail-row"><span>游戏目录</span><span>{gameDir || "—"}</span></div>
              <div className="detail-row"><span>实例目录</span><span>{overview?.path ?? "—"}</span></div>
              <div className="detail-row"><span>实例大小</span><span>{overview ? formatBytes(overview.size) : "—"}</span></div>
              <div className="detail-row"><span>最近修改</span><span>{overview ? dateOf(overview.modified) : "—"}</span></div>
              <div className="detail-row"><span>客户端文件</span><span>{overview?.hasJar ? "已存在" : "缺失"}</span></div>
              <div className="detail-row"><span>本地 Mod</span><span>{resources.mods.length} 个</span></div>
            </div>
            <div className="detail-nav">
              {TABS.map((item) => (
                <button key={item.id} type="button" className={`detail-nav-item${item.id === "overview" ? " on" : ""}`} onClick={() => goTab(item.id)}>
                  <span>{item.label}</span>
                  {item.id === "mods" ? <em>{resources.mods.filter((file) => file.enabled).length}/{resources.mods.length}</em> : <ChevronRight size={13} />}
                </button>
              ))}
            </div>
            <div className="detail-actions">
              <button type="button" className="btn primary" style={{ height: 38 }} disabled={!currentId || launching} onClick={launch}>
                <Play size={14} />
                {launching ? "正在启动" : `启动 ${selectedVersion}`}
              </button>
              <button type="button" className="btn" disabled={!overview} onClick={() => overview && open(overview.path)}>
                <FolderOpen size={14} />
                打开实例目录
              </button>
              <button type="button" className="btn danger" disabled={!currentId} onClick={removeInstance}>
                <Trash2 size={14} />
                删除实例
              </button>
            </div>
          </aside>
        </div>
      )}

      {isSubPage && (
        <div className="instance-view">
          {tab === "mods" && fileRows(resources.mods, "Mod")}
          {tab === "resourcepacks" && fileRows(resources.resourcepacks, "资源包")}
          {tab === "shaders" && fileRows(resources.shaders, "光影")}
          {tab === "worlds" && (
            <div className="row-list">
              {resources.worlds.map((world) => (
                <div className="row world-row" key={world.id}>
                  <span className="mod-mark">{world.name.slice(0, 1).toUpperCase()}</span>
                  <div className="row-main">
                    <div className="row-title">{world.name}<span className="badge">{world.mode}</span></div>
                    <div className="row-sub">最近修改 {dateOf(world.modified)}</div>
                  </div>
                  <span className="row-meta">{formatBytes(world.size)}</span>
                  <button type="button" className="btn outline" onClick={() => open(world.path)}><FolderOpen size={14} />打开</button>
                </div>
              ))}
              {resources.worlds.length === 0 && <div className="empty">游戏目录中还没有本地世界</div>}
            </div>
          )}
          {tab === "logs" && (
            <>
              <div className="mods-bar">
                <span className="mods-count">游戏日志 · 最多显示 1000 行</span>
                <div className="head-actions">
                  {["latest.log", "turf-launcher.log"].map((name) => (
                    <button key={name} type="button" className={`btn ${logName === name ? "primary" : "outline"}`} onClick={() => changeLog(name)}>{name}</button>
                  ))}
                </div>
              </div>
              <div className="log-view" role="log">
                {resources.logs.map((line, index) => (
                  <span key={index} className={`log-line${line.includes("ERROR") ? " log-error" : line.includes("WARN") ? " log-warn" : ""}`}>{line}</span>
                ))}
                {resources.logs.length === 0 && <div className="empty">还没有可读取的日志</div>}
              </div>
            </>
          )}
          {tab === "settings" && (
            <section className="card setting-card">
              <h3>实例目录</h3>
              <div className="detail-row"><span>版本</span><span>{selectedVersion}</span></div>
              <div className="detail-row"><span>路径</span><span>{overview?.path ?? "—"}</span></div>
              <p className="setting-note">全局内存、Java 和离线用户名在「设置」中统一配置；资源启用状态直接写入文件扩展名。</p>
              <div className="detail-actions">
                <button type="button" className="btn outline" disabled={!overview} onClick={() => overview && open(overview.path)}><FolderOpen size={14} />打开目录</button>
                <button type="button" className="btn danger" disabled={!currentId} onClick={removeInstance}><Trash2 size={14} />删除实例</button>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
