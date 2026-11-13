import { useCallback, useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import {
  Coffee,
  Download,
  FolderOpen,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  TriangleAlert,
  Zap,
} from "lucide-react";
import { Modal } from "./Modal";
import { Segmented } from "./Segmented";
import { Select } from "./Select";
import { Toggle } from "./Toggle";
import {
  downloadApi,
  formatBytes,
  formatSpeed,
  isDesktop,
  type JavaEntry,
  type JavaInstallProgress,
  type LauncherSettings,
  type MemoryInfo,
} from "../lib/download";

interface JavaRuntimePanelProps {
  onToast: (message: string) => void;
}

type MemoryMode = "auto" | "custom";

const MIN_MEMORY = 512;
const MAX_MEMORY = 32768;
const JAVA_CHOICES = [
  { feature: 8, label: "Java 8", note: "Minecraft 1.16.5 及更早版本" },
  { feature: 17, label: "Java 17", note: "Minecraft 1.17 – 1.20.4" },
  { feature: 21, label: "Java 21", note: "Minecraft 1.20.5 及以后" },
  { feature: 25, label: "Java 25", note: "最新版本，适合新整合包" },
];

function gib(mb: number) {
  return `${(mb / 1024).toFixed(1)} GiB`;
}

/// 自动模式按可用内存的一半分配，并收敛到 1 GiB 的整数倍与 32 GiB 上限。
function autoMemory(memory: MemoryInfo | null) {
  if (!memory || memory.totalMb <= 0) return 4096;
  const half = Math.floor(memory.availableMb / 2 / 1024) * 1024;
  return Math.min(Math.max(half, 2048), 16384);
}

export function JavaRuntimePanel({ onToast }: JavaRuntimePanelProps) {
  const [settings, setSettings] = useState<LauncherSettings | null>(null);
  const [entries, setEntries] = useState<JavaEntry[]>([]);
  const [scanning, setScanning] = useState(false);
  const [showInvalid, setShowInvalid] = useState(false);
  const [memory, setMemory] = useState<MemoryInfo | null>(null);
  const [memoryDraft, setMemoryDraft] = useState<number | null>(null);
  const [argsDraft, setArgsDraft] = useState("");
  const [javaOpen, setJavaOpen] = useState(false);
  const [javaFeature, setJavaFeature] = useState(21);
  const [javaBusy, setJavaBusy] = useState(false);
  const [javaProgress, setJavaProgress] = useState<JavaInstallProgress | null>(null);
  const desktop = isDesktop();

  useEffect(() => {
    if (!desktop) return;
    let alive = true;

    downloadApi
      .getSettings()
      .then((value) => {
        if (!alive) return;
        setSettings(value);
        setArgsDraft(value.javaArgs);
      })
      .catch(() => undefined);
    downloadApi
      .systemMemory()
      .then((value) => {
        if (alive) setMemory(value);
      })
      .catch(() => undefined);
    downloadApi
      .detectJava(false)
      .then((list) => {
        if (alive) setEntries(list);
      })
      .catch(() => undefined);

    return () => {
      alive = false;
    };
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<JavaInstallProgress>("java://install", (event) => {
      if (!disposed) setJavaProgress(event.payload);
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [desktop]);

  const persist = useCallback(
    async (patch: Partial<LauncherSettings>, silent = false) => {
      if (!settings) return;
      try {
        const saved = await downloadApi.saveSettings({ ...settings, ...patch });
        setSettings(saved);
        if (!silent) onToast("设置已保存");
      } catch (error) {
        onToast(error instanceof Error ? error.message : String(error));
      }
    },
    [settings, onToast]
  );

  const scan = async (deep: boolean) => {
    if (!desktop) {
      onToast("扫描 Java 需在桌面窗口中运行");
      return;
    }
    setScanning(true);
    try {
      const list = await downloadApi.detectJava(deep);
      setEntries(list);
      onToast(
        deep
          ? `深度扫描完成，找到 ${list.filter((item) => item.valid).length} 个可用 Java`
          : "扫描完成"
      );
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error));
    } finally {
      setScanning(false);
    }
  };

  const addJava = async () => {
    if (!desktop) {
      onToast("添加 Java 需在桌面窗口中运行");
      return;
    }
    const picked = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "Java 可执行文件", extensions: ["exe"] }],
    });
    if (typeof picked !== "string") return;

    try {
      const entry = await downloadApi.probeJava(picked);
      setEntries((prev) => [entry, ...prev.filter((item) => item.path !== entry.path)]);
      await persist({ javaPath: entry.path }, true);
      onToast(`已添加 Java ${entry.version}`);
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error));
    }
  };

  const downloadJava = () => {
    if (!desktop) {
      onToast("安装 Java 需在桌面窗口中运行");
      return;
    }
    setJavaOpen(true);
    setJavaProgress(null);
  };

  const installJava = async () => {
    if (!desktop || javaBusy) return;
    setJavaBusy(true);
    setJavaProgress(null);
    try {
      const entry = await downloadApi.installJava(javaFeature);
      setEntries((prev) => [entry, ...prev.filter((item) => item.path !== entry.path)]);
      await persist({ javaPath: entry.path }, true);
      onToast(`Java ${entry.version} 安装完成`);
      setJavaOpen(false);
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error));
    } finally {
      setJavaBusy(false);
    }
  };

  const visible = useMemo(
    () => (showInvalid ? entries : entries.filter((entry) => entry.valid)),
    [entries, showInvalid]
  );
  const validCount = entries.filter((entry) => entry.valid).length;

  const autoValue = autoMemory(memory);
  const memoryMode: MemoryMode = settings?.memoryAuto === false ? "custom" : "auto";
  const memoryValue = memoryDraft ?? settings?.memoryMb ?? 4096;

  const total = memory?.totalMb ?? 0;
  const systemUsed = memory ? Math.max(memory.totalMb - memory.availableMb, 0) : 0;
  const allocated = memoryMode === "auto" ? autoValue : memoryValue;
  const free = Math.max(total - systemUsed - allocated, 0);
  const percent = (value: number) => (total > 0 ? (value / total) * 100 : 0);

  const javaOptions = useMemo(() => {
    const list = entries
      .filter((entry) => entry.valid)
      .map((entry) => ({
        value: entry.path,
        label: `Java ${entry.version}`,
        sub: entry.path,
      }));
    return [{ value: "", label: "自动选择", hint: "推荐" }, ...list];
  }, [entries]);

  return (
    <>
      <section className="card java-card">
        <div className="java-toolbar">
          <button
            type="button"
            className="btn primary"
            onClick={() => void scan(false)}
            disabled={scanning}
          >
            <Search size={15} />
            快速扫描
          </button>
          <button
            type="button"
            className="btn outline"
            onClick={() => void scan(true)}
            disabled={scanning}
          >
            <Zap size={15} />
            深度扫描
          </button>
          <button type="button" className="btn outline" onClick={() => void addJava()}>
            <Plus size={15} />
            手动添加
          </button>
          <button type="button" className="btn outline" onClick={downloadJava}>
            <Download size={15} />
            安装 Java
          </button>
          <button
            type="button"
            className="icon-btn java-refresh"
            aria-label="重新扫描"
            onClick={() => void scan(false)}
            disabled={scanning}
          >
            <RefreshCw size={15} className={scanning ? "spin" : undefined} />
          </button>
          <div className="java-count">
            已检测 <strong>{entries.length}</strong>
            <span className="java-count-sep">可用</span>
            <strong className="ok">{validCount}</strong>
          </div>
        </div>

        <div className="java-filter">
          <Toggle checked={showInvalid} onChange={setShowInvalid} label="显示无效项" />
          <span className="java-filter-label">显示无效项</span>
        </div>

        <div className="java-list">
          {visible.map((entry) => (
            <div className={`java-item${entry.valid ? "" : " invalid"}`} key={entry.path}>
              <span className="java-item-icon">
                <Coffee size={18} />
              </span>
              <div className="java-item-body">
                <div className="java-item-head">
                  <strong>Java {entry.valid ? entry.version : "未知版本"}</strong>
                  {entry.valid && entry.vendor && (
                    <span className="java-tag">{entry.vendor}</span>
                  )}
                  <span className={`java-tag ${entry.valid ? "ok" : "danger"}`}>
                    {entry.valid ? "可用" : "无效"}
                  </span>
                </div>
                <div className="java-item-meta">版本 {entry.valid ? entry.version : "无法读取"}</div>
                <div className="java-item-path" title={entry.path}>
                  {entry.path}
                </div>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="打开所在目录"
                onClick={() => void downloadApi.openPath(entry.path).catch(() => undefined)}
              >
                <FolderOpen size={16} />
              </button>
            </div>
          ))}
          {!visible.length && (
            <div className="empty">
              {scanning ? "正在扫描…" : "没有找到 Java 运行时，可手动添加或下载"}
            </div>
          )}
        </div>

        <div className="java-status">
          <span className={`java-status-dot${validCount ? " ok" : ""}`} />
          {validCount ? "就绪" : "未找到可用 Java"}
          <span className="java-status-count">
            {validCount} / {entries.length} 可用
          </span>
        </div>
      </section>

      <section className="card java-card">
        <div className="setting-group-title java-section-title">
          <SlidersHorizontal size={15} />
          默认配置
        </div>

        <div className="setting-row">
          <div className="setting-label">
            <strong>默认 Java 运行时</strong>
            <span>推荐使用自动选择，启动器会为每个游戏版本自动匹配最佳 Java 运行时</span>
          </div>
          <div className="setting-control">
            <Select
              value={settings?.javaPath ?? ""}
              options={javaOptions}
              onChange={(next) => void persist({ javaPath: next })}
              ariaLabel="默认 Java 运行时"
              triggerClassName="setting-select"
            />
          </div>
        </div>

        <div className="setting-row java-memory-row">
          <div className="setting-label">
            <strong>内存分配</strong>
            <span>自动模式按可用内存推荐，自定义可手动指定游戏分配上限</span>
          </div>
          <div className="setting-control">
            <Segmented<MemoryMode>
              value={memoryMode}
              options={[
                { value: "auto", label: "自动" },
                { value: "custom", label: "自定义" },
              ]}
              onChange={(next) => void persist({ memoryAuto: next === "auto" })}
            />
          </div>
        </div>

        <div className="java-slider">
          <input
            type="range"
            min={MIN_MEMORY}
            max={MAX_MEMORY}
            step={512}
            value={memoryValue}
            disabled={memoryMode === "auto"}
            onChange={(event) => setMemoryDraft(Number(event.target.value))}
            onPointerUp={() => {
              if (memoryDraft !== null && memoryDraft !== settings?.memoryMb) {
                void persist({ memoryMb: memoryDraft });
              }
              setMemoryDraft(null);
            }}
            aria-label="游戏内存分配"
          />
          <span className="java-slider-value">{gib(allocated)}</span>
        </div>

        <div className="java-memory-bar">
          <span className="mem-seg used" style={{ width: `${percent(systemUsed)}%` }} />
          <span className="mem-seg game" style={{ width: `${percent(allocated)}%` }} />
          <span className="mem-seg free" style={{ flex: 1 }} />
        </div>
        <div className="java-memory-legend">
          <span>
            总内存 <strong>{gib(total)}</strong>
          </span>
          <span>
            已使用 <strong>{gib(systemUsed)}</strong>
          </span>
          <span>
            游戏分配 <strong className="ok">{gib(allocated)}</strong>
          </span>
          <span>
            剩余 <strong>{gib(free)}</strong>
          </span>
        </div>

        {memoryMode === "custom" && (
          <>
            <div className="java-warn">
              <TriangleAlert size={16} />
              非专业玩家请勿修改，错误的 JVM 参数可能导致游戏无法启动
            </div>
            <textarea
              className="input java-args"
              rows={3}
              value={argsDraft}
              placeholder="-Xmx2G -XX:+UseG1GC"
              onChange={(event) => setArgsDraft(event.target.value)}
              onBlur={() => {
                if (argsDraft !== settings?.javaArgs) {
                  void persist({ javaArgs: argsDraft });
                }
              }}
            />
          </>
        )}
      </section>

      <Modal
        open={javaOpen}
        title="安装 Java"
        onClose={() => {
          if (!javaBusy) setJavaOpen(false);
        }}
        width={520}
        closable={!javaBusy}
      >
        <div className="java-install-dialog">
          <p className="java-install-hint">
            选择需要的 Java 版本，启动器会自动下载并安装到应用数据目录，完成后设为默认运行时。
          </p>
          <div className="java-choice-grid" role="radiogroup" aria-label="Java 版本">
            {JAVA_CHOICES.map((choice) => (
              <button
                key={choice.feature}
                type="button"
                role="radio"
                aria-checked={javaFeature === choice.feature}
                className={`java-choice${javaFeature === choice.feature ? " on" : ""}`}
                onClick={() => {
                  if (!javaBusy) setJavaFeature(choice.feature);
                }}
                disabled={javaBusy}
              >
                <strong>{choice.label}</strong>
                <span>{choice.note}</span>
              </button>
            ))}
          </div>

          {javaBusy && (
            <div className="java-install-progress">
              <div className="java-install-progress-head">
                <span>{javaProgress?.message || "正在准备安装"}</span>
                <span>{Math.round(javaProgress?.percent ?? 0)}%</span>
              </div>
              <div className="java-install-track">
                <div
                  className="java-install-fill"
                  style={{ width: `${Math.max(javaProgress?.percent ?? 0, 2)}%` }}
                />
              </div>
              <div className="java-install-meta">
                <span>
                  {formatBytes(javaProgress?.downloaded ?? 0)} /{" "}
                  {formatBytes(javaProgress?.total ?? 0)}
                </span>
                <span>{javaProgress?.speed ? formatSpeed(javaProgress.speed) : ""}</span>
              </div>
            </div>
          )}

          <div className="java-install-actions">
            <button
              type="button"
              className="btn outline"
              onClick={() => setJavaOpen(false)}
              disabled={javaBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => void installJava()}
              disabled={javaBusy || !desktop}
            >
              {javaBusy ? "安装中…" : `安装 Java ${javaFeature}`}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
