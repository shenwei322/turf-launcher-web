import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import {
  ChevronRight,
  Download,
  FolderOpen,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { BackLink } from "../components/BackLink";
import { GrassBlock } from "../components/GrassBlock";
import { Segmented } from "../components/Segmented";
import { Toggle } from "../components/Toggle";
import {
  LAUNCH_STEPS,
  loaderLabel,
  logLines,
  resourcesFor,
  versions,
  type InstanceResources,
  type Loader,
} from "../data";
import { downloadApi, isDesktop, type GameStatus } from "../lib/download";

type Filter = "全部" | "原版" | "Fabric" | "Forge";
type Tab = "overview" | "mods" | "resourcepacks" | "shaders" | "worlds" | "logs" | "settings";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "全部", label: "全部" },
  { value: "原版", label: "原版" },
  { value: "Fabric", label: "Fabric" },
  { value: "Forge", label: "Forge" },
];

const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "概览" },
  { id: "mods", label: "Mod" },
  { id: "resourcepacks", label: "资源包" },
  { id: "shaders", label: "光影" },
  { id: "worlds", label: "世界" },
  { id: "logs", label: "日志" },
  { id: "settings", label: "设置" },
];

interface VersionsPageProps {
  onToast: (message: string) => void;
  onLaunched: (versionId: string, loader: Loader, status: GameStatus) => void;
  onBack: () => void;
}

