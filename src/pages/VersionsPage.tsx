import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import gsap from "gsap";
import {
  ArrowLeft,
  ArrowUpDown,
  Box,
  Check,
  ChevronRight,
  Database,
  FileText,
  FolderOpen,
  Globe2,
  Image,
  Info,
  Layers,
  LayoutGrid,
  List,
  LoaderCircle,
  PackagePlus,
  Play,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Zap,
} from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Modal } from "../components/Modal";
import { LaunchProgressDialog } from "../components/LaunchProgressDialog";
import { ActionIcon, CopyActionIcon } from "../components/ActionIcon";
import type { LogAnalysis, ModpackPreview, TaskProgress } from "../lib/download";
import type { PageId } from "../types";
import { watchProgress } from "../lib/download";
import { BackLink } from "../components/BackLink";
import { useConfirm } from "../lib/confirm";
import { EmptyState } from "../components/EmptyState";
import { InstanceIcon } from "../components/InstanceIcon";
import { Toggle } from "../components/Toggle";
import {
  downloadApi,
  formatBytes,
  formatEta,
  formatSpeed,
  isDesktop,
  toLoader,
  watchGameLog,
  watchGameStage,
  type GameStage,
  type GameStatus,
  type InstanceOverview,
  type InstanceResources,
  type InstalledVersion,
  type ResourceFile,
} from "../lib/download";
import { type Loader } from "../data";

type Tab =
  | "overview"
  | "mods"
  | "resourcepacks"
  | "shaders"
  | "datapacks"
  | "worlds"
  | "logs"
  | "settings";

