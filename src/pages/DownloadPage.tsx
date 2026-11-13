import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import {
  ArrowUp,
  BookOpen,
  Box,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  Database,
  Download,
  ExternalLink,
  Globe,
  Heart,
  ListChecks,
  Package,
  Palette,
  Puzzle,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sun,
  X,
} from "lucide-react";
import { BackLink } from "../components/BackLink";
import { useConfirm } from "../lib/confirm";
import { DownloadTasks, type TaskMeta } from "../components/DownloadTasks";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import { McVersionIcon } from "../components/McVersionIcon";
import { Modal } from "../components/Modal";
import { Select } from "../components/Select";
import { open } from "@tauri-apps/plugin-dialog";
import type { DownloadKind } from "../data";
import { categoryZh, projectZh } from "../lib/resource-zh";
import type { VersionGroup } from "../lib/version-block";
import {
  downloadApi,
  formatBytes,
  formatCount,
  formatRelative,
  isDesktop,
  latestFile,
  loaderLabel,
  openExternal,
  primaryFileOf,
  versionRange,
  projectDetail,
  projectVersions as loadProjectVersions,
  searchProjects,
  searchMcmodProjects,
  mergeMcmodHits,
  watchProgress,
  type InstalledVersion,
  type LauncherSettings,
  type LoaderVersion,
  type ManifestView,
  type ProjectDetail,
  type ProjectFile,
  type ProjectHit,
  type ProjectVersion,
  type ProjectZh,
  type SearchFilters,
  type SearchSort,
  type TaskProgress,
  type VersionEntry,
} from "../lib/download";

const LOADER_DISPLAY: Record<string, string> = {
  minecraft: "Minecraft",
  fabric: "Fabric",
  forge: "Forge",
  neoforge: "NeoForge",
  quilt: "Quilt",
};

const NAV: {
  title?: string;
  items: { value: DownloadKind | "tasks"; label: string; Icon: typeof Box }[];
}[] = [
  { items: [{ value: "tasks", label: "下载任务", Icon: ListChecks }] },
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

/// 任务队列只带版本号与实例名，类别与游戏版本在发起下载时登记。
const KIND_CATEGORY: Record<DownloadKind, string> = {
  game: "原版游戏",
  mod: "模组",
  modpack: "整合包",
  datapack: "数据包",
  resourcepack: "资源包",
  shader: "光影",
};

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

type VersionFilter = VersionGroup | "all";

const VERSION_FILTERS: { value: VersionFilter; label: string }[] = [
  { value: "release", label: "正式版" },
  { value: "snapshot", label: "预览版" },
  { value: "ancient", label: "远古版" },
  { value: "april", label: "愚人节版" },
  { value: "all", label: "全部版本" },
];

/// 与 Modrinth 的 `categories` facet 取值一致。
const CATEGORIES: Record<string, { value: string; label: string }[]> = {
  mod: [
    { value: "", label: "全部" },
    { value: "optimization", label: "优化" },
    { value: "technology", label: "科技" },
    { value: "magic", label: "魔法" },
    { value: "adventure", label: "冒险" },
    { value: "decoration", label: "装饰" },
    { value: "worldgen", label: "世界生成" },
    { value: "utility", label: "工具" },
    { value: "storage", label: "存储" },
    { value: "equipment", label: "装备" },
    { value: "mobs", label: "生物" },
    { value: "library", label: "前置库" },
  ],
  modpack: [
    { value: "", label: "全部" },
    { value: "adventure", label: "冒险" },
    { value: "technology", label: "科技" },
    { value: "magic", label: "魔法" },
    { value: "optimization", label: "优化" },
    { value: "kitchen-sink", label: "综合" },
    { value: "quests", label: "任务" },
    { value: "multiplayer", label: "多人" },
  ],
  resourcepack: [
    { value: "", label: "全部" },
    { value: "realistic", label: "写实" },
    { value: "simplistic", label: "简约" },
    { value: "themed", label: "主题" },
    { value: "cartoon", label: "卡通" },
    { value: "fantasy", label: "幻想" },
    { value: "medieval", label: "中世纪" },
    { value: "modern", label: "现代" },
    { value: "fonts", label: "字体" },
  ],
  shader: [
    { value: "", label: "全部" },
    { value: "realistic", label: "写实" },
    { value: "fantasy", label: "幻想" },
    { value: "cartoon", label: "卡通" },
    { value: "semi-realistic", label: "半写实" },
    { value: "vanilla-like", label: "原版风" },
  ],
  datapack: [
    { value: "", label: "全部" },
    { value: "adventure", label: "冒险" },
    { value: "technology", label: "科技" },
    { value: "utility", label: "工具" },
    { value: "worldgen", label: "世界生成" },
    { value: "mobs", label: "生物" },
  ],
};

const LOADER_FILTERS: Record<string, { value: string; label: string }[]> = {
  mod: [
    { value: "", label: "全部加载器" },
    { value: "fabric", label: "Fabric" },
    { value: "forge", label: "Forge" },
    { value: "neoforge", label: "NeoForge" },
    { value: "quilt", label: "Quilt" },
  ],
  modpack: [
    { value: "", label: "全部加载器" },
    { value: "fabric", label: "Fabric" },
    { value: "forge", label: "Forge" },
    { value: "neoforge", label: "NeoForge" },
    { value: "quilt", label: "Quilt" },
  ],
};

const SORTS: { value: SearchSort; label: string }[] = [
  { value: "relevance", label: "相关度" },
  { value: "downloads", label: "下载量" },
  { value: "follows", label: "关注数" },
  { value: "newest", label: "最新发布" },
  { value: "updated", label: "最近更新" },
];

const SIDE_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "不限" },
  { value: "required", label: "必需" },
  { value: "optional", label: "可选" },
  { value: "unsupported", label: "不支持" },
];

const PAGE_SIZE = 20;

const LOADERS: { id: string; label: string; note: string; available: boolean }[] = [
  { id: "fabric", label: "Fabric", note: "选择加载器版本后安装", available: true },
  { id: "quilt", label: "Quilt", note: "选择加载器版本后安装", available: true },
  { id: "forge", label: "Forge", note: "调用官方安装器静默安装", available: true },
  { id: "neoforge", label: "NeoForge", note: "调用官方安装器静默安装", available: true },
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

/// 下载进度优先按字节算；prepare 阶段还没有字节总量时退回文件数。
function taskPercent(task: TaskProgress) {
  if (task.totalBytes > 0) {
    return Math.min(100, Math.round((task.doneBytes / task.totalBytes) * 100));
  }
  if (task.totalFiles > 0) {
    return Math.min(100, Math.round((task.doneFiles / task.totalFiles) * 100));
  }
  return 0;
}

function joinPath(base: string, name: string) {
  return `${base.replace(/[\\/]+$/, "")}/${name}`;
}

function plainText(markdown: string) {
  // CurseForge 的描述是 HTML。手写实体表会被 &#10;、&amp;gt; 这类双重转义绕过，
  // 交给 DOMParser 解实体并剥标签，再按 markdown 规则收尾。
  const text = markdown.includes("<")
    ? (() => {
        const doc = new DOMParser().parseFromString(markdown, "text/html");
        doc.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
        doc.querySelectorAll("li").forEach((node) => node.prepend("· "));
        doc
          .querySelectorAll("p, div, li, h1, h2, h3, h4, h5, h6, tr")
          .forEach((node) => node.append("\n"));
        return doc.body.textContent ?? "";
      })()
    : markdown;

  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]*>[ \t]?/gm, "")
    .replace(/[#*_`~|]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function fileOf(version: ProjectVersion): ProjectFile | null {
  const file = primaryFileOf(version);
  if (!file) return null;
  return {
    url: file.url,
    fileName: file.fileName,
    sha1: file.sha1,
    size: file.size,
    versionNumber: version.versionNumber,
    gameVersions: version.gameVersions,
  };
}

interface DownloadPageProps {
  onToast: (message: string) => void;
  onBack: () => void;
}

const FAVORITES_KEY = "turf:favorites";

function readFavorites(): Set<string> {
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
    if (!raw) return new Set();
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return new Set();
    return new Set(list.filter((id): id is string => typeof id === "string"));
  } catch {
    return new Set();
  }
}