function readTab(): Tab {
  const value = window.location.hash.replace(/^#\/?/, "").split("/")[1];
  return TABS.some((tab) => tab.id === value) ? (value as Tab) : "overview";
}

function rangeStyle(value: number, min: number, max: number) {
  const percent = ((value - min) / (max - min)) * 100;
  return {
    background: `linear-gradient(to right, var(--accent) 0%, var(--accent) ${percent}%, #e4e8ed ${percent}%, #e4e8ed 100%)`,
  };
}

function cloneResources(): Record<string, InstanceResources> {
  const map: Record<string, InstanceResources> = {};

  for (const version of versions) {
    const key = `${version.id}:${version.loader}`;
    const base = resourcesFor(version.id, version.loader);
    map[key] = {
      mods: base.mods.map((item) => ({ ...item })),
      packs: base.packs.map((item) => ({ ...item })),
      shaders: base.shaders.map((item) => ({ ...item })),
      worlds: base.worlds.map((item) => ({ ...item })),
      memory: base.memory,
      jvmArgs: base.jvmArgs,
      preLaunch: base.preLaunch,
    };
  }

  return map;
}

export function VersionsPage({ onToast, onLaunched, onBack }: VersionsPageProps) {
  const [tab, setTab] = useState<Tab>(readTab);
  const [selected, setSelected] = useState(0);
  const [filter, setFilter] = useState<Filter>("全部");
  const [query, setQuery] = useState("");
  const [modQuery, setModQuery] = useState("");
  const [packQuery, setPackQuery] = useState("");
  const [resourcesByKey, setResourcesByKey] = useState<Record<string, InstanceResources>>(cloneResources);
  const [launching, setLaunching] = useState(false);
  const [launchProgress, setLaunchProgress] = useState(0);
  const [launchStatus, setLaunchStatus] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const launchTween = useRef<gsap.core.Tween | null>(null);

  const keyword = query.trim().toLowerCase();
  const list = versions.filter((version) => {
    const byLoader = filter === "全部" || loaderLabel[version.loader] === filter;
    const byQuery =
      !keyword ||
      version.id.toLowerCase().includes(keyword) ||
      version.note.toLowerCase().includes(keyword);
    return byLoader && byQuery;
  });

  const current = versions[selected];
  const instanceKey = `${current.id}:${current.loader}`;
  const resources = resourcesByKey[instanceKey];
  const supportsMods = current.loader !== "Vanilla";
  const enabledMods = resources.mods.filter((mod) => mod.enabled).length;
  const enabledPacks = resources.packs.filter((pack) => pack.enabled).length;
  const enabledShaders = resources.shaders.filter((shader) => shader.enabled).length;

  const modKeyword = modQuery.trim().toLowerCase();
  const visibleMods = resources.mods.filter(
    (mod) => !modKeyword || mod.name.toLowerCase().includes(modKeyword)
  );

  const packKeyword = packQuery.trim().toLowerCase();
  const visiblePacks = resources.packs.filter(
    (pack) => !packKeyword || pack.name.toLowerCase().includes(packKeyword)
  );

  const seed = current.id
    .split("")
    .reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) % 997, 7);
  const size = (1.1 + (seed % 23) / 10).toFixed(1);

  useEffect(() => {
    const sync = () => setTab(readTab());
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  useEffect(() => {
    if (readTab() !== tab) {
      window.location.hash = tab === "overview" ? "versions" : `versions/${tab}`;
    }
  }, [tab]);

  useEffect(() => {
    rootRef.current?.closest(".main")?.scrollTo({ top: 0 });
  }, [tab]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      if (tab === "overview") {
        gsap.from(".filter-bar > *", {
          y: 10,
          opacity: 0,
          duration: 0.4,
          stagger: 0.05,
          ease: "power3.out",
        });
        gsap.from(".row", {
          y: 12,
          opacity: 0,
          duration: 0.4,
          stagger: 0.03,
          ease: "power3.out",
          delay: 0.05,
        });
        gsap.from(".detail", {
          x: 16,
          opacity: 0,
          duration: 0.52,
          ease: "power3.out",
          delay: 0.12,
        });
        return;
      }

      gsap.from(".instance-view > *", {
        y: 10,
        opacity: 0,
        duration: 0.34,
        stagger: 0.04,
        ease: "power3.out",
        delay: 0.04,
      });
    }, root);

    return () => ctx.revert();
  }, [tab]);

  useEffect(
    () => () => {
      launchTween.current?.kill();
    },
    []
  );

  const patchResources = (patch: Partial<InstanceResources>) => {
    setResourcesByKey((prev) => ({
      ...prev,
      [instanceKey]: { ...prev[instanceKey], ...patch },
    }));
  };

  const toggleMod = (id: string, value: boolean) => {
    patchResources({
      mods: resources.mods.map((mod) => (mod.id === id ? { ...mod, enabled: value } : mod)),
    });
  };

  const togglePack = (id: string, value: boolean) => {
    patchResources({
      packs: resources.packs.map((pack) => (pack.id === id ? { ...pack, enabled: value } : pack)),
    });
  };

  const toggleShader = (id: string, value: boolean) => {
    patchResources({
      shaders: resources.shaders.map((shader) =>
        shader.id === id ? { ...shader, enabled: value } : shader
      ),
    });
  };

  const handleLaunch = async () => {
    if (launching) return;

    if (!isDesktop()) {
      onToast("启动游戏需在桌面窗口中运行");
      return;
    }

    setLaunching(true);
    setLaunchProgress(0);
    setLaunchStatus(LAUNCH_STEPS[0][1]);

    const state = { value: 0 };
    launchTween.current = gsap.to(state, {
      value: 86,
      duration: 2.4,
      ease: "power1.out",
      onUpdate: () => {
        setLaunchProgress(state.value);
        const step =
          LAUNCH_STEPS.find(([limit]) => state.value <= limit) ?? LAUNCH_STEPS[LAUNCH_STEPS.length - 1];
        setLaunchStatus(step[1]);
      },
    });

    try {
      const status = await downloadApi.startGame(current.id);
      launchTween.current?.kill();
      setLaunchProgress(100);
      setLaunchStatus("游戏已启动");
      setLaunching(false);
      onLaunched(current.id, current.loader, status);
      onToast(`已启动 ${current.id} · ${loaderLabel[current.loader]}`);
    } catch (error) {
      launchTween.current?.kill();
      setLaunching(false);
      setLaunchProgress(0);
      setLaunchStatus("");
      onToast(error instanceof Error ? error.message : String(error));
    }
  };

  const goTab = (next: Tab) => {
    setTab(next);
  };

  const tabLabel = TABS.find((item) => item.id === tab)?.label ?? "概览";
  const isSubPage = tab !== "overview";

  const headActions = () => {
    if (tab === "overview") {
      return (
        <>
          <button type="button" className="btn outline" onClick={() => onToast("整合包导入规划中")}>
            <Download size={15} />
            导入整合包
          </button>
          <button type="button" className="btn primary" onClick={() => onToast("新建实例向导尚未接入")}>
            <Plus size={15} />
            新建实例
          </button>
        </>
      );
    }

    if (tab === "mods") {
      return (
        <button
          type="button"
          className="btn primary"
          onClick={() => (supportsMods ? onToast("从 Modrinth 搜索安装") : onToast("原版实例不加载 Mod"))}
        >
          <Plus size={15} />
          安装 Mod
        </button>
      );
    }

    if (tab === "logs") {
      return (
        <>
          <button type="button" className="btn outline" onClick={() => onToast("已复制最近 200 行日志")}>
            复制日志
          </button>
          <button type="button" className="btn primary" onClick={() => onToast("崩溃分析：NoClassDefFoundError")}>
            分析崩溃
          </button>
        </>
      );
    }

    if (tab === "settings") {
      return (
        <button type="button" className="btn primary" onClick={() => onToast(`已保存 ${current.id} 的启动设置`)}>
          保存设置
        </button>
      );
    }

    return (
      <button
        type="button"
        className="btn outline"
        onClick={() =>
          onToast(
            tab === "resourcepacks"
              ? "导入资源包"
              : tab === "shaders"
                ? "导入光影"
                : "新建世界"
          )
        }
      >
        <Plus size={15} />
        {tab === "resourcepacks" ? "导入资源包" : tab === "shaders" ? "导入光影" : "新建世界"}
      </button>
    );
  };

  return (
    <div className="page" ref={rootRef}>
      <header className="page-head">
        <div>
          {isSubPage ? (
            <BackLink onBack={() => goTab("overview")} label="返回实例" />
          ) : (
            <BackLink onBack={onBack} />
          )}
          <h1 className="page-title">
            {isSubPage ? tabLabel : "实例管理"}
            {isSubPage && (
              <span className="badge accent">
                {current.id} · {loaderLabel[current.loader]}
              </span>
            )}
          </h1>
        </div>
        <div className="head-actions">{headActions()}</div>
      </header>

      {tab === "overview" && (
        <div className="split">
          <div>
            <div className="filter-bar">
              <Segmented value={filter} options={FILTERS} onChange={setFilter} />
              <div className="search">
                <Search size={15} />
                <input
                  className="input"
                  placeholder="搜索版本"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
            </div>

            <div className="row-list">
              {list.map((version) => {
                const index = versions.indexOf(version);
                return (
                  <div
                    key={`${version.id}-${version.loader}`}
                    role="button"
                    tabIndex={0}
                    className={`row row-version${index === selected ? " on" : ""}`}
                    onClick={() => setSelected(index)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") setSelected(index);
                    }}
                  >
                    <GrassBlock size={26} />

                    <div className="row-main">
                      <div className="row-title">
                        {version.id}
                        <span className={`badge${version.loader !== "Vanilla" ? " accent" : ""}`}>
                          {loaderLabel[version.loader]}
                        </span>
                        {version.channel === "快照" && <span className="badge warn">快照</span>}
                      </div>
                      <div className="row-sub">{version.note}</div>
                    </div>

                    <span className="row-date">{version.date}</span>

                    <div className="row-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        title="打开目录"
                        onClick={(event) => {
                          event.stopPropagation();
                          onToast(`打开 versions\\${version.id}`);
                        }}
                      >
                        <FolderOpen size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="更多"
                        onClick={(event) => {
                          event.stopPropagation();
                          onToast("重命名 / 复制 / 导出实例");
                        }}
                      >
                        <MoreHorizontal size={16} />
                      </button>
                    </div>
                  </div>
                );
              })}
              {list.length === 0 && <div className="empty">没有匹配的版本</div>}
            </div>
          </div>

          <aside className="card detail">
            <div className="detail-head">
              <GrassBlock size={44} />
              <div>
                <div className="detail-name">{current.id}</div>
                <div className="detail-sub">
                  {loaderLabel[current.loader]} · {current.channel}
                </div>
              </div>
            </div>

            <div className="detail-rows">
              <div className="detail-row">
                <span>实例目录</span>
                <span>versions\{current.id}</span>
              </div>
              <div className="detail-row">
                <span>实例大小</span>
                <span>{size} GB</span>
              </div>
              <div className="detail-row">
                <span>最近启动</span>
                <span>2 天前</span>
              </div>
              <div className="detail-row">
                <span>Java</span>
                <span>21.0.5 64 位</span>
              </div>
              <div className="detail-row">
                <span>内存</span>
                <span>{resources.memory} MB</span>
              </div>
            </div>

            <div className="detail-nav">
              {TABS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`detail-nav-item${item.id === "overview" ? " on" : ""}`}
                  onClick={() => goTab(item.id)}
                >
                  <span>{item.label}</span>
                  {item.id === "mods" ? (
                    <em>{supportsMods ? `${enabledMods}/${resources.mods.length}` : "原版"}</em>
                  ) : (
                    <ChevronRight size={13} />
                  )}
                </button>
              ))}
            </div>

            {launching && (
              <div className="detail-launch">
                <div className="detail-launch-head">
                  <span>{launchStatus}</span>
                  <span>{Math.round(launchProgress)}%</span>
                </div>
                <div className="launch-track">
                  <div className="fill" style={{ width: `${launchProgress}%` }} />
                </div>
              </div>
            )}

            <div className="detail-actions">
              <button
                type="button"
                className="btn primary"
                style={{ height: 38 }}
                disabled={launching}
                onClick={handleLaunch}
              >
                <Play size={14} />
                {launching ? "启动中" : `启动 ${current.id}`}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => onToast(`打开 versions\\${current.id}`)}
              >
                <FolderOpen size={14} />
                打开游戏目录
              </button>
            </div>
          </aside>
        </div>
      )}

      {tab === "mods" && (
        <div className="instance-view">
          <div className="mods-bar">
            <div className="search">
              <Search size={15} />
              <input
                className="input"
                placeholder="搜索名称或文件名"
                value={modQuery}
                onChange={(event) => setModQuery(event.target.value)}
              />
            </div>
            <span className="mods-count">{visibleMods.length} 个 Mod</span>
          </div>

          {supportsMods ? (
            <div className="row-list">
              {visibleMods.map((mod) => (
                <div className="row mod-row" key={mod.id}>
                  <span className="mod-mark">{mod.name.slice(0, 1).toUpperCase()}</span>

                  <div className="row-main">
                    <div className="row-title">
                      {mod.name}
                      <span className="badge">{mod.tag}</span>
                      {mod.update && <span className="badge warn">可更新</span>}
                    </div>
                    <div className="row-sub">
                      v{mod.version} · {mod.size} · {mod.file}
                    </div>
                  </div>

                  <Toggle
                    checked={mod.enabled}
                    onChange={(value) => toggleMod(mod.id, value)}
                    label={`启用 ${mod.name}`}
                  />

                  <button
                    type="button"
                    className="icon-btn"
                    title="移除"
                    onClick={() => onToast(`移除 ${mod.name}`)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
              {visibleMods.length === 0 && (
                <div className="empty">
                  {resources.mods.length === 0 ? "该实例还没有 Mod" : "没有匹配的 Mod"}
                </div>
              )}
            </div>
          ) : (
            <div className="empty">原版实例不加载 Mod，切换到 Fabric / Forge 版本后可管理</div>
          )}
        </div>
      )}

      {tab === "resourcepacks" && (
        <div className="instance-view">
          <div className="mods-bar">
            <div className="search">
              <Search size={15} />
              <input
                className="input"
                placeholder="搜索资源包"
                value={packQuery}
                onChange={(event) => setPackQuery(event.target.value)}
              />
            </div>
            <span className="mods-count">
              {enabledPacks} / {resources.packs.length} 启用
            </span>
          </div>

          <div className="row-list">
            {visiblePacks.map((pack) => (
              <div className="row pack-row" key={pack.id}>
                <span className="mod-mark">{pack.name.slice(0, 1).toUpperCase()}</span>

                <div className="row-main">
                  <div className="row-title">
                    {pack.name}
                    <span className="badge">{pack.format}</span>
                  </div>
                </div>

                <span className="row-meta">{pack.size}</span>

                <Toggle
                  checked={pack.enabled}
                  onChange={(value) => togglePack(pack.id, value)}
                  label={`启用 ${pack.name}`}
                />

                <button
                  type="button"
                  className="icon-btn"
                  title="移除"
                  onClick={() => onToast(`移除 ${pack.name}`)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            {visiblePacks.length === 0 && (
              <div className="empty">
                {resources.packs.length === 0 ? "该实例还没有资源包" : "没有匹配的资源包"}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "shaders" && (
        <div className="instance-view">
          <div className="mods-bar">
            <span className="mods-count">
              {enabledShaders} / {resources.shaders.length} 启用
            </span>
          </div>

          <div className="row-list">
            {resources.shaders.map((shader) => (
              <div className="row pack-row" key={shader.id}>
                <span className="mod-mark">{shader.name.slice(0, 1).toUpperCase()}</span>

                <div className="row-main">
                  <div className="row-title">
                    {shader.name}
                    <span className="badge">v{shader.version}</span>
                  </div>
                </div>

                <span className="row-meta">{shader.size}</span>

                <Toggle
                  checked={shader.enabled}
                  onChange={(value) => toggleShader(shader.id, value)}
                  label={`启用 ${shader.name}`}
                />

                <button
                  type="button"
                  className="icon-btn"
                  title="移除"
                  onClick={() => onToast(`移除 ${shader.name}`)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            {resources.shaders.length === 0 && <div className="empty">该实例还没有光影</div>}
          </div>
        </div>
      )}

      {tab === "worlds" && (
        <div className="instance-view">
          <div className="row-list">
            {resources.worlds.map((world) => (
              <div className="row world-row" key={world.id}>
                <span className="mod-mark">{world.name.slice(0, 1).toUpperCase()}</span>

                <div className="row-main">
                  <div className="row-title">
                    {world.name}
                    <span className="badge">{world.mode}</span>
                    <span className="badge">{world.version}</span>
                  </div>
                  <div className="row-sub">{world.lastPlayed}</div>
                </div>

                <span className="row-meta">{world.size}</span>

                <button
                  type="button"
                  className="btn outline"
                  onClick={() => onToast(`打开 saves\\${world.name}`)}
                >
                  <FolderOpen size={14} />
                  打开
                </button>
              </div>
            ))}
            {resources.worlds.length === 0 && <div className="empty">该实例还没有世界</div>}
          </div>
        </div>
      )}

      {tab === "logs" && (
        <div className="instance-view">
          <div className="log-view" role="log">
            {logLines.map((line, index) => (
              <span
                key={index}
                className={`log-line${line.includes("ERROR") ? " log-error" : line.includes("WARN") ? " log-warn" : ""}`}
              >
                {line}
              </span>
            ))}
          </div>
        </div>
      )}

      {tab === "settings" && (
        <div className="instance-view">
          <section className="card setting-card">
            <h3>启动设置</h3>

            <div className="setting-row">
              <div className="setting-label">
                <strong>默认内存</strong>
              </div>
              <div className="setting-control">
                <input
                  type="range"
                  min={1024}
                  max={16384}
                  step={512}
                  value={resources.memory}
                  style={rangeStyle(resources.memory, 1024, 16384)}
                  onChange={(event) => patchResources({ memory: Number(event.target.value) })}
                />
                <span className="range-value">{resources.memory} MB</span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-label">
                <strong>JVM 参数</strong>
              </div>
              <div className="setting-control">
                <input
                  className="input"
                  value={resources.jvmArgs}
                  onChange={(event) => patchResources({ jvmArgs: event.target.value })}
                />
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-label">
                <strong>启动前命令</strong>
              </div>
              <div className="setting-control">
                <input
                  className="input"
                  placeholder="留空表示不执行"
                  value={resources.preLaunch}
                  onChange={(event) => patchResources({ preLaunch: event.target.value })}
                />
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