const TABS: { id: Tab; label: string; Icon: typeof Layers }[] = [
  { id: "overview", label: "概览", Icon: Layers },
  { id: "settings", label: "设置", Icon: Settings2 },
  { id: "mods", label: "Mod", Icon: Box },
  { id: "resourcepacks", label: "资源包", Icon: Image },
  { id: "shaders", label: "光影", Icon: Image },
  { id: "datapacks", label: "数据包", Icon: Database },
  { id: "worlds", label: "存档", Icon: Globe2 },
  { id: "logs", label: "日志", Icon: FileText },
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

/// 运行页的「日志」按钮跳过来时带实例 id，消费一次后回到用户手动选择。
function readHash(): { tab: Tab; instance: string } {
  const parts = window.location.hash.replace(/^#\/?/, "").split("/");
  const tab = TABS.some((item) => item.id === parts[1]) ? (parts[1] as Tab) : "overview";
  return { tab, instance: parts[2] ?? "" };
}

function dateOf(seconds: number) {
  if (!seconds) return "未知";
  return new Date(seconds * 1000).toLocaleString("zh-CN", { hour12: false });
}

function shortDate(seconds: number) {
  if (!seconds) return "";
  return new Date(seconds * 1000).toLocaleDateString("zh-CN");
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/// 导入步骤与后端 phase 一一对应。CurseForge 包多一段「解析清单」，mrpack 用不到。
type ImportStepId = "resolve" | "download" | "extract" | "done";

interface ImportStep {
  id: ImportStepId;
  label: string;
  hint: string;
}

const IMPORT_STEPS: ImportStep[] = [
  { id: "resolve", label: "解析清单", hint: "把文件 ID 换成下载地址" },
  { id: "download", label: "下载文件", hint: "按清单落位到实例目录" },
  { id: "extract", label: "释放覆盖", hint: "解压 overrides 覆盖文件" },
  { id: "done", label: "写入实例", hint: "标记隔离实例并刷新列表" },
];

const STEP_OF_PHASE: Record<string, ImportStepId> = {
  resolve: "resolve",
  download: "download",
  extract: "extract",
  done: "done",
};

const FORMAT_LABEL: Record<string, string> = {
  mrpack: "Modrinth",
  curseforge: "CurseForge",
};

/// 与后端 `pack_instance_name` 保持同一套清洗规则：整合包名里的路径符号换成 `-`，
/// 去尾部点与空格，保留名退回带后缀的名字，避免进度任务 id 对不上。
function packInstanceName(raw: string) {
  let name = raw
    .replace(/[\\/:*?"<>|]/g, "-")
    .trim()
    .replace(/[. ]+$/, "")
    .trim();
  if (!name) name = "整合包";
  // 与后端一致：给保留名后缀 `-pack` 留 5 个字符。
  if (name.length > 58) name = name.slice(0, 58);
  const stem = name.split(".")[0].toUpperCase();
  const reserved =
    ["CON", "PRN", "AUX", "NUL"].includes(stem) || /^(COM|LPT)[0-9]$/.test(stem);
  return reserved ? `${name}-pack` : name;
}

/// 与后端导入时的命名规则一致：撞名时依次尝试 -2、-3。
function uniqueInstanceName(name: string, list: InstalledVersion[]) {
  const base = packInstanceName(name);
  const taken = new Set(list.map((entry) => entry.id));
  if (!taken.has(base)) return base;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${base}-${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  return base;
}

/// 解压阶段没有字节总量，退回按条目数估进度，避免进度条在第二阶段直接归零。
function importPercent(progress: TaskProgress | null) {
  if (!progress) return 0;
  if (progress.phase === "done") return 100;
  const ratio =
    progress.totalBytes > 0
      ? progress.doneBytes / progress.totalBytes
      : progress.totalFiles > 0
        ? progress.doneFiles / progress.totalFiles
        : 0;
  return Math.max(0, Math.min(100, ratio * 100));
}


interface VersionsPageProps {
  onToast: (message: string) => void;
  onLaunched: (versionId: string, loader: Loader, status: GameStatus) => void;
  onBack: () => void;
  onNavigate: (page: PageId) => void;
  droppedPack?: string | null;
  onDropConsumed?: () => void;
}

export function VersionsPage({
  onToast,
  onLaunched,
  onBack,
  onNavigate,
  droppedPack,
  onDropConsumed,
}: VersionsPageProps) {
  const [tab, setTab] = useState<Tab>(() => readHash().tab);
  const [installed, setInstalled] = useState<InstalledVersion[]>([]);
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const [resourceQuery, setResourceQuery] = useState("");
  const [overview, setOverview] = useState<InstanceOverview | null>(null);
  const [importProgress, setImportProgress] = useState<TaskProgress | null>(null);
  const [packForm, setPackForm] = useState<{
    path: string;
    preview: ModpackPreview;
    name: string;
    busy: boolean;
    /// 导入期间等于后端任务 id（就是实例 id），用来把进度事件过滤到本次导入。
    taskId: string;
    error: string;
    finished: boolean;
  } | null>(null);
  const importCancelled = useRef(false);
  const [effective, setEffective] = useState<{
    memoryMb: number;
    javaPath: string;
  } | null>(null);
  const [overrideForm, setOverrideForm] = useState({
    memoryMb: "",
    javaPath: "",
    javaArgs: "",
  });
  const [resources, setResources] = useState<InstanceResources>(EMPTY);
  const [analysis, setAnalysis] = useState<LogAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [stage, setStage] = useState<GameStage | null>(null);
  const [launchStep, setLaunchStep] = useState(0);
  const [logName, setLogName] = useState("latest.log");
  const [logsCopied, setLogsCopied] = useState(false);
  const [gameDir, setGameDir] = useState("");
  /// 实例列表排序：最近修改 / 名称升序 / 名称降序。
  const [sortBy, setSortBy] = useState<"recent" | "name" | "name-desc">("recent");
  const [menu, setMenu] = useState<{ x: number; y: number; entry: InstalledVersion } | null>(null);
  /// 列表页 / 实例详情页，参考 Qomicex 的「列表 → 详情」两级结构。
  const [view, setView] = useState<"list" | "detail">("list");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [loaderFilter, setLoaderFilter] = useState("all");

  const rootRef = useRef<HTMLDivElement>(null);
  const logViewRef = useRef<HTMLDivElement>(null);
  const vtabsRef = useRef<HTMLElement>(null);
  const pendingInstance = useRef(readHash().instance);
  const listFirstRun = useRef(true);
  const logsCopiedTimer = useRef<number | null>(null);
  const { confirm, dialog: confirmDialog } = useConfirm();

  const current = installed.find((entry) => entry.id === selected) ?? installed[0];
  const currentId = current?.id ?? "";
  const loader = current ? toLoader(current.loader) : "Vanilla";
  const filtered = installed
    .filter((entry) => {
      const keyword = query.trim().toLowerCase();
      const byKeyword =
        !keyword ||
        entry.id.toLowerCase().includes(keyword) ||
        entry.loader.toLowerCase().includes(keyword);
      const byLoader =
        loaderFilter === "all" ||
        (loaderFilter === "vanilla"
          ? entry.loader === "原版" || entry.loader.toLowerCase() === "vanilla"
          : entry.loader.toLowerCase() === loaderFilter);
      return byKeyword && byLoader;
    })
    .sort((left, right) => {
      if (sortBy === "name") return left.id.localeCompare(right.id, "zh-CN");
      if (sortBy === "name-desc") return right.id.localeCompare(left.id, "zh-CN");
      return right.modified - left.modified;
    });

  const refresh = useCallback(async () => {
    if (!isDesktop()) return;
    setLoading(true);
    try {
      const list = await downloadApi.listInstalled();
      setInstalled(list);
      const wanted = pendingInstance.current;
      pendingInstance.current = "";
      setSelected((value) => {
        const target = wanted || value;
        return list.some((entry) => entry.id === target) ? target : list[0]?.id ?? "";
      });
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
    if (!currentId || tab !== "settings") return;
    let disposed = false;
    Promise.all([
      downloadApi.instanceSettings(currentId),
      downloadApi.effectiveSettings(currentId),
    ])
      .then(([value, resolved]) => {
        if (disposed) return;
        setEffective(resolved);
        setOverrideForm({
          memoryMb: value.memoryMb ? String(value.memoryMb) : "",
          javaPath: value.javaPath ?? "",
          javaArgs: value.javaArgs ?? "",
        });
      })
      .catch((error) => {
        if (!disposed) onToast(errorText(error));
      });
    return () => {
      disposed = true;
    };
  }, [currentId, tab, onToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refreshResources(), 0);
    return () => window.clearTimeout(timer);
  }, [refreshResources]);

  useEffect(() => {
    const sync = () => {
      const next = readHash();
      setTab(next.tab);
    };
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
    const ok = await confirm({
      title: "删除文件",
      message: `删除 ${file.name}？此操作不可撤销。`,
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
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

  /// 启动流程：弹窗展示后端阶段，进程创建后直接进入运行页。
  const runLaunch = async (versionId: string, model: Loader) => {
    if (!versionId || launching) return;
    const startedAt = Date.now();
    setLaunching(true);
    setStage(null);
    setLaunchStep(0);

    try {
      const status = await downloadApi.startGame(versionId);
      setStage({ versionId, stage: "ready", label: "游戏已启动", progress: 100, error: "" });
      setLaunchStep(8);
      const wait = Math.max(0, 1500 - (Date.now() - startedAt));
      if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
      setLaunching(false);
      onLaunched(versionId, model, status);
    } catch (error) {
      setStage(null);
      setLaunchStep(0);
      setLaunching(false);
      onToast(errorText(error));
    }
  };

  useEffect(() => {
    if (!launching) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void watchGameStage((event) => {
      if (!disposed) {
        setStage(event);
        const next =
          { resolve: 2, java: 3, arguments: 5, spawn: 6, ready: 8 }[event.stage] ?? 0;
        if (next > 0) setLaunchStep(next);
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [launching]);

  const cancelLaunch = () => {
    setLaunching(false);
    setStage(null);
    setLaunchStep(0);
    onToast("已取消等待，游戏如果已开始启动会继续运行");
  };

  useEffect(() => {
    if (!packForm?.busy) return;
    const taskId = packForm.taskId;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    watchProgress((event) => {
      // 同一时刻可能还有别的下载任务在跑，进度只认本次导入的任务 id。
      if (disposed || event.taskId !== taskId) return;
      setImportProgress(event);
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [packForm?.busy, packForm?.taskId]);

  const previewPack = useCallback(
    async (path: string) => {
      try {
        const preview = await downloadApi.previewModpack(path);
        setImportProgress(null);
        setPackForm({
          path,
          preview,
          name: uniqueInstanceName(preview.name, installed),
          busy: false,
          taskId: "",
          error: "",
          finished: false,
        });
      } catch (error) {
        onToast(errorText(error));
      }
    },
    [installed, onToast]
  );

  const pickModpack = async () => {
    let picked: string | string[] | null;
    try {
      picked = await openDialog({
        multiple: false,
        filters: [{ name: "整合包", extensions: ["mrpack", "zip"] }],
      });
    } catch (error) {
      onToast(`打开文件选择器失败：${errorText(error)}`);
      return;
    }
    if (typeof picked === "string") await previewPack(picked);
  };

  // 拖入的整合包由 App 转交，这里直接进预览。
  useEffect(() => {
    if (!droppedPack) return;
    // 导入进行中再拖入会把表单换掉、丢掉正在跑的任务的进度，先拦住。
    if (packForm?.busy) {
      onToast("已有整合包正在导入，完成后再拖入新的");
      onDropConsumed?.();
      return;
    }
    // previewPack 内部先 await 再 setState，不是同步级联渲染。
    // eslint-disable-next-line react/set-state-in-effect
    void previewPack(droppedPack);
    onDropConsumed?.();
  }, [droppedPack, previewPack, onDropConsumed, packForm?.busy, onToast]);

  const cancelImport = () => {
    if (!packForm?.busy) return;
    importCancelled.current = true;
    const taskId = packForm.taskId;
    downloadApi.cancelImport(taskId).catch((error) => onToast(errorText(error)));
  };

  const runImport = () => {
    if (!packForm || packForm.busy) return;
    // 基础版本由后端按清单自动准备；这里只把实例名算好，用于过滤进度事件。
    const name = packForm.name.trim() || uniqueInstanceName(packForm.preview.name, installed);

    importCancelled.current = false;
    setImportProgress(null);
    setPackForm({ ...packForm, busy: true, taskId: name, error: "", finished: false });
    downloadApi
      .importModpack(packForm.path, name)
      .then((report) => {
        setPackForm((form) =>
          form ? { ...form, busy: false, finished: true, error: "" } : form
        );
        const skippedNote =
          report.skipped > 0
            ? `，跳过 ${report.skipped} 个${
                report.skippedFiles.length
                  ? `（${report.skippedFiles.slice(0, 3).join("、")}${
                      report.skippedFiles.length > 3 ? " 等" : ""
                    }）`
                  : ""
              }`
            : "";
        onToast(
          `已导入 ${report.instanceId}（${report.files} 个文件，${report.overrides} 个覆盖文件${skippedNote}）`
        );
        void refresh().then(() => {
          setSelected(report.instanceId);
          setView("detail");
        });
      })
      .catch((error) => {
        const cancelled = importCancelled.current;
        setPackForm((form) =>
          form
            ? { ...form, busy: false, error: cancelled ? "已取消导入" : errorText(error) }
            : form
        );
        if (!cancelled) onToast(errorText(error));
      });
  };
  const launch = () => {
    if (!current) return;
    void runLaunch(currentId, loader);
  };

  const versionPath = (id: string) =>
    `${gameDir.replace(/[\\/]+$/, "")}\\versions\\${id}`;

  const launchEntry = (entry: InstalledVersion) => {
    void runLaunch(entry.id, toLoader(entry.loader));
  };

  const removeEntry = async (entry: InstalledVersion) => {
    const ok = await confirm({
      title: "删除实例",
      message: `删除实例 ${entry.id}？只会删除 versions 下的该版本目录。`,
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
    try {
      await downloadApi.deleteInstance(entry.id);
      await refresh();
      onToast("实例已删除");
    } catch (error) {
      onToast(errorText(error));
    }
  };

  /// 概览的「检查资源完整性」：先跑 preflight，可修复的缺失项交给后端补全。
  const checkIntegrity = async () => {
    if (!currentId || checking) return;
    setChecking(true);
    try {
      const report = await downloadApi.preflight(currentId);
      const missing = report.items.filter((item) => item.status === "missing");
      if (missing.length === 0) {
        onToast("资源完整，未发现缺失文件");
        return;
      }
      if (!missing.some((item) => item.fixable)) {
        onToast(`发现 ${missing.length} 个缺失项，需要手动处理`);
        return;
      }
      await downloadApi.repairVersion(currentId);
      await refreshResources();
      onToast(`正在补全 ${missing.length} 个缺失项`);
    } catch (error) {
      onToast(errorText(error));
    } finally {
      setChecking(false);
    }
  };

  // 点击任意空白处关闭右键菜单。
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  const removeInstance = async () => {
    if (!currentId) return;
    const ok = await confirm({
      title: "删除实例",
      message: `删除实例 ${currentId}？只会删除 versions 下的该版本目录。`,
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
    try {
      await downloadApi.deleteInstance(currentId);
      setSelected("");
      await refresh();
      onToast("实例已删除");
    } catch (error) {
      onToast(errorText(error));
    }
  };

  /// 游戏进程的 stdout/stderr 由 Rust 侧逐行推送，日志页跟随当前实例实时追加。
  useEffect(() => {
    if (!isDesktop() || tab !== "logs" || !selected) return;
    let alive = true;
    let dispose: (() => void) | null = null;

    watchGameLog((payload) => {
      if (!alive || payload.versionId !== selected) return;
      setLogName("turf-launcher.log");
      setResources((previous) => {
        const next = [...previous.logs, payload.line];
        return { ...previous, logs: next.length > 2000 ? next.slice(next.length - 2000) : next };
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
  }, [tab, selected]);

  useEffect(() => {
    if (tab !== "logs") return;
    const view = logViewRef.current;
    if (view) view.scrollTop = view.scrollHeight;
  }, [tab, resources.logs]);

  useEffect(
    () => () => {
      if (logsCopiedTimer.current !== null) window.clearTimeout(logsCopiedTimer.current);
    },
    []
  );

  const copyLogs = async () => {
    try {
      await navigator.clipboard.writeText(resources.logs.join("\n"));
      onToast("已复制当前日志");
      setLogsCopied(true);
      // 比 CopyActionIcon 的内部复位略晚：父级必须把 copied 落回 false，
      // 下一次点击才有 false→true 的跳变可触发形变。
      if (logsCopiedTimer.current !== null) window.clearTimeout(logsCopiedTimer.current);
      logsCopiedTimer.current = window.setTimeout(() => setLogsCopied(false), 950);
    } catch (error) {
      onToast(`复制失败：${errorText(error)}`);
    }
  };

  const refreshAll = () => {
    if (!isDesktop()) {
      onToast("刷新实例需在桌面窗口中运行");
      return;
    }
    void refresh();
    void refreshResources();
  };

  const changeLog = async (name: string) => {
    setLogName(name);
    try {
      const lines = await downloadApi.readInstanceLog(name, currentId || undefined);
      setResources((previous) => ({ ...previous, logs: lines }));
    } catch (error) {
      onToast(errorText(error));
    }
  };

  const runAnalysis = async () => {
    if (!currentId || analyzing) return;
    setAnalyzing(true);
    try {
      setAnalysis(await downloadApi.analyzeLog(currentId));
    } catch (error) {
      onToast(errorText(error));
    } finally {
      setAnalyzing(false);
    }
  };

  /* ================= 动画 ================= */

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const ctx = gsap.context(() => {
      gsap.from(".page-head > *", { y: 10, opacity: 0, duration: 0.4, stagger: 0.06, ease: "power3.out" });
      gsap.from(".inst-toolbar", {
        y: 10,
        opacity: 0,
        duration: 0.34,
        ease: "power3.out",
        delay: 0.04,
      });
    }, root);
    return () => ctx.revert();
  }, [view]);

  // 实例卡片入场：首次进入逐项上浮，筛选变化时只做轻量重排，避免整屏重播
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const rows = root.querySelectorAll(".inst-tile, .inst-row");
    if (!rows.length) return;
    const first = listFirstRun.current;
    listFirstRun.current = false;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        rows,
        { y: first ? 8 : 4, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: first ? 0.28 : 0.18,
          stagger: first ? 0.03 : 0.012,
          ease: "power3.out",
        }
      );
    }, root);
    return () => ctx.revert();
  }, [filtered.length, view, viewMode]);

  // 详情页内容淡入：进入详情与切换 Tab 都走这里
  useLayoutEffect(() => {
    if (view !== "detail") return;
    const root = rootRef.current;
    if (!root) return;
    const content = root.querySelector(".inst-vcontent");
    if (!content) return;
    const tween = gsap.fromTo(
      content,
      { opacity: 0, y: 10 },
      { opacity: 1, y: 0, duration: 0.3, ease: "power3.out" }
    );
    return () => {
      tween.kill();
    };
  }, [tab, view]);

  // 进入详情页时头部与侧栏入场；依赖 view 才能覆盖「点击默认选中实例」的情况
  useLayoutEffect(() => {
    if (view !== "detail") return;
    const root = rootRef.current;
    if (!root) return;
    const ctx = gsap.context(() => {
      // gsap.context 的选择器只查 scope 内部，根元素要直接传引用。
      gsap.from(root, {
        opacity: 0,
        x: 14,
        duration: 0.3,
        ease: "power3.out",
        // 结束时清掉 transform，否则页内的 fixed 覆盖层会相对容器定位。
        clearProps: "transform",
      });
      gsap.from(".inst-detail-head", {
        opacity: 0,
        y: -6,
        duration: 0.3,
        ease: "power3.out",
        delay: 0.04,
      });
      gsap.from(".inst-vtabs", {
        opacity: 0,
        x: -8,
        duration: 0.32,
        ease: "power3.out",
        delay: 0.06,
      });
    }, root);
    return () => ctx.revert();
  }, [view]);

  // 侧栏选中指示器跟随当前分区滑动
  useLayoutEffect(() => {
    if (view !== "detail" || !vtabsRef.current) return;
    const nav = vtabsRef.current;
    const active = nav.querySelector<HTMLElement>(".inst-vtab.on");
    const indicator = nav.querySelector<HTMLElement>(".inst-vtab-indicator");
    if (!active || !indicator) return;

    const top = active.offsetTop;
    const height = active.offsetHeight;
    if (!indicator.dataset.ready) {
      indicator.dataset.ready = "1";
      gsap.set(indicator, { y: top, height, opacity: 1 });
      return;
    }
    const tween = gsap.to(indicator, {
      y: top,
      height,
      opacity: 1,
      duration: 0.26,
      ease: "power2.out",
    });
    return () => {
      tween.kill();
    };
  }, [tab, view]);

  // 概览分节依次入场
  useLayoutEffect(() => {
    if (view !== "detail" || tab !== "overview") return;
    const root = rootRef.current;
    if (!root) return;
    const blocks = root.querySelectorAll(".inst-block");
    if (!blocks.length) return;
    const tween = gsap.fromTo(
      blocks,
      { opacity: 0, y: 12 },
      { opacity: 1, y: 0, duration: 0.34, stagger: 0.06, ease: "power3.out", delay: 0.06 }
    );
    return () => {
      tween.kill();
    };
  }, [tab, view, currentId]);

  /* ================= 渲染 ================= */

  const visibleFiles = (files: ResourceFile[]) => {
    const keyword = resourceQuery.trim().toLowerCase();
    return files.filter((file) => !keyword || file.name.toLowerCase().includes(keyword));
  };

  const fileRows = (files: ResourceFile[], label: string) => {
    const visible = visibleFiles(files);
    return (
      <>
        <div className="inst-bar">
          <div className="search">
            <Search size={15} />
            <input
              className="input"
              placeholder={`搜索${label}`}
              value={resourceQuery}
              onChange={(event) => setResourceQuery(event.target.value)}
            />
          </div>
          <div className="inst-bar-meta">
            {label === "Mod" && (
              <span
                className="inst-bar-note"
                title={gameDir ? `${gameDir}\\mods` : undefined}
              >
                实例独立目录 · 仅当前实例使用
              </span>
            )}
            <span className="inst-bar-count">
              {files.filter((file) => file.enabled).length} / {files.length} 启用
            </span>
          </div>
        </div>
        <div className="row-list">
          {visible.map((file) => (
            <div className="row pack-row" key={file.id}>
              {file.iconUrl ? (
                <img
                  className="res-file-icon"
                  src={file.iconUrl}
                  alt=""
                  loading="lazy"
                />
              ) : (
                <span className="mod-mark">{file.name.slice(0, 1).toUpperCase()}</span>
              )}
              <div className="row-main">
                <div className="row-title">
                  {file.name}
                  {file.version && <span className="badge">{file.version}</span>}
                  {!file.compatible && (
                    <span
                      className="badge warn"
                      title={
                        file.mcRequirement
                          ? `该 mod 要求 Minecraft ${file.mcRequirement}，当前实例不满足`
                          : "该 mod 的加载器与当前实例不一致，游戏启动时会被忽略"
                      }
                    >
                      {file.mcRequirement ? `需要 MC ${file.mcRequirement}` : "加载器不匹配"}
                    </span>
                  )}
                </div>
                <div className="row-sub">{file.description || dateOf(file.modified)}</div>
              </div>
              <span className="row-meta">{formatBytes(file.size)}</span>
              <Toggle
                checked={file.enabled}
                onChange={(value) => toggle(file, value)}
                label={`启用 ${file.name}`}
              />
              <button
                type="button"
                className="icon-btn"
                title="删除"
                onClick={() => removeFile(file)}
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
          {visible.length === 0 && (
            <EmptyState
              label={files.length ? `没有匹配的${label}` : `游戏目录中还没有${label}`}
              hint={files.length ? "换个关键词试试" : "把文件放进实例目录后刷新"}
            />
          )}
        </div>
      </>
    );
  };

  const tabBody = () => {
    switch (tab) {
      case "mods":
        return fileRows(resources.mods, "Mod");
      case "resourcepacks":
        return fileRows(resources.resourcepacks, "资源包");
      case "shaders":
        return fileRows(resources.shaders, "光影");
      case "datapacks":
        return fileRows(resources.datapacks, "数据包");
      case "worlds":
        return (
          <div className="row-list">
            {resources.worlds.map((world) => (
              <div className="row world-row" key={world.id}>
                <span className="mod-mark">{world.name.slice(0, 1).toUpperCase()}</span>
                <div className="row-main">
                  <div className="row-title">
                    {world.name}
                    <span className="badge">{world.mode}</span>
                  </div>
                  <div className="row-sub">最近修改 {dateOf(world.modified)}</div>
                </div>
                <span className="row-meta">{formatBytes(world.size)}</span>
                <button type="button" className="btn outline" onClick={() => open(world.path)}>
                  <FolderOpen size={14} />
                  打开
                </button>
              </div>
            ))}
            {resources.worlds.length === 0 && (
              <EmptyState
                label="游戏目录中还没有本地世界"
                hint="进入游戏创建世界后会出现在这里"
              />
            )}
          </div>
        );
      case "logs":
        return (
          <>
            <div className="inst-bar">
              <span className="inst-bar-count">游戏日志 · 最多显示 1000 行</span>
              <div className="head-actions">
                {(["latest.log", "turf-launcher.log"] as const).map((name) => (
                  <button
                    key={name}
                    type="button"
                    className={`btn ${logName === name ? "primary" : "outline"}`}
                    onClick={() => changeLog(name)}
                  >
                    {name}
                  </button>
                ))}
                <button type="button" className="btn outline" onClick={copyLogs}>
                  <CopyActionIcon copied={logsCopied} />
                  复制
                </button>
                <button
                  type="button"
                  className="btn outline"
                  onClick={() => void runAnalysis()}
                  disabled={analyzing}
                >
                  <Search size={14} />
                  {analyzing ? "分析中…" : "分析日志"}
                </button>
              </div>
            </div>
            <div className="log-view" role="log" ref={logViewRef}>
              {resources.logs.map((line, index) => (
                <span
                  key={index}
                  className={`log-line${
                    line.includes("ERROR") ? " log-error" : line.includes("WARN") ? " log-warn" : ""
                  }`}
                >
                  {line}
                </span>
              ))}
              {resources.logs.length === 0 && <div className="log-empty">还没有可读取的日志</div>}
            </div>
            <Modal
              open={analysis !== null}
              title="日志分析"
              onClose={() => setAnalysis(null)}
              width={640}
            >
              {analysis && (
                <div className="log-analysis">
                  <div className="log-analysis-meta">
                    来源 {analysis.source} · 扫描 {analysis.scanned} 行
                  </div>
                  {analysis.issues.length === 0 ? (
                    <p className="import-hint">未发现明显问题。</p>
                  ) : (
                    <div className="log-analysis-list">
                      {analysis.issues.map((issue) => (
                        <div
                          className={`log-issue ${issue.severity}`}
                          key={`${issue.title}-${issue.line}`}
                        >
                          <div className="log-issue-head">
                            <strong>{issue.title}</strong>
                            <span className={`badge ${issue.severity}`}>
                              {issue.severity === "error"
                                ? "错误"
                                : issue.severity === "warn"
                                  ? "警告"
                                  : "信息"}
                            </span>
                          </div>
                          <p>{issue.suggestion}</p>
                          <code title={issue.detail}>{issue.detail}</code>
                          <span className="log-issue-line">第 {issue.line} 行</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </Modal>
          </>
        );
      case "settings":
        return (
          <section className="inst-settings">
            <div className="inst-settings-group">
              <div className="inst-settings-title">实例信息</div>
              <div className="detail-rows">
                <div className="detail-row">
                  <span>版本</span>
                  <span>{currentId || "—"}</span>
                </div>
                <div className="detail-row">
                  <span>加载器</span>
                  <span>{current?.loader ?? "—"}</span>
                </div>
                <div className="detail-row">
                  <span>实例目录</span>
                  <span className="inst-path" title={overview?.path}>
                    {overview?.path ?? "—"}
                  </span>
                </div>
              </div>
            </div>

            <div className="inst-settings-group">
              <div className="inst-settings-title">实例设置（覆盖全局）</div>
              <div className="detail-rows">
                <div className="detail-row">
                  <span>当前生效</span>
                  <span>
                    {effective
                      ? `内存 ${effective.memoryMb} MB · Java ${effective.javaPath || "自动选择"}`
                      : "读取中…"}
                  </span>
                </div>
              </div>
              <div className="inst-isolate-row">
                <div className="inst-isolate-text">
                  <strong>资源目录</strong>
                  <span>
                    所有实例的 mod、资源包、光影、存档与配置固定存放在 versions/{currentId}；原版库与资源文件共享。
                  </span>
                </div>
                <span className="badge">独立</span>
              </div>
              <button
                type="button"
                className="btn outline"
                onClick={() => onNavigate("settings")}
              >
                全局默认在「设置」
              </button>
              <div className="inst-override">
                <label>
                  <span>内存上限（MB，留空沿用全局）</span>
                  <input
                    className="input"
                    inputMode="numeric"
                    value={overrideForm.memoryMb}
                    onChange={(event) =>
                      setOverrideForm((form) => ({ ...form, memoryMb: event.target.value }))
                    }
                    placeholder="例如 8192"
                  />
                </label>
                <label>
                  <span>Java 路径（留空沿用全局）</span>
                  <input
                    className="input"
                    value={overrideForm.javaPath}
                    onChange={(event) =>
                      setOverrideForm((form) => ({ ...form, javaPath: event.target.value }))
                    }
                    placeholder="C:\\Program Files\\Java\\...\\java.exe"
                  />
                </label>
                <label>
                  <span>额外 JVM 参数（留空沿用全局）</span>
                  <input
                    className="input"
                    value={overrideForm.javaArgs}
                    onChange={(event) =>
                      setOverrideForm((form) => ({ ...form, javaArgs: event.target.value }))
                    }
                    placeholder="-Dfoo=bar"
                  />
                </label>
                <button
                  type="button"
                  className="btn outline"
                  onClick={() => {
                    const memory = overrideForm.memoryMb.trim();
                    const parsed = memory ? Number(memory) : null;
                    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 512)) {
                      onToast("内存上限至少 512 MB");
                      return;
                    }
                    downloadApi
                      .setInstanceSettings(currentId, {
                        memoryMb: parsed,
                        javaPath: overrideForm.javaPath.trim(),
                        javaArgs: overrideForm.javaArgs.trim(),
                      })
                      .then(() => {
                        onToast("实例设置已保存，下次启动生效");
                        void downloadApi
                          .effectiveSettings(currentId)
                          .then((resolved) => setEffective(resolved))
                          .catch(() => undefined);
                      })
                      .catch((error) => onToast(errorText(error)));
                  }}
                >
                  保存实例设置
                </button>
              </div>
            </div>

            <p className="setting-note">
              全局内存与 Java 在「设置」中统一配置；账户在「账户管理」里切换；资源启用状态直接写入文件扩展名。
            </p>
            <div className="detail-actions">
              <button
                type="button"
                className="btn outline"
                disabled={!overview}
                onClick={() => overview && open(overview.path)}
              >
                <FolderOpen size={14} />
                打开目录
              </button>
              <button
                type="button"
                className="btn danger"
                disabled={!currentId}
                onClick={removeInstance}
              >
                <Trash2 size={14} />
                删除实例
              </button>
            </div>
          </section>
        );
      default:
        // 概览
        return (
          <div className="inst-overview">
            <section className="inst-block">
              <h2 className="inst-block-title">
                <Info size={15} />
                基本信息
              </h2>
              <div className="inst-facts">
                <div className="inst-fact">
                  <span>游戏版本</span>
                  <strong>{currentId || "—"}</strong>
                </div>
                <div className="inst-fact">
                  <span>加载器</span>
                  <strong>{current?.loader ?? "原版"}</strong>
                </div>
                <div className="inst-fact">
                  <span>实例大小</span>
                  <strong>{overview ? formatBytes(overview.size) : "—"}</strong>
                </div>
                <div className="inst-fact">
                  <span>最近修改</span>
                  <strong>{overview ? dateOf(overview.modified) : "—"}</strong>
                </div>
                <div className="inst-fact">
                  <span>客户端文件</span>
                  <strong>{overview?.hasJar ? "已存在" : "缺失"}</strong>
                </div>
              </div>
            </section>

            <section className="inst-block">
              <h2 className="inst-block-title">
                <Zap size={15} />
                快速操作
              </h2>
              <div className="inst-quick">
                <button
                  type="button"
                  className="btn primary"
                  disabled={launching}
                  onClick={launch}
                >
                  <ActionIcon active={launching} busy={LoaderCircle} idle={Play} />
                  启动游戏
                </button>
                <button type="button" className="btn outline" onClick={() => goTab("settings")}>
                  <Settings2 size={14} />
                  实例设置
                </button>
                <button
                  type="button"
                  className="btn outline"
                  disabled={!currentId || checking}
                  onClick={() => void checkIntegrity()}
                >
                  <ActionIcon active={checking} busy={LoaderCircle} idle={RefreshCw} />
                  检查资源完整性
                </button>
                <button
                  type="button"
                  className="btn outline"
                  disabled={!overview}
                  onClick={() => overview && open(overview.path)}
                >
                  <FolderOpen size={14} />
                  打开游戏目录
                </button>
                <button
                  type="button"
                  className="btn danger"
                  disabled={!currentId}
                  onClick={() => void removeInstance()}
                >
                  <Trash2 size={14} />
                  删除实例
                </button>
              </div>
            </section>

            <section className="inst-block">
              <h2 className="inst-block-title">
                <Layers size={15} />
                资源概况
              </h2>
              <div className="inst-facts">
                <button type="button" className="inst-fact clickable" onClick={() => goTab("mods")}>
                  <span>本地 Mod</span>
                  <strong>
                    {enabledMods} / {resources.mods.length} 启用
                  </strong>
                </button>
                <button
                  type="button"
                  className="inst-fact clickable"
                  onClick={() => goTab("resourcepacks")}
                >
                  <span>资源包</span>
                  <strong>{resources.resourcepacks.length}</strong>
                </button>
                <button
                  type="button"
                  className="inst-fact clickable"
                  onClick={() => goTab("shaders")}
                >
                  <span>光影</span>
                  <strong>{resources.shaders.length}</strong>
                </button>
                <button
                  type="button"
                  className="inst-fact clickable"
                  onClick={() => goTab("datapacks")}
                >
                  <span>数据包</span>
                  <strong>{resources.datapacks.length}</strong>
                </button>
                <button
                  type="button"
                  className="inst-fact clickable"
                  onClick={() => goTab("worlds")}
                >
                  <span>存档</span>
                  <strong>{resources.worlds.length}</strong>
                </button>
              </div>
            </section>

            <section className="inst-block">
              <h2 className="inst-block-title">
                <FolderOpen size={15} />
                目录
              </h2>
              <div className="inst-facts">
                <div className="inst-fact wide">
                  <span>游戏目录</span>
                  <strong title={gameDir}>{gameDir || "—"}</strong>
                </div>
                <div className="inst-fact wide">
                  <span>实例目录</span>
                  <strong title={overview?.path}>{overview?.path ?? "—"}</strong>
                </div>
              </div>
            </section>
          </div>
        );
    }
  };

  const enabledMods = resources.mods.filter((file) => file.enabled).length;

  const INSTANCE_FILTERS = [
    { id: "all", label: "全部" },
    { id: "vanilla", label: "原版" },
    { id: "fabric", label: "Fabric" },
    { id: "forge", label: "Forge" },
    { id: "neoforge", label: "NeoForge" },
  ];

  const TAB_GROUPS: { title: string; ids: Tab[] }[] = [
    { title: "实例", ids: ["overview", "settings"] },
    { title: "资源", ids: ["mods", "resourcepacks", "shaders", "datapacks", "worlds"] },
    { title: "其他", ids: ["logs"] },
  ];

  const tabMeta = (id: Tab) => TABS.find((entry) => entry.id === id) ?? TABS[0];

  const openEntry = (entry: InstalledVersion) => {
    setSelected(entry.id);
    setTab("overview");
    setView("detail");
  };

  const openMenu = (event: ReactMouseEvent, entry: InstalledVersion) => {
    event.preventDefault();
    setSelected(entry.id);
    setMenu({
      x: Math.min(event.clientX, window.innerWidth - 190),
      y: Math.min(event.clientY, window.innerHeight - 150),
      entry,
    });
  };

  const importDialog = packForm
    ? (() => {
        const preview = packForm.preview;
        const steps =
          preview.format === "curseforge"
            ? IMPORT_STEPS
            : IMPORT_STEPS.filter((step) => step.id !== "resolve");
        const activeStep = importProgress ? STEP_OF_PHASE[importProgress.phase] ?? "" : "";
        const activeIndex = steps.findIndex((step) => step.id === activeStep);
        const percent = importPercent(importProgress);
        const name = packForm.name.trim();
        const canStart = !packForm.busy && preview.importable;
        const eta =
          importProgress && importProgress.speed > 0 && importProgress.totalBytes > 0
            ? formatEta(
                Math.max(0, importProgress.totalBytes - importProgress.doneBytes),
                importProgress.speed
              )
            : "";

        return (
          <Modal
            open
            title="导入整合包"
            onClose={() => setPackForm(null)}
            width={600}
            closable={!packForm.busy}
          >
            <div className="import-panel">
              <div className="import-summary">
                <div className="import-summary-head">
                  <span className={`import-format ${preview.format}`}>
                    {FORMAT_LABEL[preview.format] ?? preview.format}
                  </span>
                  <strong className="import-title">{preview.name}</strong>
                </div>
                <div className="import-sub">
                  版本 {preview.version || "未声明"} · 游戏 {preview.gameVersion || "未声明"} ·
                  加载器 {preview.loader || "原版"}
                </div>
                <div className="import-facts">
                  <span>
                    <strong>{preview.files}</strong> 个清单文件
                  </span>
                  <span>
                    <strong>{preview.overrides}</strong> 个覆盖文件
                  </span>
                </div>
              </div>

              {!packForm.busy && !packForm.finished && (
                <div className="import-form">
                  <p className="import-hint">
                    将按整合包要求自动安装
                    {preview.gameVersion ? ` 游戏 ${preview.gameVersion}` : "对应游戏版本"}
                    {preview.loader ? ` 与 ${preview.loader}` : ""}
                    （已安装时直接复用），实例名 {name || "整合包"}。
                  </p>
                </div>
              )}

              {(packForm.busy || packForm.finished || !!packForm.error) && (
                <div className="import-steps">
                  {steps.map((step, index) => {
                    const state = packForm.finished
                      ? "done"
                      : packForm.error
                        ? index < activeIndex
                          ? "done"
                          : index === activeIndex
                            ? "failed"
                            : "idle"
                        : activeIndex < 0
                          ? "idle"
                          : index < activeIndex
                            ? "done"
                            : index === activeIndex
                              ? "active"
                              : "idle";
                    return (
                      <div className={`import-step ${state}`} key={step.id}>
                        <span className="import-step-mark">
                          {state === "done" ? <Check size={11} strokeWidth={2.6} /> : null}
                          {state === "active" ? (
                            <LoaderCircle size={11} className="import-spin" />
                          ) : null}
                          {state === "failed" ? "!" : null}
                          {state === "idle" ? index + 1 : null}
                        </span>
                        <div className="import-step-text">
                          <strong>{step.label}</strong>
                          <span>{step.hint}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {packForm.busy && (
                <div className="import-progress">
                  <div className="import-track">
                    <span style={{ width: `${percent}%` }} />
                  </div>
                  <div className="import-meta">
                    <strong>{Math.round(percent)}%</strong>
                    <span>
                      {importProgress
                        ? `${importProgress.doneFiles}/${importProgress.totalFiles} 个文件`
                        : "等待后端…"}
                    </span>
                    {importProgress && importProgress.totalBytes > 0 && (
                      <span>
                        {formatBytes(importProgress.doneBytes)} /{" "}
                        {formatBytes(importProgress.totalBytes)}
                      </span>
                    )}
                    {importProgress && importProgress.speed > 0 && (
                      <span>{formatSpeed(importProgress.speed)}</span>
                    )}
                    {eta && <span>剩余 {eta}</span>}
                  </div>
                  {importProgress?.message && (
                    <div className="import-current">{importProgress.message}</div>
                  )}
                </div>
              )}

              {packForm.finished && (
                <div className="import-done">
                  <span className="import-done-mark">
                    <Check size={13} strokeWidth={2.6} />
                  </span>
                  <span>导入完成，正在打开实例详情</span>
                </div>
              )}

              {packForm.error && (
                <div className="import-error">
                  <Info size={14} />
                  <span>{packForm.error}</span>
                </div>
              )}

              {!packForm.busy && !packForm.finished && (
                <>
                  {!preview.importable && (
                    <div className="import-hint">
                      {preview.requiresApiKey
                        ? "CurseForge 整合包将通过 MCIM 公共镜像导入。"
                        : "该格式只能识别，暂不支持导入。"}
                    </div>
                  )}
                </>
              )}

              <div className="import-actions">
                {packForm.finished ? (
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => setPackForm(null)}
                  >
                    完成
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn plain"
                      onClick={packForm.busy ? cancelImport : () => setPackForm(null)}
                    >
                      {packForm.busy ? "取消导入" : "关闭"}
                    </button>
                    <button
                      type="button"
                      className="btn primary"
                      disabled={!canStart}
                      onClick={runImport}
                    >
                      <ActionIcon
                        active={packForm.busy}
                        busy={LoaderCircle}
                        idle={PackagePlus}
                        done={Check}
                      />
                      {packForm.busy ? "正在导入" : "开始导入"}
                    </button>
                  </>
                )}
              </div>
            </div>
          </Modal>
        );
      })()
    : null;


  if (view === "detail" && currentId) {
    return (
      <div className="page inst-detail-page" ref={rootRef}>
        <header className="inst-detail-head">
          <button
            type="button"
            className="icon-btn inst-round"
            title="返回实例列表"
            aria-label="返回实例列表"
            onClick={() => setView("list")}
          >
            <ArrowLeft size={17} />
          </button>
          <span className="inst-detail-icon">
            <InstanceIcon
              size={48}
              version={currentId}
              iconUrl={overview?.iconUrl}
              loader={overview?.loader}
            />
          </span>
          <div className="inst-detail-title">
            <h1>{currentId}</h1>
            <p>{overview ? dateOf(overview.modified) : "—"}</p>
          </div>
          <div className="inst-detail-actions">
            <button
              type="button"
              className="icon-btn inst-round"
              title="刷新实例信息"
              aria-label="刷新实例信息"
              disabled={loading}
              onClick={refreshAll}
            >
              <ActionIcon active={loading} busy={LoaderCircle} idle={RefreshCw} />
            </button>
            <button
              type="button"
              className="btn primary inst-launch"
              disabled={launching}
              onClick={launch}
            >
              <ActionIcon active={launching} busy={LoaderCircle} idle={Play} />
              {launching ? "正在启动" : "启动游戏"}
            </button>
            <button
              type="button"
              className="icon-btn inst-round"
              title="打开实例目录"
              aria-label="打开实例目录"
              disabled={!overview}
              onClick={() => overview && open(overview.path)}
            >
              <FolderOpen size={16} />
            </button>
          </div>
        </header>


        <div className="inst-detail-body">
          <nav className="inst-vtabs" aria-label="实例分区" ref={vtabsRef}>
            <span className="inst-vtab-indicator" aria-hidden="true" />
            {TAB_GROUPS.map((group) => (
              <div className="inst-vgroup" key={group.title}>
                <span className="inst-vgroup-title">{group.title}</span>
                {group.ids.map((id) => {
                  const meta = tabMeta(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`inst-vtab${tab === id ? " on" : ""}`}
                      onClick={() => goTab(id)}
                    >
                      <meta.Icon size={14} />
                      <span>{meta.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          <div className="inst-vcontent">{tabBody()}</div>
        </div>

        {importDialog}
        {confirmDialog}
      </div>
    );
  }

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
  const launchPercent = stage?.progress ?? 0;
  const launchStatus = stage?.label || "正在启动…";

  return (
    <div className="page" ref={rootRef}>
      <header className="page-head">
        <div>
          <BackLink onBack={onBack} />
          <h1 className="page-title">
            <Layers className="page-title-icon" size={22} />
            实例管理
          </h1>
          <p className="page-sub">共 {installed.length} 个本地版本</p>
        </div>
        <div className="head-actions">
          <button type="button" className="btn outline" onClick={refreshAll} disabled={loading}>
            <RefreshCw size={15} />
            刷新
          </button>
        </div>
      </header>

      <div className="inst-toolbar">
        <div className="search">
          <Search size={15} />
          <input
            className="input"
            placeholder="搜索版本或加载器"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="inst-filters">
          {INSTANCE_FILTERS.map((filter) => {
            const count =
              filter.id === "all"
                ? installed.length
                : installed.filter((entry) =>
                    filter.id === "vanilla"
                      ? entry.loader === "原版" || entry.loader.toLowerCase() === "vanilla"
                      : entry.loader.toLowerCase() === filter.id
                  ).length;
            return (
              <button
                key={filter.id}
                type="button"
                className={`inst-filter${loaderFilter === filter.id ? " on" : ""}`}
                onClick={() => setLoaderFilter(filter.id)}
              >
                {filter.label}
                <em>{count}</em>
              </button>
            );
          })}
        </div>
        <div className="inst-toolbar-end">
          <button type="button" className="btn outline" onClick={() => void pickModpack()}>
            <PackagePlus size={15} />
            导入整合包
          </button>
          <button
            type="button"
            className="icon-btn"
            title={
              sortBy === "recent"
                ? "排序：最近修改"
                : sortBy === "name"
                  ? "排序：名称 A-Z"
                  : "排序：名称 Z-A"
            }
            onClick={() =>
              setSortBy((value) =>
                value === "recent" ? "name" : value === "name" ? "name-desc" : "recent"
              )
            }
          >
            <ArrowUpDown size={15} />
          </button>
          <div className="inst-view-switch">
            <button
              type="button"
              className={viewMode === "grid" ? "on" : ""}
              title="网格视图"
              onClick={() => setViewMode("grid")}
            >
              <LayoutGrid size={15} />
            </button>
            <button
              type="button"
              className={viewMode === "list" ? "on" : ""}
              title="列表视图"
              onClick={() => setViewMode("list")}
            >
              <List size={15} />
            </button>
          </div>
        </div>
      </div>

      {viewMode === "grid" ? (
        <div className="inst-grid">
          {filtered.map((entry) => (
            <button
              type="button"
              className="inst-tile"
              key={entry.id}
              onClick={() => openEntry(entry)}
              onContextMenu={(event) => openMenu(event, entry)}
            >
              <span className="inst-tile-top">
                <span className="inst-tile-icon">
                  <InstanceIcon
                    size={48}
                    version={entry.id}
                    iconUrl={entry.iconUrl}
                    loader={entry.loader}
                  />
                </span>
                <span className="inst-tile-name" title={entry.id}>
                  {entry.id}
                </span>
              </span>
              <span className="inst-tile-tags">
                <span className={`inst-loader${entry.loader !== "vanilla" ? " modded" : ""}`}>
                  {entry.loader}
                </span>
                {!entry.hasJar && <span className="badge warn">缺客户端</span>}
              </span>
              <span className="inst-tile-foot">
                <span>{shortDate(entry.modified)}</span>
                <span
                  className="inst-tile-launch"
                  role="button"
                  tabIndex={-1}
                  title="启动游戏"
                  onClick={(event) => {
                    event.stopPropagation();
                    launchEntry(entry);
                  }}
                >
                  <Play size={12} fill="currentColor" />
                  启动
                </span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="inst-rows">
          {filtered.map((entry) => (
            <button
              type="button"
              className="inst-row"
              key={entry.id}
              onClick={() => openEntry(entry)}
              onContextMenu={(event) => openMenu(event, entry)}
            >
              <span className="inst-row-icon">
                <InstanceIcon
                  size={40}
                  version={entry.id}
                  iconUrl={entry.iconUrl}
                  loader={entry.loader}
                />
              </span>
              <span className="inst-row-main">
                <strong>{entry.id}</strong>
                <span>
                  {entry.loader} · {shortDate(entry.modified)}
                </span>
              </span>
              {!entry.hasJar && <span className="badge warn">缺客户端</span>}
              <span
                className="inst-row-launch"
                role="button"
                tabIndex={-1}
                title="启动游戏"
                onClick={(event) => {
                  event.stopPropagation();
                  launchEntry(entry);
                }}
              >
                <Play size={13} fill="currentColor" />
              </span>
              <ChevronRight size={15} className="inst-row-go" />
            </button>
          ))}
        </div>
      )}

      {!loading && filtered.length === 0 && (
        <EmptyState
          label={installed.length ? "没有匹配的实例" : "还没有本地版本"}
          hint={installed.length ? "换个关键词或筛选条件" : "先到下载中心安装一个版本"}
        />
      )}
      {loading && <EmptyState label="正在扫描本地版本" />}

      {menu &&
        createPortal(
          <div
            className="inst-menu"
            style={{ left: menu.x, top: menu.y }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                const entry = menu.entry;
                setMenu(null);
                launchEntry(entry);
              }}
            >
              <Play size={14} />
              启动游戏
            </button>
            <button
              type="button"
              onClick={() => {
                const entry = menu.entry;
                setMenu(null);
                open(versionPath(entry.id));
              }}
            >
              <FolderOpen size={14} />
              打开版本目录
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => {
                const entry = menu.entry;
                setMenu(null);
                void removeEntry(entry);
              }}
            >
              <Trash2 size={14} />
              删除实例
            </button>
          </div>,
          document.body
        )}

      {importDialog}
      {confirmDialog}

      <LaunchProgressDialog
        open={launching}
        steps={launchSteps}
        activeStep={launchStep}
        status={launchStatus}
        percent={launchPercent}
        onCancel={cancelLaunch}
      />
    </div>
  );
}