export function DownloadPage({ onToast, onBack }: DownloadPageProps) {
  const [kind, setKind] = useState<DownloadKind>("game");
  /// 左侧导航的「下载任务」与浏览分类共用一栏，用独立开关区分。
  const [tasksView, setTasksView] = useState(false);
  const taskMeta = useRef(new Map<string, TaskMeta>());
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [gameFilter, setGameFilter] = useState<VersionFilter>("release");
  const [gamePage, setGamePage] = useState(0);
  const [gameLimit, setGameLimit] = useState(PAGE_SIZE);
  const gameSentinelRef = useRef<HTMLDivElement>(null);
  const gameInfiniteBusy = useRef(false);
  const shownRows = useRef(0);
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState<VersionEntry | null>(null);
  const [draftId, setDraftId] = useState("");
  const [instanceName, setInstanceName] = useState("");
  const [loaderKind, setLoaderKind] = useState("vanilla");
  const [loaderVersions, setLoaderVersions] = useState<LoaderVersion[]>([]);
  const [loaderVersion, setLoaderVersion] = useState("");
  const [loaderLoading, setLoaderLoading] = useState(false);
  const [loaderBusy, setLoaderBusy] = useState(false);
  // 安装成功后的短暂确认态，避免弹窗瞬间消失让用户以为没生效。
  const [installDone, setInstallDone] = useState("");

  // 原版没有加载器条目，用 null 表示，安装时走 startInstall 而不是 installLoader。
  const loaderPick =
    loaderKind === "vanilla"
      ? null
      : { id: loaderKind, label: LOADERS.find((item) => item.id === loaderKind)?.label ?? loaderKind };

  const [settings, setSettings] = useState<LauncherSettings | null>(null);
  const [manifest, setManifest] = useState<ManifestView | null>(null);
  const [installed, setInstalled] = useState<InstalledVersion[]>([]);
  const [tasks, setTasks] = useState<TaskProgress[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");

  const [projects, setProjects] = useState<ProjectHit[]>([]);
  const [projectLoading, setProjectLoading] = useState(false);
  // 首次请求发出前 projectLoading 仍是 false，直接按空列表渲染会先闪一次「没有匹配」。
  const [projectLoaded, setProjectLoaded] = useState(false);
  const [projectError, setProjectError] = useState("");
  const [searchWarnings, setSearchWarnings] = useState<string[]>([]);
  const [projectTotal, setProjectTotal] = useState(0);
  const [projectPage, setProjectPage] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [category, setCategory] = useState("");
  const [gameVersion, setGameVersion] = useState("");
  const [loaderFilter, setLoaderFilter] = useState("");
  const [sort, setSort] = useState<SearchSort>("relevance");
  const [clientSide, setClientSide] = useState("");
  const [serverSide, setServerSide] = useState("");
  const [openSource, setOpenSource] = useState(false);
  const [listAppending, setListAppending] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const [zhMap, setZhMap] = useState<Record<string, ProjectZh>>({});
  const [favorites, setFavorites] = useState<Set<string>>(readFavorites);
  const [onlyFavorites, setOnlyFavorites] = useState(false);

  const toggleFavorite = useCallback((id: string) => {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      window.localStorage.setItem(FAVORITES_KEY, JSON.stringify([...next]));
      return next;
    });
  }, []);

  const shownProjects = useMemo(
    () => (onlyFavorites ? projects.filter((project) => favorites.has(project.id)) : projects),
    [projects, favorites, onlyFavorites]
  );

  const [detailProject, setDetailProject] = useState<ProjectHit | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [projectInfo, setProjectInfo] = useState<ProjectDetail | null>(null);
  const [projectVersions, setProjectVersions] = useState<ProjectVersion[]>([]);
  const [projectDetailLoading, setProjectDetailLoading] = useState(false);
  const [projectDetailError, setProjectDetailError] = useState("");
  const [selectedVersionId, setSelectedVersionId] = useState("");
  const [detailVersionsOpen, setDetailVersionsOpen] = useState(false);
  const [versionFilter, setVersionFilter] = useState("");
  const [expandedGroup, setExpandedGroup] = useState("");

  const detailGameOptions = useMemo(() => {
    const seen = new Set<string>();
    for (const version of projectVersions) {
      for (const game of version.gameVersions) seen.add(game);
    }
    const rank = (value: string) => value.split(".").map((part) => Number.parseInt(part, 10) || 0);
    return [...seen]
      .sort((left, right) => {
        const a = rank(left);
        const b = rank(right);
        for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
          const diff = (b[index] ?? 0) - (a[index] ?? 0);
          if (diff !== 0) return diff;
        }
        return 0;
      })
      .slice(0, 12);
  }, [projectVersions]);

  /// 详情弹层按「加载器 + 游戏版本 + 是否预览版」分组，和参考稿的手风琴一致。
  const versionGroups = useMemo(() => {
    const groups = new Map<
      string,
      { key: string; loader: string; game: string; preview: boolean; versions: ProjectVersion[] }
    >();
    for (const version of projectVersions) {
      const game = version.gameVersions[0] ?? "";
      if (versionFilter && game !== versionFilter) continue;
      const loader = version.loaders[0] ?? "通用";
      const preview = /snapshot|pre|beta|alpha|rc/i.test(version.versionNumber);
      const key = `${loader}|${game}|${preview}`;
      const group = groups.get(key) ?? { key, loader, game, preview, versions: [] };
      group.versions.push(version);
      groups.set(key, group);
    }
    const rank = (value: string) => value.split(".").map((part) => Number.parseInt(part, 10) || 0);
    const compare = (left: string, right: string) => {
      const a = rank(left);
      const b = rank(right);
      for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
        const diff = (b[index] ?? 0) - (a[index] ?? 0);
        if (diff !== 0) return diff;
      }
      return 0;
    };
    return [...groups.values()].sort((left, right) => compare(left.game, right.game));
  }, [projectVersions, versionFilter]);
  const [translation, setTranslation] = useState<{
    id: string;
    desc: string;
    body: string;
  } | null>(null);

  const [downloadTarget, setDownloadTarget] = useState<ProjectHit | null>(null);
  const [targetOpen, setTargetOpen] = useState(false);
  const [targetFile, setTargetFile] = useState<ProjectFile | null>(null);
  const [targetDir, setTargetDir] = useState("");
  const [targetLoading, setTargetLoading] = useState(false);
  const [targetError, setTargetError] = useState("");
  const [targetGame, setTargetGame] = useState("");
  const [targetLoader, setTargetLoader] = useState("");
  const [targetGames, setTargetGames] = useState<string[]>([]);
  const [targetLoaders, setTargetLoaders] = useState<string[]>([]);

  const tasksNavRef = useRef<HTMLButtonElement>(null);
  const lastPointer = useRef({ x: 0, y: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const loaderSeq = useRef(0);
  const cancelWait = useRef(false);
  /// 用户手动改过实例名后，切换加载器不再覆盖名称。
  const nameEdited = useRef(false);
  const detailRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const detailSeq = useRef(0);
  const targetSeq = useRef(0);
  const searchSeq = useRef(0);
  const loadedPages = useRef<Set<number>>(new Set());
  const animatedIds = useRef<Set<string>>(new Set());
  const infiniteBusy = useRef(false);
  const desktop = isDesktop();

  const keyword = query.trim().toLowerCase();
  const installedIds = new Set(installed.map((entry) => entry.id));
  const listMode: "paged" | "infinite" = settings?.listMode === "infinite" ? "infinite" : "paged";

  const zhOf = useCallback(
    (project: ProjectHit) => {
      const local = projectZh(project.title, project.slug);
      if (local) return local;
      const remote = zhMap[project.title];
      return remote ? { zh: remote.name, note: remote.summary } : null;
    },
    [zhMap]
  );

  /// 本地对照表没收录的资源才去 MCMOD 查，命中结果在 Rust 侧按原名缓存。
  useEffect(() => {
    if (!desktop || !projects.length) return;

    const pending = projects
      .filter((project) => !projectZh(project.title, project.slug) && !zhMap[project.title])
      .map((project) => project.title);
    if (!pending.length) return;

    let alive = true;
    downloadApi
      .lookupProjectZh(pending)
      .then((found) => {
        if (alive && Object.keys(found).length) {
          setZhMap((prev) => ({ ...prev, ...found }));
        }
      })
      .catch(() => undefined);

    return () => {
      alive = false;
    };
  }, [desktop, projects, zhMap]);

  const detailZh = detailProject ? zhOf(detailProject) : null;
  const detailNote = detailZh?.note ?? "";
  const detailDesc = projectInfo?.description ?? detailProject?.description ?? "";
  const detailBody = projectInfo?.body ? plainText(projectInfo.body).slice(0, 1400) : "";

  /// 本地对照与 MCMOD 都没有中文简介时，按设置里的翻译接口补一份译文。
  /// 译文按项目 id 归档，换项目时直接失配，不必在 effect 里清空状态。
  /// 有中文简介的项目仍会翻译英文正文，只有简介与正文都已是中文才跳过请求。
  useEffect(() => {
    if (!desktop || !detailProject) return;

    const id = detailProject.id;
    const desc = detailDesc.trim();
    const body = detailBody.slice(0, 900).trim();
    const needDesc = !detailNote && /[a-zA-Z]/.test(desc);
    const needBody = /[a-zA-Z]/.test(body);
    if (!needDesc && !needBody) return;

    let alive = true;
    const apply = (patch: { desc?: string; body?: string }) => {
      if (!alive) return;
      setTranslation((prev) => {
        const base = prev?.id === id ? prev : { id, desc: "", body: "" };
        return { ...base, ...patch };
      });
    };

    if (needDesc) {
      downloadApi
        .translateText(desc)
        .then((text) => apply({ desc: text }))
        .catch(() => undefined);
    }
    if (needBody) {
      downloadApi
        .translateText(body)
        .then((text) => apply({ body: text }))
        .catch(() => undefined);
    }

    return () => {
      alive = false;
    };
  }, [desktop, detailProject, detailNote, detailDesc, detailBody, settings?.translateApi]);

  const translatedDesc =
    translation && translation.id === detailProject?.id ? translation.desc : "";
  const translatedBody =
    translation && translation.id === detailProject?.id ? translation.body : "";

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
      if (payload.phase === "done") {
        refreshInstalled();
        onToast(`${payload.instanceId || payload.versionId} 下载完成，可在实例管理中启动`);
      }
      if (payload.phase === "error") {
        // 后台失败必须让用户看到，否则弹窗一关就完全没反馈。
        onToast(`下载失败：${payload.error || payload.message || "未知错误"}`);
      }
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

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || kind === "game") return;

    const fresh = Array.from(root.querySelectorAll<HTMLElement>(".download-row")).filter((row) => {
      const id = row.dataset.projectId ?? "";
      if (!id || animatedIds.current.has(id)) return false;
      animatedIds.current.add(id);
      return true;
    });
    if (!fresh.length) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        fresh,
        { y: 10, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.3, stagger: 0.04, ease: "power3.out" }
      );
    }, root);

    return () => ctx.revert();
  }, [kind, projects]);

  useLayoutEffect(() => {
    const root = detailRef.current;
    if (!root || projectVersions.length === 0) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        ".project-version",
        { y: 6, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.24, stagger: 0.03, ease: "power3.out" }
      );
    }, root);

    return () => ctx.revert();
  }, [projectVersions]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || kind === "game") return;

    const pager = root.querySelector(".dl-pager");
    const note = root.querySelector(".dl-list-note");
    const target = pager ?? note;
    if (!target) return;

    const tween = gsap.fromTo(
      target,
      { y: 8, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.26, ease: "power2.out" }
    );

    return () => {
      tween.kill();
    };
  }, [kind, projectPage, projectTotal, projects.length, listMode, listAppending]);

  const loadProjects = useCallback(
    async (page: number, append: boolean) => {
      if (kind === "game") return;

      if (!append) loadedPages.current.clear();
      if (loadedPages.current.has(page)) return;
      loadedPages.current.add(page);

      const request = ++searchSeq.current;
      if (append) setListAppending(true);
      else setProjectLoading(true);
      setProjectError("");

      const filters: SearchFilters = {
        category: category || undefined,
        gameVersion: gameVersion || undefined,
        loader: loaderFilter || undefined,
        clientSide: clientSide || undefined,
        serverSide: serverSide || undefined,
        openSource: openSource || undefined,
        sort,
        offset: page * PAGE_SIZE,
        limit: PAGE_SIZE,
      };

      try {
        const result = await searchProjects(kind, query, filters);
        if (request !== searchSeq.current) return;

        setProjectTotal(result.totalHits);
        setSearchWarnings(Array.isArray(result.warnings) ? result.warnings : []);
        setProjects((prev) => {
          if (!append) return result.hits ?? [];
          const seen = new Set(prev.map((project) => project.id));
          return [...prev, ...(result.hits ?? []).filter((project) => !seen.has(project.id))];
        });
      } catch (error) {
        loadedPages.current.delete(page);
        if (request !== searchSeq.current) return;
        setProjectError(errorText(error));
        if (!append) setProjects([]);
      } finally {
        if (request === searchSeq.current) {
          setProjectLoading(false);
          setListAppending(false);
          if (!append) setProjectLoaded(true);
        }
      }

      // 百科条目独立于主搜索：主列表先渲染，MCMOD 结果稍后并入。
      // 即使 Modrinth / CurseForge 都失败，百科条目仍然会显示。
      if (!append && page === 0 && !onlyFavorites) {
        void searchMcmodProjects(kind, query).then((extra) => {
          if (request !== searchSeq.current || extra.length === 0) return;
          setProjects((prev) => mergeMcmodHits(prev, extra));
        });
      }
    },
    [
      kind,
      query,
      category,
      gameVersion,
      loaderFilter,
      clientSide,
      serverSide,
      openSource,
      sort,
      onlyFavorites,
    ]
  );

  useEffect(() => {
    if (kind === "game") return;
    let alive = true;

    const timer = window.setTimeout(() => {
      if (!alive) return;
      setProjectPage(0);
      void loadProjects(0, false);
    }, 320);

    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [kind, query, category, gameVersion, loaderFilter, clientSide, serverSide, openSource, sort, loadProjects]);

  useEffect(() => {
    rootRef.current?.closest<HTMLElement>(".main")?.scrollTo({ top: 0 });
  }, [kind, category, gameVersion, loaderFilter, clientSide, serverSide, openSource, sort]);

  useEffect(() => {
    animatedIds.current.clear();
  }, [kind, query, category, gameVersion, loaderFilter, clientSide, serverSide, openSource, sort]);

  useEffect(() => {
    const host = rootRef.current?.closest<HTMLElement>(".main");
    if (!host) return;

    const onScroll = () => setShowTop(host.scrollTop > 480);
    onScroll();
    host.addEventListener("scroll", onScroll, { passive: true });
    return () => host.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (listMode !== "infinite" || kind === "game") return;

    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const hasMore = projects.length < projectTotal;
    if (!hasMore || projectLoading || listAppending) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        if (infiniteBusy.current) return;
        infiniteBusy.current = true;
        const next = projectPage + 1;
        setProjectPage(next);
        void loadProjects(next, true).finally(() => {
          infiniteBusy.current = false;
        });
      },
      { rootMargin: "120px" }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    listMode,
    kind,
    projects.length,
    projectTotal,
    projectLoading,
    listAppending,
    projectPage,
    loadProjects,
  ]);

  useLayoutEffect(() => {
    const card = filterRef.current;
    if (!card || !filtersOpen) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        ".dl-filter-pop",
        { opacity: 0, y: -6 },
        { opacity: 1, y: 0, duration: 0.2, ease: "power2.out" }
      );
      gsap.fromTo(
        ".dl-filter-pop .dl-chip",
        { y: 5, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.2, stagger: 0.012, ease: "power2.out" }
      );
    }, card);

    return () => ctx.revert();
  }, [filtersOpen]);

  const loaded = kind !== "game" || manifest !== null;

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !loaded) return;

    const ctx = gsap.context(() => {
      gsap.from(".dl-search-card", {
        y: 10,
        opacity: 0,
        duration: 0.32,
        ease: "power3.out",
      });
    }, root);

    return () => ctx.revert();
  }, [loaded]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const rows = Array.from(root.querySelectorAll<HTMLElement>(".dl-ver-tile"));
    const fresh = rows.slice(shownRows.current);
    shownRows.current = rows.length;
    if (fresh.length === 0) return;

    const tween = gsap.fromTo(
      fresh,
      { y: 6, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.24, stagger: 0.02, ease: "power2.out" }
    );

    return () => {
      tween.kill();
    };
  }, [gameFilter, gamePage, gameLimit, query]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        ".dl-nav",
        { x: -8, opacity: 0 },
        { x: 0, opacity: 1, duration: 0.3, ease: "power2.out" }
      );
    }, root);

    return () => ctx.revert();
  }, []);

  const versions: VersionEntry[] = manifest?.versions ?? [];
  const searched = versions.filter(
    (version) => !keyword || version.id.toLowerCase().includes(keyword)
  );
  const filteredVersions = searched.filter(
    (version) => gameFilter === "all" || groupOf(version) === gameFilter
  );
  const gameTotal = filteredVersions.length;
  const shownVersions =
    listMode === "infinite"
      ? filteredVersions.slice(0, gameLimit)
      : filteredVersions.slice(gamePage * PAGE_SIZE, (gamePage + 1) * PAGE_SIZE);

  useEffect(() => {
    if (listMode !== "infinite" || kind !== "game" || detail) return;

    const sentinel = gameSentinelRef.current;
    if (!sentinel) return;
    if (gameLimit >= filteredVersions.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        if (gameInfiniteBusy.current) return;
        gameInfiniteBusy.current = true;
        setGameLimit((prev) => prev + PAGE_SIZE);
        requestAnimationFrame(() => {
          gameInfiniteBusy.current = false;
        });
      },
      { rootMargin: "120px" }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [listMode, kind, detail, gameLimit, filteredVersions.length]);

  const versionOptions = useMemo(() => {
    const options = [{ value: "", label: "全部版本" }];
    const seen = new Set<string>();
    for (const version of manifest?.versions ?? []) {
      if (groupOf(version) !== "release" || seen.has(version.id)) continue;
      seen.add(version.id);
      options.push({ value: version.id, label: version.id });
    }
    return options;
  }, [manifest]);

  const releaseVersions = useMemo(
    () => (manifest?.versions ?? []).filter((version) => groupOf(version) === "release"),
    [manifest]
  );

  const detailGameVersions = useMemo(() => {
    const raw = projectInfo?.gameVersions ?? detailProject?.gameVersions ?? [];
    if (raw.length === 0) return [];

    const set = new Set(raw);
    const ordered = releaseVersions
      .filter((version) => set.has(version.id))
      .map((version) => version.id);
    const orderedSet = new Set(ordered);
    return [...ordered, ...raw.filter((id) => !orderedSet.has(id))];
  }, [projectInfo, detailProject, releaseVersions]);

  const taskOf = (id: string) => tasks.find((task) => task.taskId === id);

  const renderVersionCard = (version: VersionEntry) => {
    const group = groupOf(version);

    return (
      <article
        className={`dl-ver-tile${version.id === manifest?.latestRelease ? " latest" : ""}`}
        key={version.id}
        role="button"
        tabIndex={0}
        onClick={() => openDetail(version)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openDetail(version);
          }
        }}
      >
        <span className="dl-ver-icon">
          <McVersionIcon size={38} group={group} />
        </span>

        <div className="dl-ver-info">
          <div className="dl-ver-top">
            <strong>{version.id}</strong>
            {version.id === manifest?.latestRelease && (
              <span className="dl-ver-latest">最新</span>
            )}
          </div>
          <div className="dl-ver-bottom">
            {group !== "release" && (
              <span className={`dl-ver-kind ${group}`}>{version.kind}</span>
            )}
            <span className="dl-ver-date">{dateOf(version.releaseTime)}</span>
            {installState(version.id)}
          </div>
        </div>

        <ChevronRight size={15} className="dl-ver-go" />
      </article>
    );
  };

  const flyToTasks = useCallback(() => {
    const target = tasksNavRef.current;
    if (!target) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.fromTo(target, { scale: 1 }, { scale: 1.06, duration: 0.14, yoyo: true, repeat: 1 });
      return;
    }
    const rect = target.getBoundingClientRect();
    const origin = lastPointer.current;
    const startX = (origin.x || window.innerWidth / 2) - 13;
    const startY = (origin.y || window.innerHeight / 2) - 13;
    const endX = rect.left + rect.width / 2 - 13;
    const endY = rect.top + rect.height / 2 - 13;
    const node = document.createElement("span");
    node.className = "dl-fly-icon";
    node.setAttribute("aria-hidden", "true");
    node.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
    document.body.appendChild(node);
    gsap.set(node, { x: startX, y: startY, scale: 1, opacity: 1 });
    gsap.to(node, {
      x: endX,
      y: endY,
      scale: 0.35,
      opacity: 0.15,
      duration: 0.62,
      ease: "power3.inOut",
      onComplete: () => {
        node.remove();
        gsap.fromTo(
          target,
          { scale: 1 },
          {
            scale: 1.06,
            duration: 0.14,
            yoyo: true,
            repeat: 1,
            ease: "power2.out",
            clearProps: "scale",
          },
        );
      },
    });
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const button = event.target instanceof Element ? event.target.closest("button") : null;
      if (!button || !/(下载|安装)/.test(button.textContent ?? "")) return;
      lastPointer.current = { x: event.clientX, y: event.clientY };
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  const startInstall = async (versionId: string, name: string) => {
    try {
      await downloadApi.start(versionId, name || undefined, settings?.isolated ?? true);
      taskMeta.current.set(name || versionId, {
        title: `安装 ${name || versionId}`,
        category: "原版游戏",
        gameVersion: versionId,
        createdAt: Date.now(),
        iconUrl: "",
      });
      onToast(`已加入下载队列：${name || versionId}`);
      flyToTasks();
      return true;
    } catch (error) {
      onToast(errorText(error));
      return false;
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
    nameEdited.current = false;
    setLoaderKind("vanilla");
    setLoaderVersions([]);
    setLoaderVersion("");
    setInstallDone("");
  };

  const loadLoaderVersions = async (id: string, gameVersion: string) => {
    const label = LOADERS.find((loader) => loader.id === id)?.label ?? id;
    // 连续切换加载器时只认最后一次请求，避免旧响应覆盖新选择。
    const seq = ++loaderSeq.current;
    setLoaderVersions([]);
    setLoaderVersion("");
    setLoaderLoading(true);
    try {
      const list = await downloadApi.listLoaderVersions(id, gameVersion.trim() || undefined);
      if (seq !== loaderSeq.current) return;
      if (!list.length) {
        onToast(
          gameVersion.trim()
            ? `${label} 没有匹配 ${gameVersion.trim()} 的版本`
            : `${label} 没有可安装的版本`
        );
        return;
      }
      const recommended = list.find((entry) => entry.stable);
      // 推荐版本置顶，其余保持接口返回的顺序（通常是最新在前）。
      const ordered = recommended
        ? [recommended, ...list.filter((entry) => entry !== recommended)]
        : list;
      setLoaderVersions(ordered);
      const picked = recommended?.version ?? list[0]?.version ?? "";
      setLoaderVersion(picked);
      // 名称没被手动改过时，自动追加加载器名与版本：1.21.11-fabric-0.16.10
      if (!nameEdited.current && picked) {
        setInstanceName(nextInstanceName(`${gameVersion}-${id}-${picked}`));
      }
    } catch (error) {
      if (seq === loaderSeq.current) onToast(errorText(error));
    } finally {
      if (seq === loaderSeq.current) setLoaderLoading(false);
    }
  };

  const autoName = (loader: string, version?: string) => {
    if (loader === "vanilla") return nextInstanceName(draftId);
    return nextInstanceName(version ? `${draftId}-${loader}-${version}` : `${draftId}-${loader}`);
  };

  const pickLoader = (id: string) => {
    setLoaderKind(id);
    if (id === "vanilla") {
      setLoaderVersions([]);
      setLoaderVersion("");
      if (!nameEdited.current) setInstanceName(autoName("vanilla"));
      return;
    }
    if (!nameEdited.current) setInstanceName(autoName(id));
    void loadLoaderVersions(id, draftId);
  };

  // 加载器只能叠加在已安装的原版上，缺基础版本时先把原版下载完再装加载器，
  // 否则用户要在两个入口之间手动跑两遍。
  const ensureBaseInstalled = async (gameVersion: string) => {
    const hasBase = async () =>
      (await downloadApi.listInstalled()).some((entry) => entry.id === gameVersion);
    if (await hasBase()) return;

    onToast(`正在下载 ${gameVersion} 原版，完成后自动安装加载器`);
    // 基础原版是所有实例共享的，不隔离。
    await downloadApi.start(gameVersion, gameVersion, false);
    flyToTasks();

    // 最多等 15 分钟；用户可在弹窗里点「取消等待」提前结束，原版下载会留在队列里继续。
    const deadline = Date.now() + 15 * 60 * 1000;
    while (Date.now() < deadline) {
      if (cancelWait.current) {
        throw new Error("已取消等待，原版仍在下载队列中继续下载");
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (await hasBase()) {
        refreshInstalled();
        return;
      }
      const tasks = await downloadApi.listTasks();
      const task = tasks.find((item) => item.versionId === gameVersion);
      if (!task) {
        if (await hasBase()) {
          refreshInstalled();
          return;
        }
        throw new Error(`${gameVersion} 原版没有下载完成，请到下载队列查看`);
      }
      if (task.error) throw new Error(task.error);
      if (task.phase === "cancelled") {
        throw new Error(`${gameVersion} 原版下载已取消`);
      }
    }
    throw new Error(`${gameVersion} 原版下载超时，请到下载队列查看进度`);
  };

  const installLoader = async () => {
    if (!loaderPick || !loaderVersion) return;
    const gameVersion = draftId.trim();
    if (!gameVersion) {
      onToast("请先选择游戏版本");
      return;
    }
    cancelWait.current = false;
    setLoaderBusy(true);
    try {
      await ensureBaseInstalled(gameVersion);
      if (cancelWait.current) {
        throw new Error("已取消安装");
      }
      const name = instanceName.trim();
      const versionId = await downloadApi.installLoader(
        loaderPick.id,
        gameVersion,
        loaderVersion,
        name || undefined,
        settings?.isolated ?? true
      );
      onToast(`已创建实例：${versionId}`);
      refreshInstalled();
      setInstallDone(`已创建实例：${versionId}`);
      window.setTimeout(() => {
        setInstallDone("");
        setLoaderKind("vanilla");
        setDetail(null);
      }, 1200);
    } catch (error) {
      onToast(errorText(error));
    } finally {
      cancelWait.current = false;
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
    const started = await startInstall(versionId, name);
    if (started) {
      // 队列弹窗已展示详细进度，收起详情弹窗避免两层遮罩叠加。
      setDetail(null);
    }
  };

  const handlePause = (taskId: string) => {
    downloadApi.pause(taskId).catch((error) => onToast(errorText(error)));
  };

  const handleResume = (taskId: string) => {
    downloadApi.resume(taskId).catch((error) => onToast(errorText(error)));
  };

  const handleCancel = (taskId: string) => {
    void confirm({
      title: "取消下载",
      message: "取消后任务会从队列移除，已下载的文件保留在磁盘上。",
      confirmLabel: "取消任务",
      cancelLabel: "继续下载",
      danger: true,
    }).then((ok) => {
      if (ok) downloadApi.cancel(taskId).catch((error) => onToast(errorText(error)));
    });
  };

  const handleClear = () => {
    downloadApi
      .clearFinished()
      .then(() => setTasks((prev) => prev.filter((task) => !["done", "error", "cancelled"].includes(task.phase))))
      .catch((error) => onToast(errorText(error)));
  };

  const openProjectDetail = async (project: ProjectHit) => {
    const request = ++detailSeq.current;
    setDetailProject(project);
    setDetailOpen(true);
    setProjectInfo(null);
    setProjectVersions([]);
    setSelectedVersionId("");
    setVersionFilter("");
    setExpandedGroup("");
    setProjectDetailError("");

    // MCMOD 是百科条目：没有接口详情与可下载文件，直接用搜索结果里的字段渲染。
    if (project.source === "mcmod") {
      setProjectDetailLoading(false);
      setProjectInfo({
        id: project.id,
        title: project.title,
        description: project.description,
        body: project.description,
        categories: project.categories,
        downloads: 0,
        followers: 0,
        iconUrl: "",
        sourceUrl: project.pageUrl,
        issuesUrl: "",
        gameVersions: [],
        loaders: [],
        updated: "",
      });
      return;
    }

    setProjectDetailLoading(true);

    try {
      const [info, versions] = await Promise.all([
        projectDetail(project),
        loadProjectVersions(project),
      ]);
      if (request !== detailSeq.current) return;
      setProjectInfo(info);
      setProjectVersions(versions);
      setSelectedVersionId(versions[0]?.id ?? "");
    } catch (error) {
      if (request === detailSeq.current) setProjectDetailError(errorText(error));
    } finally {
      if (request === detailSeq.current) setProjectDetailLoading(false);
    }
  };

  const closeProjectDetail = () => {
    detailSeq.current += 1;
    setDetailOpen(false);
  };

  const openDownloadTarget = async (project: ProjectHit, version: ProjectVersion | null) => {
    if (!desktop) {
      onToast("资源下载需在桌面窗口中运行");
      return;
    }

    const request = ++targetSeq.current;
    setDownloadTarget(project);
    setTargetOpen(true);
    setTargetDir(settings ? joinPath(settings.gameDir, KIND_DIR[kind]) : "");
    setTargetError("");
    setTargetFile(null);
    setTargetLoading(true);
    setTargetGame("");
    setTargetLoader("");
    setTargetGames([]);
    setTargetLoaders([]);

    try {
      let gamesSource = project.gameVersions;
      let loadersSource: string[] = [];
      try {
        const info = await projectDetail(project);
        if (info.gameVersions.length) gamesSource = info.gameVersions;
        if (info.loaders.length) loadersSource = info.loaders;
      } catch {
        // 详情接口超时不阻断下载，退回搜索结果自带的版本标签
      }
      if (request !== targetSeq.current) return;

      // 正式版排在快照前面，默认值取第一个正式版，避免默认选到 26w14a 这类快照。
      const isRelease = (id: string) => /^\d+(\.\d+)*$/.test(id);
      const games = gamesSource.slice().sort((a, b) => {
        const releaseA = isRelease(a);
        const releaseB = isRelease(b);
        if (releaseA !== releaseB) return releaseA ? -1 : 1;
        return b.localeCompare(a, "en", { numeric: true });
      });
      setTargetGames(games);
      setTargetLoaders(loadersSource);

      if (version) {
        const file = fileOf(version);
        setTargetGame(version.gameVersions[0] ?? games[0] ?? "");
        setTargetLoader(version.loaders[0] ?? loadersSource[0] ?? "");
        setTargetFile(file);
        if (!file) setTargetError("该版本没有可下载文件");
        return;
      }

      const game = games[0] ?? "";
      const loader = loadersSource[0] ?? "";
      setTargetGame(game);
      setTargetLoader(loader);
      const latest = await latestFile(project, game || undefined, loader || undefined);
      if (request === targetSeq.current) setTargetFile(latest);
    } catch (error) {
      if (request === targetSeq.current) setTargetError(errorText(error));
    } finally {
      if (request === targetSeq.current) setTargetLoading(false);
    }
  };

  const resolveTargetFile = async (game: string, loader: string) => {
    const project = downloadTarget;
    if (!project) return;
    const request = ++targetSeq.current;
    setTargetLoading(true);
    setTargetError("");
    try {
      const file = await latestFile(project, game || undefined, loader || undefined);
      if (request === targetSeq.current) setTargetFile(file);
    } catch (error) {
      if (request === targetSeq.current) {
        setTargetFile(null);
        setTargetError(errorText(error));
      }
    } finally {
      if (request === targetSeq.current) setTargetLoading(false);
    }
  };

  const pickTargetGame = (value: string) => {
    setTargetGame(value);
    void resolveTargetFile(value, targetLoader);
  };

  const pickTargetLoader = (value: string) => {
    setTargetLoader(value);
    void resolveTargetFile(targetGame, value);
  };

  const closeDownloadTarget = () => {
    targetSeq.current += 1;
    setTargetOpen(false);
    setTargetLoading(false);
  };

  const pickTargetDir = async () => {
    if (!desktop) return;
    const picked = await open({
      directory: true,
      multiple: false,
      title: "选择下载文件夹",
      defaultPath: targetDir || undefined,
    });
    if (typeof picked === "string") setTargetDir(picked);
  };

  const confirmDownload = async () => {
    if (!downloadTarget || !targetFile) return;
    if (!targetDir.trim()) {
      onToast("请选择下载文件夹");
      return;
    }

    const label = `${downloadTarget.title} ${targetFile.versionNumber}`;
    try {
      await downloadApi.startFile({
        taskId: `res:${downloadTarget.id}`,
        label,
        url: targetFile.url,
        destDir: targetDir,
        fileName: targetFile.fileName,
        sha1: targetFile.sha1,
        size: targetFile.size,
      });
      taskMeta.current.set(label, {
        title: `安装 ${zhOf(downloadTarget)?.zh ?? downloadTarget.title}`,
        category: KIND_CATEGORY[kind],
        gameVersion: gameVersion.trim(),
        createdAt: Date.now(),
        iconUrl: downloadTarget.iconUrl,
      });
      onToast(`已加入下载队列：${zhOf(downloadTarget)?.zh ?? downloadTarget.title}`);
      closeDownloadTarget();
      closeProjectDetail();
      flyToTasks();
    } catch (error) {
      onToast(errorText(error));
    }
  };

  const taskState = (versionId: string) => {
    const task = taskOf(versionId);
    const busy =
      task?.phase === "prepare" || task?.phase === "download" || task?.phase === "natives";
    const percent =
      task && task.totalBytes > 0 ? Math.round((task.doneBytes / task.totalBytes) * 100) : 0;
    return { task, busy, percent };
  };

  const installState = (versionId: string) => {
    const { task, busy, percent } = taskState(versionId);
    if (busy) {
      const preparing = task?.phase === "prepare" && (task?.totalBytes ?? 0) === 0;
      return <span className="dl-version-state busy">{preparing ? "准备" : `${percent}%`}</span>;
    }
    if (task?.phase === "paused") return <span className="dl-version-state">已暂停</span>;
    if (task?.phase === "error") return <span className="dl-version-state error">失败</span>;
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
            onClick={() => {
              if (kind === "game") {
                void loadManifest(true);
                refreshInstalled();
                return;
              }
              setProjectPage(0);
              void loadProjects(0, false);
            }}
            disabled={!desktop || loading || projectLoading}
          >
            <RefreshCw size={15} className={loading || projectLoading ? "spin" : undefined} />
            刷新
          </button>
        </div>
      </header>

      <div className="dl-layout">
        <nav className="dl-nav" aria-label="下载分类">
          {NAV.map((section, index) => (
            <div className="dl-nav-group" key={section.title ?? `section-${index}`}>
              {section.title && <div className="dl-nav-title">{section.title}</div>}
              {section.items.map(({ value, label, Icon }) => {
                const active = value === "tasks" ? tasksView : !tasksView && kind === value;
                return (
                  <button
                    key={value}
                    ref={value === "tasks" ? tasksNavRef : undefined}
                    type="button"
                    className={`dl-nav-item${active ? " on" : ""}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => {
                      if (value === "tasks") {
                        setTasksView(true);
                        setDetail(null);
                        return;
                      }
                      setTasksView(false);
                      setKind(value);
                      setQuery("");
                      setDetail(null);
                      setProjects([]);
                      setProjectLoaded(false);
                      setProjectPage(0);
                      setProjectTotal(0);
                      setCategory("");
                      setGameVersion("");
                      setLoaderFilter("");
                    }}
                  >
                    <Icon size={15} strokeWidth={1.7} />
                    {label}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className={`dl-body${tasksView ? " is-tasks" : ""}`}>
          {tasksView && (
            <DownloadTasks
              tasks={tasks}
              metaOf={(task) =>
                taskMeta.current.get(task.taskId) ?? taskMeta.current.get(task.instanceId)
              }
              onPause={handlePause}
              onResume={handleResume}
              onCancel={handleCancel}
              onClear={handleClear}
            />
          )}
          {kind !== "game" && !detail && (
            <div className="dl-search-card" ref={filterRef}>
              <div className="dl-search-row">
                <div className="search dl-search-input">
                  <Search size={15} />
                  <input
                    className="input"
                    placeholder="搜索资源、关键词（支持中文）"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className={`dl-search-btn${filtersOpen ? " on" : ""}`}
                  aria-expanded={filtersOpen}
                  aria-label="展开筛选"
                  onClick={() => setFiltersOpen((value) => !value)}
                >
                  <SlidersHorizontal size={16} />
                </button>
                <button
                  type="button"
                  className={`dl-search-btn${onlyFavorites ? " on" : ""}`}
                  aria-pressed={onlyFavorites}
                  aria-label="只看收藏"
                  title={`只看收藏（${favorites.size}）`}
                  onClick={() => setOnlyFavorites((value) => !value)}
                >
                  <Heart size={16} fill={onlyFavorites ? "currentColor" : "none"} />
                </button>
                <button
                  type="button"
                  className={`dl-search-btn${filtersOpen ? " on" : ""}`}
                  aria-label={filtersOpen ? "收起筛选" : "展开筛选"}
                  onClick={() => setFiltersOpen((value) => !value)}
                >
                  <ChevronDown
                    size={16}
                    style={{
                      transform: filtersOpen ? "rotate(180deg)" : "none",
                      transition: "transform 0.2s ease",
                    }}
                  />
                </button>
              </div>

              {filtersOpen && (
                <div className="dl-filter-pop">
                  <div className="dl-filter-group">
                    <span className="dl-filter-title">资源分类</span>
                    <div className="dl-chip-list">
                      {(CATEGORIES[kind] ?? CATEGORIES.mod).map((item) => (
                        <button
                          key={item.value || "all"}
                          type="button"
                          className={`dl-chip${category === item.value ? " on" : ""}`}
                          onClick={() => setCategory(item.value)}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="dl-filter-row">
                    <label className="dl-filter-field">
                      <span className="dl-filter-title">排序方式</span>
                      <Select
                        value={sort}
                        options={SORTS}
                        onChange={(next) => setSort(next as SearchSort)}
                        ariaLabel="排序方式"
                      />
                    </label>

                    <label className="dl-filter-field">
                      <span className="dl-filter-title">游戏版本</span>
                      <Select
                        value={gameVersion}
                        options={versionOptions}
                        onChange={setGameVersion}
                        ariaLabel="游戏版本"
                      />
                    </label>

                    {LOADER_FILTERS[kind] && (
                      <label className="dl-filter-field">
                        <span className="dl-filter-title">加载器</span>
                        <Select
                          value={loaderFilter}
                          options={LOADER_FILTERS[kind]}
                          onChange={setLoaderFilter}
                          ariaLabel="加载器"
                        />
                      </label>
                    )}
                  </div>

                  <div className="dl-filter-row">
                    <label className="dl-filter-field">
                      <span className="dl-filter-title">客户端</span>
                      <Select
                        value={clientSide}
                        options={SIDE_FILTERS}
                        onChange={setClientSide}
                        ariaLabel="客户端支持"
                      />
                    </label>

                    <label className="dl-filter-field">
                      <span className="dl-filter-title">服务端</span>
                      <Select
                        value={serverSide}
                        options={SIDE_FILTERS}
                        onChange={setServerSide}
                        ariaLabel="服务端支持"
                      />
                    </label>

                    <div className="dl-filter-field">
                      <span className="dl-filter-title">其他</span>
                      <button
                        type="button"
                        className={`dl-chip${openSource ? " on" : ""}`}
                        aria-pressed={openSource}
                        onClick={() => setOpenSource((value) => !value)}
                      >
                        仅开源
                      </button>
                    </div>
                  </div>

                  <div className="dl-filter-foot">
                    <button
                      type="button"
                      className="btn plain"
                      onClick={() => {
                        setCategory("");
                        setGameVersion("");
                        setLoaderFilter("");
                        setClientSide("");
                        setServerSide("");
                        setOpenSource(false);
                        setSort("relevance");
                      }}
                    >
                      重置筛选
                    </button>
                    <button type="button" className="btn outline" onClick={() => setFiltersOpen(false)}>
                      收起
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {kind === "game" && (
            <div className="dl-search-card">
              <div className="dl-search-row">
                <div className="search dl-search-input">
                  <Search size={15} />
                  <input
                    className="input"
                    placeholder="搜索版本号"
                    value={query}
                    onChange={(event) => {
                      shownRows.current = 0;
                      setGamePage(0);
                      setGameLimit(PAGE_SIZE);
                      setQuery(event.target.value);
                    }}
                  />
                </div>
                <Select
                  value={gameFilter}
                  options={VERSION_FILTERS}
                  onChange={(value) => {
                    shownRows.current = 0;
                    setGamePage(0);
                    setGameLimit(PAGE_SIZE);
                    setGameFilter(value as VersionFilter);
                  }}
                  ariaLabel="版本类型"
                  triggerClassName="dl-version-filter"
                />
              </div>
            </div>
          )}

          {kind === "game" ? (
            <>
              {!desktop && (
                <EmptyState label="下载功能需在桌面窗口中运行" hint="请从桌面应用打开" />
              )}
              {desktop && loading && !manifest && (
                <LoadingState label="正在获取版本清单" hint="从下载源读取 Minecraft 版本列表" />
              )}
              {desktop && loadError && !manifest && (
                <ErrorState message={loadError} onRetry={() => loadManifest(true)} />
              )}

              {manifest && (
                <>
                  <div className="dl-version-list">
                    {shownVersions.map(renderVersionCard)}

                    {gameTotal === 0 && (
                      <EmptyState label={KIND_EMPTY.game} hint="换个关键词或版本类型试试" />
                    )}
                  </div>

                  {listMode === "infinite" && gameTotal > 0 && (
                    <>
                      {gameLimit < gameTotal && (
                        <div className="dl-sentinel" ref={gameSentinelRef} />
                      )}
                      {gameLimit >= gameTotal && (
                        <div className="dl-list-note">已加载全部 {gameTotal} 个版本</div>
                      )}
                    </>
                  )}

                  {listMode === "paged" && gameTotal > PAGE_SIZE && (
                    <div className="dl-pager">
                      <button
                        type="button"
                        className="dl-pager-btn"
                        title="第一页"
                        aria-label="第一页"
                        disabled={gamePage === 0}
                        onClick={() => setGamePage(0)}
                      >
                        <ChevronsLeft size={15} />
                      </button>
                      <button
                        type="button"
                        className="dl-pager-btn"
                        title="上一页"
                        aria-label="上一页"
                        disabled={gamePage === 0}
                        onClick={() => setGamePage((prev) => Math.max(0, prev - 1))}
                      >
                        <ChevronLeft size={15} />
                      </button>
                      <span className="dl-pager-current">{gamePage + 1}</span>
                      <button
                        type="button"
                        className="dl-pager-btn"
                        title="下一页"
                        aria-label="下一页"
                        disabled={(gamePage + 1) * PAGE_SIZE >= gameTotal}
                        onClick={() => setGamePage((prev) => prev + 1)}
                      >
                        <ChevronRight size={15} />
                      </button>
                    </div>
                  )}
                </>
              )}

              {manifest && (
                <div className="dl-foot">
                  {versions.length} 个版本 · {manifest.source}
                </div>
              )}
            </>
          ) : (
            <div className="row-list">
              {shownProjects.map((project, index) => {
                const task = taskOf(`res:${project.id}`);
                const busy =
                  task?.phase === "prepare" ||
                  task?.phase === "download" ||
                  task?.phase === "natives";
                const percent =
                  task && task.totalBytes > 0
                    ? Math.round((task.doneBytes / task.totalBytes) * 100)
                    : 0;

                const zh = zhOf(project);
                // 百科条目没有下载文件，单独分组显示，避免和可下载资源混在一起。
                const showDivider =
                  project.source === "mcmod" && shownProjects[index - 1]?.source !== "mcmod";

                return (
                  <Fragment key={project.id}>
                    {showDivider && (
                      <div className="dl-source-divider">
                        <Globe size={13} />
                        MCMOD 百科 · 中文资料与页面跳转，不直接下载
                      </div>
                    )}
                    <div
                      className="row dl-card"
                      data-project-id={project.id}
                      tabIndex={0}
                      onClick={() => void openProjectDetail(project)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          void openProjectDetail(project);
                        }
                      }}
                    >
                    <span className={`dl-mark ${kind}`}>
                      {project.iconUrl ? (
                        <img src={project.iconUrl} alt="" loading="lazy" />
                      ) : (
                        project.title.slice(0, 1).toUpperCase()
                      )}
                    </span>

                    <div className="dl-card-main">
                      <div className="dl-card-title">
                        <strong>{zh ? zh.zh : project.title}</strong>
                        {zh && <span className="dl-card-alt">{project.title}</span>}
                      </div>

                      <div className="dl-card-desc">
                        {project.categories?.[0] && (
                          <span className="dl-card-tag">{categoryZh(project.categories[0])}</span>
                        )}
                        <span className="dl-card-text" title={project.description}>
                          {zh?.note || project.description}
                        </span>
                      </div>

                      <div className="dl-card-meta">
                        <span className="dl-card-item">
                          <Box size={12} />
                          {loaderLabel(project.categories ?? []) || "通用"}
                          {versionRange(project.gameVersions ?? [])
                            ? ` ${versionRange(project.gameVersions ?? [])}`
                            : ""}
                        </span>
                        {project.source !== "mcmod" && (
                          <span className="dl-card-item">
                            <Download size={12} />
                            {formatCount(project.downloads)}
                          </span>
                        )}
                        {project.updatedAt && (
                          <span className="dl-card-item">
                            <ArrowUp size={12} />
                            {formatRelative(project.updatedAt)}
                          </span>
                        )}
                        <span className={`dl-card-item dl-card-src ${project.source}`}>
                          <Globe size={12} />
                          {project.source === "curseforge"
                            ? "CurseForge"
                            : project.source === "mcmod"
                              ? "MCMOD 百科"
                              : "Modrinth"}
                        </span>
                      </div>
                    </div>

                    <div className="dl-card-actions">
                      <button
                        type="button"
                        className={`icon-btn dl-fav${favorites.has(project.id) ? " on" : ""}`}
                        aria-label={favorites.has(project.id) ? "取消收藏" : "收藏"}
                        title={favorites.has(project.id) ? "取消收藏" : "收藏"}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleFavorite(project.id);
                        }}
                      >
                        <Heart
                          size={15}
                          fill={favorites.has(project.id) ? "currentColor" : "none"}
                        />
                      </button>

                      {project.source === "mcmod" ? (
                        <button
                          type="button"
                          className="btn outline dl-btn"
                          onClick={(event) => {
                            event.stopPropagation();
                            openExternal(project.pageUrl);
                          }}
                        >
                          <ExternalLink size={14} />
                          百科
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn outline dl-btn"
                          disabled={!desktop || busy || task?.phase === "done"}
                          onClick={(event) => {
                            event.stopPropagation();
                            void openDownloadTarget(project, null);
                          }}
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
                      )}
                    </div>
                  </div>
                  </Fragment>
                );
              })}

              {searchWarnings.length > 0 && (
                <div className="dl-warn">{searchWarnings.join("；")}</div>
              )}

              {(projectLoading || !projectLoaded) && projects.length === 0 && (
                <LoadingState label="正在搜索资源" hint="并行检索 Modrinth、CurseForge 与 MCMOD" />
              )}
              {projectError && <ErrorState message={projectError} />}
              {!projectLoading && !projectError && projectLoaded && shownProjects.length === 0 && (
                onlyFavorites ? (
                  <EmptyState
                    label="收藏夹里还没有资源"
                    hint="点击资源行右侧的爱心即可收藏"
                  />
                ) : (
                  <EmptyState label={KIND_EMPTY[kind]} hint="试试其他关键词或放宽筛选条件" />
                )
              )}

              {!onlyFavorites && projects.length > 0 && listMode === "infinite" && (
                <>
                  <div className="dl-sentinel" ref={sentinelRef} />
                  {listAppending && (
                    <div className="dl-list-note">正在加载更多</div>
                  )}
                  {!listAppending && projects.length >= projectTotal && projectTotal > 0 && (
                    <div className="dl-list-note">已加载全部 {projectTotal} 个结果</div>
                  )}
                </>
              )}

              {!onlyFavorites && projects.length > 0 && listMode === "paged" && (
                <div className="dl-pager">
                  <button
                    type="button"
                    className="dl-pager-btn"
                    title="第一页"
                    aria-label="第一页"
                    disabled={projectPage === 0 || projectLoading}
                    onClick={() => {
                      setProjectPage(0);
                      void loadProjects(0, false);
                    }}
                  >
                    <ChevronsLeft size={15} />
                  </button>
                  <button
                    type="button"
                    className="dl-pager-btn"
                    title="上一页"
                    aria-label="上一页"
                    disabled={projectPage === 0 || projectLoading}
                    onClick={() => {
                      const next = Math.max(0, projectPage - 1);
                      setProjectPage(next);
                      void loadProjects(next, false);
                    }}
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <span className="dl-pager-current">{projectPage + 1}</span>
                  <button
                    type="button"
                    className="dl-pager-btn"
                    title="下一页"
                    aria-label="下一页"
                    disabled={
                      projectLoading || (projectPage + 1) * PAGE_SIZE >= projectTotal
                    }
                    onClick={() => {
                      const next = projectPage + 1;
                      setProjectPage(next);
                      void loadProjects(next, false);
                    }}
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <Modal
        open={detailOpen}
        title={detailZh?.zh ?? detailProject?.title ?? "项目详情"}
        onClose={closeProjectDetail}
        width={640}
      >
        {detailProject && (
          <div className="project-detail" ref={detailRef}>
            <div className="project-head">
              <span className={`dl-mark ${kind}`}>
                {detailProject.iconUrl ? (
                  <img src={detailProject.iconUrl} alt="" />
                ) : (
                  detailProject.title.slice(0, 1).toUpperCase()
                )}
              </span>
              <div className="project-head-main">
                <div className="project-title">
                  {detailZh ? detailZh.zh : detailProject.title}
                  {detailZh && <span className="project-title-en">{detailProject.title}</span>}
                </div>
                <div className="project-sub">
                  {detailProject.author} ·{" "}
                  {formatCount(projectInfo?.downloads ?? detailProject.downloads)} 次下载
                  {projectInfo && projectInfo.followers > 0
                    ? ` · ${formatCount(projectInfo.followers)} 关注`
                    : ""}
                </div>
              </div>
              <button
                type="button"
                className="icon-btn project-open"
                aria-label="在浏览器中打开项目页"
                title="在浏览器中打开项目页"
                onClick={() => {
                  openExternal(projectInfo?.sourceUrl || detailProject.pageUrl);
                }}
              >
                <ExternalLink size={15} />
              </button>
            </div>

            <div className="project-tags">
              {(projectInfo?.categories ?? detailProject.categories)
                .slice(0, 6)
                .map((category) => (
                  <span className="badge" key={category}>
                    {categoryZh(category)}
                  </span>
                ))}
              {(projectInfo?.loaders ?? []).slice(0, 4).map((loader) => (
                <span className="badge accent" key={loader}>
                  {loader}
                </span>
              ))}
            </div>

            <p className="project-desc">{detailNote || translatedDesc || detailDesc}</p>
            {(detailNote || translatedDesc) && detailDesc && (
              <p className="project-desc-en">{detailDesc}</p>
            )}

            {projectDetailLoading && (
              <LoadingState label="正在读取项目详情" hint="从 Modrinth 获取版本与说明" />
            )}
            {projectDetailError && <ErrorState message={projectDetailError} />}

            {projectInfo?.body && (
              <div className="project-body">{translatedBody || detailBody}</div>
            )}

            {detailGameVersions.length > 0 && (
              <section className="project-games">
                <button
                  type="button"
                  className="project-games-head"
                  aria-expanded={detailVersionsOpen}
                  onClick={() => setDetailVersionsOpen((open) => !open)}
                >
                  <span className="project-section-title">支持的游戏版本</span>
                  <span className="project-games-count">{detailGameVersions.length} 个</span>
                  <ChevronDown
                    size={15}
                    className={`project-games-chevron${detailVersionsOpen ? " up" : ""}`}
                  />
                </button>
                <div className="project-games-list">
                  <div className="project-games-inner">
                    {(detailVersionsOpen
                      ? detailGameVersions
                      : detailGameVersions.slice(0, 12)
                    ).map((id) => (
                      <span
                        className={`badge dl-ver${gameVersion === id ? " on" : ""}`}
                        key={id}
                        title={`Minecraft ${id}`}
                      >
                        {id}
                      </span>
                    ))}
                    {!detailVersionsOpen && detailGameVersions.length > 12 && (
                      <span className="badge dl-ver more">
                        +{detailGameVersions.length - 12}
                      </span>
                    )}
                  </div>
                </div>
              </section>
            )}

            {projectVersions.length > 0 && (
              <section className="project-versions">
                <div className="project-section-title">可用版本</div>

                <div className="dl-vfilter">
                  <button
                    type="button"
                    className={`dl-vchip${versionFilter === "" ? " on" : ""}`}
                    onClick={() => setVersionFilter("")}
                  >
                    全部
                  </button>
                  {detailGameOptions.map((game) => (
                    <button
                      type="button"
                      className={`dl-vchip${versionFilter === game ? " on" : ""}`}
                      key={game}
                      onClick={() => setVersionFilter(game)}
                    >
                      {game}
                    </button>
                  ))}
                </div>

                <div className="dl-accordion">
                  {versionGroups.map((group) => {
                    const open = expandedGroup === group.key;
                    return (
                      <div className={`dl-acc-item${open ? " open" : ""}`} key={group.key}>
                        <button
                          type="button"
                          className="dl-acc-head"
                          aria-expanded={open}
                          onClick={() => setExpandedGroup(open ? "" : group.key)}
                        >
                          <span>
                            {LOADER_DISPLAY[group.loader] ?? group.loader} {group.game}
                            {group.preview ? " 预览版" : ""}
                          </span>
                          <ChevronDown size={15} className="dl-acc-chevron" />
                        </button>
                        {open && (
                          <div className="dl-acc-body">
                            {group.versions.map((version) => (
                              <button
                                type="button"
                                className={`dl-acc-row${selectedVersionId === version.id ? " on" : ""}`}
                                key={version.id}
                                onClick={() => setSelectedVersionId(version.id)}
                              >
                                <span className="dl-acc-ver">{version.versionNumber}</span>
                                <span className="dl-acc-date">
                                  {version.datePublished.slice(0, 10)}
                                </span>
                                <span className="dl-acc-file">
                                  {primaryFileOf(version)?.fileName ?? ""}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            <div className="project-actions">
              {detailProject.source !== "mcmod" && (
                <button
                  type="button"
                  className="btn plain project-wiki"
                  title="在 MC 百科搜索该模组的中文资料"
                  onClick={() =>
                    openExternal(
                      `https://www.mcmod.cn/s?key=${encodeURIComponent(
                        detailZh?.zh || detailProject.title
                      )}`
                    )
                  }
                >
                  <BookOpen size={15} />
                  MC 百科
                </button>
              )}
              <button type="button" className="btn outline" onClick={closeProjectDetail}>
                取消
              </button>
              {detailProject.source === "mcmod" ? (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => openExternal(detailProject.pageUrl)}
                >
                  <ExternalLink size={15} />
                  打开 MCMOD 页面
                </button>
              ) : (
                <button
                  type="button"
                  className="btn primary"
                  disabled={!desktop || projectVersions.length === 0 || !selectedVersionId}
                  onClick={() => {
                    const version =
                      projectVersions.find((entry) => entry.id === selectedVersionId) ?? null;
                    void openDownloadTarget(detailProject, version);
                  }}
                >
                  <Download size={15} />
                  下载到文件夹
                </button>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={targetOpen}
        title="选择下载文件夹"
        onClose={closeDownloadTarget}
        width={520}
      >
        {downloadTarget && (
          <div className="download-target">
            <div className="download-target-file">
              <span className={`dl-mark ${kind}`}>
                {downloadTarget.iconUrl ? (
                  <img src={downloadTarget.iconUrl} alt="" />
                ) : (
                  downloadTarget.title.slice(0, 1).toUpperCase()
                )}
              </span>
              <div className="download-target-file-main">
                <strong>{zhOf(downloadTarget)?.zh ?? downloadTarget.title}</strong>
                <span>
                  {targetFile
                    ? `${targetFile.fileName} · ${formatBytes(targetFile.size)}`
                    : targetLoading
                      ? "正在读取文件信息"
                      : "没有可下载文件"}
                </span>
              </div>
            </div>

            {targetGames.length > 0 ? (
              <div className="download-target-games">
                <span className="download-target-label">游戏版本</span>
                <Select
                  value={targetGame}
                  options={targetGames.map((id) => ({ value: id, label: id }))}
                  onChange={pickTargetGame}
                  ariaLabel="选择游戏版本"
                  triggerClassName="dl-target-select"
                />
              </div>
            ) : (
              targetFile &&
              targetFile.gameVersions.length > 0 && (
                <div className="download-target-games">
                  <span className="download-target-label">游戏版本</span>
                  <div className="download-target-game-list">
                    {targetFile.gameVersions.slice(0, 10).map((id) => (
                      <span className="badge dl-ver" key={id}>
                        {id}
                      </span>
                    ))}
                    {targetFile.gameVersions.length > 10 && (
                      <span className="badge dl-ver more">
                        +{targetFile.gameVersions.length - 10}
                      </span>
                    )}
                  </div>
                </div>
              )
            )}

            {targetLoaders.length > 0 && (
              <div className="download-target-games">
                <span className="download-target-label">加载器</span>
                <Select
                  value={targetLoader}
                  options={targetLoaders.map((id) => ({
                    value: id,
                    label: LOADER_DISPLAY[id] ?? id,
                  }))}
                  onChange={pickTargetLoader}
                  ariaLabel="选择加载器"
                  triggerClassName="dl-target-select"
                />
              </div>
            )}

            <div className="download-target-dir">
              <span className="download-target-label">下载到</span>
              <div className="path" title={targetDir}>
                {targetDir || "未选择文件夹"}
              </div>
              <button
                type="button"
                className="btn outline"
                onClick={() => void pickTargetDir()}
                disabled={!desktop}
              >
                浏览
              </button>
            </div>

            {targetLoading && (
              <LoadingState label="正在读取文件信息" hint="从 Modrinth 获取最新文件" />
            )}
            {targetError && <ErrorState message={targetError} />}

            <div className="download-target-actions">
              <button type="button" className="btn outline" onClick={closeDownloadTarget}>
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => void confirmDownload()}
                disabled={!targetFile || !targetDir || targetLoading}
              >
                <Download size={15} />
                开始下载
              </button>
            </div>
          </div>
        )}
      </Modal>

      <button
        type="button"
        className={`dl-top${showTop ? " show" : ""}`}
        aria-label="回到顶部"
        tabIndex={showTop ? 0 : -1}
        onClick={() => {
          rootRef.current?.closest<HTMLElement>(".main")?.scrollTo({ top: 0, behavior: "smooth" });
        }}
      >
        <ArrowUp size={18} />
      </button>

      {/* 游戏版本安装弹窗：选择实例名与加载器后安装 */}
      <Modal
        open={detail !== null}
        title={detail ? `安装 ${detail.id}` : "安装游戏"}
        onClose={() => {
          // 关闭弹窗等同于取消等待，避免后台一直占着按钮状态。
          if (loaderBusy) cancelWait.current = true;
          setInstallDone("");
          setDetail(null);
        }}
        width={480}
        className="dl-install-modal"
      >
        {detail && (
          <div className="dl-install">            <div className="dl-install-version" data-modal-item>
              <McVersionIcon size={38} group={groupOf(detail)} />
              <div className="dl-install-version-main">
                <div className="dl-install-version-name">
                  {detail.id}
                  <span className="dl-card-tag">{detail.kind}</span>
                </div>
                <div className="dl-install-version-sub">发布于 {dateOf(detail.releaseTime)}</div>
              </div>
            </div>

            <label className="dl-field" data-modal-item>
              <span>实例名</span>
              <input
                className="input"
                value={instanceName}
                onChange={(event) => {
                  nameEdited.current = true;
                  setInstanceName(event.target.value);
                }}
                placeholder="用于区分同版本的多个实例"
                aria-label="实例名"
              />
            </label>

            <div className="dl-field" data-modal-item>
              <span>模组加载器</span>
              <Select
                value={loaderKind}
                options={[
                  { value: "vanilla", label: "原版（不安装加载器）" },
                  ...LOADERS.map((loader) => ({
                    value: loader.id,
                    label: loader.label,
                    hint: loader.note,
                  })),
                ]}
                onChange={pickLoader}
                ariaLabel="模组加载器"
                triggerClassName="dl-pick-select"
              />
            </div>

            {loaderPick && (
              <div className="dl-field" data-modal-item>
                <span>{loaderPick.label} 版本</span>
                {loaderLoading ? (
                  <LoadingState label="正在读取加载器版本" />
                ) : loaderVersions.length > 0 ? (
                  <Select
                    value={loaderVersion}
                    options={loaderVersions.map((entry) => ({
                      value: entry.version,
                      label: entry.version,
                      hint: entry.stable ? "推荐" : undefined,
                    }))}
                    onChange={(value) => {
                      setLoaderVersion(value);
                      if (!nameEdited.current && value) {
                        setInstanceName(
                          nextInstanceName(`${draftId}-${loaderPick.id}-${value}`)
                        );
                      }
                    }}
                    ariaLabel="加载器版本"
                    triggerClassName="dl-pick-select"
                  />
                ) : (
                  <span className="dl-pick-empty">
                    {detail.id} 没有可用的 {loaderPick.label}，换个游戏版本
                  </span>
                )}
              </div>
            )}

            {installDone && (
              <div className="dl-install-done" data-modal-item>
                <Check size={15} />
                {installDone}
              </div>
            )}

            {(() => {
              // 安装阶段同时展示后端任务的实时进度，prepare 阶段也能看到具体动作。
              const running = tasks.find(
                (task) =>
                  (task.instanceId || task.versionId) === instanceName.trim() &&
                  !["done", "error", "cancelled"].includes(task.phase)
              );
              if (!running) return null;
              return (
                <div className="dl-install-live" data-modal-item>
                  <span className="dl-install-live-row">
                    <span>{running.message || "正在准备下载"}</span>
                    <span>{taskPercent(running)}%</span>
                  </span>
                  <span className="dl-install-live-track">
                    <span
                      className="dl-install-live-fill"
                      style={{ width: `${Math.max(3, taskPercent(running))}%` }}
                    />
                  </span>
                </div>
              );
            })()}

            <div className="dl-install-hint" data-modal-item>
              {installDone
                ? "下载在后台进行，关闭窗口不会中断；可随时在下载中心的进度条查看。"
                : loaderPick
                  ? `将下载 ${detail.id} 原版 + ${loaderPick.label} ${loaderVersion}，实例名 ${instanceName || detail.id}`
                  : `将下载 ${detail.id} 原版客户端，实例名 ${instanceName || detail.id}`}
            </div>

            <div className="dl-install-foot" data-modal-item>
              <button
                type="button"
                className="btn outline"
                onClick={() => {
                  if (loaderBusy) cancelWait.current = true;
                  setInstallDone("");
                  setDetail(null);
                }}
              >
                {installDone ? "关闭" : "取消"}
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={installDone === "" && loaderPick !== null && !loaderVersion}
                onClick={() => {
                  if (installDone) {
                    setInstallDone("");
                    setDetail(null);
                    return;
                  }
                  if (loaderBusy) {
                    cancelWait.current = true;
                    return;
                  }
                  void (loaderPick ? installLoader() : startFromDetail());
                }}
              >
                {installDone ? (
                  <>
                    <ChevronRight size={15} />
                    后台运行
                  </>
                ) : loaderBusy ? (
                  <>
                    <X size={15} />
                    取消等待
                  </>
                ) : (
                  <>
                    <Download size={15} />
                    下载并安装
                  </>
                )}
              </button>
            </div>

            {loaderBusy && (
              <p className="dl-install-progress">
                正在准备游戏文件与加载器，可以随时取消等待；已开始的原版下载会留在下载队列继续。
              </p>
            )}
          </div>
        )}
      </Modal>

      {confirmDialog}
    </div>
  );
}
